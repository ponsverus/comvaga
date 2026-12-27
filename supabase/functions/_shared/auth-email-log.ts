export type AuthEmailLogStatus = 'received' | 'sent' | 'provider_error' | 'internal_error';

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type AuthEmailLogInsert = {
  request_id: string;
  auth_user_id?: string | null;
  action_type: string;
  status: AuthEmailLogStatus;
  provider?: string;
  provider_message_id?: string | null;
  http_status?: number | null;
  error_code?: string | null;
  error_message?: string | null;
  email_hash?: string | null;
  masked_email?: string | null;
  metadata?: JsonValue;
};

export type AuthEmailLogInput = {
  requestId: string;
  authUserId?: string | null;
  actionType: string;
  status: AuthEmailLogStatus;
  email?: string | null;
  providerMessageId?: string | null;
  httpStatus?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  metadata?: Record<string, JsonValue>;
};

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function maskEmail(value: string) {
  const normalized = normalizeEmail(value);
  const [localPart = '', domain = ''] = normalized.split('@');
  if (!localPart || !domain) return null;
  const visible = localPart.slice(0, Math.min(2, localPart.length));
  return `${visible}${'*'.repeat(Math.max(localPart.length - visible.length, 1))}@${domain}`;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function truncateText(value: string | null | undefined, maxLength = 500) {
  if (!value) return null;
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

async function sha256Hex(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function authEmailLogRow(input: AuthEmailLogInput): Promise<AuthEmailLogInsert> {
    const email = input.email ? normalizeEmail(input.email) : '';
    return {
      request_id: input.requestId,
      auth_user_id: input.authUserId && isUuid(input.authUserId) ? input.authUserId : null,
      action_type: input.actionType || 'auth',
      status: input.status,
      provider: 'onesignal',
      provider_message_id: input.providerMessageId || null,
      http_status: input.httpStatus ?? null,
      error_code: truncateText(input.errorCode),
      error_message: truncateText(input.errorMessage),
      email_hash: email ? await sha256Hex(email) : null,
      masked_email: email ? maskEmail(email) : null,
      metadata: input.metadata || {},
    };
}
