import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';

const MAX_SIGNUP_BODY_BYTES = 4096;
const MAX_NAME_CHARACTERS = 80;
const oversizedBody = Symbol('oversizedSignupBody');

const plans = new Set(['essential', 'professional', 'premium']);

export type SignupRequest = {
  accountType: 'client' | 'professional' | 'partner';
  email: string;
  name: string;
  password: string;
  selectedPlan?: string;
};

type SignupServices = {
  reserve: (email: string, ip: string | null) => Promise<'reserved' | 'cooldown' | 'rate_limit_exceeded'>;
  process: (signup: SignupRequest) => Promise<void>;
  waitUntil: (task: Promise<void>) => void;
};

function visitorIp(req: Request) {
  return req.headers.get('cf-connecting-ip')?.trim()
    || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')?.trim()
    || null;
}

async function readSignupBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > MAX_SIGNUP_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return oversizedBody;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createSignupHandler(services: SignupServices) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: getCorsHeaders(req) });
    if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, req);

    const body = await readSignupBody(req);
    if (body === oversizedBody) {
      return jsonResponse({ error: 'signup_request_too_large' }, 413, req);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse({ error: 'invalid_signup_request' }, 400, req);
    }

    const { accountType, selectedPlan } = body;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (accountType !== 'client' && accountType !== 'professional' && accountType !== 'partner') {
      return jsonResponse({ error: 'invalid_signup_request' }, 400, req);
    }
    if (!name) return jsonResponse({ error: 'name_required' }, 400, req);
    if (Array.from(name).length > MAX_NAME_CHARACTERS) {
      return jsonResponse({ error: 'name_too_long' }, 400, req);
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'email_invalid' }, 400, req);
    }
    if (password.length < 7) return jsonResponse({ error: 'password_too_short' }, 400, req);
    if (new TextEncoder().encode(password).byteLength > 72) {
      return jsonResponse({ error: 'password_too_long' }, 400, req);
    }
    if (accountType === 'professional' && !plans.has(selectedPlan)) {
      return jsonResponse({ error: 'invalid_signup_request' }, 400, req);
    }

    try {
      const reservation = await services.reserve(email, visitorIp(req));
      if (reservation === 'rate_limit_exceeded') {
        return jsonResponse({ error: 'rate_limit_exceeded' }, 429, req);
      }
      if (reservation === 'reserved') {
        const signup: SignupRequest = { accountType, email, name, password };
        if (accountType === 'professional') signup.selectedPlan = selectedPlan;
        services.waitUntil(services.process(signup).catch(() => {
          console.error('Signup processing could not be completed.');
        }));
      }
      return jsonResponse({ accepted: true }, 202, req);
    } catch {
      console.error('Could not reserve a signup request.');
      return jsonResponse({ error: 'signup_unavailable' }, 503, req);
    }
  };
}
