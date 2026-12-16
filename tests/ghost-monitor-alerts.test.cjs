const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {test}=require('node:test'), assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const root=process.env.GHOST_TEST_ROOT||path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const config=read('demand-config.js'), content=read('content.js'), popup=read('popup.js'), html=read('popup.html'), bg=read('background.js');
const clone=x=>JSON.parse(JSON.stringify(x));
const route='https://cw-engine-1.onrender.com/fluxo-de-trabalho/producao-de-cardapio';
const cfgContext=vm.createContext({});vm.runInContext(config,cfgContext);
const defaults=clone(cfgContext.GhostDemandConfig.DEFAULTS);
const flush=async()=>{for(let i=0;i<16;i++)await new Promise(r=>setImmediate(r));};
function baseStore(){return {...defaults,monitoringEnabled:true,refreshSeconds:5,applyDateRange:false,applyStatuses:false,perPage:'keep',autoAssign:true,assignmentMode:'team',assignees:['Pessoa antiga'],profileName:'',maxAssignmentsPerCycle:2};}
async function runMonitor(store,rows){
 const notices=[],timers=[],listeners=[],mutations=[];
 const elem=(text='')=>({innerText:text,textContent:text,isConnected:true,getBoundingClientRect:()=>({width:10,height:10}),getAttribute:()=>null,click(){mutations.push('click:'+text);},dispatchEvent(){mutations.push('event:'+text);}});
 const forms=rows.map(r=>{
  const [id,status,name,disabled=false,hidden=false]=r;
  const statusButton={...elem(status),title:status};
  const button={...elem('ME ATRIBUIR'),disabled,getBoundingClientRect:()=>({width:hidden?0:10,height:10})};
  const row={...elem(),querySelectorAll:q=>q.includes('button[x-ref')?[statusButton]:[],querySelector:q=>q==='td'?elem('Cliente '+id):null};
  return {...elem(),parentElement:{querySelector:()=>elem(name)},closest:()=>row,getAttribute:k=>k==='action'?route+'/demandas/'+id+'/assumir':null,querySelectorAll:()=>[button],submit(){mutations.push('submit');},requestSubmit(){mutations.push('requestSubmit');}};
 });
 const doc={querySelectorAll(q){return q.startsWith('form[action')?forms:[];},getElementById(){return null;},addEventListener(){},dispatchEvent(){mutations.push('document event');}};
 const storage={async get(keys){return Object.fromEntries((typeof keys==='string'?[keys]:keys).filter(k=>k in store).map(k=>[k,clone(store[k])]));},async set(obj){Object.assign(store,clone(obj));}};
 const loc={pathname:'/fluxo-de-trabalho/producao-de-cardapio',href:route,reload(){mutations.push('reload');},replace(){mutations.push('navigate');}};
 const box={console:{info(){}},window:{location:loc,scrollY:0},location:loc,document:doc,URL,Date,navigator:{locks:{request:async(n,o,cb)=>cb({})}},getComputedStyle:()=>({display:'block',visibility:'visible'}),sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},setTimeout(fn,n){timers.push({fn,n});return timers.length;},clearTimeout(){},Event:class{},chrome:{storage:{local:storage,onChanged:{addListener(){}}},runtime:{onMessage:{addListener(fn){listeners.push(fn);}},sendMessage(message){notices.push(clone(message));return Promise.resolve();}}},fetch(){mutations.push('fetch');throw Error('forbidden');}};
 vm.createContext(box);vm.runInContext(config,box);vm.runInContext(content,box);await flush();
 const scan=()=>new Promise(resolve=>listeners[0]({type:'GHOST_SCAN_NOW'},null,resolve));
 return {notices,timers,mutations,scan};
}
test('legacy settings cannot enable assignment; preserve 5s and monitoring',()=>{
 const c=cfgContext.GhostDemandConfig.installationChanges(baseStore());
 assert.equal(c.autoAssign,false);assert.equal(c.monitoringEnabled,undefined);assert.equal(c.refreshSeconds,undefined);
 assert.equal('autoAssign' in defaults,false);
 assert.ok(!html.includes('id="autoAssign"'));assert.ok(!html.includes('id="assignmentMode"'));assert.ok(!html.includes('id="profileName"'));
 assert.doesNotMatch(content,/assignDemand|assignThroughUserPicker|allowedToSubmit|\.submit\(|\.requestSubmit\(|\/atualizar-contexto|\.button\.click\(|fetch\(/);
});
test('baseline ignores occupied, in-progress, disabled, hidden and duplicates; no click or POST',async()=>{
 const store=baseStore();
 const out=await runMonitor(store,[[1,'Pendente','Livre'],[1,'Pendente','Livre'],[2,'Em andamento','Livre'],[3,'Pendente','Outro'],[4,'Pendente','Livre',true],[5,'Pendente','Livre',false,true]]);
 assert.deepEqual(store.ghostKnownFreeIds,['1']);assert.equal(store.ghostLastScan.count,1);assert.equal(out.notices.length,0);assert.deepEqual(out.mutations,[]);
 assert.equal(out.timers[0].n,5000);assert.equal(store.autoAssign,true); // old storage intentionally remains, ignored by new monitor
});
test('new pending/free demand alerts exactly once across reloads; manual scan does not assign',async()=>{
 const store=baseStore();await runMonitor(store,[[1,'Pendente','Livre']]);
 const second=await runMonitor(store,[[1,'Pendente','Livre'],[2,'Pendente','Livre'],[3,'Em andamento','Livre'],[4,'Pendente','Outra pessoa']]);
 assert.equal(second.notices.length,1);assert.match(second.notices[0].title,/Novo cardápio livre/);assert.match(second.notices[0].message,/manualmente/);
 assert.equal(store.ghostHistory[0].id,'2');assert.equal(store.ghostLastScan.count,2);assert.deepEqual(second.mutations,[]);
 const result=await second.scan();assert.match(result.message,/2 demanda/);assert.match(result.message,/0 nova/);assert.equal(second.notices.length,1);
 const third=await runMonitor(store,[[1,'Pendente','Livre'],[2,'Pendente','Livre']]);assert.equal(third.notices.length,0);assert.deepEqual(third.mutations,[]);
});
test('notifications respect preference, but local history still records new card',async()=>{
 const store={...baseStore(),notify:false,ghostInitialized:true,ghostKnownFreeIds:['1']};
 const out=await runMonitor(store,[[2,'Pendente','Livre']]);assert.equal(out.notices.length,0);assert.equal(store.ghostHistory[0].id,'2');assert.deepEqual(out.mutations,[]);
});
test('refresh still executes on schedule, without any form mutation',async()=>{
 const store=baseStore(),out=await runMonitor(store,[]);
 out.timers[0].fn();await flush();assert.deepEqual(out.mutations,['reload']);assert.ok(store.ghostLastRefreshAt);
});
test('notification click activates and focuses only the original queue tab',async()=>{
 const handlers={},events=[],store=baseStore();
 const runtime={onInstalled:{addListener:fn=>handlers.install=fn},onMessage:{addListener:fn=>handlers.message=fn}};
 const notifications={create(id,opts,cb){events.push(['create',id,opts]);cb();},onClicked:{addListener:fn=>handlers.click=fn},clear:async id=>events.push(['clear',id])};
 const chrome={runtime,notifications,storage:{local:{get:async()=>store,set:async x=>Object.assign(store,clone(x))}},tabs:{get:async id=>({id,url:route,windowId:11}),update:async(id,x)=>events.push(['tab',id,x])},windows:{update:async(id,x)=>events.push(['window',id,x])}};
 const ctx=vm.createContext({chrome,URL,crypto:{randomUUID}});vm.runInContext(config,ctx);
 vm.runInContext(bg.slice(0,bg.indexOf('// Zesto:')).replace(/^import .*;$/gm,''),ctx);
 await handlers.install();assert.equal(store.autoAssign,false);assert.equal(store.monitoringEnabled,true);
 handlers.message({type:'GHOST_NOTIFY',title:'Nova demanda',message:'Clique para retornar à fila'},{tab:{id:17,url:route},url:route},()=>{});
 assert.equal(events[0][0],'create');await handlers.click(events[0][1]);assert.deepEqual(clone(events[1]),['tab',17,{active:true}]);assert.deepEqual(clone(events[2]),['window',11,{focused:true}]);
 handlers.message({type:'GHOST_NOTIFY'},{tab:{id:18,url:'https://example.com'},url:'https://example.com'},()=>{});assert.equal(events.filter(e=>e[0]==='create').length,1);
 chrome.tabs.get=async id=>({id,url:'https://example.com',windowId:11});await handlers.click(events[0][1]);assert.equal(events.filter(e=>e[0]==='tab').length,1);
});
test('popup saves 5s and can turn monitor on without profile, old automation remains disabled',async()=>{
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
 const nodes=Object.fromEntries(ids.map(id=>[id,{id,textContent:'',value:'',checked:false,style:{},attrs:{},classes:new Set(),listeners:{},addEventListener(ev,cb){this.listeners[ev]=cb;},setAttribute(k,v){this.attrs[k]=v;},getAttribute(k){return this.attrs[k];},replaceChildren(){},append(){}}]));
 for(const x of Object.values(nodes))x.classList={toggle(k,v){if(v)x.classes.add(k);else x.classes.delete(k);},contains(k){return x.classes.has(k);}};
 nodes.advancedWorkspace.classes.add('hidden');
 const store={...baseStore(),monitoringEnabled:false,theme:'dark'};
 const doc={getElementById:id=>nodes[id],querySelector:()=>({textContent:''}),body:{dataset:{}},createElement:()=>({append(){}})};
 const c=vm.createContext({document:doc,Date,URL,console,chrome:{runtime:{getManifest:()=>({version:'1.3.2'}),getURL:x=>x},tabs:{query:async()=>[{id:1,url:route}]},storage:{local:{get:async keys=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>k in store).map(k=>[k,store[k]])),set:async obj=>Object.assign(store,clone(obj))}}}});
 vm.runInContext(config,c);vm.runInContext(popup,c);await flush();
 assert.equal(doc.body.dataset.theme,'dark');assert.equal(nodes.refreshSeconds.value,5);
 await nodes.monitorToggle.listeners.click();assert.equal(store.monitoringEnabled,true);assert.equal(store.autoAssign,false);assert.equal(store.refreshSeconds,5);
 await nodes.monitorToggle.listeners.click();assert.equal(store.monitoringEnabled,false);await nodes.saveAdvancedButton.listeners.click();assert.equal(store.refreshSeconds,5);assert.equal(store.autoAssign,false);
});
