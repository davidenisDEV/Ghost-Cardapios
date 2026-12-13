class ScrapyGoomer {
  constructor() {
    this.scrapedData = [];
    this.avisos = [];
    this.stats = {
      produtos: 0,
      produtosComImagem: 0,
      produtosComComplementos: 0,
      gruposComplementos: 0,
      opcoesComplementos: 0,
      produtosVerificadosComplementos: 0,
      produtosSemComplementos: 0,
      produtosComSinaisComplementosNaoMaterializados: 0,
      imagensRecuperadasDoCard: 0,
      categoriasEsperadas: 0,
      produtosEsperados: 0,
      coberturaPercentual: 0
    };
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  clean(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  text(element) {
    return this.clean(element?.innerText || element?.textContent || "");
  }

  unique(elements = []) {
    return Array.from(new Set(Array.from(elements || []).filter(Boolean)));
  }

  first(root, selectors = []) {
    if (!root) return null;
    for (const selector of selectors) {
      try {
        const found = root.querySelector(selector);
        if (found) return found;
      } catch (_) {}
    }
    return null;
  }

  all(root, selectors = []) {
    if (!root) return [];
    const found = [];
    for (const selector of selectors) {
      try {
        found.push(...root.querySelectorAll(selector));
      } catch (_) {}
    }
    return this.unique(found);
  }

  async waitFor(getter, timeoutMs = 5000, intervalMs = 120) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (window.__CARDAPIO_STOP__) return null;
      try {
        const value = getter();
        if (value) return value;
      } catch (_) {}
      await this.sleep(intervalMs);
    }
    return null;
  }

  price(value) {
    const text = this.clean(value);
    if (!text) return "0";
    const matches = text.match(/(?:R\$\s*)?(-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|-?\d+(?:[.,]\d{1,2})?)/gi);
    if (!matches?.length) return "0";
    let raw = matches[matches.length - 1].replace(/R\$\s*/i, "").trim();
    if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
    const number = Number(raw);
    if (!Number.isFinite(number)) return "0";
    return number.toFixed(2).replace(".", ",");
  }

  hasMoney(value) {
    return /R\$\s*\d|\+\s*R\$\s*\d/i.test(String(value || ""));
  }

  async checkRepetition(complementExpandable) {
    const buttons = this.all(complementExpandable, ["button", '[role="button"]']);
    const hasQuantityControls = buttons.some(button => {
      const txt = this.text(button).toLowerCase();
      const aria = this.clean(button.getAttribute?.("aria-label")).toLowerCase();
      return /^(?:\+|−|-)$/i.test(txt) || /adicionar|remover|aumentar|diminuir|quantidade/.test(aria);
    });
    return hasQuantityControls ? "com repeticao" : "sem repeticao";
  }

  async processTypeComplement(typeComplement, complementExpandable, complementName) {
    const complement = this.clean(typeComplement);
    const complementNameClean = this.clean(complementName);
    const full = this.clean(`${complementNameClean} ${complement} ${this.text(complementExpandable)}`);
    const lower = full.toLowerCase();
    const repetition = await this.checkRepetition(complementExpandable);

    let minQtd = 0;
    let maxQtd = 0;

    let match = lower.match(/(?:escolha|selecione)(?:\s+de)?\s+(\d+)\s+(?:at[eé]|a)\s+(\d+)\s+op[cç][aã]o(?:es)?/i);
    if (match) {
      minQtd = Number(match[1]) || 0;
      maxQtd = Number(match[2]) || 0;
    }

    if (!maxQtd) {
      match = lower.match(/(?:escolha|selecione)\s+at[eé]\s+(\d+)\s+op[cç][aã]o(?:es)?/i);
      if (match) {
        minQtd = 0;
        maxQtd = Number(match[1]) || 0;
      }
    }

    if (!maxQtd) {
      match = lower.match(/(?:escolha|selecione)\s+(\d+)\s+op[cç][aã]o(?:es)?/i);
      if (match) {
        minQtd = Number(match[1]) || 0;
        maxQtd = Number(match[1]) || 0;
      }
    }

    if (!maxQtd) {
      match = lower.match(/(?:de|entre)\s+(\d+)\s+(?:at[eé]|a)\s+(\d+)/i);
      if (match) {
        minQtd = Number(match[1]) || 0;
        maxQtd = Number(match[2]) || 0;
      }
    }

    if (!maxQtd) {
      match = lower.match(/(?:no\s+m[ií]nimo|min(?:imo|ima)?)\s+(\d+).{0,40}(?:no\s+m[aá]ximo|max(?:imo|ima)?)\s+(\d+)/i);
      if (match) {
        minQtd = Number(match[1]) || 0;
        maxQtd = Number(match[2]) || 0;
      }
    }

    const minMatch = lower.match(/m[ií]n(?:imo|ima)?\s*[:\-]?\s*(\d+)/i);
    const maxMatch = lower.match(/m[aá]x(?:imo|ima)?\s*[:\-]?\s*(\d+)/i);
    if (minMatch) minQtd = Number(minMatch[1]) || minQtd;
    if (maxMatch) maxQtd = Number(maxMatch[1]) || maxQtd;

    if (/obrigat[oó]ri[oa]/i.test(lower) && minQtd < 1) minQtd = 1;

    // Algumas builds do Goomer mantêm as regras somente em atributos/dataset.
    const ruleNodes = [complementExpandable, ...this.all(complementExpandable, [
      '[data-min]', '[data-max]', '[data-minimum]', '[data-maximum]',
      '[data-min-selections]', '[data-max-selections]', '[aria-required="true"]'
    ])];
    for (const node of ruleNodes) {
      const ds = node?.dataset || {};
      const minAttr = node?.getAttribute?.('data-min') || node?.getAttribute?.('data-minimum') || node?.getAttribute?.('data-min-selections') || ds.min || ds.minimum || ds.minSelections;
      const maxAttr = node?.getAttribute?.('data-max') || node?.getAttribute?.('data-maximum') || node?.getAttribute?.('data-max-selections') || ds.max || ds.maximum || ds.maxSelections;
      if (minAttr !== null && minAttr !== undefined && /^\d+$/.test(String(minAttr))) minQtd = Number(minAttr);
      if (maxAttr !== null && maxAttr !== undefined && /^\d+$/.test(String(maxAttr))) maxQtd = Number(maxAttr);
      if (node?.getAttribute?.('aria-required') === 'true' && minQtd < 1) minQtd = 1;
    }

    const controls = this.all(complementExpandable, [
      'input[type="radio"]',
      '[role="radio"]',
      'input[type="checkbox"]',
      '[role="checkbox"]'
    ]);
    const hasRadio = controls.some(el => el.matches?.('input[type="radio"], [role="radio"]'));
    if (!maxQtd && hasRadio) maxQtd = 1;
    if (!maxQtd) maxQtd = Math.max(minQtd, 1);

    let type = "";
    if (maxQtd === 1) {
      type = "Apenas uma opcao";
    } else {
      type = `Mais de uma opcao ${repetition}`;
    }

    return [type, minQtd, maxQtd];
  }


  isVisibleElement(node) {
    if (!node || !node.isConnected) return false;
    try {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || 1) === 0) return false;
      return node.getClientRects().length > 0;
    } catch (_) {
      return true;
    }
  }

  normalizeKey(value) {
    return this.clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  getCategoryName(categoryDiv) {
    const heading = this.first(categoryDiv, [':scope > h2', ':scope > h3', '[data-testid*="category-title"]', 'h2', 'h3']);
    return heading ? this.text(heading) : "";
  }

  getCardTitle(card) {
    if (!card) return "";
    const titleNode = this.first(card, [
      '[data-testid*="product-title"]',
      '[data-test*="product-title"]',
      'h3',
      'h4',
      'strong'
    ]);
    if (titleNode) {
      const direct = this.text(titleNode);
      if (direct && !this.hasMoney(direct)) return direct;
    }

    const lines = String(card.innerText || card.textContent || "")
      .split(/\n+/)
      .map(line => this.clean(line))
      .filter(Boolean);
    return lines.find(line => {
      if (line.length > 180 || this.hasMoney(line)) return false;
      if (/^(?:a partir de|indispon[ií]vel|esgotado|novo)$/i.test(line)) return false;
      return /[A-Za-zÀ-ÿ]/.test(line);
    }) || "";
  }

  getCardImageSrc(card) {
    if (!card) return "";
    const images = this.all(card, ['img[src]', 'img[data-src]', 'img[srcset]']);
    for (const img of images) {
      const srcset = this.clean(img?.getAttribute?.('srcset') || "");
      const srcsetLast = srcset ? this.clean(srcset.split(',').pop()?.trim().split(/\s+/)[0] || "") : "";
      const candidates = [
        img?.currentSrc,
        img?.src,
        img?.getAttribute?.('src'),
        img?.getAttribute?.('data-src'),
        srcsetLast
      ].map(value => this.clean(value)).filter(Boolean);
      for (const candidate of candidates) {
        if (/^(?:data:|blob:)/i.test(candidate)) continue;
        try {
          return new URL(candidate, location.href).href;
        } catch (_) {
          if (/^https?:\/\//i.test(candidate)) return candidate;
        }
      }
    }
    return "";
  }

  getCardImageKey(card) {
    const src = this.getCardImageSrc(card);
    if (!src) return "";
    try {
      const url = new URL(src, location.href);
      return `${url.origin}${url.pathname}`.toLowerCase();
    } catch (_) {
      return src.split(/[?#]/)[0].toLowerCase();
    }
  }

  getCardStableId(card) {
    if (!card) return "";
    const attrs = ['data-product-id', 'data-item-id', 'data-id', 'id'];
    for (const attr of attrs) {
      const value = this.clean(card.getAttribute?.(attr));
      if (value && !/^sc-/i.test(value)) return `${attr}:${value}`;
    }
    const link = card.matches?.('a[href]') ? card : this.first(card, ['a[href]']);
    const href = this.clean(link?.getAttribute?.('href'));
    if (href && !/^#|^javascript:/i.test(href)) return `href:${href}`;
    return "";
  }

  getCardDescriptor(card, index = 0) {
    const title = this.getCardTitle(card);
    const price = this.price(this.text(card));
    const imageSrc = this.getCardImageSrc(card);
    const imageKey = this.getCardImageKey(card);
    const stableId = this.getCardStableId(card);
    const textKey = this.normalizeKey(this.text(card)).slice(0, 260);
    const key = stableId
      ? stableId.toLowerCase()
      : [this.normalizeKey(title), price, imageKey, textKey].filter(Boolean).join('|');
    return { key: key || `index:${index}`, title, price, imageKey, imageSrc, index };
  }

  dedupeProductCards(cards = []) {
    const candidates = this.unique(cards)
      .filter(card => this.isVisibleElement(card))
      .filter(card => {
        const title = this.getCardTitle(card);
        const text = this.text(card);
        return Boolean(title) && (this.hasMoney(text) || this.first(card, ['img[src]', 'img[data-src]']));
      });

    // Se o mesmo componente aparecer aninhado, o contêiner externo é o card
    // clicável esperado. Depois deduplicamos clones responsivos pelo conteúdo.
    const outermost = candidates.filter(card => !candidates.some(other => other !== card && other.contains(card)));
    const seen = new Set();
    const result = [];
    outermost.forEach((card, index) => {
      const descriptor = this.getCardDescriptor(card, index);
      if (seen.has(descriptor.key)) return;
      seen.add(descriptor.key);
      result.push(card);
    });
    return result;
  }

  getModalTitle(productModal) {
    const titleElement = this.first(productModal, [
      '[class*="sc-1w3vq2h-6"]',
      '[data-testid*="product-title"]',
      '[data-test*="product-title"]',
      'h1',
      'h2'
    ]);
    return titleElement ? this.text(titleElement) : "";
  }

  titlesMatch(expected, actual) {
    const a = this.normalizeKey(expected);
    const b = this.normalizeKey(actual);
    if (!a || !b) return false;
    if (a === b) return true;
    return a.length >= 5 && b.length >= 5 && (a.includes(b) || b.includes(a));
  }

  getModalImageSrc(productModal, productTitle = "") {
    if (!productModal?.querySelectorAll) return "";
    const titleKey = this.normalizeKey(productTitle);
    const candidates = Array.from(productModal.querySelectorAll('img[src], img[data-src], img[srcset]'))
      .map(img => {
        const srcset = this.clean(img.getAttribute?.('srcset') || "");
        const srcsetLast = srcset ? this.clean(srcset.split(',').pop()?.trim().split(/\s+/)[0] || "") : "";
        const src = this.clean(img.currentSrc || img.src || img.getAttribute?.('src') || img.getAttribute?.('data-src') || srcsetLast || "");
        const meta = this.normalizeKey(`${img.alt || ""} ${img.getAttribute?.('aria-label') || ""}`);
        let score = 0;
        if (!src || /^(?:data:|blob:)/i.test(src)) score -= 100;
        if (/logo|icon|avatar|close|fechar|favicon|assets\//i.test(`${img.alt || ""} ${src}`)) score -= 20;
        if (/\/webmenu\/.*\/product\/.*\/picture\//i.test(src)) score += 12;
        if (/\/picture\/large\//i.test(src)) score += 4;
        if (titleKey && meta && (meta.includes(titleKey) || titleKey.includes(meta))) score += 8;
        if (Number(img.naturalWidth || 0) >= 120 || Number(img.width || 0) >= 120) score += 2;
        return { src, score };
      })
      .filter(item => item.src && item.score > -50)
      .sort((a, b) => b.score - a.score);

    if (!candidates.length) return "";
    try { return new URL(candidates[0].src, location.href).href; }
    catch (_) { return candidates[0].src; }
  }

  getCategorySnapshot() {
    const categoryDivs = this.getCategoryDivs();
    const nameSeen = new Map();
    return categoryDivs.map((categoryDiv, categoryIndex) => {
      const name = this.getCategoryName(categoryDiv) || `Categoria ${categoryIndex + 1}`;
      const nameKey = this.normalizeKey(name);
      const occurrence = nameSeen.get(nameKey) || 0;
      nameSeen.set(nameKey, occurrence + 1);
      const cards = this.getProductCards(categoryDiv);
      const products = cards.map((card, productIndex) => this.getCardDescriptor(card, productIndex));
      return { name, nameKey, occurrence, categoryIndex, products };
    }).filter(category => category.products.length > 0);
  }

  resolveCategory(categorySpec) {
    const categories = this.getCategoryDivs();
    const matches = categories.filter(category => this.normalizeKey(this.getCategoryName(category)) === categorySpec.nameKey);
    return matches[categorySpec.occurrence] || matches[0] || categories[categorySpec.categoryIndex] || null;
  }

  resolveProductCard(categoryDiv, productSpec) {
    const cards = this.getProductCards(categoryDiv);
    if (!cards.length) return null;

    let match = cards.find((card, index) => this.getCardDescriptor(card, index).key === productSpec.key);
    if (match) return match;

    if (productSpec.title) {
      match = cards.find(card => {
        const descriptor = this.getCardDescriptor(card);
        return this.titlesMatch(productSpec.title, descriptor.title) && (!productSpec.price || !descriptor.price || productSpec.price === descriptor.price);
      });
      if (match) return match;
    }

    if (productSpec.imageKey) {
      match = cards.find(card => this.getCardImageKey(card) === productSpec.imageKey);
      if (match) return match;
    }

    return cards[productSpec.index] || null;
  }

  async ensureModalClosed() {
    const modal = this.getProductModal();
    if (!modal) return true;
    await this.backPage(modal);
    return !this.getProductModal();
  }

  async openProduct(categorySpec, productSpec) {
    await this.ensureModalClosed();

    for (let attempt = 0; attempt < 2; attempt++) {
      const categoryDiv = this.resolveCategory(categorySpec);
      if (!categoryDiv) return null;
      const productCard = this.resolveProductCard(categoryDiv, productSpec);
      if (!productCard) return null;

      try { productCard.scrollIntoView({ block: "center", behavior: "auto" }); } catch (_) {}
      await this.sleep(180);

      try {
        productCard.click();
      } catch (_) {
        try { productCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); } catch (_) {}
      }

      const productModal = await this.waitFor(() => {
        const modal = this.getProductModal();
        if (!modal) return null;
        const modalTitle = this.getModalTitle(modal);
        if (!modalTitle) return null;
        if (productSpec.title && !this.titlesMatch(productSpec.title, modalTitle)) return null;
        return modal;
      }, 5000, 100);

      if (productModal) return productModal;

      // Pode existir um modal anterior em animação ou um clique ter caído em
      // um clone responsivo. Fecha qualquer modal ativo e resolve o card de novo.
      await this.ensureModalClosed();
      await this.sleep(160);
    }

    return null;
  }

  getCategoryDivs() {
    const strategies = [
      '.sc-1y3v27u-0.gmbkKJ',
      '[data-testid="category"]',
      '[data-testid*="category-section"]',
      '[data-test="category"]',
      '[data-test*="category-section"]',
      '.sc-1y3v27u-0'
    ];

    for (const selector of strategies) {
      let nodes = [];
      try { nodes = Array.from(document.querySelectorAll(selector)); } catch (_) {}
      nodes = this.unique(nodes).filter(node => this.isVisibleElement(node));
      if (!nodes.length) continue;

      const valid = nodes.filter(node => Boolean(this.getCategoryName(node)) && this.getProductCards(node).length > 0);
      if (!valid.length) continue;

      // Remove clones da mesma categoria (ex.: árvore responsiva duplicada),
      // preservando a instância com maior número de produtos únicos.
      const byName = new Map();
      for (const node of valid) {
        const key = this.normalizeKey(this.getCategoryName(node));
        const count = this.getProductCards(node).length;
        const previous = byName.get(key);
        if (!previous || count > previous.count) byName.set(key, { node, count });
      }
      return Array.from(byName.values()).map(entry => entry.node);
    }

    return [];
  }

  getProductCards(categoryDiv) {
    if (!categoryDiv) return [];

    const strategies = [
      '.sc-1wz8xa2-0.imeCrS',
      '[data-testid="product-card"]',
      '[data-testid*="product-card"]',
      '[data-test="product-card"]',
      '[data-test*="product-card"]',
      '.sc-1wz8xa2-0'
    ];

    for (const selector of strategies) {
      let cards = [];
      try { cards = Array.from(categoryDiv.querySelectorAll(selector)); } catch (_) {}
      const deduped = this.dedupeProductCards(cards);
      if (deduped.length) return deduped;
    }

    return [];
  }

  getVisibleProductCards() {
    const categories = this.getCategoryDivs();
    const cards = categories.flatMap(category => this.getProductCards(category));
    return this.dedupeProductCards(cards);
  }

  snapshotCatalogCoverage() {
    const categories = this.getCategorySnapshot();
    const expected = categories.reduce((sum, category) => sum + category.products.length, 0);
    this.stats.categoriasEsperadas = categories.length;
    this.stats.produtosEsperados = expected;
    this.catalogSnapshot = categories;
    return { categories, expected };
  }

  applyCoverageGuard() {
    const expected = Number(this.stats.produtosEsperados || 0);
    const extracted = Number(this.stats.produtos || 0);
    this.stats.coberturaPercentual = expected > 0 ? Math.round((extracted / expected) * 1000) / 10 : (extracted > 0 ? 100 : 0);

    if (expected > 0 && extracted < expected) {
      const missing = expected - extracted;
      const pct = this.stats.coberturaPercentual;
      const ratio = extracted / expected;
      const critical = expected >= 5 && ratio < 0.75;
      const catastrophic = expected >= 5 && ratio < 0.35;
      this.avisos.push({
        motivo: `Goomer: cobertura ${catastrophic ? 'MUITO CRÍTICA ' : (critical ? 'CRÍTICA ' : '')}do catálogo: ${extracted}/${expected} produto(s) únicos extraído(s) (${pct}%). ${missing} produto(s) detectado(s) não foram materializados.${catastrophic ? ' NÃO importe este CSV sem revisar a cobertura.' : ' Confira o CSV antes de importar.'}`
      });
    }
  }

  getProductModal() {
    const visible = node => {
      if (!node || !node.isConnected) return false;
      try {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || 1) === 0) return false;
        return node.getClientRects().length > 0;
      } catch (_) {
        return true;
      }
    };

    const direct = this.all(document, [
      '[role="dialog"]',
      '[aria-modal="true"]',
      '.sc-1w3vq2h-1.hEbbVX',
      '.sc-1w3vq2h-3.gMvdJK',
      '.sc-1w3vq2h-3.iohCBP',
      '.sc-1w3vq2h-3.fvkAsc',
      '.sc-1w3vq2h-3.hYEyHo',
      '.sc-1w3vq2h-3.hurwOm',
      '.sc-1w3vq2h-3.hsBHcI',
      '.sc-1w3vq2h-3.hddwMx',
      '.sc-1w3vq2h-3.erWdtt',
      '.sc-1w3vq2h-2.cfZjFc',
      '.sc-1w3vq2h-3.dqLeFt',
      '.sc-1w3vq2h-3.lgSYPP',
      '.sc-1w3vq2h-3.eLJHv',
      '.sc-1w3vq2h-3.hKWTvJ',
      '.sc-1w3vq2h-3.iqZEwy',
      '[class*="sc-1w3vq2h-1"]',
      '[class*="sc-1w3vq2h-2"]',
      '[class*="sc-1w3vq2h-3"]'
    ]).find(visible);
    if (direct) return direct;

    // Fallback restrito ao overlay/modal: nunca participa da descoberta de
    // categorias ou cards do catálogo.
    const candidates = Array.from(document.querySelectorAll("body > div, body > section"));
    return candidates.find(node => {
      if (!visible(node)) return false;
      const style = getComputedStyle(node);
      const txt = this.text(node);
      return (style.position === "fixed" || style.position === "absolute") && /R\$\s*\d/i.test(txt) && txt.length > 20;
    }) || null;
  }

  getComplementSearchRoots(productModal) {
    const roots = [];
    const push = node => {
      if (!node || roots.includes(node)) return;
      roots.push(node);
    };

    push(productModal);

    // O Goomer usa portals em algumas versões: cabeçalho/preço ficam no painel
    // identificado como modal, mas os opcionais podem ser montados em um irmão
    // ou num wrapper acima dele. Caminhamos somente pelos ancestrais imediatos.
    let ancestor = productModal?.parentElement || null;
    for (let depth = 0; ancestor && ancestor !== document.body && depth < 4; depth++) {
      push(ancestor);
      ancestor = ancestor.parentElement;
    }

    // Último fallback controlado: o documento é usado apenas para seletores de
    // complementos/controles, nunca para descobrir categorias ou produtos.
    push(document);
    return roots;
  }

  inspectComplementSignals(productModal, reactGroups = [], knownContainers = []) {
    const localRoots = this.getComplementSearchRoots(productModal).filter(root => root && root !== document);
    const knownSelectors = [
      '[class*="sc-17x8vpa-0"]',
      '[class*="sc-15b5d6c-0"]',
      '[data-testid*="option-group"]',
      '[data-testid*="complement"]',
      '[data-test*="option-group"]',
      '[data-test*="complement"]',
      'fieldset',
      '[role="group"]'
    ];
    const controlSelector = 'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]';

    const controls = this.unique(localRoots.flatMap(root => this.all(root, [controlSelector])))
      .filter(node => this.isVisibleElement(node));
    const knownNodes = this.unique([
      ...(knownContainers || []),
      ...localRoots.flatMap(root => this.all(root, knownSelectors))
    ]).filter(node => this.isVisibleElement(node) && this.complementGroupScore(node) > 0);

    const localText = localRoots.map(root => this.text(root)).join(' ');
    const hasRuleText = /(?:escolha|selecione).{0,45}(?:op[cç][aã]o(?:es)?|item|adicional)|obrigat[oó]ri[oa]|(?:m[ií]n(?:imo|ima)?|m[aá]x(?:imo|ima)?)\s*[:\-]?\s*\d+/i.test(localText);
    const reactCount = Array.isArray(reactGroups) ? reactGroups.length : 0;

    return {
      checked: true,
      hasSignals: reactCount > 0 || knownNodes.length > 0 || controls.length > 0 || hasRuleText,
      reactGroups: reactCount,
      knownContainers: knownNodes.length,
      controls: controls.length,
      hasRuleText
    };
  }

  isLegacyComplementContainer(node) {
    if (!node?.matches) return false;
    try {
      return node.matches(
        '[class*="sc-17x8vpa-0"], [class*="sc-15b5d6c-0"], ' +
        '[data-testid*="option-group"], [data-testid*="complement"], ' +
        '[data-test*="option-group"], [data-test*="complement"]'
      );
    } catch (_) {
      return false;
    }
  }

  complementGroupScore(node) {
    if (!node || !this.isVisibleElement(node)) return 0;
    const txt = this.text(node);
    if (!txt || txt.length > 6000) return 0;

    const hasRule = /(?:escolha|selecione|op[cç][aã]o(?:es)?|obrigat[oó]ri[oa]|m[ií]n(?:imo|ima)?|m[aá]x(?:imo|ima)?)/i.test(txt);
    const controls = node.querySelectorAll?.('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]') || [];
    const legacyOptions = node.querySelectorAll?.('[class*="sc-zh9q04-0"], [data-testid*="option-item"], [data-testid*="complement-item"]') || [];
    const labels = node.querySelectorAll?.('label') || [];
    const info = node.querySelector?.('.info, [class*="info"]');

    const pricedRows = Array.from(node.querySelectorAll?.('li, article, button, [role="button"], div') || []).filter(child => {
      if (child === node) return false;
      const childText = this.text(child);
      if (!childText || childText.length > 450 || !this.hasMoney(childText)) return false;
      return !Array.from(child.children || []).some(grandchild => this.hasMoney(this.text(grandchild)));
    });

    let score = 0;
    if (this.isLegacyComplementContainer(node)) score += 5;
    if (hasRule) score += 3;
    if (controls.length) score += 3;
    if (legacyOptions.length) score += 4;
    if (labels.length) score += 1;
    if (pricedRows.length) score += 2;
    if (info) score += 2;

    // Opcional simples pode não conter "Escolha"/"Selecione". Nos componentes
    // próprios do Goomer, um controle ou linha de opção é evidência suficiente.
    if (!hasRule && !this.isLegacyComplementContainer(node) && !controls.length && !legacyOptions.length) return 0;
    if (!controls.length && !legacyOptions.length && !pricedRows.length && !labels.length) return 0;
    return score;
  }

  getControlAnchoredComplementContainers(root) {
    if (!root?.querySelectorAll) return [];
    const controls = Array.from(root.querySelectorAll(
      'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]'
    ));

    const groups = [];
    for (const control of controls) {
      let node = control.closest?.('fieldset, [role="group"], [data-testid*="option-group"], [data-testid*="complement"], [data-test*="option-group"], [data-test*="complement"]') || null;
      if (node && this.complementGroupScore(node) > 0) {
        groups.push(node);
        continue;
      }

      node = control.parentElement;
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        if (node === document.body) break;
        const score = this.complementGroupScore(node);
        if (score >= 5) {
          groups.push(node);
          break;
        }
      }
    }
    return this.unique(groups);
  }

  getComplementContainers(productModal) {
    const candidates = [];
    const roots = this.getComplementSearchRoots(productModal);

    for (const root of roots) {
      if (!root?.querySelectorAll) continue;

      // Primeiro os componentes conhecidos do Goomer. O seletor usa apenas a
      // parte estável do styled-components, sem depender do hash visual final.
      candidates.push(...this.all(root, [
        '[class*="sc-17x8vpa-0"]',
        '[class*="sc-15b5d6c-0"]',
        '[data-testid*="option-group"]',
        '[data-testid*="complement"]',
        '[data-test*="option-group"]',
        '[data-test*="complement"]',
        'fieldset',
        '[role="group"]'
      ]));

      // Se a versão atual usar componentes diferentes, ancora a descoberta nos
      // controles reais de seleção e sobe até o menor contêiner coerente.
      candidates.push(...this.getControlAnchoredComplementContainers(root));
    }

    // Fallback semântico global, porém limitado a elementos visíveis que tenham
    // regra de seleção e opções interativas/precificadas. Isso recupera portals
    // sem voltar ao erro de usar divs genéricas no catálogo principal.
    for (const root of roots) {
      if (!root?.querySelectorAll) continue;
      const semantic = Array.from(root.querySelectorAll('section, fieldset, [role="group"], div'))
        .filter(node => {
          const txt = this.text(node);
          if (!txt || txt.length > 5000) return false;
          if (!/(?:escolha|selecione|obrigat[oó]ri[oa]|m[ií]n(?:imo|ima)?|m[aá]x(?:imo|ima)?)/i.test(txt)) return false;
          return this.complementGroupScore(node) >= 5;
        });
      candidates.push(...semantic);
    }

    let valid = this.unique(candidates)
      .filter(node => this.isVisibleElement(node))
      .filter(node => this.complementGroupScore(node) > 0);

    // Prefere o menor contêiner que representa cada grupo para impedir que um
    // wrapper de portal engula vários grupos e duplique opções.
    valid = valid.filter(node => !valid.some(other => {
      if (other === node || !node.contains?.(other)) return false;
      const nodeRule = this.extractRuleText(node);
      const otherRule = this.extractRuleText(other);
      const otherScore = this.complementGroupScore(other);
      if (otherScore < 5) return false;
      return Boolean(otherRule) || (!nodeRule && this.isLegacyComplementContainer(other)) || this.text(node).length > this.text(other).length * 1.35;
    }));

    return this.unique(valid);
  }

  async hydrateComplementArea(productModal) {
    let found = this.getComplementContainers(productModal);

    const expandClosedGroups = async groups => {
      let clicked = false;
      for (const group of groups) {
        if (this.getOptionRows(group).length) continue;
        const expander = this.first(group, [
          'button[aria-expanded="false"]',
          '[role="button"][aria-expanded="false"]',
          'summary'
        ]) || (() => {
          const parent = group.parentElement;
          if (!parent) return null;
          return this.first(parent, [
            'button[aria-expanded="false"]',
            '[role="button"][aria-expanded="false"]',
            'summary'
          ]);
        })();
        if (!expander) continue;
        try {
          expander.click();
          clicked = true;
        } catch (_) {}
      }
      if (clicked) await this.sleep(180);
      return clicked;
    };

    if (found.length) {
      const expanded = await expandClosedGroups(found);
      if (expanded) found = this.getComplementContainers(productModal);
      if (found.some(group => this.getOptionRows(group).length > 0)) return found;
    }

    // Algumas lojas carregam os opcionais somente depois que a área inferior do
    // modal entra no viewport. Rolamos apenas contêineres que realmente tenham
    // scroll interno e restauramos a posição em seguida.
    const scrollables = this.unique([
      productModal,
      ...(productModal?.querySelectorAll ? Array.from(productModal.querySelectorAll('div, section, main')) : [])
    ]).filter(node => {
      try {
        const style = getComputedStyle(node);
        return node.scrollHeight > node.clientHeight + 40 && /(auto|scroll)/i.test(style.overflowY || '');
      } catch (_) {
        return false;
      }
    }).slice(0, 3);

    const previous = scrollables.map(node => [node, node.scrollTop]);
    for (const node of scrollables) {
      try { node.scrollTop = node.scrollHeight; } catch (_) {}
    }

    await this.sleep(260);
    found = this.getComplementContainers(productModal);
    await expandClosedGroups(found);
    found = this.getComplementContainers(productModal);

    if (!found.length || !found.some(group => this.getOptionRows(group).length > 0)) {
      await this.sleep(220);
      found = this.getComplementContainers(productModal);
    }

    for (const [node, top] of previous) {
      try { node.scrollTop = top; } catch (_) {}
    }
    return found;
  }

  extractRuleText(group) {
    const legacy = this.first(group, [".info .tip", '[class*="info"] [class*="tip"]', '[class*="tip"]']);
    if (legacy && this.text(legacy)) return this.text(legacy);

    const lines = String(group?.innerText || group?.textContent || "")
      .split(/\n+/)
      .map(line => this.clean(line))
      .filter(Boolean);
    return lines.find(line => /(?:escolha|selecione|op[cç][aã]o(?:es)?|obrigat[oó]ri[oa]|m[ií]n(?:imo)?|m[aá]x(?:imo)?)/i.test(line)) || "";
  }

  extractGroupName(group, ruleText) {
    const legacy = this.first(group, [".info .title", '[class*="info"] [class*="title"]']);
    if (legacy && this.text(legacy)) return this.text(legacy);

    const heading = this.first(group, [":scope > h2", ":scope > h3", ":scope > h4", "legend", "h2", "h3", "h4", "strong"]);
    if (heading) {
      const value = this.text(heading);
      if (value && value !== ruleText && !this.hasMoney(value)) return value;
    }

    const lines = String(group?.innerText || group?.textContent || "")
      .split(/\n+/)
      .map(line => this.clean(line))
      .filter(Boolean);
    return lines.find(line => {
      if (line === ruleText || this.hasMoney(line)) return false;
      if (/^(?:escolha|selecione|obrigat|m[ií]n|m[aá]x)/i.test(line)) return false;
      if (/^[+\-−]\s*$/.test(line)) return false;
      return line.length <= 140;
    }) || "Complementos";
  }

  getOptionRows(group) {
    let rows = this.all(group, [
      '[class*="sc-zh9q04-0"]',
      '[data-testid*="option-item"]',
      '[data-testid*="complement-item"]',
      '[data-test*="option-item"]',
      '[data-test*="complement-item"]'
    ]);
    if (rows.length) return rows;

    const controls = this.all(group, [
      'input[type="radio"]',
      'input[type="checkbox"]',
      '[role="radio"]',
      '[role="checkbox"]'
    ]);

    if (controls.length) {
      rows = controls.map(control => {
        const labelled = control.closest("label");
        if (labelled) return labelled;
        let node = control.parentElement;
        while (node && node !== group) {
          const txt = this.text(node);
          if (txt && txt.length <= 500 && (this.hasMoney(txt) || node.querySelector("button, [role='button']"))) return node;
          node = node.parentElement;
        }
        return control.parentElement || control;
      });
      return this.unique(rows);
    }

    rows = Array.from(group.querySelectorAll("label, li, article, button, [role='button'], div"))
      .filter(node => {
        const txt = this.text(node);
        if (!txt || txt.length > 400) return false;
        if (/^(?:escolha|selecione|obrigat|m[ií]n|m[aá]x)/i.test(txt)) return false;
        if (/^(?:\+|−|-|adicionar|remover)$/i.test(txt)) return false;
        const interactive = node.matches?.("label, li, article, button, [role='button']") || Boolean(node.querySelector("button, [role='button'], input"));
        return this.hasMoney(txt) || interactive;
      });
    return rows.filter(node => !rows.some(other => other !== node && node.contains(other)));
  }

  extractOption(row, groupName, ruleText) {
    const titleElement = this.first(row, [
      '[class*="sc-zh9q04-5"]',
      '[data-testid*="option-name"]',
      ".title",
      "strong",
      "span"
    ]);
    const priceElement = this.first(row, [
      '[class*="sc-zh9q04-8"]',
      '[data-testid*="option-price"]',
      ".value"
    ]);

    let optionTitle = titleElement ? this.text(titleElement) : "";
    const rowText = this.text(row);
    const optionPriceText = priceElement ? this.text(priceElement) : rowText;

    if (!optionTitle || optionTitle === optionPriceText || this.hasMoney(optionTitle)) {
      optionTitle = rowText
        .replace(/\+?\s*R\$\s*-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?/gi, " ")
        .replace(/\b\d+[.,]\d{1,2}\b/g, match => this.hasMoney(rowText) ? " " : match)
        .replace(/[+−]\s*$/g, " ");
      optionTitle = this.clean(optionTitle);
    }

    if (groupName && optionTitle === groupName) optionTitle = "";
    else if (groupName && optionTitle.startsWith(groupName)) optionTitle = this.clean(optionTitle.slice(groupName.length));
    if (ruleText && optionTitle === ruleText) optionTitle = "";
    else if (ruleText && optionTitle.startsWith(ruleText)) optionTitle = this.clean(optionTitle.slice(ruleText.length));
    optionTitle = optionTitle.replace(/^(?:selecionar|adicionar)\s+/i, "").trim();

    // Evita que botões de quantidade virem opções.
    if (!optionTitle || /^[+\-−\d\s]+$/.test(optionTitle)) return null;

    const img = this.first(row, ["img[src]"]);
    const optionDescription = optionTitle.includes("-") ? this.clean(optionTitle.split("-").slice(1).join("-")) : "";

    return {
      optionTitle,
      optionPrice: this.price(optionPriceText),
      optionDescription,
      optionImg: img?.src || ""
    };
  }

  async readReactBridgeComplements(productTitle) {
    try {
      document.dispatchEvent(new Event("HERMES_GOOMER_INSPECT"));
      await this.sleep(40);
      const carrier = document.getElementById("__hermes_goomer_react_dump__");
      if (!carrier?.textContent) return [];
      const parsed = JSON.parse(carrier.textContent);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(group => {
        if (!group || !this.clean(group.nameComplement)) return false;
        if (!Array.isArray(group.options) || !group.options.length) return false;
        return group.options.every(option => this.clean(option?.optionTitle));
      }).slice(0, 40);
    } catch (error) {
      console.warn("Hermes Goomer: React complement bridge falhou", productTitle, error);
      return [];
    }
  }

  async extractComplements(productModal, productTitle) {
    const groups = [];
    const seen = new Set();
    const containers = await this.hydrateComplementArea(productModal);
    console.log("Hermes Goomer: complement scan", {
      produto: productTitle,
      gruposCandidatos: containers.length,
      opcoesCandidatas: containers.map(group => this.getOptionRows(group).length)
    });

    for (const group of containers) {
      const ruleText = this.extractRuleText(group);
      const groupName = this.extractGroupName(group, ruleText);
      const optionRows = this.getOptionRows(group);
      const options = [];
      const optionSeen = new Set();

      for (const row of optionRows) {
        const option = this.extractOption(row, groupName, ruleText);
        if (!option) continue;
        const key = `${option.optionTitle.toLowerCase()}|${option.optionPrice}`;
        if (optionSeen.has(key)) continue;
        optionSeen.add(key);
        options.push(option);
      }

      if (!options.length) continue;

      const [typeComplement, minQtd, maxQtd] = await this.processTypeComplement(ruleText, group, groupName);
      const signature = `${this.normalizeKey(groupName)}|${minQtd}|${maxQtd}|${options.map(o => `${this.normalizeKey(o.optionTitle)}:${o.optionPrice}`).join(";")}`;
      if (seen.has(signature)) continue;
      seen.add(signature);

      groups.push({
        nameComplement: groupName,
        typeComplement,
        minQtd,
        maxQtd,
        options
      });
    }

    const reactGroups = await this.readReactBridgeComplements(productTitle);
    for (const reactGroup of reactGroups) {
      const options = Array.isArray(reactGroup.options) ? reactGroup.options : [];
      const signature = `${this.normalizeKey(reactGroup.nameComplement)}|${Number(reactGroup.minQtd || 0)}|${Number(reactGroup.maxQtd || 0)}|${options.map(o => `${this.normalizeKey(o.optionTitle)}:${o.optionPrice || "0"}`).join(";")}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      groups.push(reactGroup);
    }

    if (reactGroups.length) {
      console.log("Hermes Goomer: React fallback", { produto: productTitle, grupos: reactGroups.length });
    }

    const verification = this.inspectComplementSignals(productModal, reactGroups, containers);
    this.lastComplementVerification = {
      produto: productTitle,
      ...verification,
      groupsMaterialized: groups.length
    };

    console.log("Hermes Goomer: complement verification", this.lastComplementVerification);

    if (!groups.length && verification.hasSignals) {
      this.avisos.push({
        produto: productTitle,
        motivo: "o Goomer exibiu indícios de complementos, mas nenhum grupo pôde ser materializado"
      });
    }

    return groups;
  }

  async clickProductCards() {
    console.log("Hermes Goomer 0.8.116: iniciando varredura por identidade...");
    await this.sleep(500);

    const catalogSnapshot = this.snapshotCatalogCoverage();
    const categorySpecs = catalogSnapshot.categories;

    if (!categorySpecs.length) {
      throw new Error("Goomer: a estrutura de categorias não foi reconhecida com segurança. A extração foi interrompida para não gerar um catálogo incorreto.");
    }

    if (!catalogSnapshot.expected) {
      throw new Error("Goomer: categorias foram reconhecidas, mas nenhum card de produto único foi encontrado. A extração foi interrompida.");
    }

    console.log("Hermes Goomer: snapshot inicial", {
      categorias: categorySpecs.length,
      produtosUnicosEsperados: catalogSnapshot.expected,
      resumo: categorySpecs.map(category => ({ categoria: category.name, produtos: category.products.length }))
    });

    const processedSpecKeys = new Set();
    const emittedProducts = new Set();

    for (const categorySpec of categorySpecs) {
      if (window.__CARDAPIO_STOP__) break;
      const productData = [];

      for (const productSpec of categorySpec.products) {
        if (window.__CARDAPIO_STOP__) break;

        const specKey = `${categorySpec.nameKey}|${categorySpec.occurrence}|${productSpec.key}`;
        if (processedSpecKeys.has(specKey)) continue;
        processedSpecKeys.add(specKey);

        const productModal = await this.openProduct(categorySpec, productSpec);
        if (!productModal) {
          this.avisos.push({
            produto: productSpec.title || `Produto ${productSpec.index + 1}`,
            motivo: `Goomer: não foi possível abrir um modal correspondente ao card da categoria ${categorySpec.name}. O item foi ignorado para evitar duplicar o produto anterior.`
          });
          continue;
        }

        // O wrapper pode aparecer antes de descrição e complementos terminarem
        // de hidratar. Só lemos o conteúdo após o título já corresponder ao card.
        await this.sleep(260);

        const showMore = Array.from(productModal.querySelectorAll("button, .show-more-less-clickable, [role='button']"))
          .find(el => /ver mais|mostrar mais/i.test(this.text(el)) || el.matches?.(".show-more-less-clickable"));
        if (showMore) {
          try { showMore.click(); } catch (_) {}
          await this.sleep(90);
        }

        const productTitle = this.getModalTitle(productModal) || productSpec.title || `Produto ${productSpec.index + 1}`;
        if (productSpec.title && !this.titlesMatch(productSpec.title, productTitle)) {
          this.avisos.push({
            produto: productSpec.title,
            motivo: `Goomer: o modal aberto retornou "${productTitle}" em vez do card esperado. O item foi ignorado para impedir duplicação.`
          });
          await this.backPage(productModal);
          continue;
        }

        const priceElement = this.first(productModal, [
          '[class*="sc-1w3vq2h-8"]',
          '[data-testid*="product-price"]',
          '[data-test*="product-price"]'
        ]) || Array.from(productModal.querySelectorAll("span, p, div")).find(el => /^\s*(?:a partir de\s*)?R\$\s*\d/i.test(this.text(el)));

        const descriptionElement = this.first(productModal, [
          '[class*="sc-1mx5617-0"].content-css',
          '[class*="sc-1mx5617-0"]',
          '[data-testid*="product-description"]',
          '[data-test*="product-description"]',
          ".content-css"
        ]);

        const modalImageSrc = this.getModalImageSrc(productModal, productTitle);
        const cardImageSrc = this.clean(productSpec.imageSrc || "");

        const productPrice = this.price(priceElement ? this.text(priceElement) : productSpec.price || this.text(productModal));
        const imgSrc = modalImageSrc || cardImageSrc || "";
        if (!modalImageSrc && cardImageSrc) this.stats.imagensRecuperadasDoCard += 1;
        const productDescricao = descriptionElement ? this.text(descriptionElement).replace(/\s*Ver menos\s*$/i, "").trim() : "";
        const complementsDict = await this.extractComplements(productModal, productTitle);
        const complementVerification = this.lastComplementVerification || { checked: true, hasSignals: false, groupsMaterialized: complementsDict.length };
        this.stats.produtosVerificadosComplementos += 1;
        if (!complementsDict.length) this.stats.produtosSemComplementos += 1;
        if (!complementsDict.length && complementVerification.hasSignals) this.stats.produtosComSinaisComplementosNaoMaterializados += 1;

        // Última barreira contra modal reaproveitado/clones responsivos: a mesma
        // categoria não pode emitir o mesmo produto físico várias vezes.
        const emissionKey = [
          categorySpec.nameKey,
          this.normalizeKey(productTitle),
          productPrice,
          productSpec.imageKey || productSpec.key
        ].join('|');

        if (emittedProducts.has(emissionKey)) {
          this.avisos.push({
            produto: productTitle,
            motivo: "Goomer: ocorrência duplicada descartada durante a varredura do catálogo."
          });
          await this.backPage(productModal);
          continue;
        }
        emittedProducts.add(emissionKey);

        productData.push({
          title: productTitle,
          price: productPrice,
          imgSrc,
          descricao: productDescricao,
          complementsDict
        });

        this.stats.produtos += 1;
        if (imgSrc) this.stats.produtosComImagem += 1;
        if (complementsDict.length) this.stats.produtosComComplementos += 1;
        this.stats.gruposComplementos += complementsDict.length;
        this.stats.opcoesComplementos += complementsDict.reduce((sum, group) => sum + (group.options?.length || 0), 0);

        console.log("Hermes Goomer: produto confirmado", {
          categoria: categorySpec.name,
          esperado: productSpec.title,
          produto: productTitle,
          preco: productPrice,
          imagem: Boolean(imgSrc),
          complementos: complementsDict.length
        });

        await this.backPage(productModal);
      }

      if (productData.length) {
        this.scrapedData.push({
          categoryName: categorySpec.name,
          productsCategory: productData
        });
      }
    }

    this.applyCoverageGuard();

    if (this.stats.produtos > 0 && this.stats.produtosComImagem === 0) {
      this.avisos.push({ motivo: "Goomer: nenhum produto teve imagem detectada; o layout de imagens pode ter mudado" });
    }

    console.log("Hermes Goomer: verificação de complementos concluída", {
      produtosVerificados: this.stats.produtosVerificadosComplementos,
      produtosComComplementos: this.stats.produtosComComplementos,
      produtosSemComplementos: this.stats.produtosSemComplementos,
      sinaisNaoMaterializados: this.stats.produtosComSinaisComplementosNaoMaterializados
    });
    console.log("Hermes Goomer 0.8.116: resumo", this.stats);
  }

  async backPage(productModal = null) {
    const modal = productModal || this.getProductModal();
    if (!modal) {
      await this.sleep(120);
      return;
    }

    const selectors = [
      '.sc-11hhm4r-2.gUdOQQ',
      '[class*="sc-11hhm4r-2"]',
      'button[aria-label*="voltar" i]',
      'button[aria-label*="fechar" i]',
      '[role="button"][aria-label*="voltar" i]',
      '[role="button"][aria-label*="fechar" i]'
    ];

    let back = this.first(modal, selectors) || this.first(document, selectors);
    if (!back) {
      const scopes = [modal, document];
      for (const scope of scopes) {
        back = Array.from(scope.querySelectorAll("button, [role='button']")).find(el => {
          const txt = this.text(el);
          const aria = this.clean(el.getAttribute?.('aria-label'));
          return /^(?:×|x|fechar|voltar)$/i.test(txt) || /fechar|voltar/i.test(aria);
        }) || null;
        if (back) break;
      }
    }

    if (back) {
      try { back.click(); } catch (_) {}
    }

    let closed = await this.waitFor(() => !this.isVisibleElement(modal), 2200, 80);
    if (!closed) {
      try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); } catch (_) {}
      closed = await this.waitFor(() => !this.isVisibleElement(modal), 1400, 80);
    }

    // Não usamos !getProductModal() como única condição, pois o Goomer pode
    // manter o wrapper montado/reutilizá-lo entre produtos.
    await this.waitFor(() => this.getCategoryDivs().length > 0, 2200, 100);
    await this.sleep(180);
  }
}

window.ScrapyGoomer = typeof ScrapyGoomer !== "undefined" ? ScrapyGoomer : window.ScrapyGoomer;
