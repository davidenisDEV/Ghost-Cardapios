(function(){
 window.CardapioExt=window.CardapioExt||{};window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
 const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
 const money=n=>(Number(n)/100).toFixed(2).replace('.',',');
 const slug=s=>clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,65);
 function api(path,body){return new Promise((resolve,reject)=>{chrome.runtime.sendMessage({type:'HERMES_ZESTO_POST_214',path,body},r=>{if(chrome.runtime.lastError)return reject(Error(chrome.runtime.lastError.message));if(!r?.ok)return reject(Error(r?.error||'API Zesto indisponível'));resolve(r.data);});});}
 async function extract(){
  const match=location.pathname.match(/\/store\/[^/]+\/(\d+)/);if(!match)throw Error('Zesto: ID da loja não encontrado na URL.');
  const store_id=match[1],response=await api('shop/index',{store_id,coupon_code:null,coupon_id:null,coupon_batch_code:null});
  const categories=response?.cate_list||[];if(!categories.length)throw Error('Zesto: API não retornou categorias.');
  const rows=[],warnings=[],signatures=new Set(),detailErrors=[];let products=0,groups=0,options=0,failures=0;
  const seen=new Set();
  for(const cat of categories){
   if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
   const categoryRows=[];
   for(const item of cat.item_info||[]){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    const key=clean(item.item_id);if(!key||seen.has(key))continue;seen.add(key);
    let detail=null;
    try{detail=await api('item/detail',{store_id,cate_id:clean(cat.cate_id),item_id:key,sku_id:clean(item.sku_id)});}catch(e){failures++;if(detailErrors.length<5)detailErrors.push(clean(item.item_name)+': '+e.message);}
    const source=detail||item;const rawPrice=source.selling_price??item.selling_price;
    if(!Number.isFinite(Number(rawPrice))){warnings.push('Zesto: produto sem preço: '+clean(item.item_name));continue;}
    categoryRows.push({tipo:'Produto',nome:clean(source.item_name||item.item_name),descricao:clean(source.item_desc||item.item_desc),valor:money(rawPrice),imagem:clean(source.item_picture||item.item_picture),disponibilidade:''});products++;
    if(!detail)continue;
    const addonGroups=[...(detail.food_tag_groups||[])];
    for(const skuGroup of detail.sku_groups||[]){
      const skus=skuGroup.skus||[];if(skus.length>1)addonGroups.push({tag_group_name:'Escolha uma variação',food_tags:skus.map(s=>({food_tag_name:s.sku_name,food_tag_selling_price:s.sale_price,food_tag_desc:s.sku_desc})),choose_from_quantity:1,choose_to_quantity:1,is_required:true});
    }
    for(const g of addonGroups){
      const opts=(g.food_tags||[]).filter(t=>clean(t.food_tag_name)&&Number.isFinite(Number(t.food_tag_selling_price??0)));
      if(!opts.length)continue;
      const min=Math.max(0,Number(g.choose_from_quantity)||0),max=Math.max(min,Number(g.choose_to_quantity)||opts.length);
      const name=clean(g.tag_group_name)||'Complementos';const sig=JSON.stringify([name,min,max,opts.map(o=>[clean(o.food_tag_name),Number(o.food_tag_selling_price||0)])]);
      const reuse=signatures.has(sig);signatures.add(sig);
      categoryRows.push({tipo:'Complemento',nome:name,tipoComplemento:(g.is_required||min>0)?'Obrigatorio':'Opcional',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});groups++;
      for(const o of opts){categoryRows.push({tipo:'Opcao',nome:clean(o.food_tag_name),descricao:clean(o.food_tag_desc),valor:money(o.food_tag_selling_price||0),imagem:clean(o.food_tag_picture),disponibilidade:''});options++;}
    }
   }
   if(categoryRows.length)rows.push({tipo:'Categoria',nome:clean(cat.cate_name)||'Cardápio'},...categoryRows);
  }
  if(!products)throw Error('Zesto: nenhum produto com preço confirmado. CSV bloqueado.');
  if(failures)warnings.push('Zesto: '+failures+' detalhe(s) não recuperados; complementos podem estar incompletos. '+detailErrors.join(' | '));
  if(failures&&groups===0)throw Error('Zesto: falha nos detalhes, sem complementos. CSV incompleto bloqueado.');
  return {nomeArquivo:'catalogo_zesto_'+slug(response.shop_info?.store_name||document.title),dadosBrutos:rows,avisos:warnings,meta:{products,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:groups,options,source:'zesto-api-214'}};
 }
 window.CardapioExt.Scrapers.zesto={extract};
})();
