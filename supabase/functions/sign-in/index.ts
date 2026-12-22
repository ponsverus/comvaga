import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { createAdminClient, getSupabaseUrl } from '../_shared/supabase.ts';
import { createSignInHandler } from './handler.ts';

const admin = createAdminClient();
function authenticationSecret() {
  let key = '';
  try { key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || ''; } catch { /* Configuration is reported without exposing a key. */ }
  if (!key.startsWith('sb_secret_')) throw Object.assign(new Error('login_unavailable'), { code: 'LOGIN_AUTH_SECRET_MISSING' });
  return key;
}
Deno.serve(createSignInHandler({
  reserve: async (identifier, ip) => {
    const { data, error } = await admin.rpc('reserve_identifier_login', { p_identifier: identifier, p_ip: ip });
    if (error) throw error;
    if (!data || !(data.email === null || typeof data.email === 'string')) throw new Error('invalid_login_contract');
    return data;
  },
  authenticate: (email, password, ip) => createClient(getSupabaseUrl(), authenticationSecret(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { ...(ip ? { headers: { 'sb-forwarded-for': ip } } : {}), fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10000) }) },
  }).auth.signInWithPassword({ email, password }),
}));
