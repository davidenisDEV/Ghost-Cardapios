import {
  absoluteImageUrl,
  categoryRow,
  cleanText,
  extractionResult,
  firstDefined,
  formatPrice,
  groupRow,
  isInactive,
  optionRow,
  parseMoney,
  positiveInteger,
  productRow,
  summarizeRows,
  toArray
} from './common.js';

const KNOWN_PREFIXES = new Set([
  'loja', 'store', 'cardapio', 'menu', 'pedido', 'delivery', 'catalogo',
  'restaurante', 'estabelecimento', 'app', 'green'
]);
const RESERVED_MENU_KEYS = new Set([
  'extras', 'settings', 'config', 'configuration', 'metadata', 'meta',
  'store', 'business', 'establishment', 'delivery', 'payments', 'banners'
]);

const PRODUCT_KEYS = [
  'items', 'products', 'produtos', 'itens', 'menu_items', 'menuItems',
  'catalogItems', 'catalog_items'
];
const GROUP_KEYS = [
  'extras', 'complements', 'complementos', 'modifiers', 'optionGroups',
  'option_groups', 'adicionais', 'groups', 'grupos', 'choices', 'sections'
];
const OPTION_KEYS = [
  'options', 'items', 'opcoes', 'itens', 'values', 'extras', 'choices',
  'flavors', 'sabores'
];
const SIZE_KEYS = [
  'sizes', 'tamanhos', 'variations', 'variacoes', 'formats', 'formatos',
  'pizzaSizes', 'pizza_sizes'
];
const FLAVOR_KEYS = [
  'flavors', 'sabores', 'pizzaFlavors', 'pizza_flavors', 'flavour', 'flavours'
];
const BORDER_KEYS = [
  'borders', 'bordas', 'edges', 'recheiosBorda', 'recheios_borda',
  'crustDoughs', 'crust_doughs', 'crustDough', 'crust_dough',
  'pizzaCrusts', 'pizza_crusts', 'stuffedCrusts', 'stuffed_crusts'
];
const DOUGH_KEYS = ['doughs', 'massas', 'crusts', 'massa'];

export function isMultipedidosUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.endsWith('pedir.delivery') || host.endsWith('multipedidos.com.br');
  } catch {
    return false;
  }
}

export function getMultipedidosSlug(rawUrl) {
  const url = new URL(rawUrl);
  const querySlug = firstDefined(
    url.searchParams.get('slug'),
    url.searchParams.get('store'),
    url.searchParams.get('loja'),
    url.searchParams.get('restaurant')
  );
  if (querySlug) return cleanText(querySlug);

  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (KNOWN_PREFIXES.has(segment.toLowerCase()) && segments[index + 1]) {
      return cleanText(segments[index + 1]);
    }
  }

  const ignored = new Set(['index.html', 'cardapio.json']);
  const candidates = segments.filter((segment) => (
    !KNOWN_PREFIXES.has(segment.toLowerCase()) && !ignored.has(segment.toLowerCase())
  ));
  if (candidates.length > 0) return cleanText(candidates.at(-1));

  const hostParts = url.hostname.split('.');
  if (hostParts.length > 2 && !['www', 'cardapio', 'api'].includes(hostParts[0])) return cleanText(hostParts[0]);
  throw new Error('Não foi possível identificar a loja do Multipedidos pela URL.');
}

function locateMenu(payload) {
  return firstDefined(
    payload?.cardapio?.menu,
    payload?.data?.cardapio?.menu,
    payload?.restaurant?.cardapio?.menu,
    payload?.restaurant?.menu,
    payload?.menu,
    payload?.data?.menu,
    payload?.cardapio,
    payload?.data
  );
}

function entityName(entity, fallback = '') {
  return cleanText(firstDefined(
    entity?.name, entity?.title, entity?.nome, entity?.label, entity?.description_name,
    entity?.sizeName, entity?.flavorName, entity?.descricao_nome, fallback
  ));
}

function entityDescription(entity) {
  let value = cleanText(firstDefined(entity?.description, entity?.descricao, entity?.details, entity?.subtitle, ''));

  // Alguns payloads do MultiPedidos salvam a descrição inteira já entre aspas
  // (ex.: " Calabresa e cebola " ou apenas ""). Essas aspas são conteúdo do
  // JSON, não delimitadores de CSV; removê-las aqui evita células como """texto""".
  for (let pass = 0; pass < 2 && value.length >= 2; pass += 1) {
    const first = value[0];
    const last = value[value.length - 1];
    const paired = (
      (first === '"' && last === '"') ||
      (first === '“' && last === '”') ||
      (first === '‘' && last === '’')
    );
    if (!paired) break;
    value = cleanText(value.slice(1, -1));
  }

  return value;
}

function entityCode(entity) {
  return firstDefined(entity?.pdvCode, entity?.pdv_code, entity?.sku, entity?.code, entity?.id, '');
}

function looksLikeImageValue(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text) return false;
  return (
    /^https?:\/\//i.test(text) ||
    /^\//.test(text) ||
    /(?:images\.multipedidos\.com\.br|\.(?:png|jpe?g|webp|gif|avif))(?:[?#].*)?$/i.test(text)
  );
}

function deepImageCandidate(root, maxDepth = 4) {
  if (!root || typeof root !== 'object') return '';
  const seen = new WeakSet();
  const strongKey = /(?:^|_)(?:image|imagem|img|photo|foto|picture|thumbnail|thumb|cover)(?:$|_)/i;
  const weakKey = /(?:image|imagem|photo|foto|picture|thumbnail|thumb|media|arquivo|file|url)/i;
  let fallback = '';

  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > maxDepth || seen.has(node)) return '';
    seen.add(node);

    // Primeiro prioriza campos semanticamente ligados a imagem.
    for (const [key, value] of Object.entries(node)) {
      if (!strongKey.test(key)) continue;
      if (looksLikeImageValue(value)) return value;
      if (value && typeof value === 'object') {
        const direct = firstDefined(value.url, value.src, value.path, value.href, value.original, value.large, value.lg, value.thumb);
        if (looksLikeImageValue(direct)) return direct;
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string' && looksLikeImageValue(value)) {
        if (weakKey.test(key)) return value;
        if (!fallback && /images\.multipedidos\.com\.br\/(?:products|product|items)\//i.test(value)) fallback = value;
      } else if (value && typeof value === 'object') {
        const nested = walk(value, depth + 1);
        if (nested) return nested;
      }
    }
    return '';
  }

  return walk(root, 0) || fallback;
}

