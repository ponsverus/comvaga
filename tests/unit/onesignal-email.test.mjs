import test from 'node:test';
import assert from 'node:assert/strict';
import { sendOneSignalEmail, OneSignalEmailError } from '../../supabase/functions/_shared/onesignal-email.ts';

const message={to:'fixture@invalid.example',subject:'Fixture',html:'<p>Fixture</p>',includeUnsubscribed:false,disableClickTracking:false};
const options={appId:'fixture-app',apiKey:'fixture-secret',idempotencyKey:'00000000-0000-4000-8000-000000000001',timeoutMs:100};

test('OneSignal transport preserves explicit policy, identity and one-request behavior',async()=>{
  let calls=0;
  const result=await sendOneSignalEmail(message,options,async(url,init)=>{
    calls++;assert.equal(url,'https://api.onesignal.com/notifications?c=email');
    const body=JSON.parse(init.body);assert.equal(body.email_to[0],message.to);
    assert.equal(body.include_unsubscribed,false);assert.equal(body.disable_email_click_tracking,false);
    assert.equal(body.idempotency_key,options.idempotencyKey);
    assert.equal(init.headers.authorization,'Key fixture-secret');
    return Response.json({id:'provider-id'});
  });
  assert.deepEqual(result,{id:'provider-id',httpStatus:200});assert.equal(calls,1);
});

test('OneSignal transport requires acceptance evidence for every successful response',async()=>{
  for(const payload of [{},{id:''},{id:' '},{id:123},null,[],{id:'provider',errors:['private address']}]){
    await assert.rejects(sendOneSignalEmail(message,options,async()=>Response.json(payload)),e=>{
      assert(e instanceof OneSignalEmailError);assert.doesNotMatch(e.message,/private address/);return true;
    });
  }
  await assert.rejects(sendOneSignalEmail(message,options,async()=>new Response('not-json')),{kind:'invalid_response'});
});

test('OneSignal transport consistently accepts absent or empty provider errors',async()=>{
  for(const errors of [undefined,null,false,'',[],{}]){
    assert.equal((await sendOneSignalEmail(message,options,async()=>Response.json({id:'provider',errors}))).id,'provider');
  }
});

test('OneSignal transport reports HTTP status and Retry-After without leaking response data',async()=>{
  await assert.rejects(sendOneSignalEmail(message,options,async()=>new Response('fixture-secret and private address',{
    status:429,headers:{'retry-after':'120'},
  })),e=>{assert.equal(e.kind,'http');assert.equal(e.httpStatus,429);assert.equal(e.retryAfterSeconds,120);assert.doesNotMatch(e.message,/fixture-secret|address/);return true;});
});

test('OneSignal deadline includes waiting for headers',async()=>{
  await assert.rejects(sendOneSignalEmail(message,{...options,timeoutMs:10},async(_url,{signal})=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  })),{kind:'timeout'});
});

test('OneSignal deadline remains active while reading the response body',async()=>{
  await assert.rejects(sendOneSignalEmail(message,{...options,timeoutMs:10},async(_url,{signal})=>({
    ok:true,status:200,headers:new Headers(),text:()=>new Promise((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    }),
  })),{kind:'timeout'});
});

test('OneSignal transport classifies network failure and never retries automatically',async()=>{
  let calls=0;
  await assert.rejects(sendOneSignalEmail(message,options,async()=>{calls++;throw new TypeError('private provider detail');}),{kind:'network'});
  assert.equal(calls,1);
});

test('OneSignal transport validates configuration before making a request',async()=>{
  for(const change of [{idempotencyKey:''},{timeoutMs:0},{timeoutMs:NaN},{apiKey:''}]){
    await assert.rejects(sendOneSignalEmail(message,{...options,...change},async()=>{throw new Error('must not call');}),{kind:'configuration'});
  }
});

test('OneSignal retry uses identical request content and identity after an uncertain result',async()=>{
  const requests=[];const accepted=new Map();
  const fetcher=async(_url,init)=>{requests.push(init.body);const p=JSON.parse(init.body);
    if(!accepted.has(p.idempotency_key)){accepted.set(p.idempotency_key,'provider-once');throw new TypeError('lost response');}
    return Response.json({id:accepted.get(p.idempotency_key)});
  };
  await assert.rejects(sendOneSignalEmail(message,options,fetcher),{kind:'network'});
  assert.equal((await sendOneSignalEmail(message,options,fetcher)).id,'provider-once');
  assert.equal(accepted.size,1);assert.equal(requests[0],requests[1]);
});
