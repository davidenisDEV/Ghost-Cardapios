(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;
  const PRICE_RE = /R\$\s*([\d.]+,\d{2})|\b(\d{1,5}[.,]\d{2})\b/i;
  const MAX_PAGES = 30;
  const DETAIL_CONCURRENCY = 4;

  function clean(value) {
    const text = Utils.limparSeguro(value || "");
    if (!text) return "";
    return text
      .replace(/<\s*br\s*\/?\s*>/gi, " ")
      .replace(/([!?.,;:])\s*br(?=\s|$)/gi, "$1 ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function reportProgress(message, current = 0, total = 0) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message: clean(message),
        current,
        total
      });
    } catch (_) {}
  }

  function getHostSlug() {
    const host = location.hostname.toLowerCase();
    if (!host.endsWith(".batataisfood.com.br")) return "batataisfood";
    const first = host.split(".")[0];
    return first && !["www", "painel"].includes(first) ? first : "batataisfood";
  }

  function fileName() {
    const title = clean(document.title).replace(/\s*[|\-–—]\s*Batatais\s*Food.*$/i, "");
    const base = title || getHostSlug();
    return `catalogo_batataisfood_${base}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
  }

  function priceText(value) {
    if (value === null || value === undefined || value === "") return "";
    if (typeof value === "number" && Number.isFinite(value)) {
      return value.toFixed(2).replace(".", ",");
    }
    const text = clean(value);
    if (!text) return "";
    const match = text.match(PRICE_RE);
    const raw = match?.[1] || match?.[2] || "";
    if (!raw) return "";
    if (raw.includes(",")) return raw.replace(/\./g, "");
    const num = Number(raw);
    return Number.isFinite(num) ? num.toFixed(2).replace(".", ",") : raw;
  }

  function numericPrice(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const text = priceText(value);
    if (!text) return null;
    const num = Number(text.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(num) ? num : null;
  }

  function primaryImageFromElement(root) {
    const img = root?.querySelector?.("img");
    if (!img) return "";
    const candidates = [
      img.getAttribute("data-src"),
      img.getAttribute("data-lazy-src"),
      img.currentSrc,
      img.getAttribute("src")
    ];
    return clean(candidates.find((url) => url && !String(url).startsWith("data:")) || "");
  }

  function productImage(product, fallback = "") {
    const images = Array.isArray(product?.images) ? product.images : [];
    const primary = images.find((img) => img?.isPrimary) || images[0];
    return clean(primary?.primary || primary?.gallery || primary?.thumb || fallback);
  }

  function catalogRootUrl(page = 1) {
    const url = new URL("/", location.origin);
    const current = new URL(location.href);
    const loja = current.searchParams.get("loja");
    if (loja) url.searchParams.set("loja", loja);
    if (page > 1) url.searchParams.set("page", String(page));
    return url.href;
  }

  async function fetchText(url, timeout = 15000) {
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
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  function categoryForProductAnchor(anchor) {
    let cursor = anchor.parentElement;
    for (let depth = 0; cursor && depth < 8; depth += 1, cursor = cursor.parentElement) {
      if (cursor.id) {
        const heading = cursor.querySelector(":scope > div h1.title strong, :scope > div h1 strong, :scope > h1 strong, :scope > h1");
        const category = clean(heading?.textContent);
        if (category) return category;
      }
    }

    cursor = anchor.parentElement;
    for (let depth = 0; cursor && depth < 8; depth += 1, cursor = cursor.parentElement) {
      let prev = cursor.previousElementSibling;
      while (prev) {
        const heading = prev.matches?.("h1,h2,h3") ? prev : prev.querySelector?.("h1,h2,h3");
        const category = clean(heading?.textContent);
        if (category) return category;
        prev = prev.previousElementSibling;
      }
    }
    return "Cardápio";
  }

  function parseCatalogHtml(html, baseUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const products = [];
    const seen = new Set();

    const anchors = [...doc.querySelectorAll('a[href^="/produtos/"], a[href*="/produtos/"]')];
    for (const anchor of anchors) {
      const href = clean(anchor.getAttribute("href"));
      if (!href) continue;
      let detailUrl = "";
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.origin !== location.origin) continue;
        detailUrl = resolved.href;
      } catch (_) {
        continue;
      }
      if (seen.has(detailUrl)) continue;

      const name = clean(anchor.querySelector(".product-title, .card-title, h1, h2, h3")?.textContent);
      if (!name) continue;
      const description = clean(anchor.querySelector(".description, [class*='description'], small.text-muted, p")?.textContent);
      const value = priceText(anchor.querySelector(".product-price, [class*='price']")?.textContent || anchor.textContent);
      const image = primaryImageFromElement(anchor);
      const category = categoryForProductAnchor(anchor);

      seen.add(detailUrl);
      products.push({ category, name, description, value, image, detailUrl });
    }

    let maxPage = 1;
    for (const link of doc.querySelectorAll('a[href*="page="]')) {
      try {
        const page = Number(new URL(link.getAttribute("href"), baseUrl).searchParams.get("page"));
        if (Number.isInteger(page) && page > maxPage) maxPage = page;
      } catch (_) {}
    }

    return { products, maxPage: Math.min(Math.max(maxPage, 1), MAX_PAGES) };
  }

  async function collectCatalog() {
    reportProgress("Lendo a lista de produtos do Batatais Food...");
    const firstUrl = catalogRootUrl(1);
    const firstHtml = await fetchText(firstUrl);
    const first = parseCatalogHtml(firstHtml, firstUrl);

    const all = [...first.products];
    const seen = new Set(all.map((item) => item.detailUrl));
    const totalPages = first.maxPage;

    for (let page = 2; page <= totalPages; page += 1) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
      reportProgress(`Lendo página ${page} de ${totalPages} do catálogo...`, page, totalPages);
      const url = catalogRootUrl(page);
      try {
        const parsed = parseCatalogHtml(await fetchText(url), url);
        for (const item of parsed.products) {
          if (seen.has(item.detailUrl)) continue;
          seen.add(item.detailUrl);
          all.push(item);
        }
      } catch (error) {
        console.warn(`Hermes/Batatais Food: falha ao ler página ${page}`, error);
      }
    }

    return all;
  }

  class NuxtLiteralParser {
    constructor(text, index = 0) {
      this.text = text;
      this.i = index;
    }

    skip() {
      while (this.i < this.text.length && /\s/.test(this.text[this.i])) this.i += 1;
    }

    parseValue() {
      this.skip();
      const char = this.text[this.i];
      if (char === '"' || char === "'") return this.parseString();
      if (char === "{") return this.parseObject();
      if (char === "[") return this.parseArray();
      if (char === "-" || /[0-9]/.test(char || "")) return this.parseNumber();

      const id = this.parseIdentifier();
      if (id === "true") return true;
      if (id === "false") return false;
      if (id === "null") return null;
      if (id === "undefined") return undefined;
      if (!id) throw new Error(`Valor Nuxt inválido na posição ${this.i}`);
      return { __hermesNuxtRef: id };
    }

    parseString() {
      this.skip();
      const quote = this.text[this.i++];
      const start = this.i - 1;
      let escaped = false;
      while (this.i < this.text.length) {
        const char = this.text[this.i++];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === "\\") {
          escaped = true;
          continue;
        }
        if (char === quote) break;
      }

      const raw = this.text.slice(start, this.i);
      if (quote === '"') return JSON.parse(raw);

      let result = "";
      for (let j = 1; j < raw.length - 1; j += 1) {
        let char = raw[j];
        if (char !== "\\") {
          result += char;
          continue;
        }
        char = raw[++j];
        if (char === "n") result += "\n";
        else if (char === "r") result += "\r";
        else if (char === "t") result += "\t";
        else result += char;
      }
      return result;
    }

    parseNumber() {
      this.skip();
      const match = this.text.slice(this.i).match(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
      if (!match) throw new Error(`Número Nuxt inválido na posição ${this.i}`);
      this.i += match[0].length;
      return Number(match[0]);
    }

    parseIdentifier() {
      this.skip();
      const match = this.text.slice(this.i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      if (!match) return "";
      this.i += match[0].length;
      return match[0];
    }

    parseKey() {
      this.skip();
      const char = this.text[this.i];
      if (char === '"' || char === "'") return this.parseString();
      const id = this.parseIdentifier();
      if (id) return id;
      const numeric = this.text.slice(this.i).match(/^\d+/);
      if (numeric) {
        this.i += numeric[0].length;
        return numeric[0];
      }
      throw new Error(`Chave Nuxt inválida na posição ${this.i}`);
    }

    parseObject() {
      this.skip();
      this.i += 1;
      const result = {};
      this.skip();
      if (this.text[this.i] === "}") {
        this.i += 1;
        return result;
      }

      while (this.i < this.text.length) {
        const key = this.parseKey();
        this.skip();
        if (this.text[this.i++] !== ":") throw new Error(`Objeto Nuxt inválido na posição ${this.i}`);
        result[key] = this.parseValue();
        this.skip();
        const separator = this.text[this.i++];
        if (separator === "}") break;
        if (separator !== ",") throw new Error(`Separador Nuxt inválido na posição ${this.i}`);
      }
      return result;
    }

    parseArray() {
      this.skip();
      this.i += 1;
      const result = [];
      this.skip();
      if (this.text[this.i] === "]") {
        this.i += 1;
        return result;
      }

      while (this.i < this.text.length) {
        result.push(this.parseValue());
        this.skip();
        const separator = this.text[this.i++];
        if (separator === "]") break;
        if (separator !== ",") throw new Error(`Array Nuxt inválido na posição ${this.i}`);
      }
      return result;
    }
  }

  function resolveNuxtRefs(value, env) {
    if (Array.isArray(value)) return value.map((item) => resolveNuxtRefs(item, env));
    if (!value || typeof value !== "object") return value;
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "__hermesNuxtRef") return env[value.__hermesNuxtRef];
    const result = {};
    for (const [key, item] of Object.entries(value)) result[key] = resolveNuxtRefs(item, env);
    return result;
  }

  function parseNuxtAssignment(scriptText) {
    const source = String(scriptText || "");
    const fnIndex = source.indexOf("function(");
    if (fnIndex < 0) throw new Error("Estado Nuxt sem função serializada");

    const paramsStart = fnIndex + "function(".length;
    const paramsEnd = source.indexOf(")", paramsStart);
    if (paramsEnd < 0) throw new Error("Parâmetros Nuxt incompletos");
    const params = source.slice(paramsStart, paramsEnd).split(",").map((item) => item.trim()).filter(Boolean);

    const returnIndex = source.indexOf("return", paramsEnd);
    if (returnIndex < 0) throw new Error("Estado Nuxt sem retorno");

    const parser = new NuxtLiteralParser(source, returnIndex + "return".length);
    const rawState = parser.parseValue();
    parser.skip();
    if (source[parser.i] !== "}") throw new Error("Fim da função Nuxt não encontrado");
    parser.i += 1;
    parser.skip();
    if (source[parser.i] !== "(") throw new Error("Argumentos Nuxt não encontrados");
    parser.i += 1;

    const args = [];
    parser.skip();
    if (source[parser.i] !== ")") {
      while (parser.i < source.length) {
        args.push(parser.parseValue());
        parser.skip();
        const separator = source[parser.i++];
        if (separator === ")") break;
        if (separator !== ",") throw new Error("Lista de argumentos Nuxt inválida");
      }
    } else {
      parser.i += 1;
    }

    const env = {};
    params.forEach((param, index) => { env[param] = args[index]; });
    return resolveNuxtRefs(rawState, env);
  }

  function nuxtStateFromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const script = [...doc.querySelectorAll("script")].find((el) => /window\.__NUXT__\s*=/.test(el.textContent || ""));
    if (!script) return null;
    return parseNuxtAssignment(script.textContent || "");
  }

  function currentProductFromHtml(html, fallback) {
    const doc = new DOMParser().parseFromString(html, "text/html");

    let structured = null;
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(script.textContent || "null");
        const candidates = Array.isArray(parsed) ? parsed : [parsed];
        structured = candidates.find((item) => item && item["@type"] === "Product") || structured;
      } catch (_) {}
    }

    const name = clean(
      doc.querySelector('h1.title, [data-hid="og:title"], meta[property="og:title"]')?.textContent ||
      doc.querySelector('meta[data-hid="og:title"], meta[property="og:title"]')?.getAttribute("content") ||
      structured?.name ||
      fallback?.name
    );

    const description = clean(
      doc.querySelector('.col-12.col-md-6 > p.text-muted, h1.title + p.text-muted, p.text-muted')?.textContent ||
      structured?.description ||
      fallback?.description
    );

    let image = clean(
      structured?.image ||
      doc.querySelector('meta[data-hid="og:image"], meta[property="og:image"]')?.getAttribute("content") ||
      primaryImageFromElement(doc.querySelector('.VueCarousel-slide, .pb-3, .col-12.col-md-6')) ||
      fallback?.image
    );

    // Evita usar o logo/ícone da loja como se fosse foto do produto.
    if (/\/(?:icon\d*|logo)_/i.test(image) || /domain-images\/[^/]+\/(?:icon|logo)/i.test(image)) {
      image = clean(fallback?.image);
    }

    let value = priceText(structured?.offers?.price);
    if (!value) {
      const priceNode = [...doc.querySelectorAll('.title, [class*="price"]')].find((el) => /R\$\s*[\d.,]+/.test(el.textContent || ""));
      value = priceText(priceNode?.textContent || fallback?.value);
    }

    const selectedCategory = clean(doc.querySelector('.scroll-item-selected')?.textContent);
    return {
      category: selectedCategory || fallback?.category || "Cardápio",
      name: name || fallback?.name || "",
      description,
      value: value || fallback?.value || "",
      image,
      code: clean(fallback?.code),
      groups: []
    };
  }

  function expectedSlug(detailUrl) {
    try {
      const parts = new URL(detailUrl, location.origin).pathname.split("/").filter(Boolean);
      return clean(parts[parts.length - 1]).toLowerCase();
    } catch (_) {
      return "";
    }
  }

  function activeAvailability(variation) {
    const availability = Array.isArray(variation?.availability) ? variation.availability : [];
    return availability.find((item) => item?.isActive !== false) || availability[0] || null;
  }

  function variationPrice(variation) {
    return numericPrice(activeAvailability(variation)?.price);
  }

  function variationName(variation, index) {
    return clean(variation?.gridVariation?.name || variation?.name || `Variação ${index + 1}`);
  }

  function groupOptions(group) {
    const result = [];
    const seen = new Set();
    for (const composition of group?.compositions || []) {
      if (composition?.isActive === false || composition?.feedstock?.isActive === false) continue;
      const name = clean(composition?.feedstock?.name || composition?.name);
      if (!name) continue;
      const price = numericPrice(
        composition?.price ?? composition?.value ?? composition?.amount ?? composition?.feedstock?.price
      ) || 0;
      const key = `${name.toLowerCase()}|${price}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ name, price, code: clean(composition?.feedstock?.codeEx || composition?.codeEx) });
    }
    return result;
  }

  function limitsDescription(label, perVariation) {
    const parts = perVariation
      .filter((item) => item.max !== null && item.max !== undefined)
      .map((item) => `${item.variation}: máx. ${item.max}`);
    if (parts.length <= 1) return "";
    const unique = new Set(parts.map((part) => part.replace(/^.*?: /, "")));
    return unique.size > 1 ? `${label} por tamanho — ${parts.join("; ")}` : "";
  }

  function buildGroups(productData, variations, basePrice) {
    const groups = [];

    if (variations.length > 1) {
      groups.push({
        name: clean(variations[0]?.grid?.name) || "Tamanhos",
        min: 1,
        max: 1,
        description: "",
        options: variations.map((variation, index) => {
          const price = variationPrice(variation);
          return {
            name: variationName(variation, index),
            price: price === null || basePrice === null ? 0 : Math.max(0, price - basePrice),
            code: clean(variation?.codeEx)
          };
        })
      });
    }

    const grouped = new Map();
    variations.forEach((variation, variationIndex) => {
      const variationLabel = variationName(variation, variationIndex);
      for (const group of variation?.compositionsGrouped || []) {
        if (group?.isActive === false) continue;
        const name = clean(group?.name) || "Opções";
        if (!grouped.has(name)) grouped.set(name, []);
        grouped.get(name).push({ variation: variationLabel, group });
      }
    });

    for (const [name, entries] of grouped.entries()) {
      const optionMap = new Map();
      const mins = [];
      const maxs = [];
      const perVariation = [];

      for (const entry of entries) {
        const options = groupOptions(entry.group);
        for (const option of options) {
          const key = `${option.name.toLowerCase()}|${option.price}`;
          if (!optionMap.has(key)) optionMap.set(key, option);
        }
        const min = Number.isFinite(Number(entry.group?.min))
          ? Number(entry.group.min)
          : (entry.group?.required ? 1 : 0);
        const max = Number.isFinite(Number(entry.group?.max))
          ? Number(entry.group.max)
          : (options.length === 2 && min <= 1 ? 1 : options.length);
        mins.push(min);
        maxs.push(max);
        perVariation.push({ variation: entry.variation, min, max });
      }

      const options = [...optionMap.values()];
      if (!options.length) continue;
      const min = mins.length ? Math.min(...mins) : 0;
      const max = maxs.length ? Math.max(...maxs) : Math.max(1, options.length);
      groups.push({
        name,
        min,
        max,
        description: limitsDescription("Limites", perVariation),
        options
      });
    }

    const complements = (productData?.complements || []).filter((item) => item?.isActive !== false && clean(item?.name));
    const complementLimits = variations
      .map((variation, index) => ({
        variation: variationName(variation, index),
        max: variation?.complement?.enable === false ? 0 : Number(variation?.complement?.limit)
      }))
      .filter((item) => Number.isFinite(item.max) && item.max > 0);

    if (complements.length && complementLimits.length) {
      groups.push({
        name: "Adicionais",
        min: 0,
        max: Math.max(...complementLimits.map((item) => item.max)),
        description: limitsDescription("Limite de adicionais", complementLimits),
        options: complements.map((item) => ({
          name: clean(item.name),
          price: numericPrice(item.price) || 0,
          code: clean(item.codeEx)
        }))
      });
    }

    return groups;
  }

  function detailFromNuxt(state, fallback, detailUrl = "") {
    const productData = (state?.data || []).find((item) => item?.product) || null;
    const product = productData?.product;
    if (!product) return null;

    const wantedSlug = expectedSlug(detailUrl);
    const stateSlug = clean(product?.slug).toLowerCase();
    if (wantedSlug && stateSlug && wantedSlug !== stateSlug) {
      console.warn(`Hermes/Batatais Food: estado Nuxt descartado por divergência de rota (${stateSlug} != ${wantedSlug}).`);
      return null;
    }

    const variations = (Array.isArray(product.variations) ? product.variations : [])
      .filter((variation) => variation?.isActive !== false && activeAvailability(variation)?.isActive !== false);
    const variationPrices = variations.map(variationPrice).filter((value) => value !== null);
    const basePrice = variationPrices.length ? Math.min(...variationPrices) : numericPrice(fallback.value);

    return {
      category: clean(product?.category?.name || fallback.category || "Cardápio"),
      name: clean(product?.name || fallback.name),
      description: clean(product?.description || fallback.description),
      value: priceText(basePrice === null ? fallback.value : basePrice),
      image: productImage(product, fallback.image),
      code: clean(product?.codeEx),
      groups: buildGroups(productData, variations, basePrice)
    };
  }

  function pushGroupRows(rows, groups) {
    for (const group of groups || []) {
      const max = Math.max(1, Number(group.max) || 1);
      rows.push({
        tipo: "Complemento",
        nome: clean(group.name) || "Opções",
        descricao: clean(group.description),
        tipoComplemento: max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao",
        qtdeMinima: String(Math.max(0, Number(group.min) || 0)),
        qtdeMaxima: String(max),
        calculoComplementos: "Soma"
      });

      for (const option of group.options || []) {
        rows.push({
          tipo: "Opcao",
          nome: clean(option.name),
          valor: priceText(option.price || 0),
          codigoPDV: clean(option.code)
        });
      }
    }
  }

  async function mapConcurrent(items, concurrency, mapper) {
    const results = new Array(items.length);
    let next = 0;

    async function worker() {
      while (true) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
        results[index] = await mapper(items[index], index);
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
    await Promise.all(workers);
    return results;
  }

  async function readProductDetail(item, index, total) {
    reportProgress(`Lendo produto ${index + 1} de ${total}: ${item.name}`, index + 1, total);
    try {
      const html = await fetchText(item.detailUrl, 15000);
      const visibleDetail = currentProductFromHtml(html, item);
      let state = null;
      try {
        state = nuxtStateFromHtml(html);
      } catch (error) {
        console.warn(`Hermes/Batatais Food: estado Nuxt inválido em ${item.name}`, error);
      }

      const detail = state ? detailFromNuxt(state, visibleDetail, item.detailUrl) : null;
      if (detail?.name) {
        // Metadados/DOM são a fonte mais confiável para a identidade e imagem da rota atual.
        detail.name = visibleDetail.name || detail.name;
        detail.description = visibleDetail.description || detail.description;
        detail.image = visibleDetail.image || detail.image;
        detail.category = detail.category || visibleDetail.category;
        return detail;
      }

      if (visibleDetail?.name) return visibleDetail;
    } catch (error) {
      console.warn(`Hermes/Batatais Food: não consegui ler detalhes de ${item.name}`, error);
    }

    return {
      category: item.category || "Cardápio",
      name: item.name,
      description: clean(item.description),
      value: item.value,
      image: item.image,
      code: "",
      groups: []
    };
  }

  function rowsFromDetails(details) {
    const rows = [];
    let lastCategory = "";
    for (const detail of details) {
      if (!detail?.name) continue;
      const category = clean(detail.category) || "Cardápio";
      if (category !== lastCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        lastCategory = category;
      }

      rows.push({
        tipo: "Produto",
        nome: clean(detail.name),
        descricao: clean(detail.description),
        valor: priceText(detail.value),
        imagem: clean(detail.image),
        codigoPDV: clean(detail.code),
        disponibilidade: "Delivery,Balcao"
      });
      pushGroupRows(rows, detail.groups || []);
    }
    return rows;
  }

  window.CardapioExt.Scrapers.batataisfood = {
    async extract() {
      const host = location.hostname.toLowerCase();
      if (!host.endsWith("batataisfood.com.br") || host.startsWith("painel.")) {
        throw new Error("Abra uma loja do Batatais Food antes de iniciar a extração.");
      }

      console.log("Hermes: iniciando extrator Batatais Food via HTML/Nuxt.");
      reportProgress("Preparando leitura direta do Batatais Food...");

      const catalog = await collectCatalog();
      if (!catalog.length) {
        throw new Error("Nenhum produto foi encontrado no catálogo do Batatais Food.");
      }

      reportProgress(`Catálogo encontrado: ${catalog.length} produtos. Lendo detalhes...`, 0, catalog.length);
      const details = await mapConcurrent(
        catalog,
        DETAIL_CONCURRENCY,
        (item, index) => readProductDetail(item, index, catalog.length)
      );

      const rows = rowsFromDetails(details);
      const productCount = rows.filter((row) => row.tipo === "Produto").length;
      if (!productCount) throw new Error("O Batatais Food foi lido, mas nenhum produto pôde ser estruturado.");

      reportProgress(`Concluído: ${productCount} produtos. Gerando CSV...`, productCount, productCount);
      console.log(`Hermes: Batatais Food finalizado com ${productCount} produtos sem navegar na aba.`);
      return { nomeArquivo: fileName(), dadosBrutos: rows };
    }
  };
})();
