import {
  absoluteImageUrl,
  categoryRow,
  cleanText,
  extractionResult,
  firstDefined,
  groupRow,
  isInactive,
  optionRow,
  positiveInteger,
  productRow,
  toArray
} from './common.js';

const KNOWN_PATH_PREFIXES = new Set([
  'cardapio', 'menu', 'loja', 'store', 'business', 'estabelecimento',
  'pedido', 'delivery', 'catalogo', 'perfil'
]);

export function isWhatsMenuUrl(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().endsWith('whatsmenu.com.br');
  } catch {
    return false;
  }
}

export function getWhatsMenuSlug(rawUrl) {
  const url = new URL(rawUrl);
  const querySlug = firstDefined(
    url.searchParams.get('slug'),
    url.searchParams.get('store'),
    url.searchParams.get('loja'),
    url.searchParams.get('business')
  );
  if (querySlug) return cleanText(querySlug);

  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const normalized = segment.toLowerCase();
    if (KNOWN_PATH_PREFIXES.has(normalized) && segments[index + 1]) return cleanText(segments[index + 1]);
  }

  const candidate = segments.find((segment) => !KNOWN_PATH_PREFIXES.has(segment.toLowerCase()));
  if (candidate) return cleanText(candidate);

  const hostParts = url.hostname.split('.');
  if (hostParts.length > 3 && hostParts[0] !== 'www') return cleanText(hostParts[0]);
  throw new Error('Não foi possível identificar a loja do WhatsMenu pela URL.');
}

function categoryCollections(payload) {
  return toArray(firstDefined(
    payload?.categories,
    payload?.data?.categories,
    payload?.business?.categories,
    payload?.profile?.categories,
    payload?.data?.business?.categories
  ));
}

function productCollections(category) {
  return toArray(firstDefined(category?.products, category?.items, category?.produtos, category?.itens));
}

function complementCollections(product) {
  return toArray(firstDefined(
    product?.complements,
    product?.complementGroups,
    product?.extras,
    product?.modifiers,
    product?.optionGroups,
    product?.adicionais
  ));
}

function optionCollections(group) {
  return toArray(firstDefined(
    group?.itens,
    group?.items,
    group?.options,
    group?.opcoes,
    group?.extras,
    group?.values
  ));
}

export function normalizeWhatsMenu(payload, context = {}) {
  const rows = [];
  const warnings = [];
  const categories = categoryCollections(payload);

  for (const category of categories) {
    if (!category || typeof category !== 'object' || isInactive(category)) continue;

    const products = productCollections(category).filter((product) => (
      product && typeof product === 'object' && !isInactive(product)
    ));
    if (products.length === 0) continue;

    rows.push(categoryRow(firstDefined(category.name, category.title, category.nome, 'Categoria sem nome')));

    for (const product of products) {
      const basePrice = firstDefined(product.value, product.price, product.preco, product.valor);
      const promoPrice = firstDefined(
        product.promoteValue,
        product.promotionalValue,
        product.salePrice,
        product.precoPromocional,
        product.valor_promocional
      );

      rows.push(productRow({
        name: firstDefined(product.name, product.title, product.nome, 'Produto sem nome'),
        description: firstDefined(product.description, product.descricao, product.details, ''),
        price: basePrice,
        promotionalPrice: Number(promoPrice) > 0 ? promoPrice : null,
        image: absoluteImageUrl(firstDefined(product.image, product.picture, product.photo, product.imagem), context.sourceUrl),
        code: firstDefined(product.pdvCode, product.sku, product.code, product.id, ''),
        availability: 'Delivery,Balcao'
      }));

      for (const group of complementCollections(product)) {
        if (!group || typeof group !== 'object' || isInactive(group)) continue;
        const options = optionCollections(group).filter((option) => (
          option && typeof option === 'object' && !isInactive(option)
        ));
        if (options.length === 0) continue;

        const min = positiveInteger(firstDefined(group.min, group.qtyMin, group.qty_min, group.minimum), 0);
        const max = positiveInteger(firstDefined(group.max, group.qtyMax, group.qty_max, group.maximum), 1);
        rows.push(groupRow({
          name: firstDefined(group.name, group.title, group.nome, 'Opções'),
          min,
          max,
          repeatable: Boolean(firstDefined(group.repeatable, group.allowRepeat, group.repetition, false))
        }));

        for (const option of options) {
          rows.push(optionRow({
            name: firstDefined(option.name, option.title, option.nome, 'Opção sem nome'),
            description: firstDefined(option.description, option.descricao, ''),
            price: firstDefined(option.value, option.price, option.preco, option.valor, 0),
            code: firstDefined(option.pdvCode, option.sku, option.code, option.id, '')
          }));
        }
      }
    }
  }

  if (categories.length === 0) warnings.push('A API respondeu, mas nenhuma coleção de categorias conhecida foi encontrada.');
  return { rows, warnings };
}

export async function extractWhatsMenu(rawUrl, fetchImpl = fetch) {
  const slug = getWhatsMenuSlug(rawUrl);
  const apiUrl = `https://api2.whatsmenu.com.br/api/v2/business/${encodeURIComponent(slug)}/profile/`;
  const response = await fetchImpl(apiUrl, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`WhatsMenu respondeu HTTP ${response.status}.`);
  const payload = await response.json();
  const { rows, warnings } = normalizeWhatsMenu(payload, { sourceUrl: rawUrl });
  return extractionResult({
    platform: 'WhatsMenu',
    slug,
    rows,
    warnings,
    sourceUrl: rawUrl,
    apiUrl
  });
}
