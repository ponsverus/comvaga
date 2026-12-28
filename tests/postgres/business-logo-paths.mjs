import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresClient} from './notification-test-client.mjs';

const db=createPostgresClient('comvaga_storage_test');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
await db.exec('DROP SCHEMA IF EXISTS public,private,auth,vault,net,cron,storage CASCADE; CREATE SCHEMA public');
for(const fixture of ['signup-confirmations','storage-delete-recovery'])await db.exec(await read('./fixtures/'+fixture+'.sql'));
for(const migration of ['20261228121804_refine_storage_delete_queue','20261228121806_activate_storage_delete_recovery'])
 await db.exec(await read('../../supabase/migrations/'+migration+'.sql'));
await db.exec('ALTER TABLE public.businesses ADD COLUMN slug text');
await db.exec(await read('./fixtures/business-logo-baseline.sql'));
// Record the real invalidation trigger's decision without contacting Vercel.
await db.exec(`CREATE FUNCTION private.queue_showcase_cache_purge(p_slugs text[]) RETURNS bigint LANGUAGE sql AS $$
 SELECT net.http_post('https://fixture.invalid/cache','{}',jsonb_build_object('slugs',p_slugs),5000)
$$;
CREATE TRIGGER logo_cache_change AFTER UPDATE ON public.businesses FOR EACH ROW
 EXECUTE FUNCTION private.invalidate_showcase_cache_on_change('logo_path');
CREATE TRIGGER logo_queue_update AFTER UPDATE OF logo_path ON public.businesses FOR EACH ROW
 EXECUTE FUNCTION public.queue_business_logo_update();
CREATE TRIGGER logo_queue_delete AFTER DELETE ON public.businesses FOR EACH ROW
 EXECUTE FUNCTION public.queue_business_storage_delete();
CREATE TRIGGER storage_queue_guard BEFORE INSERT ON public.storage_delete_queue FOR EACH ROW
 EXECUTE FUNCTION private.guard_storage_delete_queue_insert();`);
const owner='00000000-0000-4000-8000-000000000001';
const business='00000000-0000-4000-8000-000000000002';
const outsider='00000000-0000-4000-8000-000000000003';
const legacy=business+'/logo.webp';
const version=()=>business+'/logo-'+crypto.randomUUID()+'.webp';
const add=path=>db.query("INSERT INTO storage.objects(bucket_id,name,version) VALUES('logos',$1,gen_random_uuid()::text)",[path]);
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const scalar=async(sql,args=[])=>(await rows(sql,args))[0];
const value=async(sql,args=[])=>Object.values(await scalar(sql,args))[0];
let cases=0;
const check=(actual,expected=true)=>{assert.deepEqual(actual,expected);cases++;};
const rejected=async promise=>{await assert.rejects(promise);cases++;};
const uploadOrphan=async(path,actor=owner)=>db.exec(`SET request.jwt.claim.sub='${actor}'; SELECT public.enqueue_owned_orphan_storage_delete('logos','${path}')`);
const claim=()=>value("SELECT public.claim_storage_delete('fixture-storage')");
const begin=job=>value("SELECT public.begin_storage_delete($1,$2,'fixture-storage')",[job.id,job.claim_token]);
await add(legacy);
await db.query('INSERT INTO public.businesses(id,owner_id,logo_path,slug) VALUES($1,$2,$3,$4)',[business,owner,legacy,'fixture-studio']);
await db.exec(await read('../../supabase/migrations/20261228225401_version_business_logo_paths.sql'));
check(await value('SELECT logo_path FROM public.businesses WHERE id=$1',[business]),legacy);

const first=version();await add(first);
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,first]);
check(await value('SELECT logo_path FROM public.businesses WHERE id=$1',[business]),first);
check(await value('SELECT count(*)::int FROM net.requests'),1);
check(await value("SELECT body->'slugs' ? 'fixture-studio' FROM net.requests"));
check(await value('SELECT path FROM public.storage_delete_queue'),legacy);
check(await value("SELECT next_attempt_at>=created_at+interval '10 minutes' FROM public.storage_delete_queue"));
check(await claim(),null);
await db.exec("UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second'");
let job=await claim();check((await begin(job)).ready);
await db.query("DELETE FROM storage.objects WHERE bucket_id='logos' AND name=$1",[legacy]);
check(await value("SELECT public.finish_storage_delete($1,$2,'fixture-storage','accepted',200)",[job.id,job.claim_token]));
check(await value('SELECT status FROM public.storage_delete_queue WHERE id=$1',[job.id]),'succeeded');
check(await value("SELECT EXISTS(SELECT 1 FROM storage.objects WHERE name=$1)",[first]));

