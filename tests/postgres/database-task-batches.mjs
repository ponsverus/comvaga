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

await db.exec(`CREATE TABLE IF NOT EXISTS public.businesses(id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.billing_checkout_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid,action text,status text,upgrade_applied_at timestamptz,provider_checkout_id text);
ALTER TABLE public.business_subscriptions ADD COLUMN IF NOT EXISTS pending_plan_change_type text;
`);
for(const migration of ['20261230010000_add_billing_reconciliation_queue','20261230010001_supervise_billing_reconciliation'])
 await db.exec(await read('../../supabase/migrations/'+migration+'.sql'));
await db.exec(`CREATE TABLE public.services(id uuid PRIMARY KEY,price numeric,offer_price numeric);
CREATE TABLE public.appointments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid,professional_id uuid,client_id uuid,service_id uuid,date date,start_time time,end_time time,status text,completed_at timestamptz,final_price numeric,reminder_sent boolean DEFAULT false);
CREATE TABLE private.notification_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),notification_log_id uuid,status text,claim_token uuid,last_error text,next_attempt_at timestamptz,last_attempt_at timestamptz,created_at timestamptz DEFAULT now());
ALTER TABLE net._http_response ADD COLUMN IF NOT EXISTS content text;
CREATE FUNCTION private.reconcile_notification_dispatch(uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
CREATE FUNCTION private.refresh_notification_recovery(uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$SELECT$$;
CREATE FUNCTION private.enqueue_notification(uuid,text,jsonb) RETURNS uuid LANGUAGE sql AS $$SELECT gen_random_uuid()$$;
`);
await db.exec(await read('../../supabase/migrations/20261230010003_batch_scheduled_database_work.sql'));
let cases=0;
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
const check=(actual,expected=true)=>{assert.deepEqual(actual,expected);cases++;};
const id='00000000-0000-4000-8000-000000000001';
await db.exec(`INSERT INTO public.services VALUES('${id}',10,NULL);
 INSERT INTO public.appointments(service_id,date,start_time,end_time,status) SELECT '${id}',current_date-1,'09:00','10:00','scheduled' FROM generate_series(1,250);`);
await value("SELECT private.run_database_task_slice('appointments',true)");
check(await value("SELECT count(*)::int FROM appointments WHERE status='completed'"),100);
check(await value("SELECT phase FROM private.database_task_progress WHERE task_name='appointments'"),0);
await value("SELECT private.run_database_task_slice('appointments',false)");
check(await value("SELECT count(*)::int FROM appointments WHERE status='completed'"),200);
await value("SELECT private.run_database_task_slice('appointments',false)");
check(await value("SELECT count(*)::int FROM appointments WHERE status='completed'"),250);
check(await value("SELECT phase FROM private.database_task_progress WHERE task_name='appointments'"),1);
await value("SELECT private.run_database_task_slice('appointments',false)");
await value("SELECT private.run_database_task_slice('appointments',false)");
check(await value("SELECT NOT running AND completed_at IS NOT NULL FROM private.database_task_progress WHERE task_name='appointments'"));
// Rollback of a later slice never undoes prior committed slices.
await db.exec("INSERT INTO private.rate_limits(action,actor_key,window_start,attempts) SELECT 'fixture',i::text,now()-interval '3 days',1 FROM generate_series(1,450)i;");
await db.exec("UPDATE private.database_task_progress SET running=true,phase=8,cutoff_at=now(),started_at=now() WHERE task_name='cleanup'");
await value("SELECT private.run_database_task_slice('cleanup',false)");
check(await value("SELECT count(*)::int FROM private.rate_limits WHERE action='fixture'"),250);
await assert.rejects(()=>db.exec("BEGIN;SET LOCAL statement_timeout='30ms';SELECT private.run_database_task_slice('cleanup',false);SELECT pg_sleep(0.15);COMMIT;"),/statement timeout/);
check(await value("SELECT count(*)::int FROM private.rate_limits WHERE action='fixture'"),250);
await value("SELECT private.run_database_task_slice('cleanup',false)");
check(await value("SELECT count(*)::int FROM private.rate_limits WHERE action='fixture'"),50);
await value("SELECT private.run_database_task_slice('cleanup',false)");
check(await value("SELECT count(*)::int FROM private.rate_limits WHERE action='fixture'"),0);
check(await value("SELECT phase FROM private.database_task_progress WHERE task_name='cleanup'"),9);
// Disabled parent jobs leave pending work untouched, even when a continuation is called directly.
await db.exec("UPDATE cron.job SET active=false;UPDATE private.database_task_progress SET running=true");
const before=await value('SELECT sum(phase)::int FROM private.database_task_progress');
await db.exec('SELECT private.continue_database_tasks()');check(await value('SELECT sum(phase)::int FROM private.database_task_progress'),before);
for(const role of ['anon','authenticated','service_role'])check(await value("SELECT has_function_privilege($1,'private.run_database_task_slice(text,boolean)','EXECUTE')",[role]),false);
console.log('Database task slice checks:',cases);
