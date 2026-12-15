import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';

async function normalizeFunctionError(error) {
  if (!error) return error;

  const response = error.context;
  if (!response || typeof response.clone !== 'function') return error;

  let payload = null;
  try {
    payload = await response.clone().json();
  } catch {
    try {
      const text = await response.clone().text();
      payload = text ? { error: text } : null;
    } catch {
      payload = null;
    }
  }

  const message = payload?.error || payload?.message || error.message;
  const nextError = new Error(String(message || 'edge_function_error'));
  nextError.name = error.name;
  nextError.code = payload?.code || error.code;
  nextError.details = payload?.details || error.details;
  nextError.hint = payload?.hint || error.hint;
  nextError.status = response.status || error.status;
  nextError.context = response;
  nextError.payload = payload;
  return nextError;
}

export async function fetchBillingPlans() {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('billing_plans')
      .select('code, name, price_cents, currency, max_professionals, trial_days, grace_days, sort_order')
      .eq('active', true)
      .order('sort_order', { ascending: true }),
    6000,
    'billing-plans'
  );

  if (error) throw error;
  return data || [];
}

export async function fetchBusinessBillingStatus(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_business_billing_status', {
      p_business_id: businessId,
    }),
    6000,
    'billing-status'
  );
  if (error) throw error;
  return data || null;
}

export async function createAsaasCheckout(businessId, planCode) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-create-checkout', {
      body: {
        business_id: businessId,
        plan_code: planCode,
      },
    }),
    25000,
    'asaas-checkout'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.checkout_url && !data?.billing_status) throw new Error('checkout_url_missing');
  return data;
}

export async function reactivateAsaasSubscription(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-reactivate-subscription', {
      body: { business_id: businessId },
    }),
    40000,
    'asaas-reactivate-subscription'
  );
  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function cancelAsaasSubscription(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-subscription', {
      body: {
        business_id: businessId,
      },
    }),
    40000,
    'asaas-cancel-subscription'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function cancelAsaasPlanDowngrade(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-downgrade', {
      body: {
        business_id: businessId,
      },
    }),
    25000,
    'asaas-cancel-downgrade'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function cancelAsaasCheckout(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-checkout', {
      body: {
        business_id: businessId,
      },
    }),
    25000,
    'asaas-cancel-checkout'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function recoverAsaasSubscriptionPayment(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-recover-subscription-payment', {
      body: { business_id: businessId },
    }),
    12000,
    'asaas-subscription-payment-recovery'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.invoice_url) throw new Error('subscription_invoice_url_missing');
  return data;
}
