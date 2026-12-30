import { createAdminClient, createUserClient } from '../_shared/supabase.ts';
import { createMediaHandler, GalleryUploadRejected } from './handler.ts';
import { loadWebpCodec, sanitizeWebp } from './webp.ts';

await loadWebpCodec();

const admin = createAdminClient();
async function storeGalleryImage(businessId: string, actorId: string, bytes: Uint8Array) {
  const uploadId = crypto.randomUUID();
  const path = `${businessId}/${uploadId}.webp`;
  const reservation = { p_actor: actorId, p_business: businessId, p_upload: uploadId };

  const { data: reserved, error: reserveError } = await admin.rpc('reserve_gallery_upload', reservation);
  if (reserveError) throw reserveError;
  if (reserved === 'gallery_daily_limit_reached' || reserved === 'gallery_upload_pending') {
    throw new GalleryUploadRejected(reserved);
  }
  if (reserved !== 'reserved') throw new Error('gallery_reservation_failed');

  try {
    const upload = await admin.storage.from('galleries').upload(path, bytes, { contentType: 'image/webp' });
    if (upload.error) throw upload.error;

    const { data: published, error: publishError } = await admin.rpc('publish_gallery_upload', reservation);
    if (publishError) throw publishError;
    if (
      published === 'gallery_daily_limit_reached' ||
      published === 'gallery_upload_pending' ||
      published === 'gallery_upload_expired'
    ) {
      throw new GalleryUploadRejected(published);
    }
    if (published !== 'published') throw new Error('gallery_publication_failed');
    return path;
  } catch (error) {
    const cleanup = await admin.rpc('release_gallery_upload', { p_business: businessId, p_upload: uploadId });
    if (cleanup.error) console.error('Could not release gallery upload.', cleanup.error);
    throw error;
  }
}

Deno.serve(createMediaHandler({
  forUser: (authorization) => {
    const client = createUserClient(authorization);
    return {
      identify: async (kind, businessId) => {
        const { data, error } = await client.auth.getUser();
        const userId = data.user?.id;
        if (error || !userId) return undefined;

        if (kind === 'avatar') {
          const result = await client.from('clients').select('id')
            .eq('user_id', userId).eq('status', 'active').maybeSingle();
          if (result.error) throw result.error;
          return result.data ? { kind, id: userId, actorId: userId } : null;
        }

        const result = await client.from('businesses').select('id')
          .eq('id', businessId).eq('owner_id', userId).maybeSingle();
        if (result.error) throw result.error;
        return result.data ? { kind, id: result.data.id, actorId: userId } : null;
      },

      store: async ({ kind, id, actorId }, bytes) => {
        if (kind === 'gallery') return storeGalleryImage(id, actorId, bytes);

        const publication = createAdminClient(8000);
        const bucket = kind === 'avatar' ? 'avatars' : 'logos';
        const name = kind === 'avatar'
          ? `avatar-${Date.now()}${crypto.getRandomValues(new Uint32Array(1))[0]}.webp`
          : `logo-${crypto.randomUUID()}.webp`;
        const path = `${id}/${name}`;
        const { data: intent, error: reserveError } = await publication.rpc('reserve_media_publication', {
          p_actor: actorId, p_bucket: bucket, p_target: id, p_path: path,
        });
        if (reserveError || !intent) throw reserveError || new Error('media_reservation_failed');
        try {
          const upload = await publication.storage.from(bucket).upload(path, bytes, {
            contentType: 'image/webp', upsert: false,
          });
          if (upload.error) throw upload.error;
          const { data: published, error } = await publication.rpc('publish_media_publication', {
            p_id: intent, p_actor: actorId,
          });
          if (error) throw error;
          if (published !== true) throw new Error('media_publication_not_confirmed');
          return path;
        } catch (error) {
          const cleanup = await publication.rpc('abandon_media_publication', { p_id: intent, p_actor: actorId });
          if (cleanup.error) console.error('Could not mark unpublished media for cleanup.', cleanup.error);
          throw error;
        }
      },
    };
  },
  reserve: async (actorId) => {
    const { error } = await admin.rpc('reserve_media_upload', { p_actor: actorId });
    if (error?.code === 'RATE_LIMIT_EXCEEDED') return false;
    if (error) throw error;
    return true;
  },
  getGalleryDailyLimit: async () => {
    const { data, error } = await admin.rpc('get_gallery_daily_upload_limit');
    if (error) throw error;
    return typeof data === 'number' && Number.isInteger(data) && data > 0 ? data : null;
  },
  sanitize: sanitizeWebp,
}));
