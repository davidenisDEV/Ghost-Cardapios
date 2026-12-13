import { extractMultipedidos, isMultipedidosUrl } from './multipedidos.js';
import { extractWhatsMenu, isWhatsMenuUrl } from './whatsmenu.js';

function isAiqfomeUrl(rawUrl) {
  try { return /(^|\.)aiqfome\.com$/i.test(new URL(rawUrl).hostname); }
  catch { return false; }
}


function isPedicookUrl(rawUrl) {
  try { return /(^|\.)pedicook\.com$/i.test(new URL(rawUrl).hostname); }
  catch { return false; }
}

function isBrendiUrl(rawUrl) {
  try { return new URL(rawUrl).hostname.toLowerCase() === 'pedido.brendi.com.br'; }
  catch { return false; }
}

export function detectPlatform(rawUrl) {
  if (isAiqfomeUrl(rawUrl)) return 'aiqfome';
  if (isBrendiUrl(rawUrl)) return 'brendi';
  if (isPedicookUrl(rawUrl)) return 'pedicook';
  if (isWhatsMenuUrl(rawUrl)) return 'whatsmenu';
  if (isMultipedidosUrl(rawUrl)) return 'multipedidos';
  return null;
}

export async function extractCatalogFromUrl(rawUrl, fetchImpl = fetch) {
  const platform = detectPlatform(rawUrl);
  if (platform === 'whatsmenu') return extractWhatsMenu(rawUrl, fetchImpl);
  if (platform === 'multipedidos') return extractMultipedidos(rawUrl, fetchImpl);
  throw new Error('Site não reconhecido. Abra um cardápio do WhatsMenu ou Multipedidos/pedir.delivery.');
}
