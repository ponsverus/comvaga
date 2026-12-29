import test from 'node:test';
import assert from 'node:assert/strict';
import { processSignupConfirmations } from '../../supabase/functions/process-signup-confirmations/processor.ts';
import { buildMessages } from '../../supabase/functions/auth-email/messages.ts';
import { buildSignupConfirmationAlert } from '../../supabase/functions/monitor-protections/signup-alerts.ts';

const user='00000000-0000-4000-8000-000000000001';
function fixture({failProvider=false,loseFinish=false,nativeError=false,stopped=false,invalidSecret=false,requestIp=null,forward=false}={}){
 const job={id:user,user_id:user,email:'fixture@invalid.example',claim_token:'fixture-claim',has_message:false,request_ip:requestIp};
 const state={claimed:false,message:null,sends:[],nativeCalls:0,forwarded:[],logs:[],finishes:[],key:user,failProvider,loseFinish};
 const admin={
  async rpc(name,args){
   if(invalidSecret)return{data:null,error:{message:'invalid_signup_worker_secret'}};
   if(name==='claim_signup_confirmation_job'){
    if(state.claimed)return{data:null,error:null};state.claimed=true;
    return{data:{...job,has_message:!!state.message},error:null};
   }
   if(name==='begin_signup_confirmation_send')return{data:stopped?{state:'stopped'}:{state:'ready',message:state.message,idempotency_key:state.key},error:null};
   if(name==='finish_signup_confirmation_job'){
    state.finishes.push(args);
    if(state.loseFinish){state.loseFinish=false;return{data:null,error:{message:'lost response'}};}
    return{data:true,error:null};
   }
   throw Error('Unexpected RPC '+name);
  },
  auth:{async resend(args){
   state.nativeCalls++;assert.equal(args.type,'signup');assert.equal(args.options.emailRedirectTo,'https://comvaga.com.br/login');
   if(nativeError)return{error:{message:'native unavailable'}};
   const m=buildMessages({user:{id:user,email:job.email},email_data:{email_action_type:'signup',token_hash:'native-hash',token:'123456'}},'https://fixture.invalid')[0];
   state.message={to:m.to,subject:m.subject,html:m.html,preheader:m.preheader,includeUnsubscribed:true,disableClickTracking:true};
   return{error:null};
  }},
  from(table){assert.equal(table,'auth_email_logs');return{async insert(row){state.logs.push(row);return{error:null};}};},
 };
 const options={appId:'fixture-app',apiKey:'fixture-secret',fetcher:async(_url,init)=>{
  state.sends.push(JSON.parse(init.body));
  if(state.failProvider){state.failProvider=false;throw Error('fixture lost response');}
  return Response.json({id:'provider-accepted'});
 }};
 if(forward)options.prepareConfirmation=async(email,ip)=>{state.forwarded.push({email,ip});return admin.auth.resend({type:'signup',email,options:{emailRedirectTo:'https://comvaga.com.br/login'}});};
 return {state,run:()=>{state.claimed=false;return processSignupConfirmations(admin,'fixture-worker',options);}};
}
test('signup uses native resend once, the shared template and explicit acceptance',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{accepted:1,failed:0});assert.equal(f.state.nativeCalls,1);
 assert.equal(f.state.sends[0].include_unsubscribed,true);assert.equal(f.state.sends[0].disable_email_click_tracking,true);
 assert.equal(f.state.finishes[0].p_provider_id,'provider-accepted');assert.equal(f.state.logs.at(-1).status,'sent');
 assert.equal(f.state.logs.at(-1).metadata.signup_job_id,user);assert.equal('email' in f.state.logs.at(-1),false);
});
test('signup retries uncertain provider results with identical content and key, without another resend',async()=>{
 const f=fixture({failProvider:true});assert.equal((await f.run()).failed,1);assert.equal((await f.run()).accepted,1);
 assert.equal(f.state.nativeCalls,1);assert.deepEqual(f.state.sends[0],f.state.sends[1]);
 assert.equal(f.state.finishes[0].p_error,'onesignal_network');
});
test('signup lost finalization preserves identity for database recovery',async()=>{
 const f=fixture({loseFinish:true});await assert.rejects(f.run(),/signup_worker_database_failed/);
 await f.run();assert.equal(f.state.nativeCalls,1);assert.deepEqual(f.state.sends[0],f.state.sends[1]);
 assert.equal(f.state.logs.filter(x=>x.status==='provider_error').length,0);
});
test('signup native preparation failures do not send to the provider',async()=>{
 const f=fixture({nativeError:true});assert.deepEqual(await f.run(),{accepted:0,failed:1});assert.equal(f.state.sends.length,0);
 assert.equal(f.state.finishes[0].p_error,'link_preparation_failed');
});
test('signup stopped work neither sends nor reports acceptance',async()=>{
 const f=fixture({stopped:true});assert.deepEqual(await f.run(),{accepted:0,failed:0});
 assert.equal(f.state.sends.length,0);assert.equal(f.state.finishes.length,0);
});
test('signup invalid worker credentials stop Auth and provider work',async()=>{
 const f=fixture({invalidSecret:true});await assert.rejects(f.run(),/invalid_signup_worker_secret/);
 assert.equal(f.state.nativeCalls,0);assert.equal(f.state.sends.length,0);
});
test('signup central text preserves safe reasons and avoids cedilla and tilde letters',()=>{
 const item={rule_code:'signup_confirmation_pending',occurrence_id:user,evidence:{job_id:user,last_attempt_at:'2026-12-27T12:00:00Z',attempts:5,reason:'onesignal_timeout',secret:'private-native-token'}};
 const r=buildSignupConfirmationAlert(item);assert.match(r.text,/esgotou as tentativas automáticas/);assert.match(r.text,/Trocar senha/);
 assert.doesNotMatch(r.subject+r.text,/[çÇãÃõÕ]|private-native-token/);
 assert.doesNotMatch(buildSignupConfirmationAlert({...item,evidence:{...item.evidence,attempts:2,reason:'confirmation_link_expired'}}).text,/esgotou/);
 assert.match(buildSignupConfirmationAlert({...item,evidence:{...item.evidence,attempts:0,reason:'worker_delayed'}}).text,/atraso/);
 assert.equal(buildSignupConfirmationAlert({...item,rule_code:'unrelated'}),null);
});

test('signup forwards the claimed origin only for native preparation, not provider delivery or logs',async()=>{
 for(const ip of ['192.0.2.5','2001:db8::5',null]){
  const f=fixture({requestIp:ip,forward:true,failProvider:true});
  assert.equal((await f.run()).failed,1);assert.equal((await f.run()).accepted,1);
  assert.deepEqual(f.state.forwarded,[{email:'fixture@invalid.example',ip}]);
  assert.equal(f.state.nativeCalls,1);
  if(ip)assert(!JSON.stringify({sends:f.state.sends,logs:f.state.logs,finishes:f.state.finishes}).includes(ip));
 }
});
