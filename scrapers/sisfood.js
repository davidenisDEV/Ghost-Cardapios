(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const slug = v => clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 65);
  const money = v => {
    if (v === null || v === undefined || clean(v) === '') return '';
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '';
  };
  const photo = path => {
    const v = clean(path).replace(/\\\//g, '/');
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    return 'https://sisfood.com.br/uploads/' + v.replace(/^\/+/, '').replace(/^uploads\//i, '');
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function post(path, data) {
    const response = await fetch('/loja/' + path, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8', 'Accept':'application/json', 'X-Requested-With':'XMLHttpRequest'},
      body: new URLSearchParams(data).toString()
    });
    if (!response.ok) {
      const err = Error('SisFood: /loja/' + path + ' retornou HTTP ' + response.status);
      err.status = response.status;
      const retryAfter = response.headers.get('Retry-After');
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(milliseconds)) err.retryAfterMs = Math.max(0, milliseconds);
      }
      throw err;
    }
    return response.json();
  }
  async function extract() {
    if (!/(^|\.)sisfood\.com\.br$/i.test(location.hostname)) throw Error('SisFood: domínio não confirmado.');
    const init = await post('init', {tipo_operacao:'online',location:''});
    const menu = init?.menu;
    const products = Array.isArray(menu?.products) ? menu.products : [];
    const categories = Array.isArray(menu?.products_categories) ? menu.products_categories : [];
    if (!products.length) throw Error('SisFood: API não retornou produtos; CSV bloqueado.');
    const warnings = [], details = new Map(), failures = [];
    let delayMs = 1600, consecutive429 = 0, haltedByRateLimit = false;
    async function getDetail(item) {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
        try {
          const detail = await post('produto', {code:item.code, modo_operacao:'online', combo:'', timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Fortaleza'});
          consecutive429 = 0;
          delayMs = Math.max(1600, Math.floor(delayMs * 0.92));
          return detail;
        } catch (e) {
          const retryable = [429,500,502,503,504].includes(e.status);
          if (e.status === 429) {
            consecutive429++;
            delayMs = Math.min(15000, Math.ceil(delayMs * 1.8));
          }
          if (!retryable || attempt === 3 || consecutive429 >= 8) throw e;
          const wait = Math.max(e.retryAfterMs || 0, e.status === 429 ? 12000 * (attempt + 1) : 3000 * (attempt + 1), delayMs);
          await sleep(Math.min(90000, wait));
        }
      }
    }
    for (const item of products) {
      if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
      if (haltedByRateLimit) { failures.push(clean(item.name) + ' (limite da API persistente)'); continue; }
      try {
        const detail = await getDetail(item);
        if (!detail?.produto) throw Error('resposta sem produto');
        details.set(String(item.code), detail);
      } catch (e) {
        if (window.__CARDAPIO_STOP__) throw e;
        failures.push(clean(item.name) + ' (' + clean(e.message) + ')');
        if (consecutive429 >= 8) haltedByRateLimit = true;
      }
      if (!haltedByRateLimit) await sleep(delayMs);
    }
    if (failures.length) warnings.push('SisFood: ' + failures.length + ' produto(s) sem detalhes confirmados; complementos podem estar incompletos. ' + (haltedByRateLimit ? 'API manteve HTTP 429; consultas interrompidas para evitar bloqueio prolongado. Tente novamente mais tarde. ' : '') + 'Exemplos: ' + failures.slice(0,8).join('; '));
    const rows = [], seen = new Set(), signatures = new Set();
    // Nomes iguais com conjuntos diferentes precisam de identificadores visíveis
    // distintos: o importador pode localizar grupos reutilizados apenas pelo nome.
    const groupVariants = new Map();
    const groupIdentity = (g, options) => {
      const min = Math.max(0, Number(g.choose_option_minimum) || 0);
      const max = Math.max(min, Number(g.choose_option_maximum) || options.length);
      return JSON.stringify([min, max, max <= 1 ? 'Apenas uma opcao' : 'Mais de uma opcao com repeticao', 'Soma',
        options.map(o => [clean(o.name), clean(o.description), money(o.price), photo(o.image), Number(o.max_quantity)||0])
          .sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
    };
    for (const item of products) {
      const d = details.get(String(item.code));
      const groups = Array.isArray(d?.complements_groups) ? d.complements_groups : [];
      const options = Array.isArray(d?.complements) ? d.complements : [];
      for (const g of groups) {
        const matching = options.filter(o => String(o.group_code) === String(g.group_code) && clean(o.name) && money(o.price) !== '');
        if (!matching.length) continue;
        const name = clean(g.group_name) || 'Adicionais';
        if (!groupVariants.has(name)) groupVariants.set(name, new Map());
        const variants = groupVariants.get(name);
        const key = groupIdentity(g, matching);
        if (!variants.has(key)) variants.set(key, variants.size + 1);
      }
    }
    let reusedCount = 0;
    let count = 0, groupsCount = 0, optionCount = 0;
    const ordered = [...categories.map(c => [String(c.code),clean(c.name)]), ...products.filter(p=>!categories.some(c=>String(c.code)===String(p.category))).map(p=>[String(p.category),clean(p.category_name)||'Outros'])];
    const usedCategories = new Set();
    for (const [categoryId, categoryName] of ordered) {
      if (usedCategories.has(categoryId)) continue;
      usedCategories.add(categoryId);
      const categoryRows = [];
      for (const item of products.filter(p=>String(p.category)===categoryId)) {
        if (window.__CARDAPIO_STOP__) throw Error('Extração cancelada');
        if (seen.has(String(item.code))) continue;
        seen.add(String(item.code));
        const d = details.get(String(item.code));
        const p = d?.produto || item;
        const value = money(p.price ?? item.price);
        if (!value) { warnings.push('SisFood: produto sem preço confirmado: ' + clean(item.name)); continue; }
        categoryRows.push({tipo:'Produto',nome:clean(p.name || item.name),descricao:clean(p.ingredients ?? item.ingredients),valor:value,imagem:photo(p.image || item.image),codigoPDV:String(item.code),disponibilidade:''});
        count++;
        const groups = Array.isArray(d?.complements_groups) ? d.complements_groups : [];
        const allOptions = Array.isArray(d?.complements) ? d.complements : [];
        for (const g of groups) {
          const options = allOptions.filter(o=>String(o.group_code)===String(g.group_code) && clean(o.name) && money(o.price)!=='');
          if (!options.length) {warnings.push('SisFood: grupo sem opções válidas em ' + clean(item.name) + ': ' + clean(g.group_name));continue;}
          const min = Math.max(0,Number(g.choose_option_minimum)||0);
          const max = Math.max(min,Number(g.choose_option_maximum)||options.length);
          const originalName = clean(g.group_name) || 'Adicionais';
          const identity = groupIdentity(g, options);
          const variants = groupVariants.get(originalName);
          const groupName = variants && variants.size > 1
            ? originalName + ' (conjunto ' + variants.get(identity) + ')'
            : originalName;
          const signature = JSON.stringify([groupName, identity]);
          const reuse = signatures.has(signature); signatures.add(signature);
          if (reuse) reusedCount++;
          categoryRows.push({tipo:'Complemento',nome:groupName,qtdeMinima:String(min),qtdeMaxima:String(max),tipoComplemento:max<=1?'Apenas uma opcao':'Mais de uma opcao com repeticao',calculoComplementos:'Soma',reaproveitar:reuse?'Sim':'Nao'});
          groupsCount++;
          for (const o of options) {categoryRows.push({tipo:'Opcao',nome:clean(o.name),descricao:clean(o.description),valor:money(o.price),imagem:photo(o.image),disponibilidade:''});optionCount++;}
        }
      }
      if (categoryRows.length) rows.push({tipo:'Categoria',nome:categoryName || 'Cardápio'},...categoryRows);
    }
    if (!count) throw Error('SisFood: nenhum produto com preço confirmado; CSV bloqueado.');
    warnings.push('SisFood: diagnóstico — ' + details.size + '/' + products.length + ' detalhes confirmados; ' + failures.length + ' indisponíveis; ' + groupsCount + ' grupos; ' + reusedCount + ' reaproveitamentos identificados; ' + Array.from(groupVariants.values()).filter(v => v.size > 1).length + ' nomes de grupos desambiguados.');
    if (!groupsCount) warnings.push('SisFood: nenhum complemento confirmado nos detalhes consultados; não foram criadas opções artificiais.');
    return {nomeArquivo:'catalogo_sisfood_' + slug(init?.company?.name || location.hostname.split('.')[0]),dadosBrutos:rows,avisos:warnings,meta:{products:count,categories:rows.filter(r=>r.tipo==='Categoria').length,addonGroups:groupsCount,options:optionCount,detailsConfirmed:details.size,detailsFailed:failures.length,reusedGroups:reusedCount,source:'sisfood-api-219'}};
  }
  window.CardapioExt.Scrapers.sisfood = {extract};
})();
