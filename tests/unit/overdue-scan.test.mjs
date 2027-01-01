import { buildRoutineAlert } from '../../supabase/functions/monitor-protections/routine-alerts.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';
const root = new URL('../../supabase/functions/', import.meta.url);
const paths = ['_shared/retry-after.ts','_shared/asaas-charges.ts','_shared/asaas-subscription-state-core.ts','_shared/asaas-subscription-state.ts','process-billing-events/overdue-scan.ts'];
const source = (await Promise.all(paths.map(async p => stripTypeScriptTypes((await readFile(new URL(p,root),'utf8')).replace(/^import\s[\s\S]*?;\s*/gm,'')).replace(/^export /gm,'')))).join('\n');
function harness({ businesses=3, overdue=0, history=0, latency=2000, paidBeforeSuspend=false, lostPut=false, lostDelete=false, rejectedDelete=false, paused=false, pausedConfirm=false }={}) {
 let elapsed=0, cycle=null, claim=0, writes=[], checkpoints=[], releases=[];
 const rows=Array.from({length:businesses},(_,i)=>({business_id:'business-'+i,provider:'asaas',provider_subscription_id:'sub-'+i,provider_status:'ACTIVE',provider_sync_status:'synced',provider_status_revision:0}));
 const charges=new Map(rows.map((r,i)=>[r.provider_subscription_id,[
  ...Array.from({length:history},(_,n)=>({id:`history-${i}-${n}`,subscription:r.provider_subscription_id,status:'RECEIVED',dueDate:'2026-01-01',value:6})),
  ...(i<overdue?[{id:'old-a-'+i,status:'OVERDUE',dueDate:'2026-10-01'},{id:'old-b-'+i,status:'PENDING',dueDate:'2026-11-01'},{id:'future-'+i,status:'PENDING',dueDate:'2027-01-01'}]:[])
 ].map(c=>({...c,subscription:r.provider_subscription_id,value:6}))]));
 const states=new Map(rows.map(r=>[r.provider_subscription_id,'ACTIVE']));
 // Keep the simulated billing day between the overdue and future fixture dates.
 const fixedTime=Date.parse('2026-12-31T12:00:00Z');
 class FixtureDate extends Date {
  constructor(...args){super(...(args.length?args:[fixedTime]));}
  static now(){return fixedTime;}
 }
 const context={URL,URLSearchParams,Response,AbortSignal,Date:FixtureDate,Map,Set,Number,console:{error(){}},setTimeout:f=>{f();return 0;},
  Deno:{env:{get:()=> 'https://fixture.invalid'}},requiredEnv:name=>requiredEnv(name,()=> 'https://fixture.invalid'),
  fetch:async(url,options={})=>{
   elapsed+=latency;const u=new URL(url);const method=options.method||'GET';
   if(paused || (pausedConfirm && cycle?.work.phase==='confirm'))return new Response(null,{status:429,headers:{'Retry-After':'3600'}});
   if(u.pathname==='/payments') { const list=charges.get(u.searchParams.get('subscription')).filter(x=>x.status!=='DELETED');const off=Number(u.searchParams.get('offset'));return Response.json({data:list.slice(off,off+100),hasMore:list.length>off+100}); }
   if(u.pathname.startsWith('/payments/')) {
    const payment=[...charges.values()].flat().find(x=>x.id===decodeURIComponent(u.pathname.slice(10)));
    if(method==='DELETE') {writes.push('DELETE:'+payment.id);if(rejectedDelete){payment.status='RECEIVED';return new Response(null,{status:409});}payment.status='DELETED';if(lostDelete)throw new Error('lost response');return Response.json({deleted:true});}
    if(paidBeforeSuspend&&cycle.work.phase==='suspend'&&payment.id.startsWith('old-a'))payment.status='RECEIVED';
    return !payment||payment.status==='DELETED'?new Response(null,{status:404}):Response.json(payment);
   }
   const id=decodeURIComponent(u.pathname.split('/').at(-1));
   if(method==='PUT'){writes.push('PUT:'+id);states.set(id,'INACTIVE');if(lostPut)throw new Error('lost response');}
   return Response.json({id,status:states.get(id)});
  },
 };
 vm.createContext(context);vm.runInContext(source+'\nthis.process=processOverdueScan;',context);
 const admin={
  from(){let id;const q={select(){return q;},eq(_k,v){id=v;return q;},async maybeSingle(){return{data:rows.find(x=>x.business_id===id),error:null};}};return q;},
  async rpc(name,args){
   if(name==='claim_overdue_scan') {if(cycle?.status==='completed')return{data:null};cycle??={id:'cycle',status:'running',business_id:null,work:{},summary:{},step_failures:0};cycle.claim_token='claim-'+ ++claim;return{data:structuredClone(cycle)};}
   if(name==='checkpoint_overdue_scan') {
    assert.equal(args.p_claim,cycle.claim_token);cycle.work=structuredClone(args.p_work);cycle.summary=structuredClone(args.p_summary);cycle.step_failures=0;
    if(!cycle.business_id||args.p_advance){const next=cycle.business_id?rows.findIndex(x=>x.business_id===cycle.business_id)+1:0;const row=rows[next];
     if(row){cycle.business_id=row.business_id;cycle.provider_subscription_id=row.provider_subscription_id;cycle.work={phase:'scan',offset:0,overdue:[]};}
     else {cycle.status='completed';cycle.business_id=null;}}
    checkpoints.push(structuredClone(cycle));return{data:structuredClone(cycle)};
   }
   if(name==='release_overdue_scan'){assert.equal(args.p_claim,cycle.claim_token);releases.push(args);if(args.p_error)cycle.step_failures++;return{data:true};}
   if(name==='authorize_overdue_mutation')return{data:args.p_claim===cycle.claim_token};
   if(name==='reconcile_billing_charges')return{data:args.p_charges.length};
   if(name==='apply_asaas_subscription_state'){const row=rows.find(x=>x.business_id===args.p_business_id);assert.equal(args.p_expected_revision,row.provider_status_revision);row.provider_status=args.p_status;row.provider_status_revision++;return{data:{result:'applied'}};}
   if(name==='record_asaas_deleted_future_charge')return{data:{result:'recorded'}};
   throw new Error(name);
  },
 };
 return { writes,checkpoints,releases,rows,charges,get cycle(){return cycle;},
  async slice(){elapsed=0;return context.process(admin,'run',null,()=>elapsed);},
  async complete(){for(let i=0;i<200;i++){await this.slice();if(cycle.status==='completed')return cycle;}throw new Error('workflow did not finish');},
 };
}
test('small healthy review completes once without any provider write',async()=>{
 const h=harness();const c=await h.complete();assert.equal(c.summary.inspected,3);assert.equal(h.writes.length,0);assert.equal(h.releases.length,0);
});
test('long reviews checkpoint pages and businesses, finishing every business without duplicate mutations',async()=>{
 const h=harness({businesses:12,overdue:3,history:220,latency:5000});const c=await h.complete();
 assert.equal(c.summary.inspected,12);assert(h.releases.length>0);assert(h.checkpoints.some(c=>c.work.offset===200));
 assert.equal(h.writes.filter(x=>x.startsWith('PUT')).length,3);assert.equal(h.writes.filter(x=>x.startsWith('DELETE')).length,3);
 assert.equal(new Set(h.writes).size,h.writes.length);
});
test('a payment before suspension prevents the write after continuation',async()=>{
 const h=harness({businesses:1,overdue:1,paidBeforeSuspend:true});await h.complete();assert.deepEqual(h.writes,[]);
});
test('a lost suspension response is reconciled before any repeat mutation',async()=>{
 const h=harness({businesses:1,overdue:1,lostPut:true});await h.complete();assert.equal(h.writes.filter(x=>x.startsWith('PUT')).length,1);
});
test('a lost delete response is reconciled without a duplicate DELETE',async()=>{
 const h=harness({businesses:1,overdue:1,lostDelete:true});await h.complete();assert.equal(h.writes.filter(x=>x.startsWith('DELETE')).length,1);
});
test('a future charge paid during cleanup is preserved',async()=>{
 const h=harness({businesses:1,overdue:1,rejectedDelete:true});await h.complete();assert.equal(h.charges.get('sub-0').find(x=>x.id==='future-0').status,'RECEIVED');
});
test('provider Retry-After pauses the cycle without consuming a business failure',async()=>{
 const h=harness({businesses:1,paused:true});const result=await h.slice();assert.equal(result.status,'provider_paused');
 assert.equal(h.releases[0].p_retry_after,3600);assert.equal(h.releases[0].p_error,null);assert.equal(h.cycle.step_failures,0);
});

