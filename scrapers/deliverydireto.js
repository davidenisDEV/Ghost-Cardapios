(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "deliverydireto";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value);
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function cleanDescription(value) {
    let text = clean(value);
    if (!text) return "";

    // O Delivery Direto pode envolver a descrição inteira em aspas no cadastro.
    // Removemos apenas pares externos completos; aspas internas permanecem intactas.
    const pairs = [["\"", "\""], ["“", "”"], ["‘", "’"]];
    for (const [open, close] of pairs) {
      if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
        text = clean(text.slice(open.length, text.length - close.length));
        break;
      }
    }
    return text;
  }

  function isTruncatedDescription(value) {
    return /(?:\.{3}|…)?\s*ver\s+mais\s*$/i.test(clean(value));
  }

  function descriptionScore(value) {
    const text = cleanDescription(value);
    if (!text) return -1;
    // Uma descrição marcada como "Ver mais" nunca deve vencer uma versão completa.
    return text.length - (isTruncatedDescription(text) ? 100000 : 0);
  }

  function bestDescription(...values) {
    let best = "";
    let score = -Infinity;
    for (const value of values) {
      const candidate = cleanDescription(value);
      const candidateScore = descriptionScore(candidate);
      if (candidateScore > score) {
        best = candidate;
        score = candidateScore;
      }
    }
    return best;
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function notify(message) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message
      });
    } catch (_) {}
  }

  function money(value, fallback = "") {
    if (value === null || value === undefined || value === "") return fallback;
    const raw = String(value).replace(/\u00a0/g, " ").trim();
    if (!raw) return fallback;

    const match = raw.match(/-?\d+(?:[.,]\d+)?/);
    if (!match) return fallback;
    let token = match[0];

    if (token.includes(",")) {
      token = token.replace(/\./g, "").replace(",", ".");
    } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(token)) {
      token = token.replace(/\./g, "");
    }

    const number = Number(token);
    if (!Number.isFinite(number)) return fallback;
    return number.toFixed(2).replace(".", ",");
  }

  function normalizeImage(raw) {
    let url = clean(raw);
    if (!url) return "";
    if (/item_image_placeholder|placeholder_logo/i.test(url)) return "";

    try {
      url = new URL(url, location.href).href;
    } catch (_) {}

    // O CDN de resize do Delivery Direto embute a URL original no próprio caminho.
    // Preferimos a origem CloudFront para evitar tamanhos reduzidos e URLs derivadas.
    const proxyMarker = "img.deliverydireto.com.br/unsafe/";
    if (url.includes(proxyMarker)) {
      const first = url.indexOf("https://");
      const second = url.indexOf("https://", first + 8);
      if (second >= 0) url = url.slice(second);
    }

    return url;
  }

  function firstImage(root) {
    if (!root) return "";
    const img = root.querySelector("img[data-src], img[data-thumbor], img[src]");
    return normalizeImage(
      img?.getAttribute("data-src") ||
      img?.getAttribute("data-thumbor") ||
      img?.currentSrc ||
      img?.src ||
      img?.getAttribute("src") ||
      ""
    );
  }

  function platformDetected() {
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)deliverydireto\.com\.br$/i.test(location.hostname) ||
      document.querySelector('script[src*="deliverydireto.com.br/ss/"]') ||
      document.querySelector('link[href*="deliverydireto.com.br/ss/"]') ||
      (html.includes("img.deliverydireto.com.br") && html.includes("js-products-section"))
    );
  }

  function storeName() {
    const candidates = [
      document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content,
      document.querySelector('meta[property="og:title"]')?.content,
      document.querySelector("h1")?.textContent,
      document.title
    ];
    for (const candidate of candidates) {
      const value = clean(candidate)
        .replace(/\s*[-–—|]\s*Delivery\s+OFICIAL.*$/i, "")
        .replace(/\s*[-–—|]\s*Delivery.*$/i, "");
      if (value) return value;
    }
    return location.hostname.split(".")[0] || "deliverydireto";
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

  function priceInfo(card) {
    const currentNode = card.querySelector(".prices-container .to-price .price-value, .to-price .price-value, .price-value");
    const oldNode = card.querySelector(".prices-container .from-price .price-value, .from-price .price-value");
    const current = money(currentNode?.textContent, "");
    const old = money(oldNode?.textContent, "");

    if (old && current && old !== current) {
      return { value: old, promotional: current };
    }
    return { value: current || old, promotional: "" };
  }

  function parseCard(card, categoryName, categoryId) {
    const id = clean(card?.dataset?.id || card?.id).replace(/^items-list-item-/, "");
    const title = clean(card?.querySelector(".item__left-side > .title, .title")?.textContent);
    const description = cleanDescription(card?.querySelector(".item__left-side > .description, .description")?.textContent);
    const prices = priceInfo(card);
    const status = clean(card?.dataset?.status).toUpperCase();
    const text = clean(card?.textContent);

    return {
      id,
      categoryId: clean(categoryId),
      categoryName: clean(categoryName) || "Cardápio",
      name: title,
      description,
      value: prices.value,
      promotional: prices.promotional,
      image: firstImage(card),
      status,
      unavailable: status && status !== "ACTIVE" || /esgotado|indispon[ií]vel/i.test(text),
      isFromPrice: /a\s+partir\s+de/i.test(text)
    };
  }

  function parseSection(section) {
    const categoryId = clean(section?.dataset?.category_id || section?.getAttribute("data-category_id"));
    const head = section?.querySelector(".js-products-section-head, .products-section__head");
    const categoryName = clean(
      head?.dataset?.name ||
      head?.querySelector(".title")?.textContent ||
      section?.querySelector(".products-section__head .title")?.textContent
    ) || "Cardápio";

    const products = [];
    const seen = new Set();
    for (const card of section?.querySelectorAll(".js-click-item[data-id], .items-list-item[data-id]") || []) {
      const product = parseCard(card, categoryName, categoryId);
      if (!product.id || !product.name || seen.has(product.id)) continue;
      seen.add(product.id);
      products.push(product);
    }

    return { categoryId, categoryName, products };
  }

  function sectionsFromDocument(doc) {
    return Array.from(doc.querySelectorAll(".js-products-section[data-category_id], .products-section[data-category_id]"))
      .map(parseSection)
      .filter(section => section.categoryId && section.categoryName);
  }

  function structuredProductsFromDocument(doc) {
    const exact = new Map();
    const byName = new Map();

    for (const script of doc?.querySelectorAll?.('script[type="application/ld+json"]') || []) {
      let parsed;
      try {
        parsed = JSON.parse(script.textContent || "");
      } catch (_) {
        continue;
      }

      const roots = Array.isArray(parsed) ? parsed : [parsed];
      for (const root of roots) {
        const products = Array.isArray(root?.owns) ? root.owns : [];
        for (const item of products) {
          if (!item || clean(item["@type"]).toLowerCase() !== "product") continue;
          const name = clean(item.name);
          const description = cleanDescription(item.description);
          const image = normalizeImage(Array.isArray(item.image) ? item.image[0] : item.image);
          if (!name || !description) continue;

          const nameKey = name.toLocaleLowerCase("pt-BR");
          if (image) exact.set(`${nameKey}|${image}`, bestDescription(description, exact.get(`${nameKey}|${image}`)));
          byName.set(nameKey, bestDescription(description, byName.get(nameKey)));
        }
      }
    }

    return { exact, byName };
  }

  function enrichWithStructuredProducts(byCategory, doc) {
    const index = structuredProductsFromDocument(doc);
    if (!index.exact.size && !index.byName.size) return;

    for (const category of byCategory.values()) {
      for (const [id, product] of category.products.entries()) {
        const nameKey = clean(product.name).toLocaleLowerCase("pt-BR");
        const image = normalizeImage(product.image);
        const exactDescription = image ? index.exact.get(`${nameKey}|${image}`) : "";
        const fallbackDescription = index.byName.get(nameKey) || "";
        category.products.set(id, {
          ...product,
          description: bestDescription(exactDescription, product.description, fallbackDescription)
        });
      }
    }
  }

  async function fetchCategoryDocument(url) {
    try {
      const response = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        headers: { accept: "text/html,application/xhtml+xml" }
      });
      if (!response.ok) return null;
      const text = await response.text();
      if (!/js-products-section|items-list-item/i.test(text)) return null;
      return new DOMParser().parseFromString(text, "text/html");
    } catch (_) {
      return null;
    }
  }

  function mergeProduct(existing, incoming) {
    if (!existing) return { ...incoming, description: cleanDescription(incoming?.description) };
    if (!incoming) return { ...existing, description: cleanDescription(existing?.description) };

    return {
      ...existing,
      name: existing.name || incoming.name,
      description: bestDescription(incoming.description, existing.description),
      value: existing.value || incoming.value,
      promotional: existing.promotional || incoming.promotional,
      image: existing.image || incoming.image,
      status: existing.status || incoming.status,
      unavailable: Boolean(existing.unavailable || incoming.unavailable),
      isFromPrice: Boolean(existing.isFromPrice || incoming.isFromPrice)
    };
  }

  function mergeSectionsInto(byCategory, sections = []) {
    for (const section of sections) {
      let target = byCategory.get(section.categoryId);
      if (!target) {
        target = { categoryId: section.categoryId, categoryName: section.categoryName, products: new Map() };
        byCategory.set(section.categoryId, target);
      }
      if (!target.categoryName || target.categoryName === "Cardápio") target.categoryName = section.categoryName;

      for (const product of section.products || []) {
        target.products.set(product.id, mergeProduct(target.products.get(product.id), product));
      }
    }
  }

  function menuDocumentUrl() {
    try {
      const url = new URL(location.href);
      url.searchParams.set("dd", "menu");
      url.hash = "";
      return url.href;
    } catch (_) {
      return location.href;
    }
  }

  async function collectCatalog() {
    const byCategory = new Map();

    // O DOM vivo pode ter sido truncado pelo componente "Ver mais". Primeiro
    // mapeamos o que está renderizado e depois sobrepomos a resposta HTML bruta
    // do próprio menu, que preserva a descrição integral cadastrada no servidor.
    mergeSectionsInto(byCategory, sectionsFromDocument(document));
    // JSON-LD do próprio documento mantém descrições completas mesmo quando o
    // componente visual já aplicou truncamento. É um fallback local, sem rede.
    enrichWithStructuredProducts(byCategory, document);

    const sourceDoc = await fetchCategoryDocument(menuDocumentUrl());
    if (sourceDoc) {
      mergeSectionsInto(byCategory, sectionsFromDocument(sourceDoc));
      enrichWithStructuredProducts(byCategory, sourceDoc);
    }

    const links = Array.from(document.querySelectorAll(
      ".js-products-section-head .js-products-section__head__see-more[href], .products-section__head__see-more[href]"
    ));

    for (let index = 0; index < links.length; index += 1) {
      stopCheck();
      const link = links[index];
      const section = link.closest(".js-products-section, .products-section");
      const categoryId = clean(section?.dataset?.category_id || section?.getAttribute("data-category_id"));
      const href = link.href || link.getAttribute("href");
      if (!categoryId || !href) continue;

      notify(`Delivery Direto: conferindo categoria ${index + 1}/${links.length}...`);
      const doc = await fetchCategoryDocument(href);
      if (!doc) continue;

      const parsedSections = sectionsFromDocument(doc);
      const parsed = parsedSections.find(item => item.categoryId === categoryId) || parsedSections[0];
      if (!parsed) continue;
      mergeSectionsInto(byCategory, [parsed]);
    }

    return Array.from(byCategory.values()).map(section => ({
      categoryId: section.categoryId,
      categoryName: section.categoryName,
      products: Array.from(section.products.values())
    }));
  }

  function modalVisible() {
    const modal = document.querySelector("#modal, .modal");
    if (!modal) return false;
    try {
      const style = getComputedStyle(modal);
      return style.display !== "none" && style.visibility !== "hidden" && !modal.classList.contains("is-hidden");
    } catch (_) {
      return true;
    }
  }

  async function waitFor(test, timeout = 5000, interval = 80) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      stopCheck();
      const value = test();
      if (value) return value;
      await sleep(interval);
    }
    return null;
  }

  async function closeModal() {
    if (!modalVisible()) return;
    const close = document.querySelector("#modal .js-modal-close, .modal .js-modal-close");
    if (close) {
      try { close.click(); } catch (_) {}
    }
    await waitFor(() => !modalVisible(), 1800, 60);
    await sleep(40);
  }

  function mapCalculation(raw) {
    const value = clean(raw).toUpperCase();
    if (value.includes("AVERAGE") || value.includes("MEDIA")) return "Media";
    if (value.includes("MAX") || value.includes("HIGHEST") || value.includes("MAIOR")) return "Mais cara";
    if (value.includes("MIN") || value.includes("LOWEST") || value.includes("MENOR")) return "Mais barato";
    return "Soma";
  }

  function parseGroup(list) {
    const container = list.closest(".item-properties") || list.parentElement;
    const name = clean(list.dataset.name || container?.querySelector(".property > .title, .property .title")?.textContent) || "Opções";
    const description = cleanDescription(list.dataset.description || "");
    const choiceType = clean(list.dataset.choice_type).toLowerCase();
    let min = Number.parseInt(list.dataset.combo_min_choices, 10);
    let max = Number.parseInt(list.dataset.combo_max_choices, 10);
    if (!Number.isFinite(min) || min < 0) min = 0;
    if (!Number.isFinite(max) || max < 1) max = choiceType === "radio" ? 1 : 1;
    if (min > max) min = max;

    const repeatable = Boolean(
      container?.querySelector(".js-input-properties-val, .js-increase-option, .js-decrease-option")
    );
    let type = "Apenas uma opcao";
    if (max > 1 || choiceType === "multiple" || choiceType === "checkbox") {
      type = repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao";
    }

    const options = [];
    const optionSeen = new Set();
    for (const input of list.querySelectorAll("input.item-properties-option[data-id]")) {
      const id = clean(input.dataset.id);
      if (!id || optionSeen.has(id)) continue;
      optionSeen.add(id);
      const li = input.closest("li") || input.parentElement;
      const optionName = clean(input.dataset.name || li?.querySelector(".option-name, .name")?.textContent);
      if (!optionName) continue;
      const optionDescription = cleanDescription(
        input.dataset.description ||
        li?.querySelector(".option-description")?.textContent
      );
      const optionStatus = clean(input.dataset.status).toUpperCase();
      options.push({
        id,
        name: optionName,
        description: optionDescription,
        value: money(input.dataset.price ?? input.dataset.formatted_price, "0,00"),
        image: firstImage(li),
        availability: "Delivery"
      });
    }

    return {
      id: clean(list.dataset.id),
      name,
      description,
      min,
      max,
      type,
      calculation: mapCalculation(list.dataset.price_calculation_type),
      options
    };
  }

  function parseOpenModal(expected) {
    const modal = document.querySelector("#modal, .modal");
    if (!modal) return null;

    const modalName = clean(modal.querySelector(".item-name")?.textContent) || expected.name;
    const modalDescription = bestDescription(
      modal.querySelector(".js-item-description .box-text, .item-description-container .box-text")?.textContent,
      expected.description
    );
    const modalImage = firstImage(modal.querySelector(".js-right-side") || modal) || expected.image;
    const groups = Array.from(modal.querySelectorAll(".item-properties-list[data-id]"))
      .map(parseGroup)
      .filter(group => group.name && group.options.length);

    return {
      name: modalName,
      description: modalDescription,
      image: modalImage,
      groups
    };
  }

  function liveCardForProduct(product) {
    return Array.from(document.querySelectorAll(".js-click-item[data-id], .items-list-item[data-id]"))
      .find(node => clean(node.dataset?.id) === product.id) || null;
  }

  async function openAndParseProduct(product) {
    const card = liveCardForProduct(product);
    if (!card) return { details: null, reason: "produto só apareceu na página completa da categoria" };

    await closeModal();
    stopCheck();
    try {
      card.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    } catch (_) {}

    try {
      card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    } catch (_) {
      try { card.click(); } catch (_) {}
    }

    const ready = await waitFor(() => {
      if (!modalVisible()) return null;
      const modal = document.querySelector("#modal, .modal");
      const name = clean(modal?.querySelector(".item-name")?.textContent);
      const belongsByGroup = Boolean(modal?.querySelector(`.item-properties-list[data-items_id="${product.id}"]`));
      if (belongsByGroup || (name && name === product.name)) return modal;
      return null;
    }, 5500, 80);

    if (!ready) {
      await closeModal();
      return { details: null, reason: "modal de detalhes não abriu" };
    }

    const details = parseOpenModal(product);
    await closeModal();
    return { details, reason: "" };
  }

  function numberFromMoney(value) {
    const normalized = money(value, "");
    if (!normalized) return null;
    const number = Number(normalized.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }

  function canonicalOptionSignature(option = {}) {
    return JSON.stringify({
      id: clean(option.id),
      name: clean(option.name),
      description: cleanDescription(option.description),
      value: money(option.value, "0,00"),
      image: normalizeImage(option.image),
      availability: clean(option.availability) || "Delivery"
    });
  }

  function canonicalGroupSignature(group = {}) {
    const options = (group.options || [])
      .map(canonicalOptionSignature)
      .sort((a, b) => a.localeCompare(b));

    return JSON.stringify({
      name: clean(group.name),
      description: cleanDescription(group.description),
      min: Number(group.min) || 0,
      max: Number(group.max) || 1,
      type: clean(group.type),
      calculation: clean(group.calculation) || "Soma",
      options
    });
  }

  function shortHash(value) {
    let hash = 2166136261;
    const text = String(value ?? "");
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function buildGroupCodeResolver(extractedCatalog = []) {
    const variantsByBase = new Map();

    for (const category of extractedCatalog) {
      for (const entry of category.products || []) {
        for (const group of entry.details?.groups || []) {
          const signature = canonicalGroupSignature(group);
          const base = clean(group.id) || `ddgrp_${shortHash(signature)}`;
          if (!variantsByBase.has(base)) variantsByBase.set(base, new Set());
          variantsByBase.get(base).add(signature);
        }
      }
    }

    return function resolveGroupCode(group) {
      const signature = canonicalGroupSignature(group);
      const base = clean(group.id) || `ddgrp_${shortHash(signature)}`;
      const variants = variantsByBase.get(base);
      if (!variants || variants.size <= 1) return base;
      return `${base}_v_${shortHash(signature)}`;
    };
  }

  function addZeroPriceWarnings(product, details, warnings) {
    const productBase = numberFromMoney(product.value);
    for (const group of details?.groups || []) {
      if (!(Number(group.min) > 0) || !group.options?.length) continue;

      const values = group.options.map(option => ({
        option,
        value: numberFromMoney(option.value)
      }));
      const hasPositive = values.some(item => item.value !== null && item.value > 0);
      const zeroOptions = values.filter(item => item.value === 0);
      if (!zeroOptions.length) continue;

      // Evita ruído em escolhas inclusas no preço do produto (ex.: "Não precisa"
      // em talheres). O caso suspeito é um produto base zerado cujo grupo
      // obrigatório mistura opções pagas e uma opção zerada.
      if (!(productBase === 0 && hasPositive)) continue;

      for (const item of zeroOptions) {
        warnings.push({
          produto: product.name,
          motivo: `opção obrigatória com preço zero: ${group.name} > ${item.option.name}`
        });
      }
    }
  }

  function productLine(product, details) {
    // DISPONIBILIDADE DO ITEM no importador é canal, não estoque temporário.
    // Portanto itens fechados/esgotados continuam em Delivery em vez de serem desativados.
    const availability = "Delivery";
    return {
      tipo: "Produto",
      nome: details?.name || product.name,
      descricao: bestDescription(details?.description, product.description),
      valor: product.value,
      valorPromocional: product.promotional,
      imagem: details?.image || product.image,
      codigoPDV: product.id,
      disponibilidade: availability
    };
  }

  function appendGroups(out, details, resolveGroupCode) {
    for (const group of details?.groups || []) {
      out.push({
        tipo: "Complemento",
        nome: group.name,
        descricao: group.description,
        codigoPDV: resolveGroupCode ? resolveGroupCode(group) : group.id,
        tipoComplemento: group.type,
        qtdeMinima: group.min,
        qtdeMaxima: group.max,
        calculoComplementos: group.calculation,
        reaproveitar: "Nao"
      });
      for (const option of group.options) {
        out.push({
          tipo: "Opcao",
          nome: option.name,
          descricao: option.description,
          valor: option.value,
          imagem: option.image,
          codigoPDV: option.id,
          disponibilidade: option.availability
        });
      }
    }
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Delivery Direto não detectado nesta página.");
    }

    notify("Delivery Direto: mapeando categorias e produtos...");
    const catalog = await collectCatalog();
    const totalProducts = catalog.reduce((sum, category) => sum + category.products.length, 0);
    if (!catalog.length || !totalProducts) throw new Error("Nenhum produto do Delivery Direto foi encontrado.");

    const detailsCache = new Map();
    const warnings = [];
    const extractedCatalog = [];
    let processed = 0;

    // Primeiro coletamos todos os detalhes. Isso permite detectar, globalmente,
    // quando o Delivery Direto reutiliza o mesmo ID para variantes reais de um
    // complemento antes de escrever qualquer CODIGO PDV no CSV.
    for (const category of catalog) {
      stopCheck();
      const extractedCategory = {
        categoryId: category.categoryId,
        categoryName: category.categoryName,
        products: []
      };

      for (const product of category.products) {
        stopCheck();
        processed += 1;
        notify(`Delivery Direto: ${processed}/${totalProducts} • ${product.name}`);

        let cached = detailsCache.get(product.id);
        if (!cached) {
          cached = await openAndParseProduct(product);
          detailsCache.set(product.id, cached);
        }

        const details = cached?.details || null;
        if (!details && cached?.reason) {
          warnings.push({ produto: product.name, motivo: `detalhes/complementos não confirmados: ${cached.reason}` });
        }

        const finalDescription = bestDescription(details?.description, product.description);
        if (isTruncatedDescription(finalDescription)) {
          warnings.push({
            produto: product.name,
            motivo: "descrição ainda aparece truncada com Ver mais; revisar captura do HTML bruto"
          });
        }

        addZeroPriceWarnings(product, details, warnings);
        extractedCategory.products.push({ product, details });
      }

      extractedCatalog.push(extractedCategory);
    }

    const resolveGroupCode = buildGroupCodeResolver(extractedCatalog);
    const out = [];

    for (const category of extractedCatalog) {
      out.push({ tipo: "Categoria", nome: category.categoryName });
      for (const entry of category.products) {
        out.push(productLine(entry.product, entry.details));
        appendGroups(out, entry.details, resolveGroupCode);
      }
    }

    const semPreco = out.filter(item => item.tipo === "Produto" && !clean(item.valor));
    for (const product of semPreco) {
      warnings.push({ produto: product.nome, motivo: "produto sem preço base visível no catálogo" });
    }

    return {
      nomeArquivo: `catalogo_deliverydireto_${slugFile(storeName()) || "extraido"}`,
      dadosBrutos: out,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