function normalizeMultipedidosImage(raw, sourceUrl) {
  const candidate = firstDefined(
    typeof raw === 'object' ? raw?.url : raw,
    typeof raw === 'object' ? raw?.src : undefined,
    typeof raw === 'object' ? raw?.path : undefined,
    typeof raw === 'object' ? raw?.href : undefined
  );
  if (!candidate) return '';

  const text = cleanText(String(candidate));
  if (!text) return '';

  // O payload do MultiPedidos frequentemente envia somente o hash da imagem.
  // Tratar esse hash como URL relativa cria algo inválido como
  // pedir.delivery/app/<slug>/<hash>. A CDN real usa products/<hash>/thumb_<hash>.jpg.
  const bareHash = text.match(/^(?:thumb_)?([a-f0-9]{40,128})(?:\.(?:png|jpe?g|webp))?$/i);
  if (bareHash) {
    const hash = bareHash[1];
    return `https://images.multipedidos.com.br/products/${hash}/thumb_${hash}.jpg`;
  }

  // Corrige URLs relativas já montadas incorretamente em versões anteriores.
  const wrongRelative = text.match(/(?:^|\/)([a-f0-9]{40,128})$/i);
  if (/pedir\.delivery/i.test(text) && wrongRelative) {
    const hash = wrongRelative[1];
    return `https://images.multipedidos.com.br/products/${hash}/thumb_${hash}.jpg`;
  }

  if (/^\/?products\/[a-f0-9]{40,128}/i.test(text)) {
    return new URL(text.replace(/^\//, ''), 'https://images.multipedidos.com.br/').href;
  }

  return absoluteImageUrl(text, sourceUrl);
}

function entityImage(entity, sourceUrl) {
  const direct = firstDefined(
    entity?.image,
    entity?.picture,
    entity?.photo,
    entity?.imagem,
    entity?.image_url,
    entity?.imageUrl,
    entity?.imageURL,
    entity?.productImage,
    entity?.product_image,
    entity?.photoUrl,
    entity?.photo_url,
    entity?.foto,
    entity?.fotoUrl,
    entity?.foto_url,
    entity?.thumbnail,
    entity?.thumb,
    toArray(entity?.images)[0],
    toArray(entity?.pictures)[0],
    toArray(entity?.photos)[0],
    deepImageCandidate(entity)
  );
  return normalizeMultipedidosImage(direct, sourceUrl);
}

function directPrice(entity) {
  return firstDefined(
    entity?.price,
    entity?.value,
    entity?.preco,
    entity?.valor,
    entity?.amount,
    entity?.salePrice,
    entity?.sale_price,
    entity?.priceFrom,
    entity?.price_from,
    entity?.startingPrice,
    entity?.starting_price
  );
}

function looksLikeProduct(entity) {
  if (!entity || typeof entity !== 'object') return false;
  const hasName = Boolean(entityName(entity));
  const commercialKeys = [
    ...SIZE_KEYS, ...FLAVOR_KEYS, ...GROUP_KEYS,
    'price', 'value', 'preco', 'valor', 'amount', 'prices', 'precos'
  ];
  const hasCommercialField = commercialKeys.some((key) => entity[key] !== undefined && entity[key] !== null);
  return hasName && hasCommercialField;
}

function productList(category) {
  for (const key of PRODUCT_KEYS) {
    const products = toArray(category?.[key]);
    if (products.length > 0) return products;
  }
  return looksLikeProduct(category) ? [category] : [];
}

function sectionEntries(menu) {
  const preferred = ['general', 'combos'];
  const keys = [
    ...preferred.filter((key) => menu?.[key] !== undefined),
    ...Object.keys(menu || {}).filter((key) => !preferred.includes(key) && key !== 'pizzas')
  ];

  return keys
    .filter((key) => !RESERVED_MENU_KEYS.has(key.toLowerCase()))
    .flatMap((key) => toArray(menu[key]).map((entry) => ({ section: key, entry })));
}

function globalExtrasByProduct(menu) {
  const map = new Map();
  const sources = [menu?.extras, menu?.complements, menu?.complementos, menu?.modifiers, menu?.optionGroups, menu?.option_groups];
  for (const source of sources) {
    for (const extra of toArray(source)) {
      if (!extra || typeof extra !== 'object') continue;
      const relationIds = [
        extra.product_id, extra.productId, extra.produto_id, extra.produtoId,
        extra.item_id, extra.itemId, extra.pizza_id, extra.pizzaId,
        extra.size_id, extra.sizeId, extra.format_id, extra.formatId,
        extra.product_code, extra.productCode, extra.product_sku, extra.productSku,
        ...toArray(extra.product_ids), ...toArray(extra.productIds),
        ...toArray(extra.produto_ids), ...toArray(extra.produtoIds),
        ...toArray(extra.pizza_ids), ...toArray(extra.pizzaIds),
        ...toArray(extra.item_ids), ...toArray(extra.itemIds)
      ].filter((value) => value !== undefined && value !== null && value !== '');

      for (const relationId of relationIds) {
        const key = cleanText(String(relationId)).toLowerCase();
        if (!key) continue;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(extra);
      }
    }
  }
  return map;
}

function inlineGroups(product) {
  const groups = [];
  for (const key of GROUP_KEYS) groups.push(...toArray(product?.[key]));
  return groups;
}

function groupOptions(group) {
  for (const key of OPTION_KEYS) {
    const options = toArray(group?.[key]);
    if (options.length > 0) return options;
  }
  return [];
}

function collectByKeys(root, keys, maxDepth = 4) {
  const wanted = new Set(keys);
  const result = [];
  const seen = new WeakSet();

  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > maxDepth) return;
    if (seen.has(node)) return;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      if (wanted.has(key)) {
        const arr = toArray(value).filter((entry) => entry && typeof entry === 'object');
        if (arr.length) result.push(...arr);
      }
      if (value && typeof value === 'object') walk(value, depth + 1);
    }
  }

  walk(root, 0);
  return dedupeObjects(result);
}

function sizeOptions(product) {
  const sizes = collectByKeys(product, SIZE_KEYS, 2);
  return sizes
    .filter((size) => !isInactive(size) && entityName(size))
    .map((size) => ({
      name: entityName(size),
      price: directPrice(size),
      code: entityCode(size),
      raw: size
    }));
}

function basePriceForProduct(product, sizes = []) {
  const direct = directPrice(product);
  if (direct !== undefined) return direct;
  const numericPrices = sizes.map((size) => parseMoney(size.price)).filter((value) => value !== null);
  return numericPrices.length ? Math.min(...numericPrices) : null;
}

function dedupeObjects(items) {
  const seenRefs = new WeakSet();
  const seenIds = new Set();
  const result = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (seenRefs.has(item)) continue;
    seenRefs.add(item);
    const id = firstDefined(item.id, item.code, item.sku, item.extra_id, item.product_id);
    const identity = id === undefined ? '' : String(id);
    if (identity && seenIds.has(identity)) continue;
    if (identity) seenIds.add(identity);
    result.push(item);
  }
  return result;
}

function dedupeGroups(groups) {
  const seen = new Set();
  const result = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const identity = cleanText(String(firstDefined(group.id, group.extra_id, entityName(group), ''))).toLowerCase();
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    result.push(group);
  }
  return result;
}

function getGroupLimits(group, fallbackMin = 0, fallbackMax = 1) {
  const min = positiveInteger(firstDefined(
    group?.qtyMin, group?.qty_min, group?.min, group?.minimum,
    group?.minItems, group?.min_items, group?.requiredQuantity
  ), fallbackMin);
  const max = positiveInteger(firstDefined(
    group?.qtyMax, group?.qty_max, group?.max, group?.maximum,
    group?.maxItems, group?.max_items, group?.maximumQuantity
  ), fallbackMax);
  return { min, max: Math.max(min, max || fallbackMax) };
}

function explicitGroupsForProduct(product, extrasMap) {
  const productIds = new Set([
    ...identifiers(product),
    ...genericIdentifierTokens(product)
  ]);
  const related = [];

  // SSR MultiPedidos: product.extras contém IDs numéricos que apontam
  // para menu.extras. Resolver as referências antes da normalização.
  for (const reference of Array.isArray(product?.extras) ? product.extras : []) {
    if (reference === null || typeof reference !== 'object') {
      related.push(...(extrasMap.get(String(reference)) || []));
    }
  }

  // Caminho rápido usado pelo catálogo geral.
  const directId = firstDefined(product?.id, product?.product_id, product?.produto_id, product?.item_id, product?.itemId);
  if (directId !== undefined && extrasMap instanceof Map) {
    related.push(...(extrasMap.get(String(directId)) || []));
  }

  // Algumas estruturas de pizza usam code/sku ou outro identificador no vínculo
  // do grupo. Procura todas as chaves já indexadas sem depender apenas de id.
  if (extrasMap instanceof Map && productIds.size) {
    for (const [key, groups] of extrasMap.entries()) {
      if (!productIds.has(cleanText(String(key)).toLowerCase())) continue;
      related.push(...groups);
    }
  }

  return dedupeGroups([...related, ...inlineGroups(product)]);
}

function appendGroupRows(rows, groups, { skip = null } = {}) {
  for (const group of groups) {
    if (!group || isInactive(group)) continue;
    const groupName = entityName(group, 'Opções');
    if (typeof skip === 'function' && skip(group, groupName)) continue;

    const options = groupOptions(group).filter((option) => (
      option && typeof option === 'object' && !isInactive(option) && entityName(option)
    ));
    if (options.length === 0) continue;

    const { min, max } = getGroupLimits(group);
    rows.push(groupRow({
      name: groupName,
      min,
      max,
      repeatable: Boolean(firstDefined(group.repeatable, group.allow_repeat, group.repetition, Number(group.qtyPerItem) > 1)),
      calculation: firstDefined(group.calculation, group.calculo, group.calc, 'Soma')
    }));

    for (const option of options) {
      rows.push(optionRow({
        name: entityName(option, 'Opção sem nome'),
        description: entityDescription(option),
        price: relationPriceValue(option) ?? directPrice(option) ?? 0,
        code: entityCode(option)
      }));
    }
  }
}

function appendExplicitGroups(rows, product, extrasMap, options = {}) {
  appendGroupRows(rows, explicitGroupsForProduct(product, extrasMap), options);
}

function parseMaxFlavors(...entities) {
  for (const entity of entities) {
    if (!entity || typeof entity !== 'object') continue;
    const direct = firstDefined(
      entity.maxFlavors, entity.max_flavors, entity.flavorsMax, entity.flavors_max,
      entity.maxSabores, entity.max_sabores, entity.qtdSabores, entity.qtd_sabores,
      entity.quantityFlavors, entity.quantity_flavors, entity.qtyFlavors, entity.qty_flavors
    );
    const parsed = positiveInteger(direct, -1);
    if (parsed > 0) return parsed;
    const text = `${entityName(entity)} ${cleanText(entityDescription(entity))}`;
    const match = text.match(/(?:at[eé]\s*)?(\d+)\s*sabor(?:es)?/i);
    if (match) return positiveInteger(match[1], 1);
  }
  return 1;
}

