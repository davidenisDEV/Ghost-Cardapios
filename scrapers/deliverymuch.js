(function(){
'use strict';
window.CardapioExt=window.CardapioExt||{};window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
const clean=x=>String(x??'').replace(/\s+/g,' ').trim();
const slug=x=>clean(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const money=x=>Number(x).toFixed(2).replace('.',',');
const valid=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))&&Number(x)>=0;
const get=(path)=>new Promise((resolve,reject)=>{let finished=false;const done=(err,data)=>{if(finished)return;finished=true;clearTimeout(timer);err?reject(err):resolve(data)};const timer=setTimeout(()=>done(Error('Tempo limite de 12 segundos na API')),12000);try{chrome.runtime.sendMessage({type:'HERMES_DELIVERYMUCH_GET_245',path},r=>{if(chrome.runtime.lastError)return done(Error(chrome.runtime.lastError.message));if(!r?.ok)return done(Error(r?.error||'Resposta da API indisponível'));done(null,r.data)});}catch(e){done(e)}});
async function extract(){
 if(!/(^|\.)deliverymuch\.com\.br$/.test(location.hostname))throw Error('Delivery Much: domínio inválido');
 const match=location.pathname.match(/^\/lista-lojas\/([^/]+)\/([^/?#]+)/);if(!match)throw Error('Delivery Much: abra a página pública da loja');
 const path=match[1]+'/'+match[2],warnings=[];
 let store;try{store=await get('/v1/companies/'+path)}catch(e){throw Error('Delivery Much: catálogo não disponível no cache da página nem pela API. '+e.message+'; recarregue a página após instalar a extensão para ativar a captura e tente novamente.')}if(!/^[a-f0-9-]{36}$/i.test(store?.uuid||''))throw Error('Delivery Much: ID da loja inválido');
 const cats=await get('/companies/'+store.uuid+'/products');if(!Array.isArray(cats)||!cats.length)throw Error('Delivery Much: catálogo não retornado');
 const rows=[],seen=new Set(),groupSignatures=new Set();let products=0,groups=0,options=0,detailsOk=0;const startedAt=Date.now();let detailFailures=0;let skippedDetails=0;
 const capturedDetail=async id=>{try{const r=await chrome.runtime.sendMessage({type:'HERMES_DELIVERYMUCH_CAPTURE_249',path:'/products/'+id+'/menu'});return r?.ok?r.data:null;}catch{return null;}};
 for(const cat of cats){
  const local=[];
  for(const p of cat.products||[]){
   if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
   if(!p.id||seen.has(String(p.id)))continue;seen.add(String(p.id));
   let detail=null;
   detail=await capturedDetail(p.id);
   if(!detail&&Date.now()-startedAt<75000&&detailFailures<3){try{detail=await get('/products/'+p.id+'/menu');if(String(detail?.id)!==String(p.id))throw Error('ID divergente');detailFailures=0;}catch(e){detailFailures++;warnings.push('Delivery Much: detalhes de '+clean(p.name)+' indisponíveis ('+e.message+'); complementos podem faltar');}}
   if(!detail){skippedDetails++;}else if(String(detail.id)===String(p.id)){detailsOk++;}else{detail=null;skippedDetails++;}
   const sizes=detail?.sizes?.length?detail.sizes:(p.size_options?.sizes||[]);
   if(!sizes.length){warnings.push('Delivery Much: produto sem tamanho/preço: '+clean(p.name));continue;}
   for(const size of sizes){
    if(!valid(size.price)){warnings.push('Delivery Much: preço inválido em '+clean(p.name));continue;}
    const sizeName=clean(size.name),name=clean(p.name)+(sizes.length>1&&sizeName?' - '+sizeName:'');
    if(!name)continue;
    local.push({tipo:'Produto',nome:name,descricao:clean(detail?.description??p.description),valor:money(size.price),imagem:clean(detail?.image_cover||detail?.image||p.image),codigoPDV:String(p.id)+(sizes.length>1?'_'+String(size.price_id||sizeName):''),disponibilidade:''});products++;
    if(!detail)continue;
    const subgroups=new Map((detail.subgroups||[]).map(s=>[String(s.id),s]));
    const items=new Map((detail.items||[]).map(i=>[String(i.id),i]));
    for(const g of detail.groups||[]){
     const choices=[];
     for(const sid of g.subgroups||[]){const sub=subgroups.get(String(sid));if(!sub)continue;
      for(const iid of sub.items||[]){const item=items.get(String(iid));if(!item||!clean(item.name))continue;
       const price=(item.prices||[]).find(q=>String(q.size_id)===String(size.price_id))??((item.prices||[]).length===1?item.prices[0]:null);
       if(!price||!valid(price.price))continue;
       choices.push({nome:clean(item.name),valor:money(price.price),disponibilidade:''});
      }
     }
     if(!choices.length){warnings.push('Delivery Much: grupo sem opções confirmadas em '+name+': '+clean(g.name));continue;}
     const min=Math.max(0,Number(g.min)||0),max=Math.max(min,Number(g.max)||choices.length);
     const groupName=clean(g.name)||'Complementos';
     const signature=JSON.stringify([groupName,min,max,choices.map(c=>[c.nome,c.valor]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
     const reuse=groupSignatures.has(signature);groupSignatures.add(signature);
     local.push({tipo:'Complemento',nome:groupName,tipoComplemento:max===1?'Apenas uma opcao':'Mais de uma opcao com repeticao',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
     for(const c of choices)local.push({tipo:'Opcao',...c});groups++;options+=choices.length;
    }
   }
  }
  if(local.length)rows.push({tipo:'Categoria',nome:clean(cat.name)||'Outros'},...local);
 }
 if(!products)throw Error('Delivery Much: nenhum produto com preço válido');
 if(Date.now()-startedAt>=75000||detailFailures>=3)warnings.push('Delivery Much: consultas de detalhes limitadas para evitar travamento; complementos não carregados podem faltar.');
 if(skippedDetails){try{const diag=await chrome.runtime.sendMessage({type:'HERMES_DM_DIAGNOSTICS_252'});if(diag?.ok){const count=(diag.frames||[]).reduce((n,f)=>n+(f.saved||0),0);const details=(diag.storedPaths||[]).filter(p=>/^\/products\/[^/]+\/menu$/.test(p)).length;warnings.push('Delivery Much diagnóstico: '+count+' respostas capturadas; '+details+' detalhes armazenados; '+(diag.frames||[]).length+' frame(s) ativo(s).');const routes=[...new Set((diag.frames||[]).flatMap(f=>f.apiRoutes||[]))].slice(0,12);if(routes.length)warnings.push('Delivery Much rotas observadas (sem parâmetros): '+routes.join(', '));const matched=(diag.frames||[]).reduce((n,f)=>n+(f.matched||0),0);warnings.push('Delivery Much captura: '+matched+' requisições reconhecidas; '+(diag.frames||[]).reduce((n,f)=>n+(f.failed||0),0)+' respostas JSON inválidas.');warnings.push('Delivery Much detalhes HTTP: '+(diag.frames||[]).reduce((n,f)=>n+(f.detailRequests||0),0)+' respostas; 200='+(diag.frames||[]).reduce((n,f)=>n+(f.detail200||0),0)+', 304='+(diag.frames||[]).reduce((n,f)=>n+(f.detail304||0),0)+', 403='+(diag.frames||[]).reduce((n,f)=>n+(f.detail403||0),0)+', outros='+(diag.frames||[]).reduce((n,f)=>n+(f.detailOther||0),0)+', armazenados='+(diag.frames||[]).reduce((n,f)=>n+(f.detailSaved||0),0)+'.');warnings.push('Delivery Much ciclo dos detalhes: iniciadas='+(diag.frames||[]).reduce((n,f)=>n+(f.detailStarted||0),0)+', rejeitadas='+(diag.frames||[]).reduce((n,f)=>n+(f.detailRejected||0),0)+', rotas não reconhecidas='+(diag.frames||[]).reduce((n,f)=>n+(f.detailUnmatched||0),0)+'.');const reasons=[...new Set((diag.frames||[]).flatMap(f=>f.detailRejectReasons||[]))].slice(0,4);if(reasons.length)warnings.push('Delivery Much motivos das rejeições: '+reasons.join(' | '));warnings.push('Delivery Much observação da página: fetch='+(diag.frames||[]).reduce((n,f)=>n+(f.fetchObserved||0),0)+', XHR='+(diag.frames||[]).reduce((n,f)=>n+(f.xhrObserved||0),0)+', recursos de detalhes='+(diag.frames||[]).reduce((n,f)=>n+(f.detailResourceEntries||0),0)+'.');const hosts=[...new Set((diag.frames||[]).flatMap(f=>[...(f.detailResourceHosts||[]),...(f.detailFetchInputs||[])]))].slice(0,5);if(hosts.length)warnings.push('Delivery Much domínios observados para detalhes: '+hosts.join(', '));const profiles=[...new Set((diag.frames||[]).flatMap(f=>f.detailRequestProfiles||[]))].slice(0,5);warnings.push('Delivery Much perfis das consultas (sem dados sensíveis): '+(profiles.length?profiles.join(' | '):'nenhum perfil recebido (verificar instrumentação).'));const resources=[...new Set((diag.frames||[]).flatMap(f=>f.detailResourceProfiles||[]))].slice(0,5);warnings.push('Delivery Much recursos de detalhes (navegador): '+(resources.length?resources.join(' | '):'nenhum perfil recebido (verificar PerformanceObserver).'));const shapes=[...new Set((diag.frames||[]).flatMap(f=>f.detailShapes||[]))].slice(0,3);if(shapes.length)warnings.push('Delivery Much estrutura dos detalhes (chaves): '+shapes.join(' | '));}else warnings.push('Delivery Much diagnóstico indisponível: '+(diag?.error||'sem resposta'));}catch(e){warnings.push('Delivery Much diagnóstico falhou: '+e.message);}}
 if(skippedDetails)warnings.push('Delivery Much: '+skippedDetails+' produto(s) sem detalhes confirmados; abra os itens com complementos, aguarde carregar e extraia novamente.');
 return {nomeArquivo:'catalogo_deliverymuch_'+slug(store.name||match[2]),dadosBrutos:rows,avisos:warnings,meta:{products,categories:rows.filter(x=>x.tipo==='Categoria').length,addonGroups:groups,options,source:'deliverymuch-bff'}};
}
window.CardapioExt.Scrapers.deliverymuch={extract};
})();
