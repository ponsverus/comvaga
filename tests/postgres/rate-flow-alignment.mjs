import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_storage_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE; CREATE SCHEMA public');
for(const fixture of ['signup-confirmations','storage-delete-recovery','routine-supervision'])
  await db.exec(await read('./fixtures/'+fixture+'.sql'));
await db.exec('CREATE TABLE net._http_response(id bigint PRIMARY KEY,created timestamptz DEFAULT now(),status_code int,timed_out boolean,error_msg text)');
for(const migration of ['20261228121804_refine_storage_delete_queue','20261228121806_activate_storage_delete_recovery',
  '20261228170823_add_routine_monitor_policies','20261228170825_activate_routine_supervision',
  '20261228180035_track_storage_worker_runs','20261228180038_activate_storage_worker_monitoring'])
  await db.exec(await read('../../supabase/migrations/'+migration+'.sql'));
await db.exec(await read('./fixtures/domain-monitor-baseline.sql'));
await db.exec(await read('../../supabase/migrations/20261228202018_refine_domain_monitoring.sql'));
await db.exec(`CREATE TRIGGER review_source_capture AFTER INSERT OR UPDATE ON public.auth_email_logs
 FOR EACH ROW EXECUTE FUNCTION private.capture_monitor_source_error();
 CREATE TRIGGER review_event_capture AFTER INSERT ON public.billing_events
 FOR EACH ROW EXECUTE FUNCTION private.capture_monitor_source_error();
 CREATE TRIGGER review_subscription_resolution AFTER UPDATE ON public.business_subscriptions
 FOR EACH ROW EXECUTE FUNCTION private.resolve_monitor_from_subscription_update();`);

await db.exec(`
CREATE FUNCTION cron.schedule(p_name text,p_schedule text,p_command text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE j bigint;
BEGIN SELECT jobid INTO j FROM cron.job WHERE jobname=p_name;
 IF j IS NULL THEN SELECT coalesce(max(jobid),0)+1 INTO j FROM cron.job; INSERT INTO cron.job(jobid,jobname,active,command,schedule) VALUES(j,p_name,true,p_command,p_schedule);
 ELSE UPDATE cron.job SET command=p_command,schedule=p_schedule WHERE jobid=j; END IF;
 RETURN j; END $$;
CREATE FUNCTION cron.alter_job(job_id bigint,active boolean) RETURNS void LANGUAGE sql AS $$ UPDATE cron.job SET active=$2 WHERE jobid=$1 $$;
`);
await db.exec(await read('../../supabase/migrations/20261228212537_start_billing_monitor_with_new_runs.sql'));
for (const migration of ['20261229223756_preserve_provider_retry_windows','20261229224019_add_resumable_overdue_scan','20261229224736_activate_overdue_scan_continuations'])
 await db.exec(await read('../../supabase/migrations/'+migration+'.sql'));

await db.exec("ALTER TABLE public.business_subscriptions ALTER COLUMN plan_code SET DEFAULT 'premium', ALTER COLUMN trial_ends_at SET DEFAULT now(), ALTER COLUMN billing_blocked_at SET DEFAULT now(), ALTER COLUMN provider_status_source SET DEFAULT 'asaas_api', ALTER COLUMN provider_status_confirmed_at SET DEFAULT now()");
await db.exec('CREATE TRIGGER storage_queue_guard BEFORE INSERT ON public.storage_delete_queue FOR EACH ROW EXECUTE FUNCTION private.guard_storage_delete_queue_insert()');
let cases=0;
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const value=async(sql,args=[])=>Object.values(await scalar(sql,args))[0];
const check=(actual,expected=true)=>{assert.deepEqual(actual,expected);cases++;};
const id='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
// Direct RPC callers cannot bypass the client batch ceiling; validation precedes schedule lookups.
await db.exec(await read('../../supabase/migrations/20261229223653_align_booking_selection_limit.sql'));
await db.exec(`CREATE FUNCTION public.is_client() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
 ALTER TABLE public.clients ADD COLUMN status text DEFAULT 'active';
 INSERT INTO public.clients(id,user_id) VALUES('${id}','${id}');`);
