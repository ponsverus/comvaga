import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {buildStorageDeleteAlert} from '../../supabase/functions/monitor-protections/storage-alerts.ts';
const source=await readFile(new URL('../../supabase/functions/process-storage-delete-queue/index.ts',import.meta.url),'utf8');
const id='00000000-0000-4000-8000-000000000001';
const summary={processed:0,skipped:0,recorded:0,unconfirmed:0};
async function invoke({duplicate=false,processError=false,finishLost=false,authorized=true,body={}}={}){
 let handler;let processes=0;const calls=[];
 vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),{
  Deno:{env:{get:n=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-key',CRON_SECRET:'fixture-secret'})[n]},serve:f=>{handler=f;}},
  Response,AbortSignal,console:{log(){},error(){}},fetch,
  timingSafeTokenMatch:async()=>authorized,
  createClient:()=>({rpc:async(name,args)=>{
   calls.push({name,args});
   return{data:name==='begin_storage_worker_run'?(duplicate?null:{id,claim_token:'owned'}):!finishLost,error:null};
  }}),
  processStorageDeletes:async()=>{processes++;if(processError)throw new Error('private provider detail');return summary;},
 });
 const response=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture-secret'},body:JSON.stringify(body)}));
 return{response,calls,processes};
}
test('a durable worker run is acquired before any file processing and completed once',async()=>{
 const r=await invoke({body:{storage_worker_run_id:id}});assert.equal(r.response.status,200);assert.equal(r.processes,1);
 assert.equal(r.calls[0].name,'begin_storage_worker_run');assert.equal(r.calls[0].args.p_run_id,id);
 assert.equal(r.calls[1].name,'finish_storage_worker_run');assert.equal(r.calls[1].args.p_claim,'owned');assert.equal(r.calls[1].args.p_result,'completed');
});
test('a duplicate or unauthorized request cannot start another processing cycle',async()=>{
 const duplicate=await invoke({duplicate:true});assert.equal(duplicate.response.status,409);assert.equal(duplicate.processes,0);
 const rejected=await invoke({authorized:false});assert.equal(rejected.response.status,401);assert.equal(rejected.calls.length,0);
});
test('an unexpected processing error records only the safe failed outcome',async()=>{
 const r=await invoke({processError:true});assert.equal(r.response.status,500);assert.equal(r.calls[1].args.p_result,'failed');
 assert.doesNotMatch(JSON.stringify(r.calls),/private provider detail/);assert.doesNotMatch(await r.response.text(),/private provider detail/);
});
test('an unconfirmed finalization cannot return success',async()=>{
 const r=await invoke({finishLost:true});assert.equal(r.response.status,500);
});
test('invalid run identity is rejected before acquisition',async()=>{
 const r=await invoke({body:{storage_worker_run_id:'invalid'}});assert.equal(r.response.status,400);assert.equal(r.calls.length,0);
});
const file={rule_code:'storage_delete_unconfirmed',occurrence_id:id,evidence:{initial:{queue_id:id,bucket:'logos',uncertain_count:2}}};
const worker={rule_code:'storage_worker_unhealthy',occurrence_id:id,evidence:{initial:{bad_count:2,samples:[
 {run_id:id,at:'2026-12-28T10:00:00Z',reason:'http_rejected'},
 {run_id:id,at:'2026-12-28T10:15:00Z',reason:'worker_unconfirmed'},
]}}};
for(const item of [file,worker])test(`${item.rule_code} keeps an immutable, safe provider payload`,()=>{
 const email=buildStorageDeleteAlert(item);assert(email);assert.doesNotMatch(email.subject+email.text,/[çÇãÃõÕ~]/);
 assert.deepEqual(buildStorageDeleteAlert({...item,evidence:{...item.evidence,file_recovered_at:'later',recovery_dispatch_at:'later',latest_bad_count:100}}),email);
});
