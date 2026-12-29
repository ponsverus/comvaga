import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_storage_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE; CREATE SCHEMA public');
await db.exec(await read('./fixtures/signup-confirmations.sql'));
await db.exec(await read('./fixtures/auth-rate-baseline.sql'));
const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const oldHelper=await value("SELECT pg_get_functiondef('private.check_rate_limit(text,text,integer,integer,text,text)'::regprocedure)");
await db.exec(await read('../../supabase/migrations/20261229000918_preserve_auth_rate_limit_accounting.sql'));
assert.equal(await value("SELECT pg_get_functiondef('private.check_rate_limit(text,text,integer,integer,text,text)'::regprocedure)"),oldHelper);
await db.exec(`INSERT INTO auth.users(id,email) VALUES
 ('00000000-0000-4000-8000-000000000001','fixture-one@invalid.example'),
 ('00000000-0000-4000-8000-000000000002','fixture-two@invalid.example');
 INSERT INTO public.users(id,name,username) VALUES
 ('00000000-0000-4000-8000-000000000001','Fixture One','fixture_one'),
 ('00000000-0000-4000-8000-000000000002','Fixture Two','fixture_two');`);
// Keep every serial assertion in the same transaction so clock boundaries cannot split its quotas.
const serial=db.session();
const result=await serial.run(`BEGIN;
CREATE TEMP TABLE checks(label text);
CREATE FUNCTION pg_temp.check(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label;END IF;
 INSERT INTO checks VALUES(label);
END $$;
DO $$DECLARE i integer;r jsonb;result text;blocked boolean:=false;BEGIN
 FOR i IN 1..10 LOOP
  r:=public.reserve_identifier_login(CASE i%3 WHEN 0 THEN 'fixture-one@invalid.example' WHEN 1 THEN 'fixture_one' ELSE '@fixture_one' END,'203.0.113.10');
  PERFORM pg_temp.check((r->>'allowed')::boolean,'login admitted '||i);
 END LOOP;
 PERFORM pg_temp.check((SELECT attempts=10 FROM private.rate_limits WHERE action='identifier_login_ip'),'IP counts admitted requests');
 r:=public.reserve_identifier_login('@fixture_one','203.0.113.10');
 PERFORM pg_temp.check(r='{"allowed":false}'::jsonb,'blocked contract exposes no account identity');
 PERFORM pg_temp.check((SELECT attempts=11 FROM private.rate_limits WHERE action='identifier_login_ip'),'account denial keeps IP increment');
 PERFORM pg_temp.check((SELECT attempts=11 FROM private.rate_limits WHERE action='identifier_login_account_ip'),'account denial marker persists');
 r:=public.reserve_identifier_login('fixture-two@invalid.example','203.0.113.10');
 PERFORM pg_temp.check((r->>'allowed')::boolean,'another account retains remaining IP budget');
 PERFORM pg_temp.check((SELECT attempts=12 FROM private.rate_limits WHERE action='identifier_login_ip'),'other account also counts in IP budget');
 UPDATE private.rate_limits SET attempts=29 WHERE action='identifier_login_ip';
 r:=public.reserve_identifier_login('fixture_one','203.0.113.10');
 PERFORM pg_temp.check(NOT (r->>'allowed')::boolean,'exhausted account still denied');
 PERFORM pg_temp.check((SELECT attempts=30 FROM private.rate_limits WHERE action='identifier_login_ip'),'denied account consumes final IP slot');
 r:=public.reserve_identifier_login('fixture_two','203.0.113.10');
 PERFORM pg_temp.check(NOT (r->>'allowed')::boolean,'IP denial applies across accounts');
 FOR i IN 1..20 LOOP PERFORM public.reserve_identifier_login('fixture_two','203.0.113.10');END LOOP;
 PERFORM pg_temp.check((SELECT attempts=31 FROM private.rate_limits WHERE action='identifier_login_ip'),'IP counter stays bounded after denial');
 r:=public.reserve_identifier_login('fixture_one','203.0.113.11');
 PERFORM pg_temp.check((r->>'allowed')::boolean,'another origin is not locked out by the first');
 r:=public.reserve_identifier_login('fixture_one','2001:0db8:0:0:0:0:0:1');
 PERFORM pg_temp.check(r->>'ip'='2001:db8::1','IPv6 normalization preserved');
 r:=public.reserve_identifier_login('fixture_one','invalid-ip');
 PERFORM pg_temp.check(r->>'ip'='unknown','unknown origin fallback preserved');
 TRUNCATE private.rate_limits;
 FOR i IN 1..10 LOOP r:=public.reserve_identifier_login(CASE WHEN i%2=0 THEN '@missing_fixture' ELSE 'missing_fixture' END,'203.0.113.12');END LOOP;
 PERFORM pg_temp.check(r->'email'='null'::jsonb,'unknown identifier remains indistinguishable before authentication');
 r:=public.reserve_identifier_login('missing_fixture','203.0.113.12');
 PERFORM pg_temp.check(NOT (r->>'allowed')::boolean,'unknown identifier quota is also enforced');
 PERFORM pg_temp.check((SELECT attempts=11 FROM private.rate_limits WHERE action='identifier_login_ip'),'unknown account denial also counts');

 TRUNCATE private.rate_limits;
 FOR i IN 1..5 LOOP
  result:=public.reserve_signup_request('signup@invalid.example','203.0.113.20');
  PERFORM pg_temp.check(result=CASE WHEN i=1 THEN 'reserved' ELSE 'cooldown' END,'signup cooldown '||i);
 END LOOP;
 PERFORM pg_temp.check((SELECT attempts=5 FROM private.rate_limits WHERE action='signup_request_ip'),'signup cooldown preserves IP consumption');
 result:=public.reserve_signup_request('signup@invalid.example','203.0.113.20');
 PERFORM pg_temp.check(result='rate_limit_exceeded','signup sixth email request denied');
 PERFORM pg_temp.check((SELECT attempts=6 FROM private.rate_limits WHERE action='signup_request_ip'),'signup email denial keeps IP increment');
 PERFORM pg_temp.check((SELECT attempts=6 FROM private.rate_limits WHERE action='signup_request_email'),'signup email denial marker persists');
 PERFORM pg_temp.check((SELECT attempts=2 FROM private.rate_limits WHERE action='signup_confirmation_email'),'confirmation cooldown stays bounded');
 PERFORM pg_temp.check(public.reserve_signup_request('another@invalid.example','203.0.113.20')='reserved','another email retains remaining IP capacity');
 UPDATE private.rate_limits SET attempts=20 WHERE action='signup_request_ip';
 PERFORM pg_temp.check(public.reserve_username_signup('fresh_fixture','another-two@invalid.example','203.0.113.20')='rate_limit_exceeded','username wrapper preserves IP denial');
 PERFORM pg_temp.check(NOT EXISTS(SELECT 1 FROM private.username_holds WHERE username='fresh_fixture'),'blocked signup cannot hold a username');
 PERFORM pg_temp.check((SELECT attempts=21 FROM private.rate_limits WHERE action='signup_request_ip'),'signup IP denial marker persists');

 TRUNCATE private.rate_limits,private.username_holds;
 PERFORM pg_temp.check(public.reserve_username_signup('fresh_fixture','new@invalid.example','203.0.113.30')='reserved','username admitted');
 PERFORM pg_temp.check(EXISTS(SELECT 1 FROM private.username_holds WHERE username='fresh_fixture' AND email_key=md5('new@invalid.example')),'username hold created for admitted email');
 PERFORM pg_temp.check(public.reserve_username_signup('other_fixture','new@invalid.example','203.0.113.30')='cooldown','cooldown cannot reserve another username');
 PERFORM pg_temp.check(NOT EXISTS(SELECT 1 FROM private.username_holds WHERE username='other_fixture'),'cooldown leaves no extra hold');
 PERFORM pg_temp.check(public.reserve_username_signup('fresh_fixture','foreign@invalid.example','203.0.113.31')='username_taken','hold ownership remains protected');
 PERFORM pg_temp.check(public.reserve_username_signup('bad..fixture','invalid-name@invalid.example','203.0.113.32')='username_invalid','invalid username handling preserved');
 PERFORM pg_temp.check(public.reserve_username_signup(NULL,'optional@invalid.example','203.0.113.33')='reserved','optional username remains supported');
 FOR i IN 1..4 LOOP PERFORM public.reserve_username_signup(NULL,'optional@invalid.example','203.0.113.33');END LOOP;
 PERFORM pg_temp.check(public.reserve_username_signup(NULL,'optional@invalid.example','203.0.113.33')='rate_limit_exceeded','email denial propagates through the real signup wrapper');
 PERFORM pg_temp.check((SELECT attempts=6 FROM private.rate_limits WHERE action='signup_request_ip' AND actor_key=md5('203.0.113.33')),'signup wrapper commits denial counts');
END $$;
SELECT jsonb_build_object('checks',count(*)) FROM checks;
ROLLBACK;`);
await serial.close();
let cases=JSON.parse(result).checks+1;
// Two real sessions start in the same account window; the second must observe the first's consumption.
let a,b,windowA,windowB;
for(let attempt=0;attempt<2;attempt++){
 a=db.session();b=db.session();
 windowA=Number(await a.run("BEGIN; SET request.jwt.claim.role='service_role'; SELECT floor(extract(epoch FROM now())/600);"));
 windowB=Number(await b.run("BEGIN; SET request.jwt.claim.role='service_role'; SELECT floor(extract(epoch FROM now())/600);"));
 if(windowA===windowB)break;
 await a.run('ROLLBACK;');await b.run('ROLLBACK;');await a.close();await b.close();
}
assert.equal(windowA,windowB);
await db.query(`INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
 VALUES('identifier_login_account_ip',md5(jsonb_build_array('00000000-0000-4000-8000-000000000001','203.0.113.99')::text),to_timestamp($1*600),9)`,[windowA]);
