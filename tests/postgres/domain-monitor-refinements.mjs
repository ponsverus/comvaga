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
let cases=0;
const check=(actual,expected=true)=>{assert.deepEqual(actual,expected);cases++;};
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const scalar=async(sql,args=[])=>(await rows(sql,args))[0];
const value=async(sql,args=[])=>Object.values(await scalar(sql,args))[0];
const scan=()=>value('SELECT private.scan_monitor_occurrences()');
const reset=async()=>{
 await db.exec(`TRUNCATE private.monitor_occurrences,public.business_subscriptions,public.notifications_logs,
 public.auth_email_logs,public.billing_events,private.billing_worker_runs,private.storage_worker_runs,
 public.storage_delete_queue,storage.objects,private.signup_confirmation_jobs,net.requests,net._http_response;
 UPDATE private.routine_monitor_policies SET monitoring_enabled=false;`);
};
const sub=async()=>{
 const id=crypto.randomUUID();
 await db.query(`INSERT INTO public.business_subscriptions(id,business_id,plan_code,status,provider,provider_subscription_id,
 provider_status,provider_status_source,provider_status_confirmed_at,trial_ends_at,billing_blocked_at)
 VALUES($1,$1,'premium','active','asaas','fixture','ACTIVE','asaas_api',now(),now(),now()+interval '2 days')`,[id]);
 return id;
};
const sync=async()=>{
 const id=await sub();
 await db.query(`UPDATE public.business_subscriptions SET provider_sync_status='pending',provider_sync_operation='apply_downgrade',
 provider_sync_requested_at=now(),provider_sync_provider_subscription_id='fixture',provider_sync_target_price_cents=600,
 provider_sync_target_plan_code='professional' WHERE id=$1`,[id]);return id;
};
const claim=worker=>rows("SELECT * FROM public.claim_subscription_provider_syncs('fixture-billing',$1,10)",[worker]);
const begin=(id,worker)=>value("SELECT public.begin_subscription_provider_sync($1,'apply_downgrade',$2)",[id,worker]);
const expire=id=>db.query("UPDATE public.business_subscriptions SET provider_sync_locked_at=now()-interval '6 minutes' WHERE id=$1",[id]);

await reset();let id=await sync();await claim('first');
check(await value('SELECT provider_sync_attempts FROM public.business_subscriptions WHERE id=$1',[id]),0);
await expire(id);await claim('second');
check(await value('SELECT provider_sync_uncertain_count FROM public.business_subscriptions WHERE id=$1',[id]),0);
check((await begin(id,'first')).started,false);check((await begin(id,'second')).started);
check((await begin(id,'second')).started,false);
check(await value('SELECT provider_sync_attempts FROM public.business_subscriptions WHERE id=$1',[id]),1);
await expire(id);await claim('third');
check(await scalar('SELECT provider_sync_attempts AS attempts,provider_sync_uncertain_count AS uncertain FROM public.business_subscriptions WHERE id=$1',[id]),{attempts:0,uncertain:1});
check((await value("SELECT public.finish_subscription_provider_sync($1,'apply_downgrade','{}','second')",[id])).provider_sync_stale);
check((await value("SELECT public.retry_subscription_provider_sync($1,'late','apply_downgrade',NULL,'second')",[id])).provider_sync_stale);
check((await value("SELECT public.finish_subscription_provider_sync($1,'apply_downgrade','{}')",[id])).provider_sync_stale);
await begin(id,'third');await expire(id);await claim('fourth');await scan();
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='provider_sync_unconfirmed'"),1);
check((await begin(id,'fourth')).started);await scan();
check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);
check((await value("SELECT public.finish_subscription_provider_sync($1,'apply_downgrade','{}','fourth')",[id])).provider_sync_finished);
await scan();check(await value('SELECT status FROM private.monitor_occurrences'),'resolved');

