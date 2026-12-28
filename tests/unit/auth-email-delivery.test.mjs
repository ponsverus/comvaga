import { buildMessages, uuidFromText } from '../../supabase/functions/auth-email/messages.ts';
import { authEmailLogRow } from '../../supabase/functions/_shared/auth-email-log.ts';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';
import { trimmedString } from '../../supabase/functions/_shared/text.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { sendOneSignalEmail, OneSignalEmailError } from '../../supabase/functions/_shared/onesignal-email.ts';
const source=await readFile(new URL('../../supabase/functions/auth-email/index.ts',import.meta.url),'utf8');
const userId='00000000-0000-4000-8000-000000000001';

function harness({reply={id:'provider'},signature=true,missingConfig=false,capture=false,captureError=false}={}){
  let handler;const sends=[];const logs=[];const captures=[];
  const readEnvironment=name=>name==='ONESIGNAL_API_KEY'&&missingConfig?'':name==='SUPABASE_URL'?'https://fixture.invalid':'fixture-config';
  const c={buildMessages,uuidFromText,authEmailLogRow,trimmedString,requiredEnv:name=>requiredEnv(name,readEnvironment),
    Deno:{env:{get:readEnvironment},serve:fn=>{handler=fn;}},
    Request,Response,URL,Headers,Date,Intl,TextEncoder,crypto,console:{info(){},warn(){},error(){}},
    Webhook:class{verify(text){if(!signature)throw new Error('bad signature');return JSON.parse(text);}},
    createClient:()=>({rpc:async(name,args)=>{captures.push({name,args});return{data:{handled:capture,job_id:userId},error:captureError?{message:'fixture'}:null};},from:()=>({insert:async row=>{logs.push(row);return{error:null};}})}),
    getCorsHeaders:()=>({}),jsonResponse:(body,status)=>Response.json(body,{status}),OneSignalEmailError,
    sendOneSignalEmail:(message,options)=>{sends.push({message,options});return sendOneSignalEmail(message,options,async()=>Response.json(reply));},
  };
  vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),c);
  const invoke=(action,hook='hook-1',token='')=>handler(new Request('https://fixture.invalid',{method:'POST',
    headers:{'content-type':'application/json','webhook-id':hook,'webhook-signature':'fixture','webhook-timestamp':String(Math.floor(Date.now()/1000))},
    body:JSON.stringify({user:{id:userId,email:'fixture@invalid.example'},email_data:{email_action_type:action,token_hash:token}}),
  }));
  return{invoke,sends,logs,captures};
}

test('Auth tokenless hook retries keep their identity and new events remain distinct',async()=>{
  const h=harness();assert.equal((await h.invoke('password_changed_notification')).status,200);
  assert.equal((await h.invoke('password_changed_notification')).status,200);
  assert.equal((await h.invoke('password_changed_notification','hook-2')).status,200);
  assert.equal(h.sends[0].options.idempotencyKey,h.sends[1].options.idempotencyKey);
  assert.notEqual(h.sends[1].options.idempotencyKey,h.sends[2].options.idempotencyKey);
  assert.deepEqual(h.logs.filter(x=>x.status==='sent').map(x=>x.metadata.message_id),h.sends.map(x=>x.options.idempotencyKey));
  assert.equal(new Set(h.logs.slice(0,4).map(x=>x.metadata.message_id)).size,1);
  assert.equal(h.sends[0].options.timeoutMs,4000);assert.equal(h.sends[0].message.includeUnsubscribed,true);
  assert.equal(h.sends[0].message.disableClickTracking,true);
});

test('Auth token keys remain compatible across hook retries',async()=>{
  const h=harness();await h.invoke('signup','hook-1','fixture-token');await h.invoke('signup','hook-2','fixture-token');
  assert.equal(h.sends[0].options.idempotencyKey,h.sends[1].options.idempotencyKey);
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${userId}:signup:0:fixture-token`)));
  bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
  assert.equal(h.sends[0].options.idempotencyKey,`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`);
});

test('Auth rejects a successful HTTP response without provider acceptance evidence',async()=>{
  const h=harness({reply:{}});assert.equal((await h.invoke('password_changed_notification')).status,500);
  assert.equal(h.logs.filter(x=>x.status==='sent').length,0);
  assert.equal(h.logs.filter(x=>x.status==='provider_error').length,1);
  assert.equal(h.logs.filter(x=>x.status==='internal_error').length,0);
  assert.equal(h.logs.find(x=>x.status==='provider_error').error_code,'onesignal_acceptance_missing');
});

test('Auth validates the signed hook before resolving or sending messages',async()=>{
  const h=harness({signature:false});assert.equal((await h.invoke('password_changed_notification')).status,401);
  assert.equal(h.sends.length,0);assert.equal(h.logs.length,0);
});

test('Auth retains internal-error classification for missing server credentials',async()=>{
  const h=harness({missingConfig:true});assert.equal((await h.invoke('password_changed_notification')).status,500);
  assert.equal(h.sends.length,0);assert.equal(h.logs.filter(x=>x.status==='provider_error').length,0);
  assert.equal(h.logs.filter(x=>x.status==='internal_error').length,1);
  assert.equal(h.logs.find(x=>x.status==='internal_error').error_code,'missing_onesignal_api_key');
});

test('Auth email-change messages remain separate for their distinct recipients',async()=>{
  const h=harness();
  // Execute the real message builder with both sides of the email-change flow.
  let handler;
  const readEnvironment=name=>name==='SUPABASE_URL'?'https://fixture.invalid':'';
  const c={buildMessages:(p)=>buildMessages(p,'https://fixture.invalid'),uuidFromText,authEmailLogRow,trimmedString,requiredEnv:name=>requiredEnv(name,readEnvironment),Deno:{env:{get:readEnvironment},serve:fn=>{handler=fn;}},URL,crypto,TextEncoder};
  vm.createContext(c);vm.runInContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),c);
  assert.equal(typeof handler,'function');
  const messages=c.buildMessages({user:{id:userId,email:'old@invalid.example',new_email:'new@invalid.example'},
    email_data:{email_action_type:'email_change',token:'111',token_new:'222',token_hash:'new-hash',token_hash_new:'old-hash'}});
  assert.equal(messages.length,2);assert.deepEqual(Array.from(messages,m=>m.to),['old@invalid.example','new@invalid.example']);
  assert.notEqual(messages[0].dedupeKey,messages[1].dedupeKey);assert.equal(h.sends.length,0);
});

test('Auth signup hook persists queued content before acknowledging Auth; it never sends that content directly',async()=>{
 const h=harness({capture:true});assert.equal((await h.invoke('signup','hook','native-token')).status,200);
 assert.equal(h.sends.length,0);assert.equal(h.captures[0].name,'capture_signup_confirmation_message');
 assert.equal(h.captures[0].args.p_native_token_hash,'native-token');assert.equal(h.logs[0].status,'received');
 assert.equal(h.logs[0].metadata.signup_job_id,userId);assert.equal(h.logs.some(x=>x.status==='sent'),false);
});
test('Auth rejects a queued acknowledgement if durable persistence fails',async()=>{
 const h=harness({captureError:true});assert.equal((await h.invoke('signup','hook','native-token')).status,500);
 assert.equal(h.sends.length,0);
});
