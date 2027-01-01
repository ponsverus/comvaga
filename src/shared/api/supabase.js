import { createClient } from '@supabase/supabase-js';
import { markPasswordRecoveryFromUrl } from '../lib/auth/passwordRecovery.js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

markPasswordRecoveryFromUrl();

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'comvaga-auth'
    },
    global: {
      headers: {
        'X-Client-Info': 'comvaga-web'
      }
    }
  }
);
