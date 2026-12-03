import { createAdminClient, createUserClient } from '../_shared/supabase.ts';
import { createMediaHandler } from './handler.ts';
import { loadWebpCodec, sanitizeWebp } from './webp.ts';

await loadWebpCodec();

const admin = createAdminClient();
const buckets = { avatar: 'avatars', logo: 'logos', gallery: 'galleries' } as const;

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

      store: async ({ kind, id }, { path, bytes }) => {
        const bucket = buckets[kind];
        const upload = await admin.storage.from(bucket).upload(path, bytes, {
          contentType: 'image/webp',
          upsert: kind === 'logo',
        });
        if (upload.error) throw upload.error;

        try {
          if (kind === 'gallery') {
            const result = await client.from('galleries').insert({ business_id: id, path });
            if (result.error) throw result.error;
            return;
          }

          const result = kind === 'avatar'
            ? await client.from('clients').update({ avatar_path: path })
              .eq('user_id', id).eq('status', 'active').select('id').maybeSingle()
            : await client.from('businesses').update({ logo_path: path })
              .eq('id', id).select('id').maybeSingle();
          if (result.error) throw result.error;
          if (!result.data) throw new Error('media_target_missing');
        } catch (error) {
          const cleanup = kind === 'gallery'
            ? await client.rpc('enqueue_gallery_orphan_storage_delete', { p_business_id: id, p_path: path })
            : await client.rpc('enqueue_owned_orphan_storage_delete', { p_bucket: bucket, p_path: path });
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
  sanitize: sanitizeWebp,
}));
