(function(){
 'use strict';
 window.CardapioExt=window.CardapioExt||{};
 window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
 const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
 const slug=v=>clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,60);
 const cents=v=>Number.isFinite(Number(v))?(Number(v)/100).toFixed(2).replace('.',','):null;
 const validCents=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0;
 const media=v=>{if(!v)return '';try{const u=new URL(String(v),location.origin);return /^https?:$/.test(u.protocol)?u.href:'';}catch{return ''}};
 async function extract(){
  if(location.hostname!=='menu.kodee.online')throw Error('Kodee: domínio não reconhecido.');
  const match=location.pathname.match(/^\/loja\/([^/?#]+)/);
  if(!match)throw Error('Kodee: abra a página /loja/ da unidade antes de extrair.');
  const storeSlug=decodeURIComponent(match[1]);
  const response=await fetch('/api/menu/bootstrap',{
   method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'Content-Type':'application/json','Accept':'application/json'},
   body:JSON.stringify({p_slug:storeSlug})
  });
  if(!response.ok)throw Error('Kodee: API do catálogo HTTP '+response.status);
  const data=await response.json();
  if(data?.storefront?.slug&&clean(data.storefront.slug)!==storeSlug)throw Error('Kodee: resposta de outra loja; extração bloqueada.');
  const products=Array.isArray(data?.products)?data.products:[];
  const categories=Array.isArray(data?.categories)?data.categories:[];
  const presets=Array.isArray(data?.modifierPresets)?data.modifierPresets:[];
  if(!products.length)throw Error('Kodee: API não retornou produtos; CSV não gerado.');
  const presetMap=new Map(presets.map(x=>[String(x.id),x]));
  const categoryMap=new Map(categories.map(x=>[String(x.id),x]));
  const warnings=[],rows=[],seen=new Set(),signatures=new Set(),nameSignatures=new Map();
  let productCount=0,groupCount=0,optionCount=0,reused=0;
  // Reused groups must have identical selection rules and option prices.
  const describeGroup=(g,options)=>JSON.stringify([
   Number(g.minSelect??(g.required?1:0)),Number(g.maxSelect??options.length),
   options.map(o=>[clean(o.label||o.name),Number(o.priceDeltaCents??o.priceValue??0)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  ]);
  for(const preset of presets)for(const g of preset.groups||[]){
   const opts=(g.options||[]).filter(o=>clean(o.label||o.name)&&validCents(o.priceDeltaCents??o.priceValue??0));
   if(!opts.length)continue;
   const name=clean(g.name)||'Complementos',sig=describeGroup(g,opts);
   if(!nameSignatures.has(name))nameSignatures.set(name,new Set());
   nameSignatures.get(name).add(sig);
  }
  const ordered=[...categories.map(c=>String(c.id)),...products.map(p=>String(p.categoryId??''))];
  for(const catId of [...new Set(ordered)]){
   if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
   const local=[];
   for(const p of products.filter(x=>String(x.categoryId??'')===catId)){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    if(!p?.id||seen.has(String(p.id)))continue;
    seen.add(String(p.id));
    if(!clean(p.name)||!validCents(p.priceCents)){warnings.push('Kodee: produto sem nome ou preço confirmado: '+clean(p.name||p.id));continue;}
    local.push({tipo:'Produto',nome:clean(p.name),descricao:clean(p.description),valor:cents(p.priceCents),imagem:media(p.imageUrl),codigoPDV:String(p.id),disponibilidade:''});
    productCount++;
    if(!p.presetId)continue;
    const preset=presetMap.get(String(p.presetId));
    if(!preset){warnings.push('Kodee: preset de complementos não encontrado para '+clean(p.name));continue;}
    for(const g of [...(preset.groups||[])].sort((a,b)=>(a.sortOrder??0)-(b.sortOrder??0))){
     const options=[...(g.options||[])].filter(o=>clean(o.label||o.name)&&validCents(o.priceDeltaCents??o.priceValue??0)).sort((a,b)=>(a.sortOrder??0)-(b.sortOrder??0));
     if(!options.length){warnings.push('Kodee: grupo vazio ignorado em '+clean(p.name)+': '+clean(g.name));continue;}
     const min=Math.max(0,Number(g.minSelect??(g.required?1:0))||0);
     const max=Math.max(min,Number(g.maxSelect??options.length)||options.length);
     const original=clean(g.name)||'Complementos';
     const identity=describeGroup(g,options);
     const variants=[...(nameSignatures.get(original)||[])].sort();
     const name=variants.length>1?original+' (conjunto '+(variants.indexOf(identity)+1)+')':original;
     const signature=JSON.stringify([name,identity]);
     const reuse=signatures.has(signature);signatures.add(signature);if(reuse)reused++;
     local.push({tipo:'Complemento',nome:name,tipoComplemento:max<=1?'Apenas uma opcao':'Mais de uma opcao com repeticao',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
     groupCount++;
     for(const o of options){local.push({tipo:'Opcao',nome:clean(o.label||o.name),valor:cents(o.priceDeltaCents??o.priceValue??0),disponibilidade:''});optionCount++;}
    }
   }
   if(local.length)rows.push({tipo:'Categoria',nome:clean(categoryMap.get(catId)?.name)||'Outros'},...local);
  }
  if(!productCount)throw Error('Kodee: nenhum produto válido para exportação.');
  if(!groupCount)warnings.push('Kodee: nenhum grupo de complementos vinculado aos produtos; não foram criadas opções artificiais.');
  return {nomeArquivo:'catalogo_kodee_'+slug(data.storefront?.displayName||storeSlug),dadosBrutos:rows,avisos:warnings,meta:{products:productCount,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:groupCount,options:optionCount,reusedGroups:reused,source:'kodee-bootstrap-api'}};
 }
 window.CardapioExt.Scrapers.kodee={extract};
})();
