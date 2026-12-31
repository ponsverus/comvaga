import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_routines_test');
const migration=await readFile(new URL('../../supabase/migrations/20261231121457_stagger_periodic_cron_jobs.sql',import.meta.url),'utf8');
const initial=[
 ['appointments','*/15 * * * *'],['cleanup-cron-run-history','20 6 * * *'],
 ['continue-appointment-completion','* * * * *'],['continue-billing-reconciliation','* * * * *'],
 ['continue-database-tasks','* * * * *'],['continue-monitor-delivery','* * * * *'],
 ['continue-overdue-subscription-scan','* * * * *'],['delete','10 6 * * *'],
 ['expire-stale-billing-checkout-sessions','*/15 * * * *'],['monitor-protections','*/30 * * * *'],
 ['notification-deliveries','* * * * *'],['process-billing-events','0 * * * *'],
 ['process-storage-delete-queue','*/15 * * * *'],['reconcile-notification-logs','*/15 * * * *'],
 ['signup-confirmations','* * * * *'],['suspend-subscriptions-after-two-overdue-charges','5 7 * * *'],
];
const expected={
 'reconcile-notification-logs':'1,16,31,46 * * * *',
 'expire-stale-billing-checkout-sessions':'2,17,32,47 * * * *',
 'process-storage-delete-queue':'3,18,33,48 * * * *',
 'monitor-protections':'4,34 * * * *','process-billing-events':'6 * * * *',
};
// Supported cron API is a privileged boundary; the migrator cannot update its catalog.
await db.exec(`DROP SCHEMA IF EXISTS cron CASCADE;CREATE SCHEMA cron;
 CREATE TABLE cron.job(jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,jobname text NOT NULL,schedule text NOT NULL,command text NOT NULL,active boolean NOT NULL);
 CREATE FUNCTION cron.alter_job(job_id bigint,schedule text DEFAULT NULL,command text DEFAULT NULL,database text DEFAULT NULL,username text DEFAULT NULL,active boolean DEFAULT NULL) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$UPDATE cron.job SET schedule=coalesce($2,schedule),command=coalesce($3,command),active=coalesce($6,active) WHERE jobid=$1$$;
 DO $$BEGIN CREATE ROLE cron_stagger_test_migrator NOSUPERUSER;EXCEPTION WHEN duplicate_object THEN NULL;END$$;
 GRANT USAGE ON SCHEMA cron TO cron_stagger_test_migrator;
 GRANT SELECT ON cron.job TO cron_stagger_test_migrator;
 GRANT EXECUTE ON FUNCTION cron.alter_job(bigint,text,text,text,text,boolean) TO cron_stagger_test_migrator;`);
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
const snapshot=()=>value('SELECT jsonb_agg(to_jsonb(j) ORDER BY jobname,jobid) FROM cron.job j');
let cases=0;const check=(a,b=true)=>{assert.deepEqual(a,b);cases++;};
const reset=async mode=>{
 await db.exec('TRUNCATE cron.job RESTART IDENTITY');
 for(let i=0;i<initial.length;i++){
  const [name,schedule]=initial[i];
  await db.query('INSERT INTO cron.job(jobname,schedule,command,active) VALUES($1,$2,$3,$4::boolean)',
   [name,schedule,'SELECT fixture_'+i,mode==='off'?'false':mode==='mixed'?String(i%2===0):'true']);
 }
};
// This matcher intentionally supports only the inspected numeric/star schedules.
// It is a test model, not a replacement for pg_cron's production parser.
const matches=(field,n)=>field==='*'||field.startsWith('*/')&&n%Number(field.slice(2))===0||field.split(',').includes(String(n));
const due=(schedule,t)=>{const [minute,hour,day,month,weekday]=schedule.split(' ');assert.equal(day+month+weekday,'***');return matches(minute,t%60)&&matches(hour,Math.floor(t/60)%24);};
const instants=s=>Array.from({length:1440},(_,i)=>i).filter(t=>due(s,t));
const peak=jobs=>Math.max(...Array.from({length:1440},(_,t)=>jobs.filter(j=>due(j.schedule,t)).length));
check(await value("SELECT has_table_privilege('cron_stagger_test_migrator','cron.job','UPDATE')"),false);
for(const mode of ['on','off','mixed']){
 await reset(mode);const before=await snapshot();
 await db.exec('SET ROLE cron_stagger_test_migrator;'+migration);const after=await snapshot();
 check(after.length,before.length);
 for(const job of after){
  const old=before.find(x=>x.jobname===job.jobname);
  check({...job,schedule:old.schedule},old);
  check(job.schedule,expected[job.jobname]||old.schedule);
  check(instants(job.schedule).length,instants(old.schedule).length);
  const times=instants(job.schedule);const oldTimes=instants(old.schedule);
  const gaps=times.map((t,i)=>((times[(i+1)%times.length]+(i===times.length-1?1440:0))-t));
  const oldGaps=oldTimes.map((t,i)=>((oldTimes[(i+1)%oldTimes.length]+(i===oldTimes.length-1?1440:0))-t));
  check(gaps,oldGaps);
 }
 check(peak(before),13);check(peak(after),8);
 await db.exec('SET ROLE cron_stagger_test_migrator;'+migration);check(await snapshot(),after);
}
// Any cutover minute keeps the next SQL success within current monitoring tolerances.
await reset('on');const before=await snapshot();await db.exec(migration);const after=await snapshot();
const maximum={
 'reconcile-notification-logs':[16,45],'expire-stale-billing-checkout-sessions':[17,45],
 'process-storage-delete-queue':[18,45],'monitor-protections':[34,90],'process-billing-events':[66,150],
};
for(const [name,[expectedGap,tolerance]] of Object.entries(maximum)){
 const old=instants(before.find(j=>j.jobname===name).schedule),fresh=instants(after.find(j=>j.jobname===name).schedule);
 let maxGap=0;
 for(let t=0;t<1440;t++){
  const last=[...old.map(x=>x-1440),...old].filter(x=>x<t).at(-1);
  const next=[...fresh,...fresh.map(x=>x+1440)].find(x=>x>=t);
  maxGap=Math.max(maxGap,next-last);
 }
 check(maxGap,expectedGap);check(maxGap<tolerance);
}
// Missing or ambiguous names fail atomically rather than partially editing schedules.
await reset('on');await db.exec("DELETE FROM cron.job WHERE jobname='monitor-protections'");let saved=await snapshot();
await assert.rejects(()=>db.exec(migration),/no rows/);cases++;check(await snapshot(),saved);
await reset('on');await db.exec("INSERT INTO cron.job(jobname,schedule,command,active) VALUES('monitor-protections','*/30 * * * *','SELECT fixture',false)");saved=await snapshot();
await assert.rejects(()=>db.exec(migration),/more than one row/);cases++;check(await snapshot(),saved);
console.log('Cron staggering SQL checks:',cases,'; maximum scheduled starts per minute: 13 -> 8; daily count and frequencies preserved.');