function identifiers(entity) {
  return [
    entity?.id, entity?.code, entity?.sku, entity?.key, entity?.name, entity?.nome,
    entity?.sizeId, entity?.size_id, entity?.tamanhoId, entity?.tamanho_id,
    entity?.productId, entity?.product_id, entity?.produtoId, entity?.produto_id,
    entity?.itemId, entity?.item_id, entity?.pizzaId, entity?.pizza_id,
    entity?.formatId, entity?.format_id, entity?.formatoId, entity?.formato_id
  ]
    .filter((value) => value !== undefined && value !== null && value !== '')
    .map((value) => cleanText(String(value)).toLowerCase());
}

function relationPriceValue(entity) {
  return firstDefined(
    directPrice(entity),
    entity?.extraPrice, entity?.extra_price,
    entity?.additionalPrice, entity?.additional_price,
    entity?.additionalValue, entity?.additional_value,
    entity?.surcharge, entity?.acrescimo, entity?.acréscimo,
    entity?.difference, entity?.differencePrice, entity?.difference_price,
    entity?.priceDifference, entity?.price_difference
  );
}

function genericIdentifierTokens(entity) {
  const result = new Set(identifiers(entity));
  if (!entity || typeof entity !== 'object') return [...result];

  for (const [key, value] of Object.entries(entity)) {
    if (value === undefined || value === null || typeof value === 'object') continue;
    const normalizedKey = cleanText(key).toLowerCase();
    // Campos de configuração como maxFlavors=2 ou averageFlavorPrice=true não
    // são identificadores. Se entrarem no índice relacional, o número "2" pode
    // colidir com o ID real de um sabor e trocar preços entre opções.
    if (/(?:^|_)(?:max|min|qty|qtd|quantity|count|limit|price|preco|valor|amount|calc|average|mean|media)(?:_|$)/i.test(normalizedKey)
      || /(?:max|min|qty|qtd|quantity|count|limit|price|preco|valor|amount|calc|average|mean|media)/i.test(normalizedKey)) continue;
    if (!/(?:id|code|codigo|sku|product|produto|item|size|tamanho|flavor|flavour|sabor|pizza|variation|variacao|format|formato)/i.test(normalizedKey)) continue;
    const token = cleanText(String(value)).toLowerCase();
    if (token) result.add(token);
  }
  return [...result];
}

function buildPizzaRelationPriceIndex(root, sizes, flavors) {
  const knownSizes = new Set(sizes.flatMap((size) => genericIdentifierTokens(size)));
  const knownFlavors = new Set(flavors.flatMap((flavor) => genericIdentifierTokens(flavor)));
  const prices = new Map();
  const seen = new WeakSet();

  function save(tokens, value) {
    const price = parseMoney(value);
    if (price === null) return;
    const sizeHits = [...tokens].filter((token) => knownSizes.has(token));
    const flavorHits = [...tokens].filter((token) => knownFlavors.has(token));
    if (!sizeHits.length || !flavorHits.length) return;

    for (const sizeId of sizeHits) {
      for (const flavorId of flavorHits) {
        const key = `${sizeId}|${flavorId}`;
        const current = prices.get(key);
        // Em payloads redundantes, prefere a relação explicitamente precificada
        // em vez de um zero genérico herdado de outro nível.
        if (current === undefined || (current === 0 && price !== 0)) prices.set(key, price);
      }
    }
  }

  function walk(node, inherited = new Set(), depth = 0, pathToken = '') {
    if (!node || typeof node !== 'object' || depth > 9 || seen.has(node)) return;
    seen.add(node);

    const tokens = new Set(inherited);
    if (pathToken) tokens.add(cleanText(String(pathToken)).toLowerCase());
    for (const token of genericIdentifierTokens(node)) tokens.add(token);

    save(tokens, relationPriceValue(node));

    for (const [key, value] of Object.entries(node)) {
      const keyToken = cleanText(String(key)).toLowerCase();
      if (value && typeof value === 'object') {
        walk(value, tokens, depth + 1, keyToken);
        continue;
      }

      // Alguns cardápios usam mapas do tipo { "1465": 4.00 } dentro do sabor.
      // Só interpreta primitivos como preço quando a chave identifica um
      // tamanho/sabor conhecido ou quando o próprio nome do campo indica preço.
      if (knownSizes.has(keyToken) || knownFlavors.has(keyToken) || /(?:price|preco|valor|amount|acrescimo|additional|extra|surcharge|difference)/i.test(keyToken)) {
        const primitiveTokens = new Set(tokens);
        primitiveTokens.add(keyToken);
        save(primitiveTokens, value);
      }
    }
  }

  walk(root);
  return prices;
}

function priceFromRelationIndex(index, option, size) {
  if (!(index instanceof Map) || !index.size) return null;
  const sizeIds = genericIdentifierTokens(size);
  const flavorIds = genericIdentifierTokens(option);
  for (const sizeId of sizeIds) {
    for (const flavorId of flavorIds) {
      const key = `${sizeId}|${flavorId}`;
      if (index.has(key)) return index.get(key);
    }
  }
  return null;
}

function optionPriceForSize(option, size, relationIndex = null) {
  const sizeIds = new Set(identifiers(size));
  const direct = directPrice(option);

  const containers = [
    option?.prices, option?.precos, option?.values, option?.valores,
    option?.sizes, option?.tamanhos, option?.variations, option?.variacoes,
    option?.products, option?.produtos, option?.items, option?.itens,
    option?.productPrices, option?.product_prices, option?.pricesByProduct, option?.prices_by_product,
    option?.valuesByProduct, option?.values_by_product, option?.pizzaProducts, option?.pizza_products,
    option?.priceBySize, option?.price_by_size, option?.pricesBySize, option?.prices_by_size
  ];

  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    if (!Array.isArray(container)) {
      for (const [key, value] of Object.entries(container)) {
        if (sizeIds.has(cleanText(key).toLowerCase())) {
          const price = parseMoney(value);
          if (price !== null) return price;
          const nestedPrice = parseMoney(directPrice(value));
          if (nestedPrice !== null) return nestedPrice;
        }
      }
    }
    for (const entry of toArray(container)) {
      if (!entry || typeof entry !== 'object') continue;
      const matches = identifiers(entry).some((id) => sizeIds.has(id));
      if (!matches) continue;
      const price = parseMoney(directPrice(entry));
      if (price !== null) return price;
    }
  }

  // Fallback para relações mais profundas, comuns em sabores de pizza, onde
  // o preço fica em um objeto vinculado por product_id/size_id. Só aceita
  // preços em objetos que também contenham um identificador do tamanho/produto.
  const seen = new WeakSet();
  function deepMatch(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 5 || seen.has(node)) return null;
    seen.add(node);

    const nodeIds = identifiers(node);
    if (nodeIds.some((id) => sizeIds.has(id))) {
      const explicit = firstDefined(
        node.price, node.preco, node.valor, node.value, node.amount,
        node.extraPrice, node.extra_price, node.additionalPrice, node.additional_price,
        node.unitPrice, node.unit_price, node.priceValue, node.price_value
      );
      const parsed = parseMoney(explicit);
      if (parsed !== null) return parsed;
    }

    for (const [key, value] of Object.entries(node)) {
      if (sizeIds.has(cleanText(key).toLowerCase())) {
        const parsed = parseMoney(value);
        if (parsed !== null) return parsed;
        const nested = parseMoney(directPrice(value));
        if (nested !== null) return nested;
      }
      if (value && typeof value === 'object') {
        const found = deepMatch(value, depth + 1);
        if (found !== null) return found;
      }
    }
    return null;
  }

  const deep = deepMatch(option);
  if (deep !== null) return deep;

  const relational = priceFromRelationIndex(relationIndex, option, size);
  if (relational !== null) return relational;

  const parsedDirect = parseMoney(direct);
  return parsedDirect;
}

function minimumOptionPrice(options, size, relationIndex = null) {
  const values = options
    .map((option) => optionPriceForSize(option, size, relationIndex))
    .filter((value) => value !== null);
  return values.length ? Math.min(...values) : null;
}

function candidateArrays(root, keys) {
  const direct = [];
  for (const key of keys) direct.push(...toArray(root?.[key]));
  if (direct.length) return dedupeObjects(direct);
  return collectByKeys(root, keys, 4);
}

function candidateArraySources(root, keys, maxDepth = 5) {
  if (!root || typeof root !== 'object') return [];
  const wanted = new Set(keys);
  const sources = [];
  const seen = new WeakSet();

  function walk(node, depth = 0, ancestors = [], path = []) {
    if (!node || typeof node !== 'object' || depth > maxDepth || seen.has(node)) return;
    seen.add(node);

    for (const [key, value] of Object.entries(node)) {
      if (wanted.has(key)) {
        const items = dedupeObjects(toArray(value).filter((entry) => entry && typeof entry === 'object'));
        if (items.length) {
          sources.push({
            key,
            items,
            owner: node,
            ancestors: [...ancestors],
            path: [...path, key]
          });
        }
      }
      if (value && typeof value === 'object') {
        walk(value, depth + 1, [...ancestors, node], [...path, key]);
      }
    }
  }

  walk(root);
  return sources;
}

