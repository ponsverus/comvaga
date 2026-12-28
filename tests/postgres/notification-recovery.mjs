import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { createPostgresClient } from './notification-test-client.mjs';
import { sendOneSignalEmail, OneSignalEmailError } from '../../supabase/functions/_shared/onesignal-email.ts';
import { escapeHtml } from '../../supabase/functions/_shared/html.ts';

const db=createPostgresClient();
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron CASCADE;CREATE SCHEMA public');
await db.exec((await read('./fixtures/notification-deliveries.sql')).replace(/CREATE ROLE (\w+);/g,(_,name)=>`DO $$BEGIN CREATE ROLE ${name};EXCEPTION WHEN duplicate_object THEN NULL;END$$;`));
for(const name of ['20261227152347_idempotent_appointment_email_deliveries.sql','20261227152820_activate_idempotent_notification_dispatch.sql'])await db.exec(await read('../../supabase/migrations/'+name));
// Reuse the established monitoring fixture schemas rather than a parallel model.
const schemas=await read('./fixtures/signup-confirmations.sql');
for(const table of ['auth.users','public.auth_email_logs','public.billing_events','public.business_subscriptions']){
 const statement=schemas.match(new RegExp('CREATE TABLE '+table.replace('.','\\.')+'\\s*\\([\\s\\S]*?\\);'))?.[0];
 assert(statement,table);await db.exec(statement);
}
const signup=await read('../../supabase/migrations/20261227185454_signup_confirmation_outbox.sql');
await db.exec(signup.slice(signup.indexOf('CREATE TABLE private.signup_confirmation_jobs'),signup.indexOf('ALTER TABLE private.signup_confirmation_jobs')));
await db.exec(`CREATE SCHEMA cron;CREATE TABLE cron.jobs(name text,schedule text,command text);CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$INSERT INTO cron.jobs VALUES($1,$2,$3) RETURNING 1::bigint$$`);
const expansion='20261227225316_recover_appointment_notification_dispatch.sql';
const activation='20261227225318_activate_appointment_notification_recovery.sql';
await db.exec(await read('../../supabase/migrations/'+expansion));
await db.exec(await read('../../supabase/migrations/'+activation));
const booking='00000000-0000-4000-8000-000000000001';
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const reset=async()=>{
 await db.exec('TRUNCATE public.appointments,public.notifications_logs,private.notification_deliveries,net.requests,net._http_response,private.monitor_occurrences CASCADE');
 await db.query(`INSERT INTO public.appointments(id,date,start_time) SELECT $1,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '2 hours')::date,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '2 hours')::time`,[booking]);
};
const enqueue=async(event='new_booking')=>(await scalar('SELECT private.enqueue_notification($1,$2,NULL) id',[booking,event])).id;
const context=async id=>(await scalar('SELECT * FROM public.notifications_logs WHERE id=$1',[id]));
const start=async n=>(await scalar('SELECT public.begin_notification_dispatch($1,$2,$3,$4) ok',[n.id,booking,n.event==='new_booking'?'scheduled':n.event,n.dispatch_claim_token])).ok;
const prepare=async(n,messages)=>(await scalar('SELECT public.prepare_notification_deliveries($1,$2,$3,$4::jsonb,$5) data',[n.id,booking,n.event==='new_booking'?'scheduled':n.event,JSON.stringify(messages),n.dispatch_claim_token])).data;
const claim=async(n,id)=>(await scalar('SELECT public.claim_notification_delivery($1,$2) data',[id,n.dispatch_claim_token])).data;
const finish=async(n,c,id=null,error=null,retry=null)=>(await scalar('SELECT public.finish_notification_delivery($1,$2,$3,$4,$5,$6) ok',[c.id,c.claim_token,id,error,retry,n.dispatch_claim_token])).ok;
const complete=async(n,error=null)=>(await scalar('SELECT public.complete_notification_dispatch($1,$2,$3) data',[n.id,n.dispatch_claim_token,error])).data;
const message=i=>({recipient_key:'recipient:'+i,message:{to:`fixture${i}@invalid.example`,subject:'Frozen '+i,html:'<p>Frozen '+i+'</p>',includeUnsubscribed:false,disableClickTracking:false}});
const due=async id=>{await db.query(`UPDATE public.notifications_logs SET dispatch_next_attempt_at=now()-interval '1 second' WHERE id=$1`,[id]);await db.query(`UPDATE private.notification_deliveries SET next_attempt_at=now()-interval '1 second' WHERE notification_log_id=$1 AND status='error'`,[id]);};
const dispatch=async(limit=10,id=null)=>(await scalar('SELECT private.dispatch_notification_recovery($1,$2) count',[limit,id])).count;
let cases=0;
for(const event of ['new_booking','canceled_by_client','canceled_by_professional','reminder_30min']){
 await reset();const id=await enqueue(event);let n=await context(id);
 assert.equal(n.dispatch_attempts,1);assert.equal((await scalar('SELECT count(*)::int n FROM net.requests')).n,1);assert.equal(await start(n),true);assert.equal(await start(n),false);cases++;
 const p=await prepare(n,[message(1)]),c=await claim(n,p.deliveries[0].id);
 await finish(n,c,null,'onesignal_timeout');await complete(n);
 assert.equal((await context(id)).status,'pending');assert.equal((await scalar('SELECT count(*)::int n FROM private.monitor_occurrences')).n,0);assert.equal(await dispatch(),0);cases++;
 await due(id);assert.equal(await dispatch(),1);n=await context(id);assert.equal(await start(n),true);
 const again=await prepare(n,[message(9)]),retried=await claim(n,again.deliveries[0].id);
 assert.deepEqual(retried.message,c.message);assert.equal(retried.idempotency_key,c.idempotency_key);
 await finish(n,retried,'provider-first');assert.equal((await complete(n)).provider_accepted,true);
 assert.equal((await context(id)).status,'sent');assert.equal(await dispatch(),0);cases++;
}

