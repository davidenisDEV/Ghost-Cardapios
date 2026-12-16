import {createSign} from 'node:crypto';
import {InputError} from './domain.js';

export const spreadsheetId='1P2ULhW2m5UK01fuDPrQZDsVqqZOiEj0DBqTIBqzyzKk';
const sheetApi='https://sheets.googleapis.com/v4/spreadsheets/'+spreadsheetId+'/values/';
const tokenUrl='https://oauth2.googleapis.com/token';
const scope='https://www.googleapis.com/auth/spreadsheets';
const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const timeout=()=>AbortSignal.timeout(7000);
let cached;
export function sheetsConfigured(env=process.env){
 try{const c=JSON.parse(env.GHOST_GOOGLE_SERVICE_ACCOUNT_JSON||'');return c.type==='service_account'&&typeof c.client_email==='string'&&typeof c.private_key==='string'&&c.private_key.includes('PRIVATE KEY');}catch{return false;}
}
export function accessRow(record){
 const parts=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(record.at));
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return [p.day+'/'+p.month+'/'+p.year,p.hour+':'+p.minute+':'+p.second,record.name,record.role==='admin'?'Administrador':'Colaborador',record.id];
}
async function token(){
 if(!sheetsConfigured())throw new InputError('Conexão Google Sheets ainda não configurada.',503);
 const c=JSON.parse(process.env.GHOST_GOOGLE_SERVICE_ACCOUNT_JSON);
 if(cached?.email===c.client_email&&cached.expires>Date.now()+60_000)return cached.value;
 const iat=Math.floor(Date.now()/1000);
 const data=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iss:c.client_email,scope,aud:tokenUrl,iat,exp:iat+3600});
 const assertion=data+'.'+createSign('RSA-SHA256').update(data).end().sign(c.private_key,'base64url');
 const response=await fetch(tokenUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:timeout()});
 if(!response.ok)throw new Error('Google OAuth '+response.status);
 const result=await response.json();
 if(typeof result.access_token!=='string')throw new Error('Google OAuth inválido');
 cached={email:c.client_email,value:result.access_token,expires:Date.now()+Math.min(Number(result.expires_in)||3600,3600)*1000};
 return cached.value;
}
async function google(path,options={}){
 const response=await fetch(sheetApi+path,{...options,headers:{'Authorization':'Bearer '+await token(),'Content-Type':'application/json'},signal:timeout()});
 if(!response.ok){if(response.status===401)cached=null;throw new Error('Google Sheets '+response.status);}
 return response.json();
}
export async function appendAccess(records,{deduplicate=false}={}){
 if(!records.length)return;
 let pending=records;
 if(deduplicate){
  const existing=await google(encodeURIComponent('Acessos!E2:E'));
  const ids=new Set((existing.values||[]).map(row=>row[0]));
  pending=records.filter(r=>!ids.has(r.id));
 }
 if(!pending.length)return;
 const info=await google(encodeURIComponent('Acessos!A:E')+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{method:'POST',body:JSON.stringify({majorDimension:'ROWS',values:pending.map(accessRow)})});
 if(info.updates?.updatedRows!==pending.length)throw new Error('Google Sheets: gravação incompleta');
}
