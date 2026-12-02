import { getErrorText, isRateLimitError } from './errorUtils';

export { getErrorText, isRateLimitError } from './errorUtils';

function isInvalidCredentialsError(error) {
  const raw = getErrorText(error);
  return raw.includes('invalid login credentials')
    || raw.includes('invalid credentials');
}

function isEmailNotConfirmedError(error) {
  const raw = getErrorText(error);
  return raw.includes('email not confirmed')
    || raw.includes('email_not_confirmed');
}

function isSessionInvalidOrExpiredError(error) {
  const raw = getErrorText(error);
  return raw.includes('session')
    || raw.includes('token')
    || raw.includes('expired')
    || raw.includes('invalid jwt')
    || raw.includes('jwt expired')
    || raw.includes('auth session missing');
}

function isProfileAccessError(error) {
  const raw = getErrorText(error);
  return raw.includes('user_access_profile_unavailable')
    || raw.includes('invalid_user_access_profile_contract');
}

export function getLoginAuthAlertKey(error) {
  if (isRateLimitError(error)) return 'alerts.rate_limit_exceeded';
  if (isEmailNotConfirmedError(error)) return 'login.email_not_confirmed';
  if (isInvalidCredentialsError(error)) return 'login.credentials_invalid';
  if (isProfileAccessError(error)) return 'login.profile_access_unavailable';

  return 'login.auth_error';
}

export function getPasswordResetRequestAlertKey(error) {
  if (isRateLimitError(error)) return 'alerts.rate_limit_exceeded';
  return 'login.reset_error';
}

export function getPasswordUpdateAlertKey(error) {
  const raw = getErrorText(error);
  if (isRateLimitError(error)) return 'alerts.rate_limit_exceeded';
  if (
    raw.includes('new password should be different from the old password')
    || raw.includes('different from the old password')
    || raw.includes('same password')
  ) return 'login.recovery_password_same_as_old';
  if (isSessionInvalidOrExpiredError(error)) return 'login.session_expired_or_invalid';
  return 'login.recovery_password_update_error';
}

export function getPartnerLoginAlert(error, msgs) {
  if (isRateLimitError(error)) return msgs.rate_limit_exceeded || msgs.auth_error;
  if (isEmailNotConfirmedError(error)) return msgs.email_not_confirmed || msgs.auth_error;
  if (isInvalidCredentialsError(error)) return msgs.credentials_invalid || msgs.auth_error;
  if (isProfileAccessError(error)) return msgs.profile_access_unavailable || msgs.auth_error;
  return msgs.auth_error;
}

export function getPartnerSignupAlert(error, msgs) {
  const raw = getErrorText(error);
  if (isRateLimitError(error)) return msgs.email_check_rate_limit || msgs.unexpected_error;
  if (raw.includes('already')) return msgs.access_unavailable || msgs.unexpected_error;
  return msgs.unexpected_error;
}
