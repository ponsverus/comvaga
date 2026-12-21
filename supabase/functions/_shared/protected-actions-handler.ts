import { jsonResponse } from './cors.ts';

export type ProtectedDomain = 'bookings' | 'management' | 'reviews';
type DatabaseError = { code?: string; message: string; details?: string; hint?: string };
type AttemptResult = { allowed: boolean; action_allowed: boolean; retry_after: number };
type Dependencies = {
  authenticate: (authorization: string) => Promise<string | null>;
  consume: (actor: string, domain: ProtectedDomain, action: string | null) => Promise<{ data: AttemptResult | null; error: DatabaseError | null }>;
  execute: (actor: string, action: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: DatabaseError | null }>;
};

const maxBodyBytes = 32768;
const rateLimitError = {
  code: 'RATE_LIMIT_EXCEEDED',
  message: 'Too many attempts. Wait a minute and try again.',
};
const actionUnavailable = {
  code: 'protected_action_unavailable',
  message: 'Action temporarily unavailable. Try again.',
};

// These messages are part of the client contract. Never forward arbitrary database text.
const businessErrorMessages = new Set([
  'access_denied',
  'access_denied: only the owner can approve partners for this business',
  'access_inactive: professional is inactive',
  'account_delete_owned_businesses_blocked',
  'auth_required',
  'blocked: active subscription or payment method required for new bookings',
  'booking_client_cancel_window_closed',
  'booking_conflicts_with_break',
  'booking_date_outside_window',
  'booking_does_not_belong_to_client',
  'booking_not_completed',
  'booking_not_found',
  'booking_duration_limit_exceeded',
  'booking_not_started',
  'booking_professional_cancel_window_closed',
  'booking_slot_expired',
  'business_future_bookings_blocked',
  'business_not_found',
  'business_subscription_active',
  'cannot cancel (not found, not yours, inactive link, or status not allowed)',
  'cannot cancel (not found, not yours, or status not allowed)',
  'cannot conclude (not found, not yours, inactive link, or status not allowed)',
  'client_future_bookings_blocked',
  'client_not_found',
  'client_outside_portfolio',
  'consent_required',
  'day_off_schedule',
  'deleted_service_cannot_be_activated',
  'deleted_service_cannot_be_deactivated',
  'empty_services',
  'forbidden',
  'future_plan_professional_limit_reached: scheduled plan professional limit reached',
  'invalid_action_parameters',
  'invalid_business',
  'invalid_booking_duration',
  'invalid_client',
  'invalid_parameters: professional_id and business_id are required',
  'invalid_rating',
  'invalid_rating: rating must be between 1 and 5',
  'invalid_service',
  'not_allowed',
  'not_authenticated',
  'not_authenticated: user not authenticated',
  'not_client',
  'partner_not_pending: partner is not pending',
  'plan_professional_limit_reached: plan professional limit reached',
  'professional_capacity_review_required: professional capacity review required',
  'professional_future_bookings_blocked',
  'professional_inactive',
  'professional_not_found',
  'professional_not_found: professional not found in this business',
  'review_already_exists',
  'service_future_bookings_blocked',
  'service_not_found',
  'slot_outside_working_hours',
  'subscription_active_before_business_delete',
  'subscription_not_found: business subscription not found',
  'unsupported_protected_action',
  'user_delete_owned_business_exists',
]);

const publicDatabaseErrorMessages: Record<string, string> = {
  '23P01': 'slot_conflict',
  '23505': 'duplicate_record',
  '57014': 'request_timeout',
};
const businessSqlStates = new Set(['P0001', '22023', '23503', '23514', '42501']);

function isDatabaseRateLimit(error: DatabaseError) {
  if (error.code === rateLimitError.code) return true;
  if (error.code !== 'PGRST') return false;
  try {
    return JSON.parse(error.message)?.code === rateLimitError.code
      && JSON.parse(error.details || '{}')?.status === 429;
  } catch {
    return false;
  }
}

function databaseErrorResponse(error: DatabaseError, req: Request) {
  if (isDatabaseRateLimit(error)) return jsonResponse(rateLimitError, 429, req);
  const { code = '', message } = error;

  const publicMessage = businessSqlStates.has(code) && businessErrorMessages.has(message)
    ? message
    : Object.hasOwn(publicDatabaseErrorMessages, code) ? publicDatabaseErrorMessages[code] : null;
  if (!publicMessage) return null;

  const status = code === '42501' ? 403 : code === '57014' ? 503 : 400;
  return jsonResponse({ code, message: publicMessage }, status, req);
}

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return { payload: null, invalid: true, tooLarge: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel();
        return { payload: null, invalid: true, tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return { payload, invalid: false, tooLarge: false };
  } catch {
    return { payload: null, invalid: true, tooLarge: false };
  } finally {
    reader.releaseLock();
  }
}

export function createProtectedActionHandler(domain: ProtectedDomain, deps: Dependencies) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return jsonResponse({}, 200, req);
    if (req.method !== 'POST') return jsonResponse({ message: 'method_not_allowed' }, 405, req);

    try {
      const authorization = req.headers.get('authorization') || '';
      if (!/^Bearer\s+\S+$/i.test(authorization)) {
        return jsonResponse({ code: 'not_authenticated', message: 'not_authenticated' }, 401, req);
      }
      const actor = await deps.authenticate(authorization);
      if (!actor) return jsonResponse({ code: 'not_authenticated', message: 'not_authenticated' }, 401, req);

      const { payload, invalid, tooLarge } = await readBody(req);
      const action = typeof payload?.action === 'string' ? payload.action : null;

      const attempt = await deps.consume(actor, domain, action);
      if (attempt.error || !attempt.data) {
        console.error('Protected action attempt limiter unavailable', { domain, error: attempt.error });
        return jsonResponse({ code: 'attempt_counter_unavailable', message: 'Attempt limiter temporarily unavailable. Try again.' }, 503, req);
      }
      if (!attempt.data.allowed) {
        const response = jsonResponse(rateLimitError, 429, req);
        response.headers.set('Retry-After', String(attempt.data.retry_after));
        return response;
      }
      if (tooLarge) return jsonResponse({ code: 'request_too_large', message: 'request_too_large' }, 413, req);
      if (invalid || !action || !attempt.data.action_allowed) {
        return jsonResponse({ code: 'invalid_action', message: 'invalid_action' }, 400, req);
      }
      const params = payload.params === undefined ? {} : payload.params;
      if (typeof params !== 'object' || params === null || Array.isArray(params)
        || Object.keys(payload).some((key) => key !== 'action' && key !== 'params')) {
        return jsonResponse({ code: 'invalid_action_parameters', message: 'invalid_action_parameters' }, 400, req);
      }

      const result = await deps.execute(actor, action, params);
      if (result.error) {
        const response = databaseErrorResponse(result.error, req);
        if (!response || response.status >= 500) {
          console.error('Protected action database error', { domain, action, error: result.error });
        }
        return response ?? jsonResponse(actionUnavailable, 503, req);
      }
      return jsonResponse(result.data, 200, req);
    } catch (error) {
      console.error('Protected action failed', { domain, message: error instanceof Error ? error.message : undefined });
      return jsonResponse(actionUnavailable, 503, req);
    }
  };
}
