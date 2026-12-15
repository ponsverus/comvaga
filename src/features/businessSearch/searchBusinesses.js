import { supabase } from '../../shared/api/supabase';
import { withPublicAuthRetry } from '../../shared/lib/auth/authSession';

export async function searchHome(term, { limit = 10, timeoutMs = 6000 } = {}) {
  const clean = String(term || '').trim();
  if (clean.length < 3) return [];

  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('search_home', {
      p_term: clean,
      p_limit: Math.max(1, Number(limit) || 1),
    }),
    timeoutMs,
    'search-home'
  );

  if (error) throw error;
  return (Array.isArray(data) ? data : [])
    .filter((item) => item?.slug)
    .map((item) => (
      item && ('name' in item || 'type' in item || 'subtitle' in item)
        ? {
            id: item.id,
            slug: item.slug,
            type: item.type,
            name: item.name,
            subtitle: item.subtitle ?? null,
            rank: item.rank,
            logo_path: item.logo_path ?? null,
          }
        : item
    ));
}
