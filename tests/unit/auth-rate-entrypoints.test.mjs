import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {trustedVisitorIp,authIpForwarding} from '../../supabase/functions/_shared/auth-ip-forwarding.ts';

const sources={};
for(const slug of ['sign-in','signup']){
 sources[slug]=[];
 for(const file of ['handler.ts','index.ts']){
  const raw=await readFile(new URL(`../../supabase/functions/${slug}/${file}`,import.meta.url),'utf8');
  sources[slug].push(stripTypeScriptTypes(raw.replace(/^import\s[\s\S]*?;\s*/gm,'')).replace(/^export /gm,''));
 }
}
function harness(slug,reservation,error=null,{created=false,originError=null}={}){
 let handler;const authCalls=[];const tasks=[];const reservations=[];
 const context={Request,Response,Headers,TextDecoder,TextEncoder,Uint8Array,crypto,trustedVisitorIp,authIpForwarding,
  console:{error(){},warn(){}},getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status}),
  Deno:{env:{get:()=>JSON.stringify({default:'sb_secret_fixture_only'})},serve:fn=>{handler=fn;}},
  EdgeRuntime:{waitUntil:task=>tasks.push(task)},getSupabaseUrl:()=> 'https://fixture.invalid',
  createAdminClient:()=>({rpc:async(name,args)=>{reservations.push({name,args});
   if(name==='record_signup_confirmation_origin')return{data:!originError,error:originError};
   if(name==='dispatch_signup_confirmations')return{data:1,error:null};
   return{data:reservation,error};},
   auth:{admin:{createUser:async details=>{authCalls.push(details);return created?{data:{user:{id:'fixture-user'}},error:null}:{error:{code:'email_exists'}};}}}}),
  createClient:()=>({auth:{signInWithPassword:async details=>{authCalls.push(details);return{data:{session:null},error:{code:'invalid_credentials',status:400}};}}}),
 };
 vm.createContext(context);vm.runInContext(sources[slug].join('\n'),context);
 return{authCalls,reservations,tasks,request:async(accountType='client')=>{
  const body=slug==='sign-in'?{identifier:'@fixture',password:'fixture-password'}:
   {accountType,email:'fixture@invalid.example',name:'Fixture',password:'fixture-password',username:'fixture',selectedPlan:'professional'};
  return handler(new Request('https://fixture.invalid',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'203.0.113.10'},body:JSON.stringify(body)}));
 }};
}
for(const type of ['client','professional','partner']){
 test(`${type}: new signup records origin before dispatch without exposing it in account metadata`,async()=>{
  const h=harness('signup','reserved',null,{created:true});assert.equal((await h.request(type)).status,202);
  await Promise.all(h.tasks);
  assert.deepEqual(h.reservations.map(x=>x.name),['reserve_username_signup','record_signup_confirmation_origin','dispatch_signup_confirmations']);
  assert.equal(h.reservations[1].args.p_ip,'203.0.113.10');
  assert.equal(h.reservations[1].args.p_user_id,'fixture-user');
  assert(!JSON.stringify(h.authCalls).includes('203.0.113.10'));
 });
}
test('interrupted origin recording leaves durable recovery in charge and duplicate signup never changes origin',async()=>{
 const interrupted=harness('signup','reserved',null,{created:true,originError:{code:'fixture-network'}});
 assert.equal((await interrupted.request()).status,202);await Promise.all(interrupted.tasks);
 assert.deepEqual(interrupted.reservations.map(x=>x.name),['reserve_username_signup','record_signup_confirmation_origin']);
 const duplicate=harness('signup','reserved');await duplicate.request();await Promise.all(duplicate.tasks);
 assert.deepEqual(duplicate.reservations.map(x=>x.name),['reserve_username_signup']);
});

test('sign-in blocks a denied database decision before calling native Auth',async()=>{
 const h=harness('sign-in',{allowed:false});const response=await h.request();
 assert.equal(response.status,429);assert.deepEqual(await response.json(),{error:'rate_limit_exceeded'});
 assert.equal(h.authCalls.length,0);assert.equal(h.reservations[0].name,'reserve_identifier_login');
});
test('sign-in accepts both admitted and pre-migration responses during rollout',async()=>{
 for(const reservation of [{allowed:true,email:'fixture@invalid.example',ip:'203.0.113.10'},
  {email:'fixture@invalid.example',ip:'203.0.113.10'}]){
  const h=harness('sign-in',reservation);const response=await h.request();
  assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_credentials'});
  assert.equal(h.authCalls.length,1);
 }
});
test('sign-in rejects malformed decisions and retains legacy rate-error handling',async()=>{
 for(const [reservation,error,status] of [[{allowed:'false',email:null},null,503],
  [{allowed:true},null,503],[null,{code:'RATE_LIMIT_EXCEEDED'},429],[null,{code:'INTERNAL'},503]]){
  const h=harness('sign-in',reservation,error);assert.equal((await h.request()).status,status);assert.equal(h.authCalls.length,0);
 }
});
for(const type of ['client','professional','partner']){
 test(`${type}: signup quota denial remains 429 and never starts account creation`,async()=>{
  const h=harness('signup','rate_limit_exceeded');const response=await h.request(type);
  assert.equal(response.status,429);assert.deepEqual(await response.json(),{error:'rate_limit_exceeded'});
  assert.equal(h.authCalls.length,0);assert.equal(h.tasks.length,0);assert.equal(h.reservations[0].name,'reserve_username_signup');
 });
 test(`${type}: signup admission, cooldown and username outcomes remain distinct`,async()=>{
  for(const [decision,status,calls] of [['reserved',202,1],['cooldown',202,0],['username_taken',409,0],['username_invalid',400,0]]){
   const h=harness('signup',decision);assert.equal((await h.request(type)).status,status);
   await Promise.all(h.tasks);assert.equal(h.authCalls.length,calls);
  }
 });
}
