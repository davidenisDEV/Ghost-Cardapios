const $ = (s) => document.querySelector(s);
const form = $("#macroForm"), triggerInput = $("#macroTrigger"), textInput = $("#macroText"), categoryInput = $("#macroCategory"), originalInput = $("#originalTrigger");
const list = $("#macroList"), status = $("#status"), cancelButton = $("#cancelEdit"), search = $("#search"), categoryFilters = $("#categoryFilters"), count = $("#count"), categoriesList = $("#categories");
let macros = {}, settings = defaultSettings(), activeCategory = "TODAS";

init().catch(e=>showStatus(e.message,true));
async function init(){
  const data = await chrome.storage.local.get({ghostMacros:null, ghostMacroSettings:defaultSettings()});
  const firstRun = data.ghostMacros == null;
  macros = firstRun ? rwolfCloneDefaults() : normalizeMacros(data.ghostMacros);
  settings = {...defaultSettings(), ...(data.ghostMacroSettings||{})};
  await chrome.storage.local.set({ghostMacros:macros, ghostMacroSettings:settings}); renderAll(); loadSettingsUI();
}
function defaultSettings(){return {triggerSpace:true, triggerEnter:false, triggerTab:false, suggestionsEnabled:true};}
function normalizeMacros(raw){const out={}; for(const [k,v] of Object.entries(raw||{})){const key=sanitizeTrigger(k); if(!key) continue; out[key]=typeof v==='string'?{text:v,category:'GERAL'}:{text:String(v?.text||''),category:String(v?.category||'GERAL').trim().toUpperCase()||'GERAL'};} return out;}
function sanitizeTrigger(v){return String(v||'').trim().replace(/^\/+/, '').replace(/\s+/g,'-').toLowerCase();}

form.addEventListener('submit', async e=>{e.preventDefault(); const key=sanitizeTrigger(triggerInput.value), original=originalInput.value, text=textInput.value, category=(categoryInput.value.trim()||'GERAL').toUpperCase();
 if(!/^[a-z0-9_-]+$/i.test(key)) return showStatus('Use letras, números, hífen ou underline no atalho.', true); if(!text.trim()) return showStatus('Digite o texto da macro.',true); if(key!==original && Object.hasOwn(macros,key)) return showStatus(`A macro /${key} já existe.`,true);
 if(original && original!==key) delete macros[original]; macros[key]={text,category}; await saveAll(); resetForm(); showStatus(`Macro /${key} salva.`);
});
$('#newMacro').addEventListener('click',()=>{document.querySelector('[data-tab="macros"]').click(); resetForm(); triggerInput.focus();}); cancelButton.addEventListener('click',resetForm); search.addEventListener('input',renderList);

document.querySelectorAll('.tab').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.tab,.tab-panel').forEach(x=>x.classList.remove('active')); btn.classList.add('active'); $(`#tab-${btn.dataset.tab}`).classList.add('active');}));

