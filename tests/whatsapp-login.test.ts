import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

test('Login WhatsApp: contrato público, sessão, replay, reinício e revogação', {timeout:60000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'scheduler-whatsapp-'));
  const apiKey='fixture-whatsapp-api-key';const phone='19999999999';// Local HTTP fixtures only.
  const baseEnv={...process.env,NODE_ENV:'test',DATABASE_URL:'file:'+join(directory,'scheduler.db'),ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'whatsapp-test-password',ENCRYPTION_KEY:'cd'.repeat(32),DEFAULT_TIMEZONE:'America/Sao_Paulo',EXECUTION_RETENTION_DAYS:'1',ALLOW_PRIVATE_HOSTS:'127.0.0.1',HOST:'127.0.0.1',TRUST_PROXY:'0'};
  let code='';let sends=0;let statusRequests=0;let enabled=false;
  const provider=createServer(async(req,res)=>{
    assert.equal(req.headers['x-api-key'],apiKey);
    res.setHeader('Content-Type','application/json');
    if(req.method==='GET'){statusRequests++;res.end(JSON.stringify({status:'delivered',secret:apiKey}));return;}
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const body=JSON.parse(Buffer.concat(chunks).toString());assert.equal(body.phone,phone);
    code=body.message.match(/\d{6}$/)[0];sends++;
    res.writeHead(202);res.end(JSON.stringify({trackingId:'fixture-tracking',statusUrl:'/status/fixture-tracking'}));
  });
  provider.listen(0,'127.0.0.1');await once(provider,'listening');
  const endpoint=`http://127.0.0.1:${(provider.address() as {port:number}).port}/api/messages/text`;
  const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=(reserve.address() as {port:number}).port;await new Promise<void>(r=>reserve.close(()=>r()));
  const origin=`http://127.0.0.1:${port}`;
  let child:ReturnType<typeof spawn>|undefined;let logs='';let challengeCookie='';let sessionCookie='';
  async function stop(){if(child&&child.exitCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}}
  async function start(){
    child=spawn(process.execPath,['--import','tsx','server/src/index.ts'],{env:{...baseEnv,PORT:String(port),PUBLIC_ORIGIN:origin,AMODOMIO_WHATSAPP_URL:endpoint,AMODOMIO_API_KEY:enabled?apiKey:'',SCHEDULER_AUTH_WHATSAPP_PHONE:enabled?phone:''},stdio:['ignore','pipe','pipe']});
    child.stdout?.on('data',d=>logs+=d.toString());child.stderr?.on('data',d=>logs+=d.toString());
    const end=Date.now()+15000;while(Date.now()<end){try{if((await fetch(origin+'/ready')).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Servidor de teste não iniciou.');
  }
  async function request(path:string,body?:unknown,options:{cookie?:string;origin?:string}={}){
    const res=await fetch(origin+'/api'+path,{method:body===undefined?'GET':'POST',headers:{Origin:options.origin??origin,Cookie:options.cookie??challengeCookie,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    return {res,data:await res.json()};
  }
  t.after(async()=>{await stop();provider.closeAllConnections();await new Promise<void>(r=>provider.close(()=>r()));await rm(directory,{recursive:true,force:true});});
  await promisify(execFile)(process.execPath,['scripts/migrate.mjs'],{env:baseEnv});
  await start();assert.deepEqual((await request('/auth/options')).data,{whatsappEnabled:false});
  assert.equal((await request('/auth/whatsapp/request',{})).res.status,503);assert.equal(sends,0);
  await stop();enabled=true;await start();
  assert.deepEqual((await request('/auth/options')).data,{whatsappEnabled:true});
  assert.equal((await request('/auth/whatsapp/verify',{code:'123456'})).res.status,401);
  assert.equal((await request('/auth/whatsapp/request',{}, {origin:'https://evil.example'})).res.status,403);
  assert.equal((await request('/auth/whatsapp/request',{phone:'18888888888'})).res.status,400);assert.equal(sends,0);
  const sent=await request('/auth/whatsapp/request',{});assert.equal(sent.res.status,202);assert.equal(sends,1);
  assert.equal(sent.res.headers.get('cache-control'),'no-store');assert.equal(sent.data.deliveryStatus,'accepted');
  assert.equal(sent.data.token,undefined);assert.equal(sent.data.code,undefined);assert.equal(sent.data.statusUrl,undefined);assert.equal(sent.data.trackingId,undefined);
  assert.ok(!JSON.stringify(sent.data).includes(phone));assert.ok(!JSON.stringify(sent.data).includes(apiKey));
  const cookie=sent.res.headers.get('set-cookie')!;assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Path=\/api\/auth\/whatsapp/);challengeCookie=cookie.split(';')[0];
  assert.equal((await request('/auth/whatsapp/request',{})).res.status,429);assert.equal(sends,1);
  assert.equal((await request('/auth/whatsapp/verify',{code},{cookie:''})).res.status,401);
  assert.equal((await request('/auth/whatsapp/verify',{code},{origin:'https://evil.example'})).res.status,403);
  assert.equal((await request('/auth/whatsapp/verify',{code,phone})).res.status,400);
  assert.equal((await request('/auth/whatsapp/status',{})).data.deliveryStatus,'accepted');
  await new Promise(r=>setTimeout(r,5100));
  assert.deepEqual((await request('/auth/whatsapp/status',{})).data,{deliveryStatus:'delivered'});assert.equal(statusRequests,1);
  const verified=await request('/auth/whatsapp/verify',{code});assert.equal(verified.res.status,200);
  const session=verified.res.headers.getSetCookie().find(value=>value.startsWith('sid='))!;assert.match(session,/HttpOnly/);sessionCookie=session.split(';')[0];
  assert.equal((await request('/me',undefined,{cookie:sessionCookie})).res.status,200);
  assert.equal((await request('/auth/whatsapp/verify',{code})).res.status,401);
  await stop();await start();
  assert.equal((await request('/me',undefined,{cookie:sessionCookie})).res.status,200);
  let requested=await request('/auth/whatsapp/request',{});challengeCookie=requested.res.headers.get('set-cookie')!.split(';')[0];
  await stop();await start();assert.equal((await request('/auth/whatsapp/verify',{code})).res.status,401);
  requested=await request('/auth/whatsapp/request',{});challengeCookie=requested.res.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('/password',{current:baseEnv.ADMIN_PASSWORD,password:'new-whatsapp-test-password'},{cookie:sessionCookie})).res.status,200);
  assert.equal((await request('/auth/whatsapp/verify',{code})).res.status,401);
  assert.equal((await request('/me',undefined,{cookie:sessionCookie})).res.status,401);
  assert.ok(!logs.includes(apiKey));assert.ok(!logs.includes(phone));assert.ok(!logs.includes(code));
});
