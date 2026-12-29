import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPostgresClient } from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_signup_test');
await db.exec(await readFile(new URL('./fixtures/signup-confirmations.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('./fixtures/signup-monitor-baseline.sql',import.meta.url),'utf8'));
await db.exec("CREATE TRIGGER capture_monitor_auth_email_error AFTER INSERT ON public.auth_email_logs FOR EACH ROW EXECUTE FUNCTION private.capture_monitor_source_error()");
await db.exec("INSERT INTO public.auth_email_logs(request_id,action_type,status) VALUES(gen_random_uuid(),'recovery','provider_error'),(gen_random_uuid(),'recovery','internal_error')");
const beforeMonitor=(await db.query("SELECT rule_code FROM private.monitor_occurrences ORDER BY rule_code")).rows;
await db.exec('TRUNCATE public.auth_email_logs,private.monitor_occurrences');
// Managed Auth grants TRIGGER/REFERENCES without transferring table ownership.
await db.exec(`CREATE ROLE signup_test_auth_owner NOLOGIN; CREATE ROLE signup_test_migrator NOLOGIN;
 ALTER SCHEMA auth OWNER TO signup_test_auth_owner;
 ALTER TABLE auth.users OWNER TO signup_test_auth_owner;
 GRANT USAGE ON SCHEMA auth,vault,net TO signup_test_migrator;
 GRANT SELECT ON vault.decrypted_secrets TO signup_test_migrator;
 GRANT ALL ON net.requests TO signup_test_migrator;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA net TO signup_test_migrator;
 GRANT SELECT,REFERENCES,TRIGGER ON auth.users TO signup_test_migrator;
 ALTER SCHEMA public OWNER TO signup_test_migrator; ALTER SCHEMA private OWNER TO signup_test_migrator;
 DO $ownership$
 DECLARE obj record;
 BEGIN
  FOR obj IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','p') LOOP
   EXECUTE format('ALTER TABLE %I.%I OWNER TO signup_test_migrator',obj.nspname,obj.relname);
  END LOOP;
  FOR obj IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','private') AND p.prokind='f' LOOP
   EXECUTE format('ALTER FUNCTION %s OWNER TO signup_test_migrator',obj.signature);
  END LOOP;
 END;
 $ownership$;`);
const migration=await readFile(new URL('../../supabase/migrations/20261227185454_signup_confirmation_outbox.sql',import.meta.url),'utf8');
await db.exec('SET ROLE signup_test_migrator; '+migration);
await db.exec('SET ROLE signup_test_migrator; '+await readFile(new URL('../../supabase/migrations/20261229171858_preserve_signup_auth_origin.sql',import.meta.url),'utf8'));

await db.exec("INSERT INTO public.auth_email_logs(request_id,action_type,status) VALUES(gen_random_uuid(),'recovery','provider_error'),(gen_random_uuid(),'recovery','internal_error')");
assert.deepEqual((await db.query("SELECT rule_code FROM private.monitor_occurrences ORDER BY rule_code")).rows,beforeMonitor);

await db.exec(`CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();`);
let cases=0;
const scalar=async(sql,args=[])=>((await db.query(sql,args)).rows)[0];
const value=async(sql,args=[])=>Object.values(await scalar(sql,args))[0];
const reset=()=>db.exec('TRUNCATE auth.users,public.users,private.signup_confirmation_jobs,private.monitor_occurrences,public.auth_email_logs,net.requests CASCADE');
const account=async({marker=true,confirmed=false,type='client',partner=false,recordOrigin=true,ip='192.0.2.3'}={})=>{
 const id=crypto.randomUUID();
 await db.query(`INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data,email_confirmed_at)
 VALUES($1,$2,$3::jsonb,$4::jsonb,CASE WHEN $5::boolean THEN now() ELSE NULL END)`,
 [id,'fixture-'+id+'@invalid.example',JSON.stringify({type,name:'Fixture',partner_signup:partner}),JSON.stringify(marker?{comvaga_signup_confirmation:true}:{}),confirmed]);
 if(marker&&!confirmed&&recordOrigin)await db.query('SELECT public.record_signup_confirmation_origin($1,$2)',[id,ip]);
 return id;
};
const claim=(secret='fixture-worker')=>value('SELECT public.claim_signup_confirmation_job($1)',[secret]);
const capture=(id,message,token='native-fixture',key='00000000-0000-4000-8000-000000000001')=>value(
 'SELECT public.capture_signup_confirmation_message($1,$2::jsonb,$3,$4::uuid,clock_timestamp())',[id,JSON.stringify(message),token,key]);
const message=async id=>({to:await value('SELECT email FROM auth.users WHERE id=$1',[id]),subject:'Fixture',
 html:'<p>Fixture native link</p>',preheader:'Fixture',includeUnsubscribed:true,disableClickTracking:true});
const native=(id,token='native-fixture')=>db.query('UPDATE auth.users SET confirmation_token=$2,confirmation_sent_at=now() WHERE id=$1',[id,token]);
const begin=j=>value('SELECT public.begin_signup_confirmation_send($1,$2,$3)',['fixture-worker',j.id,j.claim_token]);
const finish=(j,provider=null,error=null,retry=null)=>value('SELECT public.finish_signup_confirmation_job($1,$2,$3,$4,$5,$6)',['fixture-worker',j.id,j.claim_token,provider,error,retry]);
const due=id=>db.query("UPDATE private.signup_confirmation_jobs SET next_attempt_at=now()-interval '1 second' WHERE auth_user_id=$1",[id]);

await reset();
for(const [type,partner,status,role] of [['client',false,'completed',null],['professional',false,'pending','owner'],['professional',true,'completed','partner']]){
 const id=await account({type,partner});assert.deepEqual(await scalar('SELECT type,onboarding_status,professional_role FROM public.users WHERE id=$1',[id]),
 {type,onboarding_status:status,professional_role:role});
 assert.equal(await value('SELECT count(*)::int FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[id]),1);cases++;
}
await reset();await account({marker:false});await account({confirmed:true});
assert.equal(await value('SELECT count(*)::int FROM private.signup_confirmation_jobs'),0);cases++;

await reset();await db.exec("ALTER TABLE private.signup_confirmation_jobs ADD CONSTRAINT fixture_failure CHECK(false)");
await assert.rejects(account());assert.equal(await value('SELECT count(*)::int FROM auth.users'),0);
assert.equal(await value('SELECT count(*)::int FROM public.users'),0);
await db.exec('ALTER TABLE private.signup_confirmation_jobs DROP CONSTRAINT fixture_failure');cases++;

await reset();let id=await account();await db.query('SELECT public.dispatch_signup_confirmations($1)',[id]);
const request=await scalar('SELECT url,timeout FROM net.requests');
assert.equal(request.url,'https://fixture.invalid/functions/v1/process-signup-confirmations');assert.equal(request.timeout,120000);cases++;
await assert.rejects(claim('bad-secret'),/invalid_signup_worker_secret/);cases++;

let j=await claim();assert.equal(j.attempt,1);assert.equal(await claim(),null);cases++;
const msg=await message(id);assert.equal((await capture(id,msg)).handled,true);
assert.equal((await capture(id,{...msg,subject:'Changed'})).handled,true);
assert.equal(await value("SELECT message->>'subject' FROM private.signup_confirmation_jobs WHERE id=$1",[j.id]),'Fixture');cases++;
assert(await value("SELECT link_expires_at BETWEEN now()+interval '550 seconds' AND now()+interval '580 seconds' FROM private.signup_confirmation_jobs"));cases++;
await native(id);const ready=await begin(j);assert.equal(ready.state,'ready');assert.deepEqual(ready.message,msg);
assert.equal((await capture(id,msg,'new-native')).handled,false);cases++;
assert.equal(await finish(j,null,'onesignal_timeout',120),true);
assert.equal(await claim(),null);
assert(await value("SELECT next_attempt_at>now()+interval '110 seconds' FROM private.signup_confirmation_jobs WHERE id=$1",[j.id]));
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),0);cases++;
await due(id);const second=await claim();assert.notEqual(second.claim_token,j.claim_token);
assert.equal(await finish(j,'obsolete-provider'),false);assert.equal(await begin(j),null);cases++;
assert.deepEqual(await begin(second),ready);assert.equal(await finish(second,'accepted-provider'),true);
assert.deepEqual(await scalar('SELECT status,message,native_token_hash,provider_message_id FROM private.signup_confirmation_jobs WHERE id=$1',[j.id]),
 {status:'accepted',message:null,native_token_hash:null,provider_message_id:'accepted-provider'});
assert.equal(await value('SELECT email_confirmed_at FROM auth.users WHERE id=$1',[id]),null);
assert.equal(await claim(),null);cases++;

await reset();id=await account();const untouched=await account();
await db.query("UPDATE private.signup_confirmation_jobs SET next_attempt_at=now()+interval '1 day' WHERE auth_user_id=$1",[untouched]);
for(let n=1;n<=5;n++){
 await due(id);j=await claim();assert.equal(j.attempt,n);
 await db.query("UPDATE private.signup_confirmation_jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[j.id]);
 await db.query('SELECT private.refresh_signup_confirmation_jobs()');
}
assert.equal(await value('SELECT status FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[id]),'dead_letter');
assert.equal(await value('SELECT attempts FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[untouched]),0);
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);assert.equal(await claim(),null);cases++;
assert.equal(await value("SELECT count(*)::int FROM private.monitor_active_signals() WHERE rule_code='signup_confirmation_pending'"),1);cases++;

await reset();id=await account();j=await claim();await capture(id,await message(id));await native(id);
await db.query('UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1',[id]);assert.equal((await begin(j)).state,'stopped');
assert.equal(await value('SELECT status FROM private.signup_confirmation_jobs'),'canceled');
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),0);cases++;
await reset();id=await account();j=await claim();await db.query('DELETE FROM auth.users WHERE id=$1',[id]);
assert.equal(await begin(j),null);assert.equal(await value('SELECT count(*)::int FROM private.signup_confirmation_jobs'),0);cases++;
for(const [change,reason] of [["link_expires_at=now()-interval '1 second'",'confirmation_link_expired'],[null,'confirmation_link_replaced']]){
 await reset();id=await account();j=await claim();await capture(id,await message(id));await native(id);await begin(j);
 if(change)await db.exec('UPDATE private.signup_confirmation_jobs SET '+change);else await native(id,'replaced-native');
 assert.equal((await begin(j)).state,'stopped');
 assert.deepEqual(await scalar('SELECT status,last_error,message FROM private.signup_confirmation_jobs'),
  {status:'dead_letter',last_error:reason,message:null});
 assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);cases++;
}
await reset();id=await account();await capture(id,await message(id));await native(id);
await db.exec("UPDATE private.signup_confirmation_jobs SET link_expires_at=now()-interval '1 second',next_attempt_at=now()+interval '1 day'");
j=await claim();assert(j);assert.equal(j.has_message,false);
assert.equal(await value('SELECT message FROM private.signup_confirmation_jobs'),null);cases++;

// Native Auth may roll back after its signed hook persisted unused content.
await reset();id=await account();j=await claim();await capture(id,await message(id));
assert.equal((await begin(j)).state,'reprepare');
await due(id);j=await claim();assert.equal(j.has_message,false);
await capture(id,await message(id),'fresh-native','00000000-0000-4000-8000-000000000002');
await native(id,'fresh-native');assert.equal((await begin(j)).state,'ready');
assert.equal(await finish(j,'fresh-provider'),true);cases++;

await reset();id=await account();j=await claim();await finish(j,null,'private address token secret');
assert.equal(await value('SELECT last_error FROM private.signup_confirmation_jobs'),'signup_confirmation_failed');cases++;
await db.query("INSERT INTO public.auth_email_logs(request_id,auth_user_id,action_type,status,metadata) VALUES(gen_random_uuid(),$1,'signup','provider_error',jsonb_build_object('signup_job_id',$2::text))",[id,j.id]);
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),0);
assert.equal(await value("SELECT count(*)::int FROM private.monitor_active_signals() WHERE rule_code='auth_email_error'"),0);cases++;
await db.query("INSERT INTO public.auth_email_logs(request_id,auth_user_id,action_type,status) VALUES(gen_random_uuid(),$1,'recovery','provider_error')",[id]);
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);cases++;

await reset();id=await account();await db.exec("UPDATE private.signup_confirmation_jobs SET next_attempt_at=now()-interval '16 minutes'");
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);
assert.equal(await value("SELECT evidence->>'reason' FROM private.monitor_occurrences"),'worker_delayed');
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
assert.equal(await value('SELECT count(*)::int FROM private.monitor_occurrences'),1);cases++;

