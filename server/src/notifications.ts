import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {seal,unseal} from './crypto.js';

export const notificationSchema=z.object({
  enabled:z.boolean(),
  phone:z.string().regex(/^(?:[1-9][0-9]{9,14})?$/,{message:'Informe DDI e DDD, somente dígitos (10 a 15).'}),
}).strict().refine(v=>!v.enabled||Boolean(v.phone),{message:'Informe o número para ativar os alertas.',path:['phone']});
export type NotificationSettings=z.infer<typeof notificationSchema>;

// Stored next to SQLite on the same persistent volume, without changing its schema.
export class NotificationSettingsStore {
  constructor(private path:string,private key:string){}
  async read():Promise<NotificationSettings>{
    try{return notificationSchema.parse(unseal(await readFile(this.path,'utf8'),this.key));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return {enabled:false,phone:''};throw error;}
  }
  async save(input:unknown){
    const settings=notificationSchema.parse(input);
    const temporary=this.path+'.'+randomUUID()+'.tmp';
    try{await writeFile(temporary,seal(settings,this.key),{mode:0o600,flag:'wx'});await rename(temporary,this.path);}
    finally{await unlink(temporary).catch(()=>{});}
    return settings;
  }
}

export function failureMessage(failure:{jobId:string;executionId:string;status:string;attempt:number;httpStatus?:number}){
  // No destination URL, request data, provider response or arbitrary error text.
  return ['Scheduler: falha na tarefa.',`Tarefa: ${failure.jobId}`,`Execução: ${failure.executionId}`,
    `Resultado: ${failure.status}`,`Tentativas: ${failure.attempt}`,
    ...(failure.httpStatus===undefined?[]:[`HTTP: ${failure.httpStatus}`]),
    'Consulte os detalhes no histórico do Scheduler.'].join('\n');
}