await reset();id=await sync();
for(let i=1;i<=8;i++){
 await db.query("UPDATE public.business_subscriptions SET provider_sync_next_attempt_at=now()-interval '1 second' WHERE id=$1",[id]);
 await claim('error-'+i);check((await begin(id,'error-'+i)).started);
 const result=await value("SELECT public.retry_subscription_provider_sync($1,'fixture','apply_downgrade',NULL,$2)",[id,'error-'+i]);
 check(result.provider_sync_dead_letter,i===8);
}
await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='provider_sync_failed'"),1);
await db.query("UPDATE public.business_subscriptions SET provider_sync_requested_at=now()+interval '1 second' WHERE id=$1",[id]);
check(await value('SELECT provider_sync_uncertain_count FROM public.business_subscriptions WHERE id=$1',[id]),0);

await reset();id=crypto.randomUUID();
await db.query(`INSERT INTO public.notifications_logs(id,appointment_id,event,status,recovery_enabled,dispatch_next_attempt_at)
 VALUES($1,gen_random_uuid(),'new_booking','pending',true,now()-interval '16 minutes')`,[id]);
await scan();check(await value('SELECT rule_code FROM private.monitor_occurrences'),'notification_delayed');
const frozen=await scalar('SELECT id,email_idempotency_key AS key FROM private.monitor_occurrences');
const token=crypto.randomUUID();
await db.query("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=$1",[token]);
await db.query("UPDATE public.notifications_logs SET status='error',retry_stopped_at=now() WHERE id=$1",[id]);
await scan();check(await value("SELECT latest_signal->>'rule_code' FROM private.monitor_occurrences"),'notification_error');
check(await value('SELECT email_idempotency_key FROM private.monitor_occurrences'),frozen.key);
await db.query("UPDATE public.notifications_logs SET status='sent' WHERE id=$1",[id]);await scan();
check(await value('SELECT status FROM private.monitor_occurrences'),'open');
check(await value('SELECT public.finish_monitor_email($1,$2,$3,NULL)',[frozen.id,token,'fixture-provider']));
await scan();check(await value('SELECT status FROM private.monitor_occurrences'),'resolved');

await reset();const message=crypto.randomUUID();
const auth=async(status,key=message,age='0 seconds',signup=false)=>db.query(`INSERT INTO public.auth_email_logs(request_id,action_type,status,metadata,created_at)
 VALUES(gen_random_uuid(),'recovery',$1,jsonb_build_object('message_id',$2::text,'signup_job_id',$3::text),now()-$4::interval)`,
 [status,key,signup?'fixture-signup-job':'',age]);
await auth('provider_error');await auth('provider_error');await scan();
check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);
await auth('received');await scan();check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);
await auth('sent');await scan();check(await value('SELECT status FROM private.monitor_occurrences'),'resolved');
await auth('received',crypto.randomUUID(),'16 minutes');await scan();
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='auth_email_unconfirmed' AND status='open'"),1);
await auth('provider_error',crypto.randomUUID(),'0 seconds',true);await scan();
check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),2);
const legacy=crypto.randomUUID();
await db.query("INSERT INTO public.auth_email_logs(request_id,action_type,status,metadata) VALUES($1,'recovery','provider_error','{\"message_index\":0}'),($1,'recovery','sent','{\"message_index\":0}')",[legacy]);
await scan();check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),2);

