/*
 * aiqfome adapter (aiqfome.com)
 *
 * O aiqfome renderiza o cardápio completo em `const restaurantenovo = {...}`.
 * Mesmo com a loja fechada, produtos, preços, tamanhos, adicionais e grupos
 * obrigatórios permanecem no payload; apenas `disponivel` muda para false e
 * `status_motivo` passa a "Restaurante fechado!" nos tamanhos.
 *
 * Este adaptador lê o estado SSR diretamente do HTML e não clica em produtos.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HermesAiqfomeExtractor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLATFORM = 'aiqfome';
  const IMAGE_BASE_DEFAULT = 'https://files.aiqfome.com/itens/';
  const HOST_RE = /(^|\.)aiqfome\.com$/i;

  function cleanText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function normalizeHostUrl(rawUrl) {
    try { return new URL(rawUrl || 'https://aiqfome.com/').hostname; }
    catch (_) { return ''; }
  }

  function isClosedOnlyReason(value) {
    const text = cleanText(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return text.includes('restaurante fechado') || text.includes('loja fechada');
  }

  function activeEntity(entity) {
    if (!entity) return false;
    if (Number(entity.excluido) === 1) return false;
    if (Number(entity.status) === 0) return false;
    if (Number(entity.bloqueado_dia) === 1) return false;
    if (entity.off === true) return false;
    return true;
  }

  function keepItemSize(size, storeClosed = false) {
    if (!activeEntity(size)) return false;
    if (size.disponivel !== false) return true;
    const reason = cleanText(size.status_motivo);
    // Fechamento da loja bloqueia a UI, mas não invalida o cadastro do tamanho.
    // Algumas lojas informam explicitamente o motivo; outras deixam vazio.
    if (isClosedOnlyReason(reason)) return true;
    if (storeClosed && !reason) return true;
    return false;
  }

  function extractAssignedJson(source, variableName) {
    const escapedName = variableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const marker = new RegExp('(?:const|let|var)\\s+' + escapedName + '\\s*=\\s*');
    const match = marker.exec(source);
    if (!match) return null;

    let i = match.index + match[0].length;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    if (source[i] !== '{' && source[i] !== '[') return null;

    const start = i;
    const stack = [];
    let inString = false;
    let escaped = false;

    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ']') {
        const open = stack.pop();
        if (!open || (open === '{' && ch !== '}') || (open === '[' && ch !== ']')) return null;
        if (stack.length === 0) {
          try { return JSON.parse(source.slice(start, i + 1)); }
          catch (_) { return null; }
        }
      }
    }
    return null;
  }

  function readPageSource(doc) {
    if (!doc) return '';
    const scripts = Array.from(doc.scripts || []);
    const hit = scripts.find((script) => /(?:const|let|var)\s+restaurantenovo\s*=/.test(script.textContent || ''));
    if (hit) return hit.textContent || '';
    return doc.documentElement ? doc.documentElement.innerHTML : '';
  }

  function detect(url, doc) {
    const href = String(url || doc?.location?.href || '');
    if (HOST_RE.test(normalizeHostUrl(href))) return true;
    const source = readPageSource(doc);
    return /(?:const|let|var)\s+restaurantenovo\s*=/.test(source) && /aiqfome/i.test(source);
  }

  function normalizeOptionGroup(group) {
    const options = (group?.obrigatorios || [])
      .filter((option) => option && Number(option.bloqueado) !== 1)
      .map((option) => ({
        id: option.id,
        name: cleanText(option.nome),
        description: cleanText(option.descricao),
        price: option.valor == null ? 0 : Number(option.valor),
        code: cleanText(option.codigo_interno)
      }))
      .filter((option) => option.name);

    const min = Math.max(0, Number(group?.limite_minimo_obrigatorio) || 0);
    const rawMax = Number(group?.limite_obrigatorio);
    const max = Number.isFinite(rawMax) && rawMax > 0 ? Math.max(min, rawMax) : Math.max(min, options.length || 1);

    return {
      id: group?.id,
      name: cleanText(group?.nome) || 'Opções',
      min,
      max,
      options
    };
  }

  function dedupeGroups(groups) {
    const seen = new Set();
    return groups.filter((group) => {
      if (!group?.options?.length) return false;
      const key = group.id != null
        ? `id:${group.id}`
        : `${group.name}|${group.min}|${group.max}|${group.options.map((option) => `${option.name}:${option.price}`).join(';')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function categorySize(category, sizeId) {
    return (category?.tamanhos || []).find((size) => String(size.id) === String(sizeId)) || null;
  }

  function additionsForSize(category, sizeId) {
    const size = categorySize(category, sizeId);
    const options = (size?.itens_adicionais || [])
      .filter((addition) => addition && Number(addition.bloqueado) !== 1)
      .map((addition) => ({
        id: addition.id,
        name: cleanText(addition.nome),
        price: addition.valor == null ? 0 : Number(addition.valor),
        code: cleanText(addition.codigo_interno)
      }))
      .filter((addition) => addition.name);

    return {
      limit: Number.isFinite(Number(size?.limite_adicional)) && Number(size.limite_adicional) > 0
        ? Number(size.limite_adicional)
        : options.length,
      options
    };
  }

  function groupsFor(category, item, itemSize) {
    const sizeDef = categorySize(category, itemSize.tamanho_id);
    const nestedSize = itemSize.tamanho || {};
    const raw = []
      .concat(category?.obrigatorios_grupos || [])
      .concat(sizeDef?.obrigatorios_grupos || [])
      .concat(item?.obrigatorios_grupos || [])
      .concat(nestedSize?.obrigatorios_grupos || []);
    return dedupeGroups(raw.map(normalizeOptionGroup));
  }

  function variantFrom(category, item, itemSize) {
    const price = itemSize.valor_promocional != null ? itemSize.valor_promocional : itemSize.valor;
    if (price == null || !Number.isFinite(Number(price))) return null;

    const size = itemSize.tamanho || categorySize(category, itemSize.tamanho_id) || {};
    const additions = additionsForSize(category, itemSize.tamanho_id);
    return {
      id: itemSize.id,
      sizeId: itemSize.tamanho_id,
      name: cleanText(size.nome) || 'Único',
      price: Number(price),
      originalPrice: itemSize.valor_promocional != null && itemSize.valor != null
        ? Number(itemSize.valor)
        : (itemSize.valor_antigo != null ? Number(itemSize.valor_antigo) : null),
      code: cleanText(itemSize.codigo_interno || size.codigo_interno),
      additions: additions.options,
      additionLimit: additions.limit,
      optionGroups: groupsFor(category, item, itemSize),
      sourceUnavailable: itemSize.disponivel === false,
      sourceUnavailableReason: cleanText(itemSize.status_motivo),
      extractedWhileStoreClosed: itemSize.disponivel === false && isClosedOnlyReason(itemSize.status_motivo)
    };
  }

  function normalizeRestaurant(data, imageBase) {
    const categoriesRaw = data?.menu?.cardapios_categorias;
    if (!Array.isArray(categoriesRaw)) {
      throw new Error('aiqfome: objeto restaurantenovo sem cardápio reconhecível');
    }

    const itemDir = cleanText(data.item_dir);
    const base = String(imageBase || IMAGE_BASE_DEFAULT).replace(/\/?$/, '/');
    const storeClosed = Number(data.status) === 0;
    const categories = [];
    let skippedInactiveProducts = 0;
    let skippedUnavailableSizes = 0;

    for (const category of categoriesRaw) {
      if (!activeEntity(category)) continue;
      const products = [];

      for (const item of category.itens || []) {
        if (!activeEntity(item)) {
          skippedInactiveProducts += 1;
          continue;
        }

        const itemReason = cleanText(item.status_motivo);
        if (item.disponivel === false && itemReason && !isClosedOnlyReason(itemReason)) continue;

        const candidateSizes = item.itens_tamanhos || [];
        const keptSizes = candidateSizes.filter((size) => keepItemSize(size, storeClosed));
        skippedUnavailableSizes += Math.max(0, candidateSizes.filter(activeEntity).length - keptSizes.length);

        const variants = keptSizes.map((size) => variantFrom(category, item, size)).filter(Boolean);
        if (!variants.length) continue;

        // Quando a loja está aberta, um item explicitamente indisponível deve
        // continuar indisponível. Loja fechada é a exceção, pois todos os itens
        // ficam opacos mesmo mantendo o cadastro completo no SSR.
        if (!storeClosed && item.disponivel === false && !isClosedOnlyReason(item.status_motivo)) continue;

        products.push({
          id: item.id,
          uuid: item.uuid || null,
          name: cleanText(item.nome),
          description: cleanText(item.descricao),
          code: cleanText(item.codigo_interno),
          image: item.imagem && itemDir ? `${base}${itemDir}/${item.imagem}` : '',
          categoryId: category.id,
          category: cleanText(category.nome),
          variants,
          sourceUnavailable: item.disponivel === false,
          rawStatusReason: cleanText(item.status_motivo)
        });
      }

      if (products.length) {
        categories.push({
          id: category.id,
          name: cleanText(category.nome) || 'Sem categoria',
          description: cleanText(category.descricao),
          products
        });
      }
    }

    return {
      platform: PLATFORM,
      store: {
        id: data.id,
        externalId: data.external_id || null,
        name: cleanText(data.nome),
        slug: cleanText(data.slug),
        status: data.status,
        isOpen: !storeClosed,
        itemDir,
        minimumOrder: data.pedido_minimo == null ? null : Number(data.pedido_minimo)
      },
      categories,
      stats: {
        sourceCategories: categoriesRaw.length,
        categories: categories.length,
        products: categories.reduce((sum, category) => sum + category.products.length, 0),
        variants: categories.reduce((sum, category) => sum + category.products.reduce((acc, product) => acc + product.variants.length, 0), 0),
        skippedInactiveProducts,
        skippedUnavailableSizes
      },
      meta: {
        extractedWithoutProductClicks: true,
        closedStoreSupported: true,
        sourceObject: 'restaurantenovo'
      }
    };
  }

  function findImageBase(source) {
    const match = String(source || '').match(/(?:const|let|var)\s+urlBaseImg\s*=\s*["']([^"']+)["']/);
    return match ? match[1].replace(/\\\//g, '/') : IMAGE_BASE_DEFAULT;
  }

  function extractFromHtml(html) {
    const source = String(html || '');
    const data = extractAssignedJson(source, 'restaurantenovo');
    if (!data) throw new Error('aiqfome: const restaurantenovo não encontrado');
    return normalizeRestaurant(data, findImageBase(source));
  }

  function extractFromDocument(doc) {
    const source = readPageSource(doc);
    let data = extractAssignedJson(source, 'restaurantenovo');
    const full = doc?.documentElement?.innerHTML || source;
    if (!data) data = extractAssignedJson(full, 'restaurantenovo');
    if (!data) throw new Error('aiqfome: const restaurantenovo não encontrado na página');
    return normalizeRestaurant(data, findImageBase(full));
  }

  return {
    platform: PLATFORM,
    detect,
    extractFromHtml,
    extractFromDocument,
    normalizeRestaurant,
    _internals: {
      extractAssignedJson,
      findImageBase,
      isClosedOnlyReason,
      activeEntity,
      keepItemSize,
      additionsForSize,
      groupsFor
    }
  };
});
