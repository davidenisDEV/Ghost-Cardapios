import {get,put,del} from '@vercel/blob';
import {initialState,mutate,InputError,mergeShippedReleases} from './domain.js';
import {parseImages,imagePath,imageById} from './attachments.js';
const path='dashghost/state-v1.json';
const options={access:'private',useCache:false};
export const ready=()=>Boolean(process.env.BLOB_READ_WRITE_TOKEN||(process.env.BLOB_STORE_ID&&process.env.VERCEL_OIDC_TOKEN));
export async function read(){
 if(!ready())throw new InputError('Banco compartilhado ainda não conectado.',503);
 const result=await get(path,options);
 if(!result)return {state:initialState(),etag:null};
 if(result.statusCode!==200||!result.stream)throw new Error('Não foi possível ler os dados.');
 const state=await new Response(result.stream).json();
 if(!Array.isArray(state.tickets)||!Array.isArray(state.notes)||!Array.isArray(state.releases)||!Array.isArray(state.files)||!Array.isArray(state.activity))throw new Error('Formato de dados desconhecido.');
 return {state:mergeShippedReleases(state),etag:result.blob.etag};
}
export async function write(cmd,actor){
 let uploads=[];
 if(cmd.action==='ticket.create'){
  uploads=parseImages(cmd.attachments);
  cmd={...cmd,attachments:uploads.map(a=>a.meta)};
  // Validate text and quota before creating any files.
  const {state}=await read();mutate(state,cmd,actor);
  const written=[];
  try{for(const a of uploads){await put(imagePath(a.meta.id),a.bytes,{access:'private',contentType:a.meta.type,addRandomSuffix:false,allowOverwrite:false});written.push(imagePath(a.meta.id));}}
  catch(err){try{if(written.length)await del(written);}catch{}throw err;}
 }

 // Re-read and apply the operation on latest state. Conditional write prevents lost updates.
 for(let i=0;i<4;i++){
  const {state,etag}=await read();
  const result=mutate(state,cmd,actor);
  try{
   await put(path,JSON.stringify(result),{access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})});
   if(cmd.action==='ticket.delete'){
    const removed=state.tickets.find(t=>t.id===cmd.id);
    const paths=(removed?.attachments||[]).map(a=>imagePath(a.id));
    if(paths.length)try{await del(paths);}catch{console.warn('DashGhost: limpeza de imagens pendente.');}
   }
   return result;
  }catch(err){
   if(/precondition|already exists|overwrite|conflict/i.test(String(err?.name)+' '+String(err?.message))){
    if(i===3)throw new InputError('Outra atualização aconteceu ao mesmo tempo. Tente novamente.',409);
    await new Promise(resolve=>setTimeout(resolve,50*(i+1)));continue;
   }
   throw err;
  }
 }
}

export async function readImage(id){
 const {state}=await read();
 const meta=imageById(state,id);
 if(!meta)return null;
 const result=await get(imagePath(id),options);
 if(!result||result.statusCode!==200||!result.stream)return null;
 return {meta,bytes:Buffer.from(await new Response(result.stream).arrayBuffer())};
}