function normalizedWords(value) {
  return new Set(cleanText(value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !['pizza', 'grande', 'sabor', 'sabores', 'grupo', 'item', 'produto'].includes(word)));
}

function sourceContext(source) {
  const parts = [source?.key, ...(source?.path || [])];
  for (const node of [...(source?.ancestors || []), source?.owner]) {
    if (!node || typeof node !== 'object') continue;
    parts.push(entityName(node));
    parts.push(firstDefined(node.groupName, node.group_name, node.categoryName, node.category_name, ''));
  }
  return cleanText(parts.filter(Boolean).join(' '));
}

function sourceIdentifierAffinity(source, product) {
  const productTokens = new Set(genericIdentifierTokens(product));
  if (!productTokens.size) return 0;
  let hits = 0;
  for (const node of [...(source?.ancestors || []), source?.owner]) {
    for (const token of genericIdentifierTokens(node)) {
      if (productTokens.has(token)) hits += 1;
    }
  }
  return hits;
}

function sourceNameAffinity(source, product) {
  const productWords = normalizedWords(entityName(product));
  if (!productWords.size) return 0;
  const contextWords = normalizedWords(sourceContext(source));
  let hits = 0;
  for (const word of productWords) if (contextWords.has(word)) hits += 1;
  return hits;
}

function sourcePriceStats(source, product, relationIndex = null) {
  let positive = 0;
  let zero = 0;
  let unknown = 0;
  const prices = [];

  for (const option of source?.items || []) {
    // No MultiPedidos o preço real do sabor pode não estar dentro do sabor.
    // Muitas lojas usam uma matriz separada sabor x produto/tamanho. A 0.8.78
    // olhava só directPrice(), classificava esses sabores como zerados e acabava
    // descartando justamente o catálogo correto da Pizza Grande.
    const price = optionPriceForSize(option, product, relationIndex);
    if (price === null) unknown += 1;
    else if (price > 0) { positive += 1; prices.push(price); }
    else zero += 1;
  }

  return {
    positive,
    zero,
    unknown,
    count: (source?.items || []).length,
    minPositive: prices.length ? Math.min(...prices) : null,
    maxPositive: prices.length ? Math.max(...prices) : null
  };
}

function selectPizzaFlavorSources(product, sources, relationIndex = null) {
  const valid = (sources || [])
    .map((source, index) => ({
      source,
      index,
      stats: sourcePriceStats(source, product, relationIndex),
      idAffinity: sourceIdentifierAffinity(source, product),
      nameAffinity: sourceNameAffinity(source, product),
      context: sourceContext(source).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    }))
    .filter((entry) => entry.stats.count > 0);
  if (!valid.length) return [];

  const productName = cleanText(entityName(product)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const isCombo = /\bcombo\b/.test(productName);

  if (isCombo) {
    // Combo de preço fechado: os sabores próprios normalmente não acrescentam
    // valor. Prioriza explicitamente listas chamadas Combo/Promo e, depois, a
    // lista zerada mais coerente. Não usa afinidade de IDs como regra absoluta:
    // ancestrais compartilhados podem carregar IDs de mais de uma pizza.
    const zeroSources = valid.filter((entry) => entry.stats.positive === 0 && entry.stats.count >= 2);
    if (zeroSources.length) {
      zeroSources.sort((a, b) => {
        const aCombo = /combo|promoc|promo/.test(a.context) ? 1 : 0;
        const bCombo = /combo|promoc|promo/.test(b.context) ? 1 : 0;
        return (bCombo - aCombo)
          || (b.idAffinity - a.idAffinity)
          || (b.nameAffinity - a.nameAffinity)
          || (a.stats.count - b.stats.count)
          || (a.index - b.index);
      });
      return [zeroSources[0].source];
    }
  } else {
    // Pizza normal: usa as listas que realmente possuem preço para ESTE tamanho
    // (inclusive quando o preço vem da matriz relacional). Isso mantém juntas
    // as abas legítimas Salgados/Doces e exclui Salgados Combo/promos zeradas.
    const positiveSources = valid.filter((entry) => entry.stats.positive > 0 && !/combo|promoc|promo/.test(entry.context));
    if (positiveSources.length) {
      positiveSources.sort((a, b) => (a.index - b.index));
      return positiveSources.map((entry) => entry.source);
    }

    const anyPositive = valid.filter((entry) => entry.stats.positive > 0);
    if (anyPositive.length) return anyPositive.map((entry) => entry.source);
  }

  // Fallback conservador. A afinidade continua como desempate, mas nunca pode
  // vencer uma fonte que tenha preços relacionais válidos para a pizza atual.
  valid.sort((a, b) => (b.idAffinity - a.idAffinity) || (b.nameAffinity - a.nameAffinity) || (a.index - b.index));
  return [valid[0].source];
}

function selectedPizzaFlavors(product, sources, relationIndex = null) {
  const selectedSources = selectPizzaFlavorSources(product, sources, relationIndex);
  const options = selectedSources.flatMap((source) => source.items || []);
  return dedupeObjects(options).filter((item) => !isInactive(item) && entityName(item));
}

function relatedOptionsByKeys(product, root, keys, maxDepth = 6) {
  if (!root || typeof root !== 'object') return [];
  const sources = candidateArraySources(root, keys, maxDepth);
  if (!sources.length) return [];

  const ranked = sources.map((source, index) => ({
    source,
    index,
    idAffinity: sourceIdentifierAffinity(source, product),
    nameAffinity: sourceNameAffinity(source, product)
  }));
  const maxIdAffinity = Math.max(...ranked.map((entry) => entry.idAffinity));

  let selected = [];
  if (maxIdAffinity > 0) {
    selected = ranked.filter((entry) => entry.idAffinity === maxIdAffinity);
  } else if (ranked.length === 1) {
    // Uma única lista global de bordas costuma ser compartilhada por todos os
    // tamanhos da seção de pizza. Com várias listas e nenhum vínculo explícito,
    // é mais seguro não misturar opções de pizzas diferentes.
    selected = ranked;
  } else {
    const maxNameAffinity = Math.max(...ranked.map((entry) => entry.nameAffinity));
    if (maxNameAffinity > 0) selected = ranked.filter((entry) => entry.nameAffinity === maxNameAffinity);
  }

  return dedupeObjects(selected.flatMap((entry) => entry.source.items || []));
}

function namedGroupOptions(root, regex) {
  if (!root || typeof root !== 'object') return [];
  const groups = collectByKeys(root, GROUP_KEYS, 5);
  const options = [];
  for (const group of groups) {
    const name = cleanText(entityName(group));
    if (!name || !regex.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())) continue;
    options.push(...groupOptions(group));
  }
  return dedupeObjects(options);
}

function bestGlobalComboFlavorFallback(product, roots = []) {
  const globalFlavorSources = [];
  const seenSources = new Set();

  for (const root of roots.filter((entry, index, array) => (
    entry && typeof entry === 'object' && array.indexOf(entry) === index
  ))) {
    for (const source of candidateArraySources(root, FLAVOR_KEYS, 12)) {
      const key = `${source.path?.join('.') || source.key}|${sourceContext(source)}|${(source.items || []).map((item) => cleanText(entityCode(item) || entityName(item))).join(',')}`;
      if (seenSources.has(key)) continue;
      seenSources.add(key);
      globalFlavorSources.push(source);
    }
  }

  const selectedSources = selectPizzaFlavorSources(product, globalFlavorSources, null);
  if (!selectedSources.length) return { flavors: [], source: null, confidence: false };

  const selectedSource = selectedSources[0];
  const flavors = dedupeObjects(selectedSources.flatMap((source) => source.items || []))
    .filter((entry) => !isInactive(entry) && entityName(entry));
  const zeroOnly = flavors.length >= 2 && flavors.every((entry) => {
    const value = optionPriceForSize(entry, product) ?? directPrice(entry) ?? 0;
    return (parseMoney(value) ?? 0) <= 0;
  });
  const context = sourceContext(selectedSource)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const comboMarked = /combo|promoc|promo/.test(context);
  const directAffinity = sourceIdentifierAffinity(selectedSource, product) > 0;
  const confidence = zeroOnly && (comboMarked || directAffinity);

  return { flavors: confidence ? flavors : [], source: selectedSource, confidence };
}

function pizzaContainers(pizzas) {
  if (Array.isArray(pizzas)) {
    return pizzas.filter((entry) => entry && typeof entry === 'object');
  }
  if (pizzas && typeof pizzas === 'object') return [pizzas];
  return [];
}

