import {authenticate,sessionToken,fromCookie,cookie,configured} from '../lib/auth.js';
import {read,write,ready,readImage} from '../lib/store.js';
import {InputError} from '../lib/domain.js';
import {MAX_CREATE_BYTES} from '../lib/attachments.js';
import {recordAccess,listAccess,syncAccess} from '../lib/access.js';
function send(res,status,body){
 res.setHeader('Cache-Control','private, no-store');
 return res.status(status).json(body);
}
function validOrigin(req){
 try{return new URL(req.headers.origin).host===req.headers.host && new URL(req.headers.origin).protocol==='https:';}catch{return false;}
}
function admin(actor){if(actor.role!=='admin')throw new InputError('Somente administradores podem acessar este recurso.',403);}
function cursorValue(v){if(v===undefined||v===null||v==='')return undefined;if(typeof v!=='string'||v.length>2000)throw new InputError('Página inválida.');return v;}
export default async function handler(req,res){
 try{
  const method=req.method;
  if(!['GET','POST'].includes(method)){res.setHeader('Allow','GET, POST');return send(res,405,{error:'Método não permitido.'});}
  if(method==='POST'){
   if(!validOrigin(req))throw new InputError('Origem não autorizada.',403);
   if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new InputError('Formato inválido.',415);
   if(Number(req.headers['content-length']||0)>MAX_CREATE_BYTES)throw new InputError('Dados muito grandes.',413);
   const payload=typeof req.body==='string'?JSON.parse(req.body):req.body;
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||Buffer.byteLength(JSON.stringify(payload))>(payload.action==='ticket.create'?MAX_CREATE_BYTES:20000))throw new InputError('Dados inválidos ou muito grandes.',413);
   if(payload.action==='login'){
    const actor=authenticate(payload.name,payload.code);
    if(!ready())throw new InputError('Banco compartilhado ainda não conectado.',503);
    await recordAccess(actor);
    res.setHeader('Set-Cookie',cookie(sessionToken(actor)));return send(res,200,{actor});
   }
   if(payload.action==='logout'){res.setHeader('Set-Cookie',cookie('',0));return send(res,200,{ok:true});}
   const actor=fromCookie(req.headers.cookie);
   if(!actor)throw new InputError('Entre novamente para continuar.',401);
   if(payload.action==='access.sync'){admin(actor);return send(res,200,await syncAccess(cursorValue(payload.cursor)));}
   return send(res,200,{actor,state:await write(payload,actor)});
  }
  const actor=fromCookie(req.headers.cookie);
  if(!actor)return send(res,401,{error:'Entre com o código da equipe.',configured:configured()&&ready()});
  const query=new URL(req.url,'https://dashghost.vercel.app').searchParams;
  if(query.has('image')){
   const image=await readImage(query.get('image'));
   if(!image)return send(res,404,{error:'Imagem não encontrada.'});
   res.setHeader('Cache-Control','private, no-store');
   res.setHeader('Content-Type',image.meta.type);
   res.setHeader('Content-Disposition','inline');
   res.setHeader('X-Content-Type-Options','nosniff');
   return res.status(200).end(image.bytes);
  }
  if(query.has('access')){admin(actor);return send(res,200,await listAccess(cursorValue(query.get('cursor'))));}
  const {state}=await read();
  return send(res,200,{actor,state});
 }catch(err){
  if(err instanceof SyntaxError)return send(res,400,{error:'JSON inválido.'});
  if(err instanceof InputError)return send(res,err.status,{error:err.message});
  console.error('DashGhost API:',err?.name||'Error');
  return send(res,503,{error:'Armazenamento temporariamente indisponível. Tente novamente.'});
 }
}
