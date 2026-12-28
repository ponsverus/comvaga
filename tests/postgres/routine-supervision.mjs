import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';
const db=createPostgresClient('comvaga_routines_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE;CREATE SCHEMA public');
for(const f of ['signup-confirmations','storage-delete-recovery','routine-supervision'])await db.exec(await read('./fixtures/'+f+'.sql'));
for(const f of ['20261228121804_refine_storage_delete_queue','20261228121806_activate_storage_delete_recovery','20261228170823_add_routine_monitor_policies','20261228170825_activate_routine_supervision'])await db.exec(await read('../../supabase/migrations/'+f+'.sql'));
assert.equal((await scalar("SELECT monitoring_enabled FROM private.routine_monitor_policies WHERE routine_name='process-storage-delete-queue'")).monitoring_enabled,false);
assert.equal((await scalar('SELECT count(*)::int n FROM private.routine_monitor_policies')).n,10);
const refresh=async()=>(await scalar('SELECT private.refresh_routine_monitoring() n')).n;
const cases=async()=> (await db.query("SELECT * FROM private.monitor_occurrences WHERE rule_code='scheduled_routine_issue' ORDER BY opened_at,id")).rows;
const observation=async()=> (await scalar("SELECT private.read_routine_monitor(p) value FROM private.routine_monitor_policies p WHERE routine_name='appointments'")).value;
const reset=async()=>{
 await db.exec("TRUNCATE cron.job_run_details,private.monitor_occurrences,net.requests;UPDATE cron.job SET active=true;SET cron.log_run='on'");
 await db.exec("UPDATE private.routine_monitor_policies SET monitoring_enabled=false;UPDATE private.routine_monitor_policies SET monitoring_enabled=true;UPDATE private.routine_monitor_policies SET monitoring_enabled=false WHERE routine_name<>'appointments';UPDATE private.routine_monitor_policies SET monitoring_since=now()-interval '1 hour' WHERE routine_name='appointments'");
 await run('succeeded','10 minutes');
};
const run=async(status,age='1 minute',ended=true)=>{
 await db.query(`INSERT INTO cron.job_run_details(jobid,status,start_time,end_time) VALUES(2,$1,now()-$2::interval-interval '1 second',CASE WHEN $3='yes' THEN now()-$2::interval END)`,[status,age,ended?'yes':'no']);
};
let passed=0;
await reset();assert.equal(await refresh(),0);assert.equal((await cases()).length,0);passed++;
await run('failed','5 minutes');await refresh();assert.equal((await cases()).length,0);
await run('failed','4 minutes');await refresh();let all=await cases();assert.equal(all.length,1);assert.equal(all[0].evidence.initial.issue,'consecutive_failures');assert.equal(all[0].evidence.initial.observed_failures,2);passed++;
const frozen=all[0];await refresh();await refresh();all=await cases();assert.equal(all.length,1);assert.deepEqual(all[0].evidence.initial,frozen.evidence.initial);assert.equal(all[0].email_idempotency_key,frozen.email_idempotency_key);passed++;
// Fresh real success after opening recovers; failed rows remain unchanged.
await run('succeeded','0 seconds');await refresh();all=await cases();assert.equal(all[0].status,'resolved');assert.equal(all[0].resolution_outcome,'routine_sql_success_confirmed');
assert.equal((await scalar("SELECT count(*)::int n FROM cron.job_run_details WHERE status='failed'")).n,2);passed++;
await reset();await run('failed','5 minutes');await run('succeeded','4 minutes');await run('failed','3 minutes');await refresh();assert.equal((await cases()).length,0);passed++;
await reset();await db.exec("DELETE FROM cron.job_run_details;UPDATE private.routine_monitor_policies SET monitoring_since=now()-interval '46 minutes' WHERE routine_name='appointments'");await refresh();all=await cases();assert.equal(all.length,1);assert.equal(all[0].evidence.initial.issue,'success_overdue');passed++;
await reset();await run('running','1 minute',false);await refresh();assert.equal((await cases()).length,0);passed++;
await reset();await run('running','3 minutes',false);await refresh();all=await cases();assert.equal(all[0].evidence.initial.issue,'run_unconfirmed');assert.equal(all[0].evidence.initial.observed_failures,0);passed++;
await reset();await db.query("UPDATE cron.job SET active=false WHERE jobname='appointments'");await refresh();all=await cases();assert.equal(all[0].evidence.initial.issue,'job_disabled');passed++;
await reset();await db.query("UPDATE cron.job SET jobname='temporarily-removed' WHERE jobname='appointments'");await refresh();assert.equal((await cases())[0].evidence.initial.issue,'job_missing');
await db.query("UPDATE cron.job SET jobname='appointments' WHERE jobname='temporarily-removed'");passed++;
await reset();await db.query("INSERT INTO cron.job(jobid,jobname,active,command) VALUES(11,'appointments',true,'SELECT 1')");await refresh();assert.equal((await cases())[0].evidence.initial.issue,'job_ambiguous');await db.query('DELETE FROM cron.job WHERE jobid=11');passed++;
await reset();await db.exec("SET cron.log_run='off';SELECT private.refresh_routine_monitoring()");assert.equal((await cases())[0].evidence.initial.issue,'history_disabled');passed++;
// P2 and deliberate admin pauses: no new cases and no cron modification.
await reset();await db.exec('UPDATE private.routine_monitor_policies SET monitoring_enabled=false;UPDATE cron.job SET active=false');await refresh();assert.equal((await cases()).length,0);assert.equal((await scalar('SELECT count(*)::int n FROM cron.job WHERE active')).n,0);passed++;
// Re-enabling starts a fresh epoch; historical failures do not immediately alert.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await db.exec("UPDATE private.routine_monitor_policies SET monitoring_enabled=false;UPDATE private.routine_monitor_policies SET monitoring_enabled=true WHERE routine_name='appointments'");await refresh();assert.equal((await cases()).length,0);passed++;
// Preserve delivery claims and immutable provider payload during recovery.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await refresh();await db.exec("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=gen_random_uuid()");let before=(await cases())[0];
await run('succeeded','0 seconds');await refresh();all=await cases();assert.equal(all[0].status,'open');assert.equal(all[0].email_claim_token,before.email_claim_token);assert.equal(all[0].email_idempotency_key,before.email_idempotency_key);assert.deepEqual(all[0].evidence.initial,before.evidence.initial);assert(all[0].evidence.recovery_success_at);passed++;
await db.exec("UPDATE private.monitor_occurrences SET email_status='accepted',email_claim_token=NULL");await refresh();assert.equal((await cases())[0].status,'resolved');passed++;
// Purging source history must not reopen the same episode or lose the first evidence.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await refresh();before=(await cases())[0];await db.exec('DELETE FROM cron.job_run_details');await refresh();all=await cases();assert.equal(all.length,1);assert.equal(all[0].id,before.id);assert.deepEqual(all[0].evidence.initial,before.evidence.initial);assert.equal(all[0].status,'open');passed++;
// Manual acknowledgement suppresses the same episode, not future failures after success.
await db.exec("UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='manual',resolution_outcome='acknowledged',resolution_note='Fixture review'");await refresh();assert.equal((await cases()).length,1);passed++;
// Different job frequencies have independent policy thresholds.
await reset();await db.exec("UPDATE private.routine_monitor_policies SET monitoring_enabled=true WHERE routine_name='delete'");await db.query("INSERT INTO cron.job_run_details(jobid,status,start_time,end_time) VALUES(3,'failed',now(),now())");await refresh();all=await cases();assert.equal(all.length,1);assert.equal(all[0].evidence.routine_name,'delete');passed++;
for(const role of ['anon','authenticated','service_role']){
 assert.equal((await scalar('SELECT has_table_privilege($1,$2,$3) v',[role,'private.routine_monitor_policies','SELECT,INSERT,UPDATE,DELETE'])).v,false);
 assert.equal((await scalar('SELECT has_function_privilege($1,$2,$3) v',[role,'private.refresh_routine_monitoring()','EXECUTE'])).v,false);passed++;
}
// Fiscal integration reuses the existing sender; supervision does not dispatch jobs.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await db.query('SELECT private.scan_monitor_occurrences()');
assert.equal((await scalar('SELECT count(*)::int n FROM net.requests')).n,1);assert.equal((await scalar('SELECT url FROM net.requests')).url,'https://fixture.invalid/functions/v1/monitor-protections');passed++;
// A success between two failure episodes closes the old case even if the next episode
// already has two failures when the fiscal next runs.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await refresh();
await db.exec("UPDATE private.monitor_occurrences SET opened_at=now()-interval '2 minutes'");
await run('succeeded','1 minute');await run('failed','30 seconds');await run('failed','20 seconds');
await refresh();all=await cases();assert.equal(all.length,2);assert.equal(all.filter(x=>x.status==='open').length,1);assert.equal(all.filter(x=>x.status==='resolved').length,1);passed++;
// A manual acknowledgement suppresses only its epoch, not a later failed epoch.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');await refresh();
await db.exec("UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='manual',resolution_outcome='acknowledged',resolution_note='Fixture',opened_at=now()-interval '2 minutes'");
await run('succeeded','1 minute');await run('failed','30 seconds');await run('failed','20 seconds');await refresh();assert.equal((await cases()).length,2);passed++;
// No restart of the episode when even its successful baseline is past retention.
await reset();await db.exec("DELETE FROM cron.job_run_details;UPDATE private.routine_monitor_policies SET monitoring_since=now()-interval '40 days' WHERE routine_name='appointments'");
await run('succeeded','33 days');await run('failed','32 days');await run('failed','31 days');await refresh();before=(await cases())[0];
await db.exec('DELETE FROM cron.job_run_details');await refresh();all=await cases();assert.equal(all.length,1);assert.equal(all[0].id,before.id);assert.deepEqual(all[0].evidence.initial,before.evidence.initial);passed++;
// Calendar timezone changes must not alter elapsed-time policy decisions.
await reset();await db.exec("SET TIME ZONE 'Pacific/Auckland';SELECT private.refresh_routine_monitoring()");assert.equal((await observation()).issue,null);assert.equal((await cases()).length,0);passed++;
// A job restored to active needs a new successful execution to prove recovery.
await reset();await db.exec("UPDATE cron.job SET active=false WHERE jobname='appointments'");await refresh();
await db.exec("UPDATE cron.job SET active=true WHERE jobname='appointments'");await refresh();assert.equal((await cases())[0].status,'open');
await run('succeeded','0 seconds');await refresh();assert.equal((await cases())[0].status,'resolved');passed++;
// Concurrent fiscals cannot create duplicate episodes or interfere with email claims.
await reset();await run('failed','5 minutes');await run('failed','4 minutes');const session=db.session();
await session.run("BEGIN;SELECT pg_advisory_xact_lock(hashtextextended('routine-monitor-refresh',0));");
assert.equal(await refresh(),0);await session.run('COMMIT;');await session.close();await refresh();assert.equal((await cases()).length,1);passed++;
// Activation in a clone with all jobs paused installs disabled policies only.
const activation=await read('../../supabase/migrations/20261228170825_activate_routine_supervision.sql');
await db.exec("BEGIN;DELETE FROM private.routine_monitor_policies;UPDATE cron.job SET active=false;"+activation+"DO $$BEGIN IF EXISTS(SELECT 1 FROM private.routine_monitor_policies WHERE monitoring_enabled) THEN RAISE EXCEPTION 'clone_monitor_enabled';END IF;END$$;ROLLBACK");passed++;
console.log(`PASS: ${passed} routine supervision scenarios using real PostgreSQL migrations.`);
