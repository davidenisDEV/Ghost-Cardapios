export const TSV_COLUMNS = Object.freeze([
  'TIPO',
  'NOME',
  'DESCRIÇÃO',
  'VALOR',
  'VALOR DE CUSTO',
  'VALOR PROMOCIONAL',
  'IMAGEM',
  'CODIGO PDV',
  'DISPONIBILIDADE DO ITEM',
  'TIPO COMPLEMENTO',
  'QTDE MINIMA',
  'QTDE MAXIMA',
  'CALCULO DOS COMPLEMENTOS',
  'REAPROVEITAR'
]);

const INACTIVE_STRINGS = new Set([
  '0', 'false', 'inactive', 'inativo', 'disabled', 'desativado',
  'unavailable', 'indisponivel', 'indisponível', 'off', 'hidden', 'oculto'
]);

export function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

export function toArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
}

export function cleanText(value) {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : String(value);
  return text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;|&#38;/gi, '&')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;|&#60;/gi, '<')
    .replace(/&gt;|&#62;/gi, '>')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMoney(raw) {
  if (raw === undefined || raw === null || raw === '') return null;

  if (typeof raw === 'object') {
    return parseMoney(firstDefined(raw.price, raw.value, raw.amount, raw.valor, raw.preco));
  }

  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;

  let text = String(raw).trim().replace(/[^0-9,.-]/g, '');
  if (!text) return null;

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');

  if (lastComma > lastDot) {
    text = text.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && lastComma !== -1) {
    text = text.replace(/,/g, '');
  } else if (lastComma !== -1) {
    text = text.replace(',', '.');
  }

  const number = Number.parseFloat(text);
  return Number.isFinite(number) ? number : null;
}

export function formatPrice(raw) {
  const value = parseMoney(raw);
  return value === null ? '' : value.toFixed(2).replace('.', ',');
}

export function isInactive(entity) {
  if (!entity || typeof entity !== 'object') return false;
  const candidates = [
    entity.status,
    entity.active,
    entity.is_active,
    entity.isActive,
    entity.enabled,
    entity.available,
    entity.disponivel,
    entity.ativo
  ];

  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') continue;
    if (candidate === false || candidate === 0) return true;
    if (typeof candidate === 'string' && INACTIVE_STRINGS.has(candidate.trim().toLowerCase())) return true;
  }
  return false;
}

export function absoluteImageUrl(raw, baseUrl = '') {
  const candidate = firstDefined(
    typeof raw === 'object' ? raw?.url : raw,
    typeof raw === 'object' ? raw?.src : undefined,
    typeof raw === 'object' ? raw?.path : undefined
  );
  if (!candidate) return '';
  try {
    return new URL(String(candidate).trim(), baseUrl || undefined).href;
  } catch {
    return String(candidate).trim();
  }
}

export function positiveInteger(raw, fallback) {
  const number = Number.parseInt(raw, 10);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

export function complementType(min, max, repeatable = false) {
  if (max <= 1) return 'Apenas uma opcao';
  return repeatable ? 'Mais de uma opcao com repeticao' : 'Mais de uma opcao sem repeticao';
}

export function row(type, fields = {}) {
  const values = [
    type,
    fields.name,
    fields.description,
    fields.value,
    fields.cost,
    fields.promotionalValue,
    fields.image,
    fields.pdvCode,
    fields.availability,
    fields.complementType,
    fields.min,
    fields.max,
    fields.calculation,
    fields.reuse
  ];
  return values.map((value) => cleanText(value ?? ''));
}

export function categoryRow(name) {
  return row('Categoria', { name });
}

export function normalizeAvailability(raw, defaultDelivery = false) {
  const text = cleanText(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!text) return defaultDelivery ? 'Delivery' : '';
  const tokens = text.split(/[,;|/]+/).map((value) => value.trim()).filter(Boolean);
  const allowed = new Map([
    ['delivery', 'Delivery'], ['balcao', 'Balcao'], ['mesa', 'Mesa'], ['visualizacao', 'Visualizacao']
  ]);
  for (const token of tokens) if (allowed.has(token)) return allowed.get(token);
  if (['nao', 'n', 'false', '0', 'indisponivel', 'inativo', 'unavailable', 'esgotado'].includes(text)) return 'Visualizacao';
  return 'Delivery';
}

export function productRow(product) {
  return row('Produto', {
    name: product.name,
    description: product.description,
    value: formatPrice(product.price),
    promotionalValue: formatPrice(product.promotionalPrice),
    image: product.image,
    pdvCode: product.code,
    availability: normalizeAvailability(product.availability, true)
  });
}

export function groupRow(group) {
  const min = positiveInteger(group.min, 0);
  const max = positiveInteger(group.max, 1);
  const calcRaw = cleanText(group.calculation || 'Soma').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const reuseRaw = cleanText(group.reuse || 'Nao').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const calculation = calcRaw === 'somar' || calcRaw === 'soma' ? 'Soma'
    : calcRaw === 'media' ? 'Media'
    : calcRaw === 'mais cara' || calcRaw === 'mais caro' ? 'Mais cara'
    : calcRaw === 'mais barato' || calcRaw === 'mais barata' ? 'Mais barato'
    : cleanText(group.calculation || 'Soma');
  const reuse = ['sim', 's', 'true', '1'].includes(reuseRaw) ? 'Sim' : 'Nao';
  return row('Complemento', {
    name: group.name,
    complementType: complementType(min, max, Boolean(group.repeatable)),
    min,
    max,
    calculation,
    reuse
  });
}

export function optionRow(option) {
  return row('Opcao', {
    name: option.name,
    description: option.description,
    value: formatPrice(option.price),
    pdvCode: option.code,
    availability: normalizeAvailability(option.availability, true)
  });
}

export function sanitizeFilename(value) {
  const safe = cleanText(value || 'catalogo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return safe || 'catalogo';
}

export function toTsv(rows) {
  const normalized = [TSV_COLUMNS, ...rows].map((currentRow) => {
    const fixed = Array.from({ length: TSV_COLUMNS.length }, (_, index) => cleanText(currentRow[index] ?? ''));
    return fixed.join('\t');
  });
  return `\uFEFF${normalized.join('\n')}`;
}

export function summarizeRows(rows) {
  const summary = { categories: 0, products: 0, groups: 0, options: 0 };
  for (const currentRow of rows) {
    switch (currentRow[0]) {
      case 'Categoria': summary.categories += 1; break;
      case 'Produto': summary.products += 1; break;
      case 'Complemento': summary.groups += 1; break;
      case 'Opcao': summary.options += 1; break;
      default: break;
    }
  }
  return summary;
}

export function extractionResult({ platform, slug, rows, warnings = [], sourceUrl, apiUrl }) {
  if (!rows.some((currentRow) => currentRow[0] === 'Produto')) {
    throw new Error('Nenhum produto ativo foi encontrado no cardápio.');
  }

  return {
    ok: true,
    platform,
    slug,
    filename: `${sanitizeFilename(slug)}-hermes.tsv`,
    rows,
    tsv: toTsv(rows),
    summary: summarizeRows(rows),
    warnings,
    sourceUrl,
    apiUrl
  };
}
