import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {InputError} from './domain.js';
const digest=s=>createHash('sha256').update(String(s)).digest();
const safe=(a,b)=>timingSafeEqual(digest(a),digest(b));
const secret=()=>process.env.GHOST_SESSION_SECRET||'';
export function configured(){return secret().length>=32 && (process.env.GHOST_TEAM_CODE||'').length>=16 && (process.env.GHOST_ADMIN_CODE||'').length>=16 && process.env.GHOST_TEAM_CODE!==process.env.GHOST_ADMIN_CODE;}
export function authenticate(name,code){
 if(!configured())throw new InputError('O administrador ainda precisa configurar o acesso privado.',503);
 if(typeof name!=='string'||!name.trim()||name.trim().length>80||typeof code!=='string'||code.length>256)throw new InputError('Informe seu nome e código.',400);
 let role;if(safe(code,process.env.GHOST_ADMIN_CODE))role='admin';else if(safe(code,process.env.GHOST_TEAM_CODE))role='member';else throw new InputError('Código incorreto.',401);
 return {name:name.trim(),role};
}
const sign=payload=>createHmac('sha256',secret()).update(payload).digest('base64url');
export function sessionToken(actor,now=Date.now()){
 const payload=Buffer.from(JSON.stringify({...actor,exp:now+12*60*60*1000})).toString('base64url');
 return payload+'.'+sign(payload);
}
export function verify(token,now=Date.now()){
 if(!configured()||!token||typeof token!=='string'||token.length>1500)return null;
 const [data,sig,...rest]=token.split('.');
 if(rest.length||!data||!sig||!safe(sig,sign(data)))return null;
 try{const a=JSON.parse(Buffer.from(data,'base64url'));if(a.exp<=now||!Number.isFinite(a.exp)||typeof a.name!=='string'||!['admin','member'].includes(a.role))return null;return {name:a.name,role:a.role};}catch{return null;}
}
export const cookie=(token,maxAge=43200)=>'ghost_session='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+maxAge;
export const fromCookie=header=>verify((header||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ghost_session='))?.slice('ghost_session='.length));
