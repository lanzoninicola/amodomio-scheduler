import {useEffect,useState} from 'react';
import {Button} from './ui/button.js';
import {Input} from './ui/input.js';
import {Label} from './ui/label.js';
import {Checkbox} from './ui/checkbox.js';

type Settings={enabled:boolean;phone:string;providerConfigured:boolean};
export function NotificationSettings({api}:{api:<T=any>(path:string,method?:string,body?:unknown)=>Promise<T>}){
  const [settings,setSettings]=useState<Settings|null>(null);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;void api<Settings>('/settings/notifications').then(value=>{if(active)setSettings(value);}).catch(e=>{if(active)setError((e as Error).message);});return()=>{active=false;};},[api]);
  return <section className="panel max-w-lg space-y-4">
    <h2>Alertas de falha por WhatsApp</h2>
    <p className="muted text-sm">Um aviso por execução com falha, após esgotar as retentativas, para tarefas manuais e agendadas. Interrupções e execuções ignoradas não enviam avisos.</p>
    {settings?<form className="space-y-3" onSubmit={async event=>{
      event.preventDefault();setBusy(true);setError('');setSaved(false);
      try{setSettings(await api<Settings>('/settings/notifications','PUT',{enabled:settings.enabled,phone:settings.phone}));setSaved(true);}
      catch(e){setError((e as Error).message);}finally{setBusy(false);}
    }}>
      {!settings.providerConfigured&&<p role="status" className="text-amber-700 dark:text-amber-400">Configure AMODOMIO_API_KEY no servidor para permitir o envio pela API do Amodomio.</p>}
      <Label className="flex items-center gap-2"><Checkbox checked={settings.enabled} onCheckedChange={value=>{setSettings({...settings,enabled:value===true});setSaved(false);}}/> Avisar quando uma tarefa falhar</Label>
      <Label className="grid gap-1.5">Número de WhatsApp (DDI e DDD)
        <Input type="tel" autoComplete="tel" inputMode="numeric" pattern="[1-9][0-9]{9,14}" maxLength={15} required={settings.enabled} value={settings.phone} onChange={event=>{setSettings({...settings,phone:event.target.value});setSaved(false);}} aria-describedby="notification-phone-help"/>
      </Label>
      <p id="notification-phone-help" className="muted text-sm">Somente dígitos, incluindo código do país. Use um número autorizado a receber os alertas.</p>
      <Button disabled={busy}>{busy?'Salvando…':'Salvar alertas'}</Button>
      {saved&&<p role="status">Configurações salvas.</p>}
      <p className="muted text-sm">O aceite da API não confirma a entrega no WhatsApp. Falhas no envio do aviso não alteram o resultado da tarefa.</p>
    </form>:!error&&<p role="status">Carregando…</p>}
    {error&&<p role="alert" className="text-red-600">{error}</p>}
  </section>;
}
