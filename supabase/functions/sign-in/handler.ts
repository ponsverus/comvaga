import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { trustedVisitorIp } from '../_shared/auth-ip-forwarding.ts';

type Services = {
  reserve: (identifier: string, ip: string | null) => Promise<{ email: string | null; ip?: string }>;
  authenticate: (email: string, password: string, ip?: string) => Promise<{ data: { session?: { access_token: string; refresh_token: string } | null }; error: { code?: string; status?: number } | null }>;
};

async function bodyWithinLimit(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createSignInHandler(services: Services) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: getCorsHeaders(req) });
    if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, req);
    const body = await bodyWithinLimit(req);
    const identifier = typeof body?.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!identifier || identifier.length > 254 || !password || password.length > 1024) {
      return jsonResponse({ error: 'invalid_credentials' }, 400, req);
    }
    try {
      const ip = trustedVisitorIp(req) || 'unknown';

      if (ip === 'unknown') {
        console.warn('Sign-in: visitor IP unavailable.');
      }

      const { email, ip: visitorIp } = await services.reserve(identifier, ip);
      const target = email || `missing-${crypto.randomUUID()}@invalid.example`;
      const { data, error } = await services.authenticate(target, password, visitorIp && visitorIp !== 'unknown' ? visitorIp : undefined);
      if (error || !email || !data?.session) {
        if (email && error?.code === 'email_not_confirmed') return jsonResponse({ error: 'email_not_confirmed' }, 400, req);
        if (error?.status === 429) return jsonResponse({ error: 'rate_limit_exceeded' }, 429, req);
        if (error && error.code !== 'invalid_credentials') return jsonResponse({ error: 'login_unavailable' }, 503, req);
        if (email && !error) return jsonResponse({ error: 'login_unavailable' }, 503, req);
        return jsonResponse({ error: 'invalid_credentials' }, 400, req);
      }
      return jsonResponse({ access_token: data.session.access_token, refresh_token: data.session.refresh_token }, 200, req);
    } catch (error) {
      if ((error as { code?: string })?.code === 'RATE_LIMIT_EXCEEDED') return jsonResponse({ error: 'rate_limit_exceeded' }, 429, req);
      console.error('Sign-in could not be completed.', { code: (error as { code?: string })?.code || 'INTERNAL' });
      return jsonResponse({ error: 'login_unavailable' }, 503, req);
    }
  };
}