const admitted=JSON.parse(await a.run("SELECT public.reserve_identifier_login('fixture_one','203.0.113.99');"));
const competing=b.run("SELECT public.reserve_identifier_login('fixture-one@invalid.example','203.0.113.99');");
await a.run('COMMIT;');const denied=JSON.parse(await competing);await b.run('COMMIT;');await a.close();await b.close();
assert.equal(admitted.allowed,true);assert.equal(denied.allowed,false);cases+=2;
assert.equal(await value("SELECT sum(attempts)::int FROM private.rate_limits WHERE action='identifier_login_ip'"),2);cases++;
assert.equal(await value("SELECT attempts FROM private.rate_limits WHERE action='identifier_login_account_ip'"),11);cases++;
for(const signature of ['public.reserve_identifier_login(text,text)','public.reserve_signup_request(text,text)','public.reserve_username_signup(text,text,text)']){
 for(const role of ['anon','authenticated']){assert.equal(await value('SELECT has_function_privilege($1,$2,$3)',[role,signature,'EXECUTE']),false);cases++;}
 assert.equal(await value('SELECT has_function_privilege($1,$2,$3)',['service_role',signature,'EXECUTE']),true);cases++;
}
for(const role of ['anon','authenticated','service_role']){
 assert.equal(await value("SELECT has_function_privilege($1,'private.consume_auth_rate_limit(text,text,integer,integer)','EXECUTE')",[role]),false);cases++;
}
assert.equal(await value("SELECT pg_get_function_result('public.reserve_signup_request(text,text)'::regprocedure)"),'text');cases++;
console.log(`PASS: ${cases} Auth accounting, cooldown, alias, origin, concurrent admission and privilege checks; no native Auth or email calls.`);
await db.close();
