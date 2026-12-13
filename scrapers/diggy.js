(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;
  const clean = s => Utils.limparSeguro(s == null ? "" : String(s));
  const price = n => Utils.formatarPrecoCentavos(Number(n) || 0);
  const img = id => !id ? "" : /^https?:/i.test(id) ? id : `https://assets.diggy.menu/${id}-large.jpg`;

  function menuId() {
    const logo = document.querySelector('img[src*="assets.diggy.menu/menu/"]')?.getAttribute('src') || '';
    return logo.match(/\/menu\/([a-f0-9]{24})\//i)?.[1] || '';
  }
  async function getMenu() {
    const id = menuId();
    if (!id) throw new Error('Diggy: ID do cardápio não identificado na página.');
    const response = await fetch(`https://api.diggyapis.com/public/menu/${id}`, { credentials: 'include', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Diggy: API respondeu HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.categories)) throw new Error('Diggy: API sem categorias válidas');
    return data;
  }
  function fromMenu(menu) {
    const data = [];
    const groups = Array.isArray(menu.complements) ? menu.complements : [];
    const byProduct = new Map();
    for (const g of groups) {
      if (g.isVisible === false) continue;
      for (const ref of g.products || []) {
        const id = String(ref.productId || '');
        if (!id) continue;
        if (!byProduct.has(id)) byProduct.set(id, []);
        byProduct.get(id).push({ group: g, ref });
      }
    }
    const seenGroups = new Set();
    let count = 0;
    for (const category of menu.categories) {
      if (!category?.name) continue;
      data.push({ tipo: 'Categoria', nome: clean(category.name) });
      for (const p of category.products || []) {
        if (!p?.name || p.deleted === true) continue;
        count++;
        data.push({ tipo: 'Produto', nome: clean(p.name), descricao: clean(p.description), valor: price(p.price),
          valorPromocional: p.isPromotionalPriceEnabled ? price(p.promotionalPrice) : '', imagem: img(p.imageId),
          codigoPDV: clean(p.pdvCode), disponibilidade: '' });
        const associations = byProduct.get(String(p._id || p.id || '')) || [];
        for (const { group: g, ref } of associations) {
          const options = (g.items || g.itemsV2 || []).filter(x => x?.name && x.isVisible !== false);
          if (!options.length) continue;
          const min = ref.hasMinAndMax ? Number(ref.minQuantity || 0) : Number(g.minQuantity || 0);
          const max = ref.hasMinAndMax ? Number(ref.maxQuantity || 0) : Number(g.maxQuantity || 0);
          const signature = JSON.stringify([g._id || g.name, min, max, options.map(x => [x.name, x.price])]);
          data.push({ tipo: 'Complemento', nome: clean(g.name), tipoComplemento: max === 1 ? 'Apenas uma opcao' : 'Mais de uma opcao sem repeticao', qtdeMinima: String(min),
            qtdeMaxima: String(max), calculoComplementos: 'Soma', reaproveitar: seenGroups.has(signature) ? 'Sim' : 'Nao' });
          if (!seenGroups.has(signature)) {
            seenGroups.add(signature);
            for (const opt of options) data.push({ tipo: 'Opcao', nome: clean(opt.name), valor: price(opt.price), imagem: img(opt.imageId), disponibilidade: '' });
          }
        }
      }
    }
    if (!count) throw new Error('Diggy: API retornou zero produtos; CSV não foi gerado.');
    return data;
  }
  // Diggy pode responder 401 fora da sessão original. A vitrine pública já
  // renderiza o catálogo inteiro: recuperar os cards diretamente do DOM.
  function fromDom() {
    const rows = [];
    let products = 0;
    const headings = [...document.querySelectorAll('p.text-lg.font-bold')];
    for (const heading of headings) {
      const section = heading.parentElement;
      if (!section) continue;
      const cards = [...section.querySelectorAll('div.relative.w-full.min-w-0')]
        .filter(el => el.querySelector('h4') && el.querySelector('p.text-sm.leading-tight'));
      if (!cards.length) continue;
      rows.push({ tipo: 'Categoria', nome: clean(heading.textContent) });
      for (const card of cards) {
        const title = card.querySelector('h4')?.textContent?.trim();
        const valueText = card.querySelector('p.text-sm.leading-tight')?.textContent || '';
        const match = valueText.replace(/\s/g, ' ').match(/R\$\s*([\d.]+,\d{2})/i);
        if (!title || !match) continue;
        const description = card.querySelector('p.text-xs.mt-1')?.textContent || '';
        const image = card.querySelector('img[alt^="imagem do produto"]')?.getAttribute('src') || '';
        rows.push({ tipo: 'Produto', nome: clean(title), descricao: clean(description),
          valor: match[1], imagem: image.startsWith('https://assets.diggy.menu/') ? image : '',
          disponibilidade: '' });
        products++;
      }
    }
    if (!products) throw new Error('Diggy: API indisponível e nenhum produto encontrado na vitrine. Aguarde carregar o cardápio e tente novamente.');
    return { rows, products };
  }

  // Em sessões com API 401, consultar os detalhes públicos exibidos pelo próprio
  // site. Só registrar complementos quando o modal exibir grupo e opções reais.
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const modalSelector = '[role="dialog"], [aria-modal="true"], [data-slot="modal-content"]';
  async function enrichFromVisibleDetails(rows, warnings) {
    const productRows = rows.filter(r => r.tipo === 'Produto');
    const cards = [...document.querySelectorAll('div.relative.w-full.min-w-0')]
      .filter(el => el.querySelector('h4') && el.querySelector('p.text-sm.leading-tight'));
    if (cards.length !== productRows.length) {
      warnings.push('Diggy: detalhes ignorados porque a quantidade de cards mudou durante a extração.');
      return rows;
    }
    const result = [];
    let index = 0, attached = 0;
    const signatures = new Set();
    for (const row of rows) {
      result.push(row);
      if (row.tipo !== 'Produto') continue;
      const card = cards[index++];
      if (!card?.isConnected) continue;
      try {
        card.click();
        let modal;
        for (let attempt = 0; attempt < 8; attempt++) {
          await sleep(130);
          modal = [...document.querySelectorAll(modalSelector)].find(el => el.offsetWidth > 0 && el.offsetHeight > 0);
          if (modal) break;
        }
        if (!modal) continue;
        // Procurar somente blocos com título de grupo, controles selecionáveis
        // e opções com nomes distintos. Nunca converter texto descritivo em opção.
        const candidates = [...modal.querySelectorAll('fieldset, [role="group"]')];
        for (const block of candidates) {
          const title = block.querySelector('legend, h3, h4, [role="heading"]')?.textContent?.trim();
          if (!title) continue;
          const controls = [...block.querySelectorAll('label')].filter(el => el.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]'));
          const opts = controls.map(el => ({ name: clean(el.textContent.replace(/R\$\s*[\d.,]+/g, '').trim()), price: (el.textContent.match(/R\$\s*([\d.]+,\d{2})/) || [,'0,00'])[1] })).filter(x => x.name);
          if (!opts.length) continue;
          const max = block.querySelector('input[type="radio"], [role="radio"]') ? 1 : opts.length;
          const signature = JSON.stringify([title, max, opts]);
          result.push({ tipo: 'Complemento', nome: clean(title), tipoComplemento: max === 1 ? 'Apenas uma opcao' : 'Mais de uma opcao sem repeticao', qtdeMinima: '0', qtdeMaxima: String(max), calculoComplementos: 'Soma', reaproveitar: signatures.has(signature) ? 'Sim' : 'Nao' });
          if (!signatures.has(signature)) {
            signatures.add(signature);
            for (const opt of opts) result.push({ tipo: 'Opcao', nome: opt.name, valor: opt.price, disponibilidade: '' });
          }
          attached++;
        }
      } catch (_) {
        // O modal pode estar indisponível para itens não comercializáveis.
      } finally {
        const close = [...document.querySelectorAll('button[aria-label]')].find(el => /fechar|close/i.test(el.getAttribute('aria-label') || '') && el.closest(modalSelector));
        if (close) close.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        await sleep(75);
      }
    }
    warnings.push(attached ? `Diggy: ${attached} associação(ões) de complementos confirmadas nos detalhes públicos.` : 'Diggy: nenhum grupo de complementos confirmado nos detalhes públicos; não foram criadas opções artificiais.');
    return result;
  }

  async function extract() {
    const warnings = [];
    let rows;
    let source = 'api';
    try {
      rows = fromMenu(await getMenu());
    } catch (error) {
      const dom = fromDom();
      rows = await enrichFromVisibleDetails(dom.rows, warnings);
      source = 'pagina';
      warnings.push('Diggy: API não acessível (' + (error?.message || 'erro desconhecido') + '). ' +
        dom.products + ' produtos recuperados da vitrine; complementos internos não disponíveis no HTML.');
    }
    return { nomeArquivo: 'catalogo_diggy_' + (location.pathname.split('/').filter(Boolean)[0] || 'cardapio'),
      dadosBrutos: rows, avisos: warnings, meta: { source } };
  }
  window.CardapioExt.Scrapers.diggy = { extract };
})();
