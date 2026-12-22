import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const source = await readFile(new URL('../../supabase/functions/asaas-create-checkout/index.ts', import.meta.url), 'utf8');
const executable = stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm, ''));

async function checkout({ count, statuses, capacity = 30, selected = 'premium', owner = 'owner' }) {
  let handler;
  let providerCalls = 0;
  const status = { plan_code: 'premium', max_professionals: capacity, status: 'active', payment_method_status: 'valid' };
  const client = {
    from(table) {
      const filters = {};
      const result = () => {
        if (table === 'billing_plans') return { data: { code: filters.code, price_cents: 14999, max_professionals: filters.code === 'premium' ? 30 : 3, sort_order: 30 }, error: null };
        if (table === 'businesses') return { data: { id: 'business', owner_id: owner }, error: null };
        if (table === 'professionals') {
          assert.equal(filters.status, 'active');
          return { count: statuses ? statuses.filter(status => status === filters.status).length : count, error: null };
        }
        if (table === 'business_subscriptions') return { data: { id: 'subscription', plan_code: 'premium' }, error: null };
        throw new Error(`Unexpected table ${table}`);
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
    Request, Response, URL, console, setTimeout, clearTimeout,
    getCorsHeaders: () => ({}),
    jsonResponse: (data, statusCode = 200) => new Response(JSON.stringify(data), { status: statusCode }),
    createAdminClient: () => client,
    createUserClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, rpc: async () => ({ data: status, error: null }) }),
    fetch: async () => { providerCalls += 1; throw new Error('Unexpected gateway request'); },
  });
  const response = await handler(new Request('https://fixture.invalid', {
    method: 'POST', headers: { authorization: 'Bearer fixture' },
    body: JSON.stringify({ business_id: 'business', plan_code: selected }),
  }));
  return { status: response.status, payload: await response.json(), providerCalls };
}

test('checkout uses the current business capacity without changing its paid subscription', async () => {
  const result = await checkout({ count: 35, capacity: 35 });
  assert.equal(result.status, 200);
  assert.equal(result.payload.action, 'no_change');
  assert.equal(result.providerCalls, 0);
});

test('checkout enforces the default and individually authorized ceilings', async () => {
  for (const [count, capacity] of [[31, 30], [36, 35]]) {
    const result = await checkout({ count, capacity });
    assert.equal(result.status, 400);
    assert.equal(result.payload.error, 'professional_capacity_review_required');
    assert.equal(result.providerCalls, 0);
  }
});

test('checkout does not transfer Premium capacity to a smaller target plan', async () => {
  const result = await checkout({ count: 4, capacity: 35, selected: 'professional' });
  assert.equal(result.status, 400);
  assert.equal(result.payload.error, 'plan_professional_limit_reached');
});

test('checkout still requires ownership before reading business capacity', async () => {
  const result = await checkout({ count: 1, owner: 'another-owner' });
  assert.equal(result.status, 403);
  assert.equal(result.payload.error, 'access_denied');
});

test('pending and inactive links do not consume the checkout capacity', async () => {
  const result = await checkout({ statuses: ['active', ...Array(40).fill('pending'), 'inactive'], capacity: 1 });
  assert.equal(result.status, 200);
  assert.equal(result.payload.action, 'no_change');
  assert.equal(result.providerCalls, 0);
});