// Recovering a delayed job cancels an alert that was never attempted.
j=await claim();await capture(id,await message(id));await native(id);await begin(j);await finish(j,'accepted-after-delay');
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
assert.equal(await value('SELECT status FROM private.monitor_occurrences'),'resolved');cases++;

// An in-flight central message keeps its ownership, key and frozen evidence.
await reset();id=await account();await db.exec("UPDATE private.signup_confirmation_jobs SET next_attempt_at=now()-interval '16 minutes'");
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
await db.exec("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=gen_random_uuid()");
const centralBefore=await scalar('SELECT email_idempotency_key,email_claim_token,evidence FROM private.monitor_occurrences');
await db.query("SELECT private.report_signup_confirmation_job((SELECT id FROM private.signup_confirmation_jobs),5,'worker_interrupted',now())");
assert.deepEqual(await scalar('SELECT email_idempotency_key,email_claim_token,evidence FROM private.monitor_occurrences'),centralBefore);cases++;
await db.query('UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1',[id]);
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
assert.equal(await value('SELECT status FROM private.monitor_occurrences'),'open');
await db.exec("UPDATE private.monitor_occurrences SET email_status='accepted',email_provider_id='fixture-central-provider',email_accepted_at=now()");
await db.query('SELECT private.refresh_signup_confirmation_jobs()');
assert.equal(await value('SELECT status FROM private.monitor_occurrences'),'resolved');cases++;

