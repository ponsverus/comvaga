export const PUBLIC_HOME_REVIEWS_ID = 'comvaga-home-reviews';

export function mapAppReviewItem(row, resolveAvatarUrl) {
  return {
    id: row.id,
    created_at: row.created_at,
    rating: row.rating,
    comment: row.comment,
    users: { nome: row.public_name },
    avatarClienteUrl: resolveAvatarUrl(row.avatar_path),
  };
}

export function publicHomeReviewsSnapshot(value, supabaseUrl) {
  if (!value || !Array.isArray(value.items)) throw new Error('Invalid public home reviews');
  const count = Number(value.rating_count);
  const ratingValue = value.rating_value == null ? null : Number(value.rating_value);
  if (!Number.isSafeInteger(count) || count < 0 || count < value.items.length
    || (count > 0 && (!Number.isFinite(ratingValue) || ratingValue < 1 || ratingValue > 5))) {
    throw new Error('Invalid public home reviews rating');
  }
  const base = String(supabaseUrl || '').replace(/\/$/, '');
  const resolveAvatarUrl = (avatarPath) => (
    base && avatarPath
      ? `${base}/storage/v1/object/public/avatars/${String(avatarPath).replace(/^avatars\//, '')}`
      : null
  );
  return {
    items: value.items.slice(0, 12).map((row) => mapAppReviewItem(row, resolveAvatarUrl)),
    hasMore: value.items.length > 12,
    rating: count > 0 ? { count, value: ratingValue } : null,
  };
}

export function readPublicHomeReviewsSnapshot(doc = globalThis.document) {
  const element = doc?.getElementById(PUBLIC_HOME_REVIEWS_ID);
  if (!element || element.getAttribute('type') !== 'application/json') return null;
  try {
    const value = JSON.parse(element.textContent);
    return value && Array.isArray(value.items) ? value : null;
  } catch {
    return null;
  }
}
