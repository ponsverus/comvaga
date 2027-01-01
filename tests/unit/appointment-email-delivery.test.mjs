import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { escapeHtml } from '../../supabase/functions/_shared/html.ts';
import { sendOneSignalEmail,OneSignalEmailError } from '../../supabase/functions/_shared/onesignal-email.ts';
const source=await readFile(new URL('../../supabase/functions/notifications/index.ts',import.meta.url),'utf8');
const bookingId='00000000-0000-4000-8000-000000000001';
const logId='00000000-0000-4000-8000-000000000002';

function harness({fault=null,legacySent=false,skipped=false,authFailure=false,finishFailure=false,managed=false,denyStart=false,guardPause=false}={}){
  let handler;let failed=false;let lost=false;let appointmentReads=0;let emailReads=0;
  let dispatchToken=crypto.randomUUID();let started=false;let directUpdates=0;
  const completions=[];const claims=[];const finishes=[];let paused=false;
  let parent=legacySent?'sent':skipped?'skipped':'pending';
  const rows=[];const requests=[];const providerMessages=new Map();
  const booking={id:bookingId,date:'2027-01-01',start_time:'10:00:00',status:'scheduled',final_price:25,
    services:{name:'Fixture service',price:25},professionals:{id:'professional',name:'Fixture Partner',user_id:'partner',business_id:'business'},
    client:{id:'client',user_id:'client-user',name:'Fixture Client'},businesses:{id:'business',owner_id:'owner',name:'Fixture Business'}};
  const aggregate=()=>{if(rows.length)parent=rows.every(x=>x.status==='accepted')?'sent':rows.some(x=>x.status==='error')?'error':'pending';
    return{state:parent,provider_accepted:parent==='sent',deliveries:rows.length};};
  const rpc=async(name,args)=>{
    if(name==='begin_notification_dispatch'){
      assert.equal(args.p_dispatch_token,dispatchToken);
      if(denyStart||started)return{data:false,error:null};
      started=true;return{data:true,error:null};
    }
    if(name==='continue_notification_recovery')return{data:0,error:null};
    if(managed)assert.equal(args.p_dispatch_token,dispatchToken);
    if(name==='complete_notification_dispatch'){
      completions.push(args);return{data:aggregate(),error:null};
    }
    if(name==='prepare_notification_deliveries'){
      assert.equal(args.p_log_id,logId);assert.equal(args.p_appointment_id,bookingId);
      if(parent==='sent'||parent==='skipped')return{data:{state:parent,deliveries:[]},error:null};
      if(!rows.length&&args.p_deliveries){for(const d of args.p_deliveries)rows.push({id:crypto.randomUUID(),key:crypto.randomUUID(),recipient:d.recipient_key,message:JSON.parse(JSON.stringify(d.message)),status:'pending',token:null});}
      return{data:{state:rows.length?'ready':'unprepared',deliveries:rows.map(x=>({id:x.id,status:x.status})),scheduled_date:'2027-01-01',scheduled_start_time:'10:00:00'},error:null};
    }
    if(name==='claim_notification_delivery'){
      const row=rows.find(x=>x.id===args.p_delivery_id);claims.push(row.recipient);if((guardPause&&paused)||row.status==='accepted'||row.status==='sending')return{data:null,error:null};
      row.status='sending';row.token=crypto.randomUUID();return{data:{id:row.id,idempotency_key:row.key,claim_token:row.token,message:row.message},error:null};
    }
    if(name==='finish_notification_delivery'){
      if(finishFailure&&!lost){lost=true;return{data:null,error:{message:'fixture DB error'}};}
      const row=rows.find(x=>x.id===args.p_delivery_id);if(row.token!==args.p_claim_token)return{data:false,error:null};
      finishes.push(args);if(args.p_retry_after_seconds>0)paused=true;
      row.status=args.p_provider_id?'accepted':'error';row.token=null;aggregate();return{data:true,error:null};
    }
    assert.equal(name,'reconcile_notification_dispatch');return{data:aggregate(),error:null};
  };
  const fakeFetch=async(_url,init)=>{
    const body=JSON.parse(init.body);requests.push(body);
    if(['first-reject','first-no-delay','first-pause','first-zero-delay'].includes(fault)&&body.email_to[0]==='partner@invalid.example'&&!failed){
      failed=true;
      const headers=fault==='first-pause'?{'retry-after':'600'}:fault==='first-zero-delay'?{'retry-after':'0'}:{};
      return Response.json({errors:['fixture']},{status:fault==='first-reject'?503:429,headers});
    }
    if(fault==='reject'&&body.email_to[0]==='owner@invalid.example'&&!failed){failed=true;return Response.json({errors:['fixture']},{status:503});}
    if(!providerMessages.has(body.idempotency_key))providerMessages.set(body.idempotency_key,'provider-'+providerMessages.size);
    if(fault==='lost-response'&&body.email_to[0]==='owner@invalid.example'&&!failed){failed=true;throw new TypeError('lost response');}
    return Response.json({id:providerMessages.get(body.idempotency_key)});
  };
  const client={rpc,auth:{admin:{getUserById:async id=>{emailReads++;return authFailure?{data:null,error:{code:'fixture'}}:{data:{user:{email:id+'@invalid.example'}},error:null};}}},
    from:table=>{
      const chain={select(){return chain;},eq(){return chain;},neq(){return chain;},update(){directUpdates++;return chain;},
        async single(){assert.equal(table,'appointments');appointmentReads++;return{data:booking,error:null};},
        then(resolve){if(parent!=='sent'&&parent!=='skipped')parent='error';resolve({error:null});}};
      return chain;
    }};
  vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import\s[\s\S]*?;\s*/gm,'')),{
    Deno:{env:{get:name=>name==='WEBHOOK_SECRET'?'fixture':'fixture-config'},serve:fn=>{handler=fn;}},
    Request,Response,AbortSignal,Date,Intl,OneSignalEmailError,escapeHtml,console:{error(){}},
    timingSafeTokenMatch:async(a,b)=>a===b,createClient:()=>client,
    sendOneSignalEmail:(m,o)=>{assert(o.timeoutMs>0&&o.timeoutMs<=8000);return sendOneSignalEmail(m,o,fakeFetch);},
  });
  const invoke=async({secret='fixture',body={log_id:logId,event:'new_booking',record:{id:bookingId},...(managed?{dispatch_token:dispatchToken}:{})}}={})=>{
    const response=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{'x-webhook-secret':secret,'content-type':'application/json'},body:JSON.stringify(body)}));
    return{status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():await response.text()};
  };
  return{invoke,rows,requests,providerMessages,booking,completions,claims,finishes,setPaused:value=>{paused=value;},reads:()=>({appointmentReads,emailReads}),directUpdates:()=>directUpdates,
    nextAttempt:()=>{dispatchToken=crypto.randomUUID();started=false;},recoverLease:()=>{for(const r of rows)if(r.status==='sending')r.status='error';}};
}