test('provider pause survives the subscription confirmation helper and repeated slices',async()=>{
 const h=harness({businesses:1,overdue:1,pausedConfirm:true});
 for(let i=0;i<4;i++) {
  let result;
  do {result=await h.slice();} while(result.status==='continued');
  assert.equal(result.status,'provider_paused');
  assert.equal(h.releases.at(-1).p_retry_after,3600);
  assert.equal(h.releases.at(-1).p_error,null);
  assert.equal(h.cycle.step_failures,0);
 }
 assert.equal(h.writes.filter(x=>x.startsWith('PUT')).length,1);
 assert.equal(h.writes.filter(x=>x.startsWith('DELETE')).length,0);
});

test('an empty eligible set is a completed cycle, not a failure',async()=>{
 const h=harness({businesses:0});const c=await h.complete();assert.equal(c.status,'completed');assert.equal(h.releases.length,0);
});
test('a business that becomes ineligible is skipped without touching its provider subscription',async()=>{
 const h=harness({businesses:1,overdue:1});h.rows[0].reactivation_request_id='new-request';await h.complete();assert.deepEqual(h.writes,[]);
});

test('daily-cycle notices distinguish the complete review from one successful slice',()=>{
 const item={rule_code:'billing_worker_unconfirmed',occurrence_id:'case',evidence:{source:'daily_overdue_cycle',cycle_id:'00000000-0000-4000-8000-000000000001',local_date:'2026-12-29',summary:{failed:0}}};
 const text=buildRoutineAlert(item);assert.match(text.text,/rodada inteira/);assert.doesNotMatch(text.subject+text.text,/[çÇãÃõÕ~]/);
 const failure=buildRoutineAlert({...item,evidence:{...item.evidence,summary:{failed:2}}});assert.match(failure.text,/Negocios com falha registrada: 2/);
 assert.deepEqual(buildRoutineAlert({...item,evidence:{...item.evidence,latest:{summary:{failed:99}}}}),text);
});
