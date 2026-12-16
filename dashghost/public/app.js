const $=q=>document.querySelector(q);
const pages={home:'Visão geral',bugs:'Bugs & melhorias',releases:'Versões',notes:'Notas da equipe',files:'Central de arquivos',access:'Histórico de acessos'};
const mods=['Demandas','Extrator','Macros','Fotos','DashGhost','Central de arquivos','Outro'];
const statuses=['Aberto','Em análise','Em correção','Em teste','Resolvido'];
const priorities=['Baixa','Média','Alta','Crítica'];
const kinds=['Bug','Melhoria','Informação'];
const repo='https://github.com/davidenisDEV/Ghost-Cardapios';
const apiUrl='/api/ghost';
const sheetUrl='https://docs.google.com/spreadsheets/d/1P2ULhW2m5UK01fuDPrQZDsVqqZOiEj0DBqTIBqzyzKk/edit#gid=60012026';
let accessData=null,accessLoading=false,accessError='',accessCursors=[null],images=[],imageBusy=false;
let actor=null,state=null,page='home',filters={q:'',status:'',module:'',kind:''},toastTimer,modalTicket=null,busy=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const cls=s=>String(s).toLowerCase().replaceAll(' ','-');
const date=v=>{try{return new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short',year:'numeric',timeZone:'America/Fortaleza'}).format(new Date(v.length===10?v+'T12:00:00Z':v));}catch{return '—';}};
const timestamp=v=>{try{return new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'America/Fortaleza'}).format(new Date(v));}catch{return '—';}};
const initial=v=>esc(String(v||'?').trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join(''));
const status=s=>'<span class="status '+esc(cls(s))+'">● '+esc(s)+'</span>';
const opt=(items,selected='')=>items.map(x=>'<option value="'+esc(x)+'"'+(x===selected?' selected':'')+'>'+esc(x)+'</option>').join('');
const admin=()=>actor?.role==='admin';
const action=(id,text,style='primary')=>'<button type="button" class="'+style+'" data-action="'+id+'">'+text+'</button>';
const link=(url,title,style='secondary')=>'<a class="'+style+'" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(title)+' ↗</a>';
const safeUrl=url=>{try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
const empty=(title,desc,icon='◎',button='')=>'<div class="empty"><span class="empty-symbol">'+icon+'</span><strong>'+title+'</strong><p>'+desc+'</p>'+button+'</div>';
function showToast(text,error=false){const t=$('#toast');t.textContent=text;t.classList.toggle('error',error);t.classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.add('hidden'),4200);}
function screenLogin(text=''){actor=null;state=null;page='home';accessData=null;accessCursors=[null];$('#shell').classList.add('hidden');$('#login').classList.remove('hidden');$('#loginError').textContent=text;if($('#modal').open)$('#modal').close();}
async function request(command,path=apiUrl){
 const response=await fetch(path,command?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command),credentials:'same-origin'}:{cache:'no-store',credentials:'same-origin'});
 let data;try{data=await response.json();}catch{data={error:'Servidor indisponível.'};}
 if(!response.ok){const error=new Error(data.error||'Falha na solicitação.');error.status=response.status;error.configured=data.configured;throw error;}
 return data;
}
async function sync(show=false){
 try{const result=await request();actor=result.actor;state=result.state;$('#login').classList.add('hidden');$('#shell').classList.remove('hidden');render();if(page==='access'&&admin())await loadAccess();if(show)showToast('Dados atualizados.');return true;}
 catch(error){if(error.status===401){screenLogin(error.configured===false?'O acesso ainda está em configuração. Contate o administrador.':show?'Sua sessão terminou. Entre novamente.':'');}else if(actor)showToast(error.message,true);else screenLogin(error.message);return false;}
}
$('#loginForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,btn=f.querySelector('button');btn.disabled=true;$('#loginError').textContent='';try{await request({action:'login',...Object.fromEntries(new FormData(f))});f.elements.code.value='';await sync();}catch(error){$('#loginError').textContent=error.message;}finally{btn.disabled=false;}});
const pageHead=(title,desc,button='')=>'<div class="page-head"><div><h1>'+title+'</h1><p>'+desc+'</p></div>'+button+'</div>';
function render(){
 if(!state||!actor)return;
 if(page==='access'&&!admin())page='home';
 $('#adminNav').classList.toggle('hidden',!admin());
 $('#bread').textContent=pages[page];$('#personName').textContent=actor.name;$('#personRole').textContent=admin()?'Administrador':'Colaborador';$('#avatar').textContent=actor.name.split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join('');
 $('#sideVersion').textContent='v'+(state.releases[0]?.version||'1.4.0');
 $('#navCount').textContent=state.tickets.filter(t=>t.status!=='Resolvido').length;
 document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page===page));
 $('#main').innerHTML=({home:homeView,bugs:bugsView,releases:releasesView,notes:notesView,files:filesView,access:accessView}[page])();
}
function metric(label,n,info,icon){return '<div class="metric"><div class="label"><span>'+label+'</span><span class="signal">'+icon+'</span></div><strong>'+n+'</strong><small>'+info+'</small></div>';}
function homeView(){
 const t=state.tickets,open=t.filter(x=>x.status==='Aberto').length,active=t.filter(x=>['Em análise','Em correção','Em teste'].includes(x.status)).length,done=t.filter(x=>x.status==='Resolvido').length,latest=state.releases[0];
 return pageHead('Olá, '+esc(actor.name.split(' ')[0])+'.','Acompanhe a evolução dos Ghosts e colabore com a equipe.',action('new-ticket','＋ Novo relato'))+
 '<section class="hero"><div><div class="hero-tag"><span class="live-dot"></span> '+(latest?'Ghost Cardápios v'+esc(latest.version):'Ghosts')+'</div><h2>'+esc(latest?.title||'Seu espaço de desenvolvimento')+'</h2><p>'+esc(latest?.summary||'Acompanhe as novidades e correções.')+'</p>'+action('go-releases','Ver notas da versão →','text-btn')+'</div><span class="hero-symbol">G</span></section>'+
 '<div class="metrics">'+metric('Relatos abertos',open,'Aguardando análise','◎')+metric('Em andamento',active,'Análise, correção e teste','↗')+metric('Resolvidos',done,'Correções encerradas','✓')+metric('Notas da equipe',state.notes.length,'Informações compartilhadas','▤')+'</div>'+
 '<div class="split"><section class="panel"><div class="panel-head"><h2>Relatos recentes</h2>'+action('go-bugs','Ver todos →','text-btn')+'</div>'+
 (t.length?t.slice(0,5).map(x=>'<div class="recent-row"><div><strong>'+esc(x.title)+'</strong><small>'+esc(x.module)+' · '+esc(x.author)+' · '+date(x.createdAt)+'</small></div><div>'+status(x.status)+' '+action('ticket:'+x.id,'Abrir','text-btn')+'</div></div>').join(''):empty('Nenhum relato por enquanto','Quando alguém registrar um bug ou melhoria, ele aparecerá aqui.','◎',action('new-ticket','Registrar primeiro relato','secondary')))+
 '</section><section class="panel"><div class="panel-head"><h2>Atividade da equipe</h2></div><div class="panel-body">'+(state.activity.length?state.activity.slice(0,6).map(a=>'<div class="activity"><span class="avatar">'+initial(a.actor)+'</span><div><p><strong>'+esc(a.actor)+'</strong> · '+esc(a.text)+'</p><small>'+timestamp(a.at)+'</small></div></div>').join(''):empty('Tudo em dia','As alterações do workspace vão aparecer aqui.','↻'))+'</div></section></div>'+
 '<h2 class="section-title">Módulos Ghosts</h2><div class="modules">'+[['Demandas','Monitoramento e alertas; atribuição manual.'],['Extrator','Extração de catálogos e menus.'],['Macros','Atalhos para atendimento.'],['Fotos','Extração de RAR e conversão local de imagens.']].map(([m,d])=>'<article class="module-card"><strong>'+m+'</strong><p>'+d+'</p><small>'+t.filter(x=>x.module===m&&x.status!=='Resolvido').length+' relato(s) ativo(s)</small></article>').join('')+'</div>';
}
function filterTickets(){const q=filters.q.toLowerCase().trim();return state.tickets.filter(t=>(!q||[t.title,t.description,t.author,t.version].some(s=>String(s||'').toLowerCase().includes(q)))&&(!filters.status||t.status===filters.status)&&(!filters.module||t.module===filters.module)&&(!filters.kind||t.kind===filters.kind));}
function ticketRows(){const list=filterTickets();return list.length?'<div class="table-wrap"><table class="table"><thead><tr><th>Relato</th><th>Módulo</th><th>Prioridade</th><th>Status</th><th>Atualizado</th><th></th></tr></thead><tbody>'+list.map(t=>'<tr><td><span class="table-title">'+esc(t.title)+'</span><small>'+esc(t.kind)+' · '+esc(t.author)+(t.version?' · v'+esc(t.version):'')+'</small></td><td>'+esc(t.module)+'</td><td><span class="priority '+esc(cls(t.priority))+'">● '+esc(t.priority)+'</span></td><td>'+status(t.status)+'</td><td class="muted">'+date(t.updatedAt)+'</td><td>'+action('ticket:'+t.id,'Abrir →','text-btn')+'</td></tr>').join('')+'</tbody></table></div>':empty('Nenhum resultado','Tente outros filtros ou registre um novo relato.','◎',action('new-ticket','Novo relato','secondary'));}
function bugsView(){return pageHead('Bugs & melhorias','Registre problemas, sugestões e acompanhe o andamento da correção.',action('new-ticket','＋ Novo relato'))+
 '<div class="toolbar"><input id="filterQ" aria-label="Pesquisar relatos" placeholder="Pesquisar título, versão ou autor..." value="'+esc(filters.q)+'"><select id="filterStatus" aria-label="Filtrar status"><option value="">Todos os status</option>'+opt(statuses,filters.status)+'</select><select id="filterModule" aria-label="Filtrar módulo"><option value="">Todos os módulos</option>'+opt(mods,filters.module)+'</select><select id="filterKind" aria-label="Filtrar tipo"><option value="">Todos os tipos</option>'+opt(kinds,filters.kind)+'</select></div><div class="panel" id="ticketRows">'+ticketRows()+'</div>';}