for(const kind of ['reactivation','cancel']){
 await reset();id=await sub();const rid=crypto.randomUUID();
 if(kind==='reactivation')await db.query('UPDATE public.business_subscriptions SET reactivation_request_id=$2,reactivation_requested_at=now(),reactivation_next_due_date=current_date+1 WHERE id=$1',[id,rid]);
 else await db.query("UPDATE public.business_subscriptions SET billing_action_kind='cancel',billing_action_request_id=$2,billing_action_started_at=now() WHERE id=$1",[id,rid]);
 const fail=reason=>value('SELECT public.record_monitor_verification_failure($1,$2,$3,$4,$5)',[id,kind,rid,reason,'fixture']);
 await fail('provider_unavailable');check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),0);
 await fail('provider_unavailable');
 const owner=await scalar("SELECT occurrence_id,claim_token,email_idempotency_key FROM public.claim_monitor_email('fixture-billing')");
 await fail('local_reconciliation_failed');await fail('local_reconciliation_failed');await scan();
 check(await value('SELECT email_claim_token FROM private.monitor_occurrences'),owner.claim_token);
 check(await value('SELECT email_idempotency_key FROM private.monitor_occurrences'),owner.email_idempotency_key);
 check(await value("SELECT latest_signal->>'rule_code' FROM private.monitor_occurrences"),kind+'_reconciliation_failed');
 check(await value('SELECT public.finish_monitor_email($1,$2,$3,NULL)',[owner.occurrence_id,owner.claim_token,'fixture']));
 await scan();check(await value('SELECT email_status FROM private.monitor_occurrences'),'accepted');
 if(kind==='reactivation')await db.query("UPDATE public.business_subscriptions SET reactivation_request_id=NULL,reactivation_requested_at=NULL,reactivation_next_due_date=NULL,provider_status_confirmed_at=now() WHERE id=$1",[id]);
 else await db.query("UPDATE public.business_subscriptions SET billing_action_kind=NULL,billing_action_request_id=NULL,billing_action_started_at=NULL,provider_status='DELETED',canceled_at=now() WHERE id=$1",[id]);
 check(await value('SELECT status FROM private.monitor_occurrences'),'resolved');
}

await reset();
for(const [n,summary,timed] of [[1,{plan_downgrades:{failed:1}},false],[2,{overdue_subscription_suspension:{failed:1}},false],
 [3,{error:'fixture'},false],[4,{processed:1},true],[6,{overdue_subscription_suspension:{error:'fixture'}},false]]){
 await db.query(`INSERT INTO private.billing_worker_runs(id,source,net_request_id,request_timeout_ms,dispatched_at,http_status_code,
 http_timed_out,http_checked_at,worker_completed_at,worker_summary) VALUES($1,'hourly_cron',$2,120000,now()-interval '20 minutes',
 $3,$4,now(),now(),$5::jsonb)`,[crypto.randomUUID(),n,timed?504:200,timed,JSON.stringify(summary)]);
}
await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='billing_worker_partial_failure'"),4);
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='billing_worker_transport_timeout'"),0);
await db.exec("INSERT INTO private.billing_worker_runs(id,source,net_request_id,request_timeout_ms,dispatched_at,http_timed_out) VALUES(gen_random_uuid(),'hourly_cron',5,120000,now()-interval '20 minutes',true)");
await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='billing_worker_transport_timeout'"),1);
await db.exec("UPDATE private.billing_worker_runs SET worker_completed_at=now(),worker_summary='{}' WHERE net_request_id=5");
await scan();check(await value("SELECT status FROM private.monitor_occurrences WHERE rule_code='billing_worker_transport_timeout'"),'resolved');

