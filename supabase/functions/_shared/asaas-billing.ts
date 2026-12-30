import { createAdminClient } from './supabase.ts';
import { listAsaasSubscriptionCharges, reconcileAsaasSubscriptionCharges } from './asaas-charges.ts';
import { getAsaasSubscription, updateAsaasSubscriptionValueFromSync } from './billing-provider-sync.ts';

const ASAAS_PROVIDER = 'asaas';
const DEFAULT_CHECKOUT_BASE_URL = 'https://asaas.com/checkoutSession/show';
const DEFAULT_SANDBOX_CHECKOUT_BASE_URL = 'https://sandbox.asaas.com/checkoutSession/show';

type AdminClient = ReturnType<typeof createAdminClient>;

export type BillingEventOutcome = {
  outcome: 'processed' | 'ignored';
  note?: string;
  subscriptionToReconcile?: { businessId: string; subscriptionId: string };
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

export function checkoutUrlFor(id: string) {
  const apiBase = requiredEnv('ASAAS_BASE_URL');
  const defaultBase = apiBase.includes('api-sandbox.') ? DEFAULT_SANDBOX_CHECKOUT_BASE_URL : DEFAULT_CHECKOUT_BASE_URL;
  const base = Deno.env.get('ASAAS_CHECKOUT_BASE_URL') || defaultBase;
  const url = new URL(base);
  url.searchParams.set('id', id);
  return url.toString();
}

export function scalarId(value: unknown) {
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim();
    return text || null;
  }
  return null;
}

export function parseExternalReference(value: unknown) {
  const text = String(value || '').trim();
  const current = /^comvaga-checkout:([0-9a-f-]{36}):([0-9a-f-]{36}):([a-z0-9_-]+):([a-z0-9_-]+)$/i.exec(text);
  if (current) {
    return {
      checkoutSessionId: current[1],
      businessId: current[2],
      planCode: current[3].toLowerCase(),
      action: current[4].toLowerCase(),
    };
  }

  const legacy = /^comvaga:([0-9a-f-]{36}):([a-z0-9_-]+)(?::([a-z0-9_-]+))?$/i.exec(text);
  if (legacy) {
    return {
      checkoutSessionId: null,
      businessId: legacy[1],
      planCode: legacy[2].toLowerCase(),
      action: legacy[3]?.toLowerCase() || null,
    };
  }

  return { checkoutSessionId: null, businessId: null, planCode: null, action: null };
}

export function entityFromPayload(payload: Record<string, unknown>) {
  return (payload.subscription || payload.payment || payload.checkout || {}) as Record<string, unknown>;
}

export function checkoutFromPayload(payload: Record<string, unknown>) {
  return (payload.checkout || {}) as Record<string, unknown>;
}

export function providerSubscriptionId(payload: Record<string, unknown>, entity: Record<string, unknown>) {
  const direct = entity.object === 'subscription' ? scalarId(entity.id) : null;
  return direct || scalarId(entity.subscription) || scalarId(payload.subscriptionId);
}

export function providerCustomerId(entity: Record<string, unknown>) {
  return scalarId(entity.customer) || scalarId(entity.customerId);
}

export function providerStatus(entity: Record<string, unknown>) {
  return String(entity.status || entity.event || '') || null;
}

export function providerCheckoutSessionId(
  payload: Record<string, unknown>,
  entity: Record<string, unknown>,
  checkout: Record<string, unknown>,
) {
  return scalarId(entity.checkoutSession)
    || scalarId(payload.checkoutSession)
    || scalarId(checkout.id);
}

function isPaymentEvent(eventType: string) {
  return eventType.toUpperCase().startsWith('PAYMENT_');
}

function currentPeriodEnd(eventType: string, entity: Record<string, unknown>) {
  if (!isPaymentEvent(eventType)) return null;
  const value = entity.dueDate || null;
  return value ? String(value).slice(0, 10) : null;
}

function currentPeriodStart(eventType: string, entity: Record<string, unknown>) {
  if (!isPaymentEvent(eventType)) return null;
  const value = entity.dateCreated || null;
  return value ? String(value).slice(0, 10) : null;
}

