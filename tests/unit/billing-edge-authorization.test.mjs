import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const edges = [
  ['asaas-reactivate-subscription', 'reactivation_unavailable', 'reactivation_not_available'],
  ['asaas-recover-subscription-payment', 'subscription_recovery_unavailable', 'subscription_not_recoverable'],
];

async function invoke(source, { rpcError = null, authenticated = true, bearer = true } = {}) {
  let handler;
  let rpcCalls = 0;
  let downstreamCalls = 0;
  const logs = [];
  const unexpected = () => { downstreamCalls += 1; throw new Error('Unexpected downstream operation'); };
  vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm, '')), {
    Deno: { serve(fn) { handler = fn; } },
    Request, Response, URL, Date, Intl,
    console: { error: (...args) => logs.push(args) },
    getCorsHeaders: () => ({}),
    jsonResponse: (body, status) => new Response(JSON.stringify(body), { status }),
    createUserClient: () => ({
      auth: { getUser: async () => ({ data: { user: authenticated ? { id: 'fixture-user' } : null }, error: null }) },
      rpc: async (name) => {
        assert.equal(name, 'get_business_billing_status');
        rpcCalls += 1;
        return { data: null, error: rpcError };
      },
    }),
    createAdminClient: () => ({ from: unexpected, rpc: unexpected }),
    reserveOwnerAsaasAction: unexpected,
    reconcileAsaasSubscriptionState: unexpected,
    reconcileAsaasSubscriptionCharges: unexpected,
    listAsaasSubscriptionCharges: unexpected,
    AsaasObservationUnavailable: class extends Error {},
    fetch: unexpected,
  });
  const response = await handler(new Request('https://fixture.invalid', {
    method: 'POST',
    headers: { ...(bearer ? { authorization: 'Bearer fixture' } : {}), 'content-type': 'application/json' },
    body: JSON.stringify({ business_id: 'another-business' }),
  }));
  return { status: response.status, body: await response.json(), rpcCalls, downstreamCalls, logs };
}

for (const [slug, internalError, unavailable] of edges) {
  const source = await readFile(new URL(`../../supabase/functions/${slug}/index.ts`, import.meta.url), 'utf8');

  test(`${slug}: denied ownership returns 403 before downstream operations`, async () => {
    const result = await invoke(source, { rpcError: { code: 'P0001', message: 'access_denied', details: 'private detail' } });
    assert.equal(result.status, 403);
    assert.deepEqual(result.body, { error: 'access_denied' });
    assert.equal(result.rpcCalls, 1);
    assert.equal(result.downstreamCalls, 0);
  });

  test(`${slug}: internal failures retain generic responses and server logs`, async () => {
    for (const error of [
      { code: 'XX000', message: 'private database detail' },
      { code: 'XX000', message: 'access_denied' },
      { code: 'P0001', message: 'internal access_denied detail' },
    ]) {
      const result = await invoke(source, { rpcError: error });
      assert.equal(result.status, 502);
      assert.deepEqual(result.body, { error: internalError });
      assert.equal(result.downstreamCalls, 0);
      assert.ok(result.logs.length > 0);
    }
  });

  test(`${slug}: missing or invalid authentication stays 401`, async () => {
    for (const options of [{ bearer: false }, { authenticated: false }]) {
      const result = await invoke(source, options);
      assert.equal(result.status, 401);
      assert.deepEqual(result.body, { error: 'not_authenticated' });
      assert.equal(result.rpcCalls, 0);
      assert.equal(result.downstreamCalls, 0);
    }
  });

  test(`${slug}: authorized but unavailable operation keeps its business response`, async () => {
    const result = await invoke(source);
    assert.equal(result.status, 409);
    assert.deepEqual(result.body, { error: unavailable });
    assert.equal(result.rpcCalls, 1);
    assert.equal(result.downstreamCalls, 0);
  });
}