const second=version();await add(second);
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,second]);
check(await value('SELECT count(*)::int FROM net.requests'),2);
await db.exec("UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second' WHERE status='pending'");
job=await claim();let decision=await begin(job);check(decision.path,first);check(decision.ready);
check(await value('SELECT object_version IS NOT NULL FROM public.storage_delete_queue WHERE id=$1',[job.id]));
await db.query("DELETE FROM storage.objects WHERE name=$1",[first]);
await value("SELECT public.finish_storage_delete($1,$2,'fixture-storage','accepted',200)",[job.id,job.claim_token]);

// Re-saving the current path must not purge the cache or enqueue a referenced file.
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,second]);
check(await value('SELECT count(*)::int FROM net.requests'),2);
await uploadOrphan(second);
check(await value("SELECT count(*)::int FROM public.storage_delete_queue WHERE path=$1",[second]),0);
// A stale queue entry still cannot delete the current image.
await db.query("INSERT INTO public.storage_delete_queue(bucket,path) VALUES('logos',$1)",[second]);
job=await claim();check((await begin(job)).reason,'referenced');
check(await value("SELECT EXISTS(SELECT 1 FROM storage.objects WHERE name=$1)",[second]));

const orphan=version();await add(orphan);await uploadOrphan(orphan);
job=await claim();decision=await begin(job);check(decision.path,orphan);check(decision.ready);
// The exact recorded object version remains mandatory for a versioned filename.
await db.query("UPDATE storage.objects SET version=gen_random_uuid()::text WHERE name=$1",[orphan]);
await value("SELECT public.finish_storage_delete($1,$2,'fixture-storage','accepted',200)",[job.id,job.claim_token]);
check(await value('SELECT status FROM public.storage_delete_queue WHERE id=$1',[job.id]),'skipped');

for(const path of [business+'/logo-not-a-uuid.webp',business+'/../logo.webp',outsider+'/logo.webp',business+'/logo.webp?version=1']){
 await rejected(db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,path]));
}
check(await value('SELECT logo_path FROM public.businesses WHERE id=$1',[business]),second);
check(await value('SELECT count(*)::int FROM net.requests'),2);
await rejected(uploadOrphan(version(),outsider));
await rejected(uploadOrphan(business+'/../logo.webp'));
await rejected(uploadOrphan(business+'/logo-bad.webp'));
// Missing upload results do not create work for a nonexistent object.
const absent=version();await uploadOrphan(absent);
check(await value('SELECT count(*)::int FROM public.storage_delete_queue WHERE path=$1',[absent]),0);

// Both old and new optional bucket prefixes remain valid in the column.
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,'logos/'+second]);
check(await value('SELECT logo_path FROM public.businesses WHERE id=$1',[business]),'logos/'+second);
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,'logos/'+legacy]);
check(await value('SELECT logo_path FROM public.businesses WHERE id=$1',[business]),'logos/'+legacy);
await db.query('UPDATE public.businesses SET logo_path=$2 WHERE id=$1',[business,second]);
await db.query('DELETE FROM public.businesses WHERE id=$1',[business]);
check(await value("SELECT count(*)::int FROM public.storage_delete_queue WHERE path=$1 AND status IN ('pending','processing','uncertain','failed')",[second]),1);
// Referenced entries were skipped earlier; the later business deletion gets a fresh claim.
await db.exec("UPDATE public.storage_delete_queue SET next_attempt_at=now()-interval '1 second' WHERE status='pending'");
job=await claim();decision=await begin(job);check(decision.path,second);check(decision.ready);

// Match the hosted service role: no USAGE on private, but bound CHECK execution is allowed.
await db.exec(`GRANT SELECT,INSERT,UPDATE ON public.businesses TO service_role;
 REVOKE USAGE ON SCHEMA private FROM service_role;
 SET ROLE service_role;
 INSERT INTO public.businesses(id,owner_id,logo_path) VALUES('${business}','${owner}','${version()}');
 RESET ROLE;`);
check(await value('SELECT count(*)::int FROM public.businesses'),1);
check(await value("SELECT has_function_privilege('anon','private.is_business_logo_path(text)','EXECUTE')"),false);
check(await value("SELECT active FROM cron.job WHERE jobname='process-storage-delete-queue'"),false);
console.log(`PASS: ${cases} versioned-logo compatibility, cache trigger, cleanup, ownership and privilege checks; no external calls.`);
await db.close();
