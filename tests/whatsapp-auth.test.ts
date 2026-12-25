import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {WhatsAppAuth,WhatsAppAuthError,createWhatsAppTransport,validateWhatsAppUrl,CODE_TTL_MS,RESEND_INTERVAL_MS,type WhatsAppTransport} from '../server/src/whatsapp-auth.js';

function fixture(){
  let now=100_000;const sent:string[]=[];let statusCalls=0;
  const transport:WhatsAppTransport={send:async code=>{sent.push(code);return {trackingId:'fixture',statusUrl:'https://example.test/status/fixture'};},status:async()=>{statusCalls++;return 'delivered';}};
  const auth=new WhatsAppAuth(transport,()=>now);
  return {auth,sent,transport,advance:(ms:number)=>{now+=ms;},statusCalls:()=>statusCalls};
}

test('WhatsApp: código de seis dígitos, vinculado ao navegador, com uso único',async()=>{
  const f=fixture();const challenge=await f.auth.request();assert.match(f.sent[0],/^\d{6}$/);
  assert.throws(()=>f.auth.verify('wrong-cookie',f.sent[0]),WhatsAppAuthError);
  f.auth.verify(challenge.token,f.sent[0]);
  assert.throws(()=>f.auth.verify(challenge.token,f.sent[0]),WhatsAppAuthError);
});

test('WhatsApp: expiração e limite de cinco tentativas',async()=>{
  const f=fixture();let challenge=await f.auth.request();f.advance(CODE_TTL_MS);
  assert.throws(()=>f.auth.verify(challenge.token,f.sent[0]),WhatsAppAuthError);
  challenge=await f.auth.request();const wrong=f.sent[1]==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)assert.throws(()=>f.auth.verify(challenge.token,wrong),WhatsAppAuthError);
  assert.throws(()=>f.auth.verify(challenge.token,f.sent[1]),WhatsAppAuthError);
});

test('WhatsApp: intervalo global, envio concorrente e invalidação ao reenviar',async()=>{
  const f=fixture();let finish!:(value:{})=>void;
  f.transport.send=async code=>{f.sent.push(code);return new Promise(resolve=>{finish=resolve;});};
  const request=f.auth.request();await assert.rejects(f.auth.request(),e=>e instanceof WhatsAppAuthError&&e.status===429&&e.retryAfterSeconds===60);
  finish({});const old=await request;f.advance(RESEND_INTERVAL_MS);
  f.transport.send=async code=>{f.sent.push(code);return {};};const current=await f.auth.request();
  assert.throws(()=>f.auth.verify(old.token,f.sent[0]),WhatsAppAuthError);
  f.auth.verify(current.token,f.sent[1]);assert.equal(f.sent.length,2);
});

test('WhatsApp: falha de envio não autentica, mantém intervalo e não expõe o erro do provedor',async()=>{
  const f=fixture();f.transport.send=async()=>{throw new Error('fixture-secret');};
  await assert.rejects(f.auth.request(),e=>e instanceof WhatsAppAuthError&&e.status===502&&!e.message.includes('fixture-secret'));
  await assert.rejects(f.auth.request(),e=>e instanceof WhatsAppAuthError&&e.status===429);
  assert.throws(()=>f.auth.verify('x'.repeat(64),'123456'),WhatsAppAuthError);
});

test('WhatsApp: revogação também impede envio em andamento de reativar código',async()=>{
  const f=fixture();let finish!:(value:{})=>void;
  f.transport.send=async code=>{f.sent.push(code);return new Promise(resolve=>{finish=resolve;});};
  const sending=f.auth.request();f.auth.clear();finish({});await assert.rejects(sending,WhatsAppAuthError);
  f.advance(RESEND_INTERVAL_MS);f.transport.send=async code=>{f.sent.push(code);return {};};const challenge=await f.auth.request();
  f.auth.clear();assert.throws(()=>f.auth.verify(challenge.token,f.sent[1]),WhatsAppAuthError);
});

test('WhatsApp: 202 não confirma entrega; consulta tem cache e exige desafio válido',async()=>{
  const f=fixture();const challenge=await f.auth.request();
  assert.equal(await f.auth.status(challenge.token),'accepted');assert.equal(f.statusCalls(),0);
  f.advance(5000);assert.equal(await f.auth.status(challenge.token),'delivered');
  assert.equal(await f.auth.status(challenge.token),'delivered');assert.equal(f.statusCalls(),1);
  await assert.rejects(f.auth.status('wrong-cookie'),WhatsAppAuthError);
  f.advance(CODE_TTL_MS);await assert.rejects(f.auth.status(challenge.token),WhatsAppAuthError);
});

test('WhatsApp: configuração exige HTTPS sem credenciais, HTTP só para testes locais',()=>{
  assert.equal(validateWhatsAppUrl('https://example.test/send').protocol,'https:');
  for(const url of ['http://example.test','https://user:pass@example.test','https://example.test/#secret','file:///tmp/api'])assert.throws(()=>validateWhatsAppUrl(url));
  assert.throws(()=>validateWhatsAppUrl('http://example.test',true));
  assert.equal(validateWhatsAppUrl('http://127.0.0.1:3000',true).protocol,'http:');
});

test('WhatsApp: contrato HTTP Amodomio e rastreio restrito à mesma origem',async t=>{
  const requests:{path:string;key:string|undefined;body:unknown}[]=[];let mode='normal';
  const server=createServer(async(req,res)=>{
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    requests.push({path:req.url!,key:req.headers['x-api-key'] as string|undefined,body:chunks.length?JSON.parse(Buffer.concat(chunks).toString()):undefined});
    res.setHeader('Content-Type','application/json');
    if(req.method==='GET'){res.end(JSON.stringify({status:mode==='unknown'?'undocumented':'delivered',secret:'provider-secret'}));return;}
    if(mode==='redirect'){res.writeHead(302,{Location:'/redirect-target'});res.end('{}');return;}
    if(mode==='bad-status'){res.writeHead(200);res.end('{}');return;}
    if(mode==='invalid-json'){res.writeHead(202);res.end('{');return;}
    res.writeHead(202);res.end(JSON.stringify({trackingId:'fixture',statusUrl:mode==='external'?'https://other.example.test/status/fixture':'/status/fixture'}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const url=`http://127.0.0.1:${(server.address() as {port:number}).port}/messages/text`;
  const transport=createWhatsAppTransport({url,apiKey:'fixture-api-key',phone:'19999999999',allowHosts:['127.0.0.1'],allowLocalHttp:true});
  let tracking=await transport.send('012345');
  assert.deepEqual(requests[0],{path:'/messages/text',key:'fixture-api-key',body:{phone:'19999999999',message:'Seu código de acesso ao Scheduler é: 012345'}});
  assert.equal(await transport.status(tracking),'delivered');assert.equal(requests[1].key,'fixture-api-key');
  mode='unknown';assert.equal(await transport.status(tracking),'unknown');
  mode='external';tracking=await transport.send('012345');assert.equal(tracking.statusUrl,undefined);
  const before=requests.length;assert.equal(await transport.status(tracking),'unknown');assert.equal(requests.length,before);
  mode='redirect';await assert.rejects(transport.send('012345'));assert.equal(requests.at(-1)?.path,'/messages/text');
  mode='bad-status';await assert.rejects(transport.send('012345'));
  mode='invalid-json';assert.deepEqual(await transport.send('012345'),{});
});
