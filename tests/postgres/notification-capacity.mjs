import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPostgresClient } from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_storage_test');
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
await db.exec(`CREATE TABLE cron.job(jobid bigserial,jobname text,active boolean);INSERT INTO cron.job(jobname,active) VALUES('notification-deliveries',true);
 CREATE TABLE private.external_service_cooldowns(scope text PRIMARY KEY CHECK(scope IN ('asaas_subscription_sync','monitor_email','storage_delete','asaas_reconciliation')),blocked_until timestamptz NOT NULL);
 CREATE FUNCTION private.defer_external_service(text,integer) RETURNS void LANGUAGE sql AS $$INSERT INTO private.external_service_cooldowns VALUES($1,clock_timestamp()+make_interval(secs=>$2)) ON CONFLICT(scope) DO UPDATE SET blocked_until=greatest(excluded.blocked_until,external_service_cooldowns.blocked_until)$$;`);
await db.exec(await read('../../supabase/migrations/20261230010004_bound_notification_recovery_capacity.sql'));
await db.exec(await read('../../supabase/migrations/20270101000001_respect_notification_email_pause.sql'));
const booking='00000000-0000-4000-8000-000000000001';
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
let cases=0;const check=(a,b=true)=>{assert.deepEqual(a,b);cases++;};
await db.query("INSERT INTO public.appointments(id,date,start_time) VALUES($1,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '3 hours')::date,(now() AT TIME ZONE 'America/Sao_Paulo'+interval '3 hours')::time)",[booking]);
await db.exec(`INSERT INTO public.notifications_logs(appointment_id,event,status,scheduled_date,scheduled_start_time,recovery_enabled,dispatch_next_attempt_at)
 SELECT a.id,'new_booking','error',a.date,a.start_time,true,now() FROM appointments a CROSS JOIN generate_series(1,1000);`);
check(await value('SELECT private.dispatch_notification_recovery(20)'),20);
check(await value('SELECT private.dispatch_notification_recovery(20)'),0);
check(await value('SELECT count(*)::int FROM notifications_logs WHERE dispatch_claim_token IS NOT NULL'),20);
const log=(await db.query('SELECT * FROM notifications_logs WHERE dispatch_claim_token IS NOT NULL LIMIT 1')).rows[0];
check(await value("SELECT public.begin_notification_dispatch($1,$2,'scheduled',$3)",[log.id,booking,log.dispatch_claim_token]));
const message=[{recipient_key:'fixture',message:{to:'fixture@invalid.example',subject:'fixture',html:'fixture',includeUnsubscribed:false,disableClickTracking:false}}];
const prepared=await value("SELECT public.prepare_notification_deliveries($1,$2,'scheduled',$3::jsonb,$4)",[log.id,booking,JSON.stringify(message),log.dispatch_claim_token]);
const delivery=await value('SELECT public.claim_notification_delivery($1,$2)',[prepared.deliveries[0].id,log.dispatch_claim_token]);
check(await value('SELECT public.finish_notification_delivery($1,$2,$3,NULL,NULL,$4)',[delivery.id,delivery.claim_token,'fixture-provider-id',log.dispatch_claim_token]));
await value('SELECT public.complete_notification_dispatch($1,$2,NULL)',[log.id,log.dispatch_claim_token]);
check(await value('SELECT public.continue_notification_recovery()'),1);
check(await value('SELECT count(*)::int FROM notifications_logs WHERE dispatch_claim_token IS NOT NULL'),20);
check(await value('SELECT count(*)::int FROM net.requests'),21);
// Reserve a pair of workers before the first receives a positive Retry-After.
await db.exec('TRUNCATE notifications_logs,private.notification_deliveries,net.requests CASCADE');
await db.exec(`INSERT INTO notifications_logs(appointment_id,event,status,scheduled_date,scheduled_start_time,recovery_enabled,dispatch_attempts,dispatch_next_attempt_at)
 SELECT a.id,'new_booking','pending',a.date,a.start_time,true,attempts,now()
 FROM appointments a CROSS JOIN (VALUES(0),(4)) AS v(attempts)`);
check(await value('SELECT private.dispatch_notification_recovery(20)'),2);
const [sender,blocked]=(await db.query('SELECT id,dispatch_claim_token,dispatch_attempts FROM notifications_logs ORDER BY dispatch_attempts')).rows;
const twoMessages=[message[0],{recipient_key:'other',message:{...message[0].message,to:'other@invalid.example'}}];
const prepareFor=async job=>{
 check(await value("SELECT public.begin_notification_dispatch($1,$2,'scheduled',$3)",[job.id,booking,job.dispatch_claim_token]));
 return (await value("SELECT public.prepare_notification_deliveries($1,$2,'scheduled',$3::jsonb,$4)",
  [job.id,booking,JSON.stringify(twoMessages),job.dispatch_claim_token])).deliveries;
};
const claimFor=(job,d)=>value('SELECT public.claim_notification_delivery($1,$2)',[d.id,job.dispatch_claim_token]);
const completeFor=job=>value('SELECT public.complete_notification_dispatch($1,$2,NULL)',[job.id,job.dispatch_claim_token]);
const senderRows=await prepareFor(sender),blockedRows=await prepareFor(blocked);
const first=await claimFor(sender,senderRows[0]);
check(await value("SELECT public.finish_notification_delivery($1,$2,NULL,'onesignal_http_429',600,$3)",[first.id,first.claim_token,sender.dispatch_claim_token]));
check(await value("SELECT blocked_until>clock_timestamp()+interval '9 minutes' FROM private.external_service_cooldowns WHERE scope='notification_email'"));
check(await claimFor(sender,senderRows[1]),null);
for(const row of blockedRows)check(await claimFor(blocked,row),null);
check(await value('SELECT sum(attempts)::int FROM private.notification_deliveries'),1);
check(await value('SELECT private.dispatch_notification_recovery(20)'),0);
check((await completeFor(sender)).state,'pending');
check(await value('SELECT dispatch_attempts FROM notifications_logs WHERE id=$1',[sender.id]),1);
check((await completeFor(blocked)).state,'pending');
check(await value(`SELECT dispatch_attempts=4 AND dispatch_claim_token IS NULL AND retry_stopped_at IS NULL
 AND dispatch_next_attempt_at=(SELECT blocked_until FROM private.external_service_cooldowns WHERE scope='notification_email')
 FROM notifications_logs WHERE id=$1`,[blocked.id]));