await reset();let id=await enqueue();let n=await context(id);await start(n);let p=await prepare(n,[message(1),message(2)]);
const first=await claim(n,p.deliveries[0].id),second=await claim(n,p.deliveries[1].id);
await finish(n,first,'accepted-first');await finish(n,second,null,'onesignal_429',600);await complete(n);
assert.equal(await dispatch(),0);assert(new Date((await context(id)).dispatch_next_attempt_at)>new Date(Date.now()+590000));cases++;
await due(id);await dispatch();n=await context(id);await start(n);assert.equal(await claim(n,first.id),null);
const secondRetry=await claim(n,second.id);assert.equal(secondRetry.idempotency_key,second.idempotency_key);await finish(n,secondRetry,'accepted-second');await complete(n);cases++;

// Lost transport and worker interruption are both bounded, including failures
// before message preparation; there is one central case only at terminal failure.
for(const mode of ['no-edge-start','recipient-failure']){
 await reset();id=await enqueue('canceled_by_client');let last;
 for(let attempt=1;attempt<=5;attempt++){
  n=await context(id);assert.equal(n.dispatch_attempts,attempt);
  if(mode==='no-edge-start'){
   await db.query(`UPDATE public.notifications_logs SET dispatch_lease_until=now()-interval '1 second' WHERE id=$1`,[id]);
   await dispatch();
  }else{await start(n);await complete(n,'notification_recipient_unavailable');}
  last=await context(id);
  if(attempt<5){assert.equal(last.retry_stopped_at,null);assert.equal((await scalar('SELECT count(*)::int n FROM private.monitor_occurrences')).n,0);await due(id);await dispatch();}
 }
 assert.equal(last.status,'error');assert(last.retry_stopped_at);assert.equal(await dispatch(),0);
 assert.equal((await scalar('SELECT count(*)::int n FROM private.monitor_occurrences')).n,1);cases++;
}

await reset();id=await enqueue();n=await context(id);await start(n);p=await prepare(n,[message(1)]);let c=await claim(n,p.deliveries[0].id);
await db.query(`UPDATE public.notifications_logs SET dispatch_lease_until=now()-interval '1 second' WHERE id=$1`,[id]);await dispatch();await due(id);await dispatch();
let newer=await context(id);assert.notEqual(newer.dispatch_claim_token,n.dispatch_claim_token);assert.equal(await start(n),false);
await assert.rejects(complete(n,'late-error'),/notification_dispatch_superseded/);
await assert.rejects(finish(n,c,'late-provider'),/notification_dispatch_superseded/);
assert.equal((await context(id)).dispatch_claim_token,newer.dispatch_claim_token);cases++;
await start(newer);const recovered=await claim(newer,c.id);assert.equal(recovered.idempotency_key,c.idempotency_key);await finish(newer,recovered,'accepted-after-interruption');await complete(newer);cases++;

for(const reason of ['cancel','schedule','start','age']){
 await reset();id=await enqueue();n=await context(id);
 if(reason==='cancel')await db.exec(`UPDATE public.appointments SET status='canceled_by_client'`);
 if(reason==='schedule')await db.exec(`UPDATE public.appointments SET start_time=start_time+interval '1 minute'`);
 if(reason==='start')await db.exec(`UPDATE public.appointments SET date=(now() AT TIME ZONE 'America/Sao_Paulo')::date-1`);
 if(reason==='age')await db.query(`UPDATE public.notifications_logs SET created_at=now()-interval '25 hours' WHERE id=$1`,[id]);
 assert.equal(await start(n),false);const closed=await context(id);assert.equal(closed.status,reason==='age'?'error':'skipped');assert(closed.retry_stopped_at);cases++;
}

