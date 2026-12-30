import { createBackgroundAsaasFetch } from '../_shared/asaas-background.ts';
import { processBillingReconciliation } from './reconciliation.ts';
import { processOverdueScan } from './overdue-scan.ts';
import { jsonResponse } from '../_shared/cors.ts';
import { processAsaasBillingEvent } from '../_shared/asaas-billing.ts';
import { reconcileAsaasSubscriptionState } from '../_shared/asaas-subscription-state.ts';
import { processPendingSubscriptionProviderSyncs } from '../_shared/billing-provider-sync.ts';
import { createAdminClient } from '../_shared/supabase.ts';

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message || 'billing_event_processing_failed');
  }
  return String(error || 'billing_event_processing_failed');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, req);

  const workerSecret = req.headers.get('x-billing-worker-secret') || '';
  if (!workerSecret) return jsonResponse({ error: 'unauthorized' }, 401, req);

  const control = createAdminClient(8000);
  const providerRequest = createBackgroundAsaasFetch(control);
  const deadline = AbortSignal.timeout(80_000);
  const admin = createAdminClient(8000, deadline);
  const startedAt = Date.now();
  const { data: authorized, error: authorizationError } = await control.rpc('validate_billing_worker_secret', {
    p_worker_secret: workerSecret,
  });
  if (authorizationError) {
    console.error('billing worker authentication failed:', authorizationError);
    return jsonResponse({ error: 'billing_worker_authentication_failed' }, 500, req);
  }
  if (authorized !== true) return jsonResponse({ error: 'unauthorized' }, 401, req);

  const body = await req.json().catch(() => ({}));
  const billingWorkerRunId = typeof body?.billing_worker_run_id === 'string'
    ? body.billing_worker_run_id : null;
  // Daily slices never repeat event processing, provider sync or other hourly stages.
  if (body?.run_overdue_subscription_suspension === true || typeof body?.overdue_cycle_id === 'string') {
    try {
      const result = await processOverdueScan(createAdminClient(8000),
        body?.run_overdue_subscription_suspension === true ? billingWorkerRunId : null,
        typeof body?.overdue_cycle_id === 'string' ? body.overdue_cycle_id : null, Date.now, providerRequest);
      if (billingWorkerRunId) {
        const { error } = await control.rpc('complete_billing_worker_run', {
          p_run_id: billingWorkerRunId, p_summary: { overdue_subscription_suspension: result },
        });
        if (error) throw error;
      }
      return jsonResponse(result, 200, req);
    } catch (error) {
      console.error('Daily overdue slice failed:', errorMessage(error));
      return jsonResponse({ error: 'overdue_scan_slice_failed' }, 500, req);
    }
  }
  const requestedLimit = Number(body?.limit || 20);
  const limit = Math.min(50, Math.max(1, Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20));
  const syncLimit = Math.min(25, Math.max(1, Number(body?.sync_limit || 10)));
  const workerId = `edge:${crypto.randomUUID()}`;

  const { data: events, error: claimError } = body?.maintenance_only === true ? { data: [], error: null } : await control.rpc('claim_billing_events', {
    p_worker_secret: workerSecret,
    p_worker_id: workerId,
    p_limit: limit,
  });
  if (claimError) {
    const status = String(claimError.message || '').includes('invalid_worker_secret') ? 401 : 500;
    console.error('billing event claim failed:', claimError);
    return jsonResponse({ error: status === 401 ? 'unauthorized' : 'billing_event_claim_failed' }, status, req);
  }

  const summary = {
    claimed: Array.isArray(events) ? events.length : 0,
    processed: 0,
    ignored: 0,
    retryable: 0,
    dead_letter: 0,
    provider_sync: {
      claimed: 0,
      synced: 0,
      retryable: 0,
      failed: 0,
      paused: false,
    },
    reconciliation: { phases: 0, businesses: 0, deferred: 0, failed: 0 },
    continued: false,
  };

  const finish = async () => {
    if (billingWorkerRunId) {
      const { error } = await control.rpc('complete_billing_worker_run', { p_run_id: billingWorkerRunId, p_summary: summary });
      if (error) return jsonResponse({ error: 'billing_worker_completion_failed' }, 500, req);
    }
    return jsonResponse(summary, 200, req);
  };

  for (const event of events || []) {
    if (deadline.aborted || Date.now() - startedAt > 20_000) { summary.continued = true; break; }
    let processingStarted = false;
    try {
      const { data: started, error: startError } = await control.rpc('begin_billing_event_processing', {
        p_event_id: event.id,
        p_worker_id: workerId,
      });
      if (startError) throw startError;
      if (started !== true) continue;
      processingStarted = true;

      if (String(event.provider || '').toLowerCase() !== 'asaas') {
        throw new Error(`unsupported_billing_provider:${String(event.provider || '')}`);
      }

      const outcome = await processAsaasBillingEvent(admin, event, workerId, deadline, providerRequest);
      if (outcome.subscriptionToReconcile) {
        await reconcileAsaasSubscriptionState(
          admin,
          outcome.subscriptionToReconcile.businessId,
          outcome.subscriptionToReconcile.subscriptionId,
          {
            eventId: String(event.id),
            eventType: String(event.event_type || '').toUpperCase(),
            eventPayload: (event.payload || {}) as Record<string, unknown>,
            attemptCount: Number(event.attempt_count || 0),
            signal: deadline,
            request: providerRequest,
          },
        );
      }
      const { data: finishResult, error: finishError } = await control.rpc('finish_billing_event', {
        p_event_id: event.id,
        p_outcome: outcome.outcome,
        p_note: outcome.note || null,
        p_worker_id: workerId,
      });
      if (finishError) throw finishError;
      if (finishResult?.applied !== true) continue;
      summary[outcome.outcome] += 1;
    } catch (error) {
      if (!processingStarted) {
        console.error(`billing event ${String(event.id || '')} start failed:`, error);
        continue;
      }
      const message = errorMessage(error);
      const providerDelay = error && typeof error === 'object' && 'retryAfterSeconds' in error ? Number(error.retryAfterSeconds) : 0;
      if (providerDelay > 0) {
        const { error: deferError } = await control.rpc('defer_billing_event', {
          p_event: event.id, p_worker: workerId, p_seconds: Math.ceil(providerDelay),
        });
        if (deferError) console.error('billing event provider wait could not be saved');
        summary.continued = true;
        break;
      }
      const { data: retryResult, error: retryError } = await control.rpc('retry_billing_event', {
        p_event_id: event.id,
        p_error: message,
        p_worker_id: workerId,
      });
      if (retryError) {
        console.error(`billing event ${String(event.id || '')} retry scheduling failed:`, retryError, error);
        continue;
      }
      if (retryResult?.applied !== true) continue;
      console.error(`billing event ${String(event.id || '')} failed:`, error);
      if (retryResult?.processing_status === 'dead_letter') summary.dead_letter += 1;
      else summary.retryable += 1;
    }
  }

  const { error: releaseError } = await control.rpc('release_unstarted_billing_events', { p_worker: workerId });
  if (releaseError) return jsonResponse({ error: 'billing_event_release_failed' }, 500, req);
  if (!deadline.aborted && Date.now() - startedAt < 35_000 && body?.maintenance_only !== true) {
    try { summary.provider_sync = await processPendingSubscriptionProviderSyncs(admin, workerSecret, syncLimit, { signal: deadline,
            request: providerRequest, now: Date.now, deadlineAt: startedAt + 70_000 }); }
    catch (error) { console.error('subscription provider sync interrupted:', errorMessage(error)); summary.continued = true; }
  }
  // Webhook fan-out handles its events only. Periodic and continuation runs own reconciliation.
  if (!deadline.aborted && (body?.maintenance_only === true || body?.run_reconciliation === true)) {
    summary.reconciliation = await processBillingReconciliation(admin, control, deadline, Date.now, providerRequest);
  }

  return finish();
});
