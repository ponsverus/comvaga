import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

// Exercise the actual worker and provider readers; only the provider and database are simulated.
const read = name => readFile(new URL('../../supabase/functions/' + name, import.meta.url), 'utf8');
const modules = await Promise.all([
  '_shared/retry-after.ts',
  '_shared/asaas-subscription-state-core.ts',
  '_shared/asaas-subscription-state.ts',
  '_shared/asaas-background.ts',
  'process-billing-events/reconciliation.ts',
].map(read));
const source = modules.map(raw => stripTypeScriptTypes(raw
  .replace(/^import\s[\s\S]*?;\s*/gm, '').replace(/^export\s+/gm, ''))).join('\n')
  + '\nthis.runReconciliation=processBillingReconciliation;this.backgroundFetch=createBackgroundAsaasFetch;';

function harness() {
  const monitor = [], checkpoints = [], releases = [], applies = [], pendingReturns = [];
  let count = 0, lastKind = null, opened = 0, phaseFailures = 0;
  const run = async ({ failAt = 2, status = 500, pause = false, budget = false, network = false,
    abort = false, local = false, releaseFailure = false, disagree = false, deleted = false,
    fresh = false, monitorLostResponse = false } = {}) => {
    let claims = 0, requests = 0, admissions = 0;
    const controller = new AbortController();
    const action = {
      business_id: 'fixture-business', provider_subscription_id: 'fixture-sub',
      provider_customer_id: 'fixture-customer', billing_action_kind: 'cancel',
      billing_action_request_id: 'fixture-request',
      billing_action_started_at: new Date(Date.now() - (fresh ? 3 : 11) * 60_000).toISOString(),
    };
    const current = {
      provider: 'asaas', provider_subscription_id: 'fixture-sub', provider_customer_id: 'fixture-customer',
      provider_status: 'ACTIVE', provider_status_revision: 1,
    };
    const admin = {
      from(table) {
        assert.equal(table, 'business_subscriptions');
        const q = {
          select() { return q; }, eq() { return q; }, not() { return q; }, lt() { return q; }, order() { return q; },
          async limit() { return { data: [action], error: null }; },
          async maybeSingle() { return { data: current, error: null }; },
        };
        return q;
      },
      async rpc(name, args) {
        if (name === 'apply_asaas_subscription_state') {
          applies.push(args);
          return local ? { error: new Error('fixture_local_error') } : { data: { result: 'applied' } };
        }
        if (name === 'record_monitor_verification_failure') {
          assert.equal(args.p_kind, 'cancel');
          assert.equal(args.p_request_id, action.billing_action_request_id);
          assert.equal(args.p_business_id, action.business_id);
          // Match the existing SQL: two failures of the same category open one occurrence.
          const previous = count;
          count = lastKind === args.p_failure_kind ? Math.min(count + 1, 2) : 1;
          lastKind = args.p_failure_kind;
          if (previous < 2 && count === 2) opened++;
          monitor.push({ kind: lastKind, error: args.p_error, count });
          if (monitorLostResponse) throw new Error('fixture_monitor_response_lost');
          return { data: count };
        }
        if (name === 'release_owner_billing_action') {
          releases.push(args);
          return releaseFailure ? { error: new Error('fixture_release_error') } : { data: true };
        }
        if (name === 'record_monitor_pending_return') { pendingReturns.push(args); return { data: true }; }
        throw new Error('unexpected admin RPC: ' + name);
      },
    };
    const control = {
      async rpc(name, args) {
        if (name === 'claim_billing_reconciliation') {
          return { data: claims++ ? null : { business_id: action.business_id, phase: 2, claim_token: 'fixture-claim' } };
        }
        if (name === 'finish_billing_reconciliation_phase') {
          assert.equal(args.p_claim, 'fixture-claim');
          checkpoints.push({ error: args.p_error, delay: args.p_retry_after });
          if (args.p_error) phaseFailures++;
          return { data: true };
        }
        if (name === 'reserve_asaas_background_call') {
          admissions++;
          return { data: budget && admissions === failAt ? { allowed: false, retry_after: 600 } : { allowed: true } };
        }
        throw new Error('unexpected control RPC: ' + name);
      },
    };
    const fakeFetch = async () => {
      requests++;
      if (!deleted && !budget && !disagree && !local && !releaseFailure && !fresh && requests === failAt) {
        if (abort) { controller.abort(); throw controller.signal.reason; }
        if (network) throw new TypeError('fixture_network_failed');
        return Response.json({ error: 'fixture' }, { status, headers: pause ? { 'Retry-After': '600' } : {} });
      }
      return Response.json({
        id: current.provider_subscription_id, status: disagree && requests === 2 ? 'INACTIVE' : 'ACTIVE', deleted,
      });
    };
    const ctx = {
      console: { error() {} }, Date, AbortSignal, AbortController, Response, URL, fetch: fakeFetch,
      requiredEnv: name => name === 'ASAAS_BASE_URL' ? 'https://fixture.invalid' : 'fixture',
      setTimeout: callback => callback(),
    };
    vm.createContext(ctx); vm.runInContext(source, ctx);
    const summary = await ctx.runReconciliation(admin, control, controller.signal, Date.now, ctx.backgroundFetch(control));
    return { requests, admissions, ...summary };
  };
  return {
    run, monitor, checkpoints, releases, applies, pendingReturns,
    get count() { return count; }, get opened() { return opened; }, get phaseFailures() { return phaseFailures; },
  };
}