await assert.rejects(()=>db.exec(`SET request.jwt.claim.sub='${id}';SELECT * FROM public.create_multiple_bookings('${id}','${id}',array_fill('${id}'::uuid,ARRAY[11]),current_date,time '09:00')`),/booking_item_limit_exceeded/);cases++;
// Provider pauses survive a new worker and do not spend unstarted item attempts.
await db.exec(`TRUNCATE private.billing_overdue_cycles,private.monitor_occurrences,public.business_subscriptions,private.billing_worker_runs,net.requests;
 INSERT INTO public.business_subscriptions(id,business_id,provider,provider_subscription_id,provider_sync_status,provider_sync_operation,provider_sync_attempts,provider_sync_requested_at,updated_at)
 VALUES('${id}','${id}','asaas','sub-test','pending','apply_downgrade',0,now(),now()),
 ('${other}','${other}','asaas','sub-other','pending','apply_downgrade',0,now(),now());`);
let claimed=(await db.query("SELECT * FROM public.claim_subscription_provider_syncs('fixture-billing','worker-a',10)")).rows;
check(claimed.length,2);
let begun=await value("SELECT public.begin_subscription_provider_sync($1,'apply_downgrade','worker-a')",[id]);check(begun.started);
await db.exec("SELECT public.defer_subscription_provider_syncs('worker-a',3600)");
let unstarted=await scalar('SELECT provider_sync_status,provider_sync_attempts,provider_sync_locked_by FROM public.business_subscriptions WHERE id=$1',[other]);
check(unstarted,{provider_sync_status:'retryable',provider_sync_attempts:0,provider_sync_locked_by:null});
check((await db.query("SELECT * FROM public.claim_subscription_provider_syncs('fixture-billing','worker-b',10)")).rows.length,0);
check((await value("SELECT public.begin_subscription_provider_sync($1,'apply_downgrade','worker-b')",[other])).started,false);
check(await value("SELECT blocked_until>now()+interval '59 minutes' FROM private.external_service_cooldowns WHERE scope='asaas_subscription_sync'"));
await db.exec("SELECT private.defer_external_service('asaas_subscription_sync',60)");
check(await value("SELECT blocked_until>now()+interval '59 minutes' FROM private.external_service_cooldowns WHERE scope='asaas_subscription_sync'"));
// Alert identity remains fixed, but its claim respects provider deadlines across invocations.
await db.exec("TRUNCATE private.monitor_occurrences;INSERT INTO private.monitor_occurrences(id,case_key,rule_code,evidence) VALUES('"+id+"','fixture-email','billing_worker_unconfirmed','{}')");
let message=await scalar("SELECT * FROM public.claim_monitor_email('fixture-billing')");
const messageKey=message.email_idempotency_key;
check(await value('SELECT public.finish_monitor_email($1,$2,NULL,$3,3600)',[id,message.claim_token,'onesignal_http_429']));
await db.exec("UPDATE private.monitor_occurrences SET email_last_attempt_at=now()-interval '31 minutes'");
check((await db.query("SELECT * FROM public.claim_monitor_email('fixture-billing')")).rows.length,0);
check(await value('SELECT email_idempotency_key=$2::uuid FROM private.monitor_occurrences WHERE id=$1',[id,messageKey]));
check(await value('SELECT public.finish_monitor_email($1,$2,$3,NULL,NULL)',[id,message.claim_token,'late-result']),false);
await db.exec("UPDATE private.external_service_cooldowns SET blocked_until=now()-interval '1 second';UPDATE private.monitor_occurrences SET email_next_attempt_at=now()-interval '1 second'");
message=await scalar("SELECT * FROM public.claim_monitor_email('fixture-billing')");check(message.email_idempotency_key,messageKey);
check(await value('SELECT public.finish_monitor_email($1,$2,$3,NULL,NULL)',[id,message.claim_token,'accepted']));
check((await db.query("SELECT * FROM public.claim_monitor_email('fixture-billing')")).rows.length,0);
// Repeated Storage throttling remains pending, opens one distinct case, and recovers on confirmed deletion.
await db.exec("TRUNCATE public.storage_delete_queue,storage.objects;DELETE FROM private.external_service_cooldowns WHERE scope='storage_delete';INSERT INTO storage.objects(bucket_id,name,version) VALUES('logos','00000000-0000-4000-8000-000000000001/logo.webp','v1');INSERT INTO public.storage_delete_queue(bucket,path) VALUES('logos','00000000-0000-4000-8000-000000000001/logo.webp')");
for(let attempt=0;attempt<2;attempt++) {
 const item=await value("SELECT public.claim_storage_delete('fixture-storage')");
 check((await value("SELECT public.begin_storage_delete($1,$2,'fixture-storage')",[item.id,item.claim_token])).ready);
 check(await value("SELECT public.finish_storage_delete($1,$2,'fixture-storage','deferred',429,1800)",[item.id,item.claim_token]));
 check(await value('SELECT failure_count FROM public.storage_delete_queue WHERE id=$1',[item.id]),0);
 check(await value('SELECT deferred_count FROM public.storage_delete_queue WHERE id=$1',[item.id]),attempt+1);
 check(await value("SELECT public.claim_storage_delete('fixture-storage')"),null);
 await db.exec("SELECT private.scan_monitor_occurrences()");
 check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='storage_provider_throttled'"),attempt===0?0:1);
 await db.exec("UPDATE private.external_service_cooldowns SET blocked_until=now()-interval '1 second' WHERE scope='storage_delete';UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second'");
}
await db.exec("SELECT private.scan_monitor_occurrences();UPDATE private.monitor_occurrences SET email_status='accepted' WHERE rule_code='storage_provider_throttled'");
const storageItem=await value("SELECT public.claim_storage_delete('fixture-storage')");
await value("SELECT public.begin_storage_delete($1,$2,'fixture-storage')",[storageItem.id,storageItem.claim_token]);
await db.exec('DELETE FROM storage.objects');
check(await value("SELECT public.finish_storage_delete($1,$2,'fixture-storage','accepted',200,NULL)",[storageItem.id,storageItem.claim_token]));
await db.exec('SELECT private.scan_monitor_occurrences()');
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='storage_provider_throttled' AND status='resolved'"),1);
check(await value('SELECT jsonb_array_length(deferred_events) FROM public.storage_delete_queue WHERE id=$1',[storageItem.id]),2);
// Durable daily leases, full completion, stable traversal and paused-project authority.
await db.exec(`TRUNCATE private.billing_overdue_cycles,private.billing_worker_runs,public.business_subscriptions,net.requests;
 UPDATE cron.job SET active=true WHERE jobname='suspend-subscriptions-after-two-overdue-charges';
 INSERT INTO public.business_subscriptions(id,business_id,provider,provider_subscription_id,provider_status,provider_sync_status)
 VALUES('${id}','${id}','asaas','sub-one','ACTIVE','synced'),('${other}','${other}','asaas','sub-two','ACTIVE','synced');`);
