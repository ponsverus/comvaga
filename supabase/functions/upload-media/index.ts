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

        const bucket = kind === 'avatar' ? 'avatars' : 'logos';
        const name = kind === 'avatar'
          ? `avatar-${Date.now()}${crypto.getRandomValues(new Uint32Array(1))[0]}.webp`
          : `logo-${crypto.randomUUID()}.webp`;
        const path = `${id}/${name}`;
        try {
          const upload = await admin.storage.from(bucket).upload(path, bytes, {
            contentType: 'image/webp',
            upsert: false,
          });
          if (upload.error) throw upload.error;
          const result = kind === 'avatar'
            ? await admin.from('clients').update({ avatar_path: path })
              .eq('user_id', id).eq('status', 'active').select('id').maybeSingle()
            : await admin.from('businesses').update({ logo_path: path })
              .eq('id', id).eq('owner_id', actorId).select('id').maybeSingle();
          if (result.error) throw result.error;
          if (!result.data) throw new Error('media_target_missing');
          return path;
        } catch (error) {
          const cleanup = await client.rpc('enqueue_owned_orphan_storage_delete', { p_bucket: bucket, p_path: path });
          if (cleanup.error) console.error('Could not queue unlinked media for deletion.', cleanup.error);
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
