import { requiredEnv } from '../_shared/env.ts';
import { trimmedString } from '../_shared/text.ts';
import { authEmailLogRow, type AuthEmailLogInput, type AuthEmailLogInsert } from '../_shared/auth-email-log.ts';
import { buildMessages, uuidFromText, type AuthHookPayload, type EmailMessage } from './messages.ts';
import { Webhook } from 'npm:standardwebhooks@1.0.0';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { sendOneSignalEmail, OneSignalEmailError } from '../_shared/onesignal-email.ts';

type ProviderSendResult = {
  notificationId: string;
  httpStatus: number;
};

type ProviderSendError = Error & {
  httpStatus?: number;
  errorCode?: string;
  sendFailure?: boolean;
  internalFailure?: boolean;
};

type AuthEmailLogDatabase = {
  public: {
    Tables: {
      auth_email_logs: {
        Row: Required<AuthEmailLogInsert> & { id: number; created_at: string };
        Insert: AuthEmailLogInsert;
        Update: Partial<AuthEmailLogInsert>;
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      capture_signup_confirmation_message: {
        Args: { p_user_id: string; p_message: Record<string, unknown>; p_native_token_hash: string; p_idempotency_key: string; p_generated_at: string };
        Returns: { handled: boolean; job_id?: string };
      };
    };
  };
};

const ONESIGNAL_REQUEST_TIMEOUT_MS = 4000;

function optionalEnv(name: string) {
  return Deno.env.get(name)?.trim() || null;
}

function hookSecret() {
  return requiredEnv('SEND_EMAIL_HOOK_SECRET').replace(/^v1,whsec_/, '');
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function providerErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message || fallback);
  }
  return fallback;
}
let cachedSupabaseAdmin: ReturnType<typeof createClient<AuthEmailLogDatabase>> | null | undefined;

function getSupabaseAdmin() {
  if (cachedSupabaseAdmin !== undefined) return cachedSupabaseAdmin;

  const supabaseUrl = optionalEnv('SUPABASE_URL');
  const serviceKey = optionalEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    cachedSupabaseAdmin = null;
    return cachedSupabaseAdmin;
  }

  cachedSupabaseAdmin = createClient<AuthEmailLogDatabase>(supabaseUrl, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  return cachedSupabaseAdmin;
}

async function writeAuthEmailLog(input: AuthEmailLogInput) {
  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      console.warn('auth email log skipped: missing Supabase admin env');
      return;
    }

    const { error } = await supabase.from('auth_email_logs').insert(await authEmailLogRow(input));

    if (error) {
      console.error('auth email log insert failed:', {
        status: input.status,
        code: error.code,
      });
    }
  } catch (error) {
    console.error('auth email log insert failed:', providerErrorMessage(error, 'auth_email_log_failed'));
  }
}