check(await value("SELECT has_function_privilege('anon','public.finish_subscription_provider_sync(uuid,text,jsonb,text)','EXECUTE')"),false);
check(await value("SELECT has_function_privilege('authenticated','private.observe_monitor_signal(text,text,uuid,jsonb)','EXECUTE')"),false);
check(await value("SELECT has_function_privilege('service_role','public.finish_subscription_provider_sync(uuid,text,jsonb,text)','EXECUTE')"));
// Separate PostgreSQL sessions: a reserved item can only be started once.
await reset();id=await sync();await claim('concurrent-owner');
let hold=db.session();
await hold.run(`BEGIN; SET request.jwt.claim.role='service_role'; SELECT public.begin_subscription_provider_sync('${id}','apply_downgrade','concurrent-owner');`);
const competing=db.queryAsync("SELECT public.begin_subscription_provider_sync($1,'apply_downgrade','concurrent-owner') AS result",[id]);
await hold.run('COMMIT;');await hold.close();
check((await competing).rows[0].result.started,false);
check(await value('SELECT provider_sync_attempts FROM public.business_subscriptions WHERE id=$1',[id]),1);
// Concurrent observations still describe one episode and one provider message key.
await reset();hold=db.session();
await hold.run("BEGIN; SELECT private.observe_monitor_signal('fixture:concurrent','auth_email_error',NULL,'{}');");
const observation=db.queryAsync("SELECT private.observe_monitor_signal('fixture:concurrent','auth_email_unconfirmed',NULL,'{}') AS result");
await hold.run('COMMIT;');await hold.close();await observation;
check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);
await reset();
// A new monitor must not turn retained old runs into fresh operational alerts.
const historical=crypto.randomUUID(),recent=crypto.randomUUID(),transport=crypto.randomUUID();
await db.query(`INSERT INTO private.billing_worker_runs(id,source,net_request_id,request_timeout_ms,dispatched_at,
 http_status_code,http_checked_at,worker_completed_at,worker_summary)
 VALUES($1,'hourly_cron',801,120000,now()-interval '30 days',200,now(),now(),'{"plan_downgrades":{"failed":1}}'),
 ($2,'hourly_cron',802,120000,now()-interval '20 minutes',200,now(),now(),'{"plan_downgrades":{"failed":1}}')`,[historical,recent]);
await db.query(`INSERT INTO private.billing_worker_runs(id,source,net_request_id,request_timeout_ms,dispatched_at,http_timed_out)
 VALUES($1,'hourly_cron',803,120000,now()-interval '20 minutes',true)`,[transport]);
await scan();
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='billing_worker_partial_failure'"),2);
const retained=await scalar('SELECT email_idempotency_key AS key,evidence FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+historical]);
await db.exec(await read('../../supabase/migrations/20261228212537_start_billing_monitor_with_new_runs.sql'));
check(await value('SELECT count(*)::int FROM private.billing_worker_monitor_signals()'),0);
check(await value('SELECT resolution_outcome FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+historical]),'historical_run_excluded');
check(await scalar('SELECT email_idempotency_key AS key,evidence FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+historical]),retained);
check(await value('SELECT count(*)::int FROM private.billing_worker_runs'),3);
// Explicit diagnostic starts exercise both sides of the fixed activation boundary.
check(await value("SELECT count(*)::int FROM private.billing_worker_monitor_signals(now()-interval '1 day')"),2);
check(await value("SELECT count(*)::int FROM private.billing_worker_monitor_signals(now()-interval '40 days')"),3);
await scan();await scan();
check(await value('SELECT count(*)::int FROM private.monitor_occurrences'),3);
check(await value('SELECT status FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+historical]),'resolved');
// Excluding an old run is not proof that its underlying failure recovered.
await db.query("UPDATE private.billing_worker_runs SET worker_completed_at=now(),worker_summary='{\"plan_downgrades\":{\"failed\":1}}' WHERE id=$1",[transport]);
await scan();check(await value('SELECT status FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+transport]),'open');
await db.query("UPDATE private.billing_worker_runs SET worker_summary='{}' WHERE id=$1",[transport]);
await scan();check(await value('SELECT status FROM private.monitor_occurrences WHERE case_key=$1',['billing_worker:'+transport]),'resolved');
const fixedDefault=await value("SELECT pg_get_expr(proargdefaults,0) FROM pg_proc WHERE oid='private.billing_worker_monitor_signals(timestamptz)'::regprocedure");
check(/now\(|clock_timestamp\(/.test(fixedDefault),false);
check(await value("SELECT to_regprocedure('private.billing_worker_monitor_signals()') IS NULL"));
await reset();
console.log(`PASS: ${cases} isolated domain monitoring checks; no real emails or gateway requests.`);
await db.close();
