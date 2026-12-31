import { buildRoutineAlert } from '../../supabase/functions/monitor-protections/routine-alerts.ts';
import { buildSourceAlert } from '../../supabase/functions/monitor-protections/source-alerts.ts';
import { buildStorageDeleteAlert } from '../../supabase/functions/monitor-protections/storage-alerts.ts';
import { buildSignupConfirmationAlert } from '../../supabase/functions/monitor-protections/signup-alerts.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { buildQuotaAlert } from '../../supabase/functions/monitor-protections/quota-alerts.ts';
import { sendOneSignalEmail } from '../../supabase/functions/_shared/onesignal-email.ts';
import { escapeHtml } from '../../supabase/functions/_shared/html.ts';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';

const providerKey = '00000000-0000-4000-8000-000000000001';

const source = await readFile(new URL('../../supabase/functions/monitor-protections/index.ts', import.meta.url), 'utf8');
const fixture = (rule) => ({
  occurrence_id: 'fixture-id', claim_token: 'fixture-token', email_idempotency_key: providerKey,
  rule_code: rule, opened_at: '2026-12-27T15:00:00Z', business_id: null,
  evidence: { pool: 'billing:pool:maintenance', operation: 'cancel_subscription',
    window_kind: rule === 'asaas_pool_quota_blocked' ? 'minute' : 'rolling_12h',
    reserved_units: 72, limit_units: 80, cost_units: 12 },
});

async function dispatch(item, { rejected = false, finishLost = false, secret = true, retryAfter = null } = {}) {
  let handler;
  let claimed = 0;
  const sends = [];
  const finishes = [];
  const continuations = [];
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://api.onesignal.com/notifications?c=email');
    sends.push(JSON.parse(options.body));
    return Response.json(rejected ? { errors: ['fixture provider failure'] } : { id: 'fixture-provider-id' }, { status: rejected ? 503 : 200, headers: retryAfter ? {'Retry-After': retryAfter} : {} });
  };
  vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm, '')), {
    Deno: { env: { get: () => 'fixture-config' }, serve(fn) { handler = fn; } },
    Request, Response, AbortSignal, buildSourceAlert, buildRoutineAlert, buildStorageDeleteAlert, buildQuotaAlert,buildSignupConfirmationAlert,escapeHtml,requiredEnv:name=>requiredEnv(name,()=> 'fixture-config'),
    sendOneSignalEmail: (message, options) => sendOneSignalEmail(message, options, fetcher),
    console: { error() {} },
    createClient: () => ({ rpc(name, args) {
      if (name === 'claim_monitor_email') {
        const value = Array.isArray(item) ? item[claimed++] ?? null : claimed++ ? null : item;
        return { maybeSingle: async () => ({ data: value, error: null }) };
      }
      if (name === 'continue_monitor_delivery') {
        continuations.push(args);
        return Promise.resolve({ data: null, error: null });
      }
      assert.equal(name, 'finish_monitor_email');
      finishes.push(args);
      return Promise.resolve({ data: !finishLost, error: null });
    } }),
  });
  const response = await handler(new Request('https://fixture.invalid', {
    method: 'POST', headers: secret ? { 'x-billing-worker-secret': 'fixture' } : {},
  }));
  return { response, sends, finishes, continuations };
}

test('source scan failure uses the existing sender and stable incident identity',async()=>{
 const item={...fixture('monitor_source_failure'),evidence:{monitor_source:'domain_notifications',initial:{
  failure_threshold:2,sqlstate:'P0001',first_failure_at:'2026-12-31T10:00:00Z',last_failure_at:'2026-12-31T10:30:00Z'}}};
 const r=await dispatch(item);assert.equal(r.response.status,200);assert.equal(r.sends.length,1);
 assert.equal(r.sends[0].idempotency_key,providerKey);
 assert.equal(r.sends[0].email_subject,buildSourceAlert(item).subject);
 assert.match(r.sends[0].email_body,/Emails de agendamentos/);
});

test('central drains more than ten distinct cases and requests a bounded continuation', async () => {
  const items = Array.from({length: 120}, (_, index) => ({
    ...fixture('notification_error'), occurrence_id: 'case-'+index,
    email_idempotency_key: crypto.randomUUID(),
  }));
  const result = await dispatch(items);
  assert.equal(result.response.status, 200);
  assert.equal(result.sends.length, 100);
  assert.equal(new Set(result.sends.map(s => s.idempotency_key)).size, 100);
  assert.equal(result.continuations.length, 1);
});

