// Disposable native Auth integration. The real signed hook runs the Edge handler;
// every OneSignal request is intercepted locally and no real email is sent.
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createPostgresClient } from './notification-test-client.mjs';
import { processSignupConfirmations } from '../../supabase/functions/process-signup-confirmations/processor.ts';
import { buildMessages, uuidFromText } from '../../supabase/functions/auth-email/messages.ts';
import { authEmailLogRow } from '../../supabase/functions/_shared/auth-email-log.ts';
import { sendOneSignalEmail, OneSignalEmailError } from '../../supabase/functions/_shared/onesignal-email.ts';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';
import { trimmedString } from '../../supabase/functions/_shared/text.ts';

const base=process.env.TEST_AUTH_URL;
if(!base||!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local TEST_AUTH_URL required');
const db=createPostgresClient('comvaga_signup_test');
let fixture=await readFile(new URL('./fixtures/signup-confirmations.sql',import.meta.url),'utf8');
fixture=fixture.replace('CREATE SCHEMA auth;','').replace(/CREATE TABLE auth\.users\([\s\S]*?confirmation_sent_at timestamptz\);/,'');
await db.exec(fixture);
await db.exec(await readFile(new URL('../../supabase/migrations/20261227185454_signup_confirmation_outbox.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261229171858_preserve_signup_auth_origin.sql',import.meta.url),'utf8'));
await db.exec('CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user()');
const secret='fixture-only-local-jwt-secret-at-least-32-bytes';
const part=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const signing=part({alg:'HS256',typ:'JWT'})+'.'+part({role:'service_role',exp:Math.floor(Date.now()/1000)+3600});
const jwt=signing+'.'+createHmac('sha256',secret).update(signing).digest('base64url');
async function native(path,body){
 const r=await fetch(base+path,{method:'POST',headers:{authorization:'Bearer '+jwt,'content-type':'application/json'},
 body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const data=await r.json();
 if(path==='/admin/users'&&r.status===200&&body.app_metadata?.comvaga_signup_confirmation) {
  await db.query('SELECT public.record_signup_confirmation_origin($1,$2)',[data.id,'192.0.2.15']);
 }
 return{status:r.status,data};
}
const sends=[];let loseResponse=false;const providerIds=new Map();
const provider=async(_url,init)=>{
 const body=JSON.parse(init.body);sends.push(body);
 if(!providerIds.has(body.idempotency_key))providerIds.set(body.idempotency_key,crypto.randomUUID());
 if(loseResponse){loseResponse=false;throw Error('fixture uncertain response');}
 return Response.json({id:providerIds.get(body.idempotency_key)});
};
const admin={
 async rpc(name,args){
  try{
   const names=Object.keys(args),values=names.map(k=>typeof args[k]==='object'&&args[k]!==null?JSON.stringify(args[k]):args[k]);
   const sql=`SELECT public.${name}(${names.map((k,i)=>k+'=> $'+(i+1)).join(',')}) AS result`;
   return{data:(await db.query(sql,values)).rows[0].result,error:null};
  }catch(error){return{data:null,error:{message:error.message}};}
 },
 auth:{async resend(args){
  const r=await native('/resend',{type:args.type,email:args.email});
  return{error:r.status===200?null:r.data};
 }},
 from(table){assert.equal(table,'auth_email_logs');return{async insert(row){
  try{
   const keys=Object.keys(row);
   await db.query(`INSERT INTO public.auth_email_logs(${keys.join(',')}) VALUES(${keys.map((_k,i)=>'$'+(i+1)).join(',')})`,
    keys.map(k=>typeof row[k]==='object'&&row[k]!==null?JSON.stringify(row[k]):row[k]));
   return{error:null};
  }catch(error){return{error};}
 }};},
};
class Webhook{
 verify(body,headers){
  const data=headers['webhook-id']+'.'+headers['webhook-timestamp']+'.'+body;
  const expected=createHmac('sha256',Buffer.from('fixture-signing-secret')).update(data).digest();
  assert(headers['webhook-signature'].split(' ').some(s=>{
   const b=Buffer.from(s.split(',')[1]||'','base64');return b.length===expected.length&&timingSafeEqual(b,expected);
  }));
  return JSON.parse(body);
 }
}
let handler;
const source=await readFile(new URL('../../supabase/functions/auth-email/index.ts',import.meta.url),'utf8');
const readEnvironment=n=>n==='SUPABASE_URL'?base:'fixture';
vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),{
 buildMessages,uuidFromText,authEmailLogRow,Webhook,OneSignalEmailError,trimmedString,requiredEnv:name=>requiredEnv(name,readEnvironment),createClient:()=>admin,
 Deno:{env:{get:readEnvironment},serve:fn=>{handler=fn;}},
 Request,Response,URL,Headers,Date,Intl,TextEncoder,crypto,console,
 getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status}),
 sendOneSignalEmail:(message,options)=>sendOneSignalEmail(message,options,provider),
});
const server=http.createServer(async(req,res)=>{
 try{
  let body='';for await(const chunk of req)body+=chunk;
  const reply=await handler(new Request('http://localhost/hook',{method:'POST',headers:req.headers,body}));
  res.writeHead(reply.status,{'content-type':'application/json'});res.end(await reply.text());
 }catch(error){console.error('Native fixture hook failed:',error.message);res.writeHead(500);res.end('{}');}
});
await new Promise(r=>server.listen(11026,'0.0.0.0',r));
const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const run=()=>processSignupConfirmations(admin,'fixture-worker',{appId:'fixture-app',apiKey:'fixture-secret',fetcher:provider});
try{
 const password='Fixture-password-123',email='pipeline-'+Date.now()+'@invalid.example';
 const r=await native('/admin/users',{email,password,email_confirm:false,
  user_metadata:{type:'client',name:'Fixture'},app_metadata:{comvaga_signup_confirmation:true}});
 assert.equal(r.status,200,JSON.stringify(r));const user=r.data.id;
 const hash=await scalar('SELECT encrypted_password FROM auth.users WHERE id=$1',[user]);
 const duplicate=await native('/admin/users',{email,password:'Different-fixture-password-123',email_confirm:false,
  user_metadata:{type:'client',name:'Different'},app_metadata:{comvaga_signup_confirmation:true}});
 assert.notEqual(duplicate.status,200);
 assert.equal(await scalar('SELECT count(*)::int FROM auth.users WHERE email=$1',[email]),1);
 assert.equal(await scalar('SELECT encrypted_password FROM auth.users WHERE id=$1',[user]),hash);
 console.log('PASS native pipeline: repeated signup preserves the existing account and password');

 const jobCount=await scalar('SELECT count(*)::int FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[user]);
 assert.equal(jobCount,1,JSON.stringify({jobCount,appMetadata:r.data.app_metadata,profile:await db.query('SELECT onboarding_status FROM public.users WHERE id=$1',[user])}));
 const result=await run();assert.equal(result.accepted,1);assert.equal(sends.length,1);
 assert.equal(await scalar('SELECT encrypted_password FROM auth.users WHERE id=$1',[user]),hash);
 assert.equal(await scalar('SELECT status FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[user]),'accepted');
 assert.equal(await scalar('SELECT message FROM private.signup_confirmation_jobs WHERE auth_user_id=$1',[user]),null);
 console.log('PASS native pipeline: real resend, signed hook, private capture, committed-token check, acceptance and original password');
 const token=await scalar('SELECT confirmation_token FROM auth.users WHERE id=$1',[user]);
 const verified=await native('/verify',{type:'signup',token_hash:token});assert.equal(verified.status,200,JSON.stringify(verified));
 console.log('PASS native pipeline: the native link confirms the original account');

 const r2=await native('/admin/users',{email:'pipeline-lost-'+Date.now()+'@invalid.example',password,email_confirm:false,
  user_metadata:{type:'client',name:'Fixture'},app_metadata:{comvaga_signup_confirmation:true}});
 assert.equal(r2.status,200);const u2=r2.data.id;loseResponse=true;
 assert.equal((await run()).failed,1);const first=sends.at(-1);
 const originalToken=await scalar('SELECT confirmation_token FROM auth.users WHERE id=$1',[u2]);
 await db.query("UPDATE private.signup_confirmation_jobs SET next_attempt_at=now()-interval '1 second' WHERE auth_user_id=$1",[u2]);
 assert.equal((await run()).accepted,1);assert.deepEqual(sends.at(-1),first);
 assert.equal(await scalar('SELECT confirmation_token FROM auth.users WHERE id=$1',[u2]),originalToken);
 console.log('PASS native pipeline: lost response reuses exact content and key, without replacing the token');

 const r3=await native('/admin/users',{email:'pipeline-delete-'+Date.now()+'@invalid.example',password,email_confirm:false,
  user_metadata:{type:'client',name:'Fixture'},app_metadata:{comvaga_signup_confirmation:true}});
 assert.equal(r3.status,200);const email3=r3.data.email;
 await fetch(base+'/admin/users/'+r3.data.id,{method:'DELETE',headers:{authorization:'Bearer '+jwt},signal:AbortSignal.timeout(15000)});
 const before=sends.length;assert.deepEqual(await run(),{accepted:0,failed:0});assert.equal(sends.length,before);
 const resend=await native('/resend',{type:'signup',email:email3});assert.equal(resend.status,200);assert.equal(sends.length,before);
 console.log('PASS native pipeline: deletion removes pending work and native resend does not recreate the account');
 for(const [partner,role,onboarding] of [[false,'owner','pending'],[true,'partner','completed']]){
  const professional=await native('/admin/users',{email:'pipeline-prof-'+crypto.randomUUID()+'@invalid.example',password,email_confirm:false,
   user_metadata:{type:'professional',name:'Fixture professional',partner_signup:partner},
   app_metadata:{comvaga_signup_confirmation:true}});
  assert.equal(professional.status,200);
  const profile=(await db.query('SELECT professional_role,onboarding_status FROM public.users WHERE id=$1',[professional.data.id])).rows[0];
  assert.deepEqual(profile,{professional_role:role,onboarding_status:onboarding});
  assert.equal((await run()).accepted,1);
 }
 console.log('PASS native pipeline: owner and partner signups preserve their distinct onboarding and receive one confirmation');
 console.log('Native integration passed; provider requests stayed inside the local fake.');
}finally{await new Promise(r=>server.close(r));await db.close();}
