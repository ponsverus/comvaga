// Native Auth admission only: nonexistent local recipients never invoke email.
// The hosted gateway's secret-key validation is separate from GoTrue's IP buckets.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { authIpForwarding } from '../../supabase/functions/_shared/auth-ip-forwarding.ts';

const base=process.env.TEST_AUTH_URL;
if(!base||!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local TEST_AUTH_URL required');
const secret='fixture-only-local-jwt-secret-at-least-32-bytes';
const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const signing=part({alg:'HS256',typ:'JWT'})+'.'+part({role:'service_role',exp:Math.floor(Date.now()/1000)+3600});
const jwt=signing+'.'+createHmac('sha256',secret).update(signing).digest('base64url');
let requests=0;
async function resend(ip){
 const forwarding=authIpForwarding(ip,JSON.stringify({default:'sb_secret_fixture-only'}));
 const response=await fetch(base+'/resend',{method:'POST',headers:{authorization:'Bearer '+jwt,'content-type':'application/json',
  'x-forwarded-for':'198.51.100.201',...forwarding.headers},
 body:JSON.stringify({type:'signup',email:`not-created-${crypto.randomUUID()}@invalid.example`}),signal:AbortSignal.timeout(8000)});
 requests++;
 return{status:response.status,body:await response.json()};
}
for(let i=0;i<30;i++)assert.equal((await resend(null)).status,200);
assert.deepEqual(await resend(null),{status:429,body:{code:429,error_code:'over_request_rate_limit',msg:'Request rate limit reached'}});
for(let i=0;i<30;i++)assert.equal((await resend('192.0.2.61')).status,200);
assert.equal((await resend('192.0.2.61')).status,429);
assert.equal((await resend('2001:db8::62')).status,200);
assert.equal((await resend(null)).status,429);
console.log(`PASS: ${requests} native Auth requests; shared origin exhausts, visitor origins stay independent, one visitor stays limited, missing origin never bypasses protection. No accounts or emails created.`);
