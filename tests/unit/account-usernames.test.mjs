import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { isValidUsername, normalizeUsername } from '../../src/shared/lib/username.js';
import { trustedVisitorIp } from '../../supabase/functions/_shared/auth-ip-forwarding.ts';

test('username contract accepts canonical names and rejects ambiguous or reserved input', () => {
  assert.equal(normalizeUsername(' @Manu.Alves '), 'manu.alves');
  for (const name of ['abc','_abc','abc_','ana.silva','abc123','a'.repeat(30)]) assert.equal(isValidUsername(name),true,name);
  for (const name of ['', 'a','ab','Admin','admin','comvaga','a b','a-b','ábcd','.abc','abc.','a..b','a'.repeat(31),'abc\ufeff']) assert.equal(isValidUsername(name),false,name);
});
const signinSource = stripTypeScriptTypes((await readFile(new URL('../../supabase/functions/sign-in/handler.ts',import.meta.url),'utf8')).replace(/^import\s[\s\S]*?;\s*/gm,'').replace('export function','function'));
function handler(services) {
  return vm.runInNewContext(`${signinSource}\ncreateSignInHandler(services)`,{
    services,Response,TextDecoder,Uint8Array,crypto,console:{error(){},warn(){}},getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status}),
  });
}
const request=(body,method='POST')=>new Request('https://fixture.invalid',{method,headers:{'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
test('sign-in returns the same public failure for missing accounts and incorrect passwords',async()=>{
  for(const email of [null,'private@example.test']) {
    let calls=0;
    const run=handler({reserve:async()=>({email}),authenticate:async()=>{calls++;return {data:{session:null},error:{code:'invalid_credentials',status:400}};}});
    const response=await run(request({identifier:'@someone',password:'incorrect-password'}));
    assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_credentials'});assert.equal(calls,1);
  }
});
test('sign-in exposes tokens only after authentication, never the resolved email',async()=>{
  const run=handler({reserve:async identifier=>{assert.equal(identifier,'@ana');return {email:'private@example.test',ip:'203.0.113.7'};},authenticate:async(email,password,ip)=>{assert.equal(ip,'203.0.113.7');assert.equal(email,'private@example.test');assert.equal(password,'correct-password');return {data:{session:{access_token:'fixture-access',refresh_token:'fixture-refresh'}},error:null};}});
  const response=await run(request({identifier:' @ANA ',password:'correct-password'}));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{access_token:'fixture-access',refresh_token:'fixture-refresh'});
});
test('sign-in handles unconfirmed email, provider failures and rate limits without internal details',async()=>{
  for(const [error,status,code] of [[{code:'email_not_confirmed',status:400},400,'email_not_confirmed'],[{status:429},429,'rate_limit_exceeded'],[{status:500,message:'private detail'},503,'login_unavailable'],[{code:'captcha_failed',status:400},503,'login_unavailable']]) {
    const run=handler({reserve:async()=>({email:'private@example.test'}),authenticate:async()=>({data:{},error})});
    const response=await run(request({identifier:'ana',password:'password'}));assert.equal(response.status,status);assert.deepEqual(await response.json(),{error:code});
  }
});
test('sign-in does not call Auth when the budget is exhausted and bounds its request body',async()=>{
  let calls=0;
  const run=handler({reserve:async()=>{throw {code:'RATE_LIMIT_EXCEEDED'};},authenticate:async()=>{calls++;}});
  const limited=await run(request({identifier:'ana',password:'password'}));assert.equal(limited.status,429);assert.equal(calls,0);
  assert.equal((await run(request({identifier:'ana',password:'x'.repeat(5000)}))).status,400);
  assert.equal((await run(request(null,'GET'))).status,405);
  assert.equal((await run(request(null,'OPTIONS'))).status,204);
});
const signupSource = stripTypeScriptTypes((await readFile(new URL('../../supabase/functions/signup/handler.ts',import.meta.url),'utf8')).replace(/^import\s[\s\S]*?;\s*/gm,'').replace('export function','function'));
test('signup passes a normalized username to reservation and processing, and never processes an occupied name',async()=>{
  for(const outcome of ['reserved','username_taken','username_invalid']) {
    const processed=[];
    const run=vm.runInNewContext(`${signupSource}\ncreateSignupHandler(services)`,{Response,TextDecoder,TextEncoder,Uint8Array,console,trustedVisitorIp, getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status}),services:{reserve:async(_email,_ip,username)=>{assert.equal(username,'ana.silva');return outcome;},process:async details=>processed.push(details),waitUntil:()=>{}}});
    const response=await run(request({accountType:'client',email:'ana@example.test',name:'Ana Silva',password:'password',username:'@ANA.SILVA'}));
    assert.equal(response.status,outcome==='reserved'?202:outcome==='username_taken'?409:400);
    assert.equal(processed.length,outcome==='reserved'?1:0);
    if(processed.length)assert.equal(processed[0].username,'ana.silva');
  }
});
