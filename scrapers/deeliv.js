(function(){
'use strict';
window.CardapioExt=window.CardapioExt||{};window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
const txt=e=>clean(e?.innerText||e?.textContent);
const money=v=>{const m=clean(v).match(/R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+[.,]\d{2})/i);return m?Number(m[1].replace(/\./g,'').replace(',','.')).toFixed(2).replace('.',','):''};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const visible=e=>!!(e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
const notify=(message,current=0,total=0)=>{try{chrome.runtime.sendMessage({from:'HERMES_UNIVERSAL_EXTRACTOR',type:'progress',message,current,total})}catch(_){}};
const img=e=>e?.querySelector('img')?.currentSrc||e?.querySelector('img')?.getAttribute('data-src')||'';
function sections(){const panels=[...document.querySelectorAll('#accordion > .panel, #accordion .panel.panel-default')];return panels.map(p=>({name:txt(p.querySelector('.grupo-titulo,.panel-heading .panel-title')),cards:[...p.querySelectorAll('a.item-box')]})).filter(s=>s.name&&s.cards.length)}
function dialog(){
 const roots=[...document.querySelectorAll('#estModal,.modal,[role="dialog"],[role="basic"],.bootbox,.offcanvas,[class*="produto-modal"],[class*="item-modal"]')];
 return roots.filter(e=>visible(e)&&txt(e).length>25&&e.querySelector('input,button,select,[class*="opcao"],[class*="complement"],.modal-body'))
 .sort((a,b)=>{const score=e=>(e.id==='estModal'?100:0)+(e.classList.contains('show')?20:0)+(e.classList.contains('in')?20:0);return score(b)-score(a)})[0]||null;
}
function optionGroups(root){
 const groups=[], signatures=new Set();
 const normalize=v=>clean(v).replace(/\s*R\$\s*[\d.,]+\s*/gi,' ').trim();
 const invalidOption=v=>/^(?:[+\-−–—]|\+\s*|\-\s*|adicionar|remover|aumentar|diminuir|selecione|escolha|quantidade|\d+|r\$\s*[\d.,]+)$/i.test(clean(v))||clean(v).length<2;
 const validOptions=options=>options.filter(o=>!invalidOption(o.name)&&!/[+\-]\s*$/.test(o.name));
 const headingOf=el=>{
  let p=el;for(let depth=0;p&&p!==root&&depth<6;p=p.parentElement,depth++){
   const h=p.querySelector(':scope > legend,:scope > .panel-heading,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > [class*="titulo"],:scope > [class*="title"],:scope > label:not(:has(input))');
   if(h&&txt(h).length<120)return txt(h);
  }return '';
 };
 const limits=(title,context,isRadio,count)=>{
  const hint=clean(title+' '+context).slice(0,450);
  const range=hint.match(/(?:escolha|selecione|m[ií]nimo)\s*(?:de\s*)?(\d+)\s*(?:a|at[eé])\s*(\d+)/i);
  const minMatch=hint.match(/m[ií]nim[oa]\s*(?:de\s*)?(\d+)/i);
  const maxMatch=hint.match(/m[aá]xim[oa]\s*(?:de\s*)?(\d+)/i);
  const exact=hint.match(/(?:escolha|selecione)\s*(\d+)\s*(?:itens?|op[cç][oõ]es?|sabores?)/i);
  const mandatory=/obrigat[oó]ri/i.test(hint);
  const min=range?+range[1]:minMatch?+minMatch[1]:exact?+exact[1]:mandatory?1:0;
  const max=range?+range[2]:maxMatch?+maxMatch[1]:exact?+exact[1]:isRadio?1:count;
  return {min:Math.min(min,Math.max(1,max)),max:Math.max(1,max)};
 };
 const push=(title,options,context,isRadio)=>{
  const unique=[...new Map(validOptions(options).filter(o=>o.name&&o.name.length<=150).map(o=>[o.name.toLowerCase(),o])).values()];
  if(unique.length<2)return;
  if(unique.every(o=>/^(?:\+|\-|mais|menos)$/i.test(o.name)))return;
  title=clean(title)||'Escolha uma opção';if(title.length>120)title=title.slice(0,120);
  const sig=title+'|'+unique.map(o=>o.name).join('|');if(signatures.has(sig))return;signatures.add(sig);
  groups.push({name:title,...limits(title,context,isRadio,unique.length),options:unique});
 };
 const labelOf=e=>e.closest('label')||(e.id?root.querySelector('label[for="'+CSS.escape(e.id)+'"]'):null)||e.closest('.form-check,.checkbox,.radio,.item-opcao,.opcao,li,.custom-control')||e.parentElement;
 // Select dropdowns are common on Deeliv and were completely ignored by the previous parser.
 for(const sel of root.querySelectorAll('select')){
  if(sel.disabled)continue;
  const opts=[...sel.options].filter(o=>!o.disabled&&clean(o.value)&&!/^selecione|^escolha|^--+$|^0$|^null$/i.test(clean(o.textContent))).map(o=>({name:normalize(o.textContent),price:money(o.textContent)||'0,00',image:''}));
  const label=(sel.id&&root.querySelector('label[for="'+CSS.escape(sel.id)+'"]'));
  push(txt(label)||headingOf(sel)||sel.getAttribute('aria-label')||sel.name.replace(/[\[\]_]+/g,' '),opts,txt(sel.parentElement),true);
 }
 const controls=[...root.querySelectorAll('input[type="radio"],input[type="checkbox"],[role="radio"],[role="checkbox"]')].filter(e=>!e.disabled);
 const buckets=new Map();
 for(const input of controls){
  let key=clean(input.getAttribute('name')||input.getAttribute('data-grupo')||input.getAttribute('data-group'));
  // Checkbox names sometimes encode the option ID; group by the nearest enclosing option list instead.
  if(key&&/\d{4,}/.test(key)&&!input.matches('[type="radio"]'))key='';
  if(key)key='name:'+key;
  if(!key){let p=input.parentElement;while(p&&p!==root){const n=p.querySelectorAll('input[type="radio"],input[type="checkbox"]').length;
    if(n>=2&&n<=150&&(/fieldset|grupo|group|adicion|complement|opco|opç|variac|accordion|panel|lista|item-list|choices/i.test(p.tagName+' '+String(p.className||'')+' '+p.id)||p.querySelector(':scope > h3,:scope > h4,:scope > h5,:scope > legend,:scope > .titulo'))){key=p;break}p=p.parentElement}
  }
  if(!key)continue;
  if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(input);
 }
 for(const [key,inputs] of buckets){
  const options=inputs.map(input=>{const el=labelOf(input);let name=txt(el)||clean(input.getAttribute('aria-label')||input.getAttribute('data-label'));
    if(!name&&input.id)name=txt(root.querySelector('label[for="'+CSS.escape(input.id)+'"]'));
    return {name:normalize(name),price:money(txt(el))||'0,00',image:img(el)};
  });
  let parent=inputs[0];for(const input of inputs.slice(1)){while(parent&&!parent.contains(input))parent=parent.parentElement}
  const title=headingOf(parent)|| (typeof key==='string'?key.replace(/^name:/,'').replace(/[\[\]_]+/g,' '):headingOf(key))||'Escolha uma opção';
  push(title,options,txt(parent).slice(0,300),inputs.every(x=>x.type==='radio'||x.getAttribute('role')==='radio'));
 }
 // Deeliv quantity-based lists often use one numeric input per option, with +/- buttons.
 // Infer the group from a common structural parent, never from the +/- controls themselves.
 const qtyInputs=[...root.querySelectorAll('input[type="number"],input[inputmode="numeric"],input[data-id]')].filter(e=>!e.disabled&&(/quant|qtd|qtde|item|adicion|opcao|complement/i.test([e.name,e.id,e.className,e.getAttribute('data-id')].join(' '))||e.closest('[class*="adicion"],[class*="complement"],[class*="opcao"],[class*="item"]')));
 const qtyBuckets=new Map();
 for(const input of qtyInputs){
  let row=input.parentElement;
  for(let j=0;row&&j<5;j++,row=row.parentElement){
   if(row.matches('li,tr,[class*="opcao"],[class*="adicional"],[class*="complemento"],[class*="produto-item"],[class*="item-adicional"]'))break;
   if(row.querySelectorAll('input[type="number"],input[inputmode="numeric"]').length>1)break;
  }
  if(!row||row===root)continue;
  let group=row.parentElement;
  for(let j=0;group&&group!==root&&j<4;j++,group=group.parentElement){
   const siblings=[...group.children].filter(e=>e.matches(row.tagName.toLowerCase())||e.className===row.className);
   if(siblings.length>=2&&siblings.length<=100)break;
  }
  if(!group||group===root)continue;
  if(!qtyBuckets.has(group))qtyBuckets.set(group,new Map());
  const label=row.querySelector('label,[class*="nome"],[class*="titulo"],[class*="descricao"],[class*="title"]');
  let name=txt(label);
  if(!name){const clone=row.cloneNode(true);clone.querySelectorAll('button,input,select,[class*="quantidade"],[class*="contador"],[class*="counter"]').forEach(x=>x.remove());name=txt(clone)}
  name=normalize(name).replace(/\s*[+\-−–—]\s*$/,'').trim();
  if(!invalidOption(name)&&name.length<130)qtyBuckets.get(group).set(name.toLowerCase(),{name,price:money(txt(row))||'0,00',image:img(row)});
 }
 for(const [group,items] of qtyBuckets){
  if(items.size<2)continue;
  const h=headingOf(group)||headingOf(group.parentElement)||'';
  if(!h||h.length>110)continue;
  push(h,[...items.values()],txt(group).slice(0,300),false);
 }
 // Deeliv renders answers as INPUT type=tel name=res_quantidade[] within .box-perguntas.
 // Extract the human-readable answer from each answer row, not from Bootstrap TouchSpin buttons.
 for(const block of root.querySelectorAll('.box-perguntas')){
  const titleEl=block.querySelector('.titulo,.pergunta-titulo,[class*="titulo"],h3,h4,h5,legend');
  const title=txt(titleEl).replace(/\s*(?:obrigat[oó]rio|opcional)\s*$/i,'').trim();
  if(!title||title.length>130)continue;
  const controls=[...block.querySelectorAll('input[name="res_quantidade[]"],input[name^="res_quantidade"],input.bootstrap-touchspin')];
  if(!controls.length)continue;
  const answers=new Map();
  for(const control of controls){
   let row=control.closest('tr,li,.tabela_01,.tabela_02,[class*="resposta"],[class*="alternativa"],[class*="opcao"]');
   if(!row||row===block){
    row=control.parentElement;
    for(let j=0;row&&row!==block&&j<6;j++,row=row.parentElement){
     const n=row.querySelectorAll('input[name^="res_quantidade"]').length;
     if(n===1&&txt(row).length>2&&row.querySelector('.bootstrap-touchspin'))break;
    }
   }
   if(!row||row===block)continue;
   // The input wrapper is not the answer: move to the smallest ancestor with readable label text.
   for(let j=0;row&&row!==block&&j<4;j++,row=row.parentElement){
    const c=row.cloneNode(true);
    c.querySelectorAll('.bootstrap-touchspin,button,input,select,script,style,[class*="contador"],[class*="quantidade"]').forEach(e=>e.remove());
    const label=clean(c.textContent).replace(/\s*(?:R\$\s*[\d.,]+)\s*$/,'');
    const name=normalize(label).replace(/\s*[+\-−–—]\s*$/,'').trim();
    if(!invalidOption(name)&&name.length>=2&&name.length<=110&&!/^(?:obrigat[oó]rio|opcional)$/i.test(name)&&!name.toLowerCase().includes(title.toLowerCase())){
     answers.set(name.toLowerCase(),{name,price:money(txt(row))||'0,00',image:img(row)});break;
    }
   }
  }
  if(answers.size>=2){
   const minimum=block.querySelector('input[name="per_minimo"],input[name*="minimo"]')?.value;
   const maximum=block.querySelector('input[name="per_maximo"],input[name*="maximo"]')?.value;
   const context=title+' '+(minimum!==undefined?' mínimo '+minimum:'')+(maximum!==undefined?' máximo '+maximum:'');
   push(title,[...answers.values()],context,false);
  }
 }
 // Prefer actual question boundaries inside Deeliv's shared .box-perguntas wrapper.
 // Only replace a flattened group if multiple independently titled question sections
 // can be proven from the DOM. Otherwise preserve the original extraction and warn.
 for(const outer of root.querySelectorAll('.box-perguntas')){
  const nodes=[...outer.querySelectorAll('input[name^="res_quantidade"]')];
  if(nodes.length<3)continue;
  const sectionMap=new Map();
  for(const input of nodes){
   let section=null;
   for(let p=input.parentElement;p&&p!==outer;p=p.parentElement){
    const heading=p.querySelector(':scope > .titulo,:scope > .pergunta-titulo,:scope > h3,:scope > h4,:scope > h5,:scope > legend,:scope > .panel-heading');
    if(heading&&p.querySelectorAll('input[name^="res_quantidade"]').length>=2){section=p;break}
   }
   if(!section)continue;
   if(!sectionMap.has(section))sectionMap.set(section,[]);
   sectionMap.get(section).push(input);
  }
  if(sectionMap.size<2)continue;
  const separated=[];
  for(const [section,inputs] of sectionMap){
   const heading=section.querySelector(':scope > .titulo,:scope > .pergunta-titulo,:scope > h3,:scope > h4,:scope > h5,:scope > legend,:scope > .panel-heading');
   const name=txt(heading).slice(0,110);
   if(!name||inputs.length<2)continue;
   const items=new Map();
   for(const input of inputs){
    let row=input.closest('tr,li,[class*="resposta"],[class*="alternativa"],[class*="opcao"]');
    if(!row||!section.contains(row)){row=input.parentElement;for(let i=0;row&&row!==section&&i<6;i++,row=row.parentElement){if(row.querySelectorAll('input[name^="res_quantidade"]').length===1&&txt(row).length>2)break}}
    if(!row||row===section)continue;
    const clone=row.cloneNode(true);
    clone.querySelectorAll('.bootstrap-touchspin,button,input,select,script,style,[class*="contador"],[class*="quantidade"]').forEach(e=>e.remove());
    const option=normalize(clone.textContent).replace(/\s*[+\-−–—]\s*$/,'').trim();
    if(!invalidOption(option)&&option.length<=110&&!option.toLowerCase().includes(name.toLowerCase()))items.set(option.toLowerCase(),{name:option,price:money(txt(row))||'0,00',image:img(row)});
   }
   if(items.size<2)continue;
   const minEl=section.querySelector('input[name="per_minimo"],input[name*="minimo"]');
   const maxEl=section.querySelector('input[name="per_maximo"],input[name*="maximo"]');
   const min=minEl&&/^\d+$/.test(minEl.value)?Number(minEl.value):null;
   const max=maxEl&&/^\d+$/.test(maxEl.value)?Number(maxEl.value):null;
   separated.push({name,min,max,options:[...items.values()]});
  }
  if(separated.length<2)continue;
  const all=new Set(separated.flatMap(g=>g.options.map(o=>o.name.toLowerCase())));
  const flattened=groups.filter(g=>g.options.length>=all.size&&[...all].every(n=>g.options.some(o=>o.name.toLowerCase()===n)));
  if(!flattened.length)continue;
  for(const old of flattened){const idx=groups.indexOf(old);if(idx>=0)groups.splice(idx,1)}
  for(const g of separated){
   const isSize=/tamanho|volume|copo|tigela/i.test(g.name)&&g.options.some(o=>/\d+\s*ml/i.test(o.name));
   groups.push({name:g.name,min:g.min===null?(isSize?1:0):g.min,max:g.max===null?(isSize?1:g.options.length):Math.max(1,g.max),options:g.options,verifiedLimits:g.min!==null&&g.max!==null});
  }
 }
 // Some Deeliv forms render options as repeated clickable cards without native checkbox/radio inputs.
 for(const block of root.querySelectorAll('fieldset,[class*="grupo"],[class*="group"],[class*="complement"],[class*="adicion"],[class*="opcoes"],[class*="opcoes"],[class*="variac"]')){
  if(block.querySelector('select,input[type="radio"],input[type="checkbox"]'))continue;
  const cards=[...block.children].filter(e=>e.matches('label,li,button,[role="option"],.item,.opcao')||e.querySelector(':scope > label,:scope > button,:scope > [role="option"]'));
  if(cards.length<2||cards.length>60)continue;
  if(cards.every(e=>/^[+\-−–—\s]*$/.test(txt(e))))continue;
  const options=cards.map(e=>({name:normalize(txt(e)),price:money(txt(e))||'0,00',image:img(e)}));
  push(headingOf(block)||'Escolha uma opção',options,txt(block).slice(0,250),false);
 }
 return groups;
}
function addGroups(rows,groups){for(const g of groups){rows.push({tipo:'Complemento',nome:g.name,tipoComplemento:g.max===1?'Apenas uma opcao':'Mais de uma opcao sem repeticao',qtdeMinima:g.min,qtdeMaxima:g.max,calculoComplementos:'Soma',reaproveitar:'Nao'});for(const o of g.options)rows.push({tipo:'Opcao',nome:o.name,valor:o.price,imagem:o.image})}}
async function openDetail(card){
 const trigger=card.closest('a.item-box');if(!trigger)return null;
 const href=trigger.getAttribute('href')||'';
 const id=(href.match(/(?:itens\.)?modal\s*\(\s*['"]?(\d+)/i)||[])[1];
 const old=document.querySelector('#estModal');const before=old?.innerHTML||'';const beforeText=txt(old);
 const expectedTitle=txt(card.querySelector('.item-titulo .search-text,.item-titulo'));
 const modalMatches=el=>{const t=txt(el).toLowerCase();const target=expectedTitle.toLowerCase();return target.length>5&&(t.includes(target)||t.includes(target.replace(/^.*?:\s*/,'')));};
 let bridgeResponse=null;
 if(id){
  const token='hermes-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const onResult=e=>{if(e.detail?.token===token)bridgeResponse=e.detail};
  window.addEventListener('hermes-deeliv-open-result',onResult);
  window.dispatchEvent(new CustomEvent('hermes-deeliv-open-request',{detail:{id,token}}));
  await wait(250);window.removeEventListener('hermes-deeliv-open-result',onResult);
 }
 if(!bridgeResponse?.ok)trigger.click();
 for(let i=0;i<65;i++){
  await wait(200);
  const modal=document.querySelector('#estModal');
  if(modal&&modal.innerHTML!==before&&txt(modal).length>20&&modalMatches(modal)){await wait(550);return modal}
  const d=dialog();if(d&&d!==old&&txt(d).length>20&&modalMatches(d)){await wait(550);return d}
 }
 if(id){trigger.click();for(let i=0;i<20;i++){await wait(250);const m=document.querySelector('#estModal');if(m&&m.innerHTML!==before&&modalMatches(m)){await wait(500);return m}}}
 return null;
}
async function closeDetail(d){
 if(!d)return;
 const b=d.querySelector('[data-dismiss="modal"],.modal-header .close,.btn-close,[aria-label="Close"],[aria-label="Fechar"]');
 if(b)b.click();else{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));}
 window.dispatchEvent(new CustomEvent('hermes-deeliv-close-request')); 
 await wait(550);
}
async function extract(){if(!/(^|\.)deeliv\.app$/i.test(location.hostname))throw Error('Abra um cardápio Deeliv antes de extrair.');
 const ss=sections();if(!ss.length)throw Error('Categorias Deeliv não encontradas. Aguarde o carregamento do cardápio.');
 const rows=[],warnings=[],seen=new Set(),total=ss.reduce((n,s)=>n+s.cards.length,0);let count=0,groupCount=0,detailCount=0;
 for(const s of ss){rows.push({tipo:'Categoria',nome:s.name});for(const card of s.cards){if(window.__CARDAPIO_STOP__)throw Error('Extração cancelada');const title=txt(card.querySelector('.item-titulo .search-text,.item-titulo'));if(!title)continue;const id=(card.getAttribute('href')||'').match(/modal\((\d+)\)/)?.[1]||title;if(seen.has(id))continue;seen.add(id);
 const base=txt(card),price=money(txt(card.querySelector('.item-preco'))),description=txt(card.querySelector('.item-descricao')),image=img(card);
 let d=null,groups=[];try{d=await openDetail(card);if(d){detailCount++;groups=optionGroups(d)}}catch(e){warnings.push({produto:title,motivo:'Erro ao abrir detalhes: '+String(e.message||e)})}
 window.__hermesDeelivQuestionDiagnosis='';
 const dtext=txt(d);rows.push({tipo:'Produto',nome:title,descricao:description,valor:price||money(dtext),imagem:image,disponibilidade:/indispon[ií]vel|esgotado/i.test(card.className+' '+base)?'Indisponivel':''});// Keep the proven extraction intact; do not discard options on uncertain HTML boundaries.
 // Collect bounded, non-sensitive structural hints from the live Deeliv modal.
 // This does not change exported choices: it helps diagnose question boundaries
 // and original limits instead of repeatedly guessing them.
 const questionHints=()=>{
  if(!d)return '';
  const b=d.querySelector('.box-perguntas');if(!b)return '';
  const hs=[...b.querySelectorAll('h2,h3,h4,h5,legend,.titulo,.pergunta-titulo,.panel-heading')]
   .map(x=>txt(x).slice(0,65)).filter(Boolean);
  const unique=[...new Set(hs)].slice(0,8);
  const fields=[...b.querySelectorAll('input[type="hidden"]')]
   .filter(x=>/per_|minimo|maximo|obrigat|quant|grupo|pergunta/i.test(x.name||''))
   .slice(0,10).map(x=>clean(x.name)+'='+clean(x.value).slice(0,15));
  return ' | títulos: '+(unique.join(' / ')||'não encontrados')+
   ' | campos: '+(fields.join(', ')||'não encontrados')+
   (window.__hermesDeelivQuestionDiagnosis?' | mapeamento DOM: '+window.__hermesDeelivQuestionDiagnosis:'');
 };
 // Recover real Deeliv question boundaries from ordered headings and hidden limits.
 // A single .box-perguntas may contain all questions, so nested-section detection alone fails.
 const actualQuestions=()=>{
  if(!d)return [];
  const box=d.querySelector('.box-perguntas');if(!box)return [];
  const headings=[...box.querySelectorAll('h2,h3,h4,h5,legend,.titulo,.pergunta-titulo,.panel-heading')]
   .filter(e=>/\b0\s+de\s+\d+\b/i.test(txt(e)));
  if(headings.length<2)return [];
  const inputs=[...box.querySelectorAll('input[name^="res_quantidade"]')];
  const extracted=new Map(groups.flatMap(g=>g.options.map(o=>[clean(o.name).toLocaleLowerCase('pt-BR'),o])));
  const questions=headings.map((h,i)=>{
   const next=headings[i+1]||null;
   const between=e=>!!(h.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)&&(!next||!!(e.compareDocumentPosition(next)&Node.DOCUMENT_POSITION_FOLLOWING));
   const minEl=[...box.querySelectorAll('input[name="per_minimo"]')].find(between);
   const maxEl=[...box.querySelectorAll('input[name="per_maximo"]')].find(between);
   const headingMax=(txt(h).match(/\b0\s+de\s+(\d+)/i)||[])[1];
   const min=minEl?Number(minEl.value):null;
   const max=maxEl?Number(maxEl.value):headingMax?Number(headingMax):null;
   return {name:txt(h),min,max,options:[],inputs:inputs.filter(between)};
  });
  // Only use question boundaries when the DOM order is provable and every answer
  // can be mapped back to an existing extracted option without losing prices.
  // Some Deeliv layouts put the question title inside a different branch from
  // the answer controls. Do not assume all controls follow the title in DOM order.
  // Export diagnostic counts so the next iteration can identify this layout.
  const diagnosis=questions.map((q,i)=>`${i+1}:${q.inputs.length} respostas, min=${q.min??'?'}, max=${q.max??'?'}`).join(' / ');
  window.__hermesDeelivQuestionDiagnosis=diagnosis;
  if(questions.some(q=>!Number.isInteger(q.max)||q.max<1||q.min!==null&&(!Number.isInteger(q.min)||q.min>q.max)||!q.inputs.length))return [];
  // Read the label from the smallest answer container, then match the original
  // extracted options by exact/normalized name. Preserve source DOM prices.
  const canonical=v=>clean(v).toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const originals=groups.flatMap(g=>g.options);
  const originalByName=new Map();
  for(const o of originals){const k=canonical(o.name);if(!originalByName.has(k))originalByName.set(k,o)}
  const used=new Set();
  for(const q of questions){
   for(const input of q.inputs){
    let row=input.closest('tr,li,.tabela_01,.tabela_02,[class*="resposta"],[class*="alternativa"],[class*="opcao"]');
    if(!row||row===box||row.querySelectorAll('input[name^="res_quantidade"]').length!==1){
     row=input.parentElement;
     for(let j=0;row&&row!==box&&j<9;j++,row=row.parentElement){
      if(row.querySelectorAll('input[name^="res_quantidade"]').length===1&&txt(row).length>2)break;
     }
    }
    if(!row||row===box)return [];
    let match=null;
    // Labels may be split among nested spans and contain quantity/price text.
    // Compare the source answer's own text against known option names, preferring
    // the longest unambiguous name; never assign an option by index alone.
    const textCandidates=[];
    for(let p=row,k=0;p&&p!==box&&k<7;p=p.parentElement,k++){
     if(p.querySelectorAll('input[name^="res_quantidade"]').length!==1)break;
     const clone=p.cloneNode(true);
     clone.querySelectorAll('.bootstrap-touchspin,button,input,select,script,style,[class*="contador"],[class*="quantidade"]').forEach(x=>x.remove());
     const label=clean(clone.textContent).replace(/\s*R\$\s*[\d.,]+\s*$/,'').replace(/\s*[+\-−–—]\s*$/,'').trim();
     if(label)textCandidates.push(label);
     const key=canonical(label);
     if(originalByName.has(key)){match=originalByName.get(key);break}
     const candidates=originals.filter(o=>canonical(o.name)===key||key.startsWith(canonical(o.name)+' ')||canonical(o.name).startsWith(key+' '));
     if(candidates.length===1){match=candidates[0];break}
    }
    if(!match){
     for(const label of textCandidates){
      const key=canonical(label);
      const candidates=originals.filter(o=>{
       const name=canonical(o.name);
       return name.length>=3&&(key===name||key.startsWith(name+' ')||key.endsWith(' '+name)||key.includes(' '+name+' '));
      });
      const distinct=[...new Map(candidates.map(o=>[canonical(o.name),o])).values()];
      if(distinct.length===1){match=distinct[0];break}
      if(distinct.length>1){
       distinct.sort((a,b)=>canonical(b.name).length-canonical(a.name).length);
       if(canonical(distinct[0].name).length>canonical(distinct[1].name).length){match=distinct[0];break}
      }
     }
    }
    if(!match){
     // Deeliv answer labels often append a price and an explanatory subtitle:
     // "330ml(+ R$ 21,00) 2 camadas de recheio". Match only the
     // leading answer title, never the amount or description.
     for(const label of textCandidates){
      const leading=clean(label).split(/\s*\(\s*[+]?\s*R\$\s*\d[\d.,]*\s*\)/i)[0]
       .split(/\s*[+]?\s*R\$\s*\d[\d.,]*/i)[0];
      const key=canonical(leading);
      if(!key)continue;
      const matches=originals.filter(o=>{
       const name=canonical(o.name);
       return name===key||name.startsWith(key+' ')||key.startsWith(name+' ');
      });
      const unique=[...new Map(matches.map(o=>[canonical(o.name),o])).values()];
      if(unique.length===1){match=unique[0];break}
      if(unique.length>1){
       const exact=unique.filter(o=>canonical(o.name)===key);
       if(exact.length===1){match=exact[0];break}
      }
     }
    }
    if(!match){
     // Descriptive answers may contain a colon and a marketing subtitle.
     // Compare only the prefix, but accept it solely when it identifies one
     // existing option unambiguously (never guess by answer position).
     for(const label of textCandidates){
      const prefix=canonical(clean(label).split(/\s*:\s*/)[0]);
      if(prefix.length<5)continue;
      const candidates=[...new Map(originals.filter(o=>{
       const name=canonical(o.name);
       return name===prefix||name.startsWith(prefix+' ');
      }).map(o=>[canonical(o.name),o])).values()];
      if(candidates.length===1){match=candidates[0];break}
     }
    }
    if(!match){
     // Source labels can contain a full descriptive sentence after the name.
     // Match the unique longest original name at the beginning of the source,
     // without requiring a word boundary after a colon or punctuation.
     for(const label of textCandidates){
      const key=canonical(label);
      const matches=[...new Map(originals.filter(o=>{
       const name=canonical(o.name);
       return name.length>=5&&(key===name||key.startsWith(name+' '));
      }).map(o=>[canonical(o.name),o])).values()];
      matches.sort((a,b)=>canonical(b.name).length-canonical(a.name).length);
      if(matches.length===1||(matches.length>1&&canonical(matches[0].name).length>canonical(matches[1].name).length)){
       match=matches[0];break;
      }
     }
    }
    if(!match&&canonical(title)==='outras combinacoes'&&canonical(q.name).includes('combinacao')){
     // One named combination is absent from the flattened option extractor.
     // Recover only this uniquely identified answer from the actual Deeliv
     // question. Never infer an arbitrary missing option by its index.
     const label=textCandidates.find(v=>/^felipe\s+bishop\s*:/i.test(v));
     if(label){
      const raw=clean(row.textContent);
      const explicit=money(raw);
      const optionName=clean(label.split(/\s*:\s*/)[0]);
      if(explicit){match={name:optionName,price:explicit,image:img(row)};}
      else {
       // No visible surcharge: Deeliv's ordinary combination choices are
       // zero-priced; retain a diagnostic rather than silently guessing.
       match={name:optionName,price:'0,00',image:img(row)};
       window.__hermesDeelivQuestionDiagnosis+=' | verificar valor sem preço explícito ['+optionName+']';
      }
     }
    }
    if(!match){
     const sample=textCandidates.find(Boolean)||clean(row.textContent);
     window.__hermesDeelivQuestionDiagnosis+=' | falha: nome não associado [pergunta '+(questions.indexOf(q)+1)+', amostra '+sample.slice(0,75).replace(/[|]/g,'/')+']';
     return [];
    }
    // Resolve identical names with different source prices using the DOM answer price.
    // A repeated name can occur in free and paid questions; the first-name map
    // alone is not sufficient to preserve prices.
    const sameName=originals.filter(o=>canonical(o.name)===canonical(match.name));
    if(sameName.length>1){
     const raw=clean(row.textContent);
     const priceMatch=raw.match(/\bR\$\s*([0-9]+(?:[.,][0-9]{1,2})?)/i);
     const numeric=v=>Number(String(v??'').replace(/[^0-9,.-]/g,'').replace(',','.'));
     const priceCandidates=priceMatch?sameName.filter(o=>Math.abs(numeric(o.price??o.value??o.valor)-numeric(priceMatch[1]))<0.001):[];
     if(priceCandidates.length===1)match=priceCandidates[0];
     else if(new Set(sameName.map(o=>numeric(o.price??o.value??o.valor))).size>1){
      // A resposta pode ser gratuita numa pergunta e paga noutra.
      // O título da pergunta é a evidência para escolher a variante,
      // sem bloquear todas as outras perguntas por uma opção repetida.
      const qtitle=canonical(q.name);
      const freeQuestion=/gratis|gratuito|escolha seu sorvete|escolha [35] itens/.test(qtitle);
      const paidQuestion=/extras|especiais|adicionais/.test(qtitle);
      const byContext=sameName.filter(o=>freeQuestion?numeric(o.price??o.value??o.valor)===0:paidQuestion?numeric(o.price??o.value??o.valor)>0:false);
      if(byContext.length===1)match=byContext[0];
      else {
       // Conservar a associação original, como na versão estável 0.8.293.
       // Não inventar um valor nem descartar todo o mapeamento.
       window.__hermesDeelivQuestionDiagnosis+=' | preço repetido preservado ['+match.name.slice(0,55)+']';
      }
     }
    }
    const key=q.name+'|'+canonical(match.name);
    if(used.has(key)){
     // A Deeliv pode apresentar a mesma resposta duas vezes na mesma pergunta.
     // Conserve ambas as ocorrências, sem inventar um nome ou preço diferente.
     // O controle de completude ao final continua obrigatório.
     window.__hermesDeelivQuestionDiagnosis+=' | duplicata preservada na pergunta '+(questions.indexOf(q)+1)+' ['+match.name.slice(0,65)+']';
    }
    used.add(key);q.options.push({...match});
   }
  }
  if(questions.some(q=>q.options.length!==q.inputs.length)){window.__hermesDeelivQuestionDiagnosis+=' | falha: contagem de opções diferente';return [];}
  // Only replace flattened groups when all source options are accounted for.
  const existing=new Set(originals.map(o=>canonical(o.name)));
  const mapped=new Set(questions.flatMap(q=>q.options.map(o=>canonical(o.name))));
  if([...existing].some(k=>!mapped.has(k))){const missing=[...existing].filter(k=>!mapped.has(k));window.__hermesDeelivQuestionDiagnosis+=' | falha: opções originais sem correspondência ['+missing.slice(0,3).join(', ').slice(0,160)+']';return [];}
  return questions.map(q=>({name:q.name,min:q.min===null?0:q.min,max:q.max,options:q.options,verifiedLimits:q.min!==null}));
 };
 const realQuestions=actualQuestions();
 if(realQuestions.length){
  groups=realQuestions;
 }
 // Split mixed size/add-on groups without guessing the paid add-on limit.
 let normalizedGroups=[];let basePrice=price||money(dtext);
 for(const g of groups){
  const sizePattern=/^\s*\d{2,4}\s*ml\b/i;
  const sizes=g.options.filter(o=>sizePattern.test(o.name));
  const others=g.options.filter(o=>!sizePattern.test(o.name));
  const tidy=o=>({...o,name:clean(o.name).replace(/\(\s*\+\s*\)/g,'').replace(/\s+/g,' ').trim()});
  if(sizes.length>=2&&others.length){
   const normalizedSizes=sizes.map(tidy);
   const numbers=normalizedSizes.map(o=>Number(String(o.price||'0').replace(',','.')));
   const base=Number(String(basePrice||'0').replace(',','.'));
   const absolute=base>0&&numbers.every(n=>Number.isFinite(n)&&n>=base)&&numbers.some(n=>Math.abs(n-base)<0.001);
   if(absolute){
    normalizedSizes.forEach(o=>{const v=Number(String(o.price).replace(',','.'))-base;o.price=Math.max(0,v).toFixed(2).replace('.',',')});
   }else{
    warnings.push({produto:title,motivo:'REVISAR PREÇOS: tamanhos separados, mas não foi possível confirmar se os valores são absolutos ou acréscimos'});
   }
   normalizedGroups.push({name:g.name,min:1,max:1,options:normalizedSizes});
   const extras=others.map(tidy);
   const priceNumber=o=>Number(String(o.price||'0').replace(',','.'));
   const free=extras.filter(o=>priceNumber(o)===0);
   const paid=extras.filter(o=>priceNumber(o)>0);
   const key=o=>o.name.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
   const paidNames=new Set(paid.map(key));
   const duplicatedFree=free.filter(o=>paidNames.has(key(o)));
   const giftMatch=title.match(/(?:c\/?\s*(\d+)\s*itens?\s*gr[aá]tis|\b(\d+)\s*itens?\s*gr[aá]tis)/i);
   const giftCount=giftMatch?Number(giftMatch[1]||giftMatch[2]):0;
   // The same option is present as a free choice and as a priced extra.
   // Do not merge these into one Cardápio Web complement group.
   if(giftCount>0&&free.length>=2&&paid.length>=2&&duplicatedFree.length>=2){
    const optOut=free.filter(o=>/n[aã]o quero|sem acompanhamento/i.test(o.name));
    const freeChoices=free.filter(o=>!/n[aã]o quero|sem acompanhamento/i.test(o.name));
    // Do not silently turn a refusal into a selectable topping. The source
    // requires an exclusive/conditional rule that the CSV format cannot express.
    normalizedGroups.push({name:'Escolha até '+giftCount+' acompanhamentos grátis',min:0,max:Math.min(giftCount,freeChoices.length),options:freeChoices});
    // A packaging/service choice is not an edible topping. Preserve its
    // source price, but isolate it to prevent it consuming an add-on slot.
    const service=paid.filter(o=>/sim,?\s*quero meus acompanhamentos a parte/i.test(o.name));
    const paidChoices=paid.filter(o=>!/sim,?\s*quero meus acompanhamentos a parte/i.test(o.name));
    if(paidChoices.length)normalizedGroups.push({name:'Adicionais pagos (limite a confirmar)',min:0,max:paidChoices.length,options:paidChoices});
    if(service.length)normalizedGroups.push({name:'Serviço: acompanhamentos à parte (confirmar regra)',min:0,max:1,options:service});
    if(service.length)warnings.push({produto:title,motivo:'REVISAR SERVIÇO: opção de acompanhamentos à parte isolada dos adicionais; confirmar preço e regra de seleção'});
    if(optOut.length)warnings.push({produto:title,motivo:'REGRA CONDICIONAL NÃO EXPORTADA: opção "Não Quero Acompanhamentos" exige exclusividade com os itens grátis; configurar manualmente na Cardápio Web'});
    warnings.push({produto:title,motivo:'REVISAR LIMITES: até '+giftCount+' itens grátis inferidos pelo título; '+paidChoices.length+' adicionais pagos com máximo original desconhecido'+questionHints()});
   }else{
    normalizedGroups.push({name:'Adicionais (limites a confirmar)',min:0,max:extras.length,options:extras});
    warnings.push({produto:title,motivo:'REVISAR LIMITES: '+extras.length+' opções separadas dos tamanhos; grupos e quantidade máxima originais não confirmados'+questionHints()});
   }
  }else normalizedGroups.push({...g,options:g.options.map(tidy)});
 }
 addGroups(rows,normalizedGroups);groupCount+=normalizedGroups.length;
 if(!d&&/(?:escolha|selecione|adicionais|complementos|itens gr[aá]tis|monte|combina[çc][aã]o|pote 1000ml|4 potes|outros acompanhamentos)/i.test(title+' '+description))warnings.push({produto:title,motivo:'Detalhes não abriram; tamanhos e complementos não verificados'});
 else if(!groups.length&&(/(?:escolha|selecione|adicionais|complementos|itens gr[aá]tis|monte seu|monte sua|combina[çc][aã]o)/i.test(title+' '+dtext)))warnings.push({produto:title,motivo:'Detalhes abertos, mas grupos não identificados ('+d.querySelectorAll('input,select,[role=checkbox],[role=radio]').length+' controles, '+d.querySelectorAll('.box-perguntas').length+' blocos de perguntas); amostra: '+[...d.querySelectorAll('input,select')].slice(0,3).map(x=>[x.tagName,x.type,x.name,(x.parentElement?.className||'').toString().slice(0,35)].join('/')).join(' | ').slice(0,230)});
 if(!price&&!money(dtext))warnings.push({produto:title,motivo:'Preço não identificado'});
 await closeDetail(d);count++;notify(`Deeliv: ${count}/${total} produtos`,count,total);
 }}
 if(count<total)warnings.push({produto:'Cardápio',motivo:`Foram identificados ${total} cartões, mas apenas ${count} produtos exportados`});
 if(groupCount===0)warnings.push({produto:'Cardápio',motivo:'Nenhum grupo de complementos identificado: a página pode carregar opções fora do modal ou por requisições dinâmicas'});
 return {nomeArquivo:'catalogo_deeliv_'+clean(document.title).replace(/[^a-z0-9]+/gi,'_').slice(0,60),dadosBrutos:rows,avisos:warnings,meta:{productCount:count,source:'deeliv-accordion',categoryCount:ss.length,detailCount,groupCount}};
}
window.CardapioExt.Scrapers.deeliv={extract};
})();