test('appointment sends resolve and freeze both recipients before their first send',async()=>{
  const h=harness();const result=await h.invoke();assert.equal(result.status,200);assert.equal(result.body.provider_accepted,true);
  assert.equal(h.requests.length,2);assert.equal(h.providerMessages.size,2);
  assert.deepEqual(h.requests.map(x=>x.email_to[0]),['partner@invalid.example','owner@invalid.example']);
  assert(h.requests.every(x=>x.include_unsubscribed===false&&x.disable_email_click_tracking===false));
  assert.match(h.requests[0].email_body,/Fixture Client/);assert.match(h.requests[1].email_body,/Fixture Partner/);
});

for(const fault of ['reject','lost-response'])test(`appointment retries only the unfinished recipient after ${fault}`,async()=>{
  const h=harness({fault});const first=await h.invoke();assert.equal(first.body.provider_accepted,false);
  const sentKey=h.requests[0].idempotency_key,unfinishedKey=h.requests[1].idempotency_key;
  const reads=h.reads();h.booking.services.name='Changed after first attempt';
  const second=await h.invoke();assert.equal(second.body.provider_accepted,true);
  assert.equal(h.requests.length,3);assert.equal(h.requests.filter(x=>x.idempotency_key===sentKey).length,1);
  assert.equal(h.requests[2].idempotency_key,unfinishedKey);assert.deepEqual(h.requests[2],h.requests[1]);
  assert.deepEqual(h.reads(),reads);assert.equal(h.providerMessages.size,2);
});

test('appointment recovery after a lost DB finish retains the provider identity',async()=>{
  const h=harness({finishFailure:true});assert.equal((await h.invoke()).status,500);
  const key=h.requests[0].idempotency_key;h.recoverLease();assert.equal((await h.invoke()).body.provider_accepted,true);
  assert.equal(h.providerMessages.size,2);assert.equal(h.requests.filter(x=>x.idempotency_key===key).length,2);
});

