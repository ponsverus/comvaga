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
await db.exec(`ALTER TABLE public.billing_checkout_sessions ADD COLUMN subscription_id uuid,ADD COLUMN provider text DEFAULT 'asaas',ADD COLUMN provider_customer_id text,ADD COLUMN provider_subscription_id text,ADD COLUMN last_error text,ADD COLUMN metadata jsonb DEFAULT '{}',ADD COLUMN expires_at timestamptz,ADD COLUMN updated_at timestamptz DEFAULT now();`);
await db.exec(await read('../../supabase/migrations/20261230010007_bound_checkout_reconciliation.sql'));
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
const business='00000000-0000-4000-8000-000000000001';
await db.query('INSERT INTO businesses(id) VALUES($1)',[business]);
await db.query("INSERT INTO billing_checkout_sessions(business_id,status,expires_at) SELECT $1,'active',now()-interval '1 hour' FROM generate_series(1,450)",[business]);
for(const expected of [200,400,450]) {await value('SELECT private.reconcile_stale_billing_checkout_sessions(NULL)');assert.equal(await value("SELECT count(*)::int FROM billing_checkout_sessions WHERE status='expired'"),expected);}
assert.equal(await value("SELECT count(*)::int FROM billing_events WHERE event_type='CHECKOUT_EXPIRED'"),450);
await value('SELECT private.reconcile_stale_billing_checkout_sessions(NULL)');assert.equal(await value("SELECT count(*)::int FROM billing_events WHERE event_type='CHECKOUT_EXPIRED'"),450);
console.log('Checkout batch checks: 5; original audit events remain unique.');
