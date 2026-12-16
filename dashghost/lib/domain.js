import {randomUUID} from 'node:crypto';
export const modules = ['Demandas','Extrator','Macros','Fotos','DashGhost','Central de arquivos','Outro'];
export const statuses = ['Aberto','Em análise','Em correção','Em teste','Resolvido'];
export const priorities = ['Baixa','Média','Alta','Crítica'];
export const kinds = ['Bug','Melhoria','Informação'];
export class InputError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const shippedRelease = Object.freeze({id:'v132',version:'1.3.2',date:'2026-12-16',title:'Monitoramento com atribuição manual',summary:'A atribuição automática individual e em equipe foi removida para manter a distribuição justa de demandas. O Ghost continua recarregando a fila, filtrando e alertando sobre novos cardápios Pendentes e Livres. Ao clicar na notificação, volte à fila e assuma manualmente. Extrator, Macros, tema e preferências preservados. Testes simulados aprovados; validação no CW Engine real pendente.',author:'Ghosts',createdAt:'2026-12-16T19:03:03Z'});
const photoRelease = Object.freeze({id:'v140',version:'1.4.0',date:'2026-12-16',title:'Ghost Fotos — RAR e conversão de imagens',summary:'Novo módulo Fotos: arraste um RAR, escolha a pasta de destino, nome e formato de saída. PNG e JPEG/JPG existentes são copiados sem recodificar; outros formatos compatíveis são convertidos em PNG ou JPEG. Os arquivos são salvos separadamente em uma nova pasta, com relatório de erros e nomes duplicados protegidos. Processamento local, sem upload. Demandas permanece somente com alertas; Extrator e Macros preservados.',author:'Ghosts',createdAt:'2026-12-16T20:34:00Z'});
// A published extension release must also appear for existing workspaces.
export function mergeShippedReleases(state){
 const missing=[photoRelease,shippedRelease].filter(release=>!state.releases.some(r=>r.version===release.version));
 if(!missing.length)return state;
 const releases=[...missing.map(r=>({...r})),...state.releases].sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')));
 return {...state,releases};
}
export function initialState(){
 return mergeShippedReleases({revision:0,tickets:[],notes:[],releases:[
  {id:'v131',version:'1.3.1',date:'2026-12-16',title:'Compatibilidade multiusuário',summary:'Perfil individual, botão ME ATRIBUIR para a própria conta, limite de demandas por pessoa e diagnóstico de erros. Testes simulados aprovados; validação em contas reais em andamento.',author:'Ghosts',createdAt:'2026-12-16T12:00:00Z'},
  {id:'v130',version:'1.3.0',date:'2026-12-09',title:'Ghost Macros',summary:'Nova tela de macros de atendimento, grupos, atalhos e importação/exportação JSON. Integração com Demandas e Extrator.',author:'Ghosts',createdAt:'2026-12-09T12:00:00Z'}
 ],files:[],activity:[]});
}
function str(v,label,max=200,required=true){
 if(typeof v!=='string') throw new InputError(label+' inválido.');
 const s=v.trim();
 if((required&&!s)||s.length>max)throw new InputError(label+' deve ter '+(required?'entre 1 e ':'até ')+max+' caracteres.');
 return s;
}
function pick(v,options,label){if(!options.includes(v))throw new InputError(label+' inválido.');return v;}
function admin(actor){if(actor.role!=='admin')throw new InputError('Apenas administradores podem realizar esta ação.',403);}
function addActivity(state,actor,text,at){state.activity.unshift({id:randomUUID(),actor:actor.name,text,at});state.activity=state.activity.slice(0,100);}
export function mutate(previous,cmd,actor,clock=new Date()){
 if(!cmd||typeof cmd!=='object'||Array.isArray(cmd))throw new InputError('Dados inválidos.');
 if(!actor?.name||!['member','admin'].includes(actor.role))throw new InputError('Sessão inválida.',401);
 const s=structuredClone(previous),at=clock.toISOString(),id=randomUUID();
 if(cmd.action==='ticket.create'){
  if(s.tickets.length>=600)throw new InputError('Limite da primeira versão atingido. Contate o administrador.',409);
  const t={id,title:str(cmd.title,'Título',120),module:pick(cmd.module,modules,'Módulo'),kind:pick(cmd.kind,kinds,'Tipo'),priority:pick(cmd.priority,priorities,'Prioridade'),version:str(cmd.version||'','Versão',40,false),description:str(cmd.description,'Descrição',3000),steps:str(cmd.steps||'','Passos',2000,false),status:'Aberto',author:actor.name,createdAt:at,updatedAt:at,comments:[],attachments:Array.isArray(cmd.attachments)?cmd.attachments:[]};
  s.tickets.unshift(t);addActivity(s,actor,'Registrou: '+t.title,at);
 }else if(cmd.action==='ticket.delete'){
  admin(actor);const t=s.tickets.find(t=>t.id===cmd.id);if(!t)throw new InputError('Relato não encontrado.',404);
  s.tickets=s.tickets.filter(t=>t.id!==cmd.id);addActivity(s,actor,'Excluiu um relato.',at);
 }else if(cmd.action==='ticket.status'||cmd.action==='ticket.comment'){
  const t=s.tickets.find(t=>t.id===cmd.id);if(!t)throw new InputError('Relato não encontrado.',404);
  if(cmd.action==='ticket.status'){
   const target=pick(cmd.status,statuses,'Status');const before=t.status;
   if(target===before) return s;
   t.status=target;t.comments.unshift({id,author:actor.name,text:'Status: '+before+' → '+target,at,system:true});
   addActivity(s,actor,t.title+' → '+target,at);
  }else{
   if(t.comments.length>=150)throw new InputError('Limite de comentários atingido.',409);
   t.comments.unshift({id,author:actor.name,text:str(cmd.text,'Comentário',2000),at});
   addActivity(s,actor,'Comentou: '+t.title,at);
  }
  t.updatedAt=at;
 }else if(cmd.action==='note.create'){
  if(s.notes.length>=300)throw new InputError('Limite de notas atingido.',409);
  const note={id,title:str(cmd.title,'Título',120),body:str(cmd.body,'Nota',4000),module:pick(cmd.module,modules,'Módulo'),author:actor.name,createdAt:at};
  s.notes.unshift(note);addActivity(s,actor,'Adicionou a nota: '+note.title,at);
 }else if(cmd.action==='release.create'){
  admin(actor);
  const version=str(cmd.version,'Versão',30);if(!/^\d+\.\d+\.\d+(?:[-.][a-zA-Z0-9.-]+)?$/.test(version))throw new InputError('Informe a versão, por exemplo 1.3.2.');
  if(s.releases.some(r=>r.version===version))throw new InputError('Versão já registrada.',409);
  s.releases.unshift({id,version,title:str(cmd.title,'Título',120),summary:str(cmd.summary,'Notas',4000),date:at.slice(0,10),author:actor.name,createdAt:at});
  addActivity(s,actor,'Publicou notas da versão '+version,at);
 }else if(cmd.action==='file.create'){
  admin(actor);
  const raw=str(cmd.url,'Endereço',2000);let u;try{u=new URL(raw);}catch{throw new InputError('Link inválido.');}
  if(u.protocol!=='https:'||u.username||u.password||u.port)throw new InputError('Utilize um link HTTPS de origem confiável.');
  const sha256=str(cmd.sha256||'','SHA-256',64,false);if(sha256&&!/^[0-9a-f]{64}$/i.test(sha256))throw new InputError('SHA-256 deve ter 64 caracteres hexadecimais.');
  if(s.files.length>=300)throw new InputError('Limite de arquivos atingido.',409);
  const f={id,title:str(cmd.title,'Nome do arquivo',120),category:pick(cmd.category,['Driver','Aplicativo','Documento','Outro'],'Categoria'),source:str(cmd.source,'Fabricante / origem',120),url:u.href,description:str(cmd.description,'Compatibilidade / instruções',1000),sha256,author:actor.name,createdAt:at};
  if(cmd.reviewed!==true)throw new InputError('Confirme que verificou a origem e a autorização de distribuição.');
  s.files.unshift(f);addActivity(s,actor,'Cadastrou: '+f.title,at);
 }else if(cmd.action==='file.remove'){
  admin(actor);const f=s.files.find(f=>f.id===cmd.id);if(!f)throw new InputError('Arquivo não encontrado.',404);
  s.files=s.files.filter(x=>x.id!==cmd.id);addActivity(s,actor,'Retirou da central: '+f.title,at);
 }else throw new InputError('Ação desconhecida.');
 s.revision=(Number(s.revision)||0)+1;
 if(Buffer.byteLength(JSON.stringify(s))>2_000_000)throw new InputError('Espaço lógico do painel atingido. Contate o administrador.',409);
 return s;
}
