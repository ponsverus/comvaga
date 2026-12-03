import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { InvalidWebpError, MAX_WEBP_DIMENSION } from './webp.ts';

const MIB = 1024 * 1024;
const limits = {
  avatar: { bytes: 3 * MIB, dimension: 512 },
  logo: { bytes: 3 * MIB, dimension: 512 },
  gallery: { bytes: 8 * MIB, dimension: MAX_WEBP_DIMENSION },
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Kind = keyof typeof limits;
type Target = { kind: Kind; id: string; actorId: string };
export class GalleryUploadRejected extends Error {
  constructor(readonly code: 'gallery_daily_limit_reached' | 'gallery_upload_pending' | 'gallery_upload_expired') {
    super(code);
  }
}

type Services = {
  forUser: (authorization: string) => {
    identify: (kind: Kind, businessId: string) => Promise<Target | null | undefined>;
    store: (target: Target, bytes: Uint8Array) => Promise<string>;
  };
  reserve: (actorId: string) => Promise<boolean>;
  getGalleryDailyLimit: () => Promise<number | null>;
  sanitize: (bytes: Uint8Array, maxDimension: number) => Promise<Uint8Array>;
};

async function readLimitedBody(req: Request, maxBytes: number) {
  const announcedSize = Number(req.headers.get('content-length'));
  if (announcedSize > maxBytes) return null;
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export function createMediaHandler(services: Services) {
  return async (req: Request) => {
    const respond = (body: unknown, status: number) => jsonResponse(body, status, req);
    if (req.method === 'OPTIONS') return new Response(null, { headers: getCorsHeaders(req) });
    if (req.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405);

    const authorization = req.headers.get('authorization') || '';
    if (!/^Bearer \S+$/i.test(authorization)) return respond({ error: 'not_authenticated' }, 401);

    const params = new URL(req.url).searchParams;
    const kind = params.get('kind');
    const businessId = params.get('businessId') || '';
    if (kind !== 'avatar' && kind !== 'logo' && kind !== 'gallery') {
      return respond({ error: 'invalid_upload_kind' }, 400);
    }
    if (kind !== 'avatar' && !uuid.test(businessId)) {
      return respond({ error: 'invalid_business' }, 400);
    }
    if (req.headers.get('content-type') !== 'image/webp') {
      return respond({ error: 'invalid_image' }, 415);
    }

    try {
      const user = services.forUser(authorization);
      const target = await user.identify(kind, businessId);
      if (target === undefined) return respond({ error: 'not_authenticated' }, 401);
      if (target === null) return respond({ error: 'access_denied' }, 403);
      if (!await services.reserve(target.actorId)) {
        return respond({ error: 'rate_limit_exceeded' }, 429);
      }

      const { bytes: maxBytes, dimension } = limits[kind];
      const input = await readLimitedBody(req, maxBytes);
      if (!input) return respond({ error: 'image_too_large' }, 413);
      const bytes = await services.sanitize(input, dimension);
      if (bytes.byteLength > maxBytes) return respond({ error: 'image_too_large' }, 413);

      const path = await user.store(target, bytes);
      return respond({ path }, 200);
    } catch (error) {
      if (error instanceof InvalidWebpError) return respond({ error: 'invalid_image' }, 415);
      if (error instanceof GalleryUploadRejected) {
        if (error.code !== 'gallery_daily_limit_reached') return respond({ error: error.code }, 409);
        const limit = await services.getGalleryDailyLimit().catch((lookupError) => {
          console.error('Could not read the gallery daily limit.', lookupError);
          return null;
        });
        return respond({ error: error.code, daily_limit: limit }, 429);
      }
      console.error('Media upload failed.', error);
      return respond({ error: 'media_upload_failed' }, 500);
    }
  };
}
