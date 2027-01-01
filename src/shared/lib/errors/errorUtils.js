export function getErrorText(error) {
  return [
    error?.code,
    error?.status,
    error?.message,
    error?.error_description,
    error?.details,
    error?.hint,
    typeof error === 'string' ? error : '',
  ].filter(Boolean).join(' ').toLowerCase();
}

export function isRateLimitError(error) {
  const statuses = [error?.status, error?.context?.status, error?.code];
  if (statuses.some(status => status === 429 || status === '429')) return true;

  const raw = getErrorText(error);
  return raw === '429'
    || /\b(?:rate_limit|rate_limit_exceeded|over_(?:request|email_send|sms_send)_rate_limit)\b/.test(raw)
    || /\b(?:http\s+|status[:\s]+)429\b/.test(raw)
    || raw.includes('rate limit exceeded')
    || raw.includes('rate limit reached')
    || raw.includes('too many requests')
    || raw.includes('too many attempts')
    || raw.includes('muitas tentativas')
    || raw.includes('limite diário');
}