for (const failAt of [1, 2]) {
  for (const status of [429, 503]) test(`provider pause at lookup ${failAt} (HTTP ${status}) defers without any failure count`, async () => {
    const h = harness();
    const r = await h.run({ failAt, status, pause: true });
    assert.equal(r.requests, failAt); assert.equal(r.deferred, 1);
    assert.equal(h.monitor.length, 0); assert.equal(h.phaseFailures, 0);
    assert.deepEqual(h.checkpoints, [{ error: null, delay: 600 }]);
    assert.equal(h.releases.length, 0);
    assert.equal(h.applies.length, failAt - 1);
  });

  test(`one HTTP 500 at lookup ${failAt} counts exactly once and preserves pending cancellation`, async () => {
    const h = harness();
    const r = await h.run({ failAt });
    assert.equal(r.requests, failAt); assert.equal(r.failed, 1);
    assert.deepEqual(h.monitor, [{ kind: 'provider_unavailable', error: 'asaas_subscription_read_failed_500', count: 1 }]);
    assert.equal(h.opened, 0); assert.equal(h.phaseFailures, 1);
    assert.deepEqual(h.checkpoints, [{ error: 'asaas_subscription_read_failed_500', delay: 60 }]);
    assert.equal(h.releases.length, 0);
    assert.equal(h.applies.length, failAt - 1);
  });

  test(`background admission wait at lookup ${failAt} is not a provider or local failure`, async () => {
    const h = harness();
    const r = await h.run({ failAt, budget: true });
    assert.equal(r.requests, failAt - 1); assert.equal(r.admissions, failAt); assert.equal(r.deferred, 1);
    assert.equal(h.monitor.length, 0); assert.equal(h.phaseFailures, 0);
    assert.deepEqual(h.checkpoints, [{ error: null, delay: 600 }]); assert.equal(h.releases.length, 0);
  });

  test(`network error at lookup ${failAt} retains the provider failure classification`, async () => {
    const h = harness();
    const r = await h.run({ failAt, network: true });
    assert.equal(r.failed, 1); assert.equal(h.monitor.length, 1);
    assert.equal(h.monitor[0].kind, 'provider_unavailable'); assert.equal(h.monitor[0].count, 1);
    assert.equal(h.releases.length, 0);
  });

  test(`invocation budget abort at lookup ${failAt} defers rather than reporting a false failure`, async () => {
    const h = harness();
    const r = await h.run({ failAt, abort: true });
    assert.equal(r.deferred, 1); assert.equal(h.monitor.length, 0);
    assert.deepEqual(h.checkpoints, [{ error: null, delay: 0 }]); assert.equal(h.releases.length, 0);
  });
}

test('two real failed checks separated by a provider wait open exactly one occurrence', async () => {
  const h = harness();
  await h.run(); assert.equal(h.count, 1); assert.equal(h.opened, 0);
  await h.run({ status: 429, pause: true }); assert.equal(h.count, 1); assert.equal(h.opened, 0);
  await h.run(); assert.equal(h.count, 2); assert.equal(h.opened, 1);
  assert.equal(h.monitor.length, 2); assert.equal(h.phaseFailures, 2);
});

for (const [name, options] of [['state apply', { local: true }], ['action release', { releaseFailure: true }]]) {
  test(`local ${name} failure is recorded once as a local reconciliation failure`, async () => {
    const h = harness();
    const r = await h.run(options);
    assert.equal(r.failed, 1); assert.equal(h.monitor.length, 1);
    assert.equal(h.monitor[0].kind, 'local_reconciliation_failed'); assert.equal(h.opened, 0);
  });
}

test('two divergent observations count once without advancing the cancellation', async () => {
  const h = harness();
  const r = await h.run({ disagree: true });
  assert.equal(r.requests, 2); assert.equal(r.phases, 1);
  assert.deepEqual(h.monitor, [{ kind: 'provider_unavailable', error: 'asaas_subscription_state_inconclusive', count: 1 }]);
  assert.equal(h.releases.length, 0);
});

test('an uncertain monitoring response on disagreement is not counted again', async () => {
  const h = harness();
  const r = await h.run({ disagree: true, monitorLostResponse: true });
  assert.equal(r.phases, 1); assert.equal(h.monitor.length, 1); assert.equal(h.opened, 0);
  assert.equal(h.releases.length, 0);
});

test('an uncertain monitoring response does not replace the original financial error', async () => {
  const h = harness();
  const r = await h.run({ monitorLostResponse: true });
  assert.equal(r.failed, 1); assert.equal(h.monitor.length, 1); assert.equal(h.opened, 0);
  assert.deepEqual(h.checkpoints, [{ error: 'asaas_subscription_read_failed_500', delay: 60 }]);
});

test('matching observations still release the action; confirmed deletion needs no second lookup', async () => {
  const h = harness();
  const confirmed = await h.run({ failAt: 99 });
  assert.equal(confirmed.requests, 2); assert.equal(confirmed.phases, 1); assert.equal(h.releases.length, 1);
  const deleted = await h.run({ deleted: true });
  assert.equal(deleted.requests, 1); assert.equal(deleted.phases, 1); assert.equal(h.releases.length, 1);
  assert.equal(h.monitor.length, 0);
});

test('recent unresolved cancellation retains the existing grace period and pending return', async () => {
  const h = harness();
  const r = await h.run({ fresh: true });
  assert.equal(r.requests, 1); assert.equal(r.phases, 1); assert.equal(h.pendingReturns.length, 1);
  assert.equal(h.releases.length, 0); assert.equal(h.monitor.length, 0);
});
