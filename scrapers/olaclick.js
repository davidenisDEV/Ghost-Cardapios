(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "olaclick";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value);
    return String(value ?? "").replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function notify(message, current = 0, total = 0) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message,
        current,
        total
      });
    } catch (_) {}
  }

  function stripAccents(value) {
    return clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function numberFrom(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    let text = clean(value).replace(/R\$/gi, "").replace(/\s/g, "");
    const match = text.match(/-?[\d.,]+/);
    if (!match) return null;
    text = match[0];
    if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(text)) text = text.replace(/\./g, "");
    const valueNum = Number(text);
    return Number.isFinite(valueNum) ? valueNum : null;
  }

  function money(value, fallback = "") {
    const n = numberFrom(value);
    return n == null ? fallback : n.toFixed(2).replace(".", ",");
  }

  function slugFile(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
  }

  function normalizeImage(raw) {
    let value = clean(raw);
    if (!value || /placeholder|no[-_ ]?image|free-company-alert/i.test(value)) return "";
    try { value = new URL(value, location.href).href; } catch (_) {}

    // A grade usa thumbnails 150px em webp. O mesmo asset existe na OlaClick
    // em 800px/jpg e é muito mais adequado para o importável.
    try {
      const parsed = new URL(value);
      if (/assets\.olaclick\.app$/i.test(parsed.hostname) && /\/companies\/products\/images\/150\//i.test(parsed.pathname)) {
        parsed.pathname = parsed.pathname
          .replace(/\/companies\/products\/images\/150\//i, "/companies/products/images/800/")
          .replace(/\.webp$/i, ".jpg");
        value = parsed.href;
      }
    } catch (_) {}
    return value;
  }

  function platformDetected() {
    const host = String(location.hostname || "").toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      host.endsWith(".ola.click") || host === "ola.click" ||
      host.endsWith(".olaclick.net") || host === "olaclick.net" ||
      html.includes("api.olaclick.app") ||
      document.querySelector('meta[name="keywords"][content*="olaClick" i]')
    );
  }

  function storeName() {
    const candidates = [
      document.querySelector('.company-info__primary--name-options__name--title')?.textContent,
      document.querySelector('meta[property="og:site_name"]')?.content,
      document.querySelector('meta[property="og:title"]')?.content,
      document.querySelector("h1")?.textContent,
      document.title
    ];
    for (const candidate of candidates) {
      const value = clean(candidate)
        .replace(/\s*-\s*(?:Peça Online|Cardápio digital|Pedir aqui).*$/i, "")
        .replace(/\s*[|–—]\s*.*$/i, "");
      if (value) return value;
    }
    return clean(location.hostname.split(".")[0]) || "olaclick";
  }

  function parseNuxtRoot(doc) {
    const script = doc.querySelector('#__NUXT_DATA__, script[data-nuxt-data="nuxt-app"]');
    if (!script?.textContent) return null;
    try {
      const root = JSON.parse(script.textContent);
      return Array.isArray(root) ? root : null;
    } catch (_) {
      return null;
    }
  }

  function nuxtValue(root, ref) {
    if (!root) return ref;
    if (typeof ref !== "number" || !Number.isInteger(ref) || ref < 0 || ref >= root.length) return ref;
    let value = root[ref];
    let guard = 0;
    while (Array.isArray(value) && value.length >= 2 &&
      ["Ref", "ShallowRef", "Reactive", "ShallowReactive"].includes(value[0]) && guard < 8) {
      value = root[value[1]];
      guard += 1;
    }
    if (Array.isArray(value) && value[0] === "EmptyRef") return null;
    return value;
  }

  function nuxtArray(root, ref) {
    const value = nuxtValue(root, ref);
    if (!Array.isArray(value)) return [];
    if (value.length && typeof value[0] === "string" && ["Set", "Map"].includes(value[0])) return value.slice(1);
    return value;
  }

  function nuxtObject(root, ref) {
    const value = nuxtValue(root, ref);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }

  function catalogFromNuxt(doc) {
    const root = parseNuxtRoot(doc);
    if (!root) return [];

    const productsState = root.find(item =>
      item && typeof item === "object" && !Array.isArray(item) &&
      Object.prototype.hasOwnProperty.call(item, "originalProductsCategories") &&
      Object.prototype.hasOwnProperty.call(item, "productsCategories")
    );
    if (!productsState) return [];

    const categoryRefs = nuxtArray(root, productsState.originalProductsCategories);
    const categories = [];

    for (const categoryRef of categoryRefs) {
      const categoryObj = nuxtObject(root, categoryRef);
      if (!categoryObj) continue;
      const categoryName = clean(nuxtValue(root, categoryObj.name));
      if (!categoryName || /procurar resultados/i.test(categoryName)) continue;
      const categorySlug = clean(nuxtValue(root, categoryObj.slug));
      const products = [];

      for (const productRef of nuxtArray(root, categoryObj.products)) {
        const productObj = nuxtObject(root, productRef);
        if (!productObj) continue;
        const visible = nuxtValue(root, productObj.visible);
        if (visible === false) continue;

        const name = clean(nuxtValue(root, productObj.name));
        if (!name) continue;
        const id = clean(nuxtValue(root, productObj.id));
        const slug = clean(nuxtValue(root, productObj.slug));
        const productCategorySlug = clean(nuxtValue(root, productObj.category_slug)) || categorySlug;
        const description = clean(nuxtValue(root, productObj.description));
        const modifierCount = Number(nuxtValue(root, productObj.modifier_categories_count)) || 0;

        const images = [];
        for (const imageRef of nuxtArray(root, productObj.images)) {
          const imageObj = nuxtObject(root, imageRef);
          if (!imageObj) continue;
          const imageUrl = normalizeImage(nuxtValue(root, imageObj.image_url) || nuxtValue(root, imageObj.image));
          if (imageUrl) images.push(imageUrl);
        }

        const variants = [];
        for (const variantRef of nuxtArray(root, productObj.product_variants)) {
          const variantObj = nuxtObject(root, variantRef);
          if (!variantObj) continue;
          variants.push({
            id: clean(nuxtValue(root, variantObj.id)),
            name: clean(nuxtValue(root, variantObj.name)),
            price: numberFrom(nuxtValue(root, variantObj.price)),
            originalPrice: numberFrom(nuxtValue(root, variantObj.original_price)),
            stock: numberFrom(nuxtValue(root, variantObj.stock))
          });
        }

        let detailUrl = "";
        if (slug && productCategorySlug) {
          try { detailUrl = new URL(`/${productCategorySlug}/${slug}`, location.origin).href; } catch (_) {}
        }

        products.push({
          id,
          name,
          description,
          image: images[0] || "",
          variants,
          modifierCount,
          detailUrl,
          source: "nuxt"
        });
      }

      if (products.length) categories.push({ name: categoryName, products });
    }

    return categories;
  }

  function priceInfoFromCard(card) {
    const current = numberFrom(card.querySelector('.product__price, .product-card__price .font-weight-medium')?.textContent);
    const original = numberFrom(card.querySelector('.product__original-price, [class*="original-price"]')?.textContent);
    if (current != null && original != null && original > current) {
      return { price: original, promoPrice: current };
    }
    return { price: current, promoPrice: null };
  }

  function catalogFromDom(doc) {
    const categories = [];
    const blocks = Array.from(doc.querySelectorAll('.infinite-products'));

    for (const block of blocks) {
      const categoryName = clean(block.querySelector('h2.category, .category-view-handler h2')?.textContent);
      if (!categoryName || /procurar resultados/i.test(categoryName)) continue;
      const products = [];
      for (const card of Array.from(block.querySelectorAll('a.product-card[href], .product-card'))) {
        const name = clean(card.querySelector('.product-card__title, h3')?.textContent);
        if (!name) continue;
        const link = card.matches('a[href]') ? card : card.closest('a[href]');
        let detailUrl = "";
        try { detailUrl = new URL(link?.getAttribute('href') || "", location.href).href; } catch (_) {}
        const image = normalizeImage(
          card.querySelector('.product-card__image-container img[src], img.product-image[src], img[src]')?.getAttribute('src') || ""
        );
        const prices = priceInfoFromCard(card);
        products.push({
          slug: clean(detailUrl.split("/").filter(Boolean).pop() || ""),
          id: clean(card.closest('[id^="PRODUCT-"]')?.id || "").replace(/^PRODUCT-/, ""),
          name,
          description: clean(card.querySelector('.product-card__description')?.textContent),
          image,
          variants: [{ name: "", price: prices.price, originalPrice: prices.price }],
          promoPrice: prices.promoPrice,
          modifierCount: null,
          detailUrl,
          source: "dom"
        });
      }
      if (products.length) categories.push({ name: categoryName, products });
    }
    return categories;
  }

  async function ensureDomCatalogLoaded() {
    let previous = 0;
    let stable = 0;
    for (let i = 0; i < 8; i += 1) {
      stopCheck();
      const count = document.querySelectorAll('a.product-card[href], .product-card').length;
      if (count === previous && count > 0) stable += 1;
      else stable = 0;
      previous = count;
      if (stable >= 2) break;
      window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight || 0);
      await sleep(180);
    }
    window.scrollTo(0, 0);
  }

  function limitsFromText(text, isRequired) {
    const normalized = stripAccents(text).toLowerCase().replace(/\s+/g, " ").trim();
    let min = isRequired ? 1 : 0;
    let max = 1;
    let m;

    m = normalized.match(/(?:escolha|selecione)\s+de\s+(\d+)\s+(?:ate|a)\s+(\d+)/i);
    if (m) return { min: Number(m[1]), max: Number(m[2]) };

    m = normalized.match(/selecione\s+(?:o\s+)?minimo\s+(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      // A OlaClick usa este rótulo também nos grupos configurados para uma
      // quantidade exata. Mantemos a mesma interpretação do scraper legado.
      return { min: n, max: n };
    }

    m = normalized.match(/selecione\s+ate\s+(\d+)/i);
    if (m) return { min: isRequired ? 1 : 0, max: Number(m[1]) };

    m = normalized.match(/selecione\s+(\d+)\s+(?:opcao|opcoes)/i);
    if (m) {
      const n = Number(m[1]);
      return { min: n, max: n };
    }

    return { min, max };
  }

  function uniqueNodes(nodes) {
    const seen = new Set();
    const out = [];
    for (const node of nodes) {
      if (!node || seen.has(node)) continue;
      seen.add(node);
      out.push(node);
    }
    return out;
  }

  function cloneTextWithoutNoise(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone.querySelectorAll([
      'input', 'button', 'svg', 'img',
      '.price', '[class*="__price"]', '[class*="option-price"]',
      '.btn-required', '[class*="category-validation"]'
    ].join(',')).forEach(el => el.remove());
    return clean(clone.textContent);
  }

  function optionFromNode(node) {
    const nameSelectors = [
      '.topping-incrementable__label',
      '.modifier-checkbox__label',
      '.product-price-radio__label',
      '[class*="modifier-option"][class*="label"]',
      '[class*="option-title"]',
      '[class*="option-name"]',
      '.v-label',
      'label'
    ];
    const priceSelectors = [
      '.topping-incrementable__price',
      '.modifier-checkbox__price',
      '.product-price-radio__price',
      '[class*="option-price"]',
      '[class*="__price"]',
      '.price'
    ];

    let name = "";
    for (const selector of nameSelectors) {
      const el = node.matches?.(selector) ? node : node.querySelector?.(selector);
      if (!el) continue;
      name = cloneTextWithoutNoise(el);
      if (name) break;
    }
    if (!name) name = cloneTextWithoutNoise(node);

    let price = null;
    for (const selector of priceSelectors) {
      const el = node.querySelector?.(selector);
      if (!el) continue;
      const parsed = numberFrom(el.textContent);
      if (parsed != null) { price = parsed; break; }
    }
    if (price == null) {
      const priceMatch = clean(node.textContent).match(/(?:R\$|\+)\s*(-?[\d.,]+)/i);
      if (priceMatch) price = numberFrom(priceMatch[1]);
    }

    // Em alguns layouts o preço aparece no mesmo texto do label.
    name = clean(name.replace(/(?:\+?\s*R\$)\s*-?[\d.,]+.*$/i, ""));
    if (!name || /^(obrigat[oó]rios?|opcional|selecione|escolha)$/i.test(name)) return null;

    const image = normalizeImage(node.querySelector?.('img[src]')?.getAttribute('src') || "");
    return { name, price: price ?? 0, image };
  }

  function groupNodes(container) {
    let groups = Array.from(container.querySelectorAll(
      ':scope > .product-expansion-panel, :scope > .v-expansion-panel, :scope > [class*="modifier-group"], :scope > [class*="modifier-category"]'
    ));
    if (!groups.length) groups = Array.from(container.querySelectorAll('.product-expansion-panel, .v-expansion-panel'));
    if (!groups.length) {
      const anchors = Array.from(container.querySelectorAll(
        '[class*="category-title"], [class*="category-validation"], .v-expansion-panel-title'
      ));
      groups = anchors.map(anchor => anchor.closest(
        '.v-expansion-panel, .product-expansion-panel, [class*="modifier-group"], [class*="modifier-category"], section'
      )).filter(Boolean);
    }
    if (!groups.length) {
      groups = Array.from(container.children || []).filter(child =>
        child.querySelector?.('[class*="category-title"], [class*="category-validation"], .v-expansion-panel-title')
      );
    }
    return uniqueNodes(groups);
  }

  function optionRow(node) {
    if (!node) return null;
    if (node.matches?.('.topping-incrementable, .modifier-checkbox, .product-price-radio, [class*="modifier-option"]')) return node;
    return node.closest?.(
      '.topping-incrementable, .modifier-checkbox, .product-price-radio, .v-list-item, .v-input, .v-selection-control, label, [class*="modifier-option"], [class*="option-row"], [class*="topping"]'
    ) || node.parentElement || node;
  }

  function optionLeafFallback(group) {
    const body = group.querySelector(
      '.v-expansion-panel-text, .v-expansion-panel-text__wrapper, [class*="expansion-content"], [class*="modifier-content"]'
    ) || group;
    const leaves = Array.from(body.querySelectorAll('.v-label, label, span, p')).filter(el => {
      const text = clean(el.textContent);
      if (!text || text.length > 140) return false;
      if (/^(?:obrigat[oó]rios?|opcional|coment[aá]rios?|pre[cç]o:?|selecionar)$/i.test(text)) return false;
      if (/^(?:selecione|escolha)\s+(?:o\s+)?(?:m[ií]nimo|at[eé]|de)\b/i.test(text)) return false;
      if (/^(?:R\$|\+?\s*R\$|[-+]|\d+)\s*[\d.,]*$/i.test(text)) return false;
      const childrenWithText = Array.from(el.children || []).filter(child => clean(child.textContent));
      return childrenWithText.length === 0 || el.matches('label, .v-label');
    });

    return uniqueNodes(leaves.map(optionRow)).map(optionFromNode).filter(Boolean);
  }

  function optionsFromGroup(group) {
    const selectors = [
      '.topping-incrementable',
      '.modifier-checkbox',
      '.product-price-radio',
      '.v-selection-control',
      '.v-radio',
      '.v-checkbox',
      'input[type="radio"]',
      'input[type="checkbox"]',
      '[role="radio"]',
      '[role="checkbox"]',
      '[class*="modifier-option"]'
    ];
    let candidates = [];
    for (const selector of selectors) candidates.push(...Array.from(group.querySelectorAll(selector)));
    candidates = uniqueNodes(candidates.map(optionRow).filter(Boolean)).filter(node =>
      !candidates.some(other => other !== node && other.contains?.(node) &&
        /topping-incrementable|modifier-checkbox|product-price-radio/.test(other.className || ""))
    );

    let options = candidates.map(optionFromNode).filter(Boolean);

    if (!options.length) {
      const labels = Array.from(group.querySelectorAll('label, .v-label')).filter(label =>
        label.querySelector?.('input') || label.getAttribute?.('for') || label.closest?.('.v-input, .v-selection-control')
      );
      options = uniqueNodes(labels.map(optionRow).filter(Boolean)).map(optionFromNode).filter(Boolean);
    }

    if (!options.length) options = optionLeafFallback(group);

    const seen = new Set();
    return options.filter(option => {
      const key = `${stripAccents(option.name).toLowerCase()}::${money(option.price, "0,00")}`;
      if (!option.name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function firstUsefulText(root, selectors = []) {
    for (const selector of selectors) {
      const el = root.querySelector?.(selector);
      const value = clean(el?.textContent);
      if (value) return value;
    }
    return "";
  }

  function groupNameFromDom(group) {
    const direct = firstUsefulText(group, [
      '.product-expansion-header__category-title',
      '[class*="category-title"]',
      '[class*="modifier-title"]',
      '.v-expansion-panel-title [class*="title"]'
    ]);
    if (direct) return direct;

    const header = group.querySelector('.v-expansion-panel-title, [class*="expansion-header"], [class*="modifier-header"]');
    if (!header) return "";

    const leafCandidates = Array.from(header.querySelectorAll('h1,h2,h3,h4,h5,p,span,div')).map(el => clean(el.textContent)).filter(text =>
      text && text.length <= 120 &&
      !/obrigat|opcional|selecione\s+(?:o\s+)?m[ií]nimo|selecione\s+at[eé]|\d+\s+op[cç][oõ]es?/i.test(text)
    );
    if (leafCandidates.length) {
      leafCandidates.sort((a, b) => a.length - b.length);
      const candidate = leafCandidates.find(text => text.split(/\s+/).length >= 2) || leafCandidates[0];
      if (candidate) return candidate;
    }

    return clean(header.textContent)
      .replace(/\s+(?:Selecione\s+.*|Obrigat[oó]rios?.*|Opcional.*)$/i, "")
      .trim();
  }

  function validationFromDom(group) {
    const direct = firstUsefulText(group, [
      '.product-expansion-header__category-validation',
      '[class*="category-validation"]',
      '[class*="modifier-validation"]'
    ]);
    if (direct) return direct;
    const candidates = Array.from(group.querySelectorAll('span,p,div')).map(el => clean(el.textContent)).filter(text =>
      /selecione\s+(?:o\s+)?m[ií]nimo\s+\d+|selecione\s+at[eé]\s+\d+|selecione\s+de\s+\d+\s+(?:at[eé]|a)\s+\d+|selecione\s+\d+\s+op[cç][oõ]es?/i.test(text)
    );
    candidates.sort((a, b) => a.length - b.length);
    return candidates[0] || "";
  }

  function parseModifierGroupsFromDom(doc) {
    const container = doc.querySelector('#PRODUCT-DETAIL-EXPANSION-PANELS-MODIFIER_ID, .product-info__expansion-panels');
    if (!container) return [];
    const result = [];

    for (const group of groupNodes(container)) {
      const name = groupNameFromDom(group);
      const validation = validationFromDom(group);
      const requiredText = firstUsefulText(group, ['.btn-required', '[class*="required"]']);
      const required = /obrigat/i.test(requiredText) || /obrigat/i.test(group.textContent || "");
      const limits = limitsFromText(validation || group.textContent, required);
      const options = optionsFromGroup(group);
      if (!name || !options.length) continue;

      const repeated = Boolean(group.querySelector('.topping-incrementable, [class*="incrementable"], [class*="counter"]'));
      result.push({
        name,
        min: limits.min,
        max: Math.max(limits.max, limits.min, 1),
        type: limits.max <= 1
          ? "Apenas uma opcao"
          : (repeated ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
        options
      });
    }
    return result;
  }

  function detailMetaFromDoc(doc) {
    const image = normalizeImage(
      doc.querySelector('meta[property="og:image"]')?.content ||
      doc.querySelector('.product-image img[src], img.v-img__img[src]')?.getAttribute('src') || ""
    );
    const description = clean(
      doc.querySelector('meta[property="og:description"]')?.content ||
      doc.querySelector('.product-info .description span, .product-info .description')?.textContent || ""
    );
    return { image, description };
  }

  async function fetchStaticDetail(product) {
    const response = await fetch(product.detailUrl, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { "Accept": "text/html,application/xhtml+xml" }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    return { groups: parseModifierGroupsFromDom(doc), ...detailMetaFromDoc(doc), mode: "static" };
  }

  function waitFrameLoad(frame, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("tempo excedido ao carregar detalhe hidratado"));
      }, timeoutMs);
      frame.addEventListener('load', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }, { once: true });
      frame.addEventListener('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("falha ao abrir detalhe hidratado"));
      }, { once: true });
    });
  }

  async function expandModifierPanels(doc) {
    const container = doc.querySelector('#PRODUCT-DETAIL-EXPANSION-PANELS-MODIFIER_ID, .product-info__expansion-panels');
    if (!container) return;
    const buttons = Array.from(container.querySelectorAll('.v-expansion-panel-title, button[aria-expanded="false"]'));
    for (const button of buttons) {
      stopCheck();
      try {
        if (button.getAttribute('aria-expanded') !== 'true') button.click();
      } catch (_) {}
      await sleep(45);
    }
  }

  async function hydratedDetail(product) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = [
      'position:fixed', 'left:0', 'top:0', 'width:430px', 'height:900px',
      'border:0', 'opacity:0', 'pointer-events:none', 'z-index:-2147483647'
    ].join(';');

    const loadPromise = waitFrameLoad(frame, 15000);
    frame.src = product.detailUrl;
    (document.body || document.documentElement).appendChild(frame);

    try {
      await loadPromise;
      const doc = frame.contentDocument;
      if (!doc) throw new Error("detalhe hidratado inacessível");

      const expected = Math.max(1, Number(product.modifierCount) || 1);
      const deadline = Date.now() + 11000;
      let groups = [];
      let expanded = false;

      while (Date.now() < deadline) {
        stopCheck();
        const container = doc.querySelector('#PRODUCT-DETAIL-EXPANSION-PANELS-MODIFIER_ID, .product-info__expansion-panels');
        if (container && groupNodes(container).length) {
          if (!expanded) {
            expanded = true;
            await expandModifierPanels(doc);
          }
          groups = parseModifierGroupsFromDom(doc);
          if (groups.length >= expected) break;
        }
        await sleep(140);
      }

      if (!groups.length) groups = parseModifierGroupsFromDom(doc);
      return { groups, ...detailMetaFromDoc(doc), mode: "hydrated" };
    } finally {
      try { frame.remove(); } catch (_) {}
    }
  }

  function companyIdFromText(text) {
    const source = String(text || "");
    const patterns = [
      /products-menu-light-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i,
      /ms-products\/public\/companies\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/products\//i
    ];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return match[1];
    }
    return "";
  }

  function companyIdFromNuxt(doc) {
    return companyIdFromText(doc.querySelector('#__NUXT_DATA__, script[data-nuxt-data="nuxt-app"]')?.textContent)
      || companyIdFromText(doc.documentElement?.innerHTML);
  }

  async function resolveCompanyId(products) {
    let id = companyIdFromNuxt(document);
    if (id) return id;
    // O Nuxt pode substituir/remover o payload SSR após hidratar a página.
    // Recuperar o HTML original, que contém a chave products-menu-light-UUID.
    const urls = [location.href, location.origin + '/products', products.find(p => p.detailUrl)?.detailUrl].filter(Boolean);
    for (const url of [...new Set(urls)]) {
      try {
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) continue;
        id = companyIdFromText(await response.text());
        if (id) return id;
      } catch (_) {}
    }
    return "";
  }

  function productSlug(product) {
    if (product.slug) return clean(product.slug);
    try { return decodeURIComponent(new URL(product.detailUrl).pathname.split('/').filter(Boolean).pop() || ''); }
    catch (_) { return ''; }
  }

  function apiGroups(payload) {
    const data = payload?.data || payload;
    if (!data || !Array.isArray(data.modifier_categories)) throw new Error("API sem modifier_categories");
    return data.modifier_categories
      .filter(group => group && group.is_active !== false)
      .sort((a, b) => (Number(a.product_modifier_category_position ?? a.position) || 0) - (Number(b.product_modifier_category_position ?? b.position) || 0))
      .map(group => {
        const options = (Array.isArray(group.modifiers) ? group.modifiers : [])
          .filter(option => option && option.visible !== false)
          .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
          .map(option => ({ name: clean(option.name), price: numberFrom(option.price) ?? 0, image: normalizeImage(option.image_url || "") }))
          .filter(option => option.name);
        const min = Math.max(0, Number(group.min_modifiers) || 0);
        const max = Math.max(min, Number(group.max_modifiers) || 1);
        return {
          name: clean(group.name), min, max,
          type: max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
          options
        };
      }).filter(group => group.name && group.options.length);
  }

  async function fetchApiDetail(product, companyId) {
    const slug = productSlug(product);
    if (!companyId || !slug) throw new Error("Identificação da empresa ou slug ausente");
    const response = await chrome.runtime.sendMessage({
      type: "HERMES_OLACLICK_PRODUCT_DETAIL_261", companyId, slug
    });
    if (!response?.ok) throw new Error(response?.error || "API OlaClick indisponível");
    const data = response.body?.data || response.body;
    if (!data || !Array.isArray(data.modifier_categories)) throw new Error("Resposta sem grupos estruturados");
    return {
      groups: apiGroups(response.body),
      image: normalizeImage(data.images?.[0]?.image_url || ""),
      description: clean(data.description),
      mode: "api",
      apiGroupCount: data.modifier_categories.filter(group => group?.is_active !== false && group?.modifiers?.some(option => option?.visible !== false)).length
    };
  }

  async function fetchDetail(product) {
    if (!product.detailUrl) return { groups: [], image: "", description: "", mode: "none" };
    stopCheck();

    // A OlaClick atual entrega o catálogo no SSR, mas carrega modifiers no cliente.
    // Para produtos com grupos conhecidos, hidratamos a própria rota em um iframe
    // same-origin invisível e lemos o DOM depois que o Nuxt/Vuetify terminar.
    if (Number(product.modifierCount) > 0) {
      try {
        const hydrated = await hydratedDetail(product);
        if (hydrated.groups.length) return hydrated;
      } catch (_) {
        // cai para o HTML estático abaixo; o aviso final preserva diagnóstico.
      }
    }

    return fetchStaticDetail(product);
  }

  async function mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    async function run() {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await worker(items[index], index);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
  }

  function variantRows(product) {
    const variants = Array.isArray(product.variants) ? product.variants.filter(v => v && v.price != null) : [];
    const named = variants.filter(v => clean(v.name));
    if (variants.length <= 1 || named.length !== variants.length) return null;

    const base = Math.min(...variants.map(v => v.price));
    return {
      base,
      group: {
        name: "Variações",
        min: 1,
        max: 1,
        type: "Apenas uma opcao",
        options: variants.map(v => ({
          name: clean(v.name),
          price: Math.max(0, v.price - base),
          image: ""
        }))
      }
    };
  }

  function productPrice(product) {
    const variants = Array.isArray(product.variants) ? product.variants.filter(v => v && v.price != null) : [];
    if (!variants.length) return { price: null, promo: null };
    if (variants.length > 1 && variants.every(v => clean(v.name))) {
      return { price: Math.min(...variants.map(v => v.price)), promo: null };
    }
    const variant = variants[0];
    const current = variant.price;
    const original = variant.originalPrice;
    if (current != null && original != null && original > current) return { price: original, promo: current };
    return { price: current, promo: product.promoPrice ?? null };
  }

  function appendGroup(rows, group) {
    if (!group?.name || !Array.isArray(group.options) || !group.options.length) return;
    rows.push({
      tipo: "Complemento",
      nome: group.name,
      tipoComplemento: group.type || (Number(group.max) <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao"),
      qtdeMinima: Number(group.min) || 0,
      qtdeMaxima: Math.max(Number(group.max) || 1, Number(group.min) || 0, 1),
      calculoComplementos: "Soma",
      reaproveitar: "Nao"
    });
    for (const option of group.options) {
      if (!clean(option?.name)) continue;
      rows.push({
        tipo: "Opcao",
        nome: clean(option.name),
        valor: money(option.price, "0,00"),
        imagem: normalizeImage(option.image),
        disponibilidade: ""
      });
    }
  }

  async function extract() {
    if (!platformDetected()) throw new Error("A página atual não parece ser um cardápio OlaClick.");

    notify("OlaClick: lendo catálogo estruturado...");
    let categories = catalogFromNuxt(document);
    let source = "Nuxt";

    if (!categories.length) {
      await ensureDomCatalogLoaded();
      categories = catalogFromDom(document);
      source = "DOM";
    }

    if (!categories.length) {
      throw new Error("OlaClick: o site foi reconhecido, mas não encontrei categorias/produtos no estado Nuxt nem no HTML atual.");
    }

    const products = categories.flatMap(category => category.products.map(product => ({ ...product, categoryName: category.name })));
    const detailTargets = products.filter(product => product.detailUrl && (product.modifierCount == null || product.modifierCount > 0));
    const detailMap = new Map();
    const companyId = await resolveCompanyId(detailTargets);
    const warnings = [];

    if (detailTargets.length) {
      notify(`OlaClick: catálogo encontrado (${products.length} produtos); carregando ${detailTargets.length} detalhe(s) com complementos...`, 0, detailTargets.length);
      await mapLimit(detailTargets, 2, async (product, index) => {
        stopCheck();
        try {
          let detail;
          try {
            detail = await fetchApiDetail(product, companyId);
          } catch (apiError) {
            detail = await fetchDetail(product);
            warnings.push({ produto: product.name, motivo: `API estruturada indisponível (${apiError?.message || apiError}); usado detalhe visual, confira as opções` });
          }
          detailMap.set(product.id || product.detailUrl, detail);
          if (product.modifierCount > 0 && detail.groups.length < product.modifierCount) {
            warnings.push({
              produto: product.name,
              motivo: `o catálogo indica ${product.modifierCount} grupo(s) de complemento, mas a página hidratada expôs ${detail.groups.length}`
            });
          }
        } catch (error) {
          warnings.push({ produto: product.name, motivo: `falha ao carregar detalhes (${error?.message || error})` });
        }
        notify(`OlaClick: detalhes ${index + 1}/${detailTargets.length}`, index + 1, detailTargets.length);
      });
    }

    const rows = [];
    let productCount = 0;
    let groupCount = 0;

    for (const category of categories) {
      stopCheck();
      rows.push({ tipo: "Categoria", nome: category.name });
      for (const product of category.products) {
        productCount += 1;
        const detail = detailMap.get(product.id || product.detailUrl) || { groups: [], image: "", description: "" };
        const variation = variantRows(product);
        const prices = productPrice(product);
        rows.push({
          tipo: "Produto",
          nome: product.name,
          descricao: detail.description || product.description,
          valor: money(variation ? variation.base : prices.price),
          valorPromocional: variation ? "" : money(prices.promo),
          imagem: detail.image || product.image,
          disponibilidade: ""
        });

        if (variation?.group) {
          appendGroup(rows, variation.group);
          groupCount += 1;
        }
        for (const group of detail.groups || []) {
          appendGroup(rows, group);
          groupCount += 1;
        }
      }
    }

    notify(`OlaClick: ${productCount} produtos e ${groupCount} grupo(s) extraídos.`, productCount, productCount);
    return {
      nomeArquivo: `catalogo_olaclick_${slugFile(storeName()) || "loja"}`,
      dadosBrutos: rows,
      avisos: warnings,
      meta: { source, productCount, groupCount, detailCount: detailTargets.length }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
