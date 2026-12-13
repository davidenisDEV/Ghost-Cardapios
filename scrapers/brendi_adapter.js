/*
 * Hermes - Universal Menu Extractor
 * Brendi adapter (pedido.brendi.com.br)
 *
 * Designed to read Brendi's SSR __NUXT_DATA__ payload instead of depending
 * on visual scrolling/clicking. The adapter returns a neutral structure that
 * can be fed into Hermes' existing normalization / CSV layer.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HermesBrendiExtractor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLATFORM = 'Brendi';
  const HOST_RE = /(^|\.)pedido\.brendi\.com\.br$/i;
  const FIREBASE_BUCKET = 'brendi-app.appspot.com';

  function isObject(value) {
    return value !== null && typeof value === 'object';
  }

  function safeInt(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  }

  function trimText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function normalizeKey(value) {
    return trimText(value).toLocaleLowerCase('pt-BR');
  }

  function isActiveEntity(entity) {
    return !!entity && entity.active !== false && entity.missing !== true;
  }

  // Minimal Nuxt/devalue unflattener with the wrappers used by Brendi.
  // It also tolerates common devalue tagged values so future payload changes
  // are less likely to break extraction.
  function unflattenNuxtPayload(flat) {
    if (!Array.isArray(flat)) throw new Error('Payload __NUXT_DATA__ inválido: esperado array.');

    const cache = new Map();
    const specialNegative = new Map([
      [-1, undefined],
      [-2, NaN],
      [-3, Infinity],
      [-4, -Infinity],
      [-5, -0]
    ]);

    function deref(value) {
      if (Number.isInteger(value) && !Object.is(value, -0)) {
        if (value < 0 && specialNegative.has(value)) return specialNegative.get(value);
        if (value >= 0 && value < flat.length) return hydrate(value);
      }
      if (Array.isArray(value) || isObject(value)) return hydrateInline(value);
      return value;
    }

    function hydrateInline(node) {
      if (Array.isArray(node)) {
        const tag = typeof node[0] === 'string' ? node[0] : null;
        if (tag === 'ShallowReactive' || tag === 'Reactive' || tag === 'Ref' || tag === 'ComputedRef') {
          return deref(node[1]);
        }
        if (tag === 'Date') return new Date(deref(node[1]));
        if (tag === 'BigInt') {
          try { return BigInt(deref(node[1])); } catch (_) { return deref(node[1]); }
        }
        if (tag === 'Set') return new Set(node.slice(1).map(deref));
        if (tag === 'Map') {
          const out = new Map();
          for (let i = 1; i + 1 < node.length; i += 2) out.set(deref(node[i]), deref(node[i + 1]));
          return out;
        }
        return node.map(deref);
      }
      if (isObject(node)) {
        const out = {};
        for (const [key, value] of Object.entries(node)) out[key] = deref(value);
        return out;
      }
      return node;
    }

    function hydrate(index) {
      if (cache.has(index)) return cache.get(index);
      const node = flat[index];

      if (!isObject(node)) {
        cache.set(index, node);
        return node;
      }

      if (Array.isArray(node)) {
        const tag = typeof node[0] === 'string' ? node[0] : null;
        if (tag === 'ShallowReactive' || tag === 'Reactive' || tag === 'Ref' || tag === 'ComputedRef') {
          const placeholder = {};
          cache.set(index, placeholder);
          const resolved = deref(node[1]);
          cache.set(index, resolved);
          return resolved;
        }
        if (tag === 'Date') {
          const resolved = new Date(deref(node[1]));
          cache.set(index, resolved);
          return resolved;
        }
        if (tag === 'BigInt') {
          let resolved;
          try { resolved = BigInt(deref(node[1])); } catch (_) { resolved = deref(node[1]); }
          cache.set(index, resolved);
          return resolved;
        }
        if (tag === 'Set') {
          const out = new Set();
          cache.set(index, out);
          node.slice(1).forEach(v => out.add(deref(v)));
          return out;
        }
        if (tag === 'Map') {
          const out = new Map();
          cache.set(index, out);
          for (let i = 1; i + 1 < node.length; i += 2) out.set(deref(node[i]), deref(node[i + 1]));
          return out;
        }

        const out = [];
        cache.set(index, out);
        for (const value of node) out.push(deref(value));
        return out;
      }

      const out = {};
      cache.set(index, out);
      for (const [key, value] of Object.entries(node)) out[key] = deref(value);
      return out;
    }

    return hydrate(0);
  }

  function getNuxtPayloadText(doc) {
    const script = doc && doc.querySelector && doc.querySelector('#__NUXT_DATA__');
    if (!script) throw new Error('Brendi: __NUXT_DATA__ não encontrado.');
    return script.textContent || script.innerText || '';
  }

  function getBrendiMenu(rootData, url) {
    const data = rootData && rootData.data;
    if (!isObject(data)) throw new Error('Brendi: objeto data não encontrado no payload Nuxt.');

    const pathname = (() => {
      try { return new URL(url || 'https://pedido.brendi.com.br/').pathname; }
      catch (_) { return '/'; }
    })();
    const slug = pathname.split('/').filter(Boolean)[0] || '';
    const preferred = slug ? `menu-${slug}` : '';

    if (preferred && isObject(data[preferred]) && data[preferred].productsByCategory) {
      return { menu: data[preferred], key: preferred, slug };
    }

    for (const [key, value] of Object.entries(data)) {
      if (key.startsWith('menu-') && isObject(value) && value.productsByCategory && value.categories) {
        return { menu: value, key, slug: key.slice(5) };
      }
    }
    throw new Error('Brendi: catálogo não encontrado no payload Nuxt.');
  }

  function buildProductImageIndex(doc) {
    const map = new Map();
    if (!doc || !doc.querySelectorAll) return map;

    const sections = doc.querySelectorAll('section.category-section');
    for (const section of sections) {
      const category = trimText(section.getAttribute('data-category') || section.querySelector('h2')?.textContent || '');
      for (const card of section.querySelectorAll('[data-cy^="product-card-"]')) {
        const name = trimText(card.querySelector('h3')?.textContent || card.querySelector('img[alt]')?.getAttribute('alt') || '');
        const img = card.querySelector('img[src]');
        if (!name || !img) continue;
        const src = img.currentSrc || img.src || img.getAttribute('src') || '';
        if (!src) continue;
        map.set(`${normalizeKey(category)}::${normalizeKey(name)}`, src);
        if (!map.has(`*::${normalizeKey(name)}`)) map.set(`*::${normalizeKey(name)}`, src);
      }
    }

    // Product-detail pages do not have category cards. Keep a name-only fallback.
    for (const img of doc.querySelectorAll('img[alt][src]')) {
      const name = normalizeKey(img.getAttribute('alt'));
      if (!name) continue;
      const src = img.currentSrc || img.src || img.getAttribute('src') || '';
      if (src && !map.has(`*::${name}`)) map.set(`*::${name}`, src);
    }
    return map;
  }

  function firebaseMediaUrl(picturePath) {
    const path = trimText(picturePath);
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    if (!/^public\//i.test(path)) return '';
    return `https://firebasestorage.googleapis.com/v0/b/${FIREBASE_BUCKET}/o/${encodeURIComponent(path)}?alt=media`;
  }

  function buildChoiceImageIndex(doc) {
    const map = new Map();
    if (!doc || !doc.querySelectorAll) return map;

    // Em páginas/modal de produto a Brendi já renderiza as opções com URLs
    // otimizadas (images.brendi.com.br/optimized/...). Aproveitamos essas
    // URLs quando disponíveis e usamos o caminho Firebase como fallback.
    for (const img of doc.querySelectorAll('[data-cy*="-custom-"] img[alt][src]')) {
      const name = normalizeKey(img.getAttribute('alt'));
      if (!name) continue;
      const src = img.currentSrc || img.src || img.getAttribute('src') || '';
      if (!/^https?:\/\//i.test(src)) continue;
      if (!map.has(name)) map.set(name, src);
    }
    return map;
  }

  function resolveProductImage(product, categoryName, imageIndex) {
    const nameKey = normalizeKey(product && product.name);
    const catKey = normalizeKey(categoryName);
    return imageIndex.get(`${catKey}::${nameKey}`) || imageIndex.get(`*::${nameKey}`) ||
      firebaseMediaUrl(product && product.picture);
  }

  function normalizeChoice(choice, choiceImageIndex) {
    const name = trimText(choice.title || choice.name);
    const renderedImage = choiceImageIndex && choiceImageIndex.get(normalizeKey(name));
    return {
      id: String(choice.id || choice.pdvCode || ''),
      name,
      description: trimText(choice.description),
      priceCents: safeInt(choice.extraPrice, 0),
      maxPerItem: Math.max(0, safeInt(choice.maxChoices, 0)),
      image: renderedImage || firebaseMediaUrl(choice.picture),
      sourcePicturePath: trimText(choice.picture),
      source: {
        active: choice.active !== false,
        missing: choice.missing === true,
        pdvCode: choice.pdvCode || ''
      }
    };
  }

  function normalizeCustom(custom, choiceImageIndex) {
    const type = trimText(custom.type || 'increase').toLowerCase();
    const choices = (Array.isArray(custom.choices) ? custom.choices : [])
      .filter(isActiveEntity)
      .map(choice => normalizeChoice(choice, choiceImageIndex))
      .filter(choice => choice.name);

    if (!choices.length) return null;

    let min = Math.max(0, safeInt(custom.minChoices, 0));
    let max = Math.max(0, safeInt(custom.maxChoices, 0));

    // Brendi sometimes serializes unique groups with min=0/max>1 while the UI
    // still renders them as a required radio group. The UI semantics win.
    if (type === 'unique') {
      max = 1;
      if (custom.required === true) min = 1;
      min = Math.min(min, 1);
    } else {
      // In "increase" groups, required=true may exist even when minChoices=0;
      // the live UI treats those as optional. So minChoices is authoritative.
      if (max === 0) max = choices.reduce((sum, c) => sum + (c.maxPerItem || 1), 0);
      if (max > 0) min = Math.min(min, max);
    }

    return {
      id: String(custom.id || ''),
      name: trimText(custom.title),
      type,
      minChoices: min,
      maxChoices: max,
      required: min > 0,
      choices,
      source: {
        requiredFlag: custom.required === true,
        rawMinChoices: safeInt(custom.minChoices, 0),
        rawMaxChoices: safeInt(custom.maxChoices, 0)
      }
    };
  }

  function normalizeProduct(product, categoryName, imageIndex, choiceImageIndex) {
    const basePrice = Math.max(0, safeInt(product.price, 0));
    const currentPriceRaw = Number(product.currentPrice);
    const hasCurrentPrice = Number.isFinite(currentPriceRaw) && currentPriceRaw >= 0;
    const currentPrice = hasCurrentPrice ? Math.trunc(currentPriceRaw) : null;
    const effectivePrice = currentPrice !== null ? currentPrice : basePrice;

    const complements = (Array.isArray(product.customs) ? product.customs : [])
      .filter(isActiveEntity)
      .map(custom => normalizeCustom(custom, choiceImageIndex))
      .filter(Boolean);

    return {
      id: String(product.id || product.pdvCode || ''),
      name: trimText(product.name),
      description: trimText(product.description),
      category: trimText(categoryName),
      priceCents: effectivePrice,
      originalPriceCents: basePrice,
      promotionalPriceCents: (currentPrice !== null && currentPrice !== basePrice) ? currentPrice : null,
      isPromotion: currentPrice !== null && currentPrice < basePrice,
      image: resolveProductImage(product, categoryName, imageIndex),
      sourcePicturePath: trimText(product.picture),
      secondPicturePath: trimText(product.secondPicture),
      slug: trimText(product.slug),
      servingSize: product.servingSize || null,
      portion: product.portion || null,
      complements,
      source: {
        mainCategory: trimText(product.mainCategory),
        pdvCode: product.pdvCode || '',
        active: product.active !== false,
        missing: product.missing === true
      }
    };
  }

  function detect(url, doc) {
    let host = '';
    try { host = new URL(url || (doc && doc.location && doc.location.href) || '').hostname; }
    catch (_) { host = ''; }
    if (HOST_RE.test(host)) return true;
    return !!(doc && doc.querySelector && doc.querySelector('#__NUXT_DATA__') && /Brendi/i.test(doc.title || ''));
  }

  function extract(doc, url) {
    if (!doc || !doc.querySelector) throw new Error('Brendi: documento DOM inválido.');
    const pageUrl = url || doc.location?.href || '';
    const flat = JSON.parse(getNuxtPayloadText(doc));
    const rootData = unflattenNuxtPayload(flat);
    const { menu, key, slug } = getBrendiMenu(rootData, pageUrl);
    const imageIndex = buildProductImageIndex(doc);
    const choiceImageIndex = buildChoiceImageIndex(doc);

    const categories = [];
    const products = [];
    const productsByCategory = menu.productsByCategory || {};

    for (const category of (Array.isArray(menu.categories) ? menu.categories : [])) {
      if (!isActiveEntity(category)) continue;
      const categoryName = trimText(category.name);
      const rawProducts = Array.isArray(productsByCategory[category.id]) ? productsByCategory[category.id] : [];
      const normalizedProducts = rawProducts
        .filter(isActiveEntity)
        .map(product => normalizeProduct(product, categoryName, imageIndex, choiceImageIndex))
        .filter(product => product.name);

      // Empty/stale categories are not visible in the live Brendi menu.
      if (!normalizedProducts.length) continue;
      categories.push({ id: String(category.id || ''), name: categoryName, products: normalizedProducts });
      products.push(...normalizedProducts);
    }

    const storeName = trimText(menu.store?.name) ||
      trimText(doc.querySelector('h1')?.textContent) ||
      trimText((doc.title || '').split('|')[0].replace(/\s*-\s*[^-]*$/, ''));

    const complementGroups = products.reduce((sum, p) => sum + p.complements.length, 0);
    const complementChoices = products.reduce((sum, p) => sum + p.complements.reduce((s, g) => s + g.choices.length, 0), 0);

    return {
      platform: PLATFORM,
      platformKey: 'brendi',
      sourceUrl: pageUrl,
      menuKey: key,
      store: {
        id: String(menu.store?.id || ''),
        name: storeName,
        slug: trimText(menu.store?.menuSlug) || slug,
        minimumOrderCents: Math.max(0, safeInt(menu.store?.minimumOrder, 0))
      },
      categories,
      products,
      stats: {
        categories: categories.length,
        products: products.length,
        productsWithComplements: products.filter(p => p.complements.length > 0).length,
        complementGroups,
        complementChoices
      }
    };
  }

  function extractFromHtml(html, url) {
    if (typeof DOMParser === 'undefined') {
      throw new Error('extractFromHtml requer DOMParser; no navegador use document diretamente.');
    }
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    return extract(doc, url);
  }

  return {
    PLATFORM,
    detect,
    extract,
    extractFromHtml,
    unflattenNuxtPayload,
    _internals: {
      getBrendiMenu,
      normalizeCustom,
      normalizeProduct,
      normalizeChoice,
      firebaseMediaUrl,
      buildChoiceImageIndex,
      isActiveEntity,
      trimText
    }
  };
});
