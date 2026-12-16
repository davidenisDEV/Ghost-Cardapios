import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {initialState,mutate,InputError} from './lib/domain.js';
import {authenticate,sessionToken,fromCookie,cookie} from './lib/auth.js';
import {parseImages,imageById,MAX_CREATE_BYTES} from './lib/attachments.js';
const base=path.join(path.dirname(fileURLToPath(import.meta.url)),'public');
process.env.GHOST_TEAM_CODE||='local-equipe-teste-2026';
process.env.GHOST_ADMIN_CODE||='local-admin-teste-2026';
process.env.GHOST_SESSION_SECRET||='local-only-session-secret-not-for-production';
let state=initialState();const logs=[],images=new Map();
const port=process.env.PORT||3000;
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
const localCookie=(token,age)=>cookie(token,age).replace('; Secure','');
http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 const send=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
 try{
  if(url.pathname==='/api/ghost'){
   const actor=fromCookie(req.headers.cookie);
   if(req.method==='GET'){
    if(!actor)return send(401,{configured:true,error:'Entre com o código de teste.'});
    if(url.searchParams.has('image')){
     const id=url.searchParams.get('image'),meta=imageById(state,id);
     if(!meta||!images.has(id))return send(404,{error:'Imagem não encontrada.'});
     res.writeHead(200,{'Content-Type':meta.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(images.get(id));
    }
    if(url.searchParams.has('access')){
     if(actor.role!=='admin')return send(403,{error:'Apenas administradores.'});
     const start=Number(url.searchParams.get('cursor')||0);
     return send(200,{records:logs.slice(start,start+30),cursor:logs.length>start+30?String(start+30):null,sheetsConfigured:false});
    }
    return send(200,{actor,state});
   }
   if(req.method!=='POST'||req.headers.origin!=='http://localhost:'+port&&req.headers.origin!=='http://127.0.0.1:'+port)return send(403,{error:'Origem local necessária.'});
   let body='';for await(const chunk of req){body+=chunk;if(body.length>MAX_CREATE_BYTES)throw new InputError('Dados muito grandes.',413);}
   let c=JSON.parse(body);
   if(c.action==='login'){const a=authenticate(c.name,c.code);logs.unshift({id:randomUUID(),at:new Date().toISOString(),...a,synced:false});res.setHeader('Set-Cookie',localCookie(sessionToken(a),43200));return send(200,{actor:a});}
   if(c.action==='logout'){res.setHeader('Set-Cookie',localCookie('',0));return send(200,{ok:true});}
   if(!actor)return send(401,{error:'Entre novamente.'});
   if(c.action==='access.sync')return send(actor.role==='admin'?503:403,{error:'Conexão Google Sheets indisponível na avaliação local.'});
   const uploads=c.action==='ticket.create'?parseImages(c.attachments):[];
   if(c.action==='ticket.create')c={...c,attachments:uploads.map(a=>a.meta)};
   const removed=c.action==='ticket.delete'?state.tickets.find(t=>t.id===c.id):null;
   state=mutate(state,c,actor);
   for(const a of uploads)images.set(a.meta.id,a.bytes);
   for(const a of removed?.attachments||[])images.delete(a.id);
   return send(200,{actor,state});
  }
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!['index.html','style.css','app.js'].includes(name)){res.writeHead(404);return res.end('Not found');}
  res.writeHead(200,{'Content-Type':mime[path.extname(name)]});res.end(await fs.readFile(path.join(base,name)));
 }catch(e){send(e.status||400,{error:e.message});}
}).listen(port,'127.0.0.1',()=>console.log('DashGhost avaliação local: http://127.0.0.1:'+port+' (dados em memória, códigos LOCAIS: local-equipe-teste-2026 / local-admin-teste-2026)'));