function mapEvent(eventType: string, entity: Record<string, unknown>) {
  const event = eventType.toUpperCase();

  if (event === 'CHECKOUT_PAID') return { status: null, paymentMethodStatus: null };
  if (event === 'CHECKOUT_CANCELED' || event === 'CHECKOUT_EXPIRED') {
    return { status: 'payment_grace', paymentMethodStatus: 'missing' };
  }
  if (event === 'SUBSCRIPTION_DELETED') {
    return { status: 'canceled', paymentMethodStatus: null };
  }
  if (event === 'SUBSCRIPTION_INACTIVATED' || event === 'SUBSCRIPTION_UPDATED') {
    return { status: null, paymentMethodStatus: null };
  }
  if (event === 'SUBSCRIPTION_CREATED') {
    return { status: null, paymentMethodStatus: null };
  }
  if (event === 'PAYMENT_CONFIRMED') return { status: 'active', paymentMethodStatus: 'valid' };
  if (event === 'PAYMENT_OVERDUE') return { status: 'past_due', paymentMethodStatus: 'failed' };
  if (
    event === 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'
    || event === 'PAYMENT_REPROVED_BY_RISK_ANALYSIS'
    || event === 'PAYMENT_REFUNDED'
    || event === 'PAYMENT_CHARGEBACK_REQUESTED'
  ) {
    return { status: 'payment_grace', paymentMethodStatus: 'failed' };
  }
  return { status: null, paymentMethodStatus: null };
}

async function referenceFromCheckoutSession(admin: AdminClient, providerCheckoutId: string | null) {
  if (!providerCheckoutId) {
    return {
      checkoutSessionId: null,
      businessId: null,
      planCode: null,
      action: null,
      request: null,
    };
  }

  const { data: session, error: sessionError } = await admin
    .from('billing_checkout_sessions')
    .select('id, business_id, plan_code, action, metadata')
    .eq('provider', ASAAS_PROVIDER)
    .eq('provider_checkout_id', providerCheckoutId)
    .maybeSingle();
  if (sessionError) throw sessionError;
  if (session) {
    return {
      checkoutSessionId: session.id,
      businessId: session.business_id,
      planCode: session.plan_code,
      action: session.action,
      request: ((session.metadata || {}).checkout_request || null) as Record<string, unknown> | null,
    };
  }

  const { data: event, error: eventError } = await admin
    .from('billing_events')
    .select('business_id, payload')
    .eq('provider', ASAAS_PROVIDER)
    .eq('provider_event_id', `checkout:${providerCheckoutId}`)
    .maybeSingle();
  if (eventError) throw eventError;

  const eventPayload = (event?.payload || {}) as Record<string, unknown>;
  const request = (eventPayload.checkout_request || {}) as Record<string, unknown>;
  const checkout = (eventPayload.checkout || {}) as Record<string, unknown>;
  const parsed = parseExternalReference(request.externalReference || checkout.externalReference);

  return {
    checkoutSessionId: parsed.checkoutSessionId,
    businessId: event?.business_id || parsed.businessId,
    planCode: scalarId(request.planCode)?.toLowerCase() || parsed.planCode,
    action: scalarId(request.action)?.toLowerCase() || parsed.action,
    request,
  };
}

async function syncPaidUpgrade(admin: AdminClient, eventId: string, workerId: string, signal?: AbortSignal, request: typeof fetch = fetch): Promise<BillingEventOutcome> {
  const args = { p_event_id: eventId, p_worker_id: workerId };
  const { data: authorization, error: prepareError } = await admin.rpc('prepare_paid_billing_event_upgrade', args);
  if (prepareError) throw prepareError;
  if (authorization?.action !== 'sync') {
    if (!['already_handled', 'duplicate', 'claim_lost'].includes(authorization?.action)) {
      throw new Error('paid_upgrade_authorization_missing');
    }
    return { outcome: 'ignored', note: 'paid_upgrade_' + authorization.action };
  }

  const subscriptionId = String(authorization.subscription_id);
  const priceCents = Number(authorization.price_cents);
  const reference = `comvaga-subscription:${authorization.plan_code}`;
  let providerResponse: Record<string, unknown> | null = null;
  if (authorization.recovery) {
    const observed = await getAsaasSubscription(subscriptionId, signal, request);
    if (observed.id === subscriptionId && observed.status === 'ACTIVE'
        && typeof observed.value === 'number' && Math.round(observed.value * 100) === priceCents
        && observed.externalReference === reference) {
      const charges = await listAsaasSubscriptionCharges(subscriptionId, 'worker', signal, request);
      if (charges.every((charge) => charge.status !== 'PENDING' || charge.valueCents === priceCents)) {
        providerResponse = observed;
      }
    }
  }

  if (!providerResponse) {
    if (authorization.recovery) {
      const { data: current, error } = await admin.rpc('prepare_paid_billing_event_upgrade', args);
      if (error) throw error;
      if (current?.action !== 'sync') return { outcome: 'ignored', note: 'paid_upgrade_authorization_changed' };
    }
    providerResponse = await updateAsaasSubscriptionValueFromSync({
      provider_subscription_id: subscriptionId,
      provider_sync_target_plan_code: authorization.plan_code,
      provider_sync_target_plan_name: authorization.plan_name,
      provider_sync_target_price_cents: priceCents,
    }, signal, request);
  }

  const { data: confirmed, error: confirmError } = await admin.rpc('confirm_paid_billing_event_upgrade', {
    ...args,
    p_provider_confirmation: providerResponse,
  });
  if (confirmError) throw confirmError;
  return confirmed === true ? { outcome: 'processed' } : { outcome: 'ignored', note: 'paid_upgrade_claim_lost' };
}

