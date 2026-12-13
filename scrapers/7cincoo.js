(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "7cincoo";
  const API_ORIGIN = "https://api.7cincoo.com.br";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    const raw = value == null ? "" : String(value);
    return Utils?.limparSeguro
      ? Utils.limparSeguro(raw)
      : raw.replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
  }

  function normalize(value) {
    return clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function number(value, fallback = 0) {
    if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
    let raw = clean(value).replace(/[^0-9,.-]/g, "");
    if (!raw) return fallback;
    if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function money(value) {
    return number(value, 0).toFixed(2).replace(".", ",");
  }

  function absoluteImage(value) {
    const url = clean(value);
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith("//")) return `https:${url}`;
    if (url.startsWith("/")) return `${API_ORIGIN}${url}`;
    return `${API_ORIGIN}/${url.replace(/^\/+/, "")}`;
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração 7cincoo cancelada pelo usuário.");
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

  function platformDetected() {
    const host = clean(location.hostname).toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)app\.7cincoo\.com\.br$/i.test(host) ||
      /(?:^|\.)7cincoo\.com\.br$/i.test(host) ||
      document.querySelector('link[id="app-manifest"][href*="/api/public/pwa-manifest/"]') ||
      document.querySelector('img[src*="api.7cincoo.com.br/uploads/"]') ||
      html.includes("7cincoo - Sistema de Pedidos") ||
      html.includes("/api/public/pwa-manifest/")
    );
  }

  function slugFromPage() {
    const path = clean(location.pathname);
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === "delivery" && parts[1]) {
      try { return decodeURIComponent(parts[1]).replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "").trim(); }
      catch (_) { return parts[1]; }
    }

    const manifest = document.querySelector('link[id="app-manifest"][href*="/api/public/pwa-manifest/"]')?.getAttribute("href") || "";
    const match = manifest.match(/\/api\/public\/pwa-manifest\/([^?#/]+)/i);
    if (match?.[1]) {
      try { return decodeURIComponent(match[1]); } catch (_) { return match[1]; }
    }
    return "";
  }

  function deviceId() {
    const storageKeys = ["device_id", "deviceId", "x-device-id", "7cincoo_device_id", "hermes_7cincoo_device_id"];
    for (const key of storageKeys) {
      try {
        const value = clean(localStorage.getItem(key));
        if (value) return value;
      } catch (_) {}
    }
    let generated = "";
    try { generated = crypto.randomUUID(); } catch (_) {}
    if (!generated) generated = `hermes-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try { localStorage.setItem("hermes_7cincoo_device_id", generated); } catch (_) {}
    return generated;
  }

  async function fetchMenu(slug) {
    const url = `${API_ORIGIN}/api/public/menu/${encodeURIComponent(slug)}?channel=delivery`;
    const response = await fetch(url, {
      method: "GET",
      mode: "cors",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Cache-Control": "no-cache",
        "X-Device-Id": deviceId()
      }
    });
    if (!response.ok) throw new Error(`7cincoo: HTTP ${response.status} ao carregar o cardápio.`);
    const data = await response.json();
    if (!data || !Array.isArray(data.products)) throw new Error("7cincoo: resposta da API sem a lista de produtos.");
    return data;
  }

  function productPrice(product) {
    const effective = number(product?.effective_price, NaN);
    const original = number(product?.original_price, NaN);
    if (Number.isFinite(effective)) {
      if (Number.isFinite(original) && original > effective && effective >= 0) {
        return { value: original, promo: effective };
      }
      return { value: effective, promo: 0 };
    }

    const prices = Array.isArray(product?.prices) ? product.prices : [];
    const p = prices.slice().sort((a, b) => number(a?.order, 0) - number(b?.order, 0))[0] || {};
    const deliverySale = number(p?.delivery_sale_price, NaN);
    const delivery = number(p?.delivery_price, NaN);
    const normal = number(p?.price, NaN);
    if (Number.isFinite(deliverySale) && deliverySale >= 0 && Number.isFinite(delivery) && delivery > deliverySale) {
      return { value: delivery, promo: deliverySale };
    }
    if (Number.isFinite(delivery)) return { value: delivery, promo: 0 };
    if (Number.isFinite(normal)) return { value: normal, promo: 0 };
    return { value: 0, promo: 0 };
  }

  function availabilityFor(product) {
    if (product?.active === false || product?.aparece_delivery === false) return "Visualizacao";
    if (product?.track_stock === true && product?.is_out_of_stock === true) return "Visualizacao";
    return "Delivery";
  }

  function calcMode(value) {
    const key = normalize(value).replace(/[\s_-]+/g, "");
    if (!key || ["sum", "soma", "somar"].includes(key)) return "Soma";
    if (["average", "avg", "media", "mean"].includes(key)) return "Media";
    if (["highest", "max", "maximum", "maior", "maiscaro", "maiscara"].includes(key)) return "Mais cara";
    if (["lowest", "min", "minimum", "menor", "maisbarato", "maisbarata"].includes(key)) return "Mais barato";
    return "Soma";
  }

  function categoryRow(name) {
    return { tipo: "Categoria", nome: clean(name) || "Cardápio" };
  }

  function productRow(product) {
    const price = productPrice(product);
    return {
      tipo: "Produto",
      nome: clean(product?.name || product?.display_name),
      descricao: clean(product?.description),
      valor: money(price.value),
      valorCusto: "",
      valorPromocional: price.promo > 0 && price.promo < price.value ? money(price.promo) : "",
      imagem: absoluteImage(product?.image_url),
      codigoPDV: clean(product?.internal_code || product?.sku || product?.id),
      disponibilidade: availabilityFor(product)
    };
  }

  function relationLimit(relation, group, relationKey, groupKey, fallback) {
    const relationValue = relation?.[relationKey];
    if (relationValue !== null && relationValue !== undefined && relationValue !== "") {
      const n = Number.parseInt(relationValue, 10);
      if (Number.isFinite(n)) return n;
    }
    const groupValue = group?.[groupKey];
    if (groupValue !== null && groupValue !== undefined && groupValue !== "") {
      const n = Number.parseInt(groupValue, 10);
      if (Number.isFinite(n)) return n;
    }
    return fallback;
  }

  function complementRow(relation, group, optionCount) {
    const min = Math.max(0, relationLimit(relation, group, "min_select", "min_qty", 0));
    let max = relationLimit(relation, group, "max_select", "max_qty", 1);
    if (!Number.isFinite(max) || max <= 0) max = Math.max(1, optionCount || 1);

    return {
      tipo: "Complemento",
      nome: clean(group?.name) || "Escolha uma opção",
      descricao: "",
      valor: "",
      valorCusto: "",
      valorPromocional: "",
      imagem: "",
      codigoPDV: "",
      disponibilidade: "",
      tipoComplemento: max <= 1
        ? "Apenas uma opcao"
        : (max > optionCount ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
      qtdeMinima: String(Math.min(min, max)),
      qtdeMaxima: String(max),
      calculoComplementos: calcMode(relation?.calc_mode),
      reaproveitar: "Nao"
    };
  }

  function optionRow(item, productAvailability = "Delivery") {
    return {
      tipo: "Opcao",
      nome: clean(item?.name),
      descricao: "",
      valor: money(item?.price),
      valorCusto: "",
      valorPromocional: "",
      imagem: absoluteImage(item?.image_url),
      codigoPDV: clean(item?.erp_item_id || item?.ifood_external_code || item?.id),
      disponibilidade: item?.active === false ? "Visualizacao" : productAvailability
    };
  }

  function productGroups(product, warnings) {
    const rows = [];
    const relations = Array.isArray(product?.optionsGroups)
      ? product.optionsGroups.slice().sort((a, b) => number(a?.order, 0) - number(b?.order, 0))
      : [];

    for (const relation of relations) {
      stopCheck();
      const group = relation?.group || {};
      const items = (Array.isArray(group?.items) ? group.items : [])
        .filter(item => item && item.active !== false && clean(item.name))
        .sort((a, b) => number(a?.order, 0) - number(b?.order, 0));

      if (!items.length) {
        warnings.push(`${clean(product?.name) || "Produto"}: complemento ${clean(group?.name) || clean(relation?.group_id) || "sem nome"} ignorado porque não possui opções ativas.`);
        continue;
      }

      rows.push(complementRow(relation, group, items.length));
      const availability = availabilityFor(product);
      for (const item of items) rows.push(optionRow(item, availability));
    }
    return rows;
  }

  function categoryOrderMap(categories) {
    const map = new Map();
    for (const category of Array.isArray(categories) ? categories : []) {
      if (!category?.id) continue;
      map.set(String(category.id), {
        order: number(category.order, 0),
        name: clean(category.name) || "Cardápio",
        active: category.active !== false
      });
    }
    return map;
  }

  function buildRows(data) {
    const warnings = [];
    const rows = [];
    const categories = categoryOrderMap(data?.categories);
    const products = (Array.isArray(data?.products) ? data.products : [])
      .filter(product => product && product.active !== false && product.aparece_delivery !== false && clean(product.name || product.display_name));

    const grouped = new Map();
    for (const product of products) {
      const categoryId = clean(product?.category_id || product?.category?.id) || "__sem_categoria__";
      const categoryInfo = categories.get(categoryId) || {
        order: Number.MAX_SAFE_INTEGER,
        name: clean(product?.category?.name) || "Cardápio",
        active: product?.category?.active !== false
      };
      if (categoryInfo.active === false) continue;
      if (!grouped.has(categoryId)) grouped.set(categoryId, { ...categoryInfo, products: [] });
      grouped.get(categoryId).products.push(product);
    }

    const categoryList = Array.from(grouped.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "pt-BR"));
    for (const category of categoryList) {
      const sortedProducts = category.products.slice().sort((a, b) =>
        number(a?.order, 0) - number(b?.order, 0) ||
        clean(a?.name).localeCompare(clean(b?.name), "pt-BR")
      );
      if (!sortedProducts.length) continue;
      rows.push(categoryRow(category.name));
      for (const product of sortedProducts) {
        rows.push(productRow(product));
        rows.push(...productGroups(product, warnings));
      }
    }

    return { rows, warnings, productCount: products.length };
  }

  function safeFileName(value) {
    return normalize(value)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "7cincoo";
  }

  async function extract() {
    if (!platformDetected()) throw new Error("7cincoo não detectado nesta página.");
    const slug = slugFromPage();
    if (!slug) throw new Error("7cincoo: não consegui identificar o slug da loja na URL.");

    stopCheck();
    notify("7cincoo: carregando cardápio pela API pública...");
    const data = await fetchMenu(slug);
    stopCheck();

    const built = buildRows(data);
    if (!built.rows.length) throw new Error("7cincoo: nenhum produto de delivery foi encontrado.");

    const companyName = clean(data?.company?.name) || slug;
    const categories = built.rows.filter(row => row.tipo === "Categoria").length;
    const complements = built.rows.filter(row => row.tipo === "Complemento").length;
    const options = built.rows.filter(row => row.tipo === "Opcao").length;
    notify(`7cincoo: ${built.productCount} produtos, ${complements} complementos e ${options} opções encontrados.`, built.productCount, built.productCount);

    return {
      nomeArquivo: `catalogo_7cincoo_${safeFileName(companyName)}`,
      dadosBrutos: built.rows,
      avisos: built.warnings,
      meta: {
        slug,
        categories,
        products: built.productCount,
        complements,
        options
      }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
