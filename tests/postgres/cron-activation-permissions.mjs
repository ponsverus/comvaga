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
await db.exec(`DO $$BEGIN CREATE ROLE activation_test_migrator NOSUPERUSER BYPASSRLS;EXCEPTION WHEN duplicate_object THEN NULL;END$$;
DO $$DECLARE signature regprocedure;BEGIN
 FOR signature IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='cron' AND p.proname='alter_job'
 LOOP EXECUTE 'DROP FUNCTION '||signature;END LOOP;
END$$;
CREATE FUNCTION cron.alter_job(job_id bigint,schedule text DEFAULT NULL,command text DEFAULT NULL,database text DEFAULT NULL,username text DEFAULT NULL,active boolean DEFAULT NULL) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$UPDATE cron.job SET schedule=coalesce($2,schedule),command=coalesce($3,command),active=coalesce($6,active) WHERE jobid=$1$$;
ALTER FUNCTION cron.schedule(text,text,text) SECURITY DEFINER;
GRANT USAGE ON SCHEMA public,private,cron TO activation_test_migrator;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO activation_test_migrator;
GRANT SELECT,INSERT,UPDATE ON private.billing_reconciliation_jobs,private.routine_monitor_policies TO activation_test_migrator;
GRANT SELECT ON cron.job TO activation_test_migrator;
GRANT EXECUTE ON FUNCTION cron.alter_job(bigint,text,text,text,text,boolean),cron.schedule(text,text,text) TO activation_test_migrator;`);
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
assert.equal(await value("SELECT has_table_privilege('activation_test_migrator','cron.job','UPDATE')"),false);
const activate=await read('../../supabase/migrations/20261230010099_activate_bounded_background_work.sql');
await db.exec('SET ROLE activation_test_migrator;'+activate);
assert.equal(await value('SELECT count(*)::int FROM cron.job'),14);
assert.equal(await value("SELECT count(*)::int FROM cron.job WHERE command LIKE 'SET statement_timeout=%'"),9);
const ids=await value('SELECT jsonb_object_agg(jobname,jobid) FROM cron.job');
await db.exec('SELECT cron.alter_job(job_id=>jobid,active=>false) FROM cron.job;UPDATE private.routine_monitor_policies SET monitoring_enabled=false;');
await db.exec('SET ROLE activation_test_migrator;'+activate);
assert.equal(await value('SELECT count(*)::int FROM cron.job WHERE active'),0);
assert.equal(await value('SELECT count(*)::int FROM private.routine_monitor_policies WHERE monitoring_enabled'),0);
assert.deepEqual(await value('SELECT jsonb_object_agg(jobname,jobid) FROM cron.job'),ids);
console.log('Native cron API permission checks: 7; no direct catalog write privilege.');
