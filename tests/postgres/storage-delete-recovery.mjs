import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPostgresClient } from './notification-test-client.mjs';
import { processStorageDeletes } from '../../supabase/functions/process-storage-delete-queue/processor.ts';
const db = createPostgresClient('comvaga_storage_test');
const read = p => readFile(new URL(p, import.meta.url), 'utf8');
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0];
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE; CREATE SCHEMA public');
await db.exec(await read('./fixtures/signup-confirmations.sql'));
await db.exec(await read('./fixtures/storage-delete-recovery.sql'));
await db.exec(await read('../../supabase/migrations/20261228121804_refine_storage_delete_queue.sql'));
assert.equal((await scalar("SELECT public.claim_storage_delete('fixture-storage') value")).value, null);
await db.exec(await read('../../supabase/migrations/20261228121806_activate_storage_delete_recovery.sql'));
await db.exec(`CREATE TRIGGER storage_queue_guard BEFORE INSERT ON public.storage_delete_queue FOR EACH ROW EXECUTE FUNCTION private.guard_storage_delete_queue_insert()`);
let cases = 0;
const secret = 'fixture-storage';
const path = '00000000-0000-4000-8000-000000000001/logo.webp';
const reset = async () => db.exec('TRUNCATE public.storage_delete_queue,storage.objects,private.monitor_occurrences,public.businesses,public.clients,public.galleries,net.requests');
const enqueue = async (bucket = 'logos', name = path) => {
 await db.query(`INSERT INTO storage.objects(bucket_id,name,version) VALUES($1,$2,gen_random_uuid()::text) ON CONFLICT(bucket_id,name) DO NOTHING`,[bucket,name]);
 return (await scalar(`INSERT INTO public.storage_delete_queue(bucket,path) VALUES($1,$2) RETURNING id`, [bucket,name]))?.id;
};
// INSERT RETURNING is a mutation, so use a SELECT CTE to obtain the fixture key.
const add = async (bucket='logos', name=path) => {
 await enqueue(bucket,name);
 return (await scalar(`SELECT id FROM public.storage_delete_queue WHERE bucket=$1 AND path=$2 AND status IN ('pending','processing','uncertain','failed')`,[bucket,name])).id;
};
const claim = async () => (await scalar('SELECT public.claim_storage_delete($1) value',[secret])).value;
const begin = async c => (await scalar('SELECT public.begin_storage_delete($1,$2,$3) value',[c.id,c.claim_token,secret])).value;
const finish = async (c,outcome='http_error',http=403) => (await scalar('SELECT public.finish_storage_delete($1,$2,$3,$4,$5) value',[c.id,c.claim_token,secret,outcome,http])).value;
const row = id => scalar('SELECT * FROM public.storage_delete_queue WHERE id=$1',[id]);
const due = id => db.query("UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second' WHERE id=$1",[id]);
const scan = () => scalar('SELECT private.scan_monitor_occurrences() value');
const count = async () => (await scalar("SELECT count(*)::int n FROM private.monitor_occurrences WHERE rule_code='storage_delete_failed'")).n;
await reset();let id=await add();let c=await claim();assert.equal((await row(id)).attempt_count,0);assert.equal((await begin(c)).ready,true);assert.equal(await begin(c),null);await finish(c);
assert.equal((await row(id)).failure_count,1);await scan();assert.equal(await count(),0);assert.equal(await claim(),null);cases++;
await due(id);c=await claim();await begin(c);await db.query('DELETE FROM storage.objects');await finish(c,'accepted',200);
assert.equal((await row(id)).status,'succeeded');assert.equal((await row(id)).failure_events.length,1);await scan();assert.equal(await count(),0);cases++;
// The same fixed logo path can be queued again while old history remains.
const newId=await add();assert.notEqual(newId,id);assert.equal((await scalar('SELECT count(*)::int n FROM public.storage_delete_queue')).n,2);cases++;
c=await claim();await begin(c);await finish(c);await due(newId);c=await claim();await begin(c);await finish(c);await scan();await scan();
assert.equal((await row(newId)).status,'failed');assert.equal(await count(),1);assert.equal(await claim(),null);cases++;
// A late success/failure cannot reopen or overwrite a terminal item.
const before=await row(newId);assert.equal(await finish(c,'accepted',200),false);assert.deepEqual(await row(newId),before);cases++;
// An outstanding email claim is preserved during manual reconciliation.
await db.query("UPDATE private.monitor_occurrences SET email_status='sending',email_last_attempt_at=now(),email_claim_token=gen_random_uuid()");
await db.query('DELETE FROM storage.objects');await db.query('SELECT private.resolve_storage_delete($1,$2)',[newId,'Fixture manual deletion']);
assert.equal((await scalar('SELECT status FROM private.monitor_occurrences')).status,'open');
await db.query("UPDATE private.monitor_occurrences SET email_status='accepted',email_claim_token=NULL");await scan();
assert.equal((await scalar('SELECT status FROM private.monitor_occurrences')).status,'resolved');assert.equal((await row(newId)).failure_events.length,2);cases++;
// Lost response is not a proven failure. Retried lease has a new identity.
await reset();id=await add();c=await claim();await begin(c);await finish(c,'uncertain',null);assert.equal((await row(id)).failure_count,0);await scan();assert.equal(await count(),0);
await due(id);const newer=await claim();assert.notEqual(newer.claim_token,c.claim_token);await begin(newer);assert.equal(await finish(c),false);await finish(newer);assert.equal((await row(id)).failure_count,1);cases++;
// Interrupted worker vs reservation not started.
await reset();id=await add();c=await claim();await db.query("UPDATE public.storage_delete_queue SET lease_until=now()-interval '1 second'");let resumed=await claim();assert.notEqual(resumed.claim_token,c.claim_token);assert.equal((await row(id)).attempt_count,0);
await begin(resumed);await db.query("UPDATE public.storage_delete_queue SET lease_until=now()-interval '1 second'");await db.query('SELECT private.refresh_storage_delete_queue()');assert.equal((await row(id)).status,'uncertain');assert.equal((await row(id)).failure_count,0);assert.equal(await finish(resumed),false);cases++;
// Old external request converged after a timeout: metadata absence resolves it.
await db.query('DELETE FROM storage.objects');await due(id);c=await claim();assert.equal((await begin(c)).reason,'already_absent');assert.equal((await row(id)).status,'succeeded');cases++;
for(const bucket of ['logos','avatars','galleries']){
 await reset();const name=bucket==='logos'?path:bucket==='avatars'?path.replace('logo.webp','avatar-123.webp'):path.replace('logo.webp','00000000-0000-4000-8000-000000000002.webp');
 id=await add(bucket,name);const table=bucket==='logos'?'businesses':bucket==='avatars'?'clients':'galleries';const column=bucket==='logos'?'logo_path':bucket==='avatars'?'avatar_path':'path';
 await db.query(`INSERT INTO public.${table}(id,${column}) VALUES(gen_random_uuid(),$1)`,[bucket+'/'+name]);c=await claim();assert.equal((await begin(c)).reason,'referenced');assert.equal((await row(id)).attempt_count,0);cases++;
}
await reset();id=await add('logos','invalid.webp');c=await claim();assert.equal((await begin(c)).reason,'invalid_path');cases++;
await reset();id=await add();c=await claim();const target=await begin(c);
await db.query("UPDATE storage.objects SET version='replacement-version'");await db.query(`INSERT INTO public.storage_delete_queue(bucket,path) VALUES('logos',$1) ON CONFLICT(bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING`,[path]);
assert.equal((await row(id)).status,'skipped');assert.equal(await finish(c),false);assert.equal((await scalar("SELECT count(*)::int n FROM public.storage_delete_queue WHERE status='pending'")).n,1);assert.notEqual(target.version,'replacement-version');cases++;
// Two transactions cannot claim the same item. SKIP LOCKED permits the next file.
await reset();const first=await add();const second=await add('logos',path.replace('000000000001','000000000002'));const session=db.session();
const held=JSON.parse(await session.run(`BEGIN; SET request.jwt.claim.role='service_role'; SELECT public.claim_storage_delete('${secret}');`));
const other=await claim();assert.notEqual(held.id,other.id);assert([first,second].includes(other.id));await session.run('COMMIT;');await session.close();cases++;
// Backlog does not consume failures or exceed the worker's run budget.
await reset();await db.query(`INSERT INTO storage.objects(bucket_id,name,version) SELECT 'logos',gen_random_uuid()::text||'/logo.webp',gen_random_uuid()::text FROM generate_series(1,300)`);
await db.query(`INSERT INTO public.storage_delete_queue(bucket,path) SELECT bucket_id,name FROM storage.objects`);
const rpc=async(name,a)=>{
 if(name==='claim_storage_delete')return claim();
 if(name==='begin_storage_delete')return (await scalar('SELECT public.begin_storage_delete($1,$2,$3) value',[a.p_id,a.p_claim,a.p_secret])).value;
 return (await scalar('SELECT public.finish_storage_delete($1,$2,$3,$4,$5) value',[a.p_id,a.p_claim,a.p_secret,a.p_outcome,a.p_http_status])).value;
};
const report=await processStorageDeletes({rpc,url:'https://fixture.invalid',key:'fixture',secret,fetcher:async(_url,init)=>{
 const [prefix]=JSON.parse(init.body).prefixes;assert.equal(typeof prefix,'object');assert(prefix.versionId);
 await db.query('DELETE FROM storage.objects WHERE name=$1 AND version=$2',[prefix.path,prefix.versionId]);return Response.json([]);
}});
assert.equal(report.processed,100);assert.equal((await scalar("SELECT count(*)::int n FROM public.storage_delete_queue WHERE status='pending' AND failure_count=0 AND attempt_count=0")).n,200);await scan();assert.equal(await count(),0);cases++;
// Existing retention retains failures, pending work and recent successes.
await db.query("UPDATE public.storage_delete_queue SET finished_at=now()-interval '31 days' WHERE status='succeeded'");await db.query('SELECT private.cleanup_logs_and_rate_limits()');assert.equal((await scalar('SELECT count(*)::int n FROM public.storage_delete_queue')).n,200);cases++;
for(const role of ['anon','authenticated','service_role']){
 assert.equal((await scalar('SELECT has_table_privilege($1,$2,$3) value',[role,'public.storage_delete_queue','SELECT,INSERT,UPDATE,DELETE'])).value,false);cases++;
}
for(const role of ['anon','authenticated']){
 assert.equal((await scalar('SELECT has_function_privilege($1,$2,$3) value',[role,'public.claim_storage_delete(text)','EXECUTE'])).value,false);cases++;
}
await assert.rejects(()=>db.query('SELECT public.claim_storage_delete($1)',['wrong-secret']));cases++;
assert.equal((await scalar("SELECT active FROM cron.job WHERE jobname='process-storage-delete-queue'")).active,false);cases++;
// Exercise every producer against the new partial unique key, including retained history.
await reset();
await db.exec(`
 CREATE TRIGGER fixture_logo_update AFTER UPDATE OF logo_path ON public.businesses FOR EACH ROW EXECUTE FUNCTION public.queue_business_logo_update();
 CREATE TRIGGER fixture_logo_delete AFTER DELETE ON public.businesses FOR EACH ROW EXECUTE FUNCTION public.queue_business_storage_delete();
 CREATE TRIGGER fixture_avatar_update AFTER UPDATE OF avatar_path ON public.clients FOR EACH ROW EXECUTE FUNCTION public.queue_client_avatar_update();
 CREATE TRIGGER fixture_avatar_delete AFTER DELETE ON public.clients FOR EACH ROW EXECUTE FUNCTION public.queue_client_storage_delete();
 CREATE TRIGGER fixture_gallery_delete AFTER UPDATE OR DELETE ON public.galleries FOR EACH ROW EXECUTE FUNCTION public.queue_gallery_storage_delete();
`);
const owner='00000000-0000-4000-8000-000000000001';
const avatar=owner+'/avatar-123.webp',gallery=owner+'/00000000-0000-4000-8000-000000000002.webp';
for(const [bucket,name] of [['logos',path],['avatars',avatar],['galleries',gallery]])await db.query('INSERT INTO storage.objects(bucket_id,name,version) VALUES($1,$2,gen_random_uuid()::text)',[bucket,name]);
await db.query('INSERT INTO public.businesses(id,owner_id,logo_path) VALUES($1,$1,$2)',[owner,path]);
await db.query('INSERT INTO public.clients(id,user_id,avatar_path) VALUES($1,$1,$2)',[owner,avatar]);
await db.query('INSERT INTO public.galleries(id,business_id,path) VALUES(gen_random_uuid(),$1,$2)',[owner,gallery]);
await db.query('UPDATE public.businesses SET logo_path=NULL');await db.query('DELETE FROM public.businesses');
await db.query('UPDATE public.clients SET avatar_path=NULL');await db.query('UPDATE public.clients SET avatar_path=$1',[avatar]);await db.query('DELETE FROM public.clients');
await db.query('UPDATE public.galleries SET path=$1',[gallery]);assert.equal((await scalar("SELECT count(*)::int n FROM public.storage_delete_queue WHERE bucket='galleries'")).n,0);
await db.query('DELETE FROM public.galleries');assert.equal((await scalar('SELECT count(*)::int n FROM public.storage_delete_queue')).n,3);cases++;
await reset();await db.query('INSERT INTO storage.objects(bucket_id,name,version) VALUES($1,$2,gen_random_uuid()::text)',['galleries',gallery]);
await db.query("INSERT INTO private.gallery_upload_slots(id,business_id,quota_date,expires_at) VALUES($1,$2,current_date,now()+interval '1 hour')",[gallery.split('/')[1].replace('.webp',''),owner]);
await db.query('SELECT public.release_gallery_upload($1,$2)',[owner,gallery.split('/')[1].replace('.webp','')]);assert.equal((await scalar('SELECT count(*)::int n FROM public.storage_delete_queue')).n,1);cases++;
await reset();await db.query('INSERT INTO storage.objects(bucket_id,name,version) VALUES($1,$2,gen_random_uuid()::text)',['avatars',avatar]);
await db.exec(`SET request.jwt.claim.sub='${owner}'`);
// Session-local JWT claims are set within the same SQL request used by the RPC.
await db.exec(`SET request.jwt.claim.sub='${owner}'; SELECT public.enqueue_owned_orphan_storage_delete('avatars','${avatar}')`);
assert.equal((await scalar('SELECT count(*)::int n FROM public.storage_delete_queue')).n,1);cases++;
// Missing versions are never downgraded to a path-only deletion.
await reset();id=await add();await db.query('UPDATE public.storage_delete_queue SET object_version=NULL');c=await claim();assert.equal((await begin(c)).reason,'missing_object_identity');cases++;
// A false HTTP error does not count if metadata already proves the exact target absent.
await reset();id=await add();c=await claim();await begin(c);await db.query('DELETE FROM storage.objects');await finish(c,'http_error',503);assert.equal((await row(id)).failure_count,0);assert.equal((await row(id)).status,'succeeded');cases++;
console.log(`PASS: ${cases} Storage lifecycle, retention, privilege and concurrency scenarios; 300-item backlog with bounded real processing.`);
