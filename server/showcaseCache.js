import { createHmac, timingSafeEqual } from 'node:crypto';
import { dangerouslyDeleteByTag } from '@vercel/functions';

const VALID_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PURPOSE = 'showcase-cache-v1';

export function showcaseCacheTag(slug) {
  return `showcase:${slug}`;
}

// Only committed database changes can sign this request. Never expose the secret
// to the browser or accept an unsigned business ID supplied by a visitor.
export async function purgeShowcaseCache(req, res, options = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const finish = (status) => { res.statusCode = status; res.end(); };
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return finish(405);
  }
  const env = options.env || process.env;
  if (env.VERCEL_ENV !== 'production' || !/^[a-f0-9]{64}$/.test(env.SEO_PROXY_SECRET || '')) {
    return finish(503);
  }
  const { slugs, timestamp, signature } = req.body || {};
  if (!Array.isArray(slugs) || !slugs.length || slugs.length > 16
    || slugs.some((slug) => typeof slug !== 'string' || slug.length > 200 || !VALID_SLUG.test(slug))
    || !Number.isSafeInteger(timestamp) || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) {
    return finish(400);
  }
  const now = options.now ?? Date.now();
  if (Math.abs(Math.floor(now / 1000) - timestamp) > 300) return finish(403);
  const uniqueSlugs = [...new Set(slugs)].sort();
  const expected = createHmac('sha256', env.SEO_PROXY_SECRET)
    .update(`${PURPOSE}\n${timestamp}\n${uniqueSlugs.join(',')}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return finish(403);
  try {
    // Hard removal is intentional: the next visitor waits for fresh HTML rather
    // than receiving a stale response during background revalidation.
    await (options.deleteTags || dangerouslyDeleteByTag)(uniqueSlugs.map(showcaseCacheTag));
    return finish(204);
  } catch {
    // A cache problem must never misreport a successfully saved business edit.
    // The normal five-minute TTL remains the fallback for failed purges.
    console.error('Showcase cache purge failed', { slugs: uniqueSlugs });
    return finish(503);
  }
}
