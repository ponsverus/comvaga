import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';

export async function setFavorite({ type, targetId, favorite }) {
  const { error } = await withAuthRetry(
    () => supabase.rpc('set_favorite', {
      p_favorite_type: type,
      p_target_id: targetId,
      p_favorite: favorite,
    }),
    6000,
    'set-favorite'
  );

  if (error) throw error;
}