function pizzaCalculationHint(root) {
  if (!root || typeof root !== 'object') return '';
  const seen = new WeakSet();
  const interestingKey = /(?:calc|calcul|price|pricing|valor|preco|flavor|flavour|sabor|average|media|mean|highest|max|maior|cheapest|min|menor)/i;
  let media = false;
  let highest = false;
  let cheapest = false;

  function inspectText(text) {
    const normalized = cleanText(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!normalized) return;
    if (/(?:media|average|mean)/i.test(normalized)) media = true;
    if (/(?:mais\s+car[oa]|maior|highest|maximum|max(?:imum)?)/i.test(normalized)) highest = true;
    if (/(?:mais\s+barat[oa]|menor|cheapest|minimum|min(?:imum)?)/i.test(normalized)) cheapest = true;
  }

  function walk(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 5 || seen.has(node)) return;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      if (interestingKey.test(key)) {
        inspectText(key);
        if (typeof value === 'string' || typeof value === 'number') inspectText(String(value));
        if (typeof value === 'boolean' && value) inspectText(key);
      }
      if (value && typeof value === 'object') walk(value, depth + 1);
    }
  }

  walk(root);
  // Média é mais específica e deve vencer flags genéricas de max/min que
  // podem aparecer em limites de quantidade do mesmo payload.
  if (media) return 'Media';
  if (highest) return 'Mais cara';
  if (cheapest) return 'Mais barato';
  return '';
}

function normalizePizzaSection(pizzas, context = {}) {
  if (!pizzas || typeof pizzas !== 'object') return { rows: [], warnings: [] };

  const products = [];
  const warnings = [];
  const containers = pizzaContainers(pizzas);
  const payloadCalculation = pizzaCalculationHint(pizzas);

  for (const container of containers) {
    if (isInactive(container)) continue;
    const directProducts = productList(container).filter((item) => !isInactive(item));
    const sizes = candidateArrays(container, SIZE_KEYS).filter((item) => !isInactive(item) && entityName(item));
    const flavorSources = candidateArraySources(container, FLAVOR_KEYS, 5);
    const flavors = dedupeObjects(flavorSources.flatMap((source) => source.items))
      .filter((item) => !isInactive(item) && entityName(item));

    // Formato matriz: tamanhos/produtos + listas de sabores. O pedir.delivery
    // pode guardar várias listas irmãs (pizza normal, combo promocional etc.);
    // cada tamanho seleciona apenas a(s) fonte(s) compatível(is).
    const pizzaSizes = sizes.length ? sizes : directProducts;
    if (pizzaSizes.length && flavors.length) {
      // A relação de preço nem sempre fica dentro do objeto do sabor. Em algumas
      // lojas ela aparece em uma matriz separada contendo IDs do sabor e do
      // produto/tamanho. Indexa o contêiner inteiro antes de montar as linhas.
      const relationPriceIndex = buildPizzaRelationPriceIndex(pizzas, pizzaSizes, flavors);
      for (const size of pizzaSizes) {
        const maxFlavors = parseMaxFlavors(size, container);
        const sizeFlavorSources = candidateArraySources(size, FLAVOR_KEYS, 4);
        let candidateFlavorSources = sizeFlavorSources.length ? [...sizeFlavorSources] : [...flavorSources];

        // Combos podem estar na mesma matriz de tamanhos da Pizza Grande, mas
        // seu grupo `Salgados Combo` pode viver fora do contêiner `pizzas`, em
        // um ramo irmão do payload. Nesse caso a lista local só contém sabores
        // precificados da pizza normal e o seletor nunca chega a ver a lista
        // zerada do combo. Para produtos Combo, inclui também as fontes do
        // payload raiz; selectPizzaFlavorSources continua escolhendo apenas a
        // fonte zerada marcada como Combo/Promo.
        if (/\bcombo\b/i.test(cleanText(entityName(size))) && context.payloadRoot) {
          const seenCandidateSources = new Set(candidateFlavorSources.map((source) => (
            `${source.path?.join('.') || source.key}|${sourceContext(source)}|${(source.items || []).map((item) => cleanText(entityCode(item) || entityName(item))).join(',')}`
          )));
          for (const source of candidateArraySources(context.payloadRoot, FLAVOR_KEYS, 12)) {
            const key = `${source.path?.join('.') || source.key}|${sourceContext(source)}|${(source.items || []).map((item) => cleanText(entityCode(item) || entityName(item))).join(',')}`;
            if (seenCandidateSources.has(key)) continue;
            seenCandidateSources.add(key);
            candidateFlavorSources.push(source);
          }
        }

        const applicableFlavors = selectedPizzaFlavors(
          size,
          candidateFlavorSources,
          relationPriceIndex
        );
        const flavorPrices = applicableFlavors
          .map((flavor) => optionPriceForSize(flavor, size, relationPriceIndex))
          .filter((value) => value !== null);
        const minFlavorPrice = flavorPrices.length ? Math.min(...flavorPrices) : null;
        const sizePrice = parseMoney(directPrice(size));

        // No pedir.delivery é comum o card do tamanho mostrar "A partir de 30"
        // enquanto cada sabor já traz o preço FINAL (30, 33,90, 40...). Nesse
        // modelo, deixar 30 no Produto e também 30+ nas opções duplicaria o
        // valor no importador. Quando o menor sabor é >= ao preço-base, tratamos
        // os sabores como preços completos: Produto=0 e o grupo decide o total.
        const flavorOptionsCarryFullPrice = Boolean(
          flavorPrices.length &&
          minFlavorPrice !== null &&
          (sizePrice === null ? minFlavorPrice > 0 : minFlavorPrice >= sizePrice)
        );
        const price = flavorOptionsCarryFullPrice ? 0 : (sizePrice ?? minFlavorPrice ?? 0);
        products.push({
          kind: 'matrix',
          raw: size,
          container,
          flavors: applicableFlavors,
          maxFlavors,
          price,
          relationPriceIndex,
          flavorOptionsCarryFullPrice
        });
      }
      continue;
    }

    // Formato produto: cada item de pizzas já carrega seus próprios grupos/sabores.
    const candidateProducts = directProducts.length
      ? directProducts
      : toArray(container).filter((item) => looksLikeProduct(item));
    for (const product of candidateProducts) {
      if (!product || typeof product !== 'object' || isInactive(product) || !entityName(product)) continue;
      products.push({ kind: 'product', raw: product, container });
    }

    // Último fallback para estruturas onde os tamanhos ficam um nível abaixo com nomes não padronizados.
    if (!candidateProducts.length && !pizzaSizes.length) {
      const deep = [];
      for (const value of Object.values(container)) {
        for (const item of toArray(value)) {
          if (looksLikeProduct(item) && entityName(item) && !isInactive(item)) deep.push(item);
        }
      }
      for (const product of dedupeObjects(deep)) products.push({ kind: 'product', raw: product, container });
    }
  }

  const unique = [];
  const seen = new Set();
  for (const product of products) {
    const id = cleanText(String(firstDefined(entityCode(product.raw), entityName(product.raw)))).toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(product);
  }

  if (!unique.length) {
    warnings.push('A seção de pizzas existe, mas nenhum produto de pizza pôde ser normalizado.');
    return { rows: [], warnings };
  }

  const rows = [categoryRow('Pizzas')];
  for (const item of unique) {
    const product = item.raw;
    const localSizes = sizeOptions(product);
    rows.push(productRow({
      name: entityName(product, 'Pizza'),
      description: entityDescription(product),
      price: item.kind === 'matrix' ? item.price : basePriceForProduct(product, localSizes),
      promotionalPrice: firstDefined(
        product.promotionalPrice, product.salePrice, product.promoteValue,
        product.precoPromocional, product.valor_promocional
      ),
      image: entityImage(product, context.sourceUrl),
      code: entityCode(product),
      availability: ''
    }));

    const pizzaExtrasMap = context.extrasMap instanceof Map ? context.extrasMap : new Map();
    const explicitGroups = explicitGroupsForProduct(product, pizzaExtrasMap);
    const normalizeGroupName = (value) => cleanText(value)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const isBorderGroupName = (value) => /(?:^|\b)(?:borda|bordas|crust|recheio)(?:\b|$)/i.test(normalizeGroupName(value));
    const isDoughGroupName = (value) => /(?:^|\b)(?:massa|massas|dough)(?:\b|$)/i.test(normalizeGroupName(value));
    const isFlavorGroupName = (value) => /(?:^|\b)(?:sabor|sabores|flavor|flavour)(?:\b|$)/i.test(normalizeGroupName(value));

    // Bordas no MultiPedidos podem ficar fora do objeto de pizza, em extras
    // globais ligados por product_id. Também existem lojas que compartilham uma
    // lista de bordas dentro do contêiner pizzas. Junta somente fontes de borda.
    const explicitBorderGroups = explicitGroups.filter((group) => isBorderGroupName(entityName(group)));
    const borderOptions = dedupeObjects([
      ...candidateArrays(product, BORDER_KEYS),
      ...(item.kind === 'matrix' ? candidateArrays(item.container, BORDER_KEYS) : []),
      ...relatedOptionsByKeys(product, context.catalogRoot, BORDER_KEYS),
      ...namedGroupOptions(product, /(?:^|\b)(?:borda|bordas|crust|recheio)(?:\b|$)/i),
      ...(item.kind === 'matrix' ? namedGroupOptions(item.container, /(?:^|\b)(?:borda|bordas|crust|recheio)(?:\b|$)/i) : []),
      ...namedGroupOptions(pizzas, /(?:^|\b)(?:borda|bordas|crust|recheio)(?:\b|$)/i),
      ...explicitBorderGroups.flatMap((group) => groupOptions(group))
    ]).filter((entry) => !isInactive(entry) && entityName(entry));

    if (borderOptions.length) {
      const explicitLimits = explicitBorderGroups.length ? getGroupLimits(explicitBorderGroups[0], 1, 1) : { min: 1, max: 1 };
      rows.push(groupRow({
        name: 'Escolha a borda',
        min: Math.max(1, explicitLimits.min),
        max: 1,
        calculation: 'Soma'
      }));
      for (const option of borderOptions) {
        rows.push(optionRow({
          name: entityName(option),
          description: entityDescription(option),
          price: relationPriceValue(option) ?? directPrice(option) ?? 0,
          code: entityCode(option)
        }));
      }
    }

    const explicitDoughGroups = explicitGroups.filter((group) => isDoughGroupName(entityName(group)));
    const doughOptions = dedupeObjects([
      ...candidateArrays(product, DOUGH_KEYS),
      ...(item.kind === 'matrix' ? candidateArrays(item.container, DOUGH_KEYS) : []),
      ...relatedOptionsByKeys(product, context.catalogRoot, DOUGH_KEYS),
      ...namedGroupOptions(product, /(?:^|\b)(?:massa|massas|dough)(?:\b|$)/i),
      ...(item.kind === 'matrix' ? namedGroupOptions(item.container, /(?:^|\b)(?:massa|massas|dough)(?:\b|$)/i) : []),
      ...explicitDoughGroups.flatMap((group) => groupOptions(group))
    ]).filter((entry) => !isInactive(entry) && entityName(entry));

    if (doughOptions.length) {
      const explicitLimits = explicitDoughGroups.length ? getGroupLimits(explicitDoughGroups[0], 0, 1) : { min: 0, max: 1 };
      rows.push(groupRow({ name: 'Escolha a massa', min: explicitLimits.min, max: 1, calculation: 'Soma' }));
      for (const option of doughOptions) {
        rows.push(optionRow({
          name: entityName(option),
          description: entityDescription(option),
          price: relationPriceValue(option) ?? directPrice(option) ?? 0,
          code: entityCode(option)
        }));
      }
    }

    if (item.kind === 'matrix') {
      const flavors = item.flavors;
      if (flavors.length) {
        rows.push(groupRow({
          name: 'Escolha os sabores',
          min: 1,
          max: Math.max(1, item.maxFlavors),
          repeatable: false,
          calculation: payloadCalculation || 'Mais cara'
        }));
        for (const flavor of flavors) {
          rows.push(optionRow({
            name: entityName(flavor, 'Sabor'),
            description: entityDescription(flavor),
            price: optionPriceForSize(flavor, product, item.relationPriceIndex) ?? 0,
            code: entityCode(flavor)
          }));
        }
      }
    } else {
      let flavors = candidateArrays(product, FLAVOR_KEYS).filter((entry) => !isInactive(entry) && entityName(entry));

      // Combos de preço fechado podem carregar um flavor inline incompleto
      // (observado no pedir.delivery como um grupo com apenas uma opção), ao
      // mesmo tempo em que o conjunto correto `Salgados Combo` vive no payload
      // raiz. A 0.8.83 só consultava o grupo global quando `flavors.length === 0`,
      // então esse placeholder de uma opção bloqueava o fallback e acabava no CSV.
      // Para Combo, uma fonte global zerada e semanticamente ligada a Combo/Promo
      // é mais confiável do que qualquer lista inline parcial.
      if (/\bcombo\b/i.test(cleanText(entityName(product)))) {
        const candidate = bestGlobalComboFlavorFallback(product, [
          context.payloadRoot,
          context.catalogRoot,
          context.menu,
          pizzas
        ]);
        if (candidate.flavors.length >= 2) {
          flavors = candidate.flavors;
        } else if (flavors.length < 2) {
          // Não exporta um grupo de sabores de Combo com apenas uma opção: isso
          // é um forte sinal de relação/placeholder incorreto da API. O scraper
          // ainda pode recuperar o grupo pelos hints ou pela hidratação ao vivo.
          flavors = [];
        }
      }

      if (flavors.length) {
        const maxFlavors = parseMaxFlavors(product, item.container);
        rows.push(groupRow({
          name: 'Escolha os sabores',
          min: 1,
          max: Math.max(1, maxFlavors),
          repeatable: false,
          calculation: payloadCalculation || 'Mais cara'
        }));
        for (const flavor of flavors) {
          rows.push(optionRow({
            name: entityName(flavor, 'Sabor'),
            description: entityDescription(flavor),
            price: optionPriceForSize(flavor, product) ?? directPrice(flavor) ?? 0,
            code: entityCode(flavor)
          }));
        }
      }
    }

    // Adicionais e demais grupos ligados à pizza precisam ser materializados
    // também no formato matriz. A 0.8.78 só fazia isso para produtos comuns.
    // Exclui borda/massa/sabores porque esses grupos já foram emitidos acima.
    appendGroupRows(rows, explicitGroups, {
      skip: (_group, groupName) => (
        isBorderGroupName(groupName) || isDoughGroupName(groupName) || isFlavorGroupName(groupName)
      )
    });
  }

  return { rows, warnings };
}

