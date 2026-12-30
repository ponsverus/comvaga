import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const source=stripTypeScriptTypes((await readFile(new URL('../../supabase/functions/_shared/asaas-background.ts',import.meta.url),'utf8')).replace(/^import[^;]+;\s*/m,'').replace('export ',''));
function harness(result,abortDuringReservation=false) {
 let reserved=0,sent=0;const controller=new AbortController();
 const ctx={fetch:async()=>{sent++;return Response.json({ok:true});}};
 vm.createContext(ctx);vm.runInContext(source+';this.create=createBackgroundAsaasFetch;',ctx);
 const request=ctx.create({rpc:async name=>{assert.equal(name,'reserve_asaas_background_call');reserved++;if(abortDuringReservation)controller.abort();return{data:result,error:null};}});
 return{controller,get reserved(){return reserved;},get sent(){return sent;},run:()=>request('https://fixture.invalid',{signal:controller.signal})};
}
test('one admission reservation precedes each background provider request',async()=>{
 const h=harness({allowed:true});await h.run();assert.equal(h.reserved,1);assert.equal(h.sent,1);
});
test('a budget refusal carries its delay and makes no provider request',async()=>{
 const h=harness({allowed:false,retry_after:3600});await assert.rejects(h.run(),e=>e.retryAfterSeconds===3600);
 assert.equal(h.reserved,1);assert.equal(h.sent,0);
});
test('an expired invocation neither reserves nor contacts the provider',async()=>{
 const h=harness({allowed:true});h.controller.abort();await assert.rejects(h.run());assert.equal(h.reserved,0);assert.equal(h.sent,0);
});
test('cancellation during admission never starts the HTTP request',async()=>{
 const h=harness({allowed:true},true);await assert.rejects(h.run());assert.equal(h.reserved,1);assert.equal(h.sent,0);
});

test('malformed admission is a real failure rather than an invented provider wait',async()=>{
 const h=harness(null);await assert.rejects(h.run(),e=>e.message==='asaas_background_admission_invalid'&&e.retryAfterSeconds===undefined);assert.equal(h.sent,0);
});