function releasesView(){return pageHead('Versões & atualizações','Histórico das versões do Ghost Cardápios e notas de lançamento.',admin()?action('new-release','＋ Publicar versão'):'')+'<div class="callout"><strong>Instalação manual:</strong> baixe o código pelo GitHub, extraia e mantenha a pasta original da extensão ao atualizar. Não remova a extensão antes de fazer backup das macros. '+link(repo+'/archive/refs/heads/main.zip','Baixar código atual','text-btn')+'</div><div class="release-list">'+state.releases.map((r,i)=>'<article class="panel release"><div><span class="release-version">v'+esc(r.version)+'</span> '+(i===0?'<span class="status resolvido">Último registro</span>':'')+'</div><h3>'+esc(r.title)+'</h3><p>'+esc(r.summary)+'</p><footer><span>'+date(r.date)+' · '+esc(r.author)+'</span>'+link(repo,'Ver repositório','text-btn')+'</footer></article>').join('')+'</div>';}
function notesView(){return pageHead('Notas da equipe','Compartilhe procedimentos, dicas, observações de testes e ideias.',action('new-note','＋ Nova nota'))+(state.notes.length?'<div class="card-grid">'+state.notes.map(n=>'<article class="panel note"><span class="status">'+esc(n.module)+'</span><h3>'+esc(n.title)+'</h3><p>'+esc(n.body)+'</p><footer><span>'+esc(n.author)+'</span><span>'+date(n.createdAt)+'</span></footer></article>').join('')+'</div>':'<div class="panel">'+empty('Nenhuma nota publicada','Adicione a primeira informação útil para os implementadores.','▤',action('new-note','Criar nota','secondary'))+'</div>');}
function pendingFile(title,desc,label='Aguardando validação'){return '<article class="file-card panel"><div class="file-icon">⤓</div><h3>'+title+'</h3><div class="file-body"><p>'+desc+'</p></div><footer><span class="status pending-chip">'+esc(label)+'</span></footer></article>';}
function filesView(){return pageHead('Central de arquivos','Downloads e referências autorizados para os implementadores.',admin()?action('new-file','＋ Cadastrar arquivo'):'')+
 '<div class="callout"><strong>Origem confiável.</strong> O instalador POS Printer Driver Setup V7.11 foi recebido, mas a verificação preliminar indicou divergência na assinatura digital. O download fica bloqueado até confirmar sua integridade e a compatibilidade. Não instale pacotes de fontes desconhecidas.</div>'+
 '<div class="callout"><strong>Arquivo recebido:</strong> POS Printer Driver Setup V7.11.exe · 2,7 MB · SHA-256: <span class="code">d33c2368e8b95f75b1bc3a8dcd35997082fc62757242d1f639c482696629c069</span>. Validação de segurança pendente.</div><h2 class="section-title">Ferramentas de trabalho</h2><div class="card-grid">'+
 '<article class="panel file-card"><div class="file-icon">G</div><h3>Ghost Cardápios — código atual</h3><div class="file-body"><p>Projeto completo no repositório oficial do Ghost. ZIP com o código-fonte da extensão e do DashGhost.</p></div><footer><span>GitHub · código-fonte</span>'+link(repo+'/archive/refs/heads/main.zip','Baixar ZIP')+'</footer></article>'+
 pendingFile('Driver POS-58','POS Printer Driver V7.11 recebido. Aguarda verificação de assinatura, fabricante e compatibilidade com impressoras de 58 mm.','Recebido · download bloqueado')+
 pendingFile('Driver POS-80','POS Printer Driver V7.11 recebido. Aguarda verificação de assinatura, fabricante e compatibilidade com impressoras de 80 mm.','Recebido · download bloqueado')+
 '</div><h2 class="section-title">Arquivos cadastrados</h2>'+
 (state.files.length?'<div class="card-grid">'+state.files.map(f=>'<article class="panel file-card"><div class="file-icon">⤓</div><h3>'+esc(f.title)+'</h3><span class="status">'+esc(f.category)+'</span><p>'+esc(f.description)+'</p><p class="sm">Origem declarada: '+esc(f.source)+'</p>'+(f.sha256?'<div class="code">SHA-256: '+esc(f.sha256)+'</div>':'')+'<footer>'+(safeUrl(f.url)?link(safeUrl(f.url),'Acessar / baixar'):'Link inválido')+(admin()?action('remove-file:'+f.id,'Retirar','danger'):'')+'</footer></article>').join('')+'</div>':'<div class="panel">'+empty('A biblioteca está pronta para receber arquivos','O administrador poderá cadastrar links e informar sua origem, compatibilidade e hash.','⤓')+'</div>');}