test('appointment already accepted legacy events and skipped reminders never send again',async()=>{
  for(const options of [{legacySent:true},{skipped:true}]){
    const h=harness(options);const r=await h.invoke();assert.equal(r.status,200);assert.equal(r.body.provider_accepted,Boolean(options.legacySent));
    assert.equal(h.requests.length,0);assert.equal(h.reads().appointmentReads,0);
  }
});

test('appointment recipient lookup failures never register an incomplete recipient list',async()=>{
  const h=harness({authFailure:true});assert.equal((await h.invoke()).status,500);assert.equal(h.rows.length,0);assert.equal(h.requests.length,0);
});

test('appointment authentication and event identity are required before any delivery work',async()=>{
  const h=harness();assert.equal((await h.invoke({secret:'wrong'})).status,401);
  assert.equal((await h.invoke({body:{event:'new_booking',record:{id:bookingId}}})).status,400);
  assert.equal((await h.invoke({body:null})).status,400);assert.equal(h.requests.length,0);
});

test('managed dispatch refuses a stale or duplicate start before reading recipients',async()=>{
  const denied=harness({managed:true,denyStart:true});
  assert.equal((await denied.invoke()).body.ignored,true);assert.equal(denied.requests.length,0);
  assert.deepEqual(denied.reads(),{appointmentReads:0,emailReads:0});
  const h=harness({managed:true});assert.equal((await h.invoke()).body.provider_accepted,true);
  assert.equal((await h.invoke()).body.ignored,true);assert.equal(h.requests.length,2);
});

test('managed retry completes under its dispatch token and only repeats the unfinished message',async()=>{
  const h=harness({managed:true,fault:'lost-response'});
  assert.equal((await h.invoke()).body.provider_accepted,false);const requests=h.requests.map(x=>({...x}));
  h.nextAttempt();assert.equal((await h.invoke()).body.provider_accepted,true);
  assert.equal(h.requests.length,3);assert.deepEqual(h.requests[2],requests[1]);assert.equal(h.providerMessages.size,2);
  assert.equal(h.completions.length,2);assert.notEqual(h.completions[0].p_dispatch_token,h.completions[1].p_dispatch_token);
  assert.equal(h.directUpdates(),0);
});

test('managed preparation errors schedule recovery through fenced completion, without direct log writes',async()=>{
  const h=harness({managed:true,authFailure:true});assert.equal((await h.invoke()).status,500);
  assert.equal(h.completions.length,1);assert.equal(h.completions[0].p_error,'notification_recipient_unavailable');
  assert.equal(h.directUpdates(),0);assert.equal(h.requests.length,0);
});

test('provider pause stops the current loop even when claim RPC would allow another recipient, and resumes the frozen messages',async()=>{
  // Do not simulate the SQL guard here: the Edge must stop independently.
  const h=harness({managed:true,fault:'first-pause'});
  assert.equal((await h.invoke()).body.provider_accepted,false);
  assert.equal(h.claims.length,1);assert.equal(h.requests.length,1);
  assert.equal(h.finishes[0].p_retry_after_seconds,600);
  assert.deepEqual(h.rows.map(row=>row.status),['error','pending']);assert.equal(h.completions.length,1);
  const first=h.requests[0];h.nextAttempt();h.setPaused(false);
  assert.equal((await h.invoke()).body.provider_accepted,true);
  assert.equal(h.requests.length,3);assert.deepEqual(h.requests[1],first);
  assert.equal(h.requests[2].email_to[0],'owner@invalid.example');
  assert.equal(h.providerMessages.size,2);
});

for(const fault of ['first-reject','first-no-delay','first-zero-delay'])test(`no positive provider pause (${fault}) preserves independent recipient processing`,async()=>{
  const h=harness({managed:true,fault});
  assert.equal((await h.invoke()).body.provider_accepted,false);
  assert.equal(h.claims.length,2);assert.equal(h.requests.length,2);
  assert.deepEqual(h.rows.map(row=>row.status),['error','accepted']);
  h.nextAttempt();assert.equal((await h.invoke()).body.provider_accepted,true);
  assert.equal(h.requests.length,3);assert.deepEqual(h.requests[2],h.requests[0]);
});

test('a worker reserved before another worker records the pause never contacts the provider while the DB refuses claims',async()=>{
  const h=harness({managed:true,guardPause:true});h.setPaused(true);
  assert.equal((await h.invoke()).body.provider_accepted,false);
  assert.equal(h.requests.length,0);assert.equal(h.completions.length,1);
  assert(h.rows.every(row=>row.status==='pending'));
  h.nextAttempt();h.setPaused(false);
  assert.equal((await h.invoke()).body.provider_accepted,true);assert.equal(h.requests.length,2);
});
