import {randomUUID} from 'node:crypto';
import {get,put,list} from '@vercel/blob';
import {appendAccess,sheetsConfigured} from './sheets.js';
import {InputError} from './domain.js';

const prefix='dashghost/access/';
const options={access:'private',useCache:false};
const pathFor=record=>prefix+String(9_999_999_999_999-Date.parse(record.at)).padStart(13,'0')+'-'+record.id+'.json';
async function save(record,overwrite=false){
 await put(pathFor(record),JSON.stringify(record),{access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:overwrite});
}
async function getRecord(path){
 const r=await get(path,options);
 if(!r||r.statusCode!==200||!r.stream)throw new Error('Registro de acesso indisponível.');
 return new Response(r.stream).json();
}
export async function recordAccess(actor){
 const record={id:randomUUID(),at:new Date().toISOString(),name:actor.name,role:actor.role,synced:false};
 // The private log must be durable before the session is issued.
 await save(record);
 if(sheetsConfigured()){
  try{await appendAccess([record]);await save({...record,synced:true},true);}
  catch(err){console.warn('DashGhost: acesso registrado, Sheets pendente.');}
 }
 return record;
}
export async function listAccess(cursor){
 const result=await list({prefix,limit:30,...(cursor?{cursor}:{})});
 const records=await Promise.all(result.blobs.map(b=>getRecord(b.pathname)));
 records.sort((a,b)=>b.at.localeCompare(a.at));
 return {records,cursor:result.hasMore?result.cursor:null,sheetsConfigured:sheetsConfigured()};
}
export async function syncAccess(cursor){
 if(!sheetsConfigured())throw new InputError('Configure a conta de serviço do Google na Vercel para sincronizar.',503);
 const page=await listAccess(cursor);
 const pending=page.records.filter(r=>!r.synced);
 if(pending.length){
  await appendAccess(pending,{deduplicate:true});
  await Promise.all(pending.map(r=>save({...r,synced:true},true)));
 }
 return {synced:pending.length};
}
