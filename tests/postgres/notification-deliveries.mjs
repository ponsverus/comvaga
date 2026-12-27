import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createPostgresClient, runConcurrentCases } from './notification-test-client.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const db=createPostgresClient();
await db.exec(await readFile(new URL('./fixtures/notification-deliveries.sql',import.meta.url),'utf8'));
for(const name of ['20261227152347_idempotent_appointment_email_deliveries.sql','20261227152820_activate_idempotent_notification_dispatch.sql'])await db.exec(await readFile(root+'/supabase/migrations/'+name,'utf8'));
await db.exec(`SET request.jwt.claim.role='service_role'`);
const booking='00000000-0000-4000-8000-000000000001';
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const reset=async()=>{await db.exec('TRUNCATE public.appointments,public.notifications_logs,private.notification_deliveries,net.requests,net._http_response,private.monitor_occurrences CASCADE');await db.query(`INSERT INTO public.appointments(id,date,start_time) SELECT $1,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '25 minutes')::date,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '25 minutes')::time`,[booking]);};
const enqueue=async(event='new_booking')=>(await scalar(`SELECT private.enqueue_notification($1,$2,NULL) AS id`,[booking,event])).id;
const prepare=async(id,event='scheduled',deliveries=null)=>(await scalar('SELECT public.prepare_notification_deliveries($1,$2,$3,$4::jsonb) AS data',[id,booking,event,deliveries===null?null:JSON.stringify(deliveries)])).data;
const claim=async(id)=>(await scalar('SELECT public.claim_notification_delivery($1) AS data',[id])).data;
const finish=async(c,provider=null,error=null,retry=null)=>(await scalar('SELECT public.finish_notification_delivery($1,$2,$3,$4,$5) AS ok',[c.id,c.claim_token,provider,error,retry])).ok;
const message=i=>({recipient_key:'recipient:'+i,message:{to:`fixture${i}@invalid.example`,subject:'Frozen '+i,html:'<p>Frozen '+i+'</p>',includeUnsubscribed:false,disableClickTracking:false}});
let cases=0;
await reset();let log=await enqueue();assert.equal((await prepare(log)).state,'unprepared');
let p=await prepare(log,'scheduled',[message(1),message(2)]);assert.equal(p.deliveries.length,2);cases++;
const frozen=await prepare(log,'scheduled',[message(3)]);assert.deepEqual(frozen.deliveries,p.deliveries);cases++;
await assert.rejects(db.query('SELECT public.prepare_notification_deliveries($1,gen_random_uuid(),$2,NULL)',[log,'scheduled']),/notification_log_not_found/);cases++;
await assert.rejects(prepare(log,'canceled_by_client'),/notification_event_mismatch/);cases++;
let c1=await claim(p.deliveries[0].id),c2=await claim(p.deliveries[1].id);
assert.equal(await claim(c1.id),null);cases++;
assert.equal(await finish({...c1,claim_token:'00000000-0000-4000-8000-000000000099'},'bad'),false);cases++;
assert.equal(await finish(c1,'provider-first'),true);assert.equal(await finish(c2,null,'onesignal_timeout',120),true);
assert.equal((await scalar('SELECT status FROM public.notifications_logs WHERE id=$1',[log])).status,'error');
assert.equal((await scalar('SELECT count(*)::int AS n FROM private.monitor_occurrences')).n,1);cases++;
assert.equal(await claim(c1.id),null);assert.equal(await claim(c2.id),null);cases++;
await db.query('UPDATE private.notification_deliveries SET next_attempt_at=now()-interval \'1 second\' WHERE id=$1',[c2.id]);
const retry=await claim(c2.id);assert.equal(retry.idempotency_key,c2.idempotency_key);assert.deepEqual(retry.message,c2.message);assert.notEqual(retry.claim_token,c2.claim_token);cases++;
assert.equal(await finish(c2,'obsolete'),false);assert.equal(await finish(retry,'provider-second'),true);
assert.equal((await scalar('SELECT status FROM public.notifications_logs WHERE id=$1',[log])).status,'sent');cases++;
assert.equal((await prepare(log)).state,'sent');assert.equal(await claim(c1.id),null);cases++;

await reset();log=await enqueue();p=await prepare(log,'scheduled',[message(1)]);c1=await claim(p.deliveries[0].id);
await db.query(`UPDATE private.notification_deliveries SET last_attempt_at=now()-interval '3 minutes' WHERE id=$1`,[c1.id]);
c2=await claim(c1.id);assert.notEqual(c1.claim_token,c2.claim_token);assert.equal(c1.idempotency_key,c2.idempotency_key);assert.equal(await finish(c1,'stale'),false);cases++;
await assert.rejects(finish(c2,' '),/notification_delivery_result_invalid/);cases++;
await db.query(`UPDATE private.notification_deliveries SET last_attempt_at=now()-interval '3 minutes' WHERE id=$1`,[c2.id]);
await db.query('SELECT public.fn_reconcile_notification_logs()');
assert.equal((await scalar('SELECT status FROM public.notifications_logs WHERE id=$1',[log])).status,'error');cases++;

