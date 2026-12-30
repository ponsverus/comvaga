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
let cases=0;
const val=async(q,args=[])=>(await db.query(q,args)).rows[0];
const value=async(q,args=[])=>Object.values(await val(q,args))[0];
const check=(actual,expected=true)=>{assert.deepEqual(actual,expected);cases++;};
const id='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
await db.exec(`INSERT INTO public.businesses VALUES('${id}'),('${other}');
 UPDATE cron.job SET active=true WHERE jobname='process-billing-events';
 INSERT INTO private.billing_reconciliation_jobs(business_id) VALUES('${id}'),('${other}');`);
let a=await value('SELECT public.claim_billing_reconciliation()');
check(a.business_id,id);
let b=await value('SELECT public.claim_billing_reconciliation()');check(b.business_id,other);
check(await value('SELECT public.claim_billing_reconciliation()'),null);
check(await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,NULL)',[id,crypto.randomUUID()]),false);
check(await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,NULL)',[id,a.claim_token]));
check(await value('SELECT phase FROM private.billing_reconciliation_jobs WHERE business_id=$1',[id]),1);
// Budget yields, provider waits and confirmed failures have distinct accounting.
a=await value('SELECT public.claim_billing_reconciliation()');
check(await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,3600)',[id,a.claim_token]));
check(await value('SELECT consecutive_failures FROM private.billing_reconciliation_jobs WHERE business_id=$1',[id]),0);
check(await value("SELECT blocked_until>now()+interval '59 minutes' FROM private.external_service_cooldowns WHERE scope='asaas_reconciliation'"));
check(await value('SELECT public.claim_billing_reconciliation()'),null);
await db.exec("DELETE FROM private.external_service_cooldowns WHERE scope='asaas_reconciliation';UPDATE private.billing_reconciliation_jobs SET next_attempt_at=now()-interval '1 second'");
a=await value('SELECT public.claim_billing_reconciliation()');
await value('SELECT public.finish_billing_reconciliation_phase($1,$2,$3,60)',[id,a.claim_token,'fixture failure']);
check(await value('SELECT consecutive_failures FROM private.billing_reconciliation_jobs WHERE business_id=$1',[id]),1);
// Replacement claim fences an old worker; concurrent requests survive a successful checkpoint.
await db.exec("UPDATE private.billing_reconciliation_jobs SET next_attempt_at=now()-interval '1 second',lease_until=now()-interval '1 second' WHERE claim_token IS NOT NULL");
a=await value('SELECT public.claim_billing_reconciliation()');
const old=a.claim_token;
await db.query("UPDATE private.billing_reconciliation_jobs SET lease_until=now()-interval '1 second' WHERE business_id=$1",[a.business_id]);
b=await value('SELECT public.claim_billing_reconciliation()');check(b.claim_token!==old);
check(await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,NULL)',[a.business_id,old]),false);
await db.query('SELECT private.request_billing_reconciliation($1)',[b.business_id]);
check(await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,NULL)',[b.business_id,b.claim_token]));
check(await value('SELECT phase FROM private.billing_reconciliation_jobs WHERE business_id=$1',[b.business_id]),0);
// Full-pass cadence and unfinished-business continuation are stored, not inferred from an HTTP success.
await db.exec('UPDATE private.billing_reconciliation_jobs SET claim_token=NULL,lease_until=NULL,phase=3,next_attempt_at=now()');
a=await value('SELECT public.claim_billing_reconciliation()');
await value('SELECT public.finish_billing_reconciliation_phase($1,$2,NULL,NULL)',[a.business_id,a.claim_token]);
check(await value("SELECT last_success_at IS NOT NULL AND next_attempt_at>now()+interval '5 hours' FROM private.billing_reconciliation_jobs WHERE business_id=$1",[a.business_id]));
// Claims do not fan out across two sessions for one due business.
await db.exec('DELETE FROM private.billing_reconciliation_jobs;');
await db.query('INSERT INTO private.billing_reconciliation_jobs(business_id) VALUES($1)',[id]);
const session=db.session();await session.run("BEGIN;SET request.jwt.claim.role='service_role';SELECT public.claim_billing_reconciliation();");
check((await db.queryAsync('SELECT public.claim_billing_reconciliation() data')).rows[0].data,null);
await session.run('COMMIT;');await session.close();
// Disabled P2 parent prevents work even if a continuation is invoked directly.
await db.exec("UPDATE cron.job SET active=false WHERE jobname='process-billing-events';UPDATE private.billing_reconciliation_jobs SET claim_token=NULL,lease_until=NULL,next_attempt_at=now()");
check(await value('SELECT public.claim_billing_reconciliation()'),null);
for(const role of ['anon','authenticated'])for(const sig of ['public.claim_billing_reconciliation()','public.finish_billing_reconciliation_phase(uuid,uuid,text,integer)','public.release_unstarted_billing_events(text)','public.release_unstarted_provider_syncs(text)'])
 check(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,sig]),false);
console.log('Billing reconciliation SQL checks:',cases);
