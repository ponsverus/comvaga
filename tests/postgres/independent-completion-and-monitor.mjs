import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';
await import('./database-task-batches.mjs');
const db=createPostgresClient('comvaga_storage_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
let cases=0;const check=(a,b=true)=>{assert.deepEqual(a,b);cases++;};
const contract=await read('../../supabase/migrations/20261231105512_isolate_completion_and_monitor_sources.sql');
const activate=await read('../../supabase/migrations/20261231105513_activate_independent_completion.sql');
for(const migration of ['20261230010004_bound_notification_recovery_capacity','20261230010006_continue_monitor_email_delivery','20261230010008_align_background_monitoring'])
 await db.exec(await read('../../supabase/migrations/'+migration+'.sql'));
// Compare the old and refactored collectors before injecting any fault.
await db.exec(`INSERT INTO public.billing_events(provider,event_type,event_origin,processing_status,attempt_count,payload)
 VALUES('asaas','FIXTURE_DEAD_LETTER','reconciliation','dead_letter',8,'{}'),
 ('asaas','OWNER_SUBSCRIPTION_REACTIVATION_FAILED','internal',NULL,0,'{"request_id":"fixture-request","reason":"fixture"}');`);
const beforeSignals=await value("SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY case_key),'[]') FROM private.monitor_active_signals() s");
check(beforeSignals.length>=2);
await db.exec(contract);
check(await value("SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY case_key),'[]') FROM private.monitor_active_signals() s"),beforeSignals);
await db.exec(`DO $$DECLARE signature regprocedure;BEGIN
 FOR signature IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='cron' AND p.proname='alter_job'
 LOOP EXECUTE 'DROP FUNCTION '||signature;END LOOP;END$$;
CREATE FUNCTION cron.alter_job(job_id bigint,schedule text DEFAULT NULL,command text DEFAULT NULL,database text DEFAULT NULL,username text DEFAULT NULL,active boolean DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$UPDATE cron.job SET schedule=coalesce($2,schedule),command=coalesce($3,command),active=coalesce($6,active) WHERE jobid=$1$$;`);
await db.exec('UPDATE private.routine_monitor_policies SET monitoring_enabled=false');
await db.exec(activate);
check(await value("SELECT count(*)::int FROM cron.job WHERE active"),0);
check(await value("SELECT count(*)::int FROM private.routine_monitor_policies WHERE monitoring_enabled"),0);
check(await value("SELECT to_regprocedure('public.run_cron_auto_complete_and_reminders()')"),null);
// Each completion slice is independent of notification and retention failures.
await db.exec(`UPDATE cron.job SET active=true WHERE jobname IN ('appointments','delete','continue-appointment-completion','continue-database-tasks');
 TRUNCATE public.appointments;UPDATE private.database_task_progress SET running=false,phase=0;
 CREATE OR REPLACE FUNCTION public.fn_reconcile_notification_logs() RETURNS void LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected email fault';END$$;
 CREATE OR REPLACE FUNCTION private.enqueue_appointment_reminder_batch(p_limit integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected reminder fault';END$$;
 INSERT INTO public.appointments(service_id,date,start_time,end_time,status) SELECT '00000000-0000-4000-8000-000000000001',current_date-1,'09:00','10:00','scheduled' FROM generate_series(1,250);`);
await db.exec("SELECT private.run_database_task_slice('appointments',true)");
check(await value("SELECT count(*)::int FROM public.appointments WHERE status='completed'"),100);
await db.exec(`CREATE OR REPLACE FUNCTION private.cleanup_retention_batch(p_phase integer,p_cutoff timestamptz) RETURNS integer LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected cleanup fault';END$$;
 UPDATE private.database_task_progress SET running=true WHERE task_name='cleanup';`);
await assert.rejects(()=>db.exec('SELECT private.continue_database_tasks()'),/injected cleanup fault/);cases++;
await db.exec('SELECT private.continue_appointment_completion()');
check(await value("SELECT count(*)::int FROM public.appointments WHERE status='completed'"),200);
await db.exec('SELECT private.continue_appointment_completion()');
check(await value("SELECT count(*)::int FROM public.appointments WHERE status='completed'"),250);
check(await value("SELECT NOT running AND phase=1 FROM private.database_task_progress WHERE task_name='appointments'"));
await db.exec("UPDATE private.database_task_progress SET running=true WHERE task_name='appointments';UPDATE cron.job SET active=false WHERE jobname='appointments'");
const checkpoint=await value("SELECT to_jsonb(p) FROM private.database_task_progress p WHERE task_name='appointments'");
await db.exec('SELECT private.continue_appointment_completion()');
check(await value("SELECT to_jsonb(p) FROM private.database_task_progress p WHERE task_name='appointments'"),checkpoint);
// Both starters use the same lock, preventing duplicate concurrent slices.
const session=db.session();await session.run("BEGIN;SELECT pg_advisory_xact_lock(hashtextextended('database-task:appointments',0));");
check(await value("SELECT private.run_database_task_slice('appointments',true)"),null);
await session.run('ROLLBACK;');await session.close();
// Healthy collector semantics, including same-case priority, were checked above.
// Fault injection now replaces only external/independent source dependencies.
await db.exec(`CREATE TABLE private.isolation_probe(fault text);
CREATE FUNCTION private.isolation_probe(p_source text) RETURNS void LANGUAGE plpgsql AS $$BEGIN
 IF EXISTS(SELECT 1 FROM private.isolation_probe WHERE fault=p_source) THEN RAISE EXCEPTION 'injected sensitive source details';END IF;END$$;`);
const sources={refresh_routine_monitoring:['routine_supervision','integer'],refresh_storage_delete_queue:['storage_queue','void'],
 refresh_storage_worker_monitoring:['storage_worker','integer'],refresh_billing_worker_runs:['billing_worker','void'],
 refresh_asaas_quota_monitoring:['asaas_quota','void'],refresh_domain_monitor_recovery:['domain_recovery','integer'],request_monitor_delivery:['delivery_dispatch','bigint']};
for(const [fn,[source,type]] of Object.entries(sources)){
 const old=await value("SELECT pg_get_function_result(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND p.proname=$1",[fn]);
 if(old&&old!==type)await db.exec('DROP FUNCTION private.'+fn+'()');
 await db.exec(`CREATE OR REPLACE FUNCTION private.${fn}() RETURNS ${type} LANGUAGE plpgsql AS $$BEGIN PERFORM private.isolation_probe('${source}');${type==='void'?'RETURN;':'RETURN 0;'}END$$;`);
}
await db.exec(`CREATE OR REPLACE FUNCTION private.monitor_domain_signals(p_source text) RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb) LANGUAGE plpgsql AS $$BEGIN
 PERFORM private.isolation_probe('domain_'||p_source);
 IF p_source='notifications' THEN RETURN QUERY SELECT 'fixture:notification','notification_error',NULL::uuid,'{}'::jsonb;END IF;END$$;
CREATE OR REPLACE FUNCTION private.billing_worker_monitor_signals(p_monitoring_since timestamptz DEFAULT now()) RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb) LANGUAGE plpgsql AS $$BEGIN PERFORM private.isolation_probe('billing_signals');END$$;`);
const scan=()=>db.exec('SELECT private.scan_monitor_occurrences()');
const state=source=>value("SELECT to_jsonb(s) FROM private.monitor_source_state s WHERE source=$1",[source]);
await scan();check(await value('SELECT count(*)::int FROM private.monitor_source_state'),15);
const names=await value('SELECT jsonb_agg(source ORDER BY source) FROM private.monitor_source_state');
for(const source of names){
 await db.exec('TRUNCATE private.monitor_occurrences;TRUNCATE private.isolation_probe');
 await db.query('INSERT INTO private.isolation_probe VALUES($1)',[source]);
 await scan();check((await state(source)).consecutive_failures,1);
 check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='monitor_source_failure'"),0);
 await scan();check((await state(source)).consecutive_failures,2);
 const incident=await value("SELECT to_jsonb(m) FROM private.monitor_occurrences m WHERE rule_code='monitor_source_failure'");
 check(incident.evidence.monitor_source,source);
 check(await value("SELECT bool_and(last_success_at IS NOT NULL) FROM private.monitor_source_state WHERE source<>$1",[source]));
 check(JSON.stringify(incident).includes('sensitive'),false);
 await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='monitor_source_failure'"),1);
 check((await value("SELECT evidence FROM private.monitor_occurrences WHERE id=$1",[incident.id])).initial,incident.evidence.initial);
 // Only the faulty source recovering closes its episode; unrelated successes above did not.
 await db.exec('TRUNCATE private.isolation_probe');await scan();
 check(await value('SELECT status FROM private.monitor_occurrences WHERE id=$1',[incident.id]),'resolved');
 check((await state(source)).consecutive_failures,0);
}
// A source error does not erase an unrelated notification signal.
await db.exec("TRUNCATE private.monitor_occurrences;INSERT INTO private.isolation_probe VALUES('domain_auth_email')");
await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE case_key='fixture:notification'"),1);
await scan();
let incident=await value("SELECT to_jsonb(m) FROM private.monitor_occurrences m WHERE rule_code='monitor_source_failure'");
await db.exec("UPDATE private.monitor_occurrences SET email_status='sending',email_claim_token=gen_random_uuid(),email_last_attempt_at=now() WHERE rule_code='monitor_source_failure';TRUNCATE private.isolation_probe");
await scan();check(await value('SELECT status FROM private.monitor_occurrences WHERE id=$1',[incident.id]),'open');
check(await value("SELECT evidence->>'recovery_success_at' IS NOT NULL FROM private.monitor_occurrences WHERE id=$1",[incident.id]));
// Acceptance of a recovered episode remains conclusive if a new failure follows.
await db.exec("UPDATE private.monitor_occurrences SET email_status='accepted',email_claim_token=NULL WHERE rule_code='monitor_source_failure';INSERT INTO private.isolation_probe VALUES('domain_auth_email')");await scan();
check(await value('SELECT status FROM private.monitor_occurrences WHERE id=$1',[incident.id]),'resolved');
await scan();await scan();
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='monitor_source_failure'"),2);
await db.exec("UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='manual',resolution_outcome='acknowledged',resolution_note='Fixture review' WHERE rule_code='monitor_source_failure' AND status='open'");
await scan();check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='monitor_source_failure'"),2);
await db.exec('TRUNCATE private.isolation_probe');await scan();
await db.exec("INSERT INTO private.isolation_probe VALUES('domain_auth_email')");await scan();await scan();
check(await value("SELECT count(*)::int FROM private.monitor_occurrences WHERE rule_code='monitor_source_failure'"),3);
// Failed central overlap cannot publish an older result over a newer scan.
const concurrent=db.session();await concurrent.run("BEGIN;SELECT pg_advisory_xact_lock(hashtextextended('central-source-scan',0));");
const beforeCount=(await state('domain_auth_email')).consecutive_failures;await scan();check((await state('domain_auth_email')).consecutive_failures,beforeCount);
await concurrent.run('ROLLBACK;');await concurrent.close();
for(const role of ['anon','authenticated','service_role']){
 check(await value("SELECT has_table_privilege($1,'private.monitor_source_state','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 for(const fn of ['private.monitor_domain_signals(text)','private.record_monitor_source_result(text,text)','private.continue_appointment_completion()'])check(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,fn]),false);
}
// Activation in a live parent enables the new children and their policies.
await db.exec("BEGIN;UPDATE cron.job SET active=true;UPDATE private.routine_monitor_policies SET monitoring_enabled=true;CREATE FUNCTION public.run_cron_auto_complete_and_reminders() RETURNS void LANGUAGE sql AS $$SELECT$$;"+activate+`
 DO $$BEGIN
 IF (SELECT count(*) FROM cron.job WHERE jobname IN ('continue-appointment-completion','reconcile-notification-logs') AND active)<>2
 OR (SELECT count(*) FROM private.routine_monitor_policies WHERE routine_name IN ('continue-appointment-completion','reconcile-notification-logs') AND monitoring_enabled)<>2
 THEN RAISE EXCEPTION 'new child activation mismatch';END IF;END$$;ROLLBACK;`);cases++;
console.log('Independent completion and central isolation checks:',cases);
