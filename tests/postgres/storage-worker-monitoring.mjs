import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';
const db=createPostgresClient('comvaga_storage_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE;CREATE SCHEMA public');
for(const f of ['signup-confirmations','storage-delete-recovery','routine-supervision'])await db.exec(await read('./fixtures/'+f+'.sql'));
await db.exec('CREATE TABLE net._http_response(id bigint PRIMARY KEY,created timestamptz DEFAULT now(),status_code int,timed_out boolean,error_msg text)');
for(const f of ['20261228121804_refine_storage_delete_queue','20261228121806_activate_storage_delete_recovery','20261228170823_add_routine_monitor_policies','20261228170825_activate_routine_supervision','20261228180035_track_storage_worker_runs','20261228180038_activate_storage_worker_monitoring'])await db.exec(await read('../../supabase/migrations/'+f+'.sql'));
const secret='fixture-storage';const path='00000000-0000-4000-8000-000000000001/logo.webp';let cases=0;
const reset=async()=>db.exec('TRUNCATE private.storage_worker_runs,public.storage_delete_queue,storage.objects,private.monitor_occurrences,net.requests,net._http_response,public.businesses');
const dispatch=async()=>{await db.query('SELECT public.fn_cron_process_storage_delete()');return(await scalar('SELECT * FROM private.storage_worker_runs ORDER BY dispatched_at DESC LIMIT 1'));};
const begin=async r=>(await scalar('SELECT public.begin_storage_worker_run($1,$2) data',[secret,r?.id??null])).data;
const summary={processed:0,skipped:0,recorded:0,unconfirmed:0};
const finish=async(r,result='completed',data=summary)=>(await scalar('SELECT public.finish_storage_worker_run($1,$2,$3,$4,$5::jsonb) ok',[r.id,r.claim_token,secret,result,data===null?null:JSON.stringify(data)])).ok;
const refresh=async()=>{await db.query('SELECT private.refresh_storage_delete_queue()');return(await scalar('SELECT private.refresh_storage_worker_monitoring() n')).n;};
const incidents=async()=>(await db.query("SELECT * FROM private.monitor_occurrences WHERE rule_code IN ('storage_worker_unhealthy','storage_delete_unconfirmed') ORDER BY opened_at,id")).rows;
const age=async()=>db.exec("UPDATE private.storage_worker_runs SET dispatched_at=dispatched_at-interval '6 minutes'");
const response=async(r,status=401,timed=false)=>db.query('INSERT INTO net._http_response(id,status_code,timed_out) VALUES($1,$2,$3::boolean)',[r.net_request_id,status,timed?'true':'false']);
await reset();let r=await dispatch();assert(r.net_request_id);assert.equal((await scalar('SELECT body FROM net.requests')).body.storage_worker_run_id,r.id);let own=await begin(r);assert(own);assert.equal(await begin(r),null);assert.equal(await finish(own),true);assert.equal(await finish(own,'failed',null),false);cases++;
await age();await refresh();assert.equal((await incidents()).length,0);cases++;
await reset();r=await dispatch();await response(r);await age();await refresh();assert.equal((await incidents()).length,0);cases++;
r=await dispatch();await response(r);await age();await refresh();let all=await incidents();assert.equal(all.length,1);assert.equal(all[0].rule_code,'storage_worker_unhealthy');assert.equal(all[0].evidence.initial.samples.every(s=>!s.started),true);const first=all[0];await refresh();assert.equal((await incidents()).length,1);assert.equal((await incidents())[0].email_idempotency_key,first.email_idempotency_key);cases++;
// The worker recovers without mutating old failed transport evidence.
r=await dispatch();own=await begin(r);await finish(own);await refresh();all=await incidents();assert.equal(all[0].status,'resolved');cases++;
// HTTP 200 without completion is not evidence of success.
await reset();for(let i=0;i<2;i++){r=await dispatch();await response(r,200);}await age();await refresh();assert.equal((await incidents()).length,1);assert.equal((await incidents())[0].evidence.initial.samples[0].reason,'worker_unconfirmed');cases++;
// Late actual completion wins over a transport timeout, before the run lease expires.
await reset();r=await dispatch();own=await begin(r);await response(r,504,true);await finish(own);await age();await refresh();assert.equal((await incidents()).length,0);cases++;
// No file is called failed because of waiting age or a batch limit.
await reset();await db.query("INSERT INTO storage.objects(bucket_id,name,version) SELECT 'logos',gen_random_uuid()::text||'/logo.webp',gen_random_uuid()::text FROM generate_series(1,300)");
await db.query("INSERT INTO public.storage_delete_queue(bucket,path,object_id,object_version,created_at,next_attempt_at) SELECT bucket_id,name,id,version,now()-interval '3 days',now()-interval '2 days' FROM storage.objects");
await refresh();assert.equal((await incidents()).length,0);cases++;
// Two genuine uncertain attempts use the existing per-file evidence, with no invented failures.
const id=(await scalar('SELECT id FROM public.storage_delete_queue LIMIT 1')).id;
await db.query('DELETE FROM public.storage_delete_queue WHERE id<>$1',[id]);
const fileClaim=async()=>(await scalar('SELECT public.claim_storage_delete($1) data',[secret])).data;
const uncertainAttempt=async()=>{
 const claim=await fileClaim();await db.query('SELECT public.begin_storage_delete($1,$2,$3)',[claim.id,claim.claim_token,secret]);
 await db.query("SELECT public.finish_storage_delete($1,$2,$3,'uncertain',NULL)",[claim.id,claim.claim_token,secret]);
};
await uncertainAttempt();await refresh();assert.equal((await incidents()).length,0);cases++;
await db.query("UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second'");await uncertainAttempt();
await refresh();all=await incidents();assert.equal(all.length,1);assert.equal(all[0].rule_code,'storage_delete_unconfirmed');
assert.equal((await scalar('SELECT failure_count FROM public.storage_delete_queue WHERE id=$1',[id])).failure_count,0);cases++;
// A terminal confirmed failure is the same file episode, not a duplicate email.
await db.query("UPDATE public.storage_delete_queue SET status='failed',finished_at=now(),failure_count=2,failure_events='[{\"http_status\":403},{\"http_status\":403}]'::jsonb");
await db.query('SELECT private.scan_monitor_occurrences()');assert.equal((await incidents()).length,1);
assert.equal((await scalar("SELECT count(*)::int n FROM private.monitor_occurrences WHERE case_key='storage_delete:'||$1::text",[id])).n,1);cases++;
// Referenced targets and replacement generations must not produce uncertainty alerts.
await reset();await db.query("INSERT INTO storage.objects(id,bucket_id,name,version) VALUES($1,'logos',$2,'v1')",['00000000-0000-4000-8000-000000000002',path]);
await db.query("INSERT INTO public.storage_delete_queue(bucket,path,object_id,object_version,status,uncertain_count,attempt_count,last_attempt_at) VALUES('logos',$1,$2,'v1','uncertain',2,2,now())",[path,'00000000-0000-4000-8000-000000000002']);
await db.query('INSERT INTO public.businesses(id,logo_path) VALUES(gen_random_uuid(),$1)',[path]);await refresh();assert.equal((await incidents()).length,0);await db.exec('DELETE FROM public.businesses');await db.exec("UPDATE storage.objects SET version='v2'");await refresh();assert.equal((await incidents()).length,0);cases++;
// File recovery preserves an active email claim and its immutable initial context.
await db.exec("UPDATE storage.objects SET version='v1'");await refresh();all=await incidents();const initial=all[0].evidence.initial;
await db.exec("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=gen_random_uuid()");const token=(await incidents())[0].email_claim_token;
await db.exec("UPDATE public.storage_delete_queue SET status='succeeded',finished_at=now();DELETE FROM storage.objects");await refresh();all=await incidents();assert.equal(all[0].status,'open');assert.equal(all[0].email_claim_token,token);assert.deepEqual(all[0].evidence.initial,initial);cases++;
await db.exec("UPDATE private.monitor_occurrences SET email_status='accepted',email_claim_token=NULL");await refresh();assert.equal((await incidents())[0].status,'resolved');cases++;
// Stale run completion cannot alter the current ledger outcome.
await reset();r=await dispatch();own=await begin(r);await db.exec("UPDATE private.storage_worker_runs SET worker_lease_until=now()-interval '1 second'");assert.equal(await finish(own),false);await age();await refresh();assert.equal((await incidents()).length,0);cases++;
await assert.rejects(()=>begin({id:'00000000-0000-4000-8000-000000000099'}));await assert.rejects(()=>db.query('SELECT public.begin_storage_worker_run($1,NULL)',['wrong-secret']));cases++;
for(const role of ['anon','authenticated','service_role']){assert.equal((await scalar('SELECT has_table_privilege($1,$2,$3) v',[role,'private.storage_worker_runs','SELECT,INSERT,UPDATE,DELETE'])).v,false);cases++;}
for(const role of ['anon','authenticated']){assert.equal((await scalar('SELECT has_function_privilege($1,$2,$3) v',[role,'public.begin_storage_worker_run(text,uuid)','EXECUTE'])).v,false);cases++;}
// Mature repeated requests, not merely two new queued HTTP calls.
await reset();for(let i=0;i<2;i++){r=await dispatch();await response(r);}await refresh();assert.equal((await incidents()).length,0);
await db.exec("UPDATE private.storage_worker_runs SET dispatched_at=now()-interval '20 minutes'");await refresh();all=await incidents();assert.equal(all.length,1);cases++;
// Recovery respects the sender claim and is followed by a distinct new episode.
await db.exec("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=gen_random_uuid()");
let before=(await incidents())[0];r=await dispatch();own=await begin(r);await finish(own);
await db.exec("UPDATE private.storage_worker_runs SET dispatched_at=now()-interval '10 minutes' WHERE worker_result='completed'");
await refresh();all=await incidents();assert.equal(all[0].status,'open');assert.equal(all[0].email_claim_token,before.email_claim_token);assert.deepEqual(all[0].evidence.initial,before.evidence.initial);cases++;
await db.exec("UPDATE private.monitor_occurrences SET email_status='accepted',email_claim_token=NULL");await refresh();assert.equal((await incidents())[0].status,'resolved');
const healthyRequest=r.net_request_id;for(let i=0;i<2;i++){r=await dispatch();await response(r);}
await db.query("UPDATE private.storage_worker_runs SET dispatched_at=now()-interval '6 minutes' WHERE net_request_id>$1",[healthyRequest]);
await refresh();all=await incidents();assert.equal(all.length,2);assert.notEqual(all[0].email_idempotency_key,all[1].email_idempotency_key);cases++;
// Source retention cannot fabricate recovery or generate another email for the same outage.
await reset();for(let i=0;i<2;i++){r=await dispatch();await response(r);}await age();await refresh();before=(await incidents())[0];
await db.exec('DELETE FROM private.storage_worker_runs');await refresh();assert.equal((await incidents())[0].status,'open');
for(let i=0;i<2;i++){r=await dispatch();await response(r);}await age();await refresh();all=await incidents();assert.equal(all.length,1);assert.equal(all[0].id,before.id);cases++;
await db.exec("UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='manual',resolution_outcome='acknowledged',resolution_note='Fixture review'");await refresh();assert.equal((await incidents()).length,1);cases++;
// Invalid summaries and wrong ownership cannot create a verified worker success.
await reset();r=await dispatch();own=await begin(r);await assert.rejects(()=>finish(own,'completed',{processed:1,skipped:0,recorded:0,unconfirmed:0}));
assert.equal(await finish({...own,claim_token:'00000000-0000-4000-8000-000000000099'}),false);assert.equal((await scalar('SELECT worker_result FROM private.storage_worker_runs')).worker_result,null);cases++;
// Duplicate starts serialize on the run row across real sessions.
await reset();r=await dispatch();const session=db.session();
await session.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.begin_storage_worker_run('${secret}','${r.id}');`);
const concurrent=db.queryAsync('SELECT public.begin_storage_worker_run($1,$2) data',[secret,r.id]);
await session.run('COMMIT;');assert.equal((await concurrent).rows[0].data,null);await session.close();cases++;
// Late dispatch cannot start a new workload; only a later fresh request can recover.
await reset();r=await dispatch();await age();assert.equal(await begin(r),null);assert.equal((await scalar('SELECT worker_started_at FROM private.storage_worker_runs')).worker_started_at,null);cases++;
// Existing cleanup owns retention; central evidence is independent from the run ledger.
await reset();for(let i=0;i<2;i++){r=await dispatch();await response(r);}await age();await refresh();
await db.exec("UPDATE private.storage_worker_runs SET dispatched_at=now()-interval '31 days';SELECT private.cleanup_logs_and_rate_limits()");
assert.equal((await scalar('SELECT count(*)::int n FROM private.storage_worker_runs')).n,0);assert.equal((await incidents())[0].status,'open');cases++;
console.log(`PASS: ${cases} Storage run and per-file uncertainty monitoring scenarios.`);