// Retention removes terminal private work, never the owning account.
await db.exec("UPDATE private.signup_confirmation_jobs SET finished_at=now()-interval '31 days'");
await db.query('SELECT private.cleanup_logs_and_rate_limits()');
assert.equal(await value('SELECT count(*)::int FROM private.signup_confirmation_jobs'),0);
assert.equal(await value('SELECT count(*)::int FROM auth.users'),1);cases++;

for(const role of ['anon','authenticated','service_role']){
 assert.equal(await value("SELECT has_table_privilege($1,'private.signup_confirmation_jobs','SELECT')",[role]),false);cases++;
}
for(const role of ['anon','authenticated']){
 assert.equal(await value("SELECT has_function_privilege($1,'public.claim_signup_confirmation_job(text)','EXECUTE')",[role]),false);
 assert.equal(await value("SELECT has_function_privilege($1,'public.capture_signup_confirmation_message(uuid,jsonb,text,uuid,timestamptz)','EXECUTE')",[role]),false);cases++;
}
assert.equal(await value("SELECT count(*)::int FROM pg_attribute WHERE attrelid='private.signup_confirmation_jobs'::regclass AND attnum>0 AND NOT attisdropped AND col_description(attrelid,attnum) IS NULL"),0);cases++;

// Real separate sessions: one owns the row; another must skip it.
await reset();await account();const hold=db.session();
await hold.run("BEGIN; SET request.jwt.claim.role='service_role'; SELECT public.claim_signup_confirmation_job('fixture-worker');");
assert.equal(await claim(),null);await hold.run('COMMIT;');await hold.close();cases++;
await reset();await account();
const claims=await Promise.all([db.queryAsync("SELECT public.claim_signup_confirmation_job('fixture-worker') AS job"),
 db.queryAsync("SELECT public.claim_signup_confirmation_job('fixture-worker') AS job")]);
