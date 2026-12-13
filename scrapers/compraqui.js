(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const slug = t => clean(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 65);
  const money = v => Number(v).toFixed(2).replace('.', ',');
  const priceOf = v => {
    if (v == null || v === '') return null;
    if (typeof v === 'object') return priceOf(v.price ?? v.value ?? v.amount);
    const n = typeof v === 'number' ? v : Number(String(v).replace(/R\$|\s/g,'').replace(/\.(?=\d{3}(?:,|$))/g,'').replace(',','.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const arrayOf = v => Array.isArray(v) ? v : [];
  const itemsOf = c => arrayOf(c.items).length ? c.items : (arrayOf(c.products).length ? c.products : arrayOf(c.catalogItems));
  function unwrap(raw) {
    let value = raw;
    for (let i = 0; i < 4 && typeof value === 'string'; i++) {
      const candidate = value.trim();
      try { value = JSON.parse(candidate); continue; } catch (_) {}
      // Compraqui codifica o /catalog em Base64 (os detalhes podem ser JSON puro).
      if (/^[A-Za-z0-9+/\s]+={0,2}$/.test(candidate) && candidate.length % 4 === 0) {
        try {
          const binary = atob(candidate);
          const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
          value = JSON.parse(new TextDecoder('utf-8').decode(bytes));
          continue;
        } catch (_) {}
      }
      break;
    }
    return value;
  }
  function apiBase() {
    const resources = performance.getEntriesByType('resource').map(r => r.name);
    const html = document.documentElement.outerHTML;
    const source = resources.join('\n') + '\n' + html;
    const match = source.match(/https:\/\/basiliskapi\.compraqui\.app\/api\/establishment\/([0-9a-f-]{36})(?:\/|["'\\?])/i);
    if (match) return 'https://basiliskapi.compraqui.app/api/establishment/' + match[1];
    const id = source.match(/(?:establishmentGuid|establishmentId|establishment_id)[^a-f0-9]{0,70}([0-9a-f]{8}-[0-9a-f-]{27})/i);
    return id ? 'https://basiliskapi.compraqui.app/api/establishment/' + id[1] : '';
  }
  function viaBackground(url) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Tempo limite na API Compraqui')), 20000);
      try {
        chrome.runtime.sendMessage({type:'HERMES_COMPRAQUI_API_202',url}, response => {
          clearTimeout(timer);
          if (chrome.runtime.lastError) return reject(Error(chrome.runtime.lastError.message));
          if (!response?.ok) return reject(Error(response?.error || 'Sem resposta da API'));
          resolve(unwrap(response.body));
        });
      } catch(e) {clearTimeout(timer);reject(e);}
    });
  }
  function viaPage(url) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Tempo limite na página Compraqui')), 22000);
      try {
        chrome.runtime.sendMessage({type:'HERMES_COMPRAQUI_PAGE_GET_206',url}, response => {
          clearTimeout(timer);
          if (chrome.runtime.lastError) return reject(Error(chrome.runtime.lastError.message));
          if (!response?.ok) return reject(Error(response?.error || 'Consulta da página falhou'));
          resolve(unwrap(response.body));
        });
      } catch(e) {clearTimeout(timer);reject(e);}
    });
  }
  async function api(url) {
    // A extensão tem permissão de host; a consulta pelo service worker evita bloqueio CORS da vitrine.
    try {return await viaBackground(url);} catch (bridgeError) {
      try {
        const r = await fetch(url,{credentials:'omit',headers:{Accept:'application/json, text/plain, */*','x-api-version':'3','x-app-id':'catalog','x-app-version':'2.2.3','hideerrormessage':'true'}});
        if (!r.ok) throw Error('HTTP '+r.status);
        return unwrap(await r.text());
      } catch(e) {throw Error(bridgeError.message + '; página: ' + e.message);}
    }
  }
  async function extract() {
    const base = apiBase();
    if (!base) throw Error('Compraqui: identificador da loja não encontrado. Recarregue a página e tente novamente.');
    const catalogResponse = await api(base + '/catalog');
    const payload = catalogResponse?.result ?? catalogResponse?.data ?? catalogResponse;
    const cats = Array.isArray(payload) ? payload :
      (payload?.categories || payload?.catalog || payload?.items || []);
    if (!Array.isArray(cats) || !cats.length) throw Error('Compraqui: API retornou catálogo sem categorias reconhecidas.');
    const rows = [], warnings = [], groupSignatures = new Map();
    let products = 0, groups = 0, options = 0, detailFailures = 0, missingPrices = 0;
    const detailErrors = []; let expectedDetails = 0, successfulDetails = 0;
    for (const cat of cats) {
      if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada.');
      const items = itemsOf(cat);
      if (!items.length) continue;
      const categoryRows = [];
      for (const item of items) {
        if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada.');
        if (!clean(item.name)) continue;
        // O HAR mostra combos consultados como categoryType=item. Respeitar o tipo da categoria da API.
        const itemType = ['item','combo'].includes(String(cat.categoryType || '').toLowerCase()) ? String(cat.categoryType).toLowerCase() : 'item';
        let detail = null;
        if (item.guid && /^[0-9a-f-]{36}$/i.test(item.guid)) {
          expectedDetails++;
          try {
            const detailUrl = base + '/' + item.guid + '?categoryType=' + itemType;
            // HAR confirms storefront GET; first use its own execution context.
            try { detail = await viaPage(detailUrl); }
            catch (pageError) {
              try { detail = await api(detailUrl); }
              catch (apiError) { throw Error('página: '+pageError.message+'; extensão: '+apiError.message); }
            }
            // Algumas lojas publicam o detalhe no outro tipo de categoria.
            if (!detail || typeof detail !== 'object' || Array.isArray(detail)) throw Error('Detalhe sem objeto JSON');
            detail = detail.result ?? detail.data ?? detail;
            successfulDetails++;
          } catch (e) {
            detailFailures++;
            if (detailErrors.length < 4) detailErrors.push(clean(item.name) + ': ' + clean(e.message));
          }
        }
        const defaultPrice = Array.isArray(detail?.prices) ? detail.prices.find(p=>p.isDefault && p.status !== 'deactivated') : null;
        const rawPrice = priceOf(item.price) ?? priceOf(defaultPrice?.price) ?? priceOf(detail?.minPrice) ?? priceOf(detail?.price) ?? priceOf(item.minPrice);
        if (rawPrice == null) {missingPrices++;continue;}
        categoryRows.push({tipo:'Produto',nome:clean(item.name),descricao:clean(item.description || detail?.description),valor:money(rawPrice),imagem:clean(detail?.coverImage || detail?.thumbCoverImage || item.thumbCoverImage || item.coverImage),disponibilidade:''});
        products++;
        for (const g of (Array.isArray(detail?.optionals) ? detail.optionals : [])) {
          if (g.status && g.status !== 'activated') continue;
          const opts = (Array.isArray(g.options) ? g.options : []).filter(o=>clean(o.name) && (!o.status || o.status === 'activated') && Number.isFinite(Number(o.price ?? 0)));
          if (!opts.length) continue;
          const min = Number.isFinite(Number(g.optionsMin)) ? Number(g.optionsMin) : 0;
          const max = Number.isFinite(Number(g.optionsMax)) ? Number(g.optionsMax) : opts.length;
          const groupName = clean(g.name) || 'Complementos';
          const signature = JSON.stringify([groupName,min,max,!!g.optionsRepeat,opts.map(o=>[clean(o.name),Number(o.price??0),clean(o.description)])]);
          const reuse = groupSignatures.has(signature);
          groupSignatures.set(signature, true);
          categoryRows.push({tipo:'Complemento',nome:groupName,tipoComplemento:min>0?'Obrigatorio':'Opcional',qtdeMinima:String(min),qtdeMaxima:String(max),calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
          groups++;
          // Repetir opções é necessário para manter grupos completos na planilha única.
          for (const o of opts) {
            categoryRows.push({tipo:'Opcao',nome:clean(o.name),descricao:clean(o.description),valor:money(o.price??0),imagem:clean(o.coverImage||o.thumbCoverImage),disponibilidade:''});
            options++;
          }
        }
      }
      if (categoryRows.length) rows.push({tipo:'Categoria',nome:clean(cat.name)||'Cardápio',descricao:clean(cat.description)},...categoryRows);
    }
    if (!products) {
      const sample = cats.slice(0,3).map(c => clean(c.name || c.title) + ': ' + Object.keys(c).slice(0,12).join(',')).join(' | ');
      throw Error('Compraqui: API sem produtos com preço confirmado (' + cats.length + ' categorias, ' + cats.reduce((n,c)=>n+itemsOf(c).length,0) + ' itens, ' + missingPrices + ' preços ausentes). Estrutura: ' + sample.slice(0,280) + '. Nenhum CSV incompleto foi gerado.');
    }
    if (detailFailures) warnings.push('Compraqui: '+detailFailures+' de '+expectedDetails+' detalhe(s) indisponíveis. Exemplos: '+detailErrors.join(' | '));
    if (detailFailures && groups === 0) throw Error('Compraqui: nenhum complemento exportado porque os detalhes falharam ('+detailFailures+'/'+expectedDetails+'). '+detailErrors.join(' | ').slice(0,360)+'. CSV incompleto bloqueado.');
    if (successfulDetails && groups === 0) warnings.push('Compraqui: '+successfulDetails+' detalhes consultados, mas nenhum grupo ativo com opções foi identificado. Confira a loja.');
    if (missingPrices) warnings.push('Compraqui: '+missingPrices+' produto(s) sem preço confirmado foram ignorados.');
    return {nomeArquivo:'catalogo_compraqui_'+slug(document.title||location.hostname),dadosBrutos:rows,avisos:warnings,meta:{products,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:groups,options,source:'compraqui-api-207'}};
  }
  window.CardapioExt.Scrapers.compraqui = {extract};
})();