// Time advances in the isolated fixture, never by sleeping or calling the real provider.
await db.exec("UPDATE private.external_service_cooldowns SET blocked_until=clock_timestamp()-interval '1 second'; UPDATE private.notification_deliveries SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE status='error'; UPDATE notifications_logs SET dispatch_next_attempt_at=clock_timestamp()-interval '1 second'");
check(await value('SELECT private.dispatch_notification_recovery(20)'),2);
const resumed=(await db.query('SELECT id,dispatch_claim_token FROM notifications_logs ORDER BY dispatch_attempts')).rows;
for(const job of resumed){
 const rows=await prepareFor(job);
 for(const row of rows){
  const claim=await claimFor(job,row);assert(claim);
  if(row.id===first.id)check(claim.idempotency_key,first.idempotency_key);
  check(await value('SELECT public.finish_notification_delivery($1,$2,$3,NULL,NULL,$4)',[claim.id,claim.claim_token,'fixture-'+claim.id,job.dispatch_claim_token]));
  check(await claimFor(job,row),null);
 }
 check((await completeFor(job)).state,'sent');
}
check(await value("SELECT count(*)::int FROM private.notification_deliveries WHERE status='accepted'"),4);
check(await value('SELECT sum(attempts)::int FROM private.notification_deliveries'),5);
// A pause must not extend validity for an appointment that has already started.
await db.exec("TRUNCATE notifications_logs,private.notification_deliveries,net.requests CASCADE");
await db.exec(`INSERT INTO notifications_logs(appointment_id,event,status,scheduled_date,scheduled_start_time,recovery_enabled,dispatch_next_attempt_at)
 SELECT id,'new_booking','pending',date,start_time,true,now() FROM appointments`);
check(await value('SELECT private.dispatch_notification_recovery(20)'),1);
const expired=(await db.query('SELECT id,dispatch_claim_token FROM notifications_logs')).rows[0];
const expiredRows=await prepareFor(expired);
await db.exec("UPDATE private.external_service_cooldowns SET blocked_until=clock_timestamp()+interval '10 minutes'; UPDATE appointments SET date=current_date-1; UPDATE notifications_logs SET scheduled_date=current_date-1");
check(await claimFor(expired,expiredRows[0]),null);
check((await completeFor(expired)).state,'skipped');
check(await value('SELECT sum(attempts)::int FROM private.notification_deliveries'),0);
await db.exec("UPDATE private.external_service_cooldowns SET blocked_until=clock_timestamp()-interval '1 second'");
// Past appointment does not invalidate a legitimate cancellation notification.
await db.exec("TRUNCATE notifications_logs,private.notification_deliveries,net.requests CASCADE;UPDATE appointments SET date=current_date-1,status='canceled_by_professional'");
let id=await value("SELECT private.enqueue_notification($1,'canceled_by_professional',NULL)",[booking]);
check(await value('SELECT private.notification_recovery_stop_reason(n) FROM notifications_logs n WHERE id=$1',[id]),null);
await db.exec("UPDATE notifications_logs SET created_at=now()-interval '25 hours'");
await value('SELECT private.close_notification_dispatch($1,NULL)',[id]);
check(await value('SELECT status FROM notifications_logs WHERE id=$1',[id]),'skipped');
// A new-booking message after start is obsolete, even before the 24-hour cap.
await db.exec("UPDATE appointments SET status='scheduled'");
id=await value("SELECT private.enqueue_notification($1,'new_booking',NULL)",[booking]);
check(await value('SELECT status FROM notifications_logs WHERE id=$1',[id]),'skipped');
// The minute 30 minutes before start is allowed; the following minute is expired.
await db.exec("INSERT INTO notifications_logs(appointment_id,event,status,created_at,scheduled_date,scheduled_start_time,recovery_enabled) VALUES('"+booking+"','reminder_30min','pending','2030-01-07 08:00-03','2030-01-07','10:00',true)");
check(await value("SELECT private.notification_send_deadline(n)>'2030-01-07 09:30:59-03' AND private.notification_send_deadline(n)<='2030-01-07 09:31-03' FROM notifications_logs n WHERE event='reminder_30min'"));
// Direct continuation is inert in disabled clones.
await db.exec('UPDATE cron.job SET active=false');check(await value('SELECT public.continue_notification_recovery()'),0);
console.log('Notification capacity/deadline checks:',cases);
