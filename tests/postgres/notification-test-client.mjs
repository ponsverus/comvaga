import assert from 'node:assert/strict';
import { execFile,execFileSync,spawn } from 'node:child_process';
import { promisify } from 'node:util';
const execAsync=promisify(execFile);

function literal(value){
  if(value===null||value===undefined)return'NULL';
  if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('Nonfinite SQL fixture');return String(value);}
  return "'"+String(value).replace(/'/g,"''")+"'";
}

export function createPostgresClient(prefix='comvaga_notifications_test'){
  const url=process.env.TEST_DATABASE_URL;
  if(!['comvaga_notifications_test','comvaga_signup_test'].includes(prefix)||!url||!new RegExp('^'+prefix+'(?:_[a-z0-9]+)?$').test(new URL(url).pathname.slice(1))){
    throw new Error('TEST_DATABASE_URL must name the required isolated '+prefix+' database');
  }
  const args=[url,'-X','-qAt','-v','ON_ERROR_STOP=1'];
  const sql=(statement,values=[])=>statement.replace(/\$(\d+)/g,(_m,n)=>literal(values[Number(n)-1]));
  const command=(statement,values)=>{
    const query=sql(statement,values);
    return "SET request.jwt.claim.role='service_role'; "+(/^\s*(SELECT|WITH)\b/i.test(query)
      ? `SELECT coalesce(json_agg(q),'[]'::json) FROM (${query}) q;` : query);
  };
  const query=async(statement,values=[])=>{
    const result=execFileSync('psql',[...args,'-c',command(statement,values)],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:10000});
    return{rows:/^\s*(SELECT|WITH)\b/i.test(statement)?JSON.parse(result.trim()||'[]'):[]};
  };
  return{
    query,
    queryAsync:async(statement,values=[])=>{
      const {stdout}=await execAsync('psql',[...args,'-c',command(statement,values)],{encoding:'utf8',timeout:10000});
      return{rows:JSON.parse(stdout.trim()||'[]')};
    },
    exec:async statement=>{execFileSync('psql',[...args,'-c',"SET request.jwt.claim.role='service_role'; "+statement],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:10000});},
    session:()=>{
      const child=spawn('psql',args,{stdio:['pipe','pipe','pipe']});
      let buffer='';let stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
      child.stdout.on('data',s=>{buffer+=s;});child.stderr.on('data',s=>{stderr+=s;});
      return{
        run:statement=>new Promise((resolve,reject)=>{
          const marker='done_'+crypto.randomUUID().replace(/-/g,'');
          const timer=setTimeout(()=>{child.kill();reject(new Error('Concurrent fixture timeout: '+stderr));},10000);
          const check=()=>{
            const at=buffer.indexOf(marker);
            if(at<0)return;
            clearTimeout(timer);child.stdout.off('data',check);
            const result=buffer.slice(0,at).trim();buffer=buffer.slice(at+marker.length).trimStart();resolve(result);
          };
          child.stdout.on('data',check);child.stdin.write(statement+`\nSELECT '${marker}';\n`);
        }),
        close:()=>new Promise(resolve=>{child.once('exit',resolve);child.stdin.end();}),
      };
    },
    close:async()=>{},
  };
}

