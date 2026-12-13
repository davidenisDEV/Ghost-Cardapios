(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const slug = v => clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 65);
  const price = v => { if (v === null || v === undefined || clean(v) === '') return ''; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : ''; };
  const get = (path) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({type:'HERMES_SIRRUS_GET_215', path}, response => {
      if (chrome.runtime.lastError) return reject(Error(chrome.runtime.lastError.message));
      if (!response?.ok) return reject(Error(response?.error || 'API Sirrus Cook indisponível'));
      resolve(response.data);
    });
  });
  async function extract() {
    const shop = decodeURIComponent(location.pathname.split('/').filter(Boolean)[0] || '');
    if (!/^[a-z0-9_-]+$/i.test(shop)) throw Error('Sirrus Cook: identificador da loja inválido.');
    const [store, groups] = await Promise.all([get('api/empresa/' + shop), get('api/empresa/' + shop + '/grupos/produtos')]);
    if (!Array.isArray(groups) || !groups.length) throw Error('Sirrus Cook: API não retornou categorias. CSV bloqueado.');
    const rows = [], warnings = [], seen = new Set(), signatures = new Set();
    let products = 0, addons = 0, options = 0;
    for (const group of groups) {
      if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
      const items = [];
      for (const item of (group.produtos || [])) {
        if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
        const id = clean(item.id);
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        const value = price(item.valor);
        if (!value) { warnings.push('Sirrus Cook: produto sem preço confirmado: ' + clean(item.nome)); continue; }
        const promotional = item.promocao === 'S' ? price(item.valor_promocional) : '';
        items.push({tipo:'Produto', nome:clean(item.nome), descricao:clean(item.descricao), valor:value, valorPromocional:promotional, imagem:clean(item.produto_imagem || item.produto_imagem_preview), disponibilidade:''});
        products++;
        for (const addition of (Array.isArray(item.adicionais) ? item.adicionais : [])) {
          const candidates = addition.opcoes || addition.itens || addition.adicionais || [];
          if (!Array.isArray(candidates) || !candidates.length) {warnings.push('Sirrus Cook: adicional sem opções estruturadas em ' + clean(item.nome));continue;}
          const opts = candidates.filter(o => clean(o.nome || o.descricao) && price(o.valor ?? o.preco ?? 0) !== '');
          if (!opts.length) continue;
          const min = Math.max(0, Number(addition.minimo ?? addition.quantidade_minima ?? 0) || 0);
          const max = Math.max(min, Number(addition.maximo ?? addition.quantidade_maxima ?? opts.length) || opts.length);
          const name = clean(addition.nome || addition.descricao || 'Complementos');
          const signature = JSON.stringify([name,min,max,opts.map(o => [clean(o.nome || o.descricao),price(o.valor ?? o.preco ?? 0)])]);
          const reuse = signatures.has(signature); signatures.add(signature);
          items.push({tipo:'Complemento',nome:name,tipoComplemento:min>0?'Obrigatorio':'Opcional',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
          addons++;
          for (const option of opts) {items.push({tipo:'Opcao',nome:clean(option.nome || option.descricao),valor:price(option.valor ?? option.preco ?? 0),imagem:clean(option.produto_imagem || option.imagem),disponibilidade:''});options++;}
        }
      }
      if (items.length) rows.push({tipo:'Categoria',nome:clean(group.nome) || 'Cardápio'},...items);
    }
    if (!products) throw Error('Sirrus Cook: nenhum produto válido. CSV bloqueado.');
    if (!addons) warnings.push('Sirrus Cook: nenhum grupo de complementos foi informado pela API; nenhuma opção artificial foi criada.');
    return {nomeArquivo:'catalogo_sirruscook_' + slug(store?.nome || shop),dadosBrutos:rows,avisos:warnings,meta:{products,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:addons,options,source:'sirruscook-api-215'}};
  }
  window.CardapioExt.Scrapers.sirruscook = {extract};
})();
