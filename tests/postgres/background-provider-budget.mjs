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
await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS monitor_asaas_quota_open_episode_idx ON private.monitor_occurrences(rule_code,(evidence->>'pool'),(evidence->>'window_kind')) WHERE status='open' AND rule_code IN ('asaas_pool_quota_warning','asaas_pool_quota_blocked')`);
await db.exec('DROP FUNCTION private.refresh_asaas_quota_monitoring()');
await db.exec(await read('../../supabase/migrations/20261230010010_budget_actual_background_provider_calls.sql'));
let cases=0;const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];const check=(a,b=true)=>{assert.deepEqual(a,b);cases++;};
check(await value("SELECT sum(pool_12h_limit)::int FROM private.asaas_pool_limits()"),19990);
check(await value("SELECT count(*)::int FROM (VALUES('recover',55,12,'billing:pool:recover',2200,165),('reactivate',61,12,'billing:pool:reactivate',3050,183),('create_checkout',33,24,'billing:pool:checkout',3300,132),('cancel_subscription',12,12,'billing:pool:maintenance',1440,80),('cancel_checkout',1,24,'billing:pool:maintenance',1440,80),('cancel_downgrade',2,12,'billing:pool:maintenance',1440,80)) e(a,c,o,p,h,m) CROSS JOIN LATERAL private.owner_asaas_action_limits(e.a) l WHERE (l.reservation_cost,l.owner_12h_limit,l.pool_action,l.pool_12h_limit,l.pool_minute_limit)=(e.c,e.o,e.p,e.h,e.m)"),6);
await db.exec("TRUNCATE private.rate_limits,private.monitor_occurrences;INSERT INTO private.rate_limits(action,actor_key,window_start,attempts) VALUES('billing:pool:background','asaas',date_trunc('minute',now()),99)");
check((await value('SELECT public.reserve_asaas_background_call()')).allowed);
check((await value('SELECT public.reserve_asaas_background_call()')).allowed,false);
check(await value("SELECT sum(attempts)::int FROM private.rate_limits WHERE action='billing:pool:background'"),100);
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='asaas_pool_quota_blocked'"),1);
await db.exec("TRUNCATE private.rate_limits;INSERT INTO private.rate_limits(action,actor_key,window_start,attempts) VALUES('billing:pool:background','asaas',date_trunc('minute',now())-interval '1 hour',10000)");
const pause=await value('SELECT public.reserve_asaas_background_call()');check(pause.allowed,false);check(pause.retry_after>36000);
await db.exec("SELECT private.refresh_asaas_quota_monitoring();UPDATE private.monitor_occurrences SET email_status='accepted',last_seen_at=now()-interval '32 minutes';TRUNCATE private.rate_limits;SELECT private.refresh_asaas_quota_monitoring()");
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE status='open'"),0);
for(const role of ['anon','authenticated'])check(await value("SELECT has_function_privilege($1,'public.reserve_asaas_background_call()','EXECUTE')",[role]),false);
console.log('Background budget SQL checks:',cases);
