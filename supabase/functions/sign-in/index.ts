import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { createAdminClient, getSupabaseUrl } from '../_shared/supabase.ts';
import { createSignInHandler } from './handler.ts';
import { authIpForwarding } from '../_shared/auth-ip-forwarding.ts';

const admin = createAdminClient();
Deno.serve(createSignInHandler({
  reserve: async (identifier, ip) => {
    const { data, error } = await admin.rpc('reserve_identifier_login', { p_identifier: identifier, p_ip: ip });
    if (error) throw error;
    // This denial happens after the RPC committed its counters.
    if (data?.allowed === false) {
      throw Object.assign(new Error('rate_limit_exceeded'), { code: 'RATE_LIMIT_EXCEEDED' });
    }
    // Accept the previous successful contract while database and Edge versions roll forward.
    if (!data || (data.allowed !== undefined && data.allowed !== true)
      || !(data.email === null || typeof data.email === 'string')) throw new Error('invalid_login_contract');
    return data;
  },
  authenticate: (email, password, ip) => {
    const forwarding = authIpForwarding(ip, Deno.env.get('SUPABASE_SECRET_KEYS'));
    return createClient(getSupabaseUrl(), forwarding.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: forwarding.headers, fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10000) }) },
    }).auth.signInWithPassword({ email, password });
  },
}));
