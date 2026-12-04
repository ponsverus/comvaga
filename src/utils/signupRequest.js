import { supabase } from '../supabase';
import { getRequestErrorKey } from './requestError.js';
import { withTimeout } from './withTimeout.js';

export async function requestSignup(details) {
  const { data, error } = await withTimeout(
    supabase.functions.invoke('signup', { body: details }),
    10000,
    'signup-request',
  );

  if (error) {
    const payload = error.context instanceof Response
      ? await error.context.json().catch(() => null)
      : null;
    if (typeof payload?.error === 'string') error.code = payload.error;
    throw error;
  }
  if (data?.accepted !== true) throw new Error('signup_request_unavailable');
}

export function getSignupRequestAlertKey(error, group) {
  if (['name_required', 'email_invalid', 'password_too_short'].includes(error?.code)) {
    return `${group}.${error.code}`;
  }
  if (error?.code === 'password_too_long') return 'signupRequest.password_too_long';
  return getRequestErrorKey(error) || 'alerts.action_failed_support';
}
