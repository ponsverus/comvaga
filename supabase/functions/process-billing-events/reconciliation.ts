import { createAdminClient } from '../_shared/supabase.ts';
import { AsaasObservationUnavailable, readAsaasSubscriptionDetails, readCurrentSubscription, reconcileAsaasSubscriptionState } from '../_shared/asaas-subscription-state.ts';
import { listAsaasSubscriptionCharges, reconcileAsaasSubscriptionCharges, validCalendarDate } from '../_shared/asaas-charges.ts';
import { parseRetryAfter } from '../_shared/retry-after.ts';

type Admin = ReturnType<typeof createAdminClient>;
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error); }
function providerRetryDelay(error: unknown): number | null {
  const delay = error && typeof error === 'object' && 'retryAfterSeconds' in error
    ? Number(error.retryAfterSeconds) : 0;
  return Number.isFinite(delay) && delay > 0 ? Math.ceil(delay) : null;
}
async function recordPendingReturn(
  admin: ReturnType<typeof createAdminClient>, kind: 'reactivation' | 'cancel',
  businessId: string, requestId: string,
) {
  const { error } = await admin.rpc('record_monitor_pending_return', {
    p_business_id: businessId, p_kind: kind, p_request_id: requestId,
  });
  if (error) console.error(kind + ' monitor count failed:', error);
}

async function recordVerificationFailure(
  admin: ReturnType<typeof createAdminClient>, kind: 'reactivation' | 'cancel',
  businessId: string, requestId: string,
  failureKind: 'provider_unavailable' | 'local_reconciliation_failed', error: unknown,
) {
  const { error: monitorError } = await admin.rpc('record_monitor_verification_failure', {
    p_business_id: businessId, p_kind: kind, p_request_id: requestId,
    p_failure_kind: failureKind,
    p_error: errorMessage(error),
  });
  if (monitorError) console.error(kind + ' verification failure count failed:', monitorError);
}

function asaasBaseUrl() {
  return (Deno.env.get('ASAAS_BASE_URL')?.trim() || '').replace(/\/+$/, '');
}