function accessView(){
 const content=accessLoading?'<div class="panel">'+empty('Carregando acessos','Aguarde um instante.','↻')+'</div>':accessError?'<div class="callout">'+esc(accessError)+'</div>':!accessData?'<div class="panel">'+empty('Histórico de acessos','Atualize os dados para consultar.','◉')+'</div>':
 '<div class="callout"><strong>Google Sheets:</strong> '+(accessData.sheetsConfigured?'Conexão configurada. Acessos pendentes podem ser sincronizados novamente nesta página.':'Conexão ainda não configurada. Os logins são registrados no armazenamento privado, sem perda dos dados.')+'</div>'+
 '<div class="panel"><div class="panel-head"><h2>Registros de login</h2>'+(accessData.sheetsConfigured?action('access-sync','Sincronizar pendentes','secondary'):'')+'</div>'+
 (accessData.records.length?'<div class="table-wrap"><table class="table"><thead><tr><th>Nome informado</th><th>Perfil</th><th>Data</th><th>Horário (Fortaleza)</th><th>Planilha</th></tr></thead><tbody>'+accessData.records.map(r=>'<tr><td><span class="table-title">'+esc(r.name)+'</span></td><td>'+esc(r.role==='admin'?'Administrador':'Colaborador')+'</td><td>'+date(r.at)+'</td><td>'+new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(r.at))+'</td><td><span class="status '+(r.synced?'resolvido':'pending-chip')+'">'+(r.synced?'Sincronizado':'Pendente')+'</span></td></tr>').join('')+'</tbody></table></div>':empty('Nenhum acesso registrado','Novos logins aparecerão aqui.','◉'))+
 '<div class="access-pager">'+(accessCursors.length>1?action('access-prev','← Anterior','secondary'):'')+'<span class="muted">Página '+accessCursors.length+'</span>'+(accessData.cursor?action('access-next','Próxima →','secondary'):'')+'</div></div>';
 return pageHead('Histórico de acessos','Registros privados de logins bem-sucedidos. O nome é informado pelo próprio usuário.',link(sheetUrl,'Abrir Google Sheets'))+content;
}
async function loadAccess(){
 if(!admin()||accessLoading)return;
 accessLoading=true;accessError='';if(page==='access')render();
 try{const cur=accessCursors.at(-1);accessData=await request(undefined,apiUrl+'?access=1'+(cur?'&cursor='+encodeURIComponent(cur):''));}
 catch(err){accessError=err.message;if(err.status===401)screenLogin('Sua sessão terminou. Entre novamente.');}
 finally{accessLoading=false;if(page==='access'&&admin())render();}
}
function imageInput(){return '<div class="wide print-box"><label>Prints do problema (opcional)<input id="printInput" type="file" accept="image/png,image/jpeg,image/webp" multiple></label><p class="muted sm">Até 3 imagens. Você também pode colar um print com Ctrl+V. Remova dados de clientes, senhas e tokens antes de enviar.</p><p id="printError" class="message" role="status"></p><div id="printPreviews" class="attachments"></div></div>';}
function renderImages(){
 const target=$('#printPreviews');if(!target)return;
 target.innerHTML=images.map((a,i)=>'<div class="attachment"><img src="'+esc(a.data)+'" alt="Prévia '+(i+1)+'"><span>'+esc(a.name)+'</span>'+action('remove-image:'+i,'Remover','danger')+'</div>').join('');
}
async function compressImage(file){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>15_000_000)throw new Error('Selecione uma imagem PNG, JPG ou WebP de até 15 MB.');
 const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file);});
 const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new Error('Imagem inválida.'));i.src=data;});
 if(img.width*img.height>45_000_000)throw new Error('A resolução da imagem é muito grande.');
 const c=document.createElement('canvas'),ctx=c.getContext('2d');let scale=Math.min(1,1920/Math.max(img.width,img.height));
 for(let n=0;n<6;n++){
  c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
  const encoded=c.toDataURL('image/jpeg',Math.max(.55,.86-n*.06));
  if(encoded.length<920000)return {name:String(file.name||'Print').replace(/\.[^.]+$/,'').slice(0,92)+'.jpg',data:encoded};
  scale*=.8;
 }
 throw new Error('Não foi possível reduzir o print; envie uma imagem menor.');
}
async function addImages(files){
 if(imageBusy||!$('#ticketForm'))return;
 const form=$('#ticketForm'),msg=$('#printError'),submit=form.querySelector('[type=submit]');
 if(files.length+images.length>3){msg.textContent='Limite de 3 prints por relato.';return;}
 imageBusy=true;submit.disabled=true;msg.textContent='Preparando imagens...';
 try{
  const results=await Promise.all(files.map(compressImage));
  if($('#ticketForm')!==form)return;
  images.push(...results);renderImages();msg.textContent='';
 }catch(err){if($('#ticketForm')===form)msg.textContent=err.message;}
 finally{if($('#ticketForm')===form){imageBusy=false;submit.disabled=false;}}
}
document.addEventListener('paste',e=>{
 if(!$('#ticketForm')||!e.clipboardData)return;
 const files=[...e.clipboardData.items].filter(x=>x.kind==='file'&&x.type.startsWith('image/')).map(x=>x.getAsFile()).filter(Boolean);
 if(files.length){e.preventDefault();void addImages(files);}
});

