(function(){
 'use strict';
 window.CardapioExt=window.CardapioExt||{};window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
 const clean=x=>String(x??'').replace(/\s+/g,' ').trim();
 const slug=x=>clean(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').slice(0,65);
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const excluded=/^\/(?:_next|api|checkout|cart|carrinho|login|contato|sobre|politica|termos|busca|cidades|account|perfil|pedidos)(?:\/|$)/i;
 function url(h,base=location.href){try{const u=new URL(h,base);if(u.origin!==location.origin||!/^https?:$/.test(u.protocol))return null;u.hash='';return u}catch{return null}}
 function links(doc,base){return [...doc.querySelectorAll('a[href]')].map(a=>({a,u:url(a.getAttribute('href'),base)})).filter(x=>x.u&&!excluded.test(x.u.pathname))}
 function structured(doc){const out=[];const visit=(v,depth=0)=>{if(!v||depth>9)return;if(Array.isArray(v)){v.forEach(x=>visit(x,depth+1));return}if(typeof v!=='object')return;if(String(v['@type']||'').toLowerCase().split(',').some(x=>x.trim()==='product')&&v.name)out.push(v);if(v['@graph'])visit(v['@graph'],depth+1);if(v.itemListElement)visit(v.itemListElement,depth+1);if(v.item)visit(v.item,depth+1)};for(const n of doc.querySelectorAll('script[type="application/ld+json"]'))try{visit(JSON.parse(n.textContent))}catch(_){}return out}
 async function getDoc(h){const r=await fetch(h,{credentials:'same-origin',headers:{Accept:'text/html'}});if(!r.ok)throw Error('HTTP '+r.status+' '+new URL(h).pathname);const t=await r.text();if(!/<html[\s>]/i.test(t))throw Error('Resposta não é HTML');return new DOMParser().parseFromString(t,'text/html')}
 function money(x){if(x===null||x===undefined||x==='')return null;let s=String(x).replace(/[^\d,.-]/g,'');if(s.includes(',')&&s.includes('.'))s=s.lastIndexOf(',')>s.lastIndexOf('.')?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');else if(s.includes(','))s=s.replace(',','.');const n=Number(s);return Number.isFinite(n)&&n>=0?n.toFixed(2).replace('.',','):null}
 function productData(p){const offer=Array.isArray(p.offers)?p.offers[0]:p.offers;const val=money(offer?.price??offer?.lowPrice??p.price);if(!val)return null;const im=Array.isArray(p.image)?p.image[0]:p.image;const img=typeof im==='object'?(im?.url||im?.contentUrl):im;return {tipo:'Produto',nome:clean(p.name),descricao:clean(p.description),valor:val,imagem:clean(img),codigoPDV:clean(p.sku),disponibilidade:''}}
 function navCandidates(doc,base){const result=[];for(const {a,u} of links(doc,base)){const path=u.pathname;const inNav=!!a.closest('header,nav,[role="navigation"], [class*="menu"], [class*="Menu"]');const category=/^\/(?:categorias?|categoria|collections?|colecoes?|flores|buques|cestas|kits|complementos)(?:\/|$)/i.test(path);const text=clean(a.textContent||a.getAttribute('aria-label'));if((inNav||category)&&path!=='/'&&text&&text.length<75&&!/^(início|inicio|home|entrar|buscar|carrinho|ver mais)$/i.test(text))result.push({href:u.href,label:text});}return result}
 function productCandidates(doc,base){const result=new Set();for(const {a,u} of links(doc,base)){if(u.pathname==='/'||/^\/(?:categorias?|categoria|complementos)(?:\/|$)/i.test(u.pathname))continue;const card=a.closest('article,[class*="product"],[class*="Product"],li')||a.parentElement?.parentElement;const txt=clean(card?.textContent);if(card&&(card.querySelector('img')||a.querySelector('img'))&&(/R\$\s*\d|\d+[,.]\d{2}/.test(txt)||/\/produt/i.test(u.pathname)))result.add(u.href)}for(const p of structured(doc)){const u=url(p.url,base);if(u)result.add(u.href)}return [...result]}

 function priceInfo(root){
  if(!root)return null;
  // The eFlorista sale price is authoritative. Never mistake installments or
  // the crossed-out list price for the current selling price.
  const selectors=['.class-card-price_sale','[class*="price_sale"]','[class*="price-sale"]','[class*="salePrice"]','[class*="sale-price"]'];
  for(const selector of selectors){
   const el=root.matches?.(selector)?root:root.querySelector?.(selector);
   if(el){const m=clean(el.textContent).match(/(?:R\$\s*)?([\d.]+,\d{2})/);if(m)return money(m[1]);}
  }
  const text=String(root.innerText||root.textContent||'').replace(/\u00a0/g,' ');
  const promo=text.match(/\bPor\s*R\$\s*([\d.]+,\d{2})/i);
  if(promo)return money(promo[1]);
  const cleaned=text.replace(/em\s+at[eé]\s+\d+x[^\n]*|\d+x\s+de\s+R\$\s*[\d.,]+/gi,'');
  const match=cleaned.match(/R\$\s*([\d.]+,\d{2})/);
  return match?money(match[1]):null;
 }
 function visiblePrice(root){return priceInfo(root)}
 function validProductUrl(u){return u&&u.pathname!=='/'&&!excluded.test(u.pathname)&&!/^\/(?:categorias?|categoria|collections?|colecoes?|complementos)(?:\/|$)/i.test(u.pathname)&&!u.searchParams.has('_rsc')}
 function cardNodes(doc){
  const candidates=[...doc.querySelectorAll('article,li,[class*="product"],[class*="Product"],[class*="card"],[class*="Card"]')];
  const found=[];
  for(const el of candidates){
   if(!el.querySelector('img')||!el.querySelector('a[href]')||!priceInfo(el))continue;
   if(candidates.some(other=>other!==el&&el.contains(other)&&other.querySelector('img')&&priceInfo(other)&&other.querySelector('a[href]')))continue;
   found.push(el);
  }
  if(found.length)return found;
  // Sites built with Next.js sometimes have no semantic card wrapper.
  for(const img of doc.querySelectorAll('main img')){
   let node=img.parentElement;
   for(let depth=0;node&&depth<6;depth++,node=node.parentElement){
    if(node.querySelector('a[href]')&&priceInfo(node)&&clean(node.textContent).length<650){found.push(node);break}
   }
  }
  return [...new Set(found)];
 }
 function imageUrl(node,base){if(!node)return '';let raw=node.getAttribute('src')||node.getAttribute('data-src')||node.getAttribute('srcset')?.split(',')[0]?.trim().split(/\s+/)[0]||'';try{let u=new URL(raw,base);if(u.pathname==='/_next/image'&&u.searchParams.has('url'))return new URL(u.searchParams.get('url'),base).href;return u.href}catch{return ''}}
 function visibleProduct(doc,base,cardHint){
  const main=doc.querySelector('main')||doc.body;
  const h=main?.querySelector('h1');let name=clean(h?.textContent||cardHint?.name);if(!name||name.length>180)return null;
  const candidates=[...main.querySelectorAll('p,span,div,strong')].filter(el=>el.children.length<3&&/R\$\s*[\d.]+,\d{2}/.test(el.textContent||'')&&clean(el.textContent).length<110);
  const price=candidates.map(el=>visiblePrice(el)).find(Boolean)||cardHint?.valor;
  if(!price)return null;
  const image=[...main.querySelectorAll('img')].find(i=>{const a=clean(i.alt);return a&&((a.toLowerCase().includes(name.toLowerCase().slice(0,15)))||i.width>160)})||main.querySelector('img');
  const img=imageUrl(image,base)||cardHint?.imagem||'';
  const description=clean(doc.querySelector('meta[name="description"]')?.content||'');
  const descCandidates=[...main.querySelectorAll('p')].map(x=>clean(x.textContent)).filter(t=>t.length>25&&!/R\$|frete|entrega|cep|parcelamento/i.test(t));
  const desc=descCandidates.sort((a,b)=>b.length-a.length)[0]||description;
  return {tipo:'Produto',nome,descricao:desc,valor:price,imagem:img,codigoPDV:'',disponibilidade:''};
 }
 function cardData(doc,base){
  const out=new Map();
  for(const container of cardNodes(doc)){
   const anchors=[...container.querySelectorAll('a[href]')].map(a=>({a,u:url(a.getAttribute('href'),base)})).filter(x=>validProductUrl(x.u));
   if(!anchors.length)continue;
   const target=anchors.find(x=>x.a.querySelector('img'))||anchors.find(x=>x.a.querySelector('h2,h3,h4'))||anchors[0];
   const price=priceInfo(container);if(!price)continue;
   const img=container.querySelector('img');
   let name=clean(container.querySelector('h2,h3,h4')?.textContent||img?.alt||target.a.getAttribute('aria-label')||target.a.textContent);
   name=name.replace(/^(?:PROMOÇÃO|Complemento)\s*/gi,'').trim();
   if(!name||name.length>180||/^(comprar agora|adicionar ao carrinho)$/i.test(name))continue;
   out.set(target.u.href,{name,valor:price,imagem:imageUrl(img,base),descricao:'',tipo:'Produto',disponibilidade:''});
  }
  return out;
 }


 function efloristaCards(doc,base){
  const out=[];
  for(const card of doc.querySelectorAll('.class-card-root')){
   const name=clean(card.querySelector('.class-card-title')?.textContent||card.querySelector('img[alt]')?.getAttribute('alt'));
   const sale=card.querySelector('.class-card-price_sale');
   const price=priceInfo(card);
   if(!name||!price)continue;
   const img=card.querySelector('.class-media-image')||card.querySelector('img');
   let picture='';
   const set=img?.getAttribute('srcset')||'';
   const next=set.match(/\/_next\/image\?url=([^&\s]+)/);
   if(next){try{picture=decodeURIComponent(next[1])}catch(_){}}
   if(!picture)picture=imageUrl(img,base);
   const desc=clean(card.querySelector('.class-card-description,[class*="card-description"],[class*="product-description"]')?.textContent||'');
   out.push({tipo:'Produto',nome:name,descricao:desc,valor:price,imagem:picture,codigoPDV:'',disponibilidade:''});
  }
  return out;
 }
 function fromMetadata(entries,base){
  const metas=[];const walk=(x)=>{if(!x||typeof x!=='object')return;if(Array.isArray(x)){if(x[0]==='$'&&x[1]==='meta'&&x[3])metas.push(x[3]);x.forEach(walk)}else Object.values(x).forEach(walk)};
  entries.forEach(walk);
  const get=(key)=>metas.find(m=>m.property===key||m.name===key)?.content||'';
  const title=clean(get('og:title')||get('twitter:title'));const name=clean(title.replace(/\s*[-–]\s*R\$[\s\u00a0]*[\d.,]+.*$/i,''));
  const val=money((title.match(/R\$[\s\u00a0]*([\d.,]+)/i)||[])[1]);
  if(!name||!val)return null;
  const html=get('description')||get('og:description');const tmp=new DOMParser().parseFromString(html,'text/html');
  const im=get('og:image')||get('twitter:image');
  return {tipo:'Produto',nome,descricao:clean(tmp.body?.textContent||html),valor:val,imagem:im?new URL(im,base).href:'',codigoPDV:'',disponibilidade:''};
 }
 function parseFlight(text,base){
  const entries=[];
  for(const line of text.split('\n')){const at=line.indexOf(':');if(at<0)continue;const body=line.slice(at+1);if(!body.startsWith('[')&&!body.startsWith('{'))continue;try{entries.push(JSON.parse(body))}catch(_){}}
  const direct=fromMetadata(entries,base);if(direct)return direct;
  // Flight metadata can be embedded in string fragments rather than JSON meta tuples.
  const decoded=text.replace(/\\"/g,'"').replace(/\\u00a0/gi,' ');
  const title=(decoded.match(/(?:og:title|twitter:title)[\s\S]{0,160}?content[\"\s:]+([^\"\n]{5,160})/i)||[])[1];
  if(title){const fake=[['$','meta',null,{property:'og:title',content:title}]];return fromMetadata(fake,base)}
  return null;
 }
 async function flightProduct(href){
  const u=new URL(href);u.searchParams.set('_rsc','hermes');
  const r=await fetch(u.href,{credentials:'same-origin',headers:{'RSC':'1','Accept':'text/x-component','Next-Router-Prefetch':'1'}});
  if(!r.ok)return null;const t=await r.text();
  if(t.includes('<html')){const doc=new DOMParser().parseFromString(t,'text/html');return metadataDoc(doc,href)}
  return parseFlight(t,href);
 }
 function metadataDoc(doc,base){
  const metas=[...doc.querySelectorAll('meta[property],meta[name]')].map(m=>({property:m.getAttribute('property'),name:m.getAttribute('name'),content:m.content}));
  return fromMetadata(metas.map(m=>['$','meta',null,m]),base);
 }
 // Next.js can return an empty server shell to fetch(). A same-origin iframe
 // executes the site's client renderer, so we inspect its live DOM instead.
 async function renderedCategory(href){
  const frame=document.createElement('iframe');
  frame.setAttribute('aria-hidden','true');
  frame.style.cssText='position:fixed!important;left:-10000px!important;top:0!important;width:1280px!important;height:900px!important;opacity:0!important;pointer-events:none!important;border:0!important;';
  document.body.appendChild(frame);
  try{
   await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('tempo limite do iframe')),20000);
    frame.onload=()=>{clearTimeout(timer);resolve()};
    frame.onerror=()=>{clearTimeout(timer);reject(Error('iframe não carregou'))};
    frame.src=href;
   });
   let doc;
   for(let n=0;n<40;n++){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    try{doc=frame.contentDocument}catch{throw Error('iframe bloqueado pela origem')}
    if(!doc)throw Error('iframe sem acesso ao documento');
    if(doc.querySelector('.class-card-root'))break;
    await wait(350);
   }
   if(!doc?.querySelector('.class-card-root'))return null;
   // Click the site's own load-more control. Capture cards from every stage,
   // since some React lists replace earlier cards rather than append them.
   const snapshots=[];let previous=-1,stalled=0;
   for(let step=0;step<30;step++){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    snapshots.push(new DOMParser().parseFromString(doc.documentElement.outerHTML,'text/html'));
    const buttons=[...doc.querySelectorAll('button,[role="button"]')];
    const more=buttons.find(b=>/^(?:ver|carregar|mostrar)\s+mais(?:\s+produtos|\s+itens)?$/i.test(clean(b.textContent))&&!b.disabled&&b.getAttribute('aria-disabled')!=='true');
    if(!more)break;
    const before=doc.querySelectorAll('.class-card-root').length;
    more.click();
    let changed=false;
    for(let tick=0;tick<18;tick++){
     await wait(350);
     const after=doc.querySelectorAll('.class-card-root').length;
     if(after!==before){changed=true;break}
     if(!doc.contains(more)){changed=true;break}
    }
    const current=doc.querySelectorAll('.class-card-root').length;
    if(!changed||current===previous)stalled++;else stalled=0;
    previous=current;
    if(stalled>=2)break;
   }
   // Combine the cards from all loaded stages into one parseable document.
   const result=snapshots[snapshots.length-1];
   const target=result.querySelector('main')||result.body;
   const known=new Set([...result.querySelectorAll('.class-card-root')].map(c=>clean(c.querySelector('.class-card-title')?.textContent).toLowerCase()));
   for(const snap of snapshots)for(const card of snap.querySelectorAll('.class-card-root')){
    const key=clean(card.querySelector('.class-card-title')?.textContent).toLowerCase();
    if(!key||known.has(key))continue;
    target.appendChild(result.importNode(card,true));known.add(key);
   }
   return result;
  }finally{frame.remove()}
 }
 // Read detail panels by clicking the actual React card in the same-origin
 // rendered category. Never replace a verified card price with modal guesses.
 function detailDescription(doc,name){
  const candidates=[...doc.querySelectorAll('[role="dialog"],dialog,[aria-modal="true"],[class*="modal"],[class*="Modal"],[class*="drawer"],[class*="Drawer"]')].filter(e=>e.getClientRects().length);
  const root=candidates.find(e=>clean(e.textContent).toLowerCase().includes(clean(name).toLowerCase().slice(0,18)))||candidates[0];
  if(!root)return '';
  const selectors=['[class*="description"]','[class*="Description"]','[data-testid*="description"]','[itemprop="description"]'];
  let descriptions=selectors.flatMap(sel=>[...root.querySelectorAll(sel)]).map(e=>clean(e.textContent));
  if(!descriptions.length)descriptions=[...root.querySelectorAll('p')].map(e=>clean(e.textContent));
  return descriptions.filter(t=>t.length>=25&&t.length<2500&&!/^(?:R\$|comprar|adicionar|entrega|calcular frete)/i.test(t)&&!/^em at[eé] \d+x/i.test(t)).sort((a,b)=>b.length-a.length)[0]||'';
 }
 async function detailFromRendered(href,products){
  const frame=document.createElement('iframe');frame.setAttribute('aria-hidden','true');
  frame.style.cssText='position:fixed!important;left:-10000px!important;top:0!important;width:1280px!important;height:900px!important;opacity:0!important;pointer-events:none!important;border:0!important;';
  document.body.appendChild(frame);
  const result=new Map();
  try{
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('tempo limite')),18000);frame.onload=()=>{clearTimeout(timer);resolve()};frame.onerror=()=>{clearTimeout(timer);reject(Error('falha iframe'))};frame.src=href});
   let doc=frame.contentDocument;
   for(let t=0;t<30&&!doc?.querySelector('.class-card-root');t++){await wait(300);doc=frame.contentDocument}
   if(!doc)return result;
   for(const product of products){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    let card=[...doc.querySelectorAll('.class-card-root')].find(e=>slug(e.querySelector('.class-card-title')?.textContent)===slug(product.nome));
    if(!card)continue;
    const target=card.querySelector('.class-btn-buy')||card.querySelector('.class-card-title')||card;
    try{target.click()}catch{continue}
    let description='';
    for(let t=0;t<12;t++){await wait(250);doc=frame.contentDocument;description=detailDescription(doc,product.nome);if(description)break}
    if(description)result.set(slug(product.nome),description);
    const close=[...doc.querySelectorAll('[role="dialog"] button,dialog button,[aria-modal="true"] button,[class*="modal"] button')].find(b=>/fechar|close|×|✕/i.test(clean(b.textContent)||b.getAttribute('aria-label')||''));
    if(close)try{close.click()}catch{}
    if(!close){try{frame.contentWindow.history.back();await wait(350)}catch{}}
    if(!doc.querySelector('.class-card-root'))break;
   }
  }finally{frame.remove()}
  return result;
 }
 async function extract(){
  if(!/(^|\.)floriculturahelena\.com\.br$/i.test(location.hostname)&&!document.querySelector('a[href*="eflorista.com.br"],img[src*="eflorista.com.br"]'))throw Error('eFlorista: plataforma não confirmada.');
  const warnings=[],rows=[],cats=new Map(),pages=new Map(),hints=new Map(),seenProducts=new Set(),seenPages=new Set();
  let home=document;try{home=await getDoc(location.origin+'/')}catch(e){warnings.push('eFlorista: página inicial inacessível por fetch; usando navegação da aba atual.')}
  for(const d of [home,document])for(const c of navCandidates(d,location.origin+'/'))if(!cats.has(c.href))cats.set(c.href,c.label);
  if(location.pathname!=='/'&&!cats.has(location.href))cats.set(location.href,clean(document.querySelector('h1')?.textContent)||location.pathname.split('/').pop());
  if(!cats.size)throw Error('eFlorista: nenhuma categoria identificada. Abra a página inicial e aguarde o menu carregar.');
  const queue=[...cats.keys()];let scanned=0;const scannedDocs=new Map();
  while(queue.length&&scanned<180){
   if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
   const href=queue.shift();if(seenPages.has(href))continue;seenPages.add(href);scanned++;
   let doc;try{doc=new URL(href).pathname===location.pathname&&new URL(href).search===location.search?document:await getDoc(href)}catch(e){
    try{doc=await renderedCategory(href)}catch(_){}
    if(!doc){warnings.push('eFlorista: página não acessível '+new URL(href).pathname+': '+e.message);continue}
   }
   if(true){
    try{const live=await renderedCategory(href);if(live)doc=live}
    catch(e){warnings.push('eFlorista: renderização da categoria '+new URL(href).pathname+': '+e.message)}
   }
   scannedDocs.set(href,doc);
   const root=[...cats.keys()].find(c=>new URL(c).pathname===new URL(href).pathname)||href;
   const cards=cardData(doc,href);for(const [u,v] of cards)hints.set(u,v);const found=[...new Set([...cards.keys(),...productCandidates(doc,href),...links(doc,href).filter(({a,u})=>u.pathname!=='/'&&!/^\/(?:categorias?|complementos)(?:\/|$)/.test(u.pathname)&&!!(a.querySelector('img')||a.closest('article,[class*=product],[class*=Product]')?.querySelector('img'))).map(x=>x.u.href)])];if(found.length){const arr=pages.get(root)||new Set();found.forEach(x=>arr.add(x));pages.set(root,arr)}
   // Discover nested categories and pagination from the category itself.
   for(const c of navCandidates(doc,href))if(!cats.has(c.href)&&cats.size<100){cats.set(c.href,c.label);queue.push(c.href)}
   for(const {a,u} of links(doc,href)){if(seenPages.has(u.href)||queue.includes(u.href))continue;const same=u.pathname===new URL(href).pathname&&u.search!==new URL(href).search;const page=/^(?:próxima|proxima|next|\d+)$/i.test(clean(a.textContent))||a.getAttribute('rel')==='next';if((same||page&&u.pathname===new URL(href).pathname)&&queue.length<200)queue.push(u.href)}
   await wait(35);
  }
  let count=0;let tried=0, htmlOk=0, metadataOk=0;
  // eFlorista cards are clickable divs, not anchors. Read the card directly.
  const directSeen=new Set();const categoryStats=[];
  for(const [href,doc] of scannedDocs){
   const label=cats.get(href)||clean(doc.querySelector('h1')?.textContent)||'Produtos';
   const local=[];
   for(const item of efloristaCards(doc,href)){
    const key=slug(item.nome);
    if(directSeen.has(key))continue;
    directSeen.add(key);local.push(item);count++;
   }
   categoryStats.push(label+': '+local.length);if(local.length)rows.push({tipo:'Categoria',nome:label},...local);
  }

  // Product pages expose the full HTML description in meta[name=description].
  // Category cards are clickable divs; clicking their buy button does not
  // reliably open the product detail. Resolve the public slug instead.
  function productSlug(name){return clean(name).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}
  function usefulDescription(value,name){
   const t=clean(value||'');const normalized=t.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
   const product=clean(name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
   if(t.length<25||normalized===product)return false;
   if(/(?:este produto nao esta disponivel|produto indisponivel|fora de estoque|pagina nao encontrada|404 not found|compre online|entrega rapida)/i.test(normalized))return false;
   return true;
  }
  function decodeDescription(raw){
   const parsed=new DOMParser().parseFromString(String(raw||''),'text/html');
   return clean(parsed.body?.textContent||raw);
  }
  function detailDescriptions(doc,name){
   const candidates=[];
   const add=(raw,source)=>{const value=decodeDescription(raw);if(value)candidates.push({value,source})};
   add(doc.querySelector('meta[name="description"]')?.getAttribute('content'),'meta');
   add(doc.querySelector('meta[property="og:description"]')?.getAttribute('content'),'og');
   add(doc.querySelector('meta[name="twitter:description"]')?.getAttribute('content'),'twitter');
   for(const p of structured(doc)){
    if(!p.name||slug(p.name)===slug(name))add(p.description,'jsonld');
   }
   const main=doc.querySelector('main')||doc.body;
   if(main){
    const selectors=['[itemprop="description"]','[class*="product-description"]','[class*="productDescription"]','[class*="description-content"]','[class*="descriptionContent"]','[id="description"]'];
    for(const selector of selectors)for(const el of main.querySelectorAll(selector))add(el.textContent,'visible');
   }
   // Prefer real product-specific text; do not use generic page boilerplate.
   const valid=candidates.filter(x=>usefulDescription(x.value,name));
   valid.sort((a,b)=>({meta:0,jsonld:1,visible:2,og:3,twitter:4}[a.source]??5)-({meta:0,jsonld:1,visible:2,og:3,twitter:4}[b.source]??5));
   return {best:valid[0]||null,rejected:candidates.length>0&&!valid.length};
  }
  let detailsRecovered=0,detailsAttempted=0,detailsUnresolved=0,detailsRejected=0,detailsFallback=0;
  const detailRows=rows.filter(r=>r.tipo==='Produto'&&!r.descricao);
  // Bounded concurrency: never hammer the shop or block extraction indefinitely.
  let nextDetail=0;
  async function detailWorker(){
   while(nextDetail<detailRows.length){
    if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
    const row=detailRows[nextDetail++];detailsAttempted++;
    const href=location.origin+'/'+productSlug(row.nome);
    try{
     const doc=await getDoc(href);
     const canonical=doc.querySelector('link[rel="canonical"]')?.href||'';
     const title=clean(doc.querySelector('h1')?.textContent||'');
     // Never attach a description from a redirect or a different product.
     if(canonical&&new URL(canonical,href).pathname!==new URL(href).pathname){detailsUnresolved++;continue}
     if(title&&slug(title)!==slug(row.nome)){detailsUnresolved++;continue}
     const result=detailDescriptions(doc,row.nome);
     if(result.best){row.descricao=result.best.value;detailsRecovered++;if(result.best.source!=='meta')detailsFallback++}
     else {detailsUnresolved++;if(result.rejected)detailsRejected++}
    }catch(_){detailsUnresolved++}
   }
  }
  await Promise.all(Array.from({length:3},()=>detailWorker()));
  for(const [cat,items] of pages){const local=[];for(const href of items){if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');if(seenProducts.has(href))continue;seenProducts.add(href);tried++;try{const doc=href===location.href?document:await getDoc(href);htmlOk++;const ps=structured(doc);let added=false;for(const p of ps){const item=productData(p);if(item&&!directSeen.has(slug(item.nome))){directSeen.add(slug(item.nome));local.push(item);count++;added=true;break}}if(!added){const fallback=visibleProduct(doc,href,hints.get(href));if(fallback&&!directSeen.has(slug(fallback.nome))){directSeen.add(slug(fallback.nome));local.push(fallback);count++;added=true}}if(!added){const metadata=metadataDoc(doc,href)||await flightProduct(href);if(metadata&&!directSeen.has(slug(metadata.nome))){directSeen.add(slug(metadata.nome));local.push(metadata);count++;metadataOk++;added=true}}if(!added&&hints.has(href)&&!directSeen.has(slug(hints.get(href).name))){const hint=hints.get(href);directSeen.add(slug(hint.name));local.push({...hint,tipo:'Produto',disponibilidade:''});count++;added=true;warnings.push('eFlorista: produto recuperado do card, descrição pode estar incompleta: '+hint.name)}if(!added)warnings.push('eFlorista: produto sem preço validável: '+new URL(href).pathname)}catch(e){if(hints.has(href)&&!directSeen.has(slug(hints.get(href).name))){const hint=hints.get(href);directSeen.add(slug(hint.name));local.push({...hint,tipo:'Produto',disponibilidade:''});count++;warnings.push('eFlorista: detalhe inacessível, dados recuperados do card: '+hint.name)}else warnings.push('eFlorista: produto inacessível '+new URL(href).pathname+': '+e.message)}await wait(35)}if(local.length)rows.push({tipo:'Categoria',nome:cats.get(cat)||new URL(cat).pathname.split('/').filter(Boolean).pop()||'Flores'},...local)}
  if(!count)throw Error('eFlorista: nenhum produto validado. Diagnóstico: '+cats.size+' categorias; '+scanned+' páginas verificadas; '+pages.size+' categorias com candidatos; '+tried+' links de produtos tentados; '+htmlOk+' HTMLs carregados. Envie esta mensagem e um HAR com uma categoria aberta.');
  if(scanned>=180)warnings.push('eFlorista: limite de 180 páginas de categoria/paginação atingido; confira se há itens faltando.');
  warnings.push('eFlorista: '+count+' produtos com preço confirmado; '+scanned+' páginas de categorias/paginação verificadas.');
  warnings.push('eFlorista: produtos únicos por categoria: '+categoryStats.join(' | ').slice(0,1700));
  warnings.push('eFlorista: '+detailsRecovered+' descrições úteis recuperadas em '+detailsAttempted+' páginas individuais consultadas ('+detailsFallback+' por fontes alternativas); '+detailsUnresolved+' sem descrição confirmada'+(detailsRejected?' ('+detailsRejected+' textos genéricos ou inválidos rejeitados)':'')+'.');
  const imageHosts={};for(const row of rows.filter(r=>r.tipo==='Produto')){try{const host=new URL(row.imagem,location.href).hostname;imageHosts[host]=(imageHosts[host]||0)+1}catch{imageHosts['URL inválida']=(imageHosts['URL inválida']||0)+1}}
  warnings.push('eFlorista: diagnóstico de imagens (URLs não verificadas por rede): '+Object.entries(imageHosts).map(([host,n])=>host+': '+n).join(' | ')+'.');
  // HTMLImageElement checks actual browser image loading without requiring CORS or HEAD.
  // No image URLs are modified, removed, or uploaded by this diagnostic.
  const imageRows=rows.filter(r=>r.tipo==='Produto'&&r.imagem);
  const imageUrls=[...new Set(imageRows.map(r=>r.imagem))];
  const imageResults=new Map();let imageIndex=0;
  async function inspectImage(raw){
   let u;try{u=new URL(raw,location.href)}catch{return 'invalid-url'}
   if(!/^https?:$/.test(u.protocol))return 'invalid-url';
   return await new Promise(resolve=>{
    const img=new Image();let finished=false;
    const finish=(status)=>{if(finished)return;finished=true;clearTimeout(timer);img.onload=null;img.onerror=null;resolve(status)};
    const timer=setTimeout(()=>finish('timeout-inconclusive'),8000);
    img.onload=()=>finish(img.naturalWidth>0&&img.naturalHeight>0?'loaded-image':'empty-image');
    img.onerror=()=>finish('load-error-inconclusive');
    img.src=u.href;
    if(img.complete&&img.naturalWidth>0)finish('loaded-image');
   });
  }
  async function imageWorker(){while(imageIndex<imageUrls.length){
   if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');
   const imgUrl=imageUrls[imageIndex++];imageResults.set(imgUrl,await inspectImage(imgUrl));
  }}
  await Promise.all(Array.from({length:6},()=>imageWorker()));
  const imageStatus={};const imageByHost={};for(const row of imageRows){
   const status=imageResults.get(row.imagem)||'not-tested';imageStatus[status]=(imageStatus[status]||0)+1;
   let host='URL inválida';try{host=new URL(row.imagem,location.href).hostname}catch(_){}
   const group=imageByHost[host]||(imageByHost[host]={});group[status]=(group[status]||0)+1;
  }
  warnings.push('eFlorista: carregamento real de imagens (elemento img, sem alterar URLs): '+Object.entries(imageStatus).map(([status,n])=>status+': '+n).join(' | ')+'. Erros e timeouts não comprovam arquivo inexistente.');
  warnings.push('eFlorista: imagens por domínio: '+Object.entries(imageByHost).map(([host,group])=>host+' ['+Object.entries(group).map(([status,n])=>status+': '+n).join(', ')+']').join(' | ').slice(0,1600)+'.');
  warnings.push('eFlorista: complementos não associados automaticamente; a categoria Complementos é tratada como produtos independentes.');
  return {nomeArquivo:'catalogo_eflorista_'+slug(document.querySelector('meta[property="og:site_name"]')?.content||location.hostname),dadosBrutos:rows,avisos:warnings,meta:{products:count,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:0,options:0,source:'eflorista-product-pages-242'}};
 }
 window.CardapioExt.Scrapers.eflorista={extract};
})();