async function reconcilePendingOwnerBillingActions(admin: ReturnType<typeof createAdminClient>, businessId: string, signal: AbortSignal, request: typeof fetch) {
  const summary = { checked: 0, finalized: 0, released: 0, pending: 0 };
  const cutoff = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: actions, error } = await admin.from('business_subscriptions')
    .select('business_id, provider_subscription_id, provider_customer_id, billing_action_kind, billing_action_request_id, billing_action_started_at, billing_action_target_plan_code')
    .eq('business_id', businessId)
    .not('billing_action_kind', 'is', null)
    .lt('billing_action_started_at', cutoff)
    .order('billing_action_started_at', { ascending: true })
    .limit(5);
  if (error) throw error;

  for (const action of actions || []) {
    summary.checked += 1;
    const monitorRequestId = String(action.billing_action_request_id || '');
    let verificationFailure: { kind: 'provider_unavailable' | 'local_reconciliation_failed'; error: unknown } | null = null;
    try {
      const businessId = String(action.business_id);
      const subscriptionId = String(action.provider_subscription_id || '');
      const requestId = String(action.billing_action_request_id || '');
      if (!requestId) throw new Error('pending_billing_action_identity_missing');
      if (!subscriptionId) {
        if (action.billing_action_kind !== 'zero_upgrade') throw new Error('pending_billing_action_provider_missing');
        if (Date.now() - Date.parse(String(action.billing_action_started_at || '')) < 10 * 60_000) {
          summary.pending += 1;
          continue;
        }
        const { data: released, error: releaseError } = await admin.rpc('release_owner_billing_action', {
          p_business_id: businessId,
          p_request_id: requestId,
          p_reason: 'local_upgrade_not_completed',
        });
        if (releaseError) throw releaseError;
        if (released) summary.released += 1;
        else summary.pending += 1;
        continue;
      }
      const observed = await reconcileAsaasSubscriptionState(admin, businessId, subscriptionId, { signal, request });
      if (observed === 'DELETED') {
        summary.finalized += 1;
        continue;
      }
      if (action.billing_action_kind === 'zero_upgrade') {
        const planCode = String(action.billing_action_target_plan_code || '');
        const { data: plan, error: planError } = await admin.from('billing_plans')
          .select('code, price_cents').eq('code', planCode).maybeSingle();
        if (planError) throw planError;
        if (!plan) throw new Error('pending_upgrade_target_missing');
        const details = await readAsaasSubscriptionDetails(subscriptionId, signal, request);
        const matches = String(details.externalReference || '') === `comvaga-subscription:${planCode}`
          && Math.round(Number(details.value) * 100) === Number(plan.price_cents)
          && details.deleted !== true;
        if (matches) {
          const { error: applyError } = await admin.rpc('apply_paid_business_plan_upgrade', {
            p_business_id: businessId,
            p_plan_code: planCode,
            p_provider_event_id: `zero_upgrade_reconcile:${requestId}`,
            p_provider_payload: {
              action: 'zero_proration_upgrade_reconciliation',
              billing_action_request_id: requestId,
              provider_response: details,
            },
          });
          if (applyError) throw applyError;
          summary.finalized += 1;
          continue;
        }
      }
      const ageMs = Date.now() - Date.parse(String(action.billing_action_started_at || ''));
      if (ageMs < 10 * 60_000) {
        if (action.billing_action_kind === 'cancel') {
          await recordPendingReturn(admin, 'cancel', businessId, requestId);
        }
        summary.pending += 1;
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      let secondState: string;
      try {
        secondState = await readCurrentSubscription(subscriptionId, action.provider_customer_id || null, 10, signal, request);
      } catch (lookupError) {
        // Normalize cancellation lookup errors without counting them here.
        if (action.billing_action_kind !== 'cancel' || lookupError instanceof AsaasObservationUnavailable) throw lookupError;
        throw new AsaasObservationUnavailable(errorMessage(lookupError), { retryAfterSeconds: providerRetryDelay(lookupError) });
      }
      if (secondState !== observed) {
        if (action.billing_action_kind === 'cancel') {
          verificationFailure = { kind: 'provider_unavailable', error: 'asaas_subscription_state_inconclusive' };
        }
        summary.pending += 1;
        continue;
      }
      if (action.billing_action_kind === 'zero_upgrade') {
        const secondDetails = await readAsaasSubscriptionDetails(subscriptionId, signal, request);
        const targetReference = `comvaga-subscription:${String(action.billing_action_target_plan_code || '')}`;
        if (String(secondDetails.externalReference || '') === targetReference) {
          summary.pending += 1;
          continue;
        }
      }
      const { data: released, error: releaseError } = await admin.rpc('release_owner_billing_action', {
        p_business_id: businessId,
        p_request_id: requestId,
        p_reason: 'provider_state_unchanged_after_reconciliation',
      });
      if (releaseError) throw releaseError;
      if (released) summary.released += 1;
      else summary.pending += 1;
    } catch (actionError) {
      if (action.billing_action_kind === 'cancel' && monitorRequestId
        && !signal.aborted && providerRetryDelay(actionError) === null) {
        verificationFailure = {
          kind: actionError instanceof AsaasObservationUnavailable ? 'provider_unavailable' : 'local_reconciliation_failed',
          error: actionError,
        };
      }
      summary.pending += 1;
      console.error('owner billing action reconciliation pending:', action.business_id, actionError);
      throw actionError;
    } finally {
      // One monitoring write per cancellation check, never for a scheduled provider wait.
      if (verificationFailure && monitorRequestId) {
        try {
          await recordVerificationFailure(admin, 'cancel', String(action.business_id), monitorRequestId,
            verificationFailure.kind, verificationFailure.error);
        } catch (monitorError) {
          // An uncertain monitoring response must not trigger a second count or replace the financial outcome.
          console.error('cancel verification failure count failed:', monitorError);
        }
      }
    }
  }
  return summary;
}

