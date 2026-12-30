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
 const intents=new Map();
 const admin={storage:{from:bucket=>({upload:async(path,bytes,options)=>{
  events.push({phase:'upload',bucket,path,options});assert.equal(options.upsert,false);
  if(!uploadError||ambiguousUpload)files.set(path,bytes);
  return{error:uploadError?new Error('fixture-upload-error'):null};
 }})},rpc:async(name,args)=>{
  if(name==='reserve_media_publication') {
   assert.equal(args.p_actor,owner);assert.equal(args.p_target,business);assert.equal(args.p_bucket,'logos');
   const id=crypto.randomUUID();intents.set(id,{path:args.p_path,status:'uploading'});
   events.push({phase:'reserve',id,...args});return{data:id,error:null};
  }
  const intent=intents.get(args.p_id);assert(intent);assert.equal(args.p_actor,owner);
  if(name==='publish_media_publication') {
   events.push({phase:'publish',path:intent.path});
   if(publishError)return{error:new Error('fixture-publication-error'),data:null};
   if(missing)return{error:null,data:false};
   assert(files.has(intent.path));current=intent.path;intent.status='published';return{data:true,error:null};
  }
  assert.equal(name,'abandon_media_publication');events.push({phase:'cleanup',name,args,path:intent.path});
  if(intent.status!=='published')intent.status='abandoned';return{error:null};
 }};
 const user={};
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
 assert.deepEqual(h.events.map(e=>e.phase),['reserve','upload','publish','reserve','upload','publish']);
 for(const upload of h.events.filter(e=>e.phase==='upload')){
  const reserved=h.events.find(e=>e.phase==='reserve'&&e.p_path===upload.path);assert(reserved);
  assert(h.events.indexOf(reserved)<h.events.indexOf(upload));
 }
 assert.notEqual(businessLogoUrl(first,'https://fixture.supabase.co'),businessLogoUrl(second,'https://fixture.supabase.co'));
});
for(const failure of ['publishError','missing','uploadError','ambiguous']){
 test(`${failure}: keep the old logo and preserve the candidate intent for safe cleanup`,async()=>{
  const h=await harness(failure==='ambiguous'?{uploadError:true,ambiguousUpload:true}:{[failure]:true});
  await assert.rejects(h.upload());assert.equal(h.current(),business+'/logo.webp');
  const attempt=h.events.find(e=>e.phase==='upload');const cleanup=h.events.find(e=>e.phase==='cleanup');
  assert.equal(cleanup.name,'abandon_media_publication');
  assert.equal(cleanup.path,attempt.path);assert.equal(cleanup.args.p_actor,owner);
  assert.notEqual(cleanup.path,h.current());assert.equal(h.files.get(h.current()),'previous');
  if(failure==='uploadError'||failure==='ambiguous')assert.equal(h.events.some(e=>e.phase==='publish'),false);
 });
}