function rowIdentity(row) {
  return `${cleanText(row?.[0]).toLowerCase()}|${cleanText(row?.[1]).toLowerCase()}|${cleanText(row?.[7]).toLowerCase()}`;
}

function mergeRows(primary, secondary) {
  const result = [...primary];
  const seenTopLevel = new Set(
    primary
      .filter((row) => row?.[0] === 'Categoria' || row?.[0] === 'Produto')
      .map(rowIdentity)
  );

  let skipChildren = false;
  for (const row of secondary) {
    const type = row?.[0];
    if (type === 'Categoria') {
      skipChildren = false;
      const id = rowIdentity(row);
      if (seenTopLevel.has(id)) continue;
      seenTopLevel.add(id);
      result.push(row);
      continue;
    }

    if (type === 'Produto') {
      const id = rowIdentity(row);
      if (seenTopLevel.has(id)) {
        skipChildren = true;
        continue;
      }
      skipChildren = false;
      seenTopLevel.add(id);
      result.push(row);
      continue;
    }

    // Complementos e opções são parte da estrutura do produto e precisam ser
    // repetidos quando o mesmo nome/código é reutilizado em outro produto.
    // Deduplicá-los globalmente removia o cabeçalho "SABORES" dos combos 2–4
    // e deixava opções órfãs no CSV.
    if (!skipChildren) result.push(row);
  }
  return result;
}


