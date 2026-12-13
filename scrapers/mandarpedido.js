(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "mandarpedido";
  const Utils = window.CardapioExt.Utils;
  const API_PATH = "/estoque/v2/app";

  function clean(value) {
    const raw = value == null ? "" : String(value);
    return Utils?.limparSeguro
      ? Utils.limparSeguro(raw)
      : raw.replace(/\r?\n|\r/g, " ").replace(/\s\s+/g, " ").trim();
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração Mandar Pedido cancelada pelo usuário.");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração Mandar Pedido cancelada pelo usuário."));
      setTimeout(() => window.__CARDAPIO_STOP__ ? reject(new Error("Extração Mandar Pedido cancelada pelo usuário.")) : resolve(), ms);
    });
  }

  function notify(message, current = 0, total = 0) {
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

  function money(value) {
    if (value === null || value === undefined || value === "") return "";
    const n = Number(value);
    if (!Number.isFinite(n)) return "";
    return n.toFixed(2).replace(".", ",");
  }

  function slug(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 70);
  }

  function isMandarPedidoHost(hostname = location.hostname) {
    const host = String(hostname || "").toLowerCase();
    return host === "mandarpedido.com" || host.endsWith(".mandarpedido.com");
  }

  function platformDetected() {
    const host = String(location.hostname || "").toLowerCase();
    if (isMandarPedidoHost(host)) return true;

    try {
      if (Array.from(performance.getEntriesByType("resource") || []).some((entry) =>
        /https:\/\/[^/]+\.stbl\.com\.br\/estoque\/v2\/app\//i.test(String(entry?.name || ""))
      )) return true;
    } catch (_) {}

    const html = document.documentElement?.innerHTML || "";
    return /Desenvolvido com[^<]{0,30}(?:pela)?/i.test(html)
      && /Suitable|stbl\.app|stbl\.com\.br|suitablecontents\.com/i.test(html);
  }

  function backendFromPerformance() {
    try {
      const entries = Array.from(performance.getEntriesByType("resource") || []);
      for (const entry of entries) {
        const value = String(entry?.name || "");
        const match = value.match(/^(https:\/\/[^/]+\.stbl\.com\.br)\/estoque\/v2\/app\//i);
        if (match?.[1]) return match[1];
      }
    } catch (_) {}
    return "";
  }

  function backendFromFrontendHost() {
    const host = String(location.hostname || "").toLowerCase();
    if (!isMandarPedidoHost(host)) return "";
    const suffix = ".mandarpedido.com";
    const tenant = host.endsWith(suffix) ? host.slice(0, -suffix.length).split(".").filter(Boolean)[0] : "";
    if (!tenant || tenant === "www") return "";
    return `https://${tenant}.stbl.com.br`;
  }

  function resolveBackend() {
    const backend = backendFromPerformance() || backendFromFrontendHost();
    if (!backend) {
      throw new Error("Mandar Pedido detectado, mas não consegui identificar o servidor Suitable/STBL desta loja.");
    }
    return backend.replace(/\/$/, "");
  }

  async function fetchJson(url) {
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      stopCheck();
      try {
        const response = await fetch(url, {
          method: "GET",
          mode: "cors",
          credentials: "omit",
          cache: "no-store",
          headers: { Accept: "application/json" }
        });
        stopCheck();

        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          if (retryable && attempt < 3) {
            await sleep(250 * attempt);
            continue;
          }
          throw new Error(`HTTP ${response.status} em ${url}`);
        }

        const payload = await response.json();
        if (payload?.success === false) throw new Error(clean(payload?.detail) || "A API retornou falha.");
        return payload;
      } catch (error) {
        lastError = error;
        if (attempt >= 3 || /HTTP 4(?!29)\d/i.test(clean(error?.message || error))) throw error;
        await sleep(250 * attempt);
      }
    }
    throw lastError || new Error(`Falha ao carregar ${url}`);
  }

  function categoryKey(product) {
    return clean(product?.category_id) || clean(product?.category_name) || "sem_categoria";
  }

  function compareProducts(a, b) {
    const categoryOrderA = Number(a?.category_order);
    const categoryOrderB = Number(b?.category_order);
    const safeCategoryA = Number.isFinite(categoryOrderA) ? categoryOrderA : Number.MAX_SAFE_INTEGER;
    const safeCategoryB = Number.isFinite(categoryOrderB) ? categoryOrderB : Number.MAX_SAFE_INTEGER;
    if (safeCategoryA !== safeCategoryB) return safeCategoryA - safeCategoryB;

    const nameA = clean(a?.category_name);
    const nameB = clean(b?.category_name);
    if (nameA !== nameB && categoryKey(a) !== categoryKey(b)) return nameA.localeCompare(nameB, "pt-BR");

    const orderA = Number(a?.order);
    const orderB = Number(b?.order);
    const safeA = Number.isFinite(orderA) ? orderA : Number.MAX_SAFE_INTEGER;
    const safeB = Number.isFinite(orderB) ? orderB : Number.MAX_SAFE_INTEGER;
    if (safeA !== safeB) return safeA - safeB;
    return clean(a?.name).localeCompare(clean(b?.name), "pt-BR");
  }

  function productAvailability(product) {
    return product?.sold_out ? "Visualizacao" : "Delivery";
  }

  function complementType(group) {
    const max = Number(group?.max);
    if (Number.isFinite(max) && max <= 1) return "Apenas uma opcao";
    if (group?.repeatable) return "Mais de uma opcao com repeticao";
    return "Mais de uma opcao sem repeticao";
  }

  function safeGroupLimits(group) {
    const options = Array.isArray(group?.items) ? group.items.filter((item) => clean(item?.name)) : [];
    let min = Math.max(0, Number(group?.min) || 0);
    let max = Number(group?.max);
    if (!Number.isFinite(max) || max <= 0) max = options.length > 1 ? options.length : 1;
    max = Math.max(min, max);

    // Preserva os limites configurados pela própria plataforma. Mesmo quando
    // o teto é maior que a quantidade de opções, o grupo sem repetição continua
    // naturalmente limitado pelas escolhas existentes.
    if (options.length && min > max) min = max;

    return { min, max, options };
  }

  function appendGroups(rows, groups) {
    for (const group of Array.isArray(groups) ? groups : []) {
      const name = clean(group?.name) || "Opções";
      const { min, max, options } = safeGroupLimits(group);
      if (!options.length) continue;

      rows.push({
        tipo: "Complemento",
        nome: name,
        descricao: clean(group?.details),
        valor: "",
        valorCusto: "",
        valorPromocional: "",
        imagem: "",
        codigoPDV: "",
        disponibilidade: "",
        tipoComplemento: complementType({ ...group, max }),
        qtdeMinima: String(min),
        qtdeMaxima: String(max),
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      });

      for (const option of options) {
        rows.push({
          tipo: "Opcao",
          nome: clean(option?.name),
          descricao: clean(option?.details),
          valor: money(option?.price) || "0,00",
          valorCusto: "",
          valorPromocional: "",
          imagem: clean(option?.url_image),
          codigoPDV: "",
          disponibilidade: "Delivery"
        });
      }
    }
  }

  function normalizeProduct(listProduct, detailProduct) {
    const detail = detailProduct && typeof detailProduct === "object" ? detailProduct : {};
    const list = listProduct && typeof listProduct === "object" ? listProduct : {};
    const promotional = Number(list?.promotional_price);
    const hasPromo = Number.isFinite(promotional) && promotional > 0;

    return {
      id: detail?.id ?? list?.id,
      name: clean(detail?.name || list?.name),
      description: clean(detail?.details ?? list?.details),
      image: clean(detail?.image_url || list?.url_image),
      price: list?.price ?? detail?.price,
      promotionalPrice: hasPromo ? promotional : null,
      internalCode: clean(list?.internal_code),
      soldOut: Boolean(list?.sold_out),
      groups: Array.isArray(detail?.groups) ? detail.groups : []
    };
  }

  async function hydrateProducts(products, backend) {
    const details = new Map();
    const warnings = [];
    let cursor = 0;
    let completed = 0;
    const total = products.length;
    const workerCount = Math.min(4, Math.max(1, total));

    async function worker() {
      while (true) {
        stopCheck();
        const index = cursor++;
        if (index >= total) return;
        const product = products[index];
        const id = product?.id;
        if (id === null || id === undefined || id === "") {
          warnings.push({ produto: clean(product?.name), motivo: "Produto sem ID na API; exportado sem complementos." });
          completed += 1;
          continue;
        }

        try {
          const url = `${backend}${API_PATH}/product/details/?format=json&is_app=1&id=${encodeURIComponent(id)}&app_variant=mobile`;
          const payload = await fetchJson(url);
          if (payload?.product && typeof payload.product === "object") {
            details.set(String(id), payload.product);
          } else {
            warnings.push({ produto: clean(product?.name), motivo: "A API de detalhes não retornou o produto; mantidos os dados do catálogo principal." });
          }
        } catch (error) {
          console.warn("Hermes Mandar Pedido: falha ao carregar detalhes", product?.name, error);
          warnings.push({ produto: clean(product?.name), motivo: `Falha ao buscar detalhes/complementos (${clean(error?.message || error)}).` });
        } finally {
          completed += 1;
          notify(`Mandar Pedido: carregando detalhes • ${clean(product?.name)}`, completed, total);
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return { details, warnings };
  }

  function storeSlug(products) {
    const host = String(location.hostname || "").toLowerCase();
    const hostMatch = host.match(/^([^.]+)\.mandarpedido\.com$/i);
    if (hostMatch?.[1]) return slug(hostMatch[1]);

    const title = clean(document.querySelector("#html_title")?.textContent || document.title || "");
    if (title) return slug(title);

    const category = clean(products?.[0]?.category_name);
    return slug(category) || "loja";
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("A página atual não parece ser um cardápio Mandar Pedido / Suitable.");
    }

    stopCheck();
    const backend = resolveBackend();
    notify("Mandar Pedido: lendo catálogo completo pela API...");

    const listUrl = `${backend}${API_PATH}/products/list/?app_variant=mobile`;
    const listPayload = await fetchJson(listUrl);
    const sourceProducts = Array.isArray(listPayload?.products)
      ? listPayload.products.filter((item) => item && clean(item?.name))
      : [];

    if (!sourceProducts.length) {
      throw new Error("Mandar Pedido detectado, mas a API não retornou produtos no catálogo.");
    }

    sourceProducts.sort(compareProducts);
    const hydrated = await hydrateProducts(sourceProducts, backend);
    stopCheck();

    const rows = [];
    let currentCategory = null;
    for (const listProduct of sourceProducts) {
      const catKey = categoryKey(listProduct);
      if (catKey !== currentCategory) {
        currentCategory = catKey;
        rows.push({
          tipo: "Categoria",
          nome: clean(listProduct?.category_name) || "Sem categoria",
          descricao: clean(listProduct?.category_description)
        });
      }

      const detail = hydrated.details.get(String(listProduct?.id)) || null;
      const product = normalizeProduct(listProduct, detail);
      if (!product.name) continue;

      rows.push({
        tipo: "Produto",
        nome: product.name,
        descricao: product.description,
        valor: money(product.price) || "0,00",
        valorCusto: "",
        valorPromocional: product.promotionalPrice != null ? money(product.promotionalPrice) : "",
        imagem: product.image,
        codigoPDV: product.internalCode,
        disponibilidade: productAvailability({ sold_out: product.soldOut })
      });

      appendGroups(rows, product.groups);
    }

    const categories = new Set(sourceProducts.map(categoryKey)).size;
    console.log("Hermes Mandar Pedido:", {
      backend,
      products: sourceProducts.length,
      categories,
      hydrated: hydrated.details.size,
      rows: rows.length,
      warnings: hydrated.warnings.length
    });

    return {
      dadosBrutos: rows,
      nomeArquivo: `catalogo_mandarpedido_${storeSlug(sourceProducts)}`,
      avisos: hydrated.warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.MandarPedidoDebug = {
    platformDetected,
    resolveBackend,
    complementType,
    safeGroupLimits,
    normalizeProduct
  };
})();