assert.equal(claims.filter(r=>r.rows[0].job!==null).length,1);cases++;
// Trusted origin handoff: claims wait without spending an attempt.
await reset();id=await account({recordOrigin:false});
assert.equal(await claim(),null);assert.equal(await value('SELECT attempts FROM private.signup_confirmation_jobs'),0);cases++;
assert.equal(await value('SELECT public.record_signup_confirmation_origin($1,$2)',[id,'2001:db8::12']),true);
j=await claim();assert.equal(j.request_ip,'2001:db8::12');cases++;
assert.equal(await value('SELECT public.record_signup_confirmation_origin($1,$2)',[id,'198.51.100.99']),false);
assert.equal(await value('SELECT host(request_ip) FROM private.signup_confirmation_jobs'),'2001:db8::12');cases++;
await capture(id,await message(id));await native(id);await begin(j);await finish(j,'origin-provider');
assert.deepEqual(await scalar('SELECT request_ip,request_ip_expires_at,origin_pending FROM private.signup_confirmation_jobs'),
 {request_ip:null,request_ip_expires_at:null,origin_pending:false});cases++;

// An interrupted signup resumes without inventing an origin or losing the account.
await reset();id=await account({recordOrigin:false});
await db.exec("UPDATE private.signup_confirmation_jobs SET created_at=now()-interval '3 minutes'");
j=await claim();assert(j);assert.equal(j.request_ip,null);assert.equal(j.attempt,1);
assert.equal(await value('SELECT public.record_signup_confirmation_origin($1,$2)',[id,'192.0.2.77']),false);cases++;
await reset();id=await account({ip:null});j=await claim();assert(j);assert.equal(j.request_ip,null);cases++;
await reset();id=await account();
await db.exec("UPDATE private.signup_confirmation_jobs SET request_ip_expires_at=now()-interval '1 second'");
j=await claim();assert.equal(j.request_ip,null);
assert.equal(await value('SELECT request_ip FROM private.signup_confirmation_jobs'),null);cases++;
for(const invalid of ['unknown','192.0.2.1/24','192.0.2.1, 192.0.2.2','a'.repeat(46)]) {
 await assert.rejects(value('SELECT public.record_signup_confirmation_origin($1,$2)',[id,invalid]),/invalid_signup_origin/);cases++;
}
for(const outcome of ['canceled','dead_letter']) {
 await reset();id=await account();await db.query('UPDATE private.signup_confirmation_jobs SET status=$1',[outcome]);
 assert.equal(await value('SELECT request_ip FROM private.signup_confirmation_jobs'),null);cases++;
}
for(const role of ['anon','authenticated']){
 assert.equal(await value("SELECT has_function_privilege($1,'public.record_signup_confirmation_origin(uuid,text)','EXECUTE')",[role]),false);cases++;
}
// A competing claim cannot race ahead of an origin transaction.
await reset();id=await account({recordOrigin:false});const originSession=db.session();
await originSession.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.record_signup_confirmation_origin('${id}','192.0.2.88');`);
assert.equal(await claim(),null);await originSession.run('COMMIT;');await originSession.close();
j=await claim();assert.equal(j.request_ip,'192.0.2.88');cases++;
console.log(`PASS: ${cases} isolated signup SQL and concurrent ownership scenarios; no external requests.`);
await db.close();
