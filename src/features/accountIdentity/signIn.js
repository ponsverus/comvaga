import { supabase } from '../../shared/api/supabase';
import { withTimeout } from '../../shared/lib/withTimeout';

export async function signInWithIdentifier({ identifier, password }) {
  const { data, error } = await withTimeout(supabase.functions.invoke('sign-in', {
    body: { identifier: String(identifier || '').trim(), password },
  }), 15000, 'sign-in');
  if (error) {
    const payload = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    const code = typeof payload?.error === 'string' ? payload.error : 'login_unavailable';
    throw Object.assign(new Error(code), { code });
  }
  if (typeof data?.access_token !== 'string' || !data.access_token || typeof data?.refresh_token !== 'string' || !data.refresh_token) throw new Error('login_unavailable');
  const result = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
  if (result.error) throw result.error;
  return result;
}
