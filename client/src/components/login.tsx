import {useEffect,useState} from 'react';
import {CalendarClock,MessageCircle} from 'lucide-react';
import {Button} from './ui/button.js';
import {Input} from './ui/input.js';
import {Label} from './ui/label.js';

type Api=<T=unknown>(path:string,method?:string,body?:unknown)=>Promise<T>;
type Challenge={expiresAt:string;retryAfterSeconds:number};
const deliveryMessages:Record<string,string>={
  accepted:'Solicitação aceita. A entrega ainda não foi confirmada.',
  sent:'Mensagem enviada pelo provedor. A entrega ainda não foi confirmada.',
  delivered:'Entrega confirmada pelo provedor.',
  failed:'O provedor informou falha no envio. Solicite outro código após o intervalo.',
  unknown:'Não foi possível confirmar a entrega. Se recebeu o código, você já pode entrar.'
};

export function Login({api,onAuthenticated}:{api:Api;onAuthenticated:()=>Promise<void>}){
  const [whatsappEnabled,setWhatsappEnabled]=useState(false);
  const [mode,setMode]=useState<'password'|'whatsapp'>('password');
  const [challenge,setChallenge]=useState<Challenge|null>(null);
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [resendAt,setResendAt]=useState(0);
  const [now,setNow]=useState(Date.now);
  const [delivery,setDelivery]=useState('accepted');
  useEffect(()=>{let active=true;void api<{whatsappEnabled:boolean}>('/auth/options').then(x=>{if(active)setWhatsappEnabled(x.whatsappEnabled);}).catch(()=>{});return()=>{active=false;};},[api]);
  useEffect(()=>{if(mode!=='whatsapp')return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[mode]);
  useEffect(()=>{
    if(mode!=='whatsapp'||!challenge)return;
    let active=true;
    const check=async()=>{
      if(Date.now()>=Date.parse(challenge.expiresAt))return;
      try{const result=await api<{deliveryStatus:string}>('/auth/whatsapp/status','POST',{});if(active)setDelivery(result.deliveryStatus);}
      catch{if(active)setDelivery('unknown');}
    };
    const timer=setInterval(()=>void check(),10_000);
    return()=>{active=false;clearInterval(timer);};
  },[api,mode,challenge]);
  const resendSeconds=Math.max(0,Math.ceil((resendAt-now)/1000));
  const expiresSeconds=challenge?Math.max(0,Math.ceil((Date.parse(challenge.expiresAt)-now)/1000)):0;
  async function requestCode(){
    setBusy(true);setError('');
    try{
      const result=await api<Challenge>('/auth/whatsapp/request','POST',{});
      const current=Date.now();setNow(current);setResendAt(current+result.retryAfterSeconds*1000);
      setChallenge(result);setCode('');setDelivery('accepted');
    }catch(e){
      const failure=e as Error&{retryAfterSeconds?:number};
      if(failure.retryAfterSeconds){const current=Date.now();setNow(current);setResendAt(current+failure.retryAfterSeconds*1000);}
      setError(failure.message);
    }finally{setBusy(false);}
  }
  return <main className="min-h-screen grid place-items-center p-4"><section className="panel w-full max-w-sm space-y-4">
    <CalendarClock size={32}/><h1>Scheduler</h1><p className="muted">Acesse suas tarefas agendadas.</p>
    {mode==='password'?<form className="space-y-4" onSubmit={async e=>{
      e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);setError('');
      try{await api('/login','POST',{username:form.get('username'),password:form.get('password')});await onAuthenticated();}
      catch(e){setError((e as Error).message);}finally{setBusy(false);}
    }}>
      <Label className="grid gap-1.5 text-sm font-medium">Usuário<Input name="username" autoComplete="username" defaultValue="admin" required/></Label>
      <Label className="grid gap-1.5 text-sm font-medium">Senha<Input name="password" type="password" autoComplete="current-password" required/></Label>
      <Button className="w-full" disabled={busy}>{busy?'Entrando…':'Entrar'}</Button>
    </form>:<div className="space-y-4">
      <h2>Acesso pelo WhatsApp</h2><p className="muted text-sm">Receba um código de uso único no número autorizado. Não é necessário informar a senha.</p>
      {challenge&&<form className="space-y-3" onSubmit={async e=>{
        e.preventDefault();setBusy(true);setError('');
        try{await api('/auth/whatsapp/verify','POST',{code});await onAuthenticated();}
        catch(e){setError((e as Error).message);}finally{setBusy(false);}
      }}>
        <p role="status" className="muted text-sm">{deliveryMessages[delivery]??deliveryMessages.unknown}</p>
        <Label className="grid gap-1.5 text-sm font-medium">Código de seis dígitos<Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} required/></Label>
        <p className="muted text-sm">{expiresSeconds>0?`Expira em ${Math.floor(expiresSeconds/60)}:${String(expiresSeconds%60).padStart(2,'0')}. Até cinco tentativas.`:'Código expirado. Solicite um novo código.'}</p>
        <Button className="w-full" disabled={busy||expiresSeconds===0||code.length!==6}>{busy?'Verificando…':'Entrar com o código'}</Button>
      </form>}
      <Button type="button" variant="outline" className="w-full" disabled={busy||resendSeconds>0} onClick={()=>void requestCode()}><MessageCircle size={16}/>{busy?'Solicitando…':resendSeconds>0?`Aguarde ${resendSeconds}s`:challenge?'Reenviar código':'Receber código pelo WhatsApp'}</Button>
      {challenge&&<p className="muted text-xs">Um novo envio invalida o código anterior. Use o mesmo navegador para entrar.</p>}
    </div>}
    {error&&<p role="alert" className="text-red-600">{error}</p>}
    {whatsappEnabled&&<Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={()=>{setMode(mode==='password'?'whatsapp':'password');setError('');}}>{mode==='password'?'Entrar sem senha pelo WhatsApp':'Entrar com usuário e senha'}</Button>}
  </section></main>;
}