function buildMultipedidosPizzaHints(payload, sourceUrl = '') {
  if (!payload || typeof payload !== 'object') return { flavorGroups: [] };

  const sources = candidateArraySources(payload, FLAVOR_KEYS, 12);
  const groups = [];
  const seen = new Set();

  const maxFlavorsFromNodes = (nodes) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const raw = firstDefined(
        node.maxFlavors, node.max_flavors, node.flavorLimit, node.flavor_limit,
        node.qtdSabores, node.qtd_sabores, node.quantidadeSabores, node.quantidade_sabores,
        node.maxFlavor, node.max_flavor
      );
      const parsed = positiveInteger(raw, 0);
      if (parsed > 0) return parsed;
    }
    return 0;
  };

  for (const source of sources) {
    const contextText = sourceContext(source);
    const normalizedContext = contextText.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/(?:pizza|sabor|sabores|flavor|flavour|combo|promoc|promo)/.test(normalizedContext)) continue;

    const options = dedupeObjects(source.items || [])
      .filter((item) => !isInactive(item) && entityName(item))
      .slice(0, 120)
      .map((item) => ({
        name: entityName(item),
        description: entityDescription(item),
        price: parseMoney(directPrice(item)) ?? 0,
        code: cleanText(String(entityCode(item) ?? '')),
        image: entityImage(item, sourceUrl)
      }));
    if (options.length < 2) continue;

    const nodes = [...(source.ancestors || []), source.owner].filter(Boolean);
    const preferredNameNode = [...nodes].reverse().find((node) => {
      const name = entityName(node).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return /combo|sabor|flavor|flavour|promo/.test(name);
    });
    const name = cleanText(entityName(preferredNameNode) || entityName(source.owner) || source.key || 'Sabores');
    const relationTokens = [...new Set(nodes.flatMap((node) => genericIdentifierTokens(node)))].slice(0, 80);
    const positive = options.filter((option) => Number(option.price) > 0).length;
    const zero = options.filter((option) => Number(option.price) <= 0).length;
    const signature = `${name.toLowerCase()}|${options.map((option) => `${option.code || option.name}:${Number(option.price).toFixed(2)}`).join(',')}`;
    if (seen.has(signature)) continue;
    seen.add(signature);

    groups.push({
      name,
      context: cleanText(contextText),
      maxFlavors: maxFlavorsFromNodes(nodes),
      relationTokens,
      positive,
      zero,
      options
    });
  }

  // Prioriza grupos de combo e limita o payload que atravessa chrome.runtime.
  groups.sort((a, b) => {
    const ac = /combo|promoc|promo/i.test(`${a.name} ${a.context}`) ? 1 : 0;
    const bc = /combo|promoc|promo/i.test(`${b.name} ${b.context}`) ? 1 : 0;
    return (bc - ac) || (b.options.length - a.options.length) || a.name.localeCompare(b.name);
  });

  return { flavorGroups: groups.slice(0, 60) };
}

function mergeMultipedidosHints(hintsList) {
  const merged = [];
  const seen = new Set();
  for (const hints of hintsList || []) {
    for (const group of hints?.flavorGroups || []) {
      const signature = `${cleanText(group?.name).toLowerCase()}|${(group?.options || []).map((option) => `${cleanText(option?.code || option?.name)}:${Number(option?.price || 0).toFixed(2)}`).join(',')}`;
      if (!signature || seen.has(signature)) continue;
      seen.add(signature);
      merged.push(group);
    }
  }
  return { flavorGroups: merged.slice(0, 80) };
}

// Estrutura Angular SSR do pedir.delivery: grupos são referências por ID.
// Nunca transformar IDs de grupos em opções sem nome.
function normalizeSsrPizzaMenu(menu, sourceUrl) {
  const pizza = menu?.pizzas;
  if (!Array.isArray(pizza?.sizes) || !Array.isArray(pizza?.flavorCategories)) return null;
  const categoryById = new Map(pizza.flavorCategories.map(c => [String(c.id), c]));
  const rows = [categoryRow('Pizzas')];
  const extras = pizza.extras || {};
  for (const size of pizza.sizes) {
    if (isInactive(size) || !entityName(size)) continue;
    rows.push(productRow({name: entityName(size), description: entityDescription(size), price: directPrice(size) ?? 0, image: entityImage(size, sourceUrl), code: entityCode(size), availability: ''}));
    const flavorOptions = new Map();
    for (const association of toArray(size.flavors)) {
      const category = categoryById.get(String(association.flavorCategoryID));
      if (!category) continue;
      const fraction = toArray(association.fractions).find(f => Number(f.pizzaPart) === 1) || toArray(association.fractions)[0];
      const exceptions = new Map(toArray(fraction?.exception).map(x => [String(x.flavorID), x]));
      for (const flavor of toArray(category.flavors)) {
        if (isInactive(flavor) || !entityName(flavor)) continue;
        const override = exceptions.get(String(flavor.id));
        const price = override ? (parseMoney(override.price) ?? 0) : (parseMoney(fraction?.price) ?? 0);
        const key = String(flavor.id);
        if (!flavorOptions.has(key)) flavorOptions.set(key, {flavor, price});
      }
    }
    if (flavorOptions.size) {
      rows.push(groupRow({name:'Escolha os sabores',min:positiveInteger(size.minFlavors,1),max:positiveInteger(size.maxFlavors,1),calculation:'Mais cara'}));
      for (const {flavor,price} of flavorOptions.values()) rows.push(optionRow({name:entityName(flavor),description:entityDescription(flavor),price,code:entityCode(flavor)}));
    }
    for (const [kind, field, label] of [['crust','crustCategories','Escolha a borda'],['dough','doughCategories','Escolha a massa'],['additionalToppings','additionalToppingsCategories','Ingredientes adicionais']]) {
      const ids = new Set(toArray(size[field]).map(String));
      if (!ids.size && size[kind]) ids.add(String(size[kind]));
      const categories = toArray(extras[kind]).filter(c => ids.has(String(c.id)));
      const opts = [];
      const overrides = new Map(toArray(size[kind === 'crust' ? 'crustExceptions' : kind === 'dough' ? 'doughExceptions' : 'additionalToppingsExceptions']).map(x => [String(x.itemID),x]));
      const sizeItems = new Map(toArray(size.items?.[kind === 'additionalToppings' ? 'additionalTopping' : kind]).map(x => [String(x.itemID),x]));
      for (const category of categories) for (const option of toArray(category.options)) {
        if (isInactive(option) || !entityName(option)) continue;
        const relation = sizeItems.get(String(option.id)) || overrides.get(String(option.id));
        if (relation && isInactive(relation)) continue;
        opts.push({option,price:relation?.price ?? option.price ?? 0});
      }
      // A API pode listar o mesmo item mais de uma vez com IDs diferentes
      // (ex.: SEM BORDA). Deduplicar somente nome + preço dentro do grupo.
      const seenOptions = new Set();
      const uniqueOpts = opts.filter(({option,price}) => {
        const key = `${entityName(option).trim().toLocaleLowerCase('pt-BR')}|${parseMoney(price) ?? 0}`;
        if (seenOptions.has(key)) return false;
        seenOptions.add(key);
        return true;
      });
      if (!uniqueOpts.length) continue;
      rows.push(groupRow({name:categories.length === 1 ? entityName(categories[0],label) : label,min:0,max:kind === 'additionalToppings' ? uniqueOpts.length : 1,calculation:'Soma'}));
      for (const {option,price} of uniqueOpts) rows.push(optionRow({name:entityName(option),price,code:entityCode(option)}));
    }
  }
  return rows.length > 1 ? rows : null;
}

function addSsrReferencedExtras(rows, menu) {
  const byId = new Map(toArray(menu?.extras).map(group => [String(group.id),group]));
  const combos = new Map(toArray(menu?.combos).map(combo => [String(combo.id),combo]));
  const out = [];
  for (let i=0;i<rows.length;i++) {
    const row=rows[i]; out.push(row);
    if (row?.[0] !== 'Produto') continue;
    const combo=combos.get(String(row[7]));
    if (!combo) continue;
    const groups=toArray(combo.extras).map(id=>byId.get(String(id))).filter(Boolean);
    appendGroupRows(out,groups);
  }
  return out;
}

