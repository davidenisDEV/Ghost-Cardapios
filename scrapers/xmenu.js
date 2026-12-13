(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const row = (tipo, x={}) => ({tipo,nome:"",descricao:"",valor:"",valorCusto:"",valorPromocional:"",imagem:"",codigoPDV:"",disponibilidade:"",tipoComplemento:"",qtdeMinima:"",qtdeMaxima:"",calculoComplementos:"",reaproveitar:"",...x});
  const clean = x => String(x == null ? "" : x).replace(/\s+/g," ").trim();
  const money = x => x == null || x === "" || !Number.isFinite(Number(x)) ? "" : Number(x).toFixed(2).replace(".",",");
  const slug = x => clean(x).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/gi,"_").slice(0,65);
  const notify = message => {try {chrome.runtime.sendMessage({from:"HERMES_UNIVERSAL_EXTRACTOR",type:"progress",message});}catch(_){}};
  function requestTemplate(method) {
    const resources = performance.getEntriesByType("resource").map(x=>x.name);
    const urls = [...resources,...Array.from(document.querySelectorAll("script[src]"),x=>x.src)];
    return urls.find(x=>x.includes("WSXMenu5.asmx/"+method)) || "";
  }
  async function jsonp(source, method, itemId) {
    const u = new URL(source);
    u.pathname = u.pathname.replace(/\/[^/]+$/, "/" + method);
    if (itemId != null) {
      const addonSource=requestTemplate("NSConsultaAcompanhamentosItem2");
      if (addonSource) {
        const addonUrl=new URL(addonSource);
        u.search=addonUrl.search;
      }
      u.searchParams.set("IDItem", "'" + itemId + "'");
    }
    // Captured JSONP URLs contain an old callback and timestamp. Renew both
    // while preserving all merchant-specific parameters.
    const callback = "cb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 9);
    u.searchParams.set("callback", callback);
    u.searchParams.set("funcaoRetorno", "'" + callback + "'");
    const now = new Date();
    const pad = n => String(n).padStart(2, "0");
    const stamp = pad(now.getMonth()+1) + pad(now.getDate()) + now.getFullYear() +
      pad(now.getHours()%12 || 12) + pad(now.getMinutes()) + pad(now.getSeconds()) +
      (now.getHours() >= 12 ? "PM" : "AM");
    u.searchParams.set("T", "'" + stamp + "'");
    const response = await chrome.runtime.sendMessage({type:"HERMES_XMENU_PAGE_JSONP_193", url:u.href});
    if (!response?.ok) throw new Error(response?.error || "Falha ao consultar XMenu");
    return response.data;
  }
  function unpackProducts(payload) {
    if (Array.isArray(payload)) return payload;
    if (typeof payload === "string") {
      try { return unpackProducts(JSON.parse(payload)); } catch (_) { return []; }
    }
    if (payload && typeof payload === "object") {
      for (const key of ["Produtos","produtos","Itens","itens","Items","items","data","Data","result","Result","d"]) {
        if (payload[key] != null) {
          const items=unpackProducts(payload[key]);
          if (items.length) return items;
        }
      }
    }
    return [];
  }
  async function extract() {
    const template=requestTemplate("NSCarregaProdutos0203");
    if(!template) throw new Error("XMenu: abra o cardápio e aguarde o carregamento dos produtos antes de extrair.");
    notify("XMenu: carregando catálogo pela API pública...");
    const payload=await jsonp(template,"NSCarregaProdutos0203");
    if (payload && !Array.isArray(payload) && (payload.erro !== undefined || payload.codigo !== undefined)) {
      throw new Error("XMenu: resposta da página (código: " + String(payload.codigo ?? "não informado") + "; erro: " + String(payload.erro ?? "não informado") + ").");
    }
    const products=unpackProducts(payload);
    if(!products.length) throw new Error("XMenu: resposta sem lista de produtos (" + (payload && typeof payload === "object" && !Array.isArray(payload) ? "campos: " + Object.keys(payload).slice(0,12).join(", ") : Array.isArray(payload) ? "lista vazia" : typeof payload) + ").");
    const rows=[],warnings=[],seenCategories=new Set(),groups=new Map();
    const addonsTemplate=requestTemplate("NSConsultaAcompanhamentosItem2");
    let addonCount=0;
    for(const product of products) {
      if(window.__CARDAPIO_STOP__) throw new Error("Extração cancelada.");
      const name=clean(product.Nome),category=clean(product.NomeGrupo)||"Outros";
      if(!name) continue;
      if(!seenCategories.has(category)) {seenCategories.add(category);rows.push(row("Categoria",{nome:category}));}
      const productName=name;
      rows.push(row("Produto",{nome:productName,descricao:clean(product.Descricao),valor:money(product.PrecoVenda),imagem:clean(product.httpFoto),codigoPDV:clean(product.ID)}));
      if(product.TemAdd && addonsTemplate) {
        try {
          const addonData=await jsonp(addonsTemplate,"NSConsultaAcompanhamentosItem2",product.ID);
          if(Array.isArray(addonData)&&addonData.length) {
            // API layouts vary by store; only export groups with explicit options.
            const blocks=addonData.some(x=>Array.isArray(x.Itens)||Array.isArray(x.Opcoes)||Array.isArray(x.Acompanhamentos)) ? addonData : [{Nome:"Acompanhamentos",Itens:addonData}];
            for(const block of blocks) {
              const options=block.Itens||block.Opcoes||block.Acompanhamentos||[];
              if(!Array.isArray(options)||!options.length) continue;
              const groupName=clean(block.Nome||block.Descricao||"Acompanhamentos");
              const normalized=options.map(o=>({nome:clean(o.Nome||o.Descricao||o.NomeItem),valor:money(o.PrecoVenda??o.Preco??o.Valor??0)})).filter(o=>o.nome);
              if(!normalized.length) continue;
              const key=JSON.stringify([groupName,normalized]);
              if(groups.has(key)) {
                rows.push(row("Complemento",{nome:groupName,reaproveitar:groups.get(key),qtdeMinima:clean(block.Minimo??block.QtdeMinima??0),qtdeMaxima:clean(block.Maximo??block.QtdeMaxima??normalized.length)}));
              } else {
                groups.set(key,groupName);
                rows.push(row("Complemento",{nome:groupName,qtdeMinima:clean(block.Minimo??block.QtdeMinima??0),qtdeMaxima:clean(block.Maximo??block.QtdeMaxima??normalized.length)}));
                for(const option of normalized) rows.push(row("Opcao",{nome:option.nome,valor:option.valor}));
              }
              addonCount++;
            }
          } else warnings.push("XMenu: "+productName+" indica adicionais, mas a consulta retornou vazia.");
        } catch(e) {warnings.push("XMenu: adicionais de "+productName+" não puderam ser consultados: "+e.message);}
      } else if(product.TemAdd) warnings.push("XMenu: "+productName+" indica adicionais, mas não há endpoint de acompanhamento capturado. Abra um produto com adicionais e tente novamente.");
    }
    notify("XMenu: "+products.length+" produtos carregados.");
    return {nomeArquivo:"catalogo_xmenu_"+slug(document.title||"cardapio"),dadosBrutos:rows,avisos:warnings,meta:{products:products.length,categories:seenCategories.size,addonGroups:addonCount,source:"xmenu-jsonp"}};
  }
  window.CardapioExt.Scrapers.xmenu={extract};
})();