await reset();await db.query(`INSERT INTO public.notifications_logs(appointment_id,event,status) VALUES($1,'new_booking','error')`,[booking]);assert.equal(await dispatch(),0);cases++;
id=await enqueue();n=await context(id);await assert.rejects(prepare({...n,dispatch_claim_token:null},[message(1)]),/notification_dispatch_superseded/);cases++;
assert.equal(await dispatch(),0);await db.query(`UPDATE public.notifications_logs SET dispatch_lease_until=now()-interval '20 minutes' WHERE id=$1`,[id]);
assert.equal((await scalar(`SELECT count(*)::int n FROM private.monitor_active_signals() WHERE rule_code='notification_error'`)).n,2);cases++;

for(const role of ['anon','authenticated']){
 for(const signature of ['public.begin_notification_dispatch(uuid,uuid,text,uuid)','public.complete_notification_dispatch(uuid,uuid,text)','public.prepare_notification_deliveries(uuid,uuid,text,jsonb,uuid)','public.claim_notification_delivery(uuid,uuid)','public.finish_notification_delivery(uuid,uuid,text,text,integer,uuid)','private.dispatch_notification_recovery(integer,uuid)'])
  assert.equal((await scalar(`SELECT has_function_privilege($1,$2,'EXECUTE') ok`,[role,signature])).ok,false);
 cases++;
}
assert.equal((await scalar(`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='prepare_notification_deliveries'`)).n,1);cases++;

await reset();id=await enqueue('reminder_30min');
await db.query(`UPDATE public.notifications_logs SET recovery_enabled=false,status='error',dispatch_attempts=0,dispatch_claim_token=NULL,dispatch_lease_until=NULL,dispatch_started_at=NULL WHERE id=$1`,[id]);
assert.equal(await enqueue('reminder_30min'),id);assert.equal((await context(id)).recovery_enabled,true);assert.equal((await scalar('SELECT count(*)::int n FROM net.requests')).n,2);cases++;

// Independent sessions must not queue the same pending event or start a claim twice.
await reset();id=await enqueue();n=await context(id);await start(n);await complete(n,'fixture_transient');await due(id);
let a=db.session();await a.run('BEGIN;SELECT private.dispatch_notification_recovery();');
const competing=await db.queryAsync('SELECT private.dispatch_notification_recovery() n');assert.equal(competing.rows[0].n,0);
await a.run('COMMIT;');await a.close();assert.equal((await scalar('SELECT count(*)::int n FROM net.requests')).n,2);cases++;
n=await context(id);a=db.session();await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.begin_notification_dispatch('${id}','${booking}','scheduled','${n.dispatch_claim_token}');`);
const secondStart=db.queryAsync('SELECT public.begin_notification_dispatch($1,$2,$3,$4) ok',[id,booking,'scheduled',n.dispatch_claim_token]);
await a.run('COMMIT;');assert.equal((await secondStart).rows[0].ok,false);await a.close();cases++;

await reset();id=await enqueue();n=await context(id);await start(n);p=await prepare(n,[message(1),message(2)]);
const left=await claim(n,p.deliveries[0].id),right=await claim(n,p.deliveries[1].id);a=db.session();
await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.finish_notification_delivery('${left.id}','${left.claim_token}','provider-left',NULL,NULL,'${n.dispatch_claim_token}');`);
const finishing=db.queryAsync('SELECT public.finish_notification_delivery($1,$2,$3,NULL,NULL,$4) ok',[right.id,right.claim_token,'provider-right',n.dispatch_claim_token]);
await a.run('COMMIT;');assert.equal((await finishing).rows[0].ok,true);await a.close();assert.equal((await complete(n)).provider_accepted,true);cases++;

await reset();
await db.exec(`CREATE FUNCTION net.reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture queue failure';END$$;CREATE TRIGGER reject_fixture BEFORE INSERT ON net.requests FOR EACH ROW EXECUTE FUNCTION net.reject_fixture()`);
id=await enqueue();n=await context(id);assert.equal(n.dispatch_attempts,1);assert.equal(n.status,'pending');assert.equal(n.dispatch_claim_token,null);assert.equal(n.error_msg,'notification_enqueue_failed');
await db.exec('DROP TRIGGER reject_fixture ON net.requests;DROP FUNCTION net.reject_fixture()');cases++;

