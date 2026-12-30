import { createAdminClient } from './supabase.ts';


type AdminClient = ReturnType<typeof createAdminClient>;

type ProviderSyncStatus = Record<string, unknown> | null | undefined;

class AsaasRateLimitError extends Error {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'AsaasRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function rateLimitDelaySeconds(response: Response, detail: string) {
  const reset = response.headers.get('RateLimit-Reset')?.trim();
  const resetSeconds = reset && /^\d+(?:\.\d+)?$/.test(reset) ? Number(reset) : NaN;
  if (Number.isFinite(resetSeconds)) {
    return Math.min(86_400, Math.max(60, Math.ceil(resetSeconds) + 10));
  }
  if (/concorrentes|concurrent/i.test(detail)) return 60;
  return 43_200;
}

function retryDelayFor(error: unknown): number | null {
  const value = error && typeof error === 'object' && 'retryAfterSeconds' in error ? Number(error.retryAfterSeconds) : 0;
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

function asText(value: unknown) {
  return String(value || '').trim();
}

export function providerSyncErrorMessage(error: unknown, fallback = 'provider_sync_failed') {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message || fallback);
  }
  return String(error || fallback);
}

function centsToReais(cents: number) {
  return Number((Number(cents || 0) / 100).toFixed(2));
}

async function callAsaas(path: string, body: Record<string, unknown> | null, method = 'POST', signal?: AbortSignal, request: typeof fetch = fetch) {
  const apiKey = requiredEnv('ASAAS_API_KEY');
  const baseUrl = (requiredEnv('ASAAS_BASE_URL')).replace(/\/+$/, '');

  const response = await request(`${baseUrl}${path}`, {
    method,
    headers: {
      access_token: apiKey,
      accept: 'application/json',
      'content-type': 'application/json',
      'User-Agent': 'Comvaga/1.0',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
  });

  const responseText = await response.text().catch(() => '');
  let data: Record<string, unknown> = {};
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    const asaasError = Array.isArray(data?.errors)
      ? data.errors
        .map((item: Record<string, unknown>) => item.description || item.message || item.code)
        .filter(Boolean)
        .join(' | ')
      : data?.description || data?.message || responseText || JSON.stringify(data);
    const message = `asaas_subscription_update_failed (${response.status}): ${String(asaasError || '').trim() || 'empty_response'}`;
    if (response.status === 429) {
      throw new AsaasRateLimitError(message, rateLimitDelaySeconds(response, message));
    }
    throw new Error(message);
  }

  return data;
}

export function hasRunnableProviderSync(status: ProviderSyncStatus) {
  const syncStatus = asText(status?.provider_sync_status).toLowerCase();
  const operation = asText(status?.provider_sync_operation);
  const subscriptionId = asText(status?.subscription_id);
  return !!subscriptionId
    && !!operation
    && ['pending', 'retryable'].includes(syncStatus);
}