async function reconcilePaidUpgradeCheckouts(admin: ReturnType<typeof createAdminClient>, businessId: string, signal: AbortSignal, request: typeof fetch) {
  const summary = { checked: 0, queued: 0, pending: 0 };
  const { data: sessions, error } = await admin.from('billing_checkout_sessions')
    .select('id, business_id, subscription_id, provider_checkout_id, external_reference, status, upgrade_reconcile_checked_at')
    .eq('business_id', businessId)
    .eq('action', 'upgrade_proration')
    .is('upgrade_applied_at', null)
    .not('provider_checkout_id', 'is', null)
    .in('status', ['active', 'unknown', 'paid', 'expired'])
    .order('upgrade_reconcile_checked_at', { ascending: true, nullsFirst: true })
    .limit(3);
  if (error) throw error;
  const apiKey = Deno.env.get('ASAAS_API_KEY');
  const baseUrl = asaasBaseUrl();
  if (!apiKey || !baseUrl) throw new Error('missing_asaas_credentials');

  for (const session of sessions || []) {
    summary.checked += 1;
    try {
      const url = new URL(`${baseUrl}/payments`);
      url.searchParams.set('checkoutSession', String(session.provider_checkout_id));
      url.searchParams.set('limit', '100');
      const response = await request(url, {
        headers: { access_token: apiKey, accept: 'application/json', 'User-Agent': 'Comvaga/1.0' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) {
        const delay = response.status === 429 ? Math.max(60, parseRetryAfter(response.headers.get('Retry-After'))
          ?? (Number(response.headers.get('RateLimit-Reset')) || 60)) : null;
        await response.body?.cancel();
        throw new AsaasObservationUnavailable(`asaas_checkout_payment_lookup_failed_${response.status}`, {
          status: response.status, retryAfterSeconds: delay,
        });
      }
      const page = await response.json();
      if (!Array.isArray(page?.data)) throw new Error('asaas_checkout_payment_lookup_invalid');
      const payment = page.data.find((item: Record<string, unknown>) =>
        ['CONFIRMED', 'RECEIVED'].includes(String(item.status || '').toUpperCase())
        && (!item.checkoutSession || String(item.checkoutSession) === String(session.provider_checkout_id))
        && typeof item.id === 'string');
      if (!payment) {
        const { error: checkedError } = await admin.from('billing_checkout_sessions')
          .update({ upgrade_reconcile_checked_at: new Date().toISOString() })
          .eq('id', session.id);
        if (checkedError) throw checkedError;
        summary.pending += 1;
        continue;
      }
      const providerEventId = `payment_reconcile:${payment.id}`;
      const { error: eventError } = await admin.from('billing_events').insert({
        business_id: session.business_id,
        subscription_id: session.subscription_id,
        provider: 'asaas',
        provider_event_id: providerEventId,
        event_type: 'PAYMENT_CONFIRMED',
        payload: {
          checkout: { id: session.provider_checkout_id, externalReference: session.external_reference },
          payment,
        },
        checkout_session_id: session.id,
        event_origin: 'reconciliation',
        processing_status: 'pending',
      });
      if (eventError && eventError.code !== '23505') throw eventError;
      const { error: paidError } = await admin.from('billing_checkout_sessions')
        .update({ status: 'paid', upgrade_reconcile_checked_at: new Date().toISOString() })
        .eq('id', session.id)
        .is('upgrade_applied_at', null);
      if (paidError) throw paidError;
      if (!eventError) summary.queued += 1;
      else summary.pending += 1;
    } catch (checkoutError) {
      summary.pending += 1;
      console.error('paid upgrade checkout reconciliation pending:', session.id, checkoutError);
      throw checkoutError;
    }
  }
  return summary;
}

function dateInSaoPaulo(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('downgrade_effective_date_invalid');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

async function reconcileDuePlanDowngrades(admin: ReturnType<typeof createAdminClient>, businessId: string, signal: AbortSignal, request: typeof fetch) {
  const summary = { checked: 0, applied: 0, deferred: 0, pending: 0, failed: 0 };
  const { data: subscriptions, error } = await admin.from('business_subscriptions')
    .select('id, business_id, provider_subscription_id, pending_plan_effective_at')
    .eq('provider', 'asaas')
    .eq('business_id', businessId)
    .eq('pending_plan_change_type', 'downgrade')
    .not('pending_plan_effective_at', 'is', null)
    .lte('pending_plan_effective_at', new Date().toISOString())
    .order('pending_plan_effective_at', { ascending: true })
    .limit(25);
  if (error) throw error;

  for (const subscription of subscriptions || []) {
    summary.checked += 1;
    try {
      const subscriptionId = String(subscription.provider_subscription_id || '');
      if (!subscriptionId || !subscription.pending_plan_effective_at) {
        summary.pending += 1;
        continue;
      }
      const dueDate = dateInSaoPaulo(String(subscription.pending_plan_effective_at));
      const provider = await readAsaasSubscriptionDetails(subscriptionId, signal, request);
      const charges = await listAsaasSubscriptionCharges(subscriptionId, 'worker', signal, request);
      await reconcileAsaasSubscriptionCharges(admin, subscription.business_id, subscriptionId, charges);
      const matching = charges.filter((charge) => charge.dueDate === dueDate && charge.status !== 'DELETED');
      if (matching.length !== 1) {
        summary.pending += 1;
        continue;
      }
      const charge = matching[0];
      if (!['CONFIRMED', 'RECEIVED'].includes(charge.status) || charge.valueCents === undefined) {
        summary.pending += 1;
        continue;
      }
      const futureCharge = charges
        .filter((item) => item.status !== 'DELETED' && item.dueDate > dueDate)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))[0];
      const providerNextDue = String(provider.nextDueDate || '');
      const nextDueDate = futureCharge?.dueDate
        || (validCalendarDate(providerNextDue) && providerNextDue > dueDate ? providerNextDue : null);
      const providerValue = provider.value == null ? NaN : Number(provider.value);
      const { data: outcome, error: reconcileError } = await admin.rpc('reconcile_due_plan_downgrade', {
        p_subscription_id: subscription.id,
        p_provider_subscription_id: subscriptionId,
        p_payment_id: charge.id,
        p_due_date: dueDate,
        p_payment_status: charge.status,
        p_payment_value_cents: charge.valueCents,
        p_provider_status: String(provider.status || ''),
        p_provider_value_cents: Number.isFinite(providerValue) && providerValue >= 0
          ? Math.round(providerValue * 100) : null,
        p_provider_external_reference: String(provider.externalReference || ''),
        p_next_due_date: nextDueDate,
      });
      if (reconcileError) throw reconcileError;
      if (outcome?.result === 'applied') summary.applied += 1;
      else if (outcome?.result === 'deferred') summary.deferred += 1;
      else summary.pending += 1;
    } catch (error) {
      summary.failed += 1;
      console.error('Due Asaas downgrade reconciliation failed:', subscription.business_id, error);
      throw error;
    }
  }
  return summary;
}


/** Durable, business-scoped phases. Claim identity fences late checkpoints after a lease takeover. */
export async function processBillingReconciliation(admin: Admin, control: Admin, signal: AbortSignal, now = Date.now, request: typeof fetch = fetch) {
  const started = now();
  const summary = { phases: 0, businesses: 0, deferred: 0, failed: 0 };
  while (!signal.aborted && now() - started < 45_000 && summary.phases < 100) {
    const { data: job, error } = await control.rpc('claim_billing_reconciliation');
    if (error) throw error;
    if (!job) break;
    try {
      // A phase gets the remaining invocation budget, not a new independent timeout.
      if (job.phase === 0) await reconcilePaidUpgradeCheckouts(admin, job.business_id, signal, request);
      else if (job.phase === 1) await reconcileDuePlanDowngrades(admin, job.business_id, signal, request);
      else if (job.phase === 2) await reconcilePendingOwnerBillingActions(admin, job.business_id, signal, request);
      else {
        const { data: current, error: readError } = await admin.from('business_subscriptions')
          .select('provider,provider_subscription_id,provider_status,reactivation_request_id,reactivation_requested_at')
          .eq('business_id', job.business_id).maybeSingle();
        if (readError) throw readError;
        if (current?.provider === 'asaas' && current.provider_subscription_id && current.provider_status !== 'DELETED') {
          let observed: string;
          try {
            observed = await reconcileAsaasSubscriptionState(admin, job.business_id, current.provider_subscription_id, { signal, request });
          } catch (error) {
            const providerWait = error instanceof AsaasObservationUnavailable && error.retryAfterSeconds !== null;
            if (!signal.aborted && !providerWait && current.reactivation_request_id) {
              await recordVerificationFailure(control, 'reactivation', job.business_id, current.reactivation_request_id,
                error instanceof AsaasObservationUnavailable ? 'provider_unavailable' : 'local_reconciliation_failed', error);
            }
            throw error;
          }
          if (observed === 'INACTIVE' && current.reactivation_request_id
            && Date.now() - Date.parse(current.reactivation_requested_at || '') > 10 * 60_000) {
            const { error: abortError } = await admin.rpc('abort_asaas_subscription_reactivation', {
              p_business_id: job.business_id, p_request_id: current.reactivation_request_id,
              p_reason: 'provider_still_inactive_after_timeout',
            });
            if (abortError) throw abortError;
          }
          if (current.reactivation_request_id) await recordPendingReturn(admin, 'reactivation', job.business_id, current.reactivation_request_id);
        }
      }
      const { data: advanced, error: advanceError } = await control.rpc('finish_billing_reconciliation_phase', {
        p_business: job.business_id, p_claim: job.claim_token, p_error: null, p_retry_after: null,
      });
      if (advanceError) throw advanceError;
      if (!advanced) throw new Error('billing_reconciliation_lease_lost');
      summary.phases++;
      if (job.phase === 3) summary.businesses++;
    } catch (error) {
      const delay = providerRetryDelay(error);
      const { error: releaseError } = await control.rpc('finish_billing_reconciliation_phase', {
        p_business: job.business_id, p_claim: job.claim_token,
        p_error: signal.aborted || delay !== null ? null : errorMessage(error),
        p_retry_after: delay ?? (signal.aborted ? 0 : 60),
      });
      if (releaseError) throw releaseError;
      if (delay !== null || signal.aborted) { summary.deferred++; break; }
      summary.failed++;
    }
  }
  return summary;
}
