import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {tokenHash} from './crypto.js';
import {executeHttp} from './http.js';
import {jobSchema} from './job.js';

export const CODE_TTL_MS=5*60_000;
export const RESEND_INTERVAL_MS=60_000;
const MAX_ATTEMPTS=5;
export type DeliveryStatus='accepted'|'sent'|'delivered'|'failed'|'unknown';
type Tracking={trackingId?:string;statusUrl?:string};
export type WhatsAppTransport={send:(code:string)=>Promise<Tracking>;status:(tracking:Tracking)=>Promise<DeliveryStatus>};

export class WhatsAppAuthError extends Error {
  constructor(message:string,readonly status=401,readonly retryAfterSeconds?:number){super(message);}
}

// HTTPS outside local tests. Credentials must never follow a redirect or a tracking URL to another origin.
export function validateWhatsAppUrl(value:string,allowLocalHttp=false){
  const url=new URL(value);
  if(url.username||url.password||url.hash||!(url.protocol==='https:'||(allowLocalHttp&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))
    throw new Error('AMODOMIO_WHATSAPP_URL deve usar HTTPS, sem credenciais ou fragmento.');
  return url;
}

export function createWhatsAppTransport(options:{url:string;apiKey:string;phone:string;allowHosts:string[];allowLocalHttp?:boolean;message?:(value:string)=>string}):WhatsAppTransport {
  const endpoint=validateWhatsAppUrl(options.url,options.allowLocalHttp);
  async function request(url:URL,method:'POST'|'GET',body?:unknown){
    const config=jobSchema.parse({name:'WhatsApp authentication',url:url.toString(),method,
      headers:[{key:'x-api-key',value:options.apiKey},{key:'Content-Type',value:'application/json'}],
      bodyType:body===undefined?'none':'json',body:body===undefined?'':JSON.stringify(body),
      enabled:false,schedule:{type:'interval',minutes:5},timezone:'UTC',followRedirects:false});
    return executeHttp(config,options.allowHosts,AbortSignal.timeout(10_000));
  }
  function trackingUrl(value:unknown):string|undefined {
    if(typeof value!=='string'||value.length>4096)return;
    try{const url=validateWhatsAppUrl(new URL(value,endpoint).toString(),options.allowLocalHttp);if(url.origin===endpoint.origin)return url.toString();}catch{/* Untrusted provider metadata is never forwarded. */}
  }
  return {
    async send(code){
      const response=await request(endpoint,'POST',{phone:options.phone,message:options.message?options.message(code):`Seu código de acesso ao Scheduler é: ${code}`});
      if(response.status!==202)throw new Error('Solicitação de envio recusada.');
      // An accepted request remains usable even if optional tracking metadata is unavailable.
      try{const data=JSON.parse(response.body);return {trackingId:typeof data?.trackingId==='string'?data.trackingId.slice(0,200):undefined,statusUrl:trackingUrl(data?.statusUrl)};}catch{return {};}
    },
    async status(tracking){
      const url=trackingUrl(tracking.statusUrl);
      if(!url)return 'unknown';
      const response=await request(new URL(url),'GET');
      if(response.status!==200)return 'unknown';
      try{
        const value=JSON.parse(response.body)?.status;
        if(typeof value!=='string')return 'unknown';
        switch(value.toLowerCase()){
          case 'accepted':case 'queued':case 'pending':case 'processing':return 'accepted';
          case 'sent':return 'sent';
          case 'delivered':case 'read':return 'delivered';
          case 'failed':case 'error':return 'failed';
          default:return 'unknown';
        }
      }catch{return 'unknown';}
    }
  };
}

type Challenge={tokenHash:string;codeHash:string;expiresAt:number;attempts:number;ready:boolean;tracking:Tracking;deliveryStatus:DeliveryStatus;statusCheckedAt:number;statusRequest?:Promise<DeliveryStatus>};

// One replica, one configured administrator and one active code. Restarting invalidates pending codes only.
export class WhatsAppAuth {
  private pending?:Challenge;
  private nextSendAt=0;
  constructor(private transport:WhatsAppTransport,private now=Date.now){}
  clear(){this.pending=undefined;}
  async request(){
    const now=this.now();
    if(now<this.nextSendAt)throw new WhatsAppAuthError('Aguarde antes de solicitar outro código.',429,Math.ceil((this.nextSendAt-now)/1000));
    this.nextSendAt=now+RESEND_INTERVAL_MS;
    const token=randomBytes(32).toString('hex');
    const code=String(randomInt(0,1_000_000)).padStart(6,'0');
    const challenge:Challenge={tokenHash:tokenHash(token),codeHash:tokenHash(token+':'+code),expiresAt:now+CODE_TTL_MS,attempts:0,ready:false,tracking:{},deliveryStatus:'accepted',statusCheckedAt:now};
    this.pending=challenge;
    try{
      challenge.tracking=await this.transport.send(code);
      if(this.pending!==challenge)throw new Error('Código invalidado durante o envio.');
      challenge.ready=true;
      return {token,expiresAt:new Date(challenge.expiresAt).toISOString(),retryAfterSeconds:Math.max(0,Math.ceil((this.nextSendAt-this.now())/1000))};
    }catch{
      if(this.pending===challenge)this.clear();
      throw new WhatsAppAuthError('Não foi possível solicitar o código pelo WhatsApp. Tente novamente após um minuto.',502,Math.max(0,Math.ceil((this.nextSendAt-this.now())/1000)));
    }
  }
  private get(token:unknown){
    const challenge=this.pending;
    if(challenge&&challenge.expiresAt<=this.now())this.clear();
    if(!challenge||this.pending!==challenge||!challenge.ready||typeof token!=='string'||token.length!==64||tokenHash(token)!==challenge.tokenHash)
      throw new WhatsAppAuthError('Código inválido ou expirado. Solicite um novo código.');
    return challenge;
  }
  verify(token:unknown,code:string){
    const challenge=this.get(token);
    challenge.attempts++;
    const valid=timingSafeEqual(Buffer.from(challenge.codeHash,'hex'),Buffer.from(tokenHash(token+':'+code),'hex'));
    if(valid){this.clear();return;}
    if(challenge.attempts>=MAX_ATTEMPTS){this.clear();throw new WhatsAppAuthError('Limite de tentativas atingido. Solicite um novo código.');}
    throw new WhatsAppAuthError('Código inválido ou expirado.');
  }
  async status(token:unknown){
    const challenge=this.get(token);
    if(this.now()-challenge.statusCheckedAt<5000)return challenge.deliveryStatus;
    if(!challenge.statusRequest){
      challenge.statusCheckedAt=this.now();
      challenge.statusRequest=this.transport.status(challenge.tracking).catch(()=>'unknown' as const).then(status=>{challenge.deliveryStatus=status;return status;}).finally(()=>{challenge.statusRequest=undefined;});
    }
    return challenge.statusRequest;
  }
}