async function sendWithOneSignal(message: EmailMessage, idempotencyKey: string): Promise<ProviderSendResult> {
  try {
    if (!isEmail(message.to)) throw new OneSignalEmailError('configuration');
    const result = await sendOneSignalEmail({
      to: message.to, subject: message.subject, html: message.html, preheader: message.preheader,
      includeUnsubscribed: true, disableClickTracking: true,
    }, {
      appId: requiredEnv('ONESIGNAL_APP_ID'), apiKey: requiredEnv('ONESIGNAL_API_KEY'),
      idempotencyKey, timeoutMs: ONESIGNAL_REQUEST_TIMEOUT_MS,
    });
    return { notificationId: result.id, httpStatus: result.httpStatus };
  } catch (error) {
    const providerError = error instanceof OneSignalEmailError ? error : null;
    const internalFailure = !providerError || providerError.kind === 'configuration';
    const code = internalFailure ? providerErrorMessage(error, 'auth_email_failed')
      : providerError?.kind === 'timeout' ? 'onesignal_email_timeout'
      : providerError?.kind === 'network' ? 'onesignal_fetch_failed'
        : providerError?.kind === 'invalid_response' ? 'onesignal_acceptance_missing'
          : providerError?.httpStatus ? `onesignal_email_failed_${providerError.httpStatus}` : 'onesignal_email_unavailable';
    const sendError = new Error(code) as ProviderSendError;
    sendError.errorCode = code;
    sendError.httpStatus = providerError?.httpStatus ?? undefined;
    sendError.sendFailure = true;
    sendError.internalFailure = internalFailure;
    throw sendError;
  }
}
Deno.serve(async (req) => {
  const requestId = crypto.randomUUID();
  let actionForLog = 'auth';
  let userIdForLog: string | null = null;

  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders(req) });
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, req);

  try {
    const payloadText = await req.text();
    const headers = Object.fromEntries(req.headers);
    const webhook = new Webhook(hookSecret());
    let payload: AuthHookPayload;
    try {
      payload = webhook.verify(payloadText, headers) as AuthHookPayload;
    } catch {
      return jsonResponse({
        error: {
          http_code: 401,
          message: 'Invalid webhook signature.',
        },
      }, 401, req);
    }

    const messages = buildMessages(payload, optionalEnv('SUPABASE_URL') || '');
    const userId = trimmedString(payload.user?.id);
    const hookEventId = trimmedString(req.headers.get('webhook-id'));
    if (!userId || !hookEventId) throw new Error('missing_auth_email_identity');
    const action = trimmedString(payload.email_data?.email_action_type) || 'auth';
    userIdForLog = userId;
    actionForLog = action;
    // Persist initial signup work before acknowledging the native Auth transaction.
    // All other Auth actions retain their existing direct delivery behavior.
    const nativeTokenHash = messages[0]?.dedupeKey;
    if (action === 'signup' && messages.length === 1 && nativeTokenHash) {
      const admin = getSupabaseAdmin();
      if (!admin) throw new Error('signup_confirmation_storage_unavailable');
      const message = messages[0];
      const generatedAt = new Date(Number(req.headers.get('webhook-timestamp')) * 1000);
      if (!Number.isFinite(generatedAt.getTime())) throw new Error('invalid_auth_hook_time');
      const { data: captured, error } = await admin.rpc('capture_signup_confirmation_message', {
        p_user_id: userId,
        p_message: { to: message.to, subject: message.subject, html: message.html, preheader: message.preheader,
          includeUnsubscribed: true, disableClickTracking: true },
        p_native_token_hash: nativeTokenHash,
        p_idempotency_key: await uuidFromText(`${userId}:${action}:0:${nativeTokenHash}`),
        p_generated_at: generatedAt.toISOString(),
      });
      if (error) throw new Error('signup_confirmation_storage_unavailable');
      if (captured?.handled) {
        await writeAuthEmailLog({ requestId, authUserId: userId, actionType: 'signup', status: 'received',
          email: message.to, metadata: { signup_job_id: captured.job_id || '', phase: 'prepared' } });
        return jsonResponse({}, 200, req);
      }
    }

    // Log the same opaque identity used by the provider, never the native token.
    const messageIds = await Promise.all(messages.map((message, index) =>
      uuidFromText(`${userId}:${action}:${index}:${message.dedupeKey || 'hook:' + hookEventId}`)));
    await Promise.all(messages.map((message, index) => writeAuthEmailLog({
      requestId,
      authUserId: userId,
      actionType: message.action,
      status: 'received',
      email: message.to,
      metadata: { message_index: index, message_id: messageIds[index] },
    })));

    await Promise.all(messages.map(async (message, index) => {
      // Keep token-based keys compatible; signed webhook identity covers tokenless events.
      const idempotencyKey = messageIds[index];
      try {
        const result = await sendWithOneSignal(message, idempotencyKey);
        await writeAuthEmailLog({
          requestId,
          authUserId: userId,
          actionType: message.action,
          status: 'sent',
          email: message.to,
          providerMessageId: result.notificationId,
          httpStatus: result.httpStatus,
          metadata: { message_index: index, message_id: idempotencyKey },
        });
      } catch (error) {
        const sendError = error as ProviderSendError;
        await writeAuthEmailLog({
          requestId,
          authUserId: userId,
          actionType: message.action,
          status: sendError.internalFailure ? 'internal_error' : 'provider_error',
          email: message.to,
          httpStatus: sendError.httpStatus ?? null,
          errorCode: sendError.errorCode || providerErrorMessage(error, 'provider_error'),
          errorMessage: providerErrorMessage(error, 'provider_error'),
          metadata: { message_index: index, message_id: idempotencyKey },
        });
        throw error;
      }
    }));

    return jsonResponse({}, 200, req);
  } catch (error) {
    const message = providerErrorMessage(error, 'auth_email_failed');
    console.error('auth-email failed:', message);

    if (!(error as ProviderSendError)?.sendFailure) {
      await writeAuthEmailLog({
        requestId,
        authUserId: userIdForLog,
        actionType: actionForLog,
        status: 'internal_error',
        errorCode: message,
        errorMessage: message,
      });
    }

    return jsonResponse({
      error: {
        http_code: 500,
        message: 'Failed to send authentication email.',
      },
    }, 500, req);
  }
});