await reset();log=await enqueue('reminder_30min');const same=await enqueue('reminder_30min');assert.equal(log,same);
assert.equal((await scalar('SELECT count(*)::int AS n FROM net.requests')).n,1,JSON.stringify(await scalar('SELECT status,error_msg FROM public.notifications_logs')));assert.equal((await scalar('SELECT timeout FROM net.requests LIMIT 1')).timeout,45000);cases++;
p=await prepare(log,'reminder_30min',[message(1)]);c1=await claim(p.deliveries[0].id);await finish(c1,null,'onesignal_network');
assert.equal(await enqueue('reminder_30min'),log);const sameDelivery=await prepare(log,'reminder_30min');assert.equal(sameDelivery.deliveries[0].id,c1.id);cases++;
await db.query(`UPDATE private.notification_deliveries SET next_attempt_at=now()-interval '1 second' WHERE id=$1`,[c1.id]);c2=await claim(c1.id);await finish(c2,'provider-reminder');
assert.equal((await scalar('SELECT reminder_sent FROM public.appointments')).reminder_sent,true);cases++;

await reset();log=await enqueue('reminder_30min');p=await prepare(log,'reminder_30min',[message(1)]);c1=await claim(p.deliveries[0].id);
await db.exec(`UPDATE public.appointments SET start_time=start_time+interval '1 minute'`);await finish(c1,'provider-old-schedule');
assert.equal((await scalar('SELECT reminder_sent FROM public.appointments')).reminder_sent,false);
const newLog=await enqueue('reminder_30min');assert.notEqual(newLog,log);cases++;

await reset();log=await enqueue('reminder_30min');await db.exec(`UPDATE public.appointments SET status='canceled_by_client'`);
assert.equal((await prepare(log,'reminder_30min')).state,'skipped');assert.equal((await scalar('SELECT count(*)::int AS n FROM private.notification_deliveries')).n,0);cases++;

await reset();log=await enqueue();await db.query(`UPDATE public.notifications_logs SET created_at=now()-interval '30 days' WHERE id=$1`,[log]);
assert.equal((await prepare(log)).state,'skipped');cases++;

await reset();log=await enqueue();await db.query(`UPDATE public.notifications_logs SET status='sent' WHERE id=$1`,[log]);
assert.equal((await prepare(log)).state,'sent');assert.equal((await scalar('SELECT count(*)::int AS n FROM private.notification_deliveries')).n,0);cases++;

await reset();log=await enqueue();await assert.rejects(prepare(log,'scheduled',[message(1),message(1)]),/duplicate key/);
assert.equal((await scalar('SELECT count(*)::int AS n FROM private.notification_deliveries')).n,0);cases++;

await reset();log=await enqueue();p=await prepare(log,'scheduled',[message(1)]);c1=await claim(p.deliveries[0].id);
await db.exec(`INSERT INTO net._http_response(id,status_code,content) SELECT request_id,200,'{"provider_accepted":true}' FROM public.notifications_logs`);
await db.query('SELECT public.fn_reconcile_notification_logs()');assert.equal((await scalar('SELECT status FROM public.notifications_logs')).status,'pending');cases++;
await finish(c1,'provider-after-ledger');await db.exec('DELETE FROM public.notifications_logs');assert.equal((await scalar('SELECT count(*)::int AS n FROM private.notification_deliveries')).n,0);cases++;

await reset();log=await enqueue();await db.exec(`INSERT INTO net._http_response(id,status_code,content) SELECT request_id,200,'{"provider_accepted":true}' FROM public.notifications_logs`);
await db.query('SELECT public.fn_reconcile_notification_logs()');assert.equal((await scalar('SELECT status FROM public.notifications_logs')).status,'sent');cases++;

for(const role of ['anon','authenticated']){
  assert.equal((await scalar(`SELECT has_function_privilege($1,'public.prepare_notification_deliveries(uuid,uuid,text,jsonb)','EXECUTE') AS ok`,[role])).ok,false);
  assert.equal((await scalar(`SELECT has_table_privilege($1,'private.notification_deliveries','SELECT') AS ok`,[role])).ok,false);cases++;
}
assert.equal((await scalar(`SELECT has_table_privilege('service_role','private.notification_deliveries','SELECT') AS ok`)).ok,false);cases++;
const metadata=(await db.query(`SELECT p.proname,p.prosrc,p.proacl::text AS acl,obj_description(p.oid,'pg_proc') AS comment FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='private' AND p.proname IN ('reconcile_notification_dispatch','enqueue_notification')) OR (n.nspname='public' AND p.proname IN ('prepare_notification_deliveries','claim_notification_delivery','finish_notification_delivery','reconcile_notification_dispatch','fn_reconcile_notification_logs','send_appointment_reminders')) ORDER BY n.nspname,p.proname`)).rows;
assert(metadata.every(x=>x.comment),'all changed functions have comments');
console.log(`PASS: ${cases} isolated notification SQL scenarios; no network requests; production unchanged.`);
await runConcurrentCases({db,reset,enqueue,prepare,message,scalar,finish,claim});
await db.close();
