import { createAdminClient } from '../_shared/supabase.ts';
import { createSignupHandler, type SignupRequest } from './handler.ts';

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

const admin = createAdminClient();
function isRegistered(error: { code?: string } | null) {
  return error?.code === 'email_exists' || error?.code === 'user_already_exists';
}

async function processSignup({ accountType, email, name, password, selectedPlan, username }: SignupRequest, visitorIp: string | null) {
  const metadata = accountType === 'client'
    ? { type: 'client', name }
    : accountType === 'partner'
      ? { type: 'professional', name, partner_signup: true }
      : { type: 'professional', name, selected_plan: selectedPlan };
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    app_metadata: { comvaga_signup_confirmation: true },
    user_metadata: { ...metadata, ...(username ? { signup_username: username } : {}) },
  });
  if (created.error) {
    if (!isRegistered(created.error)) {
      console.error('Signup account creation failed.', { code: created.error.code });
    }
    return;
  }

  const origin = await admin.rpc('record_signup_confirmation_origin', { p_user_id: created.data.user.id, p_ip: visitorIp });
  if (origin.error) {
    console.error('Signup origin registration unavailable; durable recovery remains pending.');
    return;
  }
  const { error } = await admin.rpc('dispatch_signup_confirmations', { p_user_id: created.data.user.id });
  if (error) console.error('Immediate signup dispatch unavailable; durable recovery remains pending.');
}

Deno.serve(createSignupHandler({
  reserve: async (email, ip, username) => {
    const { data, error } = await admin.rpc('reserve_username_signup', { p_email: email, p_ip: ip, p_username: username || null });
    if (error?.code === 'RATE_LIMIT_EXCEEDED') return 'rate_limit_exceeded';
    if (error || !['reserved', 'cooldown', 'rate_limit_exceeded', 'username_taken', 'username_invalid'].includes(data)) throw new Error('signup_request_reservation_failed');
    return data;
  },
  process: processSignup,
  waitUntil: (task) => EdgeRuntime.waitUntil(task),
}));