await reset();a=db.session();await a.run(`BEGIN;SELECT private.enqueue_notification('${booking}','new_booking',NULL);`);await a.run('ROLLBACK;');await a.close();
assert.equal((await scalar('SELECT count(*)::int n FROM public.notifications_logs')).n,0);assert.equal((await scalar('SELECT count(*)::int n FROM net.requests')).n,0);cases++;

for(const event of ['new_booking','canceled_by_client']){
 await reset();id=await enqueue(event);n=await context(id);await start(n);p=await prepare(n,[message(1)]);c=await claim(n,p.deliveries[0].id);
 await finish(n,c,null,'onesignal_429',259200);await complete(n);const queued=await context(id);
 assert(new Date(queued.dispatch_next_attempt_at)<=new Date(Date.now()+(event==='new_booking'?2:24)*3600000+1000));cases++;
}

// Exercise the published handler against the actual migrated SQL, with only the
// Auth/appointment read and external mail provider replaced by local fixtures.
await reset();id=await enqueue();
let handler;let lost=false;let appointmentReads=0;
const providerKeys=new Map(),requests=[];
const rpcNames=new Set(['begin_notification_dispatch','prepare_notification_deliveries','claim_notification_delivery','finish_notification_delivery','complete_notification_dispatch']);
const client={
 rpc:async(name,args)=>{
  assert(rpcNames.has(name),name);
  const entries=Object.entries(args);
  const sql=`SELECT public.${name}(${entries.map(([key],i)=>`${key}=>$${i+1}`).join(',')}) data`;
  try{return{data:(await scalar(sql,entries.map(([,v])=>v&&typeof v==='object'?JSON.stringify(v):v))).data,error:null};}
  catch(error){return{data:null,error:{message:error.message}};}
 },
 auth:{admin:{getUserById:async user=>({data:{user:{email:user+'@invalid.example'}},error:null})}},
 from:table=>{
  assert.equal(table,'appointments');
  const chain={select(){return chain;},eq(){return chain;},async single(){
   appointmentReads++;const appointment=await scalar('SELECT * FROM public.appointments WHERE id=$1',[booking]);
   return{data:{...appointment,final_price:25,services:{name:'Frozen service',price:25},
    professionals:{name:'Fixture Partner',user_id:'partner'},client:{name:'Fixture Client',user_id:'client'},
    businesses:{name:'Fixture Business',owner_id:'owner'}},error:null};
  }};return chain;
 },
};
const fakeFetch=async(_url,init)=>{
 const body=JSON.parse(init.body);requests.push(body);
 if(!providerKeys.has(body.idempotency_key))providerKeys.set(body.idempotency_key,'provider-'+providerKeys.size);
 if(body.email_to[0]==='owner@invalid.example'&&!lost){lost=true;throw new TypeError('fixture accepted response lost');}
 return Response.json({id:providerKeys.get(body.idempotency_key)});
};
const source=await read('../../supabase/functions/notifications/index.ts');
vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),{
 Deno:{env:{get:name=>name==='WEBHOOK_SECRET'?'fixture':'fixture-config'},serve:fn=>{handler=fn;}},
 Request,Response,AbortSignal,Date,Intl,OneSignalEmailError,escapeHtml,console:{error(){}},
 timingSafeTokenMatch:async(a,b)=>a===b,createClient:()=>client,
 sendOneSignalEmail:(m,o)=>sendOneSignalEmail(m,o,fakeFetch),
});
const invokeLatest=async()=>{
 const request=await scalar('SELECT body FROM net.requests ORDER BY id DESC LIMIT 1');
 return handler(new Request('https://fixture.invalid',{method:'POST',headers:{'x-webhook-secret':'fixture','content-type':'application/json'},body:JSON.stringify(request.body)}));
};
assert.equal((await invokeLatest()).status,200);assert.equal((await context(id)).status,'pending');
assert.equal((await scalar('SELECT count(*)::int n FROM private.monitor_occurrences')).n,0);
await due(id);await dispatch();assert.equal((await invokeLatest()).status,200);assert.equal((await context(id)).status,'sent');
assert.equal(requests.length,3);assert.deepEqual(requests[2],requests.slice(0,2).find(r=>r.idempotency_key===requests[2].idempotency_key));assert.equal(providerKeys.size,2);assert.equal(appointmentReads,1);cases++;
assert.equal((await (await invokeLatest()).json()).ignored,true);assert.equal(requests.length,3);cases++;

console.log(`PASS: ${cases} appointment recovery SQL scenarios, including two-session dispatch/start races; provider transport was a local recorder.`);
await db.close();
