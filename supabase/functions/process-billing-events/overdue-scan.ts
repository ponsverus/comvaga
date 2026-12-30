import { listAsaasChargePage, readAsaasCharge, reconcileAsaasSubscriptionCharges, todayInSaoPaulo, type AsaasCharge } from '../_shared/asaas-charges.ts';
import { reconcileAsaasSubscriptionState } from '../_shared/asaas-subscription-state.ts';
import { createAdminClient } from '../_shared/supabase.ts';
import { parseRetryAfter } from '../_shared/retry-after.ts';

type Admin = ReturnType<typeof createAdminClient>;
type Work = { phase: string; offset?: number; overdue?: string[]; verified?: string[]; future?: { id: string; dueDate: string }[]; date?: string };
type Cycle = { id: string; claim_token: string; status: string; business_id: string | null; provider_subscription_id: string; work: Work; summary: Record<string, number>; step_failures: number };
class ProviderPause extends Error {
  readonly seconds: number;
  constructor(seconds: number) { super('asaas_overdue_provider_pause'); this.seconds = seconds; }
}
const isOverdue = (c: AsaasCharge, today: string) => ['PENDING', 'OVERDUE'].includes(c.status) && c.dueDate < today;
const isFuture = (c: AsaasCharge, today: string) => c.status === 'PENDING' && c.dueDate > today;
function providerWait(response: Response) {
  return Math.max(60, parseRetryAfter(response.headers.get('Retry-After'))
    ?? (Number(response.headers.get('RateLimit-Reset')) || 60));
}
async function providerWrite(path: string, method: string, body?: object, signal?: AbortSignal, request: typeof fetch = fetch) {
  const response = await request(`${Deno.env.get('ASAAS_BASE_URL')?.replace(/\/+$/, '')}${path}`, {
    method, headers: { access_token: Deno.env.get('ASAAS_API_KEY') || '', accept: 'application/json',
      'content-type': 'application/json', 'User-Agent': 'Comvaga/1.0' },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  if (response.status === 429) { await response.body?.cancel(); throw new ProviderPause(providerWait(response)); }
  const ok = response.ok;
  await response.body?.cancel();
  if (!ok) throw new Error(`asaas_overdue_write_${response.status}`);
}
async function rpc(admin: Admin, name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw error;
  return data;
}
const add = (summary: Record<string, number>, key: string, value = 1) => { summary[key] = (summary[key] || 0) + value; };

/** Explicit resumable phases. Payment IDs are candidates, never authority to mutate. */
export async function processOverdueScan(admin: Admin, runId: string | null, cycleId: string | null, now = Date.now, request: typeof fetch = fetch) {
  const started = now();
  const deadline = AbortSignal.timeout(80_000);
  let c: Cycle | null = await rpc(admin, 'claim_overdue_scan', { p_run_id: runId, p_cycle_id: cycleId });
  if (!c) return { status: 'not_claimed' };
  const id = c.id, token = c.claim_token;
  const save = async (work: Work, summary: Record<string, number>, advance = false) => {
    c = await rpc(admin, 'checkpoint_overdue_scan', { p_id: id, p_claim: token, p_work: work, p_summary: summary, p_advance: advance });
    if (!c) throw new Error('overdue_scan_lease_lost');
  };
  const release = (error: string | null, seconds: number) => rpc(admin, 'release_overdue_scan', {
    p_id: id, p_claim: token, p_error: error, p_retry_after: seconds,
  });
  try {
    if (!c.business_id) await save(c.work, c.summary);
    while (c && c.status === 'running') {
      // No phase contains an unbounded provider loop. Leave room for DB checkpoint/finalization.
      const work = c.work, summary = { ...c.summary }, today = todayInSaoPaulo();
      const reserve = work.phase === 'suspend' ? 85_000 : work.phase === 'confirm' ? 65_000 : 35_000;
      if (deadline.aborted || now() - started + reserve > 100_000) break;
      const businessId = c.business_id!, subscriptionId = c.provider_subscription_id;
      const { data: current, error } = await admin.from('business_subscriptions')
        .select('provider,provider_subscription_id,provider_sync_status,reactivation_request_id,provider_status,cancel_at,canceled_at')
        .eq('business_id', businessId).maybeSingle();
      if (error) throw error;
      if (current?.provider !== 'asaas' || current.provider_subscription_id !== subscriptionId
        || current.provider_sync_status !== 'synced' || current.reactivation_request_id
        || !['ACTIVE', 'INACTIVE'].includes(current.provider_status)
        || (current.provider_status === 'ACTIVE' && (current.cancel_at || current.canceled_at))) {
        add(summary, 'skipped'); await save({ phase: 'scan' }, summary, true); continue;
      }
      // A resumed multi-page observation must not mix local dates or indefinitely old candidate lists.
      if (work.date && work.date !== today) { await save({ phase: 'scan', offset: 0, overdue: [], date: today }, summary); continue; }
      if (work.phase === 'scan' || work.phase === 'cleanup_scan') {
        const offset = work.offset || 0;
        const page = await listAsaasChargePage(subscriptionId, offset, deadline, request);
        await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, page.charges);
        const overdue = [...new Set([...(work.overdue || []), ...page.charges.filter(charge => isOverdue(charge, today)).map(charge => charge.id)])];
        const future = [...new Map([...(work.future || []), ...page.charges.filter(charge => isFuture(charge, today))]
          .map(charge => [charge.id, { id: charge.id, dueDate: charge.dueDate }])).values()];
        if (page.hasMore) {
          if (offset >= 9900) throw new Error('asaas_charge_lookup_too_many_pages');
          await save({ ...work, offset: offset + 100, date: today, ...(work.phase === 'scan' ? { overdue } : { future }) }, summary);
        } else if (work.phase === 'scan') {
          if (overdue.length < 2) { add(summary, 'inspected'); add(summary, 'skipped'); await save({ phase: 'scan' }, summary, true); }
          else await save({ phase: 'verify', overdue, verified: [], date: today }, summary);
        } else await save({ phase: 'delete', future, date: today }, summary);
      } else if (work.phase === 'verify') {
        const pending = [...(work.overdue || [])], verified = [...(work.verified || [])];
        const payment = await readAsaasCharge(pending.shift()!, subscriptionId, deadline, request);
        if (payment) {
          await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, [payment]);
          if (isOverdue(payment, today)) verified.push(payment.id);
        }
        if (verified.length >= 2) await save({ phase: 'suspend', verified, date: today }, summary);
        else if (pending.length) await save({ ...work, overdue: pending, verified }, summary);
        else { add(summary, 'inspected'); add(summary, 'skipped'); await save({ phase: 'scan' }, summary, true); }
      } else if (work.phase === 'suspend') {
        // Freshly re-read both payments immediately before changing the recurrence.
        let eligible = true;
        for (const paymentId of work.verified || []) {
          const payment = await readAsaasCharge(paymentId, subscriptionId, deadline, request);
          if (!payment || !isOverdue(payment, today)) eligible = false;
          if (payment) await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, [payment]);
        }
        if (!eligible || work.verified?.length !== 2) { await save({ phase: 'scan', offset: 0, overdue: [], date: today }, summary); continue; }
        // Read provider state without mutating local state in this phase (its confirmation is separate).
        const state = await readSubscription(subscriptionId, deadline, request);
        if (!['ACTIVE', 'INACTIVE'].includes(state)) { add(summary, 'skipped'); await save({ phase: 'scan' }, summary, true); continue; }
        // Renew and fence the lease immediately before the external mutation.
        if (!await rpc(admin, 'authorize_overdue_mutation', { p_id: id, p_claim: token })) throw new Error('overdue_scan_lease_lost');
        if (state === 'ACTIVE') await providerWrite(`/subscriptions/${encodeURIComponent(subscriptionId)}`, 'PUT', { status: 'INACTIVE' }, deadline, request);
        await save({ phase: 'confirm', date: today }, summary);
      } else if (work.phase === 'confirm') {
        const state = await reconcileAsaasSubscriptionState(admin, businessId, subscriptionId, { deletedLookupPages: 0, signal: deadline, request });
        if (state !== 'INACTIVE') throw new Error('asaas_subscription_inactive_not_confirmed');
        add(summary, 'eligible');
        await save({ phase: 'cleanup_scan', offset: 0, future: [], date: today }, summary);
      } else if (work.phase === 'delete') {
        const pending = [...(work.future || [])];
        if (!pending.length) { add(summary, 'inspected'); await save({ phase: 'scan' }, summary, true); continue; }
        const candidate = pending.shift()!;
        const paymentId = candidate.id;
        const payment = await readAsaasCharge(paymentId, subscriptionId, deadline, request);
        if (payment) await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, [payment]);
        if (payment && isFuture(payment, today)) {
          // Recheck current provider state as well: a reactivated recurrence must not be cleaned up.
          if (await readSubscription(subscriptionId, deadline, request) !== 'INACTIVE') { add(summary, 'skipped'); await save({ phase: 'scan' }, summary, true); continue; }
          if (!await rpc(admin, 'authorize_overdue_mutation', { p_id: id, p_claim: token })) throw new Error('overdue_scan_lease_lost');
          try { await providerWrite(`/payments/${encodeURIComponent(paymentId)}`, 'DELETE', undefined, deadline, request); }
          catch (error) {
            if (error instanceof ProviderPause || (error && typeof error === 'object' && 'retryAfterSeconds' in error && Number(error.retryAfterSeconds)>0)) throw error;
            const observed = await readAsaasCharge(paymentId, subscriptionId, deadline, request);
            if (observed && ['CONFIRMED', 'RECEIVED'].includes(observed.status)) {
              await reconcileAsaasSubscriptionCharges(admin, businessId, subscriptionId, [observed]);
              add(summary, 'future_charges_settled_during_cleanup');
              await save({ ...work, future: pending }, summary); continue;
            }
            if (observed && observed.status !== 'DELETED') throw error;
          }
          const recorded = await rpc(admin, 'record_asaas_deleted_future_charge', {
            p_business_id: businessId, p_provider_subscription_id: subscriptionId,
            p_provider_payment_id: paymentId, p_due_date: payment.dueDate,
          });
          if (!['recorded', 'settled'].includes(recorded?.result)) throw new Error('future_charge_delete_local_record_failed');
          add(summary, recorded.result === 'recorded' ? 'future_charges_deleted' : 'future_charges_settled_during_cleanup');
        } else if (!payment || payment.status === 'DELETED') {
          const recorded = await rpc(admin, 'record_asaas_deleted_future_charge', {
            p_business_id: businessId, p_provider_subscription_id: subscriptionId,
            p_provider_payment_id: paymentId, p_due_date: candidate.dueDate,
          });
          if (!['recorded', 'settled'].includes(recorded?.result)) throw new Error('future_charge_delete_local_record_failed');
          add(summary, 'already_deleted');
        }
        await save({ ...work, future: pending }, summary);
      } else throw new Error('overdue_scan_invalid_phase');
    }
    if (c?.status === 'running') {
      if (!await release(null, 0)) throw new Error('overdue_scan_release_unconfirmed');
      return { status: 'continued', cycle_id: id };
    }
    return { status: 'completed', cycle_id: id, ...c?.summary };
  } catch (error) {
    if (error instanceof Error && error.message === 'overdue_scan_lease_lost') throw error;
    if (deadline.aborted) {
      if (!await release(null, 0)) throw new Error('overdue_scan_release_unconfirmed');
      return { status: 'continued', cycle_id: id };
    }
    console.error('Daily overdue step interrupted:', { cycle_id: id, business_id: c?.business_id, phase: c?.work.phase, error: error instanceof Error ? error.message : 'overdue_scan_step_failed' });
    const delay = error instanceof ProviderPause ? error.seconds
      : error && typeof error === 'object' && 'retryAfterSeconds' in error && Number(error.retryAfterSeconds)>0
        ? Number(error.retryAfterSeconds) : null;
    if (delay === null && c && c.step_failures >= 2) {
      const summary = { ...c.summary }; add(summary, 'failed');
      await save({ phase: 'scan' }, summary, true);
      if (c?.status === 'completed') return { status: 'completed_with_errors', cycle_id: id, ...c.summary };
      if (!await release(null, 0)) throw new Error('overdue_scan_release_unconfirmed');
      return { status: 'continued', cycle_id: id };
    }
    if (!await release(delay === null ? 'overdue_scan_step_failed' : null, delay ?? 60)) throw new Error('overdue_scan_release_unconfirmed');
    return { status: delay === null ? 'retryable' : 'provider_paused', cycle_id: id };
  }
}
async function readSubscription(id: string, signal?: AbortSignal, request: typeof fetch = fetch): Promise<string> {
  const response = await request(`${Deno.env.get('ASAAS_BASE_URL')?.replace(/\/+$/, '')}/subscriptions/${encodeURIComponent(id)}`, {
    headers: { access_token: Deno.env.get('ASAAS_API_KEY') || '', accept: 'application/json', 'User-Agent': 'Comvaga/1.0' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  if (response.status === 429) { await response.body?.cancel(); throw new ProviderPause(providerWait(response)); }
  if (!response.ok) throw new Error('asaas_subscription_read_failed');
  const body = await response.json();
  if (body.id !== id) throw new Error('asaas_subscription_identity_mismatch');
  return body.deleted === true ? 'DELETED' : String(body.status).toUpperCase();
}