export async function processAsaasBillingEvent(
  admin: AdminClient,
  event: Record<string, unknown>,
  workerId: string,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<BillingEventOutcome> {
  const eventId = String(event.id || '');
  const providerEventId = String(event.provider_event_id || '');
  const payload = (event.payload || {}) as Record<string, unknown>;
  const eventType = String(event.event_type || payload.event || '');
  if (!eventId || !providerEventId || !eventType) throw new Error('invalid_billing_event');

  const entity = entityFromPayload(payload);
  const checkout = checkoutFromPayload(payload);
  const directReference = parseExternalReference(
    entity.externalReference || payload.externalReference || checkout.externalReference,
  );
  const customerId = providerCustomerId(entity);
  const subscriptionId = providerSubscriptionId(payload, entity);
  const providerCheckoutId = providerCheckoutSessionId(payload, entity, checkout);
  const storedReference = await referenceFromCheckoutSession(admin, providerCheckoutId);
  const checkoutSessionId = scalarId(event.checkout_session_id)
    || directReference.checkoutSessionId
    || storedReference.checkoutSessionId;
  let businessId = scalarId(event.business_id)
    || directReference.businessId
    || storedReference.businessId;
  const planCode = directReference.planCode || storedReference.planCode;
  const action = directReference.action || storedReference.action;

  if (!businessId && !customerId && !subscriptionId && !providerCheckoutId) {
    return { outcome: 'ignored', note: 'ignored_unlinked_event' };
  }

  if (checkoutSessionId && !event.checkout_session_id) {
    const { error: linkError } = await admin
      .from('billing_events')
      .update({ checkout_session_id: checkoutSessionId })
      .eq('id', eventId);
    if (linkError) throw linkError;
  }

  const normalizedEventType = eventType.toUpperCase();
  const checkoutLifecycleEvents = new Set([
    'CHECKOUT_CREATED',
    'CHECKOUT_PAID',
    'CHECKOUT_CANCELED',
    'CHECKOUT_EXPIRED',
  ]);
  const recoveredCheckoutUrl = checkoutSessionId && providerCheckoutId
    && checkoutLifecycleEvents.has(normalizedEventType)
    ? checkoutUrlFor(providerCheckoutId)
    : null;
  const { error: checkoutEventError } = await admin.rpc('apply_billing_checkout_event_with_url', {
    p_event_id: eventId,
    p_checkout_url: recoveredCheckoutUrl,
  });
  if (checkoutEventError) throw checkoutEventError;

  if (action === 'upgrade' || action === 'upgrade_proration') {
    if (normalizedEventType !== 'PAYMENT_CONFIRMED') return { outcome: 'processed' };
    if (!checkoutSessionId) throw new Error('upgrade_checkout_session_missing');
    return syncPaidUpgrade(admin, eventId, workerId, signal, request);
  }

  if (action === 'subscription' && checkoutLifecycleEvents.has(normalizedEventType)) {
    return { outcome: 'processed' };
  }

  let newSubscriptionPayment = false;
  let suspendedExistingSubscriptionPayment = false;
  if (normalizedEventType === 'PAYMENT_CONFIRMED') {
    if (!subscriptionId) throw new Error('confirmed_subscription_reference_missing');
    const { data: currentSubscription, error: currentSubscriptionError } = await admin
      .from('business_subscriptions')
      .select('business_id, provider_status, reactivation_request_id')
      .eq('provider', ASAAS_PROVIDER)
      .eq('provider_subscription_id', subscriptionId)
      .maybeSingle();
    if (currentSubscriptionError) throw currentSubscriptionError;
    let historicalBusinessId: string | null = null;
    if (!currentSubscription?.business_id) {
      const { data: historicalSession, error: historicalError } = await admin
        .from('billing_checkout_sessions')
        .select('business_id')
        .eq('action', 'subscription')
        .eq('status', 'paid')
        .eq('origin_provider_status', 'EXPIRED')
        .eq('origin_provider_subscription_id', subscriptionId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (historicalError) throw historicalError;
      historicalBusinessId = historicalSession?.business_id || null;
      if (historicalBusinessId) {
        if (businessId && businessId !== historicalBusinessId) throw new Error('historical_subscription_business_mismatch');
        businessId = historicalBusinessId;
        await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, undefined, 'worker', signal, request);
      }
    }
    newSubscriptionPayment = !currentSubscription?.business_id && !historicalBusinessId;
    suspendedExistingSubscriptionPayment = !!currentSubscription?.business_id
      && (['INACTIVE', 'EXPIRED'].includes(String(currentSubscription.provider_status || '').toUpperCase())
        || Boolean(currentSubscription.reactivation_request_id));
    if (newSubscriptionPayment && (!checkoutSessionId || !businessId || action !== 'subscription')) {
      throw new Error('confirmed_subscription_not_found');
    }
    if (newSubscriptionPayment) {
      const { data: checkoutSession, error: checkoutSessionError } = await admin
        .from('billing_checkout_sessions')
        .select('business_id, origin_provider_subscription_id, origin_provider_status')
        .eq('id', checkoutSessionId)
        .eq('action', 'subscription')
        .eq('status', 'paid')
        .maybeSingle();
      if (checkoutSessionError) throw checkoutSessionError;
      if (!checkoutSession || checkoutSession.business_id !== businessId) {
        throw new Error('confirmed_subscription_checkout_mismatch');
      }
      if (checkoutSession.origin_provider_status === 'EXPIRED' && checkoutSession.origin_provider_subscription_id) {
        await reconcileAsaasSubscriptionCharges(admin, businessId, checkoutSession.origin_provider_subscription_id, undefined, 'worker', signal, request);
      }
    }
    if (currentSubscription?.business_id && currentSubscription.provider_status !== 'DELETED') {
      await reconcileAsaasSubscriptionCharges(admin, currentSubscription.business_id, subscriptionId, undefined, 'worker', signal, request);
    }
  }

  const mapped = mapEvent(normalizedEventType, entity);
  // The database preserves the confirmed access state for suspended subscriptions;
  // the provider reconciliation below decides lifecycle changes.
  const { data: processed, error: processError } = await admin.rpc('process_gateway_event', {
    p_event_id: eventId,
    p_provider: ASAAS_PROVIDER,
    p_provider_event_id: providerEventId,
    p_business_id: businessId,
    p_provider_customer_id: customerId,
    p_provider_subscription_id: subscriptionId,
    p_provider_status: providerStatus(entity),
    p_plan_code: planCode,
    p_payment_method_status: mapped.paymentMethodStatus,
    p_status: mapped.status,
    p_current_period_start: currentPeriodStart(normalizedEventType, entity),
    p_current_period_end: currentPeriodEnd(normalizedEventType, entity),
    p_canceled_at: null,
  });

  if (processError) {
    if (String(processError.message || '').includes('subscription_not_found')) {
      return { outcome: 'ignored', note: 'ignored_subscription_not_found' };
    }
    throw processError;
  }

  if (newSubscriptionPayment && !processed?.ignored) {
    const linkedBusinessId = String(processed?.business_id || '');
    if (!linkedBusinessId || linkedBusinessId !== businessId || !subscriptionId) {
      throw new Error('confirmed_subscription_business_mismatch');
    }
    await reconcileAsaasSubscriptionCharges(admin, linkedBusinessId, subscriptionId, undefined, 'worker', signal, request);
  }

  const subscriptionToReconcile = (normalizedEventType.startsWith('SUBSCRIPTION_')
      || suspendedExistingSubscriptionPayment || newSubscriptionPayment)
    && subscriptionId && !processed?.ignored
    ? { businessId: businessId || String(processed?.business_id || ''), subscriptionId }
    : undefined;
  if (subscriptionToReconcile && !subscriptionToReconcile.businessId) {
    throw new Error('subscription_reconciliation_business_not_found');
  }
  return {
    outcome: processed?.ignored ? 'ignored' : 'processed',
    note: processed?.ignored ? String(processed.reason || 'ignored_gateway_event') : undefined,
    subscriptionToReconcile,
  };
}