const runId=await value("SELECT private.dispatch_billing_worker('daily_overdue_cron','{}',120000,NULL)");
let c=await value('SELECT public.claim_overdue_scan($1,NULL)',[runId]);check(c.status,'running');
check(await value('SELECT public.claim_overdue_scan($1,NULL)',[runId]),null);
check(await value('SELECT count(*)::int FROM private.billing_overdue_cycles'),1);
c=await value("SELECT public.checkpoint_overdue_scan($1,$2,'{}','{}',false)",[c.id,c.claim_token]);check(c.business_id,id);
check(await value('SELECT public.authorize_overdue_mutation($1,$2)',[c.id,c.claim_token]));
await db.exec("UPDATE public.business_subscriptions SET reactivation_request_id=gen_random_uuid(),reactivation_requested_at=now(),reactivation_next_due_date=current_date+1 WHERE business_id='"+id+"'");
check(await value('SELECT public.authorize_overdue_mutation($1,$2)',[c.id,c.claim_token]),false);
await db.exec("UPDATE public.business_subscriptions SET reactivation_request_id=NULL,reactivation_requested_at=NULL,reactivation_next_due_date=NULL");
const oldClaim=c.claim_token;
await db.exec("UPDATE private.billing_overdue_cycles SET lease_until=now()-interval '1 second'");
let next=await value('SELECT public.claim_overdue_scan(NULL,$1)',[c.id]);check(next.claim_token!==oldClaim);
check(await value("SELECT public.checkpoint_overdue_scan($1,$2,'{}','{}',true)",[c.id,oldClaim]),null);
check(await value('SELECT public.release_overdue_scan($1,$2,NULL,0)',[c.id,oldClaim]),false);
c=next;
c=await value("SELECT public.checkpoint_overdue_scan($1,$2,'{\"phase\":\"scan\"}','{\"inspected\":1}',true)",[c.id,c.claim_token]);check(c.business_id,other);
check(c.status,'running');
// Provider pause is durable and does not signal completion or consume failure retries.
check(await value('SELECT public.release_overdue_scan($1,$2,NULL,3600)',[c.id,c.claim_token]));
check(await value('SELECT public.claim_overdue_scan(NULL,$1)',[c.id]),null);
check(await value('SELECT step_failures FROM private.billing_overdue_cycles WHERE id=$1',[c.id]),0);
await db.exec("UPDATE private.billing_overdue_cycles SET next_attempt_at=now()-interval '1 second'");
c=await value('SELECT public.claim_overdue_scan(NULL,$1)',[c.id]);
c=await value("SELECT public.checkpoint_overdue_scan($1,$2,'{}','{\"inspected\":2}',true)",[c.id,c.claim_token]);check(c.status,'completed');check(c.summary.inspected,2);check(c.completed_at!==null);
check(await value('SELECT public.claim_overdue_scan($1,NULL)',[runId]),null);
check(await value('SELECT count(*)::int FROM private.billing_overdue_cycles'),1);
// Completed slices are not the final authority for unfinished logical cycles.
await db.exec("UPDATE private.billing_overdue_cycles SET status='running',completed_at=NULL,started_at=now()-interval '27 hours',next_attempt_at=now()+interval '1 hour'");
check(await value("SELECT count(*)::int FROM private.billing_worker_monitor_signals('-infinity') WHERE case_key LIKE 'billing_overdue_cycle:%'"),1);
await db.exec("SELECT private.observe_monitor_signal(case_key,rule_code,business_id,evidence) FROM private.billing_worker_monitor_signals('-infinity') WHERE case_key LIKE 'billing_overdue_cycle:%';UPDATE private.monitor_occurrences SET email_status='accepted' WHERE case_key LIKE 'billing_overdue_cycle:%'");
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE case_key LIKE 'billing_overdue_cycle:%' AND status='open'"),1);
await db.exec("UPDATE private.billing_overdue_cycles SET status='completed',completed_at=now();SELECT private.refresh_domain_monitor_recovery()");
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE case_key LIKE 'billing_overdue_cycle:%' AND status='resolved'"),1);
// New recovery cron and policy inherit the daily schedule's activation. No P2 work is enabled.
await db.exec("UPDATE cron.job SET active=false WHERE jobname='suspend-subscriptions-after-two-overdue-charges'");
check(await value('SELECT public.claim_overdue_scan($1,NULL)',[runId]),null);
const requests=await value('SELECT count(*)::int FROM net.requests');await db.exec('SELECT private.resume_due_overdue_scans()');check(await value('SELECT count(*)::int FROM net.requests'),requests);
// Concurrent leases grant exactly one owner, including a stale worker racing a replacement.
await db.exec("UPDATE cron.job SET active=true WHERE jobname='suspend-subscriptions-after-two-overdue-charges';UPDATE private.billing_overdue_cycles SET status='running',completed_at=NULL,claim_token=NULL,lease_until=NULL,next_attempt_at=now()");
const leases=await Promise.all([db.queryAsync('SELECT public.claim_overdue_scan(NULL,$1) AS data',[c.id]),db.queryAsync('SELECT public.claim_overdue_scan(NULL,$1) AS data',[c.id])]);
check(leases.filter(x=>x.rows[0].data!==null).length,1);
// Privilege tests include every new server RPC and every new private table.
for(const role of ['anon','authenticated'])for(const sig of ['public.claim_overdue_scan(uuid,uuid)','public.checkpoint_overdue_scan(uuid,uuid,jsonb,jsonb,boolean)','public.release_overdue_scan(uuid,uuid,text,integer)','public.authorize_overdue_mutation(uuid,uuid)','public.defer_subscription_provider_syncs(text,integer)'])
 check(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,sig]),false);
for(const role of ['anon','authenticated','service_role'])for(const table of ['private.billing_overdue_cycles','private.external_service_cooldowns'])
 check(await value("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')",[role,table]),false);
console.log('Rate-flow SQL checks:',cases);
await db.close();