async function saveAll(){await chrome.storage.local.set({ghostMacros:macros,ghostMacroSettings:settings}); const saved=await chrome.storage.local.get({ghostMacros:{},ghostMacroSettings:defaultSettings()}); macros=normalizeMacros(saved.ghostMacros); settings={...defaultSettings(),...(saved.ghostMacroSettings||{})};  renderAll();}
function renderAll(){renderCategories(); renderList();}
function getCategories(){return [...new Set(Object.values(macros).map(m=>m.category||'GERAL'))].sort();}
function renderCategories(){const cats=getCategories(); categoriesList.replaceChildren(...cats.map(c=>{const o=document.createElement('option');o.value=c;return o;})); categoryFilters.replaceChildren(); ['TODAS',...cats].forEach(c=>{const b=document.createElement('button'); b.type='button'; b.className='chip'+(activeCategory===c?' active':''); b.textContent=c; b.addEventListener('click',()=>{activeCategory=c;renderCategories();renderList();}); categoryFilters.append(b);});}
function renderList(){list.replaceChildren(); const q=search.value.trim().toLowerCase(); let entries=Object.entries(macros).filter(([k,m])=>(activeCategory==='TODAS'||m.category===activeCategory)&&(!q||k.includes(q)||m.category.toLowerCase().includes(q)||m.text.toLowerCase().includes(q))).sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true})); count.textContent=`(${entries.length}/${Object.keys(macros).length})`;
 if(!entries.length){const e=document.createElement('div');e.className='empty';e.textContent='Nenhuma macro encontrada.';list.append(e);return;}
 for(const [key,m] of entries){const card=document.createElement('article');card.className='macro-card';const top=document.createElement('div');top.className='macro-top';const keyEl=document.createElement('div');keyEl.className='macro-key';keyEl.textContent=`/${key}`;const cat=document.createElement('span');cat.className='category';cat.textContent=m.category;top.append(keyEl,cat);const content=document.createElement('div');content.className='macro-text';content.textContent=m.text;const actions=document.createElement('div');actions.className='card-actions';actions.append(makeButton('Copiar','secondary',()=>copyMacro(m.text)),makeButton('Editar','secondary',()=>editMacro(key)),makeButton('Excluir','danger',()=>deleteMacro(key)));card.append(top,content,actions);list.append(card);}}
function makeButton(label,cls,fn){const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.addEventListener('click',fn);return b;}
async function copyMacro(text){await navigator.clipboard.writeText(expandBuiltins(text));showStatus('Texto copiado.');}
function editMacro(key){originalInput.value=key;triggerInput.value=key;textInput.value=macros[key].text;categoryInput.value=macros[key].category;cancelButton.classList.remove('hidden');window.scrollTo({top:0,behavior:'smooth'});textInput.focus();}
async function deleteMacro(key){if(!confirm(`Excluir a macro /${key}?`))return;delete macros[key];await saveAll();if(originalInput.value===key)resetForm();showStatus(`Macro /${key} excluída.`);}
function resetForm(){form.reset();originalInput.value='';cancelButton.classList.add('hidden');}
function expandBuiltins(text){const d=new Date();return text.replaceAll('{{data}}',d.toLocaleDateString('pt-BR')).replaceAll('{{hora}}',d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})).replaceAll('{{site}}','');}
function showStatus(msg,err=false){status.textContent=msg;status.className=err?'error':'ok';clearTimeout(showStatus.t);showStatus.t=setTimeout(()=>status.textContent='',3500);}

function loadSettingsUI(){$('#triggerSpace').checked=settings.triggerSpace;$('#triggerEnter').checked=settings.triggerEnter;$('#triggerTab').checked=settings.triggerTab;$('#suggestionsEnabled').checked=settings.suggestionsEnabled;}
$('#saveSettings').addEventListener('click',async()=>{settings={triggerSpace:$('#triggerSpace').checked,triggerEnter:$('#triggerEnter').checked,triggerTab:$('#triggerTab').checked,suggestionsEnabled:$('#suggestionsEnabled').checked};if(!settings.triggerSpace&&!settings.triggerEnter&&!settings.triggerTab)settings.triggerSpace=true;await saveAll();loadSettingsUI();flash('#settingsStatus','Configurações salvas.');});
$('#exportBackup').addEventListener('click',()=>{const blob=new Blob([JSON.stringify({format:'r-wolf-macros-v2',exportedAt:new Date().toISOString(),macros,settings},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`ghost-macros-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(a.href);flash('#backupStatus','Backup exportado.');});
$('#importBackup').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{const data=JSON.parse(await file.text());const incoming=normalizeMacros(data.macros||data);if(!data.macros && !Object.keys(incoming).length)throw new Error('vazio');macros=incoming;settings={...defaultSettings(),...(data.settings||{})};await saveAll();loadSettingsUI();flash('#backupStatus',`Backup importado: ${Object.keys(macros).length} macro(s).`);}catch{flash('#backupStatus','Arquivo JSON inválido.',true);}e.target.value='';});
function flash(sel,msg,err=false){const el=$(sel);el.textContent=msg;el.className='status-line '+(err?'error':'ok');setTimeout(()=>el.textContent='',3500);}
