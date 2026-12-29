import test from 'node:test';
import assert from 'node:assert/strict';
import { processStorageDeletes } from '../../supabase/functions/process-storage-delete-queue/processor.ts';
import { buildStorageDeleteAlert } from '../../supabase/functions/monitor-protections/storage-alerts.ts';
const run=async(fetcher,{finishLost=false,replaced=false}={})=>{
 let claimed=false;const calls=[];let currentVersion='old-version';
 const result=await processStorageDeletes({url:'https://fixture.invalid',key:'fixture-key',secret:'fixture-secret',fetcher:async(url,options)=>{
  assert.equal(url,'https://fixture.invalid/storage/v1/object/logos');
  const prefix=JSON.parse(options.body).prefixes[0];assert.deepEqual(prefix,{path:'owner/logo.webp',versionId:'old-version'});
  if(replaced)currentVersion='replacement';
  return fetcher(prefix,options,()=>currentVersion);
 },rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='claim_storage_delete'){if(claimed)return null;claimed=true;return{id:'item',claim_token:'lease'};}
  if(name==='begin_storage_delete')return{ready:true,bucket:'logos',path:'owner/logo.webp',version:currentVersion};
  if(finishLost)throw new Error('lost response');return true;
 }});
 return{result,calls,currentVersion};
};
test('confirmed HTTP error is recorded separately from network uncertainty',async()=>{
 for(const status of [400,401,403,500,503]){
  const {calls}=await run(async()=>new Response('provider body must not be persisted',{status}));
  const finish=calls.find(x=>x.name==='finish_storage_delete');assert.equal(finish.args.p_outcome,'http_error');assert.equal(finish.args.p_http_status,status);
  assert.doesNotMatch(JSON.stringify(finish),/provider body/);
 }
 const {calls}=await run(async()=>{throw new DOMException('timeout','TimeoutError');});
 assert.equal(calls.find(x=>x.name==='finish_storage_delete').args.p_outcome,'uncertain');
});
test('exact version remains frozen if a new logo replaces the path during the request',async()=>{
 const {currentVersion}=await run(async(prefix,_options,current)=>{
  assert.notEqual(prefix.versionId,current());return Response.json([]);
 },{replaced:true});assert.equal(currentVersion,'replacement');
});
test('unknown finish commit is left for lease reconciliation without a second deletion in the run',async()=>{
 let sends=0;const {result}=await run(async()=>{sends++;return Response.json([]);},{finishLost:true});
 assert.equal(sends,1);assert.equal(result.unconfirmed,1);
});
test('request has an explicit abort deadline and never exposes provider errors to the public result',async()=>{
 const {result}=await run(async(_p,options)=>{assert(options.signal instanceof AbortSignal);return new Response('sensitive detail',{status:500});});
 assert.doesNotMatch(JSON.stringify(result),/sensitive detail/);
});
test('central Storage email describes two proven failures without cedilla or tilde words',()=>{
 const item={rule_code:'storage_delete_failed',occurrence_id:'case',evidence:{queue_id:'00000000-0000-4000-8000-000000000001',bucket:'logos',failures:[{at:'2026-12-28T10:00:00Z',http_status:403},{at:'2026-12-28T10:15:00Z',http_status:500}]}};
 const email=buildStorageDeleteAlert(item);assert.doesNotMatch(email.subject+email.text,/[çÇãÃõÕ~]/);
 assert.match(email.text,/duas tentativas/);assert.equal(buildStorageDeleteAlert({...item,rule_code:'other'}),null);
 assert.throws(()=>buildStorageDeleteAlert({...item,evidence:{...item.evidence,failures:[]}}));
});

test('Storage 429 defers the item for Retry-After and ends the batch',async()=>{
 const {calls}=await run(async()=>new Response(null,{status:429,headers:{'Retry-After':'1800'}}));
 const finish=calls.find(x=>x.name==='finish_storage_delete');
 assert.equal(finish.args.p_outcome,'deferred');assert.equal(finish.args.p_retry_after_seconds,1800);
 assert.equal(calls.filter(x=>x.name==='claim_storage_delete').length,1);
});
test('provider-pause notice preserves the distinction from proven deletion failures',()=>{
 const email=buildStorageDeleteAlert({rule_code:'storage_provider_throttled',occurrence_id:'case',evidence:{queue_id:'00000000-0000-4000-8000-000000000001',bucket:'logos',pauses:[{http_status:429},{http_status:429}]}});
 assert.match(email.text,/limite temporario/);assert.doesNotMatch(email.subject+email.text,/[çÇãÃõÕ~]/);
});
