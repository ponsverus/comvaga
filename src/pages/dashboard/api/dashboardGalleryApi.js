import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';

export async function fetchGallery(businessId, { limit = null, cursor = null, signal } = {}) {
  const buildGalleryQuery = () => {
    let query = supabase
      .from('galleries')
      .select('id, path, sort_order, created_at')
      .eq('business_id', businessId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (cursor?.id) {
      const sort_order = Number(cursor.sort_order ?? 0);
      query = query.or(
        `sort_order.gt.${sort_order},and(sort_order.eq.${sort_order},created_at.gt.${cursor.created_at}),and(sort_order.eq.${sort_order},created_at.eq.${cursor.created_at},id.gt.${cursor.id})`
      );
    }

    if (limit != null) query = query.limit(Math.max(1, Number(limit) || 1));

    return query;
  };

  const { data, error } = await withAuthRetry(() => buildGalleryQuery(), 6000, 'dashboard-gallery', signal);

  return { data: data || [], error };
}

export async function deleteGalleryItem(itemId) {
  const { error } = await withAuthRetry(
    () => supabase.from('galleries').delete().eq('id', itemId),
    6000,
    'gallery-delete'
  );
  if (error) throw error;
}