export async function updateAsaasSubscriptionValueFromSync(status: ProviderSyncStatus, signal?: AbortSignal, request: typeof fetch = fetch) {
  const subscriptionId = asText(
    status?.provider_sync_provider_subscription_id || status?.provider_subscription_id,
  );
  const planCode = asText(status?.provider_sync_target_plan_code);
  const planName = asText(status?.provider_sync_target_plan_name) || planCode;
  const rawPriceCents = status?.provider_sync_target_price_cents;
  const priceCents = rawPriceCents == null ? NaN : Number(rawPriceCents);

  if (!subscriptionId) throw new Error('provider_subscription_missing');
  if (!planCode || !Number.isFinite(priceCents) || priceCents < 0) {
    throw new Error('provider_sync_target_missing');
  }

  return callAsaas(`/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    value: centsToReais(priceCents),
    updatePendingPayments: true,
    externalReference: `comvaga-subscription:${planCode}`,
    description: `Plano ${planName}`,
  }, 'PUT', signal, request);
}

export async function getAsaasSubscription(subscriptionId: string, signal?: AbortSignal, request: typeof fetch = fetch) {
  return callAsaas(`/subscriptions/${encodeURIComponent(subscriptionId)}`, null, 'GET', signal, request);
}

async function reconcileProviderSyncAfterUpdateError(
  admin: AdminClient,
  status: ProviderSyncStatus,
  source: string,
  updateError: string,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
) {
  const subscriptionId = asText(
    status?.provider_sync_provider_subscription_id || status?.provider_subscription_id,
  );
  const targetPlanCode = asText(status?.provider_sync_target_plan_code);
  const rawTargetPriceCents = status?.provider_sync_target_price_cents;
  const targetPriceCents = rawTargetPriceCents == null ? NaN : Number(rawTargetPriceCents);
  if (!subscriptionId || !targetPlanCode || !Number.isFinite(targetPriceCents)) return null;

  const providerSubscription = await getAsaasSubscription(subscriptionId, signal, request);
  const providerPriceCents = Math.round(Number(providerSubscription?.value) * 100);
  if (asText(providerSubscription?.id) !== subscriptionId
    || String(providerSubscription?.status || '').toUpperCase() !== 'ACTIVE'
    || !Number.isFinite(providerPriceCents)
    || providerPriceCents !== targetPriceCents
    || asText(providerSubscription?.externalReference) !== `comvaga-subscription:${targetPlanCode}`) return null;

  const { data, error } = await admin.rpc('finish_subscription_provider_sync', {
    p_subscription_id: asText(status?.id || status?.subscription_id),
    p_worker_id: asText(status?.provider_sync_locked_by),
    p_expected_operation: asText(status?.provider_sync_operation),
    p_provider_payload: {
      source: `${source}_reconciled_after_update_error`,
      update_error: updateError,
      provider_snapshot: {
        id: providerSubscription.id,
        status: providerSubscription.status,
        value: providerSubscription.value,
      },
    },
  });
  if (error) throw error;
  return data?.provider_sync_finished === false ? null : data || null;
}


export async function runImmediateSubscriptionProviderSync(
  admin: AdminClient,
  status: ProviderSyncStatus,
  source: string,
) {
  if (!hasRunnableProviderSync(status)) {
    return { billingStatus: status, providerSyncError: null };
  }

  const subscriptionId = asText(status?.subscription_id);
  const operation = asText(status?.provider_sync_operation);
  const workerId = `edge:${source}:${crypto.randomUUID()}`;

  const { data: started, error: beginError } = await admin.rpc('begin_subscription_provider_sync', {
    p_subscription_id: subscriptionId,
    p_expected_operation: operation,
    p_worker_id: workerId,
  });
  if (beginError) throw beginError;

  if (!started?.started) {
    return { billingStatus: started || status, providerSyncError: null };
  }

  try {
    const providerResponse = await updateAsaasSubscriptionValueFromSync(started);
    const { data: finished, error: finishError } = await admin.rpc('finish_subscription_provider_sync', {
      p_subscription_id: subscriptionId,
      p_worker_id: workerId,
      p_expected_operation: operation,
      p_provider_payload: {
        source,
        provider_response: providerResponse,
      },
    });
    if (finishError) throw finishError;
    return { billingStatus: finished || status, providerSyncError: null };
  } catch (error) {
    const message = providerSyncErrorMessage(error);
    let retryMessage = message;
    let retryAfterSeconds = retryDelayFor(error);
    if (retryAfterSeconds === null) {
      try {
        const reconciledStatus = await reconcileProviderSyncAfterUpdateError(admin, started, source, message);
        if (reconciledStatus) return { billingStatus: reconciledStatus, providerSyncError: null };
      } catch (reconciliationError) {
        const reconciliationMessage = providerSyncErrorMessage(reconciliationError, 'provider_sync_reconciliation_failed');
        console.error(`subscription provider sync ${subscriptionId} reconciliation failed:`, reconciliationError);
        retryMessage = `${message}; reconciliation: ${reconciliationMessage}`;
        retryAfterSeconds = retryDelayFor(reconciliationError);
      }
    }
    if (retryAfterSeconds !== null) {
      const { error: pauseError } = await admin.rpc('defer_subscription_provider_syncs', { p_worker_id: workerId, p_retry_after_seconds: retryAfterSeconds });
      if (pauseError) throw pauseError;
    }
    const { data: retryStatus, error: retryError } = await admin.rpc('retry_subscription_provider_sync', {
      p_subscription_id: subscriptionId,
      p_worker_id: workerId,
      p_error: retryMessage,
      p_expected_operation: operation,
      p_retry_after_seconds: retryAfterSeconds,
    });
    if (retryError) throw retryError;
    return { billingStatus: retryStatus || status, providerSyncError: message };
  }
}
export async function processPendingSubscriptionProviderSyncs(
  admin: AdminClient,
  workerSecret: string,
  requestedLimit = 10,
  budget?: { signal: AbortSignal; now: () => number; deadlineAt: number; request?: typeof fetch },
) {
  const control = budget ? createAdminClient(8000) : admin;
  const limit = Math.min(25, Math.max(1, Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 10));
  const workerId = `edge:provider-sync:${crypto.randomUUID()}`;
  const { data: syncs, error: claimError } = await control.rpc('claim_subscription_provider_syncs', {
    p_worker_secret: workerSecret,
    p_worker_id: workerId,
    p_limit: limit,
  });
  if (claimError) throw claimError;

  const summary = {
    claimed: Array.isArray(syncs) ? syncs.length : 0,
    synced: 0,
    retryable: 0,
    failed: 0,
    paused: false,
  };

  for (const sync of syncs || []) {
    if (budget && (budget.signal.aborted || budget.now() + 30_000 > budget.deadlineAt)) break;
    const subscriptionId = asText(sync.id);
    const operation = asText(sync.provider_sync_operation);
    // Reserving a batch does not start its later items or consume their attempts.
    const { data: started, error: beginError } = await control.rpc('begin_subscription_provider_sync', {
      p_subscription_id: subscriptionId,
      p_expected_operation: operation,
      p_worker_id: workerId,
    });
    if (beginError) throw beginError;
    if (!started?.started) continue;
    try {
      const providerResponse = await updateAsaasSubscriptionValueFromSync(started, budget?.signal, budget?.request);
      const { data: finished, error: finishError } = await control.rpc('finish_subscription_provider_sync', {
        p_subscription_id: subscriptionId,
        p_worker_id: workerId,
        p_expected_operation: operation,
        p_provider_payload: {
          source: 'billing_worker_retry',
          provider_response: providerResponse,
        },
      });
      if (finishError) throw finishError;
      if (finished?.provider_sync_finished !== false) summary.synced += 1;
    } catch (error) {
      const message = providerSyncErrorMessage(error);
      console.error(`subscription provider sync ${subscriptionId} failed:`, error);
      let retryMessage = message;
      let retryAfterSeconds = retryDelayFor(error);
      if (retryAfterSeconds === null) {
        try {
          const reconciledStatus = await reconcileProviderSyncAfterUpdateError(admin, started, 'billing_worker_retry', message, budget?.signal, budget?.request);
          if (reconciledStatus) {
            summary.synced += 1;
            continue;
          }
        } catch (reconciliationError) {
          const reconciliationMessage = providerSyncErrorMessage(reconciliationError, 'provider_sync_reconciliation_failed');
          console.error(`subscription provider sync ${subscriptionId} reconciliation failed:`, reconciliationError);
          retryMessage = `${message}; reconciliation: ${reconciliationMessage}`;
          retryAfterSeconds = retryDelayFor(reconciliationError);
        }
      }
      if (retryAfterSeconds !== null) {
        const { error: pauseError } = await control.rpc('defer_subscription_provider_syncs', { p_worker_id: workerId, p_retry_after_seconds: retryAfterSeconds });
        if (pauseError) throw pauseError;
      }
      const { data: retryStatus, error: retryError } = await control.rpc('retry_subscription_provider_sync', {
        p_subscription_id: subscriptionId,
        p_worker_id: workerId,
        p_error: retryMessage,
        p_expected_operation: operation,
        p_retry_after_seconds: retryAfterSeconds,
      });
      if (retryError) {
        console.error(`subscription provider sync ${subscriptionId} retry scheduling failed:`, retryError);
        if (retryAfterSeconds !== null) { summary.paused = true; break; }
        continue;
      }
      if (retryAfterSeconds !== null) { summary.retryable += 1; summary.paused = true; break; }
      if (retryStatus?.provider_sync_stale) continue;
      if (retryStatus?.provider_sync_status === 'failed' || retryStatus?.provider_sync_dead_letter) {
        summary.failed += 1;
      } else {
        summary.retryable += 1;
      }
    }
  }

  if (budget) {
    const { error } = await control.rpc('release_unstarted_provider_syncs', { p_worker: workerId });
    if (error) throw error;
  }
  return summary;
}