const modal=$('#modal');
function openForm(title,body,formId='editForm',submit='Salvar'){
 modalTicket=null;$('#modalContent').innerHTML='<div class="dialog-head"><h2>'+title+'</h2><button class="icon-button" data-action="close" aria-label="Fechar">×</button></div><div class="dialog-body"><form id="'+formId+'"><div class="form-grid">'+body+'</div><div class="form-actions">'+action('close','Cancelar','secondary')+'<button class="primary" type="submit">'+submit+'</button></div><p class="message" role="status"></p></form></div>';if(!modal.open)modal.showModal();
}
const input=(label,name,placeholder='',value='',wide=false,required=true,max=120)=>'<label class="'+(wide?'wide':'')+'">'+label+'<input name="'+name+'" placeholder="'+esc(placeholder)+'" value="'+esc(value)+'" maxlength="'+max+'" '+(required?'required':'')+'></label>';
const select=(label,name,items,selected='')=>'<label>'+label+'<select name="'+name+'">'+opt(items,selected)+'</select></label>';
const area=(label,name,placeholder='',required=true,max=3000)=>'<label class="wide">'+label+'<textarea name="'+name+'" placeholder="'+esc(placeholder)+'" maxlength="'+max+'" '+(required?'required':'')+'></textarea></label>';
function newTicket(){images=[];imageBusy=false;openForm('Novo relato',input('Título','title','Ex.: Falha ao salvar configurações','',true)+select('Tipo','kind',kinds)+select('Módulo','module',mods)+select('Prioridade','priority',priorities,'Média')+input('Versão (opcional)','version','1.3.2',state.releases[0]?.version||'',false,false,40)+area('Descrição','description','O que aconteceu? Não inclua nomes de clientes, tokens ou senhas.')+area('Como reproduzir (opcional)','steps','1. ...\n2. ...',false,2000)+imageInput(),'ticketForm','Registrar relato');}
function newNote(){openForm('Nova nota',input('Título','title','Título da informação','',true)+select('Módulo','module',mods)+area('Conteúdo','body','Informação, procedimento ou resultado de teste.',true,4000),'noteForm','Publicar nota');}
function newRelease(){openForm('Publicar notas de versão',input('Versão','version','1.4.0','',false,true,30)+input('Título','title','Resumo da atualização')+area('Alterações e validação','summary','Descreva correções, melhorias e testes.',true,4000),'releaseForm','Publicar notas');}
function newFile(){openForm('Cadastrar arquivo autorizado',input('Nome','title','Ex.: Driver POS-58 — fabricante','',true)+select('Categoria','category',['Driver','Aplicativo','Documento','Outro'])+input('Fabricante / origem','source','Site oficial ou repositório aprovado')+input('Link HTTPS','url','https://...','',true,true,2000)+area('Compatibilidade e instruções','description','Modelo e versão de Windows; como verificar / instalar.',true,1000)+input('SHA-256 (opcional)','sha256','64 caracteres hexadecimais','',true,false,64)+'<label class="wide check-label"><input required type="checkbox" name="reviewed">Confirmei a origem e a autorização de distribuição deste arquivo.</label>','fileForm','Cadastrar link');}
function ticketDetail(id){
 const t=state.tickets.find(x=>x.id===id);if(!t){showToast('Relato não encontrado.',true);return;}
 modalTicket=id;
 $('#modalContent').innerHTML='<div class="dialog-head"><h2>'+esc(t.title)+'</h2><button class="icon-button" data-action="close" aria-label="Fechar">×</button></div><div class="dialog-body"><div class="detail-meta">'+status(t.status)+'<span class="status">'+esc(t.kind)+' · '+esc(t.module)+'</span><span class="priority '+esc(cls(t.priority))+'">● '+esc(t.priority)+'</span></div><p class="muted sm">Registrado por '+esc(t.author)+' em '+timestamp(t.createdAt)+(t.version?' · versão '+esc(t.version):'')+'</p><div class="detail-desc">'+esc(t.description)+'</div>'+(t.steps?'<h3 class="detail-title">Como reproduzir</h3><div class="detail-desc">'+esc(t.steps)+'</div>':'')+(t.attachments?.length?'<h3 class="detail-title">Prints anexados ('+t.attachments.length+')</h3><div class="attachments">'+t.attachments.map(a=>'<a class="attachment" target="_blank" rel="noopener noreferrer" href="'+apiUrl+'?image='+encodeURIComponent(a.id)+'"><img loading="lazy" src="'+apiUrl+'?image='+encodeURIComponent(a.id)+'" alt="'+esc(a.name)+'"><span>'+esc(a.name)+' ↗</span></a>').join('')+'</div>':'')+(admin()?'<div class="delete-zone">'+action('delete-ticket:'+t.id,'Excluir relato','danger')+'</div>':'')+'<h3 class="detail-title">Alterar status</h3><form id="statusForm"><div class="form-grid"><label class="wide">Status<select name="status">'+opt(statuses,t.status)+'</select></label></div><div class="form-actions"><button class="secondary" type="submit">Salvar status</button></div><p class="message" role="status"></p></form><h3 class="detail-title">Comentários e atualizações ('+t.comments.length+')</h3><form id="commentForm">'+area('Adicionar comentário','text','Resultado de teste, contexto ou sugestão.',true,2000)+'<div class="form-actions"><button class="primary" type="submit">Enviar comentário</button></div><p class="message" role="status"></p></form>'+t.comments.map(c=>'<div class="comment"><strong>'+esc(c.author)+'</strong><small>'+timestamp(c.at)+'</small><p>'+esc(c.text)+'</p></div>').join('')+'</div>';if(!modal.open)modal.showModal();
}
function nav(p){if(!pages[p]||(p==='access'&&!admin()))return;page=p;render();if(p==='access')loadAccess();$('.sidebar').classList.remove('open');$('#main').focus({preventScroll:true});window.scrollTo({top:0});}
document.addEventListener('click',async e=>{
 const node=e.target.closest('[data-page],[data-action]');if(!node)return;
 if(node.dataset.page){nav(node.dataset.page);return;}
 const [act,id]=node.dataset.action.split(':');
 if(act.startsWith('go-'))return nav(act.slice(3));
 if(act==='new-ticket')return newTicket();if(act==='new-note')return newNote();if(act==='new-release'&&admin())return newRelease();if(act==='new-file'&&admin())return newFile();if(act==='ticket')return ticketDetail(id);if(act==='close'){modal.close();return;}
 if(act==='delete-ticket'&&admin()&&confirm('Excluir este relato e seus comentários e prints? A ação não pode ser desfeita.')){if(busy)return;busy=true;node.disabled=true;try{const r=await request({action:'ticket.delete',id});state=r.state;modal.close();modalTicket=null;render();showToast('Relato excluído.');}catch(err){showToast(err.message,true);}finally{busy=false;node.disabled=false;}return;}
 if(act==='remove-image'){images.splice(Number(id),1);renderImages();return;}
 if(act==='access-next'&&accessData?.cursor&&!accessLoading){accessCursors.push(accessData.cursor);return loadAccess();}
 if(act==='access-prev'&&accessCursors.length>1&&!accessLoading){accessCursors.pop();return loadAccess();}
 if(act==='access-sync'&&admin()&&!accessLoading){node.disabled=true;try{const r=await request({action:'access.sync',cursor:accessCursors.at(-1)});await loadAccess();showToast(r.synced+' acesso(s) sincronizado(s).');}catch(err){showToast(err.message,true);}finally{node.disabled=false;}return;}
 if(act==='remove-file'&&admin()&&confirm('Retirar este link da central de arquivos?')){try{const r=await request({action:'file.remove',id});state=r.state;render();showToast('Arquivo retirado.');}catch(err){showToast(err.message,true);}}
});
document.addEventListener('input',e=>{if(e.target.id==='filterQ'){filters.q=e.target.value;$('#ticketRows').innerHTML=ticketRows();}});
document.addEventListener('change',e=>{if(e.target.id==='printInput'){const files=[...e.target.files];e.target.value='';void addImages(files);return;}const map={filterStatus:'status',filterModule:'module',filterKind:'kind'};if(map[e.target.id]){filters[map[e.target.id]]=e.target.value;$('#ticketRows').innerHTML=ticketRows();}});
const actions={ticketForm:'ticket.create',noteForm:'note.create',releaseForm:'release.create',fileForm:'file.create',statusForm:'ticket.status',commentForm:'ticket.comment'};
modal.addEventListener('submit',async e=>{
 const f=e.target,act=actions[f.id];if(!act)return;e.preventDefault();if(busy||imageBusy)return;busy=true;const btn=f.querySelector('button[type=submit]'),msg=f.querySelector('.message');btn.disabled=true;msg.textContent='';
 try{
  const obj=Object.fromEntries(new FormData(f));if(act==='ticket.create')obj.attachments=images;if(act==='file.create')obj.reviewed=Boolean(obj.reviewed);
  if(act==='ticket.status'||act==='ticket.comment')obj.id=modalTicket;
  const r=await request({action:act,...obj});state=r.state;render();
  if(modalTicket&&['ticket.status','ticket.comment'].includes(act))ticketDetail(modalTicket);else {modal.close();images=[];}showToast('Alteração salva para a equipe.');
 }catch(err){if(err.status===401)screenLogin('Sua sessão terminou. Entre novamente.');else msg.textContent=err.message;}finally{busy=false;btn.disabled=false;}
});
$('#syncBtn').addEventListener('click',()=>sync(true));$('#logoutBtn').addEventListener('click',async()=>{try{await request({action:'logout'});screenLogin();}catch(err){showToast(err.message,true);}});
$('#mobileMenu').addEventListener('click',()=>$('.sidebar').classList.toggle('open'));
try{document.body.classList.toggle('light',localStorage.getItem('dashghost-theme')==='light');}catch{}
$('#themeBtn').addEventListener('click',()=>{const light=document.body.classList.toggle('light');try{localStorage.setItem('dashghost-theme',light?'light':'dark');}catch{}});
sync();
