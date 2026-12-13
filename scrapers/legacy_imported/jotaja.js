// Hermes Alpha 0.8.150 — Jotajá: bounded extraction, modal modifiers and native image URLs.
class scrapyJotaja {
  constructor() { this.scrapedData = []; this.titleRestaurant = ''; this.avisos = []; }
  sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  text(node) { return (node?.textContent || '').replace(/\s+/g, ' ').trim(); }
  price(node) {
    const match = this.text(node).match(/R\$\s*([\d.,]+)/i);
    return match ? match[1] : '';
  }
  image(img) {
    if (!img) return '';
    // Next/Image uses a data URI placeholder in some builds. Prefer srcset's
    // actual URL, then src, and never export the SVG placeholder itself.
    const candidates = [];
    const add = value => { if (value && !/^data:|^blob:/i.test(value)) candidates.push(value); };
    for (const attr of ['srcset', 'data-srcset']) {
      const set = img.getAttribute(attr) || '';
      for (const entry of set.split(',')) add(entry.trim().split(/\s+/)[0]);
    }
    for (const attr of ['src','data-src','data-original','data-lazy-src']) add(img.getAttribute(attr));
    for (const raw of candidates) {
      try {
        const url = new URL(raw, location.href);
        if (url.pathname === '/_next/image') {
          const original = url.searchParams.get('url');
          if (original) {
            const resolved = new URL(original, location.href);
            if (/^https?:$/.test(resolved.protocol)) return resolved.href;
          }
        }
        if (/^https?:$/.test(url.protocol) && /\.(?:png|jpe?g|webp|gif|avif)(?:$|\?)/i.test(url.href)) return url.href;
      } catch (_) {}
    }
    return '';
  }
  cardImage(card, title) {
    const imgs = [...card.querySelectorAll('img')];
    // Prefer product photos, not placeholders and accessory icons.
    imgs.sort((a,b) => Number(/imagem/i.test(b.getAttribute('alt')||'')) - Number(/imagem/i.test(a.getAttribute('alt')||'')));
    for (const img of imgs) {
      const url = this.image(img);
      if (url && (/imagens\.jotaja\.com\/produtos\//i.test(url) || /imagem/i.test(img.alt || ''))) return url;
    }
    return imgs.map(img => this.image(img)).find(Boolean) || '';
  }
  async resolveCardImage(card, title) {
    // Next.js only assigns a real src/srcset when a lazy image enters the viewport.
    // First check the card as-is, then hydrate by scrolling into view.
    let url = this.cardImage(card, title);
    if (url) return url;
    const images = [...card.querySelectorAll('img')];
    if (!images.length) return '';
    const photo = images.find(img => /imagem/i.test(img.alt || '')) || images[images.length - 1];
    try { photo.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}); } catch (_) {
      try { photo.scrollIntoView(); } catch (_) {}
    }
    // IntersectionObserver/Next Image may require more than one frame.
    for (let tries = 0; tries < 9 && !window.__CARDAPIO_STOP__; tries++) {
      await this.sleep(110);
      url = this.cardImage(card, title);
      if (url) return url;
    }
    // If there is an identical product in the prominent carousel, its image
    // may have loaded even when the list image is still a lazy placeholder.
    const key = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const match = [...document.querySelectorAll('[class*="itemGrande_prodGrande"]')]
      .find(node => key(this.text(node.querySelector('h3'))) === key(title));
    return match ? this.cardImage(match, title) : '';
  }
  status(message, current, total) {
    try { chrome.runtime.sendMessage({from:'HERMES_UNIVERSAL_EXTRACTOR',type:'progress',message,current,total}); } catch (_) {}
  }
  async waitFor(selector, timeout=1100) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline && !window.__CARDAPIO_STOP__) {
      const found = document.querySelector(selector);
      if (found) return found;
      await this.sleep(90);
    }
    return null;
  }
  closeModal() {
    const modal = document.querySelector('[class*="produtoModal_Modal"]');
    if (!modal) return;
    const close = modal.querySelector('[class*="produtoModal_CloseButton"]');
    if (close) close.click();
    else document.querySelector('[class*="produtoModal_Overlay"]')?.click();
  }
  parseGroups(modal) {
    const groups = [];
    const sections = modal.querySelectorAll('[class*="opcionais_itemOpcional"]');
    for (const section of sections) {
      const wrapper = section.parentElement;
      if (!wrapper) continue;
      const name = this.text(section.querySelector('h2'));
      if (!name || groups.some(g => g._section === section)) continue;
      const rule = this.text(section.querySelector('h4'));
      const required = /obrigat[oó]rio/i.test(this.text(section.querySelector('small')));
      const counts = [...rule.matchAll(/\d+/g)].map(x => Number(x[0]));
      let min = required ? 1 : 0, max = 1;
      if (/at[eé]/i.test(rule) && counts.length > 1) { min = counts[0]; max = counts[1]; }
      else if (/at[eé]/i.test(rule)) max = counts[0] || 1;
      else if (counts.length) { min = required ? counts[0] : 0; max = counts[0]; }
      const optionNodes = wrapper.querySelectorAll('[class*="listaInputIncremental_OptionalWithImg"], [class*="listaInputRadio_OptionalWithImg"], [class*="listaInputIncremental_Optional"], [class*="listaInputRadio_Optional"]');
      const options = [];
      for (const option of optionNodes) {
        const title = this.text(option.querySelector('h3'));
        if (!title || options.some(o => o.optionTitle === title)) continue;
        const money = [...option.querySelectorAll('*')].filter(e => e.children.length === 0 && /R\$\s*[\d.,]+/.test(this.text(e)));
        const extra = money.length ? this.price(money[0]) : '0,00';
        options.push({optionTitle:title,optionPrice:extra,optionDescription:'',optionImg:this.image(option.querySelector('img'))});
      }
      if (!options.length) { this.avisos.push({motivo:`Jotajá: grupo "${name}" sem opções visíveis; grupo ignorado.`}); continue; }
      const hasIncremental = [...optionNodes].some(node => /listaInputIncremental_/.test(node.className || ''));
      const hasRadio = [...optionNodes].some(node => /listaInputRadio_/.test(node.className || ''));
      // Radio buttons cannot represent repeated selections. Incremental rows
      // can: a max of 10 for two sauces is valid and should not be clamped.
      if (hasRadio && !hasIncremental) { max = 1; min = Math.min(min, 1); }
      if (max < min) max = min;
      const type = max === 1 ? 'Apenas uma opcao' :
        hasIncremental ? 'Mais de uma opcao com repeticao' : 'Mais de uma opcao sem repeticao';
      groups.push({nameComplement:name,typeComplement:type,minQtd:min,maxQtd:max,required:required?'Sim':'Nao',options,_section:section});
    }
    return groups.map(({_section,...g}) => g);
  }
  async clickProductCards() {
    this.titleRestaurant = this.text(document.querySelector('[class*="header_contEmp"] h1')) || document.title;
    let categories = [...document.querySelectorAll('[class*="listaProdutos_boxListaProdutos"]')];
    if (!categories.length) {
      await this.waitFor('[class*="listaProdutos_boxListaProdutos"]', 5000);
      categories = [...document.querySelectorAll('[class*="listaProdutos_boxListaProdutos"]')];
    }
    if (!categories.length) throw new Error('Jotajá: categorias não encontradas na página carregada.');
    const total = categories.reduce((n,c) => n + c.querySelectorAll('[class*="listaProdutos_itemInlineDiv"]').length, 0);
    let current = 0, missingDetails = 0;
    this.status(`Jotajá: ${categories.length} categorias, ${total} produtos encontrados`,0,total);
    for (const category of categories) {
      if (window.__CARDAPIO_STOP__) return;
      const categoryName = this.text(category.querySelector('h2')) || 'Sem categoria';
      const productsCategory = [];
      const cards = [...category.querySelectorAll('[class*="listaProdutos_itemInlineDiv"]')];
      for (const card of cards) {
        if (window.__CARDAPIO_STOP__) return;
        current++;
        const title = this.text(card.querySelector('h3'));
        if (!title) continue;
        const price = this.price(card.querySelector('[class*="ItemInline_preco"]'));
        const descricao = this.text(card.querySelector('[class*="ItemInline_desc"] p'));
        const imgSrc = await this.resolveCardImage(card, title);
        let complementsDict = [];
        this.closeModal();
        const trigger = card.querySelector('a[class*="ItemInline_itemProdInline"]') || card.querySelector('a');
        if (trigger) {
          try {
            trigger.click();
            const modal = await this.waitFor('[class*="produtoModal_Modal"]', 1200);
            if (modal) complementsDict = this.parseGroups(modal);
            else missingDetails++;
          } catch (e) { missingDetails++; }
          finally { this.closeModal(); }
        } else missingDetails++;
        productsCategory.push({title,price,imgSrc,descricao,complementsDict});
        if (current === 1 || current % 5 === 0 || current === total) this.status(`Jotajá: ${current}/${total} produtos processados`,current,total);
        await this.sleep(70);
      }
      if (productsCategory.length) this.scrapedData.push({categoryName,productsCategory});
    }
    const noImages = this.scrapedData.flatMap(c => c.productsCategory).filter(p => !p.imgSrc).length;
    if (noImages) this.avisos.push({motivo:`Jotajá: ${noImages} produto(s) sem imagem original encontrada no card; confira as fotos no CSV.`});
    if (missingDetails) this.avisos.push({motivo:`Jotajá: ${missingDetails} produto(s) sem detalhes abertos; nomes, descrições, preços e imagens do catálogo foram mantidos, mas os complementos desses produtos não puderam ser confirmados.`});
  }
}
window.scrapyJotaja = scrapyJotaja;
