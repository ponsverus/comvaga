import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const raw=await readFile(new URL('../../supabase/functions/process-billing-events/reconciliation.ts',import.meta.url),'utf8');
const source=stripTypeScriptTypes(raw.slice(raw.indexOf('function providerRetryDelay'),raw.indexOf('async function recordPendingReturn'))+'\n'+raw.slice(raw.indexOf('export async function processBillingReconciliation')).replace('export ',''));
function harness({count=1000,pause=false}={}){
 let elapsed=0,token=0,calls=0;
 const jobs=Array.from({length:count},(_,i)=>({business_id:'business-'+i,phase:0,next:0,failures:0}));
 const releases=[];
 const perform=async(_admin,id)=>{assert.match(id,/^business-/);elapsed+=1500;calls++;if(pause){const e=new Error('provider pause');e.retryAfterSeconds=3600;throw e;}};
 const admin={from(){const q={select(){return q;},eq(){return q;},async maybeSingle(){return{data:{provider:'asaas',provider_subscription_id:'sub',provider_status:'ACTIVE'}};}};return q;}};
 const control={async rpc(name,args){
  if(name==='claim_billing_reconciliation') {const j=jobs.find(x=>x.next<=token&&x.phase<4);return{data:j?{...j,claim_token:String(++token)}:null};}
  assert.equal(name,'finish_billing_reconciliation_phase');releases.push(args);
  const j=jobs.find(x=>x.business_id===args.p_business);
  if(args.p_retry_after!==null) {j.next=Infinity;if(args.p_error)j.failures++;}
  else {j.phase++;j.next=token;}
  return{data:true};
 }};
 const ctx={Date,console,fetch:()=>{},AsaasObservationUnavailable:class extends Error{},processBillingReconciliation:null,errorMessage:e=>e.message,
  reconcilePaidUpgradeCheckouts:perform,reconcileDuePlanDowngrades:perform,reconcilePendingOwnerBillingActions:perform,
  reconcileAsaasSubscriptionState:async()=>{elapsed+=1500;calls++;return'ACTIVE';}};
 vm.createContext(ctx);vm.runInContext(source+'\nthis.processBillingReconciliation=processBillingReconciliation;',ctx);
 return{jobs,releases,get calls(){return calls;},async slice(){elapsed=0;return ctx.processBillingReconciliation(admin,control,new AbortController().signal,()=>elapsed);}};
}
test('1000 businesses progress across bounded invocations without the former five-per-hour ceiling',async()=>{
 const h=harness();let runs=0;
 while(h.jobs.some(j=>j.phase<4)&&runs<200){const r=await h.slice();assert(r.phases<=30);runs++;}
 assert(h.jobs.every(j=>j.phase===4));assert.equal(h.calls,4000);assert(runs<200);
});
test('provider wait preserves phase and never consumes a confirmed failure',async()=>{
 const h=harness({count:1,pause:true});const r=await h.slice();assert.equal(r.deferred,1);
 assert.equal(h.jobs[0].phase,0);assert.equal(h.jobs[0].failures,0);
 assert.equal(h.releases[0].p_error,null);assert.equal(h.releases[0].p_retry_after,3600);
});
