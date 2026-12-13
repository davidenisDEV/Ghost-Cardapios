(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const money = v => Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v).toFixed(2).replace('.', ',') : '';
  const row = (tipo, extra = {}) => ({ tipo, nome: '', descricao: '', valor: '', imagem: '', disponibilidade: '', ...extra });
  const notify = (message, current, total) => { try { chrome.runtime.sendMessage({ from: 'HERMES_UNIVERSAL_EXTRACTOR', type: 'progress', message, current, total }); } catch (_) {} };
  const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
  function establishmentId() {
    const candidates = [location.href, ...Array.from(document.querySelectorAll('script[src],a[href]')).map(e => e.src || e.href), ...performance.getEntriesByType('resource').map(e => e.name)];
    for (const store of [localStorage, sessionStorage]) {
      try { for (let i = 0; i < store.length; i++) { const k = store.key(i); candidates.push(k, store.getItem(k)); } } catch (_) {}
    }
    for (const value of candidates) {
      const s = String(value || '');
      const match = s.match(/(?:establishments\/|clientId[=:"\s]+)([0-9a-f-]{36})/i);
      if (match && uuidRegex.test(match[1])) return match[1];
    }
    const dom = document.documentElement.outerHTML;
    const match = dom.match(/(?:establishments\/|clientId[=:"\s]+)([0-9a-f-]{36})/i);
    return match && uuidRegex.test(match[1]) ? match[1] : '';
  }
  async function get(url) {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('GDooR: API HTTP ' + response.status + ' em ' + url.split('?')[0]);
    return response.json();
  }
  function optionGroups(detail) {
    // The GFood product endpoint returns additionalGroups directly. Some
    // deployments wrap their payload or expose an alternate group key.
    const sources = [detail, detail?.data, detail?.product, detail?.item].filter(Boolean);
    for (const source of sources) {
      for (const key of ['additionalGroups', 'additional_groups', 'complementGroups', 'optionGroups']) {
        if (Array.isArray(source[key])) return source[key];
      }
    }
    return null;
  }
  function groupRows(detail, warnings, productName) {
    const result = [];
    const groups = optionGroups(detail);
    if (groups === null) {
      warnings.push('GDoor: resposta de detalhes sem campo de complementos em ' + productName);
      return result;
    }
    for (const group of groups) {
      const options = group?.additionals || group?.options || group?.items || group?.products || group?.additionalItems || [];
      if (!Array.isArray(options) || !options.length) {
        warnings.push('GDoor: grupo sem opções legíveis em ' + productName);
        continue;
      }
      const validOptions = options.filter(item => clean(item?.name || item?.title || item?.description));
      if (!validOptions.length) {
        warnings.push('GDoor: opções sem nome em ' + productName);
        continue;
      }
      const min = Math.max(0, Number(group.min ?? group.minQuantity ?? group.minimum ?? 0) || 0);
      const max = Math.max(1, Number(group.max ?? group.maxQuantity ?? group.maximum ?? validOptions.length) || 1);
      result.push(row('Complemento', { nome: clean(group.name || group.title || 'Adicionais'), tipoComplemento: max === 1 ? 'Apenas uma opcao' : 'Mais de uma opcao', qtdeMinima: min, qtdeMaxima: max, calculoComplementos: 'Soma', reaproveitar: 'Nao' }));
      for (const item of validOptions) {
        result.push(row('Opcao', { nome: clean(item.name || item.title || item.description), valor: money(item.price ?? item.additionalPrice ?? item.value ?? 0), descricao: clean(item.observation || ''), imagem: clean(item.imageUrl || '') }));
      }
    }
    return result;
  }
  async function extract() {
    const id = establishmentId();
    if (!id) throw new Error('GDoor: não foi possível identificar o estabelecimento. Aguarde o cardápio carregar e tente novamente.');
    const base = 'https://api-gfood.gdoor.com.br/establishments/' + encodeURIComponent(id);
    const warnings = [];
    let groups = [];
    try { const data = await get(base + '/groups'); groups = Array.isArray(data) ? data : (data.items || []); }
    catch (error) { warnings.push('GDoor: categorias indisponíveis: ' + error.message); }
    const products = new Map();
    for (let page = 1; page <= 200; page++) {
      if (window.__CARDAPIO_STOP__) throw new Error('Extração cancelada.');
      const payload = await get(base + '/menu?page=' + page + '&size=25');
      const items = Array.isArray(payload) ? payload : (payload.items || payload.content || payload.data || []);
      if (!Array.isArray(items)) throw new Error('GDoor: formato inesperado na paginação.');
      for (const p of items) if (p && p.id != null) products.set(String(p.id), p);
      notify('GDoor: lendo página ' + page + ' (' + products.size + ' produtos)', page, 0);
      if (items.length < 25) break;
      if (page === 200) throw new Error('GDoor: limite de paginação atingido; exportação interrompida para evitar CSV incompleto.');
    }
    if (!products.size) throw new Error('GDoor: a API não retornou produtos.');
    const orderedGroups = [...groups].sort((a, b) => (Number(a.ordering) || 99999) - (Number(b.ordering) || 99999));
    const groupNames = new Map(orderedGroups.map(g => [String(g.id), clean(g.name)]));
    const categorized = new Map();
    let excluded = 0;
    for (const p of products.values()) {
      // GFood exposes internal PDV items with categoryId=0 in /menu.
      // They have no public category and must not become saleable products.
      if (!groupNames.has(String(p.categoryId ?? p.category?.id ?? ''))) { excluded++; continue; }
      const groupId = String(p.categoryId ?? p.category?.id ?? 0);
      const name = groupNames.get(groupId) || clean(p.category?.name) || 'Sem categoria';
      if (!categorized.has(name)) categorized.set(name, []);
      categorized.get(name).push(p);
    }
    if (excluded) warnings.push('GDoor: ' + excluded + ' registros sem categoria pública foram excluídos (possíveis itens internos do PDV).');
    const order = [...new Set([...orderedGroups.map(g => clean(g.name)), ...categorized.keys()])].filter(name => categorized.has(name));
    const rows = [];
    let index = 0;
    let detailsChecked = 0;
    let detailsWithGroups = 0;
    for (const name of order) {
      rows.push(row('Categoria', { nome: name }));
      for (const p of categorized.get(name)) {
        index++;
        const productRow = row('Produto', { nome: clean(p.name), descricao: clean(p.observation || p.description), valor: money(p.price), imagem: clean(p.imageUrl), codigoPDV: String(p.id) });
        rows.push(productRow);
        // The product detail is the authoritative source for add-on groups.
        // Never overwrite a menu description with an unrelated detail payload.
        try {
          const detail = await get(base + '/products/' + encodeURIComponent(p.id));
          const detailProduct = detail?.data?.id != null ? detail.data : detail;
          if (String(detailProduct?.id) !== String(p.id)) {
            warnings.push('GDoor: detalhe com ID divergente para ' + clean(p.name) + '; ignorado.');
          } else {
            detailsChecked++;
            if ((optionGroups(detailProduct) || []).length) detailsWithGroups++;
            rows.push(...groupRows(detailProduct, warnings, clean(p.name)));
          }
        } catch (error) {
          warnings.push('GDoor: detalhes indisponíveis para ' + clean(p.name) + ' (' + error.message + '); complementos podem faltar.');
        }
        if (index % 10 === 0) notify('GDoor: verificando adicionais ' + index + '/' + products.size, index, products.size);
      }
    }
    if (detailsChecked && !detailsWithGroups) warnings.push('GDoor: ' + detailsChecked + ' produtos consultados; a API retornou zero grupos de complementos. Confirme se a loja possui adicionais cadastrados.');
    return { nomeArquivo: 'catalogo_gdoor_' + id.slice(0, 8), dadosBrutos: rows, avisos: warnings, meta: { products: products.size - excluded, excludedInternal: excluded, complements: rows.filter(r => r.tipo === 'Complemento').length, options: rows.filter(r => r.tipo === 'Opcao').length } };
  }
  window.CardapioExt.Scrapers.gdoor = { extract };
})();