for (const rule of ['asaas_pool_quota_warning', 'asaas_pool_quota_blocked']) {
  test(`monitor worker sends the approved ${rule} email using the existing queue identity`, async () => {
    const result = await dispatch(fixture(rule));
    assert.equal(result.response.status, 200);
    assert.equal(result.sends.length, 1);
    assert.deepEqual(result.sends[0].email_to, ['suporte@comvaga.com.br']);
    assert.equal(result.sends[0].idempotency_key, providerKey);
    assert.equal(result.sends[0].email_subject, buildQuotaAlert(fixture(rule)).subject);
    assert.doesNotMatch(result.sends[0].email_subject + result.sends[0].email_body + result.sends[0].email_preheader, /[çÇãÃõÕ~]/);
    assert.equal(result.finishes[0].p_claim_token, 'fixture-token');
    assert.equal(result.finishes[0].p_provider_id, 'fixture-provider-id');
  });
}

test('monitor worker keeps the existing messages for unrelated cases', async () => {
  const result = await dispatch({ ...fixture('notification_error'), evidence: { event: '<fixture>' } });
  assert.match(result.sends[0].email_subject, /Falha no envio de email de aviso/);
  assert.match(result.sends[0].email_body, /&lt;fixture&gt;/);
});

test('monitor worker records a provider failure for the existing retry path', async () => {
  const result = await dispatch(fixture('asaas_pool_quota_blocked'), { rejected: true });
  assert.equal(result.response.status, 200);
  assert.equal(result.finishes[0].p_provider_id, null);
  assert.match(result.finishes[0].p_error, /onesignal_http_503/);
});

test('monitor worker does not report success after losing the delivery claim', async () => {
  const result = await dispatch(fixture('asaas_pool_quota_blocked'), { finishLost: true });
  assert.equal(result.response.status, 500);
});

test('monitor worker still rejects requests without the worker secret', async () => {
  const result = await dispatch(fixture('asaas_pool_quota_warning'), { secret: false });
  assert.equal(result.response.status, 401);
  assert.equal(result.sends.length, 0);
});

test('Storage uses the existing central sender identity after two confirmed failures', async () => {
 const item={...fixture('storage_delete_failed'),evidence:{queue_id:providerKey,bucket:'avatars',failures:[
  {at:'2026-12-28T10:00:00Z',http_status:403},{at:'2026-12-28T10:15:00Z',http_status:500},
 ]}};
 const result=await dispatch(item);
 assert.equal(result.response.status,200);assert.equal(result.sends.length,1);
 assert.equal(result.sends[0].idempotency_key,providerKey);
 assert.equal(result.sends[0].email_subject,buildStorageDeleteAlert(item).subject);
 assert.doesNotMatch(result.sends[0].email_body,/[çÇãÃõÕ~]/);
});


test('routine episodes reuse the existing central sender and freeze the email across recovery',async()=>{
 const item={...fixture('scheduled_routine_issue'),evidence:{routine_name:'delete',initial:{
  display_name:'Limpeza de registros antigos',issue:'consecutive_failures',failure_threshold:1,
  observed_failures:1,max_success_seconds:93600,max_run_seconds:120,
 }}};
 const result=await dispatch(item);assert.equal(result.response.status,200);
 assert.equal(result.sends[0].idempotency_key,providerKey);
 assert.equal(result.sends[0].email_subject,buildRoutineAlert(item).subject);
 assert.doesNotMatch(result.sends[0].email_body,/[çÇãÃõÕ~]/);
 const recovered=await dispatch({...item,evidence:{...item.evidence,recovery_success_at:'2026-12-28T10:15:00Z',latest:{issue:'job_disabled'}}});
 assert.deepEqual(recovered.sends,result.sends);
});

for(const rule of ['storage_worker_unhealthy','storage_delete_unconfirmed'])test(`central sends ${rule} with the existing provider identity`,async()=>{
 const evidence=rule==='storage_delete_unconfirmed'?{initial:{queue_id:providerKey,bucket:'logos',uncertain_count:2}}:
  {initial:{bad_count:2,samples:[{run_id:providerKey,at:'2026-12-28T10:00:00Z',reason:'http_rejected'},
   {run_id:providerKey,at:'2026-12-28T10:15:00Z',reason:'worker_unconfirmed'}]}};
 const item={...fixture(rule),evidence};const result=await dispatch(item);
 assert.equal(result.response.status,200);assert.equal(result.sends.length,1);
 assert.equal(result.sends[0].idempotency_key,providerKey);assert.equal(result.sends[0].email_subject,buildStorageDeleteAlert(item).subject);
});

test('monitor carries provider retry delay into its existing delivery result',async()=>{
 const r=await dispatch(fixture('asaas_pool_quota_warning'),{rejected:true,retryAfter:'3600'});
 assert.equal(r.finishes[0].p_retry_after_seconds,3600);assert.equal(r.sends.length,1);
 assert.equal(r.sends[0].idempotency_key,providerKey);
});
