(function(){
 const app=window.CardapioExt=window.CardapioExt||{};app.Scrapers=app.Scrapers||{};
 const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
 const money=v=>{const n=Number(String(v??'').replace('R$','').trim().replace(/\.(?=\d{3}(?:,|$))/g,'').replace(',','.'));return Number.isFinite(n)?n.toFixed(2).replace('.',','):''};
 const slug=s=>clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,70);
 const attr=(el,key)=>clean(el?.getAttribute(key));
 const stop=()=>{if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');};
 function progress(message,current,total){try{chrome.runtime.sendMessage({from:'HERMES_UNIVERSAL_EXTRACTOR',type:'progress',message,current,total});}catch(e){}}
 function detail(data){return new Promise((resolve,reject)=>{let settled=false;const done=(error,html)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(html);};const timer=setTimeout(()=>done(Error('Tempo limite de 18 segundos excedido')),18000);try{chrome.runtime.sendMessage({type:'HERMES_APPSIMPLIZA_DETAIL_301',data},r=>{if(chrome.runtime.lastError)return done(Error(chrome.runtime.lastError.message));if(!r?.ok)return done(Error(r?.error||'Detalhe indisponível'));done(null,r.html);});}catch(e){done(e);}});}

 function addGroups(root,rows,signatures){let count=0;for(const section of root.querySelectorAll('.accordion-item')){
   const headers=[...section.querySelectorAll('h2.accordion-header')];
   for(const header of headers){const groupName=clean(header.querySelector('.fw-bold')?.textContent||header.querySelector('.accordion-button')?.textContent);if(!groupName)continue;
    const body=header.nextElementSibling;if(!body)continue;
    const opts=[];const seen=new Set();let min=null,max=null;
    for(const li of body.querySelectorAll('li')){
     const field=li.querySelector('input[nomeitemetapa], .total-etapa[nomeitemetapa], [nomeitemetapa]');
     if(!field)continue;
     const name=attr(field,'nomeitemetapa')||clean(li.querySelector('.fw-bold')?.textContent);const price=money(attr(field,'precoitemetapa')||'0');
     if(!name||seen.has(name+'|'+price))continue;seen.add(name+'|'+price);
     const qmin=Number(attr(field,'qtdminetapa')),qmax=Number(attr(field,'qtdmaxetapa'));
     if(Number.isFinite(qmin)&&attr(field,'qtdminetapa')!=='')min=qmin;
     if(Number.isFinite(qmax)&&qmax>0)max=qmax;
     opts.push({tipo:'Opcao',nome:name,valor:price,disponibilidade:''});
    }
    if(!opts.length)continue;
    const headingMax=Number(attr(header,'qtd-max'));if(headingMax>0)max=headingMax;
    const headingText=clean(header.textContent);const match=headingText.match(/at[eé]\s+(\d+)\s+op/i);if(match)max=Number(match[1]);
    min=Math.max(0,min||0);max=Math.max(min,max||1);
    const sig=JSON.stringify([groupName,min,max,opts.map(o=>[o.nome,o.valor])]);const reuse=signatures.has(sig);signatures.add(sig);
    rows.push({tipo:'Complemento',nome:groupName,tipoComplemento:min>0?'Obrigatorio':'Opcional',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'},...opts);count++;
   }
  }return count;
 }
 async function extract(){
  const categories=[...document.querySelectorAll('.categoria-container')];if(!categories.length)throw Error('AppSimpliza: categorias não encontradas na página.');
  const warnings=[],rows=[],signatures=new Set(),seen=new Set();let products=0,groups=0,failures=0;
  const scripts=[...document.scripts].map(s=>s.textContent||'').join('\n');
  const frodo=scripts.match(/(?:var|let|const)\s+frodo\s*=\s*['"]([^'"]+)['"]/)?.[1]||'';
  if(!frodo)throw Error('AppSimpliza: identificador da loja não encontrado; extração bloqueada.');
  const tasks=[];const categoryBuckets=[];
  for(const category of categories){stop();const catName=clean(category.querySelector('.nome-categoria')?.textContent)||clean(category.id)||'Cardápio';const bucket=[];categoryBuckets.push({catName,bucket});
   for(const card of category.querySelectorAll('.item-cardapio.itemNormal')){const codItem=attr(card,'codItem'),codCat=attr(card,'codCat');if(!codItem||!codCat||seen.has(codItem))continue;seen.add(codItem);
    const titulo=attr(card,'titulo'),descricao=attr(card,'descricao'),preco=attr(card,'preco');if(!titulo||!money(preco)){warnings.push('AppSimpliza: item sem nome/preço ignorado: '+titulo);continue;}
    const image=card.querySelector('img')?.src||'';const product={tipo:'Produto',nome:titulo,descricao,valor:money(preco),imagem:image,disponibilidade:''};products++;
    tasks.push({bucket,product,titulo,data:{codItem,codCat,titulo,descricao,preco,harrypotter:frodo,destino:attr(card,'destino'),corPrimaria:attr(card,'corPrimaria'),corSecundaria:attr(card,'corSecundaria'),corTexto:attr(card,'corTexto')}});
   }
  }
  let completed=0;const total=tasks.length;progress('AppSimpliza: consultando detalhes 0/'+total,0,total);
  // Limita requisições paralelas e mantém a ordem dos produtos no CSV.
  let next=0;const results=new Array(total);
  async function worker(){while(next<total){stop();const i=next++;const task=tasks[i];let html='';try{html=await detail(task.data);}catch(e){failures++;if(warnings.length<25)warnings.push('AppSimpliza: detalhes indisponíveis para '+task.titulo+': '+e.message);}results[i]=html;completed++;progress('AppSimpliza: detalhes '+completed+'/'+total,completed,total);}}
  await Promise.all(Array.from({length:Math.min(4,total)},()=>worker()));
  for(let i=0;i<tasks.length;i++){stop();const task=tasks[i];task.bucket.push(task.product);if(results[i]){try{const doc=new DOMParser().parseFromString(results[i],'text/html');groups+=addGroups(doc,task.bucket,signatures);}catch(e){failures++;if(warnings.length<25)warnings.push('AppSimpliza: erro ao interpretar '+task.titulo+': '+e.message);}}}
  for(const {catName,bucket} of categoryBuckets){if(bucket.length)rows.push({tipo:'Categoria',nome:catName},...bucket);}
  // A montagem de pizza é um fluxo próprio: tamanhos e sabores estão no HTML inicial.
  const pizza=document.querySelector('#modal-pizza');if(pizza){
   const sizeEls=[...pizza.querySelectorAll('[tamanho][qtd_sabores]')];const sizes=[];
   for(const el of sizeEls){const name=attr(el,'tamanho');if(name&&!sizes.some(s=>s.name===name))sizes.push({name,flavors:Math.max(1,Number(attr(el,'qtd_sabores'))||1)});}
   if(sizes.length){const pizzaRows=[];
    for(const size of sizes){const flavors=[...pizza.querySelectorAll('li.saboresPizzas')].filter(el=>attr(el,'tamanho_compara').split('|')[0]===size.name);const options=[],seenFlavor=new Set();
     for(const f of flavors){const name=attr(f,'titulo'),price=money(attr(f,'preco'));if(!name||!price||seenFlavor.has(name))continue;seenFlavor.add(name);options.push({tipo:'Opcao',nome:name,descricao:attr(f,'descricao'),valor:price,imagem:f.querySelector('img')?.src||'',disponibilidade:''});}
     if(!options.length)continue;
     pizzaRows.push({tipo:'Produto',nome:'Monte sua pizza - '+size.name,descricao:'Pizza '+size.name+' com até '+size.flavors+' sabor(es). Confira a regra de cobrança de sabores da loja.',valor:'0,00',disponibilidade:''});products++;
     // Um unico grupo evita somar dois precos integrais. Para pizzas de dois sabores,
     // a regra de cobranca deve ser conferida com a loja (media ou sabor mais caro).
     const name='Escolha os sabores - '+size.name;
     const calculation=size.flavors>1?'Media':'Soma';
     const sig=JSON.stringify([name,1,size.flavors,calculation,options.map(o=>[o.nome,o.valor])]);
     const reuse=signatures.has(sig);signatures.add(sig);
     pizzaRows.push({tipo:'Complemento',nome:name,tipoComplemento:'Obrigatorio',qtdeMinima:'1',qtdeMaxima:String(size.flavors),calculoComplementos:calculation,reaproveitar:reuse?'Sim':'Nao'},...options);groups++;
     if(size.flavors>1)warnings.push('AppSimpliza: pizza '+size.name+' configurada com calculo Media para ate '+size.flavors+' sabores. CONFIRA com a loja se cobra media ou sabor mais caro.');
    }
    if(pizzaRows.length)rows.unshift({tipo:'Categoria',nome:'Monte sua pizza'},...pizzaRows);
   }
  }
  if(!products)throw Error('AppSimpliza: nenhum produto extraído; CSV bloqueado.');
  if(failures)warnings.push('AppSimpliza: '+failures+' produto(s) com detalhes não recuperados; confira os complementos.');
  return {nomeArquivo:'catalogo_appsimpliza_'+slug(document.title||location.hostname),dadosBrutos:rows,avisos:warnings,meta:{products,addonGroups:groups,categories:rows.filter(r=>r.tipo==='Categoria').length,source:'appsimpliza-308'}};
 }
 app.Scrapers.appsimpliza={extract};
})();
