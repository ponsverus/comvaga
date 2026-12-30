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
await db.exec(await read('../../supabase/migrations/20261228225401_version_business_logo_paths.sql'));
await db.exec(await read('../../supabase/migrations/20261230010005_track_media_publication_intents.sql'));
await db.exec("ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS status text DEFAULT 'active'");
const actor='00000000-0000-4000-8000-000000000001',business='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const value=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
let cases=0;const check=(a,b=true)=>{assert.deepEqual(a,b);cases++;};
const path=()=>business+'/logo-'+crypto.randomUUID()+'.webp';
const add=p=>db.query("INSERT INTO storage.objects(bucket_id,name,version) VALUES('logos',$1,gen_random_uuid()::text)",[p]);
const reserve=p=>value("SELECT public.reserve_media_publication($1,'logos',$2,$3)",[actor,business,p]);
const publish=id=>value('SELECT public.publish_media_publication($1,$2)',[id,actor]);
await db.query('INSERT INTO businesses(id,owner_id,logo_path,slug) VALUES($1,$2,$3,$4)',[business,actor,business+'/logo.webp','fixture']);
// Process disappears after upload: the durable intent survives, old logo remains, orphan is queued later.
const interrupted=path();const intent=await reserve(interrupted);await add(interrupted);
check(await reserve(interrupted),intent);
await db.query("UPDATE private.media_publication_intents SET expires_at=now()-interval '1 second',next_check_at=now()-interval '1 second' WHERE id=$1",[intent]);
await value('SELECT private.expire_media_publications()');
check(await value('SELECT logo_path FROM businesses WHERE id=$1',[business]),business+'/logo.webp');
check(await value('SELECT EXISTS(SELECT 1 FROM storage_delete_queue WHERE path=$1)',[interrupted]));
check(await publish(intent),false);
// A late publication cannot overwrite a newer committed image.
const old=path(),newer=path();const oldIntent=await reserve(old),newIntent=await reserve(newer);await add(old);await add(newer);
check(await publish(newIntent));check(await publish(newIntent));check(await publish(oldIntent),false);
await value('SELECT public.abandon_media_publication($1,$2)',[oldIntent,actor]);
await db.query("UPDATE private.media_publication_intents SET next_check_at=now()-interval '1 second' WHERE id=$1",[oldIntent]);
await value('SELECT private.expire_media_publications()');
check(await value('SELECT logo_path FROM businesses WHERE id=$1',[business]),newer);
check(await value('SELECT EXISTS(SELECT 1 FROM storage_delete_queue WHERE path=$1)',[old]));
check(await value('SELECT EXISTS(SELECT 1 FROM storage_delete_queue WHERE path=$1)',[newer]),false);
// Absence just after a network failure is checked again; terminal absence is eventually retired.
const absent=await reserve(path());await db.query("UPDATE private.media_publication_intents SET next_check_at=now()-interval '1 second' WHERE id=$1",[absent]);
await value('SELECT private.expire_media_publications()');check(await value('SELECT status FROM private.media_publication_intents WHERE id=$1',[absent]),'abandoned');
await db.query("UPDATE private.media_publication_intents SET created_at=now()-interval '25 hours',next_check_at=now()-interval '1 second' WHERE id=$1",[absent]);
await value('SELECT private.expire_media_publications()');check(await value('SELECT status FROM private.media_publication_intents WHERE id=$1',[absent]),'discarded');
await assert.rejects(()=>value("SELECT public.reserve_media_publication($1,'logos',$2,$3)",[other,business,path()]),/media_target_missing/);cases++;
const transferred=path(),transferredIntent=await reserve(transferred);await add(transferred);
await db.query('UPDATE businesses SET owner_id=$1 WHERE id=$2',[other,business]);check(await publish(transferredIntent),false);
for(const role of ['anon','authenticated'])for(const sig of ['public.reserve_media_publication(uuid,text,uuid,text)','public.publish_media_publication(uuid,uuid)','public.abandon_media_publication(uuid,uuid)'])
 check(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,sig]),false);
console.log('Media publication recovery checks:',cases);
