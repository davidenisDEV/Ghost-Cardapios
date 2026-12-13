(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "expressodelivery";
  const Utils = window.CardapioExt.Utils;
  const STATIC_ORIGIN = "https://static.expressodelivery.com.br";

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
    const parsed = number(value, 0);
    return parsed.toFixed(2).replace(".", ",");
  }

  function positiveMoney(value) {
    const parsed = number(value, 0);
    return parsed > 0 ? money(parsed) : "";
  }

  function promotional(normalValue, promoValue) {
    const base = number(normalValue, 0);
    const promo = number(promoValue, 0);
    return promo > 0 && base > 0 && promo < base ? money(promo) : "";
  }

  function slug(value) {
    return normalize(value)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 70);
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) {
      throw new Error("Extração Expresso Delivery cancelada pelo usuário.");
    }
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
    const host = String(location.hostname || "").toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)pedido\.app\.br$/i.test(host) ||
      /expressodelivery\.com\.br/i.test(document.querySelector('meta[name="author"]')?.content || "") ||
      document.querySelector('script[src*="static.expressodelivery.com.br/"], link[href*="static.expressodelivery.com.br/"]') ||
      html.includes("/exec/menu/getItemsBySession") ||
      html.includes("desktop-mobile-frame") && html.includes("expressodelivery")
    );
  }

  function absoluteStatic(path) {
    const value = clean(path);
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith("//")) return `https:${value}`;
    if (value.startsWith("/")) return `${STATIC_ORIGIN}${value}`;
    return `${STATIC_ORIGIN}/${value.replace(/^\/+/, "")}`;
  }

  function imageForItem(item, domFallback = {}) {
    const direct = clean(
      item?.imageURL || item?.imageUrl || item?.sabor_image || item?.image || domFallback?.image
    );
    if (direct) return absoluteStatic(direct);

    const id = clean(item?.imageId || item?.sabor_fotoid);
    const name = clean(item?.imageName || item?.sabor_fotonome);
    if (id && name) {
      return `${STATIC_ORIGIN}/imagens/produtos/${encodeURIComponent(id)}/180/${encodeURIComponent(name)}`;
    }
    return clean(domFallback?.image || "");
  }

  function parseJsonAttribute(element, name) {
    const raw = element?.getAttribute?.(name);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }

  function classNumber(element, prefix) {
    const classes = clean(element?.className || "").split(/\s+/);
    const hit = classes.find((name) => name.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : "";
  }

  function buildDomIndex(doc) {
    const map = new Map();
    if (!doc?.querySelectorAll) return map;

    for (const card of doc.querySelectorAll(".cardapiolistaall, .itemdocardapio")) {
      const dataNode = card.hasAttribute?.("data-dadositem")
        ? card
        : card.querySelector?.("[data-dadositem]");
      const payload = parseJsonAttribute(dataNode, "data-dadositem") || {};
      const id = clean(payload.coditem || payload.id);
      const sessionId = clean(payload.codtipo || classNumber(card, "clk_sessao_x"));
      if (!id) continue;

      const categoryId = clean(payload.categoryId || classNumber(card, "clk_categoria_x"));
      const categoryRoot = card.closest?.(".tipo_categoria_mb");
      const categoryTitle = categoryRoot?.querySelector?.(".titlecategs_tipo");
      const categoryName = clean(
        categoryTitle
          ? Array.from(categoryTitle.childNodes || []).filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" ")
          : ""
      ) || clean(categoryTitle?.textContent || "").replace(/^keyboard_arrow_(?:down|up|right|left)\s*/i, "");
      const image = clean(card.querySelector?.("img[itemprop='image'], img")?.getAttribute?.("src") || "");
      const description = clean(card.querySelector?.(".desc-item-menu")?.textContent || payload.description || "");
      const name = clean(card.querySelector?.(".nome-item-menu")?.textContent || payload.name || payload.nomeitem || "");
      const metaPrice = card.querySelector?.("meta[itemprop='price']")?.getAttribute?.("content") || "";
      const availability = /OutOfStock/i.test(card.querySelector?.("link[itemprop='availability']")?.getAttribute?.("href") || "")
        ? "Visualizacao"
        : "Delivery";

      const row = {
        id,
        sessionId,
        categoryId,
        categoryName,
        image,
        description,
        name,
        price: clean(payload.precoitem || metaPrice),
        payload,
        availability
      };
      if (sessionId) map.set(`${sessionId}:${id}`, row);
      if (!map.has(id)) map.set(id, row);
    }
    return map;
  }

  function parseSessions(doc) {
    const input = doc?.querySelector?.("#sessions");
    if (input?.value) {
      try {
        const parsed = JSON.parse(input.value);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      } catch (_) {}
    }

    const sessions = [];
    const seen = new Set();
    for (const node of doc?.querySelectorAll?.(".openclosesessao[data-sessao]") || []) {
      const id = clean(node.getAttribute("data-sessao"));
      if (!id || seen.has(id)) continue;
      seen.add(id);
      sessions.push({
        sessao_id: id,
        sessao_nome: clean(node.textContent),
        sessao_dispcardapio: "S",
        sessao_exibircardapio: "S"
      });
    }
    return sessions;
  }

  async function fetchText(url) {
    const response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ao carregar ${url}`);
    return response.text();
  }

  async function catalogDocument() {
    const candidates = [document];
    try {
      const frameDoc = document.querySelector("#desktop-mobile-frame")?.contentDocument;
      if (frameDoc) candidates.push(frameDoc);
    } catch (_) {}

    for (const candidate of candidates) {
      if (candidate?.querySelector?.("#sessions")) return candidate;
    }

    const urls = [
      new URL("/cardapio/?dvc=mobile&ed_mobile_iframe=1", location.origin).href,
      new URL("/cardapio/", location.origin).href
    ];
    let lastError = null;
    for (const url of urls) {
      stopCheck();
      try {
        const html = await fetchText(url);
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.querySelector("#sessions") || parsed.querySelector(".cardapiolistaall")) return parsed;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Expresso Delivery: não consegui carregar o cardápio mobile.");
  }

  async function fetchSession(sessionId) {
    const url = new URL("/exec/menu/getItemsBySession", location.origin);
    url.searchParams.set("sessionId", clean(sessionId));
    const response = await fetch(url.href, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json, text/javascript, */*; q=0.01" }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (!payload?.res || !payload?.data) throw new Error(clean(payload?.msg) || "resposta vazia");
    return payload.data;
  }

  function calculation(value, fallback = "Soma") {
    const key = normalize(value).replace(/\s+/g, "");
    if (key === "media") return "Media";
    if (["maior", "max", "maximo", "maiscaro", "maiscara"].includes(key)) return "Mais cara";
    if (["menor", "min", "minimo", "maisbarato", "maisbarata"].includes(key)) return "Mais barato";
    if (["soma", "somar"].includes(key)) return "Soma";
    return fallback;
  }

  function sizeMaxFlavors(size) {
    const raw = size?.tamanho_qtdmaxsabores;
    if (Array.isArray(raw)) {
      return Math.max(1, ...raw.map((v) => Number(v) || 0));
    }
    try {
      const parsed = JSON.parse(clean(raw));
      if (Array.isArray(parsed) && parsed.length) {
        return Math.max(1, ...parsed.map((v) => Number(v) || 0));
      }
    } catch (_) {}
    return Math.max(1, Number(raw) || 1);
  }

  function sizeForItem(item, sizeId) {
    const list = Array.isArray(item?.priceSizes)
      ? item.priceSizes
      : (Array.isArray(item?.sabor_precostamanhos) ? item.sabor_precostamanhos : []);
    return list.find((entry) => clean(entry?.sizeId || entry?.sabor_precotamanhos_codtamanho) === clean(sizeId)) || null;
  }

  function sizePrice(sizeEntry) {
    return clean(sizeEntry?.sizePrice || sizeEntry?.sabor_precotamanhos_preco || "0");
  }

  function sizePromo(sizeEntry) {
    return clean(sizeEntry?.sizePricePromo || sizeEntry?.sabor_precotamanhos_precopromo || "0");
  }

  function hasSpecialFlavorPrice(sizeEntry) {
    if (!sizeEntry || typeof sizeEntry !== "object") return false;
    return [1, 2, 3, 4].some((count) =>
      number(sizeEntry[`sabor_precotamanhos_precofixo${count}sabor`] ?? sizeEntry[`sabor_precofixo${count}sabor`], 0) > 0
    );
  }

  function itemDescription(item, domFallback = {}) {
    const direct = clean(item?.description || item?.sabor_descricao || domFallback?.description);
    if (direct) return direct;
    const ingredients = Array.isArray(item?.ingredients)
      ? item.ingredients
      : (Array.isArray(item?.sabor_ingredientes) ? item.sabor_ingredientes : []);
    return clean(ingredients.map((entry) => entry?.ingredientName || entry?.sabor_ingrediente_nomeingrediente).filter(Boolean).join(", "));
  }

  function itemAvailable(item, domFallback = {}) {
    const menu = clean(item?.availableMenu || item?.sabor_dispcardapio).toUpperCase();
    if (menu === "N") return "Visualizacao";
    const controlStock = clean(item?.controlStock || item?.sabor_sessao_controlarestoque).toUpperCase();
    const stock = number(item?.stock ?? item?.sabor_estoque, 0);
    if (controlStock === "S" && stock <= 0) return "Visualizacao";
    return domFallback?.availability || "Delivery";
  }

  function categoryRow(name) {
    return { tipo: "Categoria", nome: clean(name) || "Cardápio" };
  }

  function productRow({ name, description = "", value = "0", promo = "", image = "", code = "", availability = "Delivery" }) {
    return {
      tipo: "Produto",
      nome: clean(name),
      descricao: clean(description),
      valor: money(value),
      valorCusto: "",
      valorPromocional: promotional(value, promo),
      imagem: clean(image),
      codigoPDV: clean(code),
      disponibilidade: availability
    };
  }

  function complementRow({ name, min = 0, max = 1, calculationType = "Soma", repeat = false }) {
    const maxInt = Math.max(1, Number(max) || 1);
    return {
      tipo: "Complemento",
      nome: clean(name),
      descricao: "",
      valor: "",
      valorCusto: "",
      valorPromocional: "",
      imagem: "",
      codigoPDV: "",
      disponibilidade: "",
      tipoComplemento: maxInt <= 1
        ? "Apenas uma opcao"
        : (repeat ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
      qtdeMinima: String(Math.max(0, Number(min) || 0)),
      qtdeMaxima: String(maxInt),
      calculoComplementos: calculationType,
      reaproveitar: "Nao"
    };
  }

  function optionRow({ name, description = "", value = 0, promo = "", image = "", code = "", availability = "Delivery" }) {
    return {
      tipo: "Opcao",
      nome: clean(name),
      descricao: clean(description),
      valor: money(value),
      valorCusto: "",
      valorPromocional: promotional(value, promo),
      imagem: clean(image),
      codigoPDV: clean(code),
      disponibilidade: availability
    };
  }

  function compositionRows(data, size, prefixName, warnings) {
    const out = [];
    const sizeId = clean(size?.tamanho_id || size?.id);
    if (!sizeId) return out;

    const groups = Array.isArray(data?.categoriesCompositions) ? data.categoriesCompositions : [];
    const options = Array.isArray(data?.allCompositions) ? data.allCompositions : [];

    for (const group of groups) {
      if (clean(group?.STATUS).toUpperCase() === "I") continue;
      const config = group?.CONFIG_TAMANHO?.[sizeId];
      if (!config) continue;

      const groupOptions = options.filter((option) => {
        if (clean(option?.STATUS).toUpperCase() === "I") return false;
        if (clean(option?.STATUS_CAT_COMPOSICAO).toUpperCase() === "I") return false;
        if (clean(option?.COD_CAT_COMPOSICAO) !== clean(group?.ID)) return false;
        return Array.isArray(option?.CONFIG_TAMANHO) && option.CONFIG_TAMANHO.some((entry) =>
          clean(entry?.COD_TAMANHO) === sizeId && clean(entry?.STATUS).toUpperCase() !== "I"
        );
      });
      if (!groupOptions.length) continue;

      const optional = normalize(config?.availability) === "opcional";
      const min = optional ? 0 : Math.max(0, Number(config?.minAmount) || 0);
      const max = Math.max(1, Number(config?.maxAmount) || 1);
      const calc = calculation(group?.CALCULO_ITENS || group?.CALCULO_ADICIONAIS || data?.session?.sessao_formaCalculoOpcionais, "Soma");
      out.push(complementRow({
        name: `${prefixName} - ${clean(group?.NOME) || "Complementos"}`,
        min,
        max,
        calculationType: calc,
        repeat: Number(config?.maxAmountPerComposition || 1) > 1
      }));

      for (const option of groupOptions) {
        const sizeConfig = option.CONFIG_TAMANHO.find((entry) =>
          clean(entry?.COD_TAMANHO) === sizeId && clean(entry?.STATUS).toUpperCase() !== "I"
        );
        out.push(optionRow({
          name: option?.NOME,
          description: option?.DESCRIPTION,
          value: sizeConfig?.PRECO || 0,
          image: absoluteStatic(option?.IMAGE || ""),
          code: `ed:comp:${clean(option?.ID)}:${sizeId}`
        }));

        if (Array.isArray(option?.BLOCKED_GROUP_IDS) && option.BLOCKED_GROUP_IDS.length) {
          warnings.add("Alguns complementos possuem bloqueios condicionais entre grupos; o CSV não possui campo para reproduzir essas exclusões automaticamente.");
        }
      }
    }
    return out;
  }

  function ingredientRows(data, size, prefixName) {
    const out = [];
    const sizeId = clean(size?.tamanho_id || size?.id);
    const session = data?.session || {};
    if (clean(session?.sessao_addingrediente).toUpperCase() !== "S" || !sizeId) return out;

    const ingredients = (Array.isArray(data?.ingredients) ? data.ingredients : []).filter((ingredient) => {
      if (clean(ingredient?.ingrediente_emfalta).toUpperCase() === "S") return false;
      if (clean(ingredient?.ingrediente_opcional).toUpperCase() === "N") return false;
      return Array.isArray(ingredient?.ingredientes_precotamanho) && ingredient.ingredientes_precotamanho.some((price) =>
        clean(price?.ingrediente_precotamannho_tamanhoid) === sizeId
      );
    });
    if (!ingredients.length) return out;

    const configuredMax = Number(size?.tamanho_maxIngredientAdd || 0);
    const maxPerIngredient = Math.max(1, Number(size?.tamanho_maxPerIngredientAdd || 1));
    const max = configuredMax > 0 ? configuredMax : ingredients.length * maxPerIngredient;
    out.push(complementRow({
      name: `${prefixName} - Ingredientes extras`,
      min: 0,
      max,
      calculationType: calculation(session?.sessao_formaCalculoIngrediente || data?.items?.[0]?.sessao_formaCalculoIngrediente, "Soma"),
      repeat: maxPerIngredient > 1
    }));

    for (const ingredient of ingredients) {
      const price = ingredient.ingredientes_precotamanho.find((entry) =>
        clean(entry?.ingrediente_precotamannho_tamanhoid) === sizeId
      );
      out.push(optionRow({
        name: ingredient?.ingrediente_nome,
        value: price?.ingrediente_precotamannho_preco || 0,
        code: `ed:ing:${clean(ingredient?.ingrediente_id)}:${sizeId}`
      }));
    }
    return out;
  }

  function buildSpecificSession(data, domIndex, warnings) {
    const rows = [];
    const session = data?.session || {};
    const sessionId = clean(session?.sessao_id || data?.items?.[0]?.sessionId || data?.items?.[0]?.sabor_sessaoid);
    const sessionName = clean(session?.sessao_nome || data?.items?.[0]?.sessionName || data?.items?.[0]?.sabor_sessaonome || "Itens");
    const sizes = (Array.isArray(data?.sizes) ? data.sizes : [])
      .filter((size) => clean(size?.tamanho_status).toUpperCase() !== "I")
      .sort((a, b) => number(a?.tamanho_ordem, 999) - number(b?.tamanho_ordem, 999));
    const items = (Array.isArray(data?.items) ? data.items : [])
      .filter((item) => clean(item?.availableMenu || item?.sabor_dispcardapio || "S").toUpperCase() !== "N")
      .sort((a, b) => number(a?.categoryOrder || a?.sabor_categoriaordem, 999) - number(b?.categoryOrder || b?.sabor_categoriaordem, 999) || clean(a?.name || a?.sabor_nome).localeCompare(clean(b?.name || b?.sabor_nome), "pt-BR"));

    if (!sizes.length || !items.length) return rows;
    rows.push(categoryRow(sessionName));

    for (const size of sizes) {
      const sizeId = clean(size?.tamanho_id);
      const sizeName = clean(size?.tamanho_descricao || `Tamanho ${sizeId}`);
      const flavors = items.filter((item) => sizeForItem(item, sizeId));
      if (!flavors.length) continue;

      const productImage = imageForItem(flavors[0], domIndex.get(`${sessionId}:${clean(flavors[0]?.id || flavors[0]?.sabor_id)}`) || {});
      const prefixName = [sessionName, sizeName].filter(Boolean).join(" - ");
      rows.push(productRow({
        name: sizeName,
        description: session?.sessao_descricao || "",
        value: 0,
        image: productImage,
        code: `ed:size:${sessionId}:${sizeId}`
      }));

      const maxFlavors = sizeMaxFlavors(size);
      const calcFlavor = calculation(session?.sessao_formacalculoitem, "Soma");
      rows.push(complementRow({
        name: `${prefixName} - Sabores`,
        min: 1,
        max: maxFlavors,
        calculationType: calcFlavor,
        repeat: false
      }));

      for (const flavor of flavors) {
        const flavorId = clean(flavor?.id || flavor?.sabor_id);
        const priceSize = sizeForItem(flavor, sizeId);
        if (hasSpecialFlavorPrice(priceSize)) {
          warnings.add(`A sessão ${sessionName} possui preço fixo dependente da quantidade de sabores em alguns itens; o Hermes manteve o preço normal por sabor e a regra ${calcFlavor}.`);
        }
        const fallback = domIndex.get(`${sessionId}:${flavorId}`) || domIndex.get(flavorId) || {};
        rows.push(optionRow({
          name: flavor?.name || flavor?.sabor_nome || fallback?.name,
          description: itemDescription(flavor, fallback),
          value: sizePrice(priceSize),
          promo: sizePromo(priceSize),
          image: imageForItem(flavor, fallback),
          code: `ed:sabor:${sessionId}:${flavorId}:${sizeId}`,
          availability: itemAvailable(flavor, fallback)
        }));
      }

      rows.push(...compositionRows(data, size, prefixName, warnings));
      rows.push(...ingredientRows(data, size, prefixName));
    }
    return rows;
  }

  function directItemPrice(item, fallback = {}) {
    let base = clean(item?.price || item?.sabor_preco || fallback?.price || "0");
    let promo = clean(item?.pricePromo || item?.sabor_precopromocao || "0");
    const sizes = Array.isArray(item?.priceSizes) ? item.priceSizes : [];
    if (number(base, 0) <= 0 && sizes.length === 1) {
      base = sizePrice(sizes[0]);
      promo = sizePromo(sizes[0]);
    }
    return { base, promo };
  }

  function buildDirectSession(data, domIndex, warnings) {
    const rows = [];
    const session = data?.session || {};
    const sessionId = clean(session?.sessao_id || data?.items?.[0]?.sessionId || data?.items?.[0]?.sabor_sessaoid);
    const sessionName = clean(session?.sessao_nome || data?.items?.[0]?.sessionName || "Itens");
    const items = (Array.isArray(data?.items) ? data.items : []).slice().sort((a, b) =>
      number(a?.categoryOrder || a?.sabor_categoriaordem, 999) - number(b?.categoryOrder || b?.sabor_categoriaordem, 999) ||
      clean(a?.categoryName || a?.sabor_categorianome).localeCompare(clean(b?.categoryName || b?.sabor_categorianome), "pt-BR") ||
      number(a?.order || a?.sabor_ordem, 999) - number(b?.order || b?.sabor_ordem, 999)
    );

    let currentCategory = "";
    for (const item of items) {
      const itemId = clean(item?.id || item?.sabor_id);
      const fallback = domIndex.get(`${sessionId}:${itemId}`) || domIndex.get(itemId) || {};
      const sourceCategory = clean(item?.categoryName || item?.sabor_categorianome || fallback?.categoryName);
      const category = sourceCategory ? `${sessionName} - ${sourceCategory}` : sessionName;
      if (category !== currentCategory) {
        rows.push(categoryRow(category));
        currentCategory = category;
      }

      const priceSizes = Array.isArray(item?.priceSizes) ? item.priceSizes.filter(Boolean) : [];
      const itemName = clean(item?.name || item?.sabor_nome || fallback?.name || `Item ${itemId}`);
      const description = itemDescription(item, fallback);
      const image = imageForItem(item, fallback);
      const availability = itemAvailable(item, fallback);

      if (priceSizes.length > 1) {
        rows.push(productRow({
          name: itemName,
          description,
          value: 0,
          image,
          code: `ed:item:${sessionId}:${itemId}`,
          availability
        }));
        rows.push(complementRow({
          name: `${sessionName} - ${itemName} - Tamanho`,
          min: 1,
          max: 1,
          calculationType: "Soma"
        }));
        for (const sizeEntry of priceSizes) {
          const sizeId = clean(sizeEntry?.sizeId || sizeEntry?.sabor_precotamanhos_codtamanho);
          rows.push(optionRow({
            name: sizeEntry?.sizeName || sizeEntry?.sabor_precotamanhos_nometamanho || `Tamanho ${sizeId}`,
            value: sizePrice(sizeEntry),
            promo: sizePromo(sizeEntry),
            code: `ed:sizeopt:${sessionId}:${itemId}:${sizeId}`,
            availability
          }));
        }
        warnings.add(`A sessão ${sessionName} possui item comum com múltiplos tamanhos; os tamanhos foram materializados como complemento obrigatório.`);
      } else {
        const { base, promo } = directItemPrice(item, fallback);
        rows.push(productRow({
          name: itemName,
          description,
          value: base,
          promo,
          image,
          code: `ed:item:${sessionId}:${itemId}`,
          availability
        }));

        const knownSizeId = clean(priceSizes[0]?.sizeId || priceSizes[0]?.sabor_precotamanhos_codtamanho);
        const size = knownSizeId
          ? (Array.isArray(data?.sizes) ? data.sizes.find((entry) => clean(entry?.tamanho_id) === knownSizeId) : null)
          : (Array.isArray(data?.sizes) && data.sizes.length === 1 ? data.sizes[0] : null);
        if (size) {
          const prefixName = `${sessionName} ${clean(size?.tamanho_descricao)}`.trim();
          rows.push(...compositionRows(data, size, prefixName, warnings));
          rows.push(...ingredientRows(data, size, prefixName));
        }
      }
    }
    return rows;
  }

  function buildFallbackFromDom(doc, sessions, allowedSessionIds = null) {
    const rows = [];
    const domIndex = buildDomIndex(doc);
    const sessionNames = new Map((sessions || []).map((session) => [clean(session?.sessao_id), clean(session?.sessao_nome)]));
    const cards = Array.from(doc?.querySelectorAll?.(".cardapiolistaall, .itemdocardapio") || []);
    let currentCategory = "";

    for (const card of cards) {
      const dataNode = card.hasAttribute?.("data-dadositem") ? card : card.querySelector?.("[data-dadositem]");
      const payload = parseJsonAttribute(dataNode, "data-dadositem") || {};
      const itemId = clean(payload.coditem);
      if (!itemId) continue;
      const sessionId = clean(payload.codtipo || classNumber(card, "clk_sessao_x"));
      if (allowedSessionIds instanceof Set && !allowedSessionIds.has(sessionId)) continue;
      const fallback = domIndex.get(`${sessionId}:${itemId}`) || {};
      const sessionName = sessionNames.get(sessionId) || clean(payload.tiponome) || "Itens";
      const category = fallback.categoryName ? `${sessionName} - ${fallback.categoryName}` : sessionName;
      if (category !== currentCategory) {
        rows.push(categoryRow(category));
        currentCategory = category;
      }
      rows.push(productRow({
        name: fallback.name || payload.nomeitem,
        description: fallback.description,
        value: fallback.price || payload.precoitem || 0,
        image: fallback.image,
        code: `ed:dom:${sessionId}:${itemId}`,
        availability: fallback.availability || "Delivery"
      }));
    }
    return rows;
  }

  function storeName(doc) {
    const og = clean(doc?.querySelector?.('meta[property="og:site_name"]')?.getAttribute?.("content"));
    if (og) return og;
    const app = clean(doc?.querySelector?.('meta[name="application-name"]')?.getAttribute?.("content"));
    if (app) return app;
    return clean(document.title).replace(/^Card[aá]pio\s*[-–|]\s*/i, "").replace(/^Pe[cç]a Online!\s*[-–|]\s*/i, "") || "Expresso Delivery";
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Expresso Delivery / Pedido.app.br não detectado nesta página.");
    }

    stopCheck();
    notify("Expresso Delivery: carregando estrutura do cardápio...");
    const doc = await catalogDocument();
    const sessions = parseSessions(doc).filter((session) => {
      const menu = clean(session?.sessao_dispcardapio || "S").toUpperCase();
      const show = clean(session?.sessao_exibircardapio || "S").toUpperCase();
      return menu !== "N" && show !== "N";
    });
    if (!sessions.length) throw new Error("Expresso Delivery: nenhuma sessão do cardápio foi encontrada.");

    const domIndex = buildDomIndex(doc);
    const rows = [];
    const warnings = new Set();
    let apiSuccess = 0;
    const successfulSessionIds = new Set();

    for (let index = 0; index < sessions.length; index += 1) {
      stopCheck();
      const session = sessions[index];
      const sessionId = clean(session?.sessao_id);
      const sessionName = clean(session?.sessao_nome || `Sessão ${sessionId}`);
      notify(`Expresso Delivery: lendo ${sessionName} (${index + 1}/${sessions.length})...`, index + 1, sessions.length);
      if (!sessionId) continue;

      try {
        const data = await fetchSession(sessionId);
        if (!data.session) data.session = session;
        const isSpecific = clean(data?.session?.sessao_especifico || session?.sessao_especifico).toUpperCase() === "S" ||
          (Array.isArray(data?.items) && data.items.some((item) => Array.isArray(item?.priceSizes) && item.priceSizes.length > 0) && Array.isArray(data?.sizes) && data.sizes.length > 0 && clean(data?.session?.sessao_formacalculoitem));
        const built = isSpecific
          ? buildSpecificSession(data, domIndex, warnings)
          : buildDirectSession(data, domIndex, warnings);
        if (built.length) {
          rows.push(...built);
          apiSuccess += 1;
          successfulSessionIds.add(sessionId);
        }
      } catch (error) {
        console.warn(`Hermes Expresso Delivery: falha na API da sessão ${sessionId}`, error);
        warnings.add(`A sessão ${sessionName} não respondeu pela API; o Hermes tentou completar os itens visíveis pelo HTML.`);
      }
    }

    if (!rows.length) {
      rows.push(...buildFallbackFromDom(doc, sessions));
    } else if (apiSuccess < sessions.length) {
      // Adiciona apenas itens DOM de sessões que ficaram ausentes da saída da API.
      const missingSessionIds = new Set(sessions.map((session) => clean(session?.sessao_id)).filter((id) => id && !successfulSessionIds.has(id)));
      const fallbackRows = buildFallbackFromDom(doc, sessions, missingSessionIds);
      const existingCodes = new Set(rows.map((row) => clean(row?.codigoPDV)).filter(Boolean));
      let pendingCategory = null;
      for (const row of fallbackRows) {
        if (row.tipo === "Categoria") {
          pendingCategory = row;
          continue;
        }
        const domCode = clean(row?.codigoPDV);
        const identity = domCode.replace(/^ed:dom:/, "ed:item:");
        if (existingCodes.has(identity) || existingCodes.has(domCode)) continue;
        if (pendingCategory) {
          rows.push(pendingCategory);
          pendingCategory = null;
        }
        rows.push(row);
      }
    }

    if (!rows.some((row) => row?.tipo === "Produto")) {
      throw new Error("Expresso Delivery: nenhum produto foi encontrado no cardápio.");
    }

    const name = storeName(doc);
    const products = rows.filter((row) => row?.tipo === "Produto").length;
    const complements = rows.filter((row) => row?.tipo === "Complemento").length;
    notify(`Expresso Delivery: ${products} produto(s) e ${complements} grupo(s) de complemento encontrados.`);

    return {
      nomeArquivo: `catalogo_expressodelivery_${slug(name) || "loja"}`,
      dadosBrutos: rows,
      avisos: Array.from(warnings).map((motivo) => ({ motivo }))
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
