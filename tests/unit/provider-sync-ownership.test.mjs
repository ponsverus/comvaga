import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';

const source=await readFile(new URL('../../supabase/functions/_shared/billing-provider-sync.ts',import.meta.url),'utf8');
function harness({start=true,reject=false,reconcile=false,throttled=false,environment=null}={}){
 const calls=[],requests=[];
 const item={id:'fixture-id',subscription_id:'fixture-id',provider_sync_status:'pending',provider_sync_operation:'apply_downgrade',
  provider_sync_provider_subscription_id:'fixture-provider',provider_sync_target_price_cents:600,
  provider_sync_target_plan_code:'professional'};
 const readEnvironment=name=>environment===null?'https://fixture.invalid':environment[name];
 const context={crypto,AbortSignal,Number,Response,console:{error(){}},Deno:{env:{get:readEnvironment}},requiredEnv:name=>requiredEnv(name,readEnvironment),
  fetch:async(url,options)=>{
   requests.push({url,options});
   if(throttled)return Response.json({}, {status:429,headers:{'RateLimit-Reset':'3600'}});
   if(reject&&options.method==='PUT')return Response.json({errors:[{message:'fixture error'}]},{status:500});
   return Response.json(reconcile?{id:'fixture-provider',status:'ACTIVE',value:6,externalReference:'comvaga-subscription:professional'}:{id:'fixture-provider'});
  }};
 vm.createContext(context);
 vm.runInContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'').replace(/^export /gm,''))+
  '\nthis.runImmediate=runImmediateSubscriptionProviderSync;this.runBatch=processPendingSubscriptionProviderSyncs;',context);
 const admin={rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='defer_subscription_provider_syncs')return{data:null,error:null};
  if(name==='claim_subscription_provider_syncs')return{data:throttled?[item,{...item,id:'later'}]:[item],error:null};
  if(name==='begin_subscription_provider_sync')return{data:{...item,started:start,provider_sync_locked_by:args.p_worker_id},error:null};
  if(name==='finish_subscription_provider_sync')return{data:{provider_sync_finished:true},error:null};
  if(name==='retry_subscription_provider_sync')return{data:{provider_sync_status:'retryable'},error:null};
  throw new Error(name);
 }};
 return{calls,requests,batch:()=>context.runBatch(admin,'fixture-worker-secret'),immediate:()=>context.runImmediate(admin,item,'fixture')};
}
test('provider sync reads normalized configuration through the shared helper',async()=>{
 const h=harness({environment:{ASAAS_BASE_URL:' \thttps://fixture.invalid/\n ',ASAAS_API_KEY:' fixture-key '}});
 await h.immediate();assert.equal(h.requests.length,1);
 assert.equal(h.requests[0].url,'https://fixture.invalid/subscriptions/fixture-provider');
 assert.equal(h.requests[0].options.headers.access_token,'fixture-key');
});
test('missing or blank required configuration prevents provider calls and preserves the error contract',async()=>{
 for(const name of ['ASAAS_API_KEY','ASAAS_BASE_URL'])for(const missing of [undefined,'',' \t\n']){
  const h=harness({environment:{ASAAS_BASE_URL:'https://fixture.invalid',ASAAS_API_KEY:'fixture-key',[name]:missing}});
  await h.immediate();assert.equal(h.requests.length,0);
  const retry=h.calls.find(x=>x.name==='retry_subscription_provider_sync');
  assert(retry.args.p_error.includes('missing_'+name.toLowerCase()));
 }
});
for(const mode of ['batch','immediate']){
 test(`${mode} skips external requests if the actual start was refused`,async()=>{
  const h=harness({start:false});await h[mode]();assert.equal(h.requests.length,0);
 });
 test(`${mode} carries the same owner through start and completion`,async()=>{
  const h=harness();await h[mode]();
  const started=h.calls.find(x=>x.name==='begin_subscription_provider_sync');
  const finished=h.calls.find(x=>x.name==='finish_subscription_provider_sync');
  assert.equal(finished.args.p_worker_id,started.args.p_worker_id);
  assert.equal(h.requests[0].options.method,'PUT');
 });
 test(`${mode} fences reconciliation of an uncertain provider update`,async()=>{
  const h=harness({reject:true,reconcile:true});await h[mode]();
  assert.equal(h.requests.length,2);
  assert.equal(h.calls.find(x=>x.name==='finish_subscription_provider_sync').args.p_worker_id,
   h.calls.find(x=>x.name==='begin_subscription_provider_sync').args.p_worker_id);
  assert.equal(h.calls.some(x=>x.name==='retry_subscription_provider_sync'),false);
 });
 test(`${mode} fences scheduling after a confirmed provider error`,async()=>{
  const h=harness({reject:true});await h[mode]();
  assert.equal(h.calls.find(x=>x.name==='retry_subscription_provider_sync').args.p_worker_id,
   h.calls.find(x=>x.name==='begin_subscription_provider_sync').args.p_worker_id);
 });
}

for(const mode of ['batch','immediate'])test(`${mode} honors provider pause and never starts later batch items`,async()=>{
 const h=harness({throttled:true});const result=await h[mode]();if(mode==='batch')assert.equal(result.paused,true);assert.equal(h.requests.length,1);
 const deferred=h.calls.find(x=>x.name==='defer_subscription_provider_syncs');assert.equal(deferred.args.p_retry_after_seconds,3610);
 assert.equal(h.calls.filter(x=>x.name==='begin_subscription_provider_sync').length,1);
 assert.equal(h.calls.find(x=>x.name==='retry_subscription_provider_sync').args.p_retry_after_seconds,3610);
});
