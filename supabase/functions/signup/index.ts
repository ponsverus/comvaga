import { Webhook } from 'https://esm.sh/standardwebhooks@1.0.0';
import { createAdminClient, getSupabaseUrl } from '../_shared/supabase.ts';
import { createSignupHandler, type SignupRequest } from './handler.ts';

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

const admin = createAdminClient();
const confirmationRedirect = 'https://comvaga.com.br/login';
const hookSecret = Deno.env.get('SEND_EMAIL_HOOK_SECRET')?.trim();
if (!hookSecret) throw new Error('missing_send_email_hook_secret');
const emailHook = new Webhook(hookSecret.replace(/^v1,whsec_/, ''));

function isRegistered(error: { code?: string } | null) {
  return error?.code === 'email_exists' || error?.code === 'user_already_exists';
}

async function processSignup({ accountType, email, name, password, selectedPlan }: SignupRequest) {
  const metadata = accountType === 'client'
    ? { type: 'client', name }
    : accountType === 'partner'
      ? { type: 'professional', name, partner_signup: true }
      : { type: 'professional', name, selected_plan: selectedPlan };
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: metadata,
  });
  if (created.error) {
    if (!isRegistered(created.error)) {
      console.error('Signup account creation failed.', { code: created.error.code });
    }
    return;
  }

  // An empty password prevents generateLink from creating an account if the
  // account created above disappeared between these calls.
  const { data, error } = await admin.auth.admin.generateLink({
    type: 'signup',
    email,
    password: '',
    options: { redirectTo: confirmationRedirect },
  });
  if (isRegistered(error)) return;
  if (error || data.user?.id !== created.data.user?.id || !data.user?.id || !data.properties?.hashed_token) {
    console.error('Signup confirmation link could not be prepared.', { code: error?.code });
    return;
  }

  const id = crypto.randomUUID();
  const timestamp = new Date();
  const payload = JSON.stringify({
    user: { id: data.user.id, email },
    email_data: {
      email_action_type: 'signup',
      token: data.properties.email_otp,
      token_hash: data.properties.hashed_token,
      redirect_to: confirmationRedirect,
    },
  });
  const url = new URL('/functions/v1/auth-email', getSupabaseUrl());
  const headers = {
    'Content-Type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(Math.floor(timestamp.getTime() / 1000)),
    'webhook-signature': emailHook.sign(id, timestamp, payload),
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    await response?.body?.cancel();
    if (response?.ok) return;
    if (response && response.status < 500 && response.status !== 429) break;
  }
  console.error('Signup confirmation delivery failed.');
}

Deno.serve(createSignupHandler({
  reserve: async (email, ip) => {
    const { data, error } = await admin.rpc('reserve_signup_request', { p_email: email, p_ip: ip });
    if (error?.code === 'RATE_LIMIT_EXCEEDED') return 'rate_limit_exceeded';
    if (error || typeof data !== 'boolean') throw new Error('signup_request_reservation_failed');
    return data ? 'reserved' : 'cooldown';
  },
  process: processSignup,
  waitUntil: (task) => EdgeRuntime.waitUntil(task),
}));
