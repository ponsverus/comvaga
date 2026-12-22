import { normalizeUsername, isValidUsername } from '../../shared/lib/username';
import { supabase } from '../../shared/api/supabase';
import { fieldLabels } from '../../feedback/messages/ptBR/fieldLabels.js';
import { FIELD_LIMITS } from '../../shared/lib/fieldLimits.js';
import { getRequestErrorKey } from '../../shared/lib/errors/requestError.js';
import { withTimeout } from '../../shared/lib/withTimeout.js';

export async function requestSignup(details) {
  const username = normalizeUsername(details.username);
  if (username && !isValidUsername(username)) throw Object.assign(new Error('username_invalid'), { code: 'username_invalid' });
  const payload = { ...details };
  delete payload.username;
  if (username) payload.username = username;
  const { data, error } = await withTimeout(
    supabase.functions.invoke('signup', { body: payload }),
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

export const SIGNUP_NAME_LIMIT_MESSAGE = ['alerts.text_too_long', { field: fieldLabels.name, limit: FIELD_LIMITS.users_name }];

export function getSignupRequestAlert(error, group) {
  if (error?.code === 'username_invalid') return ['identity.invalid'];
  if (error?.code === 'username_taken') return ['identity.taken'];
  if (['name_required', 'email_invalid', 'password_too_short'].includes(error?.code)) {
    return [`${group}.${error.code}`];
  }
  if (error?.code === 'name_too_long') return SIGNUP_NAME_LIMIT_MESSAGE;
  if (error?.code === 'signup_request_too_large' || error?.context?.status === 413) {
    return ['signupRequest.request_too_large'];
  }
  if (error?.code === 'password_too_long') return ['signupRequest.password_too_long'];
  const requestKey = getRequestErrorKey(error);
  if (requestKey === 'alerts.request_timeout') return ['signupRequest.request_timeout'];
  return [requestKey || 'alerts.action_failed_support'];
}
