import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { processSignupConfirmations } from './processor.ts';
import { authIpForwarding } from '../_shared/auth-ip-forwarding.ts';

Deno.serve(async (request) => {
 if (request.method !== 'POST') return Response.json({ error: 'method_not_allowed' }, { status: 405 });
 const secret = request.headers.get('x-signup-worker-secret')?.trim();
 if (!secret || secret.length > 256) return Response.json({ error: 'unauthorized' }, { status: 401 });
 try {
  const deadline = AbortSignal.timeout(100000);
  const admin = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', {
   auth: { persistSession: false, autoRefreshToken: false },
   global: { fetch: (input, init) => fetch(input, { ...init,
    signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), deadline, AbortSignal.timeout(8000)]),
   }) },
  });
  return Response.json(await processSignupConfirmations(admin, secret, {
   appId: Deno.env.get('ONESIGNAL_APP_ID') || '', apiKey: Deno.env.get('ONESIGNAL_API_KEY') || '',
   prepareConfirmation: async (email, ip) => {
    // Legacy or interrupted admissions have no trustworthy origin to forward.
    // Never substitute a random address or one taken from the worker request.
    const forwarding = ip ? authIpForwarding(ip, Deno.env.get('SUPABASE_SECRET_KEYS')) : null;
    const native = forwarding ? createClient(Deno.env.get('SUPABASE_URL') || '', forwarding.key, {
     auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
     global: { headers: forwarding.headers, fetch: (input, init) => fetch(input, { ...init,
      signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), deadline, AbortSignal.timeout(8000)]),
     }) },
    }) : admin;
    return await native.auth.resend({ type: 'signup', email, options: { emailRedirectTo: 'https://comvaga.com.br/login' } });
   },
  }));
 } catch (error) {
  if (error instanceof Error && error.message === 'invalid_signup_worker_secret') {
   return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  console.error('Signup confirmation worker could not finish.');
  return Response.json({ error: 'signup_worker_unavailable' }, { status: 500 });
 }
});