export function normalizeMultipedidos(payload, context = {}) {
  const menu = locateMenu(payload);
  if (!menu || typeof menu !== 'object') throw new Error('Menu não encontrado no JSON do Multipedidos.');

  let rows = [];
  const warnings = [];
  const catalogRoot = firstDefined(
    payload?.cardapio,
    payload?.data?.cardapio,
    payload?.restaurant?.cardapio,
    payload?.restaurant,
    payload?.data,
    payload
  );
  const extrasMap = new Map();
  const extrasRoots = [menu, catalogRoot, payload?.restaurant, payload?.data, payload]
    .filter((root, index, array) => root && typeof root === 'object' && array.indexOf(root) === index);
  // Índice de grupos globais por ID, além dos vínculos por produto.
  // Necessário para o formato SSR (general[].products[].extras = [id, ...]).
  for (const group of toArray(menu?.extras)) {
    if (!group || typeof group !== 'object' || group.id == null) continue;
    const key = String(group.id);
    if (!extrasMap.has(key)) extrasMap.set(key, []);
    extrasMap.get(key).push(group);
  }
  for (const root of extrasRoots) {
    const current = globalExtrasByProduct(root);
    for (const [key, groups] of current.entries()) {
      if (!extrasMap.has(key)) extrasMap.set(key, []);
      extrasMap.get(key).push(...groups);
    }
  }
  for (const [key, groups] of extrasMap.entries()) extrasMap.set(key, dedupeGroups(groups));
  const entries = sectionEntries(menu);

  for (const { section, entry: category } of entries) {
    if (!category || typeof category !== 'object' || isInactive(category)) continue;
    const products = productList(category).filter((product) => (
      product && typeof product === 'object' && !isInactive(product)
    ));
    if (products.length === 0) continue;

    const categoryName = section === 'combos'
      ? 'Combos'
      : firstDefined(
        category.name,
        category.title,
        category.nome,
        section === 'general' ? 'Cardápio' : section
      );
    const categoryRows = [categoryRow(categoryName)];

    for (const product of products) {
      const sizes = sizeOptions(product);
      categoryRows.push(productRow({
        name: entityName(product, 'Produto sem nome'),
        description: entityDescription(product),
        price: basePriceForProduct(product, sizes),
        promotionalPrice: firstDefined(
          product.promotionalPrice,
          product.salePrice,
          product.promoteValue,
          product.precoPromocional,
          product.valor_promocional
        ),
        image: entityImage(product, context.sourceUrl),
        code: entityCode(product),
        availability: ''
      }));

      if (sizes.length > 0) {
        categoryRows.push(groupRow({ name: 'Escolha o tamanho', min: 1, max: 1 }));
        for (const size of sizes) categoryRows.push(optionRow(size));
      }

      appendExplicitGroups(categoryRows, product, extrasMap);
    }

    rows = mergeRows(rows, categoryRows);
  }

  if (menu?.pizzas !== undefined && (Array.isArray(menu.pizzas) ? menu.pizzas.length > 0 : toArray(menu.pizzas?.sizes).length > 0 || toArray(menu.pizzas?.products).length > 0 || toArray(menu.pizzas?.items).length > 0)) {
    const pizzaResult = normalizePizzaSection(menu.pizzas, { ...context, extrasMap, menu, catalogRoot, payloadRoot: payload });
    rows = mergeRows(pizzaResult.rows, rows);
    warnings.push(...pizzaResult.warnings);
  }

  const ssrPizzaRows = normalizeSsrPizzaMenu(menu, context.sourceUrl);
  if (ssrPizzaRows) {
    const start = rows.findIndex(row => row?.[0] === 'Categoria' && row?.[1] === 'Pizzas');
    if (start >= 0) {
      let end = start + 1;
      while (end < rows.length && rows[end]?.[0] !== 'Categoria') end++;
      rows.splice(start, end-start, ...ssrPizzaRows);
    } else rows.unshift(...ssrPizzaRows);
  }
  if (Array.isArray(menu?.extras) && Array.isArray(menu?.combos)) rows = addSsrReferencedExtras(rows,menu);

  if (!entries.length && menu?.pizzas === undefined) {
    warnings.push('Nenhuma seção de catálogo reconhecida foi encontrada no menu.');
  }
  if (rows.some((currentRow) => currentRow[0] === 'Opcao' && formatPrice(currentRow[3]) === '')) {
    warnings.push('Algumas opções não possuíam preço reconhecível e foram exportadas com valor vazio.');
  }

  const pizzaOptionRows = [];
  let insidePizza = false;
  for (const currentRow of rows) {
    if (currentRow?.[0] === 'Categoria') {
      insidePizza = cleanText(currentRow?.[1]).toLowerCase() === 'pizzas';
      continue;
    }
    if (insidePizza && currentRow?.[0] === 'Opcao') pizzaOptionRows.push(currentRow);
  }
  if (pizzaOptionRows.length && pizzaOptionRows.every((row) => (parseMoney(row?.[3]) ?? 0) === 0)) {
    warnings.push('Os sabores de pizza foram encontrados, mas todos ficaram com valor 0,00; o payload desta loja pode usar outra relação de preço por tamanho.');
  }

  // Evita associar o mesmo subitem mais de uma vez ao mesmo complemento.
  // IDs diferentes podem representar nomes equivalentes no importador.
  const uniqueRows = [];
  let optionNames = new Set();
  let removedDuplicateOptions = 0;
  const normalizedOptionName = (value) => cleanText(value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR');
  for (const row of rows) {
    if (row?.[0] === 'Produto' || row?.[0] === 'Categoria' || row?.[0] === 'Complemento') optionNames = new Set();
    if (row?.[0] === 'Opcao') {
      const key = normalizedOptionName(row[1]);
      if (key && optionNames.has(key)) {
        removedDuplicateOptions += 1;
        continue;
      }
      if (key) optionNames.add(key);
    }
    uniqueRows.push(row);
  }
  if (removedDuplicateOptions) warnings.push(`MultiPedidos: ${removedDuplicateOptions} opção(ões) duplicada(s) no mesmo complemento removida(s) para evitar rejeição na importação.`);
  rows.splice(0, rows.length, ...uniqueRows);

  // Exportação Cardápio Web: disponibilidade deve permanecer realmente vazia.
  for (const row of rows) if (row?.[0] === 'Produto' || row?.[0] === 'Opcao') row[8] = '';
  return { rows, warnings };
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache'
    }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function resultScore(rows) {
  const summary = summarizeRows(rows);
  const validImages = rows.filter((row) => (
    row?.[0] === 'Produto' && /^https:\/\/images\.multipedidos\.com\.br\//i.test(cleanText(row?.[6]))
  )).length;
  const pricedOptions = rows.filter((row) => (
    row?.[0] === 'Opcao' && (parseMoney(row?.[3]) ?? 0) > 0
  )).length;
  const described = rows.filter((row) => cleanText(row?.[2])).length;

  // Em empate de quantidade, prefere a fonte que realmente trouxe preços de
  // opções e imagens válidas. Isso evita escolher a CDN só por vir primeiro.
  return (
    summary.products * 100000 +
    summary.categories * 10000 +
    summary.groups * 1000 +
    summary.options * 100 +
    pricedOptions * 20 +
    validImages * 5 +
    described
  );
}

export function selectMultipedidosPayloads(rawUrl, payloadCandidates = []) {
  const slug = getMultipedidosSlug(rawUrl);
  const candidates = [];
  const errors = [];

  for (const candidate of payloadCandidates) {
    const apiUrl = cleanText(candidate?.apiUrl || candidate?.url || 'payload da página');
    try {
      const payload = candidate?.payload ?? candidate?.data ?? candidate;
      const normalized = normalizeMultipedidos(payload, { sourceUrl: rawUrl, apiUrl });
      if (!normalized.rows.some((row) => row[0] === 'Produto')) {
        throw new Error('nenhum produto normalizado');
      }
      candidates.push({
        apiUrl,
        ...normalized,
        score: resultScore(normalized.rows),
        hints: buildMultipedidosPizzaHints(payload, rawUrl)
      });
    } catch (error) {
      errors.push(`${apiUrl}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!candidates.length) {
    throw new Error(`Nenhum payload válido do Multipedidos/pedir.delivery pôde ser normalizado. ${errors.join(' | ')}`);
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected = candidates[0];
  const warnings = [...selected.warnings];
  if (candidates.length > 1 && selected.score !== candidates[1].score) {
    warnings.push(`Hermes comparou as fontes disponíveis e escolheu o catálogo mais completo (${selected.apiUrl}).`);
  }

  const result = extractionResult({
    platform: 'Multipedidos',
    slug,
    rows: selected.rows,
    warnings,
    sourceUrl: rawUrl,
    apiUrl: selected.apiUrl
  });
  result.multipedidosHints = mergeMultipedidosHints(candidates.map((candidate) => candidate.hints));
  return result;
}

export async function extractMultipedidos(rawUrl, fetchImpl = fetch) {
  const slug = getMultipedidosSlug(rawUrl);
  const urls = [
    `https://cardapio.multipedidos.com.br/${encodeURIComponent(slug)}/cardapio.json`,
    `https://api.multipedidos.com.br/restaurant/data/v2/${encodeURIComponent(slug)}`
  ];

  const candidates = [];
  const errors = [];

  for (const apiUrl of urls) {
    try {
      const payload = await fetchJson(fetchImpl, apiUrl);
      const normalized = normalizeMultipedidos(payload, { sourceUrl: rawUrl, apiUrl });
      if (!normalized.rows.some((row) => row[0] === 'Produto')) {
        throw new Error('nenhum produto normalizado');
      }
      candidates.push({
        apiUrl,
        ...normalized,
        score: resultScore(normalized.rows),
        hints: buildMultipedidosPizzaHints(payload, rawUrl)
      });
    } catch (error) {
      errors.push(`${apiUrl}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!candidates.length) {
    throw new Error(`Não foi possível obter o cardápio do Multipedidos. ${errors.join(' | ')}`);
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected = candidates[0];
  const warnings = [...selected.warnings];

  if (candidates.length > 1) {
    const other = candidates[1];
    if (selected.score !== other.score) {
      warnings.push(`Hermes comparou CDN/API e escolheu a fonte com catálogo mais completo (${selected.apiUrl}).`);
    }
  } else if (errors.length) {
    warnings.push(`Uma das fontes do Multipedidos falhou; foi usado o fallback disponível. ${errors.join(' | ')}`);
  }

  const result = extractionResult({
    platform: 'Multipedidos',
    slug,
    rows: selected.rows,
    warnings,
    sourceUrl: rawUrl,
    apiUrl: selected.apiUrl
  });
  result.multipedidosHints = mergeMultipedidosHints(candidates.map((candidate) => candidate.hints));
  return result;
}
