import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {businessLogoUrl} from '../../src/shared/lib/seo/seoMetadata.js';

const source=await readFile(new URL('../../supabase/functions/upload-media/index.ts',import.meta.url),'utf8');
const owner='00000000-0000-4000-8000-000000000001';
const business='00000000-0000-4000-8000-000000000002';
async function harness({publishError=false,missing=false,uploadError=false,ambiguousUpload=false}={}){
 const events=[],files=new Map();let services;let current=business+'/logo.webp';
 files.set(current,'previous');
 const admin={storage:{from:bucket=>({upload:async(path,bytes,options)=>{
  events.push({phase:'upload',bucket,path,options});assert.equal(options.upsert,false);
  if(!uploadError||ambiguousUpload)files.set(path,bytes);
  return{error:uploadError?new Error('fixture-upload-error'):null};
 }})},from:table=>({update:values=>{
  const filters=[];const query={eq:(key,value)=>{filters.push([key,value]);return query;},select:()=>query,
   maybeSingle:async()=>{
    events.push({phase:'publish',table,values,filters});
    if(publishError)return{error:new Error('fixture-publication-error'),data:null};
    if(missing)return{error:null,data:null};
    assert(files.has(values.logo_path));current=values.logo_path;return{data:{id:business},error:null};
   }};return query;
 }})};
 const user={rpc:async(name,args)=>{events.push({phase:'cleanup',name,args});return{error:null};}};
 const context={crypto,Date,Uint32Array,console:{error(){}},
  createAdminClient:()=>admin,createUserClient:()=>user,loadWebpCodec:async()=>{},sanitizeWebp:()=>{},
  createMediaHandler:deps=>{services=deps;return()=>{};},Deno:{serve(){}},GalleryUploadRejected:class extends Error{}};
 await vm.runInNewContext('(async()=>{'+stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,''))+'})()',context);
 return{events,files,current:()=>current,upload:()=>services.forUser('Bearer fixture').store({kind:'logo',id:business,actorId:owner},new Uint8Array([1,2]))};
}

test('successive logos use unique URLs and publish only after a successful upload',async()=>{
 const h=await harness();const first=await h.upload(),second=await h.upload();
 assert.notEqual(first,second);assert.equal(h.current(),second);
 for(const path of [first,second])assert.match(path,new RegExp('^'+business+'/logo-[0-9a-f-]{36}\\.webp$'));
 assert.equal(h.files.get(business+'/logo.webp'),'previous');
 assert.deepEqual(h.events.map(e=>e.phase),['upload','publish','upload','publish']);
 for(const publish of h.events.filter(e=>e.phase==='publish')){
  assert.equal(publish.table,'businesses');
  assert.deepEqual(Array.from(publish.filters,pair=>Array.from(pair)),[['id',business],['owner_id',owner]]);
 }
 assert.notEqual(businessLogoUrl(first,'https://fixture.supabase.co'),businessLogoUrl(second,'https://fixture.supabase.co'));
});
for(const failure of ['publishError','missing','uploadError','ambiguous']){
 test(`${failure}: keep the old logo and queue only the candidate for safe cleanup`,async()=>{
  const h=await harness(failure==='ambiguous'?{uploadError:true,ambiguousUpload:true}:{[failure]:true});
  await assert.rejects(h.upload());assert.equal(h.current(),business+'/logo.webp');
  const attempt=h.events.find(e=>e.phase==='upload');const cleanup=h.events.find(e=>e.phase==='cleanup');
  assert.equal(cleanup.name,'enqueue_owned_orphan_storage_delete');
  assert.equal(cleanup.args.p_bucket,'logos');assert.equal(cleanup.args.p_path,attempt.path);
  assert.notEqual(cleanup.args.p_path,h.current());assert.equal(h.files.get(h.current()),'previous');
  if(failure==='uploadError'||failure==='ambiguous')assert.equal(h.events.some(e=>e.phase==='publish'),false);
 });
}
