(function () {
  'use strict';
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const row = (tipo, x = {}) => ({tipo, nome:'', descricao:'', valor:'', valorCusto:'', valorPromocional:'', imagem:'', codigoPDV:'', disponibilidade:'', tipoComplemento:'', qtdeMinima:'', qtdeMaxima:'', calculoComplementos:'', reaproveitar:'', ...x});
  const money = (v) => {
    const s = clean(v).replace(/R\$\s*/gi, '');
    const m = s.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/);
    if (!m) return '0,00';
    const n = Number(m[0].includes(',') ? m[0].replace(/\./g,'').replace(',','.') : m[0]);
    return Number.isFinite(n) ? n.toFixed(2).replace('.',',') : '0,00';
  };
  const image = (root) => {
    for (const img of root.querySelectorAll('img')) {
      const src = img.currentSrc || img.getAttribute('src') || '';
      if (!src || /^(data:|blob:)/i.test(src) || /logo|icon|avatar|cart|carrinho/i.test(src)) continue;
      try { return new URL(src, location.href).href; } catch (_) {}
    }
    return '';
  };
  const text = (root, selector) => clean(root.querySelector(selector)?.textContent);
  const notify = (message, current, total) => { try { chrome.runtime.sendMessage({from:'HERMES_UNIVERSAL_EXTRACTOR', type:'progress', message, current, total}); } catch (_) {} };
  const stop = () => { if (window.__CARDAPIO_STOP__) throw Error('Extração Mais Delivery cancelada.'); };
  const visible = (el) => !!(el && (el.getClientRects().length || el === document.body));
  const priceLabel = (s) => { const m=clean(s).match(/R\$\s*\d[\d.,]*/i); return m ? money(m[0]) : ''; };
  const sectionTitle = (el) => {
    const t = text(el, 'h1,h2,h3,h4,h5,h6,[class*="title"],[class*="Title"]');
    return t || clean(el.textContent).slice(0,100);
  };
  // Read actual product detail sections, not generic page-level checkbox wrappers.
  // Mais Delivery places each modifier heading (h5) immediately before its options.
  // Modifier headings are siblings of option containers in the product detail.
  // Use the first non-label h5 per block and never reuse options from another group.
  function readOptions(root) {
    const groups=[];
    const headings=[...root.querySelectorAll('h5')].filter(h=>visible(h) && !h.closest('label') && !h.closest('.MuiFormControlLabel-root'));
    const used=new Set();
    for(const h of headings) {
      const name=clean(h.textContent);
      if(!name || name.length>180) continue;
      const choices=[];
      for(let el=h.nextElementSibling;el;el=el.nextElementSibling) {
        if(/^H[1-6]$/.test(el.tagName) || el.querySelector(':scope > h5:not(label h5)')) break;
        choices.push(...el.querySelectorAll('input[name="idOpcaoNivel"],input[type="checkbox"],input[type="radio"]'));
      }
      const options=[];
      for(const input of choices) {
        if(used.has(input)) continue;
        const label=input.closest('label') || (input.id ? root.querySelector('label[for="'+input.id.replace(/"/g,'')+'"]') : null);
        if(!label) continue;
        const raw=clean(label.textContent);
        const title=clean(label.querySelector('h5')?.textContent || raw.replace(/\s*R\$\s*\d[\d.,]*.*$/i,''));
        if(!title || title.length>160) continue;
        used.add(input);
        options.push({nome:title,valor:priceLabel(raw)||'0,00',radio:input.type==='radio'});
      }
      if(!options.length) continue;
      // The displayed 0 / N counter often precedes the heading as a sibling.
      const parent=h.parentElement;
      const previous=[...parent.children].slice(0,[...parent.children].indexOf(h)).reverse();
      const counter=clean(previous.find(e=>/^P$/.test(e.tagName) && /\d+\s*\/\s*\d+/.test(e.textContent))?.textContent || '');
      const match=counter.match(/\b(\d+)\s*\/\s*(\d+)\b/);
      const max=match && +match[2]>0 ? +match[2] : options.some(o=>o.radio) ? 1 : options.length;
      const min=/obrigat[oó]ri|escolha pelo menos|m[ií]nimo\s*[1-9]/i.test(name+' '+counter) ? 1 : 0;
      groups.push({name,min,max,options});
    }
    return groups;
  }
  function detail(expectedName) {
    const normalize=v=>clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const target=normalize(expectedName);
    // Product headings may be h3 or h4, and modifier fields can live well
    // above the heading's immediate parent within the React detail screen.
    for(const h of document.querySelectorAll('h4.jss116,h3,h4,h2')) {
      if(!visible(h) || !target || normalize(h.textContent)!==target) continue;
      // A catalog card has its own h3; it is NOT a detail screen.
      if(h.closest('.jss7')) continue;
      let root=h.parentElement;
      for(let depth=0;root && depth<7;depth++,root=root.parentElement) {
        if(!root.querySelector('input[name="idOpcaoNivel"],input[type="checkbox"],input[type="radio"]')) continue;
        const groups=readOptions(root);
        if(!groups.length) continue;
        const price=priceLabel(clean(root.textContent).slice(0,450));
        const desc=[...root.querySelectorAll('p')].map(e=>clean(e.textContent)).find(t=>t.length>20 && t.length<500 && !/R\$|\d+\s*\/\s*\d+/.test(t))||'';
        return {name:clean(h.textContent),price:price||'0,00',description:desc,image:image(root),groups};
      }
    }
    return null;
  }
  function inCatalog() { return listCards().length>0; }
  async function waitCatalog(ms=4400) {
    for(let i=0;i<Math.ceil(ms/200);i++) { stop(); if(inCatalog()) return true; await sleep(200); }
    return false;
  }
  async function restoreCatalog(previousUrl) {
    const modal=[...document.querySelectorAll('[role="dialog"],.MuiDialog-root,.MuiModal-root')].find(visible) || null;
    if(modal && visible(modal)) {
      const close=modal.querySelector('button[aria-label*="close" i],button[aria-label*="fechar" i],button[title*="fechar" i]');
      if(close) { close.click(); await sleep(350); }
    }
    if(await waitCatalog(500) && !(modal && visible(modal))) return true;
    // React Router often uses an in-app back arrow instead of a browser route.
    // The Mais Delivery detail header uses a clickable SVG arrow (.jss78),
    // not a semantic button. Prefer its explicit return control.
    const detailArrow=[...document.querySelectorAll('.jss76 svg.jss78, svg.jss78, svg[style*="cursor: pointer"]')].find(el => visible(el) && el.querySelector('path') && !el.closest('.jss7'));
    if(detailArrow && visible(detailArrow)) {
      detailArrow.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
      if(await waitCatalog(5500)) return true;
      const svgParent=detailArrow.parentElement;
      if(svgParent && visible(svgParent)) {svgParent.click(); if(await waitCatalog(3500)) return true;}
    }
    const candidates=[...document.querySelectorAll('button,[role="button"],a')].filter(visible);
    const back=candidates.find(el=>/voltar|back|retornar/i.test(clean(el.getAttribute('aria-label')||el.getAttribute('title')||''))) ||
      candidates.find(el=>!!el.querySelector('[data-testid="ArrowBackIcon"],svg[data-testid="ArrowBackIcon"]'));
    if(back) {back.click();if(await waitCatalog(3000)) return true;}
    // Browser history fallback only when the SPA actually changed its URL.
    // Calling history.back() on a same-route detail can leave the shop entirely.
    if(location.href!==previousUrl) {
      history.back(); if(await waitCatalog(5000)) return true;
    }
    return inCatalog();
  }
  function listCards() {
    // Mais Delivery renders catalog sections as jss9/jss10 and item cards as jss7/jss19.
    // Do not treat the restaurant header (jss94) or delivery fees as merchandise.
    const found=[]; const seen=new Set();
    const sections=[...document.querySelectorAll('div[class~="css-9zuxvs"]')];
    const roots=sections.length ? sections : [document];
    for (const section of roots) {
      const groupName=clean(section.querySelector('h5.jss10, .jss9 h5')?.textContent) || category();
      const candidates=[...section.querySelectorAll('.jss7, [class*="productCard"], [class*="ProductCard"]')];
      for (const el of candidates) {
        if (!visible(el)) continue;
        const name=text(el,'h3.jss19, h3.jss20, h3[class*="jss"], h4[class*="product"]');
        const price=priceLabel(el.textContent);
        if (!name || !price || name.length>155 || /^pimenta burger$/i.test(name)) continue;
        const img=image(el);
        const description=text(el,'p.jss21, p[class*="description"], p[class*="Description"]');
        const key=groupName+'|'+name+'|'+price;
        if(seen.has(key)) continue;
        seen.add(key);
        found.push({el,name,price,description,image:img,url:'',category:groupName});
      }
    }
    // Fallback only to cards with both a product heading and a price within the same card.
    if (!found.length) {
      for (const heading of document.querySelectorAll('h3.jss19,h3.jss20')) {
        const el=heading.closest('.jss7') || heading.parentElement?.parentElement;
        if (!el || !visible(el)) continue;
        const name=clean(heading.textContent), price=priceLabel(el.textContent);
        if (!name || !price) continue;
        const key=name+'|'+price;
        if(seen.has(key))continue;
        seen.add(key);
        found.push({el,name,price,description:text(el,'p.jss21'),image:image(el),category:category()});
      }
    }
    return found;
  }
  const build = (item) => {
    const rows=[row('Produto',{nome:item.name,descricao:item.description||'',valor:item.price||'0,00',imagem:item.image||''})];
    for (const g of item.groups||[]) {
      if (!g.options?.length) continue;
      const max=Math.max(1,Math.min(1000,g.max||g.options.length));
      rows.push(row('Complemento',{nome:g.name,tipoComplemento:max===1?'Apenas uma opcao':'Mais de uma opcao sem repeticao',qtdeMinima:String(g.min||0),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:'Nao'}));
      for (const opt of g.options) rows.push(row('Opcao',{nome:opt.nome,valor:opt.valor}));
    }
    return rows;
  };
  function category() {
    const active=document.querySelector('[aria-current="page"], [class*="active"] [class*="category"], [class*="subCategory"] h1, [class*="subCategory"] h2');
    let value=clean(active?.textContent);
    if (!value || value.length>90) value=clean(document.querySelector('main h1,main h2')?.textContent);
    if (!value || value.length>90) value='Produtos';
    return value;
  }

  // Alpha 0.8.165: operation 21 provides the complete product/modifier tree.
  // Fetch only public menu data; do not navigate through the React detail screen.
  async function extractFromApi21() {
    const segment=(location.pathname.match(/\/subcategorie\/([^/?#]+)/)||[])[1]||'';
    let restaurantId='';
    try { restaurantId=(atob(decodeURIComponent(segment))||'').replace(/[^0-9]/g,''); } catch (_) {}
    if (!restaurantId) return null;
    const endpoint='/oapi/v1/controller/operacao_oapi.php';
    // Operation 21 requires the regional selector in the request body.
    // Match the captured successful request for Pimenta Burger exactly.
    // Other restaurants can provide this through their rendered city selector.
    const knownCities={'51657':'Baln. Gaivota/Sombrio'};
    const cityFromPage=clean(document.querySelector('[data-cidade],select[name="dsCidade"] option:checked')?.getAttribute('data-cidade') || document.querySelector('select[name="dsCidade"] option:checked')?.value || '');
    const city=cityFromPage||knownCities[restaurantId]||'';
    const payload={nr_operacao:21,idRestaurante:restaurantId,idUsuario:'0',idOrigem:9,versaoApp:'9.9.8'};
    if(city)payload.dsCidade=city;
    // Prefer the successful operation-21 response intercepted while the PWA loaded.
    // The page may have transient request/session requirements that do not permit
    // reissuing the same operation from an extension isolated world.
    let data=null;
    try {
      const cached=JSON.parse(sessionStorage.getItem('__HERMES_MAISDELIVERY_MENU21_V2__')||'null');
      if(cached && String(cached.idRestaurante)===restaurantId && Array.isArray(cached.cardapio?.categorias)) data=cached;
    } catch (_) {}
    if(!data) {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),credentials:'same-origin'});
      if (!response.ok) throw Error('API 21: HTTP '+response.status);
      data=await response.json();
    }
    const categories=data?.cardapio?.categorias;
    if(data?.retorno!=='OK'||!Array.isArray(categories)||!categories.length) throw Error('API 21: catálogo ausente');
    const imported=[];const notices=[];const keys=new Set();let products=0,groups=0,options=0;
    const toMoney=v=>{
      let n=Number(String(v??'0').replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.'));
      return Number.isFinite(n)?n.toFixed(2).replace('.',','):'0,00';
    };
    const photo=v=>{
      const value=clean(v);if(!value)return '';
      try{return new URL(value.startsWith('http')?value:'/api/'+value.replace(/^\/?api\//,''),location.origin).href;}catch(_){return '';}
    };
    const addProduct=(p,cat)=>{
      const name=clean(p?.dsNome),id=clean(p?.idCardapio);
      if(!name)return;
      const key=id||cat+'|'+name;
      if(keys.has(key))return;
      keys.add(key);
      imported.push(row('Produto',{nome:name,descricao:clean(p.dsDescricao),valor:toMoney(p.vlItem??p.vlMinimo),imagem:photo(p.dsImagem||p.dsImgPro||p.dsImgSub)}));products++;
      for(const level of Array.isArray(p.niveis)?p.niveis:[]) {
        const valid=(Array.isArray(level.opcoesNivel)?level.opcoesNivel:[]).filter(o=>clean(o?.dsNome)&&String(o?.flgAtivo??'1')!=='0');
        if(!valid.length)continue;
        const min=Math.max(0,parseInt(level.qtMinOpcao,10)||0);
        const max=Math.max(1,parseInt(level.qtMaxOpcao,10)||valid.length);
        const title=clean(level.dsTitulo)||'Adicionais';
        imported.push(row('Complemento',{nome:title,tipoComplemento:max===1?'Apenas uma opcao':'Mais de uma opcao sem repeticao',qtdeMinima:String(Math.min(min,max)),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:'Nao'}));groups++;
        for(const o of valid){imported.push(row('Opcao',{nome:clean(o.dsNome),descricao:clean(o.dsDescricao),valor:toMoney(o.vlItem)}));options++;}
      }
    };
    // Promotions are displayed as their own catalog category, but may not contain modifier trees.
    const promotions=data?.promocao?.categorias;
    if(promotions && Array.isArray(promotions.items) && promotions.items.length) {
      imported.push(row('Categoria',{nome:clean(promotions.dsCategoria)||'Promoções'}));
      for(const p of promotions.items) {
        const name=clean(p.dsPromocao||p.dsNome);if(!name)continue;
        imported.push(row('Produto',{nome:name,valor:toMoney(p.vlDesconto??p.vlNormal),imagem:photo(p.dsImagem||p.dsImagemUrl)}));products++;
      }
    }
    for(const c of categories){
      const cat=clean(c.dsCategoria)||'Produtos';
      const direct=Array.isArray(c.produtos)?c.produtos:[];
      const sub=Array.isArray(c.subcategorias)?c.subcategorias:[];
      const all=[...direct,...sub.flatMap(s=>Array.isArray(s.produtos)?s.produtos:[])];
      if(!all.length)continue;
      imported.push(row('Categoria',{nome:cat}));
      for(const p of all)addProduct(p,cat);
    }
    if(products<1)throw Error('API 21: nenhum produto retornado');
    if(!groups) throw Error('API 21: produtos recebidos, mas nenhum grupo confirmado (cidade='+ (city||'não informada') +')');
    if(!groups)notices.push('Mais Delivery: API 21 retornou produtos sem grupos de complementos; verificar se esta loja oferece adicionais.');
    notify('Mais Delivery: '+products+' produtos e '+groups+' grupos obtidos diretamente pela API.',products,products);
    return {nomeArquivo:'catalogo_maisdelivery_'+location.hostname.split('.')[0],dadosBrutos:imported,avisos:notices,meta:{products,complements:groups,options,source:'api21'}};
  }

  async function extract() {
    let apiFailure='';
    try {
      const api=await extractFromApi21();
      if(api)return api;
    } catch(e) {
      apiFailure=clean(e?.message||e);
      console.warn("Hermes Mais Delivery API 21:",e);
    }
    stop();
    notify('Mais Delivery: identificando as categorias e os cartões reais...',0,0);
    const rows=[]; const seen=new Set(); const notices=[];
    if(apiFailure)notices.push('Mais Delivery: API 21 indisponível ('+apiFailure.slice(0,180)+'); utilizado catálogo visual parcial.');
    const cards=listCards();
    let currentCategory=''; let count=0; let detailCount=0;
    const add=(item, cat)=>{
      if (!item?.name) return;
      const key=cat+'|'+clean(item.name).toLowerCase()+'|'+item.price;
      if(seen.has(key))return;
      seen.add(key);
      if(currentCategory!==cat){rows.push(row('Categoria',{nome:cat}));currentCategory=cat;}
      rows.push(...build(item)); count++;
    };
    if (!cards.length) {
      // A single-product route is supported, but only when a known product-detail
      // heading is present. Never import the restaurant header as an item.
      const h=document.querySelector('h4.jss116, h3.jss19');
      const d=h ? detail(clean(h.textContent)) : null;
      if(d && clean(d.name)===clean(h.textContent)) add(d,category());
    }
    // Capture the complete catalog BEFORE entering a React detail route.
    // Route transitions can unmount the entire listing. A navigation error
    // must never truncate already-discovered categories and products.
    const catalog = cards.map(card => ({
      name:card.name, price:card.price, description:card.description,
      image:card.image, category:card.category || 'Produtos', groups:[]
    }));
    let navigationAvailable=true, skipped=0;
    for(let i=0;i<cards.length;i++) {
      stop();
      const card=cards[i];
      if(!navigationAvailable) { skipped++; continue; }
      const before=location.href;
      try {
        // Look up freshly mounted card elements rather than stale DOM nodes.
        const matches=()=>listCards().find(c=>c.category===card.category && c.name===card.name && c.price===card.price);
        let live=matches();
        if(!live) {
          for(let retry=0;retry<10 && !live;retry++){await sleep(200);live=matches();}
        }
        if(!live) throw Error('cartão não localizado na lista atual');
        const target=live.el.querySelector('.jss8') || live.el;
        target.scrollIntoView({block:'center',behavior:'instant'});
        await sleep(120);
        target.click();
        let d=null;
        for(let n=0;n<20;n++) {await sleep(200);stop();d=detail(card.name);if(d)break;}
        if(!d && inCatalog()) {
          const retry=matches();
          if(retry && retry.el!==target) {
            retry.el.click();
            for(let n=0;n<15;n++){await sleep(200);stop();d=detail(card.name);if(d)break;}
          }
        }
        if(d) {
          catalog[i]={...catalog[i],groups:d.groups,description:d.description||card.description,image:d.image||card.image};
          detailCount++;
        } else {
          notices.push(`${card.name}: detalhes ou adicionais não confirmados (rota: ${location.pathname}); dados do cartão preservados.`);
        }
      } catch(e) {
        notices.push(`${card.name}: falha ao abrir detalhe (${e.message}); dados do cartão preservados.`);
      }
      if(!await restoreCatalog(before)) {
        // No hard reload: it would destroy the in-memory extraction state.
        navigationAvailable=false;
        notices.push('Mais Delivery: retorno ao catálogo falhou após '+card.name+'. Os '+cards.length+' produtos identificados serão preservados; a leitura dos próximos detalhes foi suspensa.');
      }
      notify(`Mais Delivery: ${i+1} de ${cards.length} produtos verificados.`,i+1,cards.length);
    }
    // Materialize all cards in original order, even if the SPA got stuck.
    for(const item of catalog) add(item,item.category);
    if(skipped) notices.push(`Mais Delivery: ${skipped} produto(s) preservado(s) pelo catálogo, sem confirmação de adicionais devido à falha de navegação.`);
    if(!count) throw Error('Mais Delivery: nenhum cartão de produto confirmado. A extração foi interrompida para evitar gerar um CSV com informações da loja.');
    if(cards.length && detailCount<Math.ceil(cards.length/2)) notices.push(`Mais Delivery: apenas ${detailCount} de ${cards.length} detalhes com adicionais confirmados. O catálogo foi preservado, mas os complementos podem estar incompletos.`);
    if(cards.length && detailCount===0) notices.push('Mais Delivery: nenhum detalhe com adicionais confirmado. CSV contém somente produtos do catálogo; confira a navegação da loja.');
    if(detailCount && !rows.some(r=>r.tipo==='Complemento')) notices.push(`Mais Delivery: ${detailCount} detalhes confirmados, porém nenhum grupo de adicionais encontrado. Verifique se os produtos selecionados possuem adicionais.`);
    // Capture diagnostics only: never transfer order/customer payloads into CSV or notices.
    try {
      const capture=JSON.parse(sessionStorage.getItem('__HERMES_MAISDELIVERY_OPERATIONS_V1__')||'[]');
      const ops=[...new Set(capture.map(e=>Number(e.op)).filter(Number.isFinite))].sort((a,b)=>a-b);
      if (ops.length) notices.push('Mais Delivery: operacoes da API observadas nesta aba: '+ops.join(', ')+'. Diagnostico sem dados pessoais; grupos nao confirmados permanecem ausentes.');
      else notices.push('Mais Delivery: nenhuma operacao da API capturada nesta aba. Atualize a pagina apos instalar a versao para ativar o diagnostico.');
    } catch (_) {}

    const ncomplements=rows.filter(r=>r.tipo==='Complemento').length;
    notify(`Mais Delivery: ${count} produtos e ${ncomplements} grupos de complementos.`,count,count);
    return {nomeArquivo:'catalogo_maisdelivery_'+location.hostname.split('.')[0],dadosBrutos:rows,avisos:notices,meta:{products:count,complements:ncomplements,options:rows.filter(r=>r.tipo==='Opcao').length}};
  }
  window.CardapioExt.Scrapers.maisdelivery={extract};
})();
