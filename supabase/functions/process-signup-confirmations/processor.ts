import { authEmailLogRow, type AuthEmailLogInput, type AuthEmailLogInsert } from '../_shared/auth-email-log.ts';
import { sendOneSignalEmail, OneSignalEmailError, type OneSignalEmail } from '../_shared/onesignal-email.ts';

type Reply = { data: unknown; error: { message?: string; code?: string } | null };
type Admin = {
 rpc: (name: string, args: Record<string, unknown>) => PromiseLike<Reply>;
 auth: { resend: (args: { type: 'signup'; email: string; options: { emailRedirectTo: string } }) => PromiseLike<{ error: unknown }> };
 from: (table: string) => { insert: (row: AuthEmailLogInsert) => PromiseLike<{ error: unknown }> };
};
type Job = { id: string; user_id: string; email: string; claim_token: string; has_message: boolean; request_ip?: string | null };
type Options = { appId: string; apiKey: string; fetcher?: typeof fetch;
 prepareConfirmation?: (email: string, ip: string | null) => PromiseLike<{ error: unknown }> };

// Database claims own concurrency, retries and the frozen message.
// No passwords, links or provider response bodies enter error strings.
export async function processSignupConfirmations(admin: Admin, secret: string, options: Options) {
 const started = Date.now();
 let accepted = 0;
 let failed = 0;
 const rpc = async (name: string, args: Record<string, unknown>) => {
  const result = await admin.rpc(name, { p_worker_secret: secret, ...args });
  if (result.error) {
   if (result.error.message?.includes('invalid_signup_worker_secret')) throw new Error('invalid_signup_worker_secret');
   console.error('Signup worker database request failed.', { rpc: name, code: result.error.code || 'unknown' });
   throw new Error('signup_worker_database_failed');
  }
  return result.data;
 };
 for (let index = 0; index < 5 && Date.now() - started < 70000; index++) {
  const job = await rpc('claim_signup_confirmation_job', {}) as Job | null;
  if (!job) break;
  const identity = { p_job_id: job.id, p_claim_token: job.claim_token };
  const requestId = crypto.randomUUID();
  const log = async (input: Partial<AuthEmailLogInput> & { status: AuthEmailLogInput['status'] }) => {
   try {
    const row = await authEmailLogRow({ requestId, authUserId: job.user_id, actionType: 'signup', email: job.email,
     ...input, metadata: { signup_job_id: job.id } });
    const result = await admin.from('auth_email_logs').insert(row);
    if (result.error) console.warn('Signup confirmation log unavailable.');
   } catch { console.warn('Signup confirmation log unavailable.'); }
  };
  let failure = 'link_preparation_failed';
  let providerId: string | null = null;
  let retryAfter: number | null = null;
  try {
   if (!job.has_message) {
    // Native resend never creates a missing account or changes its password.
    // Its signed hook captures the message; no provider call happens in Auth.
    const result = options.prepareConfirmation
     ? await options.prepareConfirmation(job.email, job.request_ip || null)
     : await admin.auth.resend({ type: 'signup', email: job.email,
       options: { emailRedirectTo: 'https://comvaga.com.br/login' } });
    if (result.error) {
     const detail = result.error as { code?: unknown; status?: unknown };
     console.error('Native signup confirmation preparation failed.', {
      code: typeof detail.code === 'string' && /^[a-z0-9_]{1,80}$/i.test(detail.code) ? detail.code : 'unknown',
      status: typeof detail.status === 'number' ? detail.status : null,
     });
     throw new Error(failure);
    }
   }
   const send = await rpc('begin_signup_confirmation_send', identity) as {
    state: string; message: OneSignalEmail; idempotency_key: string;
   } | null;
   if (!send || send.state !== 'ready') continue;
   await log({ status: 'received' });
   try {
    const result = await sendOneSignalEmail(send.message, { appId: options.appId, apiKey: options.apiKey,
     idempotencyKey: send.idempotency_key, timeoutMs: 4000 }, options.fetcher);
    providerId = result.id;
    await log({ status: 'sent', providerMessageId: result.id, httpStatus: result.httpStatus });
   } catch (error) {
    failure = error instanceof OneSignalEmailError ? `onesignal_${error.kind}` : 'onesignal_network';
    retryAfter = error instanceof OneSignalEmailError ? error.retryAfterSeconds : null;
    await log({ status: failure === 'onesignal_configuration' ? 'internal_error' : 'provider_error',
     errorCode: failure, httpStatus: error instanceof OneSignalEmailError ? error.httpStatus : null });
    throw new Error(failure);
   }
  } catch {
   failed++;
   await rpc('finish_signup_confirmation_job', { ...identity, p_error: failure, p_retry_after: retryAfter });
   continue;
  }
  // Lost acceptance finalization leaves a recoverable lease and the SAME key.
  const finished = await rpc('finish_signup_confirmation_job', { ...identity, p_provider_id: providerId });
  if (finished === true) accepted++;
 }
 return { accepted, failed };
}