export async function runConcurrentCases({db,reset,enqueue,prepare,message,scalar,claim}){
  const pause=()=>new Promise(r=>setTimeout(r,50));
  await reset();let log=await enqueue();let p=await prepare(log,'scheduled',[message(1)]);
  let a=db.session();
  await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.claim_notification_delivery('${p.deliveries[0].id}');`);
  const contender=db.queryAsync('SELECT public.claim_notification_delivery($1) AS data',[p.deliveries[0].id]);
  await pause();await a.run('COMMIT;');assert.equal((await contender).rows[0].data,null);await a.close();

  await reset();log=await enqueue();a=db.session();
  const first=JSON.parse(await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.prepare_notification_deliveries('${log}','00000000-0000-4000-8000-000000000001','scheduled','${JSON.stringify([message(1),message(2)])}');`));
  const second=db.queryAsync('SELECT public.prepare_notification_deliveries($1,$2,$3,$4::jsonb) AS data',
    [log,'00000000-0000-4000-8000-000000000001','scheduled',JSON.stringify([message(3)])]);
  await pause();await a.run('COMMIT;');assert.deepEqual((await second).rows[0].data.deliveries,first.deliveries);await a.close();

  const one=await claim(first.deliveries[0].id),two=await claim(first.deliveries[1].id);a=db.session();
  await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.finish_notification_delivery('${one.id}','${one.claim_token}','provider-one',NULL,NULL);`);
  const finishing=db.queryAsync('SELECT public.finish_notification_delivery($1,$2,$3,NULL,NULL) AS ok',[two.id,two.claim_token,'provider-two']);
  await pause();await a.run('COMMIT;');assert.equal((await finishing).rows[0].ok,true);await a.close();
  assert.equal((await scalar('SELECT status FROM public.notifications_logs WHERE id=$1',[log])).status,'sent');
  console.log('PASS: 3 two-session PostgreSQL scenarios (claim ownership, atomic preparation, concurrent finalization).');
}
).test(new URL(url).pathname.slice(1))){
    throw new Error('TEST_DATABASE_URL must name an isolated comvaga_notifications_test database');
  }
  const args=[url,'-X','-qAt','-v','ON_ERROR_STOP=1'];
  const sql=(statement,values=[])=>statement.replace(/\$(\d+)/g,(_m,n)=>literal(values[Number(n)-1]));
  const command=(statement,values)=>{
    const query=sql(statement,values);
    return "SET request.jwt.claim.role='service_role'; "+(/^\s*(SELECT|WITH)\b/i.test(query)
      ? `SELECT coalesce(json_agg(q),'[]'::json) FROM (${query}) q;` : query);
  };
  const query=async(statement,values=[])=>{
    const result=execFileSync('psql',[...args,'-c',command(statement,values)],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:10000});
    return{rows:/^\s*(SELECT|WITH)\b/i.test(statement)?JSON.parse(result.trim()||'[]'):[]};
  };
  return{
    query,
    queryAsync:async(statement,values=[])=>{
      const {stdout}=await execAsync('psql',[...args,'-c',command(statement,values)],{encoding:'utf8',timeout:10000});
      return{rows:JSON.parse(stdout.trim()||'[]')};
    },
    exec:async statement=>{execFileSync('psql',[...args,'-c',"SET request.jwt.claim.role='service_role'; "+statement],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:10000});},
    session:()=>{
      const child=spawn('psql',args,{stdio:['pipe','pipe','pipe']});
      let buffer='';let stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
      child.stdout.on('data',s=>{buffer+=s;});child.stderr.on('data',s=>{stderr+=s;});
      return{
        run:statement=>new Promise((resolve,reject)=>{
          const marker='done_'+crypto.randomUUID().replace(/-/g,'');
          const timer=setTimeout(()=>{child.kill();reject(new Error('Concurrent fixture timeout: '+stderr));},10000);
          const check=()=>{
            const at=buffer.indexOf(marker);
            if(at<0)return;
            clearTimeout(timer);child.stdout.off('data',check);
            const result=buffer.slice(0,at).trim();buffer=buffer.slice(at+marker.length).trimStart();resolve(result);
          };
          child.stdout.on('data',check);child.stdin.write(statement+`\nSELECT '${marker}';\n`);
        }),
        close:()=>new Promise(resolve=>{child.once('exit',resolve);child.stdin.end();}),
      };
    },
    close:async()=>{},
  };
}

export async function runConcurrentCases({db,reset,enqueue,prepare,message,scalar,claim}){
  const pause=()=>new Promise(r=>setTimeout(r,50));
  await reset();let log=await enqueue();let p=await prepare(log,'scheduled',[message(1)]);
  let a=db.session();
  await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.claim_notification_delivery('${p.deliveries[0].id}');`);
  const contender=db.queryAsync('SELECT public.claim_notification_delivery($1) AS data',[p.deliveries[0].id]);
  await pause();await a.run('COMMIT;');assert.equal((await contender).rows[0].data,null);await a.close();

  await reset();log=await enqueue();a=db.session();
  const first=JSON.parse(await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.prepare_notification_deliveries('${log}','00000000-0000-4000-8000-000000000001','scheduled','${JSON.stringify([message(1),message(2)])}');`));
  const second=db.queryAsync('SELECT public.prepare_notification_deliveries($1,$2,$3,$4::jsonb) AS data',
    [log,'00000000-0000-4000-8000-000000000001','scheduled',JSON.stringify([message(3)])]);
  await pause();await a.run('COMMIT;');assert.deepEqual((await second).rows[0].data.deliveries,first.deliveries);await a.close();

  const one=await claim(first.deliveries[0].id),two=await claim(first.deliveries[1].id);a=db.session();
  await a.run(`BEGIN;SET request.jwt.claim.role='service_role';SELECT public.finish_notification_delivery('${one.id}','${one.claim_token}','provider-one',NULL,NULL);`);
  const finishing=db.queryAsync('SELECT public.finish_notification_delivery($1,$2,$3,NULL,NULL) AS ok',[two.id,two.claim_token,'provider-two']);
  await pause();await a.run('COMMIT;');assert.equal((await finishing).rows[0].ok,true);await a.close();
  assert.equal((await scalar('SELECT status FROM public.notifications_logs WHERE id=$1',[log])).status,'sent');
  console.log('PASS: 3 two-session PostgreSQL scenarios (claim ownership, atomic preparation, concurrent finalization).');
}
