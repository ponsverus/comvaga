import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const source = await readFile(new URL('../../supabase/functions/asaas-create-checkout/index.ts', import.meta.url), 'utf8');
const executable = stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm, ''));

async function upgrade({ status = {}, subscription = {}, limited = false } = {}) {
  let handler;
  const calls = [];
  const billing = { plan_code: 'essential', status: 'active', payment_method_status: 'valid', ...status };
  const row = { id: 'subscription', plan_code: 'essential', provider: 'asaas', provider_customer_id: 'customer', provider_subscription_id: 'sub', ...subscription };
  const client = {
    from(table) {
      const filters = {};
      const result = () => {
        if (table === 'billing_plans') return { data: { code: filters.code, name: filters.code, price_cents: 6999, max_professionals: 30, sort_order: filters.code === 'premium' ? 30 : 10 }, error: null };
        if (table === 'businesses') return { data: { id: 'business', owner_id: 'owner' }, error: null };
        if (table === 'professionals') return { count: 1, error: null };
        return { data: row, error: null };
      };
      return {
        select() { return this; },
        eq(key, value) { filters[key] = value; return this; },
        maybeSingle() { return Promise.resolve(result()); },
        then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
      };
    },
  };
  vm.runInNewContext(executable, {
    Deno: { serve: (fn) => { handler = fn; }, env: { get: () => '' } },
    Request, Response, URL, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
    getCorsHeaders: () => ({}),
    jsonResponse: (data, code = 200) => new Response(JSON.stringify(data), { status: code }),
    createAdminClient: () => client,
    createUserClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, rpc: async () => ({ data: billing, error: null }) }),
    reserveOwnerAsaasAction: async () => {
      calls.push('reserve');
      return limited ? new Response(JSON.stringify({ error: 'rate_limit_exceeded' }), { status: 429 }) : null;
    },
    reconcileAsaasSubscriptionCharges: async () => { calls.push('asaas'); return [{}]; },
    isDueOpenCharge: () => true,
    todayInSaoPaulo: () => '2026-01-01',
    fetch: async () => { throw new Error('Unexpected gateway request'); },
  });
  const response = await handler(new Request('https://fixture.invalid', {
    method: 'POST', headers: { authorization: 'Bearer fixture' },
    body: JSON.stringify({ business_id: 'business', plan_code: 'premium' }),
  }));
  return { status: response.status, error: (await response.json()).error, calls };
}

test('a locally refused upgrade does not spend the Asaas quota', async () => {
  const cases = [
    [{ status: { provider_sync_pending: true } }, 'provider_sync_in_progress'],
    [{ status: { plan_change_scheduled: true, pending_plan_change_type: 'downgrade' } }, 'plan_downgrade_pending'],
    [{ subscription: { provider_customer_id: null } }, 'provider_customer_missing'],
    [{ subscription: { provider_subscription_id: null } }, 'provider_subscription_missing'],
  ];
  for (const [input, error] of cases) {
    const result = await upgrade(input);
    assert.equal(result.status, 409);
    assert.equal(result.error, error);
    assert.deepEqual(result.calls, []);
  }
});

test('an upgrade reserves quota once, before reaching Asaas', async () => {
  const result = await upgrade();
  assert.equal(result.error, 'subscription_debt_must_be_paid');
  assert.deepEqual(result.calls, ['reserve', 'asaas']);
});

test('an exhausted quota stops the upgrade before reaching Asaas', async () => {
  const result = await upgrade({ limited: true });
  assert.equal(result.status, 429);
  assert.deepEqual(result.calls, ['reserve']);
});
