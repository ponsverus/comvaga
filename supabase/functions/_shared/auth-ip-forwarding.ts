import { isIP } from 'node:net';

// Only the ingress-controlled header is trusted. Body fields and forwarding
// headers supplied by a caller must never choose an Auth rate-limit bucket.
export function trustedVisitorIp(request: Request): string | null {
  const value = request.headers.get('cf-connecting-ip')?.trim() || '';
  return isIP(value) ? value : null;
}

export function authIpForwarding(ip: string | null | undefined, secretKeys: string | undefined) {
  let key = '';
  try { key = JSON.parse(secretKeys || '{}').default || ''; } catch { /* Fail closed below. */ }
  if (typeof key !== 'string' || !key.startsWith('sb_secret_')) {
    throw Object.assign(new Error('auth_forwarding_unavailable'), { code: 'AUTH_FORWARDING_SECRET_MISSING' });
  }
  const headers: Record<string, string> = {};
  if (ip) {
    if (!isIP(ip)) throw new Error('invalid_auth_forwarding_ip');
    headers['sb-forwarded-for'] = ip;
  }
  return { key, headers };
}
