(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "sjinformatica";
  const Utils = window.CardapioExt.Utils;
  const DETAIL_CONCURRENCY = 3;
  const FETCH_ATTEMPTS = 2;
  const DETAIL_CACHE_PREFIX = "hermes_sj_detail_cache_v1";
  let closedStoreDetected = false;
  let closedStoreMessage = "";

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value || "");
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function norm(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function clone(value) {
    try { return JSON.parse(JSON.stringify(value)); }
    catch (_) { return value; }
  }

  function isClosedStoreHtml(html) {
    const body = String(html || "");
    return /Hoje\s+n[aã]o\s+estamos\s+atendendo\s+delivery/i.test(body) &&
      /window\.location\s*=\s*['"](?:\.\/)?index(?:\.php)?['"]/i.test(body);
  }

  function closedStoreError(message = "A loja está fechada e o servidor não enviou os complementos.") {
    const error = new Error(message);
    error.closedStore = true;
    error.retryable = false;
    return error;
  }

  function storageGet(key) {
    return new Promise(resolve => {
      try {
        chrome.storage.local.get([key], result => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(result?.[key] ?? null);
        });
      } catch (_) { resolve(null); }
    });
  }

  function storageSet(key, value) {
    return new Promise(resolve => {
      try {
        chrome.storage.local.set({ [key]: value }, () => resolve(!chrome.runtime.lastError));
      } catch (_) { resolve(false); }
    });
  }

  function detailCacheKey(url) {
    try {
      const parsed = new URL(url, location.href);
      return `${DETAIL_CACHE_PREFIX}:${parsed.hostname.toLowerCase()}:${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
    } catch (_) {
      return `${DETAIL_CACHE_PREFIX}:${location.hostname.toLowerCase()}:${norm(url)}`;
    }
  }

  async function readDetailCache(url) {
    const cached = await storageGet(detailCacheKey(url));
    if (!cached?.groups?.length) return null;
    return clone(cached);
  }

  async function writeDetailCache(url, categoryName, productName, groups) {
    if (!groups?.length) return false;
    return storageSet(detailCacheKey(url), {
      categoryName: clean(categoryName),
      productName: clean(productName),
      groups: clone(groups),
      savedAt: Date.now()
    });
  }

  function snapshotRoot() {
    const snap = window.CardapioExt?.SJInformaticaSnapshots;
    if (!snap || norm(snap.host) !== norm(location.hostname)) return null;
    return snap;
  }

  function snapshotProduct(categoryName, productName) {
    const snap = snapshotRoot();
    if (!snap) return null;
    const category = (snap.categories || []).find(item => norm(item.name) === norm(categoryName));
    if (!category) return null;
    const product = (category.products || []).find(item => norm(item.nome) === norm(productName));
    return product ? clone(product) : null;
  }

  function snapshotCategoryProducts(categoryName) {
    const snap = snapshotRoot();
    if (!snap) return [];
    const category = (snap.categories || []).find(item => norm(item.name) === norm(categoryName));
    return clone(category?.products || []);
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function notify(message, current = 0, total = 0) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        current,
        total,
        message: clean(message)
      });
    } catch (_) {}
  }

  function money(value, fallback = "") {
    const raw = clean(value);
    if (!raw) return fallback;

    // Nesta plataforma, descrições de opções frequentemente contêm pesos
    // (ex.: "Picanha 300gm (R$ 74,00)"). A versão anterior aceitava o
    // primeiro número solto e acabava transformando 300g em R$ 300,00.
    // Prioriza sempre um valor explicitamente marcado com R$. Quando a
    // função recebe apenas o token numérico (ex.: "12,00"), aceita-o também.
    const tagged = raw.match(/R\$\s*(-?\d[\d.]*?(?:,\d{1,2})?|-?\d+(?:\.\d{1,2})?)(?=\D|$)/i);
    const plain = raw.match(/^\s*[+]?\s*(-?\d+(?:[.,]\d{1,2})?)\s*$/);
    const tokenRaw = tagged?.[1] || plain?.[1] || "";
    if (!tokenRaw) return fallback;

    let token = tokenRaw.replace(/\s/g, "");
    if (token.includes(",")) token = token.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(token)) token = token.replace(/\./g, "");

    const number = Number(token);
    if (!Number.isFinite(number)) return fallback;
    return number.toFixed(2).replace(".", ",");
  }

  function priceNumber(value) {
    const parsed = money(value, "");
    if (!parsed) return null;
    const number = Number(parsed.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }

  function absoluteUrl(raw, baseUrl) {
    const value = clean(raw);
    if (!value || /^(?:data:|blob:|javascript:|#)/i.test(value)) return "";
    try { return new URL(value, baseUrl || location.href).href; }
    catch (_) { return ""; }
  }

  function sameOrigin(url) {
    try { return new URL(url, location.href).origin === location.origin; }
    catch (_) { return false; }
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

  function platformDetected(doc = document, href = location.href) {
    let host = "";
    try { host = new URL(href, location.href).hostname; } catch (_) {}
    const author = clean(doc.querySelector('meta[name="author"]')?.content);
    const html = doc.documentElement?.innerHTML || "";
    const routeSignature = Boolean(
      doc.querySelector('a[href^="categoria-"], a[href*="/categoria-"]') &&
      (html.includes("sistema/painel/images/") || html.includes("listar-itens-carrinho-icone.php"))
    );
    return Boolean(
      /(?:^|\.)pizzariatropykalycentro\.com\.br$/i.test(host) ||
      /sj\s*informatica/i.test(author) ||
      routeSignature
    );
  }

  function storeName(doc = document) {
    const candidates = [
      doc.querySelector(".navbar-brand")?.textContent,
      doc.querySelector('meta[property="og:title"]')?.content,
      doc.title
    ];
    for (const candidate of candidates) {
      let value = clean(candidate);
      value = value.replace(/^delivery\s+/i, "").replace(/\s*[|–—-]\s*delivery.*$/i, "");
      if (value && !/^delivery$/i.test(value)) return value;
    }
    return location.hostname.replace(/^www\./i, "") || "sj_informatica";
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function runtimeMessage(payload, timeoutMs = 26000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("Timeout ao consultar a página pelo MAIN world"));
      }, Math.max(3000, Number(timeoutMs) || 26000));

      try {
        chrome.runtime.sendMessage(payload, response => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const lastError = chrome.runtime.lastError;
          if (lastError) {
            reject(new Error(lastError.message || "Falha de comunicação com o service worker"));
            return;
          }
          resolve(response || null);
        });
      } catch (error) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  function htmlMatchesRequestedRoute(url, html) {
    const body = String(html || "");
    let path = "";
    try { path = new URL(url, location.href).pathname; } catch (_) {}

    if (/\/adicionais-/i.test(path)) {
      // Uma página de adicionais válida sempre traz o formulário de item
      // (quantidade/adicionar) ou controles de escolha. Isso evita aceitar
      // silenciosamente uma categoria/home devolvida pelo PHP em fallback.
      return /(?:type\s*=\s*["']?(?:radio|checkbox)|<select\b|QUANTIDADE|Adicionar\s+ao\s+Pedido|Adicionar\s+ao\s+Carrinho)/i.test(body);
    }
    if (/\/categoria-.*milkshake/i.test(path)) {
      return /(?:Escolha\s+o\s+tamanho|Milkshake|\([PMG]\)\s*R\$)/i.test(body);
    }
    if (/\/categoria-/i.test(path)) {
      return /(?:titulo-item|observacoes-|adicionais-|Milkshake|list-group-item)/i.test(body);
    }
    return true;
  }

  async function fetchTextMainWorld(url, timeout = 22000) {
    const response = await runtimeMessage({ type: "HERMES_SJ_FETCH_HTML", url }, timeout + 5000);
    if (!response?.ok || !response?.html || response.html.length < 40) {
      throw new Error(response?.error || "MAIN world não retornou HTML válido");
    }
    if (isClosedStoreHtml(response.html)) {
      closedStoreDetected = true;
      closedStoreMessage = "O servidor da loja fechada devolveu somente o aviso de indisponibilidade.";
      throw closedStoreError(closedStoreMessage);
    }
    if (!htmlMatchesRequestedRoute(url, response.html)) {
      throw new Error("MAIN world retornou uma página que não corresponde à rota solicitada");
    }
    return response.html;
  }

  function comparableRoute(rawUrl) {
    try {
      const parsed = new URL(rawUrl, location.href);
      return {
        origin: parsed.origin,
        path: (parsed.pathname.replace(/\/+/g, "/").replace(/\/$/, "") || "/").replace(/\.php$/i, "").toLowerCase()
      };
    } catch (_) {
      return { origin: "", path: "" };
    }
  }

  function sameRequestedRoute(requestedUrl, finalUrl) {
    const requested = comparableRoute(requestedUrl);
    const current = comparableRoute(finalUrl);
    return Boolean(requested.origin && requested.origin === current.origin && requested.path === current.path);
  }

  async function fetchTextByIframeNavigation(url, timeout = 22000) {
    if (!sameOrigin(url)) throw new Error("Iframe SJ recusado por origem diferente");

    return await new Promise((resolve, reject) => {
      const frame = document.createElement("iframe");
      let settled = false;
      let loadCount = 0;
      const cleanup = () => {
        try { frame.remove(); } catch (_) {}
      };
      const finishError = (message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error(message));
      };
      const timer = setTimeout(() => finishError("Timeout ao abrir adicionais-* no iframe da própria loja"), Math.max(6000, Number(timeout) || 22000));

      frame.setAttribute("aria-hidden", "true");
      // 0.8.108: quando a loja está fechada, as páginas de item disparam
      // alert("Hoje não estamos atendendo delivery"). Os complementos já vêm
      // renderizados pelo PHP, então carregamos o documento sem executar JS.
      // allow-same-origin mantém contentDocument legível pelo Hermes; a ausência
      // de allow-scripts impede os alertas da loja de travarem a extração.
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.tabIndex = -1;
      Object.assign(frame.style, {
        position: "fixed",
        width: "1px",
        height: "1px",
        left: "-10000px",
        top: "-10000px",
        opacity: "0",
        pointerEvents: "none",
        border: "0"
      });

      frame.addEventListener("load", async () => {
        if (settled) return;
        loadCount += 1;
        try {
          const finalUrl = frame.contentWindow?.location?.href || "";
          // O primeiro load pode ser about:blank se o iframe entrou no DOM
          // antes de receber src. Só aceitamos a rota realmente solicitada.
          if (!sameRequestedRoute(url, finalUrl)) {
            if (loadCount < 3) return;
            finishError(`Iframe abriu rota diferente (${finalUrl || "sem URL"})`);
            return;
          }

          // O HTML é server-rendered, mas uma pequena janela evita capturar
          // antes de handlers síncronos do template terminarem.
          await wait(120);
          const doc = frame.contentDocument;
          const html = doc?.documentElement?.outerHTML || "";
          if (!html || html.length < 40) {
            finishError("Iframe SJ abriu a rota, mas não retornou HTML");
            return;
          }
          if (isClosedStoreHtml(html)) {
            closedStoreDetected = true;
            closedStoreMessage = "A página adicionais-* foi substituída pelo aviso de loja fechada.";
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              cleanup();
              reject(closedStoreError(closedStoreMessage));
            }
            return;
          }
          if (!htmlMatchesRequestedRoute(url, html)) {
            finishError("Iframe SJ abriu adicionais-*, mas o conteúdo não contém opções reconhecíveis");
            return;
          }
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve(html);
        } catch (error) {
          finishError(`Iframe SJ não pôde ler o DOM: ${error?.message || error}`);
        }
      });

      (document.body || document.documentElement).appendChild(frame);
      // Define src somente após anexar para que o load inicial about:blank não
      // seja confundido com a navegação real e para enviar Referer da loja.
      frame.src = url;
    });
  }

  async function fetchTextByRealNavigation(url, timeout = 28000) {
    const response = await runtimeMessage({ type: "HERMES_SJ_NAVIGATE_HTML", url }, timeout + 8000);
    if (!response?.ok || !response?.html || response.html.length < 40) {
      throw new Error(response?.error || "A navegação real não retornou HTML válido");
    }
    if (isClosedStoreHtml(response.html)) {
      closedStoreDetected = true;
      closedStoreMessage = "A navegação real recebeu somente o aviso de loja fechada.";
      throw closedStoreError(closedStoreMessage);
    }
    if (response.finalUrl && !sameRequestedRoute(url, response.finalUrl)) {
      throw new Error(`A navegação real terminou em outra rota (${response.finalUrl})`);
    }
    if (!htmlMatchesRequestedRoute(url, response.html)) {
      throw new Error("A navegação real abriu a rota, mas não encontrou controles de complemento");
    }
    return response.html;
  }

  async function fetchText(url, timeout = 20000, attempts = FETCH_ATTEMPTS) {
    let lastError = null;
    const totalAttempts = Math.max(1, Number(attempts) || 1);
    let path = "";
    try { path = new URL(url, location.href).pathname; } catch (_) {}
    const isDetailRoute = /\/adicionais-/i.test(path);

    if (isDetailRoute && closedStoreDetected) {
      throw closedStoreError(closedStoreMessage || "Loja fechada detectada anteriormente; evitando novas tentativas de adicionais-*.");
    }

    // 0.8.109: em loja fechada, o HAR mostrou que o próprio servidor devolve
    // apenas alert + redirect, sem qualquer HTML dos complementos. Fazemos
    // somente a primeira confirmação e depois interrompemos todas as demais
    // tentativas, usando cache/snapshot quando disponível.
    // JavaScript do próprio site e abrir um alert nativo. Primeiro usamos um
    // iframe same-origin sandboxed (sem scripts), que ainda recebe o HTML PHP,
    // cookies e Referer necessários para extrair os complementos.
    if (isDetailRoute) {
      try {
        const html = await fetchTextByIframeNavigation(url, Math.min(Math.max(timeout, 12000), 22000));
        if (html && html.length >= 40) return html;
      } catch (error) {
        lastError = error;
        if (error?.closedStore) throw error;
      }
    }

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      stopCheck();

      try {
        const html = await fetchTextMainWorld(url, timeout);
        if (html && html.length >= 40) return html;
      } catch (error) {
        lastError = error;
        if (error?.closedStore) throw error;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const response = await fetch(url, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          redirect: "follow",
          signal: controller.signal,
          headers: { Accept: "text/html,application/xhtml+xml" }
        });

        if (response.ok) {
          const text = await response.text();
          if (isDetailRoute && isClosedStoreHtml(text)) {
            closedStoreDetected = true;
            closedStoreMessage = "O GET de adicionais-* retornou apenas o aviso de loja fechada.";
            throw closedStoreError(closedStoreMessage);
          }
          if (text && text.length >= 40 && htmlMatchesRequestedRoute(url, text)) return text;
          if (text && text.length >= 40) throw new Error("Resposta HTML não corresponde à rota solicitada");
          throw new Error("Resposta HTML vazia");
        }

        const retryable = response.status === 403 || response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
        const error = new Error(`HTTP ${response.status}`);
        error.retryable = retryable;
        throw error;
      } catch (error) {
        lastError = error;
        if (error?.closedStore) throw error;
        const retryable = error?.name === "AbortError" || error?.retryable !== false;
        if (attempt >= totalAttempts || !retryable) break;
      } finally {
        clearTimeout(timer);
      }

      if (attempt < totalAttempts) await wait(350 * attempt + Math.floor(Math.random() * 180));
    }

    // Última tentativa: repetimos o iframe sem scripts após os fallbacks, pois
    // nesta altura a categoria pode ter inicializado cookies/sessão do PHP.
    // A navegação real fica realmente por último, já que executa JS da loja.
    if (isDetailRoute) {
      try {
        const html = await fetchTextByIframeNavigation(url, Math.min(Math.max(timeout, 12000), 22000));
        if (html && html.length >= 40) return html;
      } catch (error) {
        lastError = error;
        if (error?.closedStore) throw error;
      }
      try {
        const html = await fetchTextByRealNavigation(url, Math.max(timeout, 28000));
        if (html && html.length >= 40) return html;
      } catch (error) {
        lastError = error;
        if (error?.closedStore) throw error;
      }
    }

    throw lastError || new Error("Falha ao carregar a página");
  }

  async function fetchDocument(url) {
    const html = await fetchText(url);
    const doc = new DOMParser().parseFromString(html, "text/html");
    try { Object.defineProperty(doc, "__hermesBaseUrl", { value: url }); } catch (_) {}
    return doc;
  }

  function categoryNameFromAnchor(anchor) {
    const explicit = [
      anchor.querySelector(".titulo_itens")?.textContent,
      anchor.querySelector("h5 span")?.textContent,
      anchor.querySelector("h5")?.textContent,
      anchor.querySelector(".fw-bold")?.textContent
    ];
    for (const candidate of explicit) {
      const value = clean(candidate);
      if (value) return value;
    }
    return clean(anchor.textContent);
  }

  function categoryLinks(doc, baseUrl) {
    const out = [];
    const seen = new Set();
    for (const anchor of Array.from(doc.querySelectorAll('a[href^="categoria-"], a[href*="/categoria-"]'))) {
      const href = absoluteUrl(anchor.getAttribute("href"), baseUrl);
      if (!href || !sameOrigin(href)) continue;
      let path = "";
      try { path = new URL(href).pathname; } catch (_) {}
      if (!/\/categoria-[^/]+\/?$/i.test(path)) continue;
      if (seen.has(href)) continue;
      seen.add(href);
      out.push({ name: categoryNameFromAnchor(anchor) || "Categoria", href });
    }
    return out;
  }

  async function discoverCatalogRoot() {
    if (categoryLinks(document, location.href).length) {
      return { doc: document, url: location.href };
    }

    const back = Array.from(document.querySelectorAll('a[href]')).find(anchor => {
      const href = clean(anchor.getAttribute("href"));
      return /^(?:\.\/)?index(?:\.php)?(?:[?#].*)?$/i.test(href) || /\/index(?:\.php)?(?:[?#].*)?$/i.test(href);
    });

    const candidates = [];
    if (back) candidates.push(absoluteUrl(back.getAttribute("href"), location.href));
    candidates.push(new URL("/index", location.origin).href);
    candidates.push(new URL("/index.php", location.origin).href);
    candidates.push(new URL("/", location.origin).href);

    const seen = new Set();
    for (const url of candidates.filter(Boolean)) {
      if (seen.has(url)) continue;
      seen.add(url);
      try {
        const doc = await fetchDocument(url);
        if (platformDetected(doc, url) && categoryLinks(doc, url).length) return { doc, url };
      } catch (_) {}
    }

    throw new Error("SJ Informática: não encontrei a página inicial com as categorias do cardápio.");
  }

  async function collectCategoryLinks(root) {
    const merged = new Map();
    const add = (doc, url) => {
      for (const item of categoryLinks(doc, url)) {
        if (!merged.has(item.href)) merged.set(item.href, item);
        else if ((!merged.get(item.href)?.name || merged.get(item.href)?.name === "Categoria") && item.name) merged.set(item.href, item);
      }
    };

    add(root.doc, root.url);

    // Não confia apenas no DOM da aba atual. Em alguns carregamentos as duas
    // categorias de milkshake ficam abaixo da dobra ou chegam em uma resposta
    // diferente. Consultamos as três rotas de entrada e fazemos a união.
    const candidates = [
      new URL("/index", location.origin).href,
      new URL("/index.php", location.origin).href,
      new URL("/", location.origin).href
    ];

    for (const url of [...new Set(candidates)]) {
      stopCheck();
      try {
        const doc = await fetchDocument(url);
        add(doc, url);
      } catch (_) {}
    }

    return [...merged.values()];
  }

  function availabilityFromCard(anchor) {
    const sold = Array.from(anchor.querySelectorAll('img[src*="esgotado" i]')).find(img => {
      const cls = norm(img.className || "");
      const style = norm(img.getAttribute("style") || "");
      return !cls.includes("ocultar") && !style.includes("display:none") && !style.includes("display: none");
    });
    return sold ? "Visualizacao" : "Delivery";
  }

  function productImage(anchor, baseUrl) {
    const imgs = Array.from(anchor.querySelectorAll("img"));
    for (const img of imgs) {
      const src = img.getAttribute("src") || img.getAttribute("data-src") || "";
      if (!src || /(?:esgotado|promocao|favicon|icone)/i.test(src)) continue;
      if (!/images\/produtos\//i.test(src) && imgs.length > 1) continue;
      const url = absoluteUrl(src, baseUrl);
      if (url) return url;
    }
    return "";
  }

  function parseStandardProducts(doc, categoryUrl) {
    const products = [];
    const seen = new Set();
    const anchors = Array.from(doc.querySelectorAll('a[href*="observacoes-"], a[href*="adicionais-"]'));

    for (const anchor of anchors) {
      const detailUrl = absoluteUrl(anchor.getAttribute("href"), categoryUrl);
      if (!detailUrl || !sameOrigin(detailUrl) || seen.has(detailUrl)) continue;
      const name = clean(anchor.querySelector(".titulo-item")?.textContent);
      if (!name) continue;

      seen.add(detailUrl);
      products.push({
        nome: name,
        descricao: clean(anchor.querySelector(".subtitulo-item-menor")?.textContent),
        valor: money(anchor.querySelector(".valor-item-maior")?.textContent, ""),
        imagem: productImage(anchor, categoryUrl),
        disponibilidade: availabilityFromCard(anchor),
        detailUrl,
        needsDetail: /\/adicionais-/i.test(new URL(detailUrl).pathname) || !money(anchor.querySelector(".valor-item-maior")?.textContent, "")
      });
    }

    return products;
  }

  function inputLabel(doc, input) {
    if (!input) return null;
    if (input.id) {
      try {
        const byFor = doc.querySelector(`label[for="${CSS.escape(input.id)}"]`);
        if (byFor) return byFor;
      } catch (_) {}
    }
    return input.closest("label") || null;
  }

  function optionContainer(doc, input) {
    const label = inputLabel(doc, input);
    const candidates = [
      label?.closest("li"),
      label?.closest(".form-check"),
      label?.closest(".form-check-inline"),
      input.closest("li"),
      input.closest(".form-check"),
      input.closest(".form-check-inline"),
      label?.parentElement,
      input.parentElement
    ];
    return candidates.find(Boolean) || input;
  }

  function stripOptionPrice(text) {
    return clean(text)
      .replace(/\(\s*R\$\s*[\d.,]+\s*\)/gi, " ")
      .replace(/(?:\+\s*)?R\$\s*[\d.,]+/gi, " ")
      .replace(/^\s*\d+\s*[.)-]\s*/, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s:;|-]+|[\s:;|-]+$/g, "")
      .trim();
  }

  function explicitPriceFromElement(element) {
    if (!element) return "";

    const attrs = Array.from(element.attributes || []);
    const priceAttrs = attrs.filter(attr => /(?:pre[cç]o|price|valor|value|amount)/i.test(attr.name));
    for (const attr of priceAttrs) {
      // O atributo value de radios pode ser apenas um ID. Só o consideramos
      // preço quando o próprio nome do atributo/campo dá contexto monetário.
      if (attr.name.toLowerCase() === "value" && !/(?:pre[cç]o|price|valor|amount)/i.test(`${element.name || ""} ${element.id || ""}`)) continue;
      const parsed = money(attr.value, "");
      if (parsed) return parsed;
    }

    const script = clean(`${element.getAttribute?.("onclick") || ""} ${element.getAttribute?.("onchange") || ""}`);
    const scripted = script.match(/(?:pre[cç]o|price|valor|amount)\D{0,18}(-?\d+(?:[.,]\d{1,2})?)/i);
    if (scripted?.[1]) return money(scripted[1], "");
    return "";
  }

  function optionPrice(doc, input, label, row) {
    const texts = [clean(label?.textContent), clean(row?.textContent)];
    for (const text of texts) {
      const parsed = money(text, "");
      if (parsed) return parsed;
    }

    const direct = [input, label, row];
    for (const element of direct) {
      const parsed = explicitPriceFromElement(element);
      if (parsed) return parsed;
    }

    // Alguns templates SJ guardam o preço em um input hidden ao lado da opção.
    const hidden = Array.from(row?.querySelectorAll?.('input[type="hidden"]') || []).find(node =>
      /(?:pre[cç]o|price|valor|amount)/i.test(`${node.name || ""} ${node.id || ""} ${Array.from(node.attributes || []).map(a => a.name).join(" ")}`)
    );
    return explicitPriceFromElement(hidden);
  }

  function optionFromInput(doc, input, baseUrl) {
    const label = inputLabel(doc, input);
    const row = optionContainer(doc, input);
    const rowText = clean(row?.textContent);
    const labelText = clean(label?.textContent);
    const rawName = labelText || rowText || clean(input.getAttribute("value"));
    const name = stripOptionPrice(rawName);
    if (!name || /^(?:sim|nao|não)$/i.test(name)) return null;

    const ownPrice = optionPrice(doc, input, label, row);
    let image = "";
    const img = row?.querySelector?.("img");
    if (img) image = absoluteUrl(img.getAttribute("src") || img.getAttribute("data-src"), baseUrl);

    return {
      nome: name,
      valor: ownPrice || "0,00",
      imagem: image,
      disponibilidade: "Delivery"
    };
  }

  function meaningfulChoiceInput(input) {
    const type = String(input?.type || "").toLowerCase();
    if (!["radio", "checkbox"].includes(type)) return false;
    const key = norm(`${input.name || ""} ${input.id || ""}`);
    if (/quant|qtd|observ|obs|csrf|token|carrinho|total|termo|aceite/.test(key)) return false;
    return true;
  }

  function commonAncestor(nodes) {
    if (!nodes.length) return null;
    let root = nodes[0].parentElement;
    while (root && root !== root.ownerDocument.body) {
      if (nodes.every(node => root.contains(node))) return root;
      root = root.parentElement;
    }
    return root || nodes[0].ownerDocument.body;
  }

  function groupTitleFromLines(doc, inputs) {
    const lines = documentLines(doc);
    const optionNames = inputs
      .map(input => norm(optionFromInput(doc, input, doc.__hermesBaseUrl || location.href)?.nome || ""))
      .filter(Boolean);
    if (!lines.length || !optionNames.length) return "";

    const firstIndex = lines.findIndex(line => {
      const n = norm(stripOptionPrice(line));
      return optionNames.some(name => n === name || n.startsWith(`${name} `));
    });
    if (firstIndex <= 0) return "";

    // O título dos grupos no template SJ costuma aparecer imediatamente antes
    // das opções. Limitar a busca a duas linhas evita capturar o título de um
    // grupo anterior em páginas com HTML malformado (caso Arroz com Brócolis).
    for (let i = firstIndex - 1; i >= Math.max(0, firstIndex - 2); i -= 1) {
      const text = clean(lines[i]);
      const n = norm(text);
      if (!text || text.length > 90) continue;
      if (optionNames.includes(norm(stripOptionPrice(text)))) continue;
      if (/r\$\s*[\d.,]+/i.test(text) || /quantidade|observa|adicionar|subtotal|total/.test(n)) continue;
      if (/^\d+[.)-]?$/.test(text)) continue;
      return text.replace(/[:\s]+$/g, "");
    }
    return "";
  }

  function groupTitleFromRoot(root, inputs, doc) {
    const optionTexts = new Set(inputs.map(input => norm(optionFromInput(doc, input, doc.__hermesBaseUrl || location.href)?.nome || "")));
    const lineTitle = groupTitleFromLines(doc, inputs);
    if (lineTitle) return lineTitle;

    const candidates = Array.from(root?.querySelectorAll?.("legend,h1,h2,h3,h4,h5,h6,.titulo,.titulo-item,.fw-bold,strong,label") || []);
    for (const node of candidates) {
      const text = clean(node.textContent);
      const n = norm(text);
      if (!text || optionTexts.has(n) || /r\$\s*[\d.,]+/i.test(text) || /quantidade|observa/.test(n)) continue;
      if (text.length <= 90) return text;
    }

    let cursor = root;
    for (let depth = 0; cursor && depth < 5; depth += 1, cursor = cursor.parentElement) {
      let prev = cursor.previousElementSibling;
      for (let step = 0; prev && step < 4; step += 1, prev = prev.previousElementSibling) {
        const heading = prev.matches?.("legend,h1,h2,h3,h4,h5,h6,label,strong,.titulo,.fw-bold")
          ? prev
          : prev.querySelector?.("legend,h1,h2,h3,h4,h5,h6,label,strong,.titulo,.fw-bold");
        const text = clean(heading?.textContent);
        const n = norm(text);
        if (text && !/r\$/.test(n) && !/quantidade|observa/.test(n) && text.length <= 90) return text;
      }
    }

    const lines = documentLines(doc);
    for (const line of lines.slice(0, 10)) {
      const n = norm(line);
      if (/quantidade|observa|total|adicionar/.test(n) || /r\$\s*[\d.,]+/i.test(line)) continue;
      if (/escolha|opcao|opção|sabor|tamanho|porcao|porção/i.test(line) && line.length <= 90) return line;
    }

    return "Escolha uma opção";
  }

  function parseSelectGroups(doc, baseUrl) {
    const groups = [];
    for (const select of Array.from(doc.querySelectorAll("select"))) {
      const key = norm(`${select.name || ""} ${select.id || ""}`);
      if (/quant|qtd|cidade|bairro|pagamento|entrega/.test(key)) continue;
      const options = [];
      for (const option of Array.from(select.options || [])) {
        const text = clean(option.textContent);
        if (!text || /selecione|escolha/i.test(text) && !/r\$/i.test(text)) continue;
        const name = stripOptionPrice(text);
        if (!name) continue;
        options.push({ nome: name, valor: money(text, "0,00"), imagem: "", disponibilidade: "Delivery" });
      }
      if (!options.length) continue;
      const label = select.id ? doc.querySelector(`label[for="${select.id}"]`) : null;
      groups.push({
        nome: clean(label?.textContent) || clean(select.getAttribute("aria-label")) || "Escolha uma opção",
        tipoComplemento: "Apenas uma opcao",
        qtdeMinima: select.required ? "1" : "0",
        qtdeMaxima: "1",
        calculoComplementos: "Soma",
        options
      });
    }
    return groups;
  }

  function parseChoiceGroups(doc, baseUrl) {
    const inputs = Array.from(doc.querySelectorAll('input[type="radio"], input[type="checkbox"]')).filter(meaningfulChoiceInput);
    const buckets = new Map();

    for (const input of inputs) {
      const explicit = clean(input.name || input.getAttribute("data-grupo") || input.getAttribute("data-group"));
      let key = explicit;
      if (!key) {
        const root = input.closest("fieldset,.form-group,.grupo,.grupo-opcoes,.opcoes,section") || input.parentElement;
        key = clean(root?.id || root?.getAttribute?.("data-id") || `anon-${buckets.size + 1}`);
      }
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(input);
    }

    const groups = [];
    for (const groupInputs of buckets.values()) {
      const options = [];
      const seen = new Set();
      for (const input of groupInputs) {
        const option = optionFromInput(doc, input, baseUrl);
        if (!option) continue;
        const key = `${norm(option.nome)}|${option.valor}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(option);
      }
      if (!options.length) continue;

      const root = commonAncestor(groupInputs);
      const title = groupTitleFromRoot(root, groupInputs, doc);
      const radio = groupInputs.some(input => String(input.type).toLowerCase() === "radio");
      const wholeText = clean(root?.textContent || "");
      const maxMatch = wholeText.match(/(?:at[eé]|m[aá]x(?:imo)?\.?|selecione)\s*(\d+)/i);
      const minMatch = wholeText.match(/(?:m[ií]n(?:imo)?\.?|obrigat[oó]rio\D*)\s*(\d+)/i);
      const required = groupInputs.some(input => input.required) || /obrigat[oó]rio|escolha/i.test(title);
      const max = radio ? 1 : (maxMatch ? Math.max(1, Number(maxMatch[1])) : options.length);
      const min = radio ? (required ? 1 : 0) : (minMatch ? Math.max(0, Number(minMatch[1])) : (required ? 1 : 0));

      groups.push({
        nome: title || "Escolha uma opção",
        tipoComplemento: max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        qtdeMinima: String(Math.min(min, max)),
        qtdeMaxima: String(max),
        calculoComplementos: /maior\s+pre[cç]o|vale\s+o\s+maior/i.test(wholeText) ? "Mais cara" : "Soma",
        options
      });
    }

    const selects = parseSelectGroups(doc, baseUrl);
    return [...groups, ...selects];
  }

  function optionFamilyName(value) {
    return norm(value)
      .replace(/\b(?:meia|meio|media|medio|pequena|pequeno|grande|mini|inteira|inteiro)\b/g, " ")
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:g|gm|kg|ml|l)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function mergeFragmentedAlternatives(groups) {
    const merged = [];
    for (const group of groups || []) {
      const current = { ...group, options: [...(group.options || [])] };
      const previous = merged[merged.length - 1];
      const currentGeneric = norm(current.nome) === "escolha uma opcao";
      const previousGeneric = previous && norm(previous.nome) === "escolha uma opcao";
      const currentSingle = current.options.length === 1 && Number(current.qtdeMaxima || 1) === 1;
      const previousSingle = previous && previous.options.length >= 1 && Number(previous.qtdeMaxima || 1) === 1;
      const currentFamily = optionFamilyName(current.options[0]?.nome || "");
      const previousFamilies = previous ? previous.options.map(option => optionFamilyName(option.nome || "")) : [];
      const sameFamily = Boolean(currentFamily && previousFamilies.some(family => family && (family === currentFamily || family.includes(currentFamily) || currentFamily.includes(family))));

      if (previousGeneric && currentGeneric && previousSingle && currentSingle && sameFamily) {
        previous.options.push(...current.options);
        previous.qtdeMinima = String(Math.max(Number(previous.qtdeMinima || 0), Number(current.qtdeMinima || 0)));
        previous.qtdeMaxima = "1";
        previous.tipoComplemento = "Apenas uma opcao";
        continue;
      }
      merged.push(current);
    }
    return merged;
  }

  function looseChoiceName(element) {
    const type = String(element?.type || "").toLowerCase();
    if (["hidden", "number", "range", "password", "email", "tel", "date", "time", "file"].includes(type)) return "";
    const label = inputLabel(element.ownerDocument, element);
    const candidates = [
      label?.textContent,
      element.getAttribute?.("aria-label"),
      element.getAttribute?.("data-label"),
      element.getAttribute?.("placeholder"),
      ["button", "submit", "reset", "text"].includes(type) ? element.value : ""
    ];
    for (const candidate of candidates) {
      const text = stripOptionPrice(candidate || "");
      const n = norm(text);
      if (!text || text.length > 80) continue;
      if (/quantidade|observa|adicionar|pedido|carrinho|total|continuar/.test(n)) continue;
      if (/^r?\$?\s*\d+[.,]?\d*$/.test(n)) continue;
      return text;
    }
    return "";
  }

  function parseLooseChoiceGroup(doc, baseUrl) {
    const candidates = [];
    const seen = new Set();
    for (const input of Array.from(doc.querySelectorAll("input"))) {
      if (meaningfulChoiceInput(input)) continue;
      const name = looseChoiceName(input);
      if (!name) continue;
      const key = norm(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const label = inputLabel(doc, input);
      const row = optionContainer(doc, input);
      candidates.push({
        nome: name,
        valor: optionPrice(doc, input, label, row) || "0,00",
        imagem: absoluteUrl(row?.querySelector?.("img")?.getAttribute?.("src") || "", baseUrl),
        disponibilidade: "Delivery"
      });
    }

    if (candidates.length < 2 || candidates.length > 8) return null;
    const lines = documentLines(doc);
    let title = lines.find(line => /escolha.*(?:tamanho|op[cç][aã]o|sabor|por[cç][aã]o)/i.test(line) && line.length <= 90) || "";
    if (!title && candidates.every(option => /^(?:jarra|copo)$/i.test(option.nome))) title = "Escolha o tamanho";
    return {
      nome: clean(title).replace(/[:\s]+$/g, "") || "Escolha uma opção",
      tipoComplemento: "Apenas uma opcao",
      qtdeMinima: "1",
      qtdeMaxima: "1",
      calculoComplementos: "Soma",
      options: candidates
    };
  }

  function textOptionFromLine(line) {
    const raw = clean(line)
      .replace(/^\s*\d+\s*[.)-]\s*/, "")
      .replace(/^(?:\[?input\]?\s*)+/i, "")
      .replace(/\s*\[?input\]?$/i, "")
      .trim();
    if (!raw || !/R\$\s*\d/i.test(raw)) return null;
    const n = norm(raw);
    if (/subtotal|total|valor do pedido|taxa|troco/.test(n)) return null;
    if (/^R\$\s*[\d.,]+$/i.test(raw)) return null;

    const price = money(raw, "");
    const name = stripOptionPrice(raw).trim();
    if (!price || !name || name.length > 120) return null;
    if (/^(?:quantidade|observa[cç][oõ]es?|adicionar ao pedido)$/i.test(name)) return null;
    return { nome: name, valor: price, imagem: "", disponibilidade: "Delivery" };
  }

  function likelyTextGroupTitle(line, nextLines = []) {
    const text = clean(line).replace(/[:;\s]+$/g, "");
    const n = norm(text);
    if (!text || text.length > 90) return "";
    if (/R\$|quantidade|observa|subtotal|total|adicionar|carrinho/.test(n)) return "";
    if (/^\d+[.)-]?$/.test(text)) return "";

    const explicit = /escolha|op[cç][aã]o|tamanho|por[cç][aã]o|sabor|adicionais?|coberturas?/i.test(text);
    const nextHasOption = nextLines.some(candidate => Boolean(textOptionFromLine(candidate)));
    if (!explicit && !nextHasOption) return "";
    return explicit ? text : "Escolha uma opção";
  }

  function parsePricedTextGroups(doc) {
    const lines = documentLines(doc);
    const groups = [];
    let current = null;

    const ensureGroup = (title = "Escolha uma opção") => {
      if (current && current.options.length) groups.push(current);
      current = {
        nome: title || "Escolha uma opção",
        tipoComplemento: "Apenas uma opcao",
        qtdeMinima: "1",
        qtdeMaxima: "1",
        calculoComplementos: "Soma",
        options: []
      };
    };

    for (let index = 0; index < lines.length; index += 1) {
      const line = clean(lines[index]);
      const option = textOptionFromLine(line);
      if (option) {
        if (!current) {
          let title = "";
          for (let i = index - 1; i >= Math.max(0, index - 4); i -= 1) {
            title = likelyTextGroupTitle(lines[i], lines.slice(i + 1, Math.min(lines.length, i + 4)));
            if (title) break;
          }
          ensureGroup(title || "Escolha uma opção");
        }

        const key = `${norm(option.nome)}|${option.valor}`;
        if (!current.options.some(item => `${norm(item.nome)}|${item.valor}` === key)) current.options.push(option);
        continue;
      }

      const title = likelyTextGroupTitle(line, lines.slice(index + 1, Math.min(lines.length, index + 4)));
      if (title) {
        if (current?.options?.length) groups.push(current);
        current = {
          nome: title,
          tipoComplemento: "Apenas uma opcao",
          qtdeMinima: "1",
          qtdeMaxima: "1",
          calculoComplementos: "Soma",
          options: []
        };
      }
    }

    if (current?.options?.length) groups.push(current);
    return groups;
  }

  function mergeFallbackGroups(primary, fallbacks) {
    const out = (primary || []).map(group => ({ ...group, options: [...(group.options || [])] }));

    for (const fallback of fallbacks || []) {
      if (!fallback?.options?.length) continue;
      const missing = fallback.options.filter(option => !out.some(group =>
        (group.options || []).some(existing => norm(existing.nome) === norm(option.nome) && String(existing.valor || "0,00") === String(option.valor || "0,00"))
      ));
      if (!missing.length) continue;

      const fallbackTitle = norm(fallback.nome);
      let compatible = out.find(group => norm(group.nome) === fallbackTitle);
      if (!compatible && /escolha uma opcao/.test(fallbackTitle)) {
        compatible = out.find(group => Number(group.qtdeMaxima || 1) === 1 && /escolha|op[cç][aã]o|tamanho|por[cç][aã]o/i.test(group.nome || ""));
      }

      if (compatible) {
        compatible.options.push(...missing);
        compatible.qtdeMinima = String(Math.max(1, Number(compatible.qtdeMinima || 0)));
        compatible.qtdeMaxima = "1";
        compatible.tipoComplemento = "Apenas uma opcao";
      } else {
        out.push({ ...fallback, options: missing });
      }
    }

    return out;
  }

  function normalizeDetailGroups(groups) {
    const out = [];
    const seen = new Set();
    for (const group of groups || []) {
      const options = (group.options || []).filter(option => clean(option.nome));
      if (!options.length) continue;
      const signature = `${norm(group.nome)}|${options.map(o => `${norm(o.nome)}:${o.valor}`).join("|")}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      out.push({ ...group, options });
    }
    return mergeFragmentedAlternatives(out);
  }

  async function enrichProduct(product, categoryName = "") {
    if (!product.needsDetail) return { ...product, groups: [] };

    const useFallback = async (reason = "") => {
      const cached = await readDetailCache(product.detailUrl);
      if (cached?.groups?.length) {
        return {
          ...product,
          groups: normalizeDetailGroups(cached.groups),
          detailSource: "cache",
          detailFallbackReason: reason
        };
      }

      const snap = snapshotProduct(categoryName, product.nome);
      if (snap?.groups?.length) {
        return {
          ...product,
          groups: normalizeDetailGroups(snap.groups),
          detailSource: "snapshot",
          detailFallbackReason: reason
        };
      }

      return null;
    };

    // Depois que o primeiro adicionais-* comprova que a loja está fechada,
    // não fazemos outras 49 navegações impossíveis. Isso elimina a demora
    // extrema observada na 0.8.108.
    if (closedStoreDetected) {
      const fallback = await useFallback(closedStoreMessage || "loja fechada");
      if (fallback) return fallback;
      return {
        ...product,
        groups: [],
        detailError: closedStoreMessage || "Loja fechada e sem cache de complementos."
      };
    }

    try {
      const doc = await fetchDocument(product.detailUrl);
      let groups = normalizeDetailGroups(parseChoiceGroups(doc, product.detailUrl));
      const basePrice = priceNumber(product.valor);
      const textFallbacks = parsePricedTextGroups(doc);
      groups = normalizeDetailGroups(mergeFallbackGroups(groups, textFallbacks));

      const hasUsefulGroup = groups.some(group => (group.options || []).length >= 2);
      if ((!groups.length || (!hasUsefulGroup && (!basePrice || basePrice <= 0)))) {
        const loose = parseLooseChoiceGroup(doc, product.detailUrl);
        if (loose) groups = normalizeDetailGroups([...groups, loose]);
      }

      if ((!basePrice || basePrice <= 0) && !groups.length && textFallbacks.length) {
        groups = normalizeDetailGroups(textFallbacks);
      }

      if (groups.length) {
        await writeDetailCache(product.detailUrl, categoryName, product.nome, groups);
      }
      return { ...product, groups, detailSource: groups.length ? "live" : "" };
    } catch (error) {
      if (error?.closedStore) {
        closedStoreDetected = true;
        closedStoreMessage = error?.message || closedStoreMessage || "Loja fechada detectada.";
      }

      const fallback = await useFallback(error?.message || String(error));
      if (fallback) return fallback;

      return {
        ...product,
        groups: [],
        detailError: error?.message || String(error)
      };
    }
  }

  function documentLines(doc) {
    const fromRenderedText = String(doc.body?.innerText || "")
      .split(/\r?\n+/)
      .map(clean)
      .filter(Boolean);
    if (fromRenderedText.length >= 2) return fromRenderedText;

    // Documentos criados por DOMParser nem sempre expõem innerText com as
    // quebras visuais. Coletamos elementos semânticos/folhas para reconstruir
    // as linhas do cardápio e não perder matrizes de milkshake ou opções.
    const selectors = [
      "legend", "h1", "h2", "h3", "h4", "h5", "h6", "p", "li",
      "label", "option", "button", ".titulo-item", ".subtitulo-item-menor",
      ".titulo_itens", ".fw-bold", ".form-check", ".form-check-inline"
    ].join(",");
    const out = [];
    const seen = new Set();
    for (const node of Array.from(doc.querySelectorAll(selectors))) {
      const text = clean(node.textContent);
      if (!text || text.length > 300) continue;
      const key = `${node.tagName || ""}|${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
    if (out.length) return out;

    return String(doc.body?.textContent || "")
      .split(/\r?\n+/)
      .map(clean)
      .filter(Boolean);
  }

  function parseSizeDefinitions(lines) {
    const out = [];
    const seen = new Set();
    for (const line of lines) {
      const match = line.match(/^\(([^)]+)\)\s*([^/]+?)\s*\/\s*([^/]+?)(?:\s*\/\s*At[eé]\s*(\d+)\s*Sabores?)?$/i);
      if (!match) continue;
      const code = clean(match[1]);
      const label = clean(match[2]);
      const volume = clean(match[3]);
      const maxFlavors = Number(match[4] || 1);
      if (!code || seen.has(norm(code))) continue;
      if (!/ml|litro|l\b|pequeno|medio|m[eé]dio|grande/i.test(`${label} ${volume}`)) continue;
      seen.add(norm(code));
      out.push({ code, label, volume, maxFlavors: Number.isFinite(maxFlavors) && maxFlavors > 0 ? maxFlavors : 1 });
    }
    return out;
  }

  function findImageNearName(doc, name, baseUrl) {
    const wanted = norm(name);
    const nodes = Array.from(doc.querySelectorAll("label,h1,h2,h3,h4,h5,h6,strong,.fw-bold,.titulo-item,.titulo_itens,span,div"));
    const node = nodes.find(item => {
      const text = norm(item.textContent);
      return text === wanted || (text.includes(wanted) && text.length <= wanted.length + 20);
    });
    if (!node) return "";
    const root = node.closest("li,.row,.card,.item,article") || node.parentElement;
    const img = root?.querySelector?.("img");
    return absoluteUrl(img?.getAttribute?.("src") || img?.getAttribute?.("data-src") || "", baseUrl);
  }

  function parseFlavorMatrix(doc, categoryUrl, categoryName) {
    const lines = documentLines(doc);
    const sizes = parseSizeDefinitions(lines);
    if (!sizes.length) return [];

    const flavors = [];
    const seen = new Set();
    for (let i = 0; i < lines.length; i += 1) {
      const name = lines[i];
      if (!/-/.test(name) || !/milkshake|sabor/i.test(name)) continue;
      if (/escolha/i.test(name)) continue;

      let priceLine = "";
      let description = "";
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j += 1) {
        if (/\([^)]+\)\s*R\$\s*[\d.,]+/i.test(lines[j])) {
          priceLine = lines[j];
          break;
        }
        if (!description && !/^(?:\d+\.?|imagem)$/i.test(lines[j])) description = lines[j];
      }
      if (!priceLine) continue;

      const prices = {};
      const re = /\(([^)]+)\)\s*R\$\s*([\d.,]+)/gi;
      let match;
      while ((match = re.exec(priceLine))) prices[norm(match[1])] = money(match[2], "0,00");
      if (!Object.keys(prices).length) continue;

      const key = norm(name);
      if (seen.has(key)) continue;
      seen.add(key);
      flavors.push({
        nome: clean(name),
        descricao: clean(description),
        prices,
        imagem: findImageNearName(doc, name, categoryUrl)
      });
    }

    if (!flavors.length) return [];
    const products = [];
    for (const size of sizes) {
      const options = flavors
        .filter(flavor => flavor.prices[norm(size.code)])
        .map(flavor => ({
          nome: clean(flavor.nome).replace(new RegExp(`^${clean(categoryName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-–—:]?\\s*`, "i"), "") || flavor.nome,
          descricao: flavor.descricao,
          valor: flavor.prices[norm(size.code)] || "0,00",
          imagem: flavor.imagem,
          disponibilidade: "Delivery"
        }));
      if (!options.length) continue;

      products.push({
        nome: `${clean(categoryName)} - ${size.code} ${size.volume}`,
        descricao: `${size.label}${size.volume ? ` / ${size.volume}` : ""}. Escolha até ${size.maxFlavors} sabor${size.maxFlavors === 1 ? "" : "es"}.`,
        valor: "0,00",
        imagem: options.find(option => option.imagem)?.imagem || "",
        disponibilidade: "Delivery",
        groups: [{
          nome: "Escolha o sabor",
          tipoComplemento: size.maxFlavors <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
          qtdeMinima: "1",
          qtdeMaxima: String(size.maxFlavors),
          calculoComplementos: "Mais cara",
          options
        }]
      });
    }
    return products;
  }

  async function mapPool(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    async function run() {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        stopCheck();
        results[index] = await worker(items[index], index);
      }
    }
    const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, () => run());
    await Promise.all(workers);
    return results;
  }

  function rowsFromCategories(categories) {
    const rows = [];
    for (const category of categories) {
      if (!category.products?.length) continue;
      rows.push({ tipo: "Categoria", nome: clean(category.name) || "Cardápio" });

      for (const product of category.products) {
        rows.push({
          tipo: "Produto",
          nome: product.nome,
          descricao: product.descricao,
          valor: product.valor || "0,00",
          imagem: product.imagem || "",
          disponibilidade: product.disponibilidade || "Delivery"
        });

        for (const group of product.groups || []) {
          if (!group.options?.length) continue;
          rows.push({
            tipo: "Complemento",
            nome: group.nome || "Escolha uma opção",
            tipoComplemento: group.tipoComplemento,
            qtdeMinima: group.qtdeMinima,
            qtdeMaxima: group.qtdeMaxima,
            calculoComplementos: group.calculoComplementos || "Soma",
            reaproveitar: "Nao"
          });
          for (const option of group.options) {
            rows.push({
              tipo: "Opcao",
              nome: option.nome,
              descricao: option.descricao || "",
              valor: option.valor || "0,00",
              imagem: option.imagem || "",
              disponibilidade: option.disponibilidade || "Delivery"
            });
          }
        }
      }
    }
    return rows;
  }

  function categoryFromSnapshot(link, warnings = [], reason = "") {
    const fallbackProducts = snapshotCategoryProducts(link.name);
    if (!fallbackProducts.length) return null;

    const products = fallbackProducts.map(product => ({
      ...product,
      groups: normalizeDetailGroups(product.groups || []),
      detailSource: "snapshot"
    }));

    const suffix = reason ? ` (${clean(reason)})` : "";
    warnings.push(`${link.name}: categoria recuperada diretamente do snapshot histórico${suffix}.`);
    return {
      name: link.name,
      href: link.href,
      products,
      milkshakeCategory: /milkshake/i.test(`${link.name} ${link.href}`),
      categorySource: "snapshot"
    };
  }

  async function loadCategory(link, warnings = []) {
    const milkshakeCategory = /milkshake/i.test(`${link.name} ${link.href}`);

    // 0.8.110: com a loja fechada, algumas categorias (principalmente os
    // milkshakes) são substituídas pelo aviso do servidor antes mesmo de o
    // HTML da matriz chegar ao navegador. O snapshot já possui essas
    // categorias completas, então não dependemos de uma navegação impossível
    // para alcançar o fallback. Isso também evita retries/timeouts inúteis.
    if (milkshakeCategory && closedStoreDetected) {
      const snapCategory = categoryFromSnapshot(link, warnings, "loja fechada");
      if (snapCategory) return snapCategory;
    }

    let doc;
    try {
      doc = await fetchDocument(link.href);
    } catch (error) {
      if (milkshakeCategory) {
        const snapCategory = categoryFromSnapshot(
          link,
          warnings,
          error?.closedStore ? "página bloqueada com a loja fechada" : `página indisponível: ${error?.message || error}`
        );
        if (snapCategory) return snapCategory;
      }
      throw error;
    }

    let products = milkshakeCategory ? parseFlavorMatrix(doc, link.href, link.name) : parseStandardProducts(doc, link.href);

    if (milkshakeCategory && !products.length) {
      const snapCategory = categoryFromSnapshot(link, warnings, "a página atual não expôs a matriz de sabores");
      if (snapCategory) return snapCategory;
    }

    if (products.length && !milkshakeCategory) {
      products = await mapPool(products, DETAIL_CONCURRENCY, async (product) => {
        const enriched = await enrichProduct(product, link.name);
        if (enriched.detailError) {
          warnings.push(`${product.nome}: não consegui ler as opções (${enriched.detailError}).`);
        } else if (product.needsDetail && !enriched.groups.length && !product.valor) {
          warnings.push(`${product.nome}: o produto não exibe preço no card e nenhuma opção precificada foi encontrada.`);
        }
        return enriched;
      });

      const fromSnapshot = products.filter(product => product.detailSource === "snapshot").length;
      const fromCache = products.filter(product => product.detailSource === "cache").length;
      if (fromSnapshot) warnings.push(`${link.name}: ${fromSnapshot} produto(s) usaram complementos do snapshot histórico porque a loja está fechada.`);
      if (fromCache) warnings.push(`${link.name}: ${fromCache} produto(s) usaram complementos salvos anteriormente no cache do Hermes.`);
    }

    return { name: link.name, href: link.href, products, milkshakeCategory };
  }

  async function extract() {
    closedStoreDetected = false;
    closedStoreMessage = "";

    if (!platformDetected()) {
      throw new Error("Abra um cardápio da SJ Informática / Delivery Interativo antes de iniciar a extração.");
    }

    const root = await discoverCatalogRoot();
    const links = await collectCategoryLinks(root);
    if (!links.length) throw new Error("SJ Informática: nenhuma categoria foi encontrada.");

    const categories = [];
    const warnings = [];
    notify(`SJ Informática: ${links.length} categoria(s) encontrada(s).`);

    for (let index = 0; index < links.length; index += 1) {
      stopCheck();
      const link = links[index];
      notify(`SJ Informática: lendo ${link.name}...`, index + 1, links.length);
      try {
        const category = await loadCategory(link, warnings);
        if (category.products.length) categories.push(category);
        else warnings.push(`${link.name}: categoria sem produtos reconhecíveis.`);
      } catch (error) {
        warnings.push(`${link.name}: falha ao ler a categoria (${error?.message || error}).`);
      }

      // O backend é PHP tradicional e pode limitar rajadas de navegação.
      // Um intervalo mínimo entre categorias evita perder justamente as
      // últimas (como os dois milkshakes) sem sacrificar muito a velocidade.
      if (index < links.length - 1) await wait(120);
    }

    // Segunda passagem para categorias que falharam ou voltaram vazias.
    // Isso é especialmente importante para as duas matrizes de milkshake,
    // que ficam no final do catálogo e eram as primeiras a sumir quando o
    // servidor PHP limitava uma sequência de requisições.
    const loadedHrefs = new Set(categories.map(category => category.href));
    const missingLinks = links.filter(link => !loadedHrefs.has(link.href));
    for (const link of missingLinks) {
      stopCheck();
      await wait(650);
      try {
        notify(`SJ Informática: repetindo ${link.name}...`, links.length, links.length);
        const category = await loadCategory(link, warnings);
        if (category.products.length) categories.push(category);
      } catch (error) {
        warnings.push(`${link.name}: segunda tentativa falhou (${error?.message || error}).`);
      }
    }

    // Última rede de segurança: se uma categoria de milkshake conhecida ainda
    // estiver ausente (por redirect, bloqueio ou falha transitória), materializa
    // diretamente o snapshot antes de validar/gerar as linhas do CSV.
    // O href original é preservado, portanto a validação de catálogo completo
    // continua funcionando sem relaxar o bloqueio de segurança.
    const presentCategoryHrefs = new Set(categories.map(category => category.href));
    for (const link of links.filter(item => /milkshake/i.test(`${item.name} ${item.href}`))) {
      if (presentCategoryHrefs.has(link.href)) continue;
      const snapCategory = categoryFromSnapshot(link, warnings, "recuperação final de categoria bloqueada");
      if (!snapCategory) continue;
      categories.push(snapCategory);
      presentCategoryHrefs.add(link.href);
    }

    const discoveredProductCount = categories.reduce((sum, category) => sum + category.products.length, 0);
    if (!discoveredProductCount) {
      throw new Error("SJ Informática: nenhum produto foi encontrado no cardápio.");
    }

    const detailProducts = categories.flatMap(category => category.products).filter(product => product.needsDetail);
    const detailWithGroups = detailProducts.filter(product => (product.groups || []).some(group => (group.options || []).length));
    if (detailProducts.length >= 5 && detailWithGroups.length === 0) {
      const samples = detailProducts
        .filter(product => product.detailError)
        .slice(0, 3)
        .map(product => `${product.nome}: ${product.detailError}`)
        .join(" | ");
      throw new Error(
        `SJ Informática: ${detailProducts.length} produto(s) exigem complementos, mas nenhuma página adicionais-* foi materializada. ` +
        "O Hermes bloqueou o CSV para não gerar produtos R$ 0,00 sem opções." +
        (samples ? ` Diagnóstico: ${samples}` : "")
      );
    }

    const expectedMilkshakes = links.filter(link => /milkshake/i.test(`${link.name} ${link.href}`));
    const loadedMilkshakes = categories.filter(category => /milkshake/i.test(`${category.name} ${category.href || ""}`));
    if (expectedMilkshakes.length && loadedMilkshakes.length < expectedMilkshakes.length) {
      const missingNames = expectedMilkshakes
        .filter(link => !loadedMilkshakes.some(category => category.href === link.href))
        .map(link => link.name)
        .join(", ");
      throw new Error(
        `SJ Informática: não foi possível materializar ${missingNames || "todas as categorias de milkshake"}. ` +
        "O CSV foi bloqueado para evitar catálogo incompleto."
      );
    }

    // 0.8.111: nunca exportar silenciosamente um produto sem preço resolvido.
    // Isso cobre o Suco de Tamarindo da Tropykaly quando a loja está fechada:
    // o servidor bloqueia adicionais-* e o snapshot histórico não possui os
    // preços desse item. Em vez de inventar valores ou gerar R$ 0,00, o Hermes
    // bloqueia SOMENTE o produto órfão. Quando a loja estiver aberta e os
    // adicionais forem lidos, o cache real faz o item voltar automaticamente.
    const unresolved = categories.flatMap(category =>
      (category.products || []).map(product => ({ category, product }))
    ).filter(({ product }) => {
      const base = priceNumber(product.valor);
      const hasPricedOption = (product.groups || []).some(group =>
        (group.options || []).some(option => (priceNumber(option.valor) || 0) > 0)
      );
      return (!base || base <= 0) && !hasPricedOption;
    });

    // Se muitos produtos ficarem órfãos, isso indica regressão do scraper e não
    // um item isolado. Nesse cenário bloqueamos o CSV inteiro para não mascarar
    // um problema estrutural como ocorreu nas versões 0.8.103/0.8.104.
    const unresolvedHardLimit = Math.max(3, Math.ceil(discoveredProductCount * 0.05));
    if (unresolved.length >= unresolvedHardLimit) {
      const sampleNames = unresolved.slice(0, 6).map(({ product }) => product.nome).join(", ");
      throw new Error(
        `SJ Informática: ${unresolved.length} produto(s) ficaram R$ 0,00 sem opção precificada ` +
        `(ex.: ${sampleNames || "itens sem preço"}). O CSV foi bloqueado para evitar catálogo inválido.`
      );
    }

    if (unresolved.length) {
      const blocked = new Set(unresolved.map(({ product }) => product));
      for (const category of categories) {
        category.products = (category.products || []).filter(product => !blocked.has(product));
      }
      for (const { category, product } of unresolved) {
        warnings.push(
          `${category.name} > ${product.nome}: removido do CSV porque ficou R$ 0,00 e sem opção precificada. ` +
          `O Hermes não inventa valores; tente novamente com a loja aberta para capturar e armazenar os preços reais.`
        );
      }
      warnings.push(`${unresolved.length} produto(s) sem preço resolvido foram bloqueados individualmente para manter o CSV importável.`);
    }

    const safeCategories = categories.filter(category => (category.products || []).length);
    const rows = rowsFromCategories(safeCategories);
    const productCount = safeCategories.reduce((sum, category) => sum + category.products.length, 0);
    if (!productCount || !rows.length) {
      throw new Error("SJ Informática: nenhum produto válido restou após a validação de preços.");
    }

    notify(`SJ Informática: catálogo validado com ${productCount} produtos; preparando imagens e CSV...`, links.length, links.length);
    console.log("Hermes SJ Informática:", {
      categories: safeCategories.length,
      productsDiscovered: discoveredProductCount,
      productsExported: productCount,
      blockedUnresolved: unresolved.length,
      rows: rows.length,
      warnings
    });

    return {
      nomeArquivo: `catalogo_sjinformatica_${slugFile(storeName(root.doc)) || "extraido"}`,
      dadosBrutos: rows,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.SJInformaticaDebug = {
    platformDetected,
    categoryLinks,
    parseStandardProducts,
    parseChoiceGroups,
    parseFlavorMatrix,
    rowsFromCategories,
    mergeFragmentedAlternatives,
    parsePricedTextGroups,
    documentLines,
    money
  };
})();
