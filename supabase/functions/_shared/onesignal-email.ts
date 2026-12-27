export type OneSignalEmail = {
  to: string;
  subject: string;
  html: string;
  preheader?: string;
  includeUnsubscribed: boolean;
  disableClickTracking: boolean;
};

type SendOptions = {
  appId: string;
  apiKey: string;
  idempotencyKey: string;
  timeoutMs: number;
};

type FailureKind = 'configuration' | 'timeout' | 'network' | 'http' | 'recipient' | 'invalid_response';

export class OneSignalEmailError extends Error {
  readonly kind: FailureKind;
  readonly httpStatus: number | null;
  readonly retryAfterSeconds: number | null;

  constructor(kind: FailureKind, httpStatus: number | null = null, retryAfterSeconds: number | null = null) {
    // Provider bodies may contain addresses or authentication links. Keep errors safe to log.
    super(`onesignal_${kind}${httpStatus === null ? '' : '_' + httpStatus}`);
    this.name = 'OneSignalEmailError';
    this.kind = kind;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function hasErrors(value: unknown): boolean {
  if (!value) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  return Boolean(value);
}

function retryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null;
}

// The caller owns message identity, consent policy, retry scheduling and persistence.
// This transport performs exactly one request and bounds headers AND body reading.
export async function sendOneSignalEmail(
  message: OneSignalEmail,
  options: SendOptions,
  fetcher: typeof fetch = fetch,
): Promise<{ id: string; httpStatus: number }> {
  if (!options.appId?.trim() || !options.apiKey?.trim()
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(options.idempotencyKey)
    || !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0
    || typeof message.to !== 'string' || !message.to.trim()
    || typeof message.subject !== 'string' || typeof message.html !== 'string'
    || typeof message.includeUnsubscribed !== 'boolean' || typeof message.disableClickTracking !== 'boolean') {
    throw new OneSignalEmailError('configuration');
  }
  const body = {
    app_id: options.appId,
    email_to: [message.to],
    email_subject: message.subject,
    ...(message.preheader === undefined ? {} : { email_preheader: message.preheader }),
    email_body: message.html,
    include_unsubscribed: message.includeUnsubscribed,
    disable_email_click_tracking: message.disableClickTracking,
    idempotency_key: options.idempotencyKey,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let status: number | null = null;
  let wait: number | null = null;
  try {
    const response = await fetcher('https://api.onesignal.com/notifications?c=email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        authorization: `Key ${options.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    status = response.status;
    wait = retryAfter(response.headers.get('retry-after'));
    const text = await response.text();
    if (!response.ok) throw new OneSignalEmailError('http', status, wait);
    let result: Record<string, unknown>;
    try {
      result = JSON.parse(text);
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('invalid');
    } catch {
      throw new OneSignalEmailError('invalid_response', status);
    }
    if (hasErrors(result.errors)) throw new OneSignalEmailError('recipient', status);
    if (typeof result.id !== 'string' || !result.id.trim()) throw new OneSignalEmailError('invalid_response', status);
    return { id: result.id.trim(), httpStatus: status };
  } catch (error) {
    if (error instanceof OneSignalEmailError) throw error;
    throw new OneSignalEmailError(controller.signal.aborted ? 'timeout' : 'network', status, wait);
  } finally {
    clearTimeout(timer);
  }
}
