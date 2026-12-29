import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { trustedVisitorIp, authIpForwarding } from '../../supabase/functions/_shared/auth-ip-forwarding.ts';

const secretKeys=JSON.stringify({default:'sb_secret_fixture-only'});
test('Auth forwarding uses only an ingress address, never caller forwarding headers or body',()=>{
 for(const ip of ['192.0.2.3','2001:db8::1','::ffff:192.0.2.3']) {
  const req=new Request('https://fixture.invalid',{method:'POST',headers:{'cf-connecting-ip':ip,'x-forwarded-for':'198.51.100.8','sb-forwarded-for':'198.51.100.9'},body:JSON.stringify({ip:'198.51.100.10'})});
  assert.equal(trustedVisitorIp(req),ip);
  assert.deepEqual(authIpForwarding(ip,secretKeys),{key:'sb_secret_fixture-only',headers:{'sb-forwarded-for':ip}});
 }
 for(const ip of ['', 'unknown','192.0.2.1, 192.0.2.2','192.0.2.1/24','192.0.2.1:80']) {
  assert.equal(trustedVisitorIp(new Request('https://fixture.invalid',{headers:{'cf-connecting-ip':ip,'x-forwarded-for':'198.51.100.8'}})),null);
 }
 assert.deepEqual(authIpForwarding(null,secretKeys).headers,{});
});
test('Auth forwarding fails closed without a supported secret or with an invalid stored address',()=>{
 for(const keys of [undefined,'invalid','{}',JSON.stringify({default:'legacy-service-role'}),JSON.stringify({default:{}})]) {
  assert.throws(()=>authIpForwarding('192.0.2.1',keys),/auth_forwarding_unavailable/);
 }
 assert.throws(()=>authIpForwarding('unknown',secretKeys),/invalid_auth_forwarding_ip/);
});

const handlerSource=stripTypeScriptTypes((await readFile(new URL('../../supabase/functions/signup/handler.ts',import.meta.url),'utf8')).replace(/^import\s[\s\S]*?;\s*/gm,'').replace('export function','function'));
test('signup preserves one trusted address between reservation and background processing',async()=>{
 for(const ip of ['203.0.113.4',null]) {
  let task;let processed=false;
  const services={reserve:async(_email,origin)=>{assert.equal(origin,ip);return'reserved';},
   process:async(details,origin)=>{processed=true;assert.equal(origin,ip);assert.equal('ip' in details,false);},waitUntil:p=>{task=p;}};
  const run=vm.runInNewContext(handlerSource+'\ncreateSignupHandler(services)',{services,trustedVisitorIp,Response,TextDecoder,TextEncoder,console:{warn(){},error(){}},getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status})});
  const response=await run(new Request('https://fixture.invalid',{method:'POST',headers:ip?{'cf-connecting-ip':ip}:{'x-forwarded-for':'198.51.100.8'},
   body:JSON.stringify({accountType:'client',name:'Fixture',email:'fixture@example.test',password:'password',ip:'198.51.100.10',request_ip:'198.51.100.11'})}));
  assert.equal(response.status,202);await task;assert(processed);assert.deepEqual(await response.json(),{accepted:true});
 }
});

const workerEntry=stripTypeScriptTypes((await readFile(new URL('../../supabase/functions/process-signup-confirmations/index.ts',import.meta.url),'utf8')).replace(/^import\s[\s\S]*?;\s*/gm,''));
test('worker creates isolated secret-key clients for stored visitor origins and preserves legacy fallback',async()=>{
 const clients=[];const calls=[];let handler;
 vm.runInNewContext(workerEntry,{Response,AbortSignal,fetch,console,authIpForwarding,
  Deno:{serve:fn=>{handler=fn;},env:{get:name=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-admin-key',SUPABASE_SECRET_KEYS:secretKeys}[name]||'fixture')}},
  createClient:(url,key,options)=>{clients.push({url,key,options});return{auth:{resend:async args=>{calls.push({key,args});return{error:null};}}};},
  processSignupConfirmations:async(_admin,_secret,options)=>{
   for(const ip of ['192.0.2.71','2001:db8::72',null])await options.prepareConfirmation('fixture@example.test',ip);
   return{accepted:3,failed:0};
  },
 });
 const response=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{'x-signup-worker-secret':'fixture-worker','cf-connecting-ip':'198.51.100.99','sb-forwarded-for':'198.51.100.98'}}));
 assert.equal(response.status,200);assert.equal(clients.length,3);
 assert.equal(clients[0].options.global.headers,undefined);
 assert.deepEqual(Object.keys(clients[1].options.global.headers),['sb-forwarded-for']);
 assert.equal(clients[1].options.global.headers['sb-forwarded-for'],'192.0.2.71');
 assert.equal(clients[2].options.global.headers['sb-forwarded-for'],'2001:db8::72');
 assert.equal(calls[0].key,'sb_secret_fixture-only');assert.equal(calls[1].key,'sb_secret_fixture-only');
 assert.equal(calls[2].key,'fixture-admin-key');
 for(const call of calls)assert.equal(call.args.options.emailRedirectTo,'https://comvaga.com.br/login');
});
