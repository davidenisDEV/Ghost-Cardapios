(function(){
  window.CardapioExt=window.CardapioExt||{}; window.CardapioExt.Scrapers=window.CardapioExt.Scrapers||{};
  const U=window.CardapioExt.Utils;
  const clean=v=>{const s=v==null?'':String(v);return U?.limparSeguro?U.limparSeguro(s):s.replace(/\s+/g,' ').trim();};
  const num=v=>{if(typeof v==='number')return Number.isFinite(v)?v:0;let s=clean(v).replace(/[^0-9,.-]/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');const n=Number(s);return Number.isFinite(n)?n:0;};
  const money=v=>num(v).toFixed(2).replace('.',',');
  const first=(o,ks,fb='')=>{for(const k of ks){if(o&&o[k]!=null&&o[k]!=='')return o[k];}return fb;};
  const abs=u=>{u=clean(u);if(!u)return '';try{return new URL(u,location.origin).href;}catch(_){return u;}};
  const idOf=p=>clean(first(p,['IdProduto','idProduto','Id','id']));
  function image(p){const id=idOf(p);const dom=id&&document.querySelector(`#imgp${CSS.escape(id)}`);return abs(dom?.getAttribute('ng-src')||dom?.currentSrc||dom?.src||first(p,['Imagem','UrlImagem','ImagemUrl','Foto','UrlFoto']));}
  function productPrice(p,el){let v=first(p,['Preco','Valor','PrecoVenda','ValorVenda','PrecoDelivery','ValorUnitario'],null);if(v!=null)return num(v);const txt=clean(el?.textContent);const m=txt.match(/R\$\s*([\d.]+,\d{2})/);return m?num(m[1]):0;}
  function optionRowsFrom(obj, depth=0, seen=new Set()){
    if(!obj||typeof obj!=='object'||depth>4||seen.has(obj))return []; seen.add(obj); const groups=[];
    for(const [k,v] of Object.entries(obj)){
      if(!Array.isArray(v)||!v.length)continue;
      const arr=v.filter(x=>x&&typeof x==='object'); if(!arr.length)continue;
      const options=arr.map(x=>x.Adicional||x.adicional||x).filter(x=>first(x,['Nome','Descricao','NomeAdicional','Titulo'],''));
      const key=clean(k).toLowerCase();
      if(options.length && (/adicion|complement|opco|opç|sabor|item/.test(key) || arr.some(x=>x.Adicional||x.adicional))){
        groups.push({name:/sabor/.test(key)?'Sabores':'Complementos',source:v,options,container:obj,key});
      } else for(const x of arr) groups.push(...optionRowsFrom(x,depth+1,seen));
    }
    return groups;
  }
  function readCarrier(){try{return JSON.parse(document.getElementById('__hermes_youdelivery_data__')?.textContent||'{}');}catch(_){return {};}}
  async function extract(){
    document.dispatchEvent(new Event('HERMES_YOUDELIVERY_CAPTURE')); await new Promise(r=>setTimeout(r,250));
    const cap=readCarrier(); const cats=Array.isArray(cap.categories)?cap.categories:[]; const products=Array.isArray(cap.products)?cap.products:[];
    const catName=new Map(cats.map(c=>[String(first(c,['IdCategoria','idCategoria','Id','id'])),clean(first(c,['Nome','nome','Descricao']))]));
    const domSections=Array.from(document.querySelectorAll('div.row[ng-repeat*="Itens.Categorias"]')).filter(x=>x.querySelector('.np-category-title'));
    const domProducts=[]; for(const sec of domSections){const category=clean(sec.querySelector('.np-category-title')?.textContent)||'Cardápio';for(const el of sec.querySelectorAll('[id^="PanelProd"]'))domProducts.push({category,el,id:clean(el.id).replace(/^PanelProd/,'')});}
    const byId=new Map(products.map(p=>[idOf(p),p])); const dados=[]; const emittedCats=new Set(); let count=0;
    for(const d of domProducts){const p=byId.get(d.id)||{};const category=catName.get(String(first(p,['IdCategoria','idCategoria'])))||d.category||'Cardápio';if(!emittedCats.has(category)){dados.push({tipo:'Categoria',nome:category});emittedCats.add(category);}
      const name=clean(first(p,['Nome','nome','DescricaoResumida']))||clean(d.el.querySelector('.np-product-title')?.textContent)||clean(d.el.querySelector('img')?.alt);if(!name)continue;
      const desc=clean(first(p,['Descricao','descricao','Observacao','Detalhes']))||clean(d.el.querySelector('.np-product-meta')?.textContent);
      dados.push({tipo:'Produto',nome:name,descricao:desc,valor:money(productPrice(p,d.el)),valorCusto:'',valorPromocional:'',imagem:image(p),codigoPDV:d.id.slice(0,50),disponibilidade:'Visualizacao'}); count++;
      const gs=optionRowsFrom(p); const used=new Set();
      for(const g of gs){const opts=g.options.map((o,i)=>({o,src:g.source[i]})).filter(({o})=>clean(first(o,['Nome','nome','NomeAdicional','Titulo','Descricao']))); if(!opts.length)continue; const sig=opts.map(x=>clean(first(x.o,['IdAdicional','Id','id','Nome','nome']))).join('|');if(used.has(sig))continue;used.add(sig);
        // Alpha 0.8.134: nunca usar a quantidade de opcoes como limite implicito.
        // O maximo precisa vir do proprio grupo/estrutura de adicionais ou de texto explicito da UI.
        const limitKeys=['QuantidadeMaxima','QtdeMaxima','QtdMaxima','Maximo','MaximoComplementos','MaxSelect','MaximoSelecao','Limite','Quantidade'];
        let max=num(first(g.container,limitKeys,0));
        if(!max){
          const carrier=Array.isArray(g.source)?g.source[0]:null;
          max=num(first(carrier,limitKeys,0));
        }
        if(!max){
          const text=clean(d.el?.textContent);
          const m=text.match(/(?:apenas|at[eé]|m[aá]ximo(?:\s+de)?|escolha(?:\s+at[eé])?)\s*(\d+)\b/i);
          if(m) max=Math.max(0,Number.parseInt(m[1],10)||0);
        }
        // Sem limite explicito, deixa QTDE MAXIMA vazio. Isso evita inventar que N opcoes = maximo N.
        const maxOut=max>0?String(Math.floor(max)):'';
        const tipo=max===1?'Apenas uma opcao':'Mais de uma opcao sem repeticao';
        dados.push({tipo:'Complemento',nome:g.name,tipoComplemento:tipo,qtdeMinima:'0',qtdeMaxima:maxOut,calculoComplementos:'Soma',reaproveitar:'Nao'});
        for(const {o,src} of opts){dados.push({tipo:'Opcao',nome:clean(first(o,['Nome','nome','NomeAdicional','Titulo','Descricao'])),descricao:clean(first(o,['Descricao','Observacao'])),valor:money(first(o,['Preco','Valor','PrecoVenda'],first(src,['Preco','Valor'],0))),imagem:abs(first(o,['Imagem','UrlImagem','Foto'],'')),disponibilidade:'Visualizacao'});}
      }
    }
    if(!count)throw new Error('YouDelivery: nenhum produto foi encontrado no estado Angular/DOM. Recarregue a página do cardápio e tente novamente.');
    const slug=(location.pathname.match(/\/c\/([^/]+)/i)||[])[1]||'loja'; return {nomeArquivo:`catalogo_youdelivery_${slug}`,dadosBrutos:dados,avisos:[]};
  }
  window.CardapioExt.Scrapers.youdelivery={extract};
})();
