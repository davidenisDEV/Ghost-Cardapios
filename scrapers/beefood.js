(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const slug = v => clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 65);
  const money = v => Number(v).toFixed(2).replace('.', ',');
  async function captured(url) {
    try {
      const result = await chrome.runtime.sendMessage({type:'HERMES_BEEFOOD_CAPTURE_223', url});
      if (result?.ok) return result.data;
    } catch (_) {}
    return null;
  }
  async function api(url) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({type:'HERMES_BEEFOOD_GET_220', url}, response => {
        if (chrome.runtime.lastError) return reject(Error(chrome.runtime.lastError.message));
        if (!response?.ok) return reject(Error(response?.error || 'BeeFood: API indisponível'));
        resolve(response.data);
      });
    });
  }
  async function inflate(payload) {
    if (typeof payload !== 'string') return payload;
    const raw = atob(payload);
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return JSON.parse(await new Response(stream).text());
  }
  async function extract() {
    if (!/(^|\.)beefood\.com\.br$/i.test(location.hostname)) throw Error('BeeFood: domínio não confirmado.');
    // O HTML público identifica empresa e filial no caminho da imagem do estabelecimento.
    const image = document.querySelector('meta[property="og:image"]')?.content || '';
    const match = image.match(/\/(\d+)\/e\/[^/]+\/empresa_filial_\d+_(\d+)_/i);
    if (!match) throw Error('BeeFood: identificadores da empresa/filial não encontrados no HTML; extração bloqueada para evitar dados de outra loja.');
    const [, empresa, filial] = match;
    const endpoint = `https://app.beetechapi.be/datasnap/rest/tempresa/listaBeeshopDetalhe/${empresa}/${filial}/produto/0/1`;
    // Prefer the exact response loaded by BeeFood itself, avoiding a second API call.
    // Allow a brief moment for in-flight catalog requests to finish.
    let encoded = await captured(endpoint);
    for (let attempt = 0; encoded == null && attempt < 8; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 350));
      encoded = await captured(endpoint);
    }
    if (encoded == null) {
      try { encoded = await api(endpoint); }
      catch (error) {
        throw Error('BeeFood: catálogo não capturado. Atualize a página com a extensão instalada, aguarde o cardápio carregar e execute novamente. Consulta alternativa: ' + error.message);
      }
    }
    const records = await inflate(encoded);
    if (!Array.isArray(records)) throw Error('BeeFood: resposta da API fora do formato esperado.');
    const parse = key => {
      const record = records.find(r => r.consulta === key);
      if (!record) return [];
      const value = typeof record.json === 'string' ? JSON.parse(record.json) : record.json;
      return Array.isArray(value) ? value : [];
    };
    const products = parse('produtoImgAtivoInativo').filter(p => p.ativo !== false && p.delivery !== false);
    const categories = parse('setorImg');
    if (!products.length) throw Error('BeeFood: nenhum produto confirmado; CSV bloqueado.');
    const categoryMap = new Map(categories.map(c => [String(c.produtoSetorID), c]));
    const grouped = new Map();
    for (const p of products) {
      const key = String(p.produtoSetorID ?? 'sem_categoria');
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(p);
    }
    const warnings = [], rows = [], signatures = new Set(), groupNames = new Map();
    let productCount = 0, groupCount = 0, optionCount = 0, reused = 0, skipped = 0;
    const usableGroups = p => (p.gruposList || []).filter(g => g.ativo !== false && g.delivery !== false).map(g => {
      const options = (g.opc || []).filter(o => o.ativo !== false && o.ativoGrupo !== false && o.delivery !== false && clean(o.descricao) && Number.isFinite(Number(o.valor ?? 0)));
      return {g, options};
    }).filter(x => x.options.length);
    // Desambigua nomes homônimos cujas opções/regras são diferentes.
    for (const p of products) for (const {g, options} of usableGroups(p)) {
      const name = clean(g.descricao) || 'Complementos';
      const identity = JSON.stringify([Number(g.qtdMin)||0,Number(g.qtdMax)||options.length,!!g.obrigatorio,!!g.agregaValor,options.map(o=>[clean(o.descricao),Number(o.valor),!!o.agregaValor])]);
      if (!groupNames.has(name)) groupNames.set(name,new Map());
      const variants=groupNames.get(name);
      if (!variants.has(identity)) variants.set(identity,variants.size+1);
    }
    const ordered = [...grouped].sort((a,b) => (Number(categoryMap.get(a[0])?.ordem)||9999)-(Number(categoryMap.get(b[0])?.ordem)||9999));
    for (const [key, list] of ordered) {
      if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
      const categoryRows = [];
      list.sort((a,b)=>(Number(a.ordemProduto)||0)-(Number(b.ordemProduto)||0));
      for (const p of list) {
        if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
        if (!clean(p.descricao)) {skipped++;continue;}
        const groups = usableGroups(p);
        const base = Number(p.venda);
        const minPrice = Number(p.valorMinimo);
        const hasBase = p.venda !== null && p.venda !== undefined && Number.isFinite(base);
        const hasMin = p.valorMinimo !== null && p.valorMinimo !== undefined && Number.isFinite(minPrice);
        if (!hasBase && !hasMin) {skipped++;warnings.push('BeeFood: produto sem preço: '+clean(p.descricao));continue;}
        // Produtos com sabores que definem o preço usam base 0; opções guardam os valores completos.
        const value = hasBase ? base : minPrice;
        categoryRows.push({tipo:'Produto',nome:clean(p.descricao),descricao:clean(p.descritivo),valor:money(value),imagem:clean(p.s3Link||p.s3Link_120),codigoPDV:clean(p.codigo),disponibilidade:''});
        productCount++;
        for (const {g,options} of groups) {
          const original = clean(g.descricao)||'Complementos';
          const min = Math.max(0,Number(g.qtdMin)||0);
          const max = Math.max(min,Number(g.qtdMax)||options.length);
          const identity = JSON.stringify([Number(g.qtdMin)||0,Number(g.qtdMax)||options.length,!!g.obrigatorio,!!g.agregaValor,options.map(o=>[clean(o.descricao),Number(o.valor),!!o.agregaValor])]);
          const variants = groupNames.get(original);
          const name = variants.size>1 ? original+' (conjunto '+variants.get(identity)+')' : original;
          const signature=JSON.stringify([name,identity]);
          const reuse=signatures.has(signature);signatures.add(signature);if(reuse)reused++;
          categoryRows.push({tipo:'Complemento',nome:name,qtdeMinima:String(min),qtdeMaxima:String(max),tipoComplemento:max<=1?'Apenas uma opcao':'Mais de uma opcao com repeticao',calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
          groupCount++;
          for (const o of options) {
            categoryRows.push({tipo:'Opcao',nome:clean(o.descricao),descricao:clean(o.descritivo),valor:money(o.agregaValor===false?0:o.valor??0),imagem:clean(o.s3Link||o.s3Link_120),disponibilidade:''});
            optionCount++;
          }
        }
      }
      if (categoryRows.length) rows.push({tipo:'Categoria',nome:clean(categoryMap.get(key)?.setor||list[0]?.setor)||'Cardápio'},...categoryRows);
    }
    if (!productCount) throw Error('BeeFood: nenhum produto exportável; CSV bloqueado.');
    if (skipped) warnings.push('BeeFood: '+skipped+' produtos sem nome/preço foram ignorados.');
    warnings.push('BeeFood: '+productCount+' produtos, '+groupCount+' grupos, '+optionCount+' opções e '+reused+' reaproveitamentos identificados.');
    return {nomeArquivo:'catalogo_beefood_'+slug(document.title.replace(/\s*-\s*Cardápio Digital.*/i,'')),dadosBrutos:rows,avisos:warnings,meta:{products:productCount,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:groupCount,options:optionCount,reusedGroups:reused,source:'beefood-capture-223'}};
  }
  window.CardapioExt.Scrapers.beefood = {extract};
})();
