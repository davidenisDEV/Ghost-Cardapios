(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;
  const PEDIDOS10_API_TOKEN_FALLBACK = "A2016xkLosPrwqPcdpfPpOa595";
  let cachedPedidos10ApiToken = "";

  async function discoverPedidos10ApiToken() {
    if (cachedPedidos10ApiToken) return cachedPedidos10ApiToken;

    // O Pedidos10 publica o X-Token no bundle do próprio PWA. Prioriza o
    // chunk de configuração observado no site e mantém um fallback conhecido
    // para que uma mudança no hash do arquivo não quebre a extração.
    const scripts = Array.from(document.scripts || [])
      .map((script) => script.src)
      .filter((src) => src && /\/_next\/static\/chunks\/.*\.js/i.test(src));
    scripts.sort((a, b) => (b.includes("/7245-") ? 1 : 0) - (a.includes("/7245-") ? 1 : 0));

    for (const src of scripts.slice(0, 12)) {
      try {
        const response = await fetch(src, { cache: "force-cache" });
        if (!response.ok) continue;
        const text = await response.text();
        const apiIndex = text.indexOf("https://api-app-pwa.pedidos10.com.br/api-V2");
        if (apiIndex < 0) continue;
        const nearby = text.slice(apiIndex, apiIndex + 1200);
        const exact = nearby.match(/api-V2["']\s*,\s*[A-Za-z_$][\w$]*\s*=\s*["']([A-Za-z0-9_-]{16,80})["']/);
        if (exact?.[1]) {
          cachedPedidos10ApiToken = exact[1];
          return cachedPedidos10ApiToken;
        }
      } catch (_) {}
    }

    cachedPedidos10ApiToken = PEDIDOS10_API_TOKEN_FALLBACK;
    return cachedPedidos10ApiToken;
  }

  function clean(value) {
    return Utils?.limparSeguro
      ? Utils.limparSeguro(value ?? "")
      : String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function checkStop() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
      setTimeout(() => {
        if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
        resolve();
      }, ms);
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

  function normalizeKey(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function money(value, fallback = "") {
    const text = clean(value);
    if (!text) return fallback;
    const match = text.match(/R\$\s*([\d.]+,\d{1,2})|\b([\d.]+,\d{1,2})\b|\b(\d+\.\d{1,2})\b/i);
    let raw = match?.[1] || match?.[2] || match?.[3] || "";
    if (!raw) return fallback;
    if (raw.includes(",")) raw = raw.replace(/\./g, "");
    else raw = raw.replace(".", ",");
    const parts = raw.split(",");
    if (parts.length === 1) return `${parts[0]},00`;
    return `${parts[0]},${String(parts[1] || "").padEnd(2, "0").slice(0, 2)}`;
  }

  function absoluteUrl(value, base = location.href) {
    const raw = clean(value);
    if (!raw || /^(?:data|blob):/i.test(raw)) return "";
    try {
      return new URL(raw, base).href;
    } catch (_) {
      return raw;
    }
  }

  function imageUrl(node, base = location.href) {
    if (!node) return "";
    return absoluteUrl(
      node.currentSrc ||
      node.src ||
      node.getAttribute?.("src") ||
      node.getAttribute?.("data-src") ||
      "",
      base
    );
  }

  function platformDetected() {
    const host = location.hostname.toLowerCase();
    if (host === "pedidos10.com.br" || host.endsWith(".pedidos10.com.br")) return true;

    const og = document.querySelector('meta[property="og:url"]')?.content || "";
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /pedidos10\.com\.br\/produtos\//i.test(og) ||
      document.querySelector('img[src*="files2.pedidos10.com.br/extranet/"]') ||
      /Pedidos10\s*[–-]\s*Todos os direitos reservados/i.test(html)
    );
  }

  function storeName() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(script.textContent || "{}");
        const items = Array.isArray(parsed) ? parsed : [parsed];
        const restaurant = items.find((item) => item && /Restaurant/i.test(String(item["@type"] || "")));
        if (restaurant?.name) return clean(restaurant.name);
      } catch (_) {}
    }

    const visible = [...document.querySelectorAll("main p.text-2xl, main h1, main h2")]
      .map((node) => clean(node.textContent))
      .find((text) => text && !/Meu carrinho/i.test(text));
    if (visible) return visible;

    return clean(document.title)
      .replace(/^.*?\|\s*/i, "")
      .replace(/\s*[-|]\s*Pedidos10.*$/i, "") || "Pedidos10";
  }

  function fileName() {
    const safe = storeName()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
    return `catalogo_pedidos10_${safe || "cardapio"}`;
  }

  function productIdFromHref(href) {
    try {
      return clean(new URL(href, location.href).searchParams.get("produto"));
    } catch (_) {
      const match = String(href || "").match(/[?&]produto=([^&#]+)/i);
      return match ? decodeURIComponent(match[1]) : "";
    }
  }

  function nearestCategorySection(anchor) {
    let node = anchor?.parentElement || null;
    while (node && node !== document.body) {
      if (node.id && node.querySelector?.('a[href*="produto="]')) {
        const title = node.querySelector("p.text-lg");
        if (title && clean(title.textContent)) return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function categoryName(section) {
    return clean(section?.querySelector("p.text-lg")?.textContent) || clean(section?.id).replace(/-\d+$/, "") || "Cardápio";
  }

  function cardPriceInfo(anchor) {
    const currentNode = anchor?.querySelector(".text-green-600");
    const strikeNode = anchor?.querySelector(".line-through, del, s");
    const current = money(currentNode?.textContent || anchor?.textContent, "");
    const strike = money(strikeNode?.textContent, "");

    if (strike && current && strike !== current) {
      return { value: strike, promotional: current };
    }
    return { value: current, promotional: "" };
  }

  function productPreview(anchor) {
    const section = nearestCategorySection(anchor);
    const category = categoryName(section);
    const id = productIdFromHref(anchor?.getAttribute("href") || anchor?.href || "");
    const name = clean(
      anchor?.querySelector("p.line-clamp-2.font-medium.leading-tight")?.textContent ||
      anchor?.querySelector("p.font-medium.leading-tight")?.textContent ||
      anchor?.querySelector("p")?.textContent
    );
    const description = clean(
      anchor?.querySelector("p.line-clamp-3.text-sm.leading-4")?.textContent ||
      anchor?.querySelector("p.text-sm.leading-4")?.textContent
    );
    const price = cardPriceInfo(anchor);
    const text = clean(anchor?.textContent);
    const img = anchor?.querySelector("img");

    return {
      id,
      category,
      name,
      description,
      value: price.value || "0,00",
      promotional: price.promotional || "",
      image: imageUrl(img),
      unavailable: /esgotado|indispon[ií]vel/i.test(text) || normalizeKey(category) === "inativo",
      isFromPrice: /a\s+partir\s+de/i.test(text)
    };
  }

  function collectCatalog() {
    const store = new Map();
    const anchors = Array.from(document.querySelectorAll('a[href*="produto="]'));

    for (const anchor of anchors) {
      const preview = productPreview(anchor);
      if (!preview.id || !preview.name) continue;
      if (!store.has(preview.id)) store.set(preview.id, preview);
    }

    return Array.from(store.values());
  }

  function buildProductUrl(productId) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.set("produto", productId);
    return url.href;
  }

  function exactTextElement(root, regex) {
    for (const node of root?.querySelectorAll?.("div, span, p") || []) {
      if (regex.test(clean(node.textContent))) return node;
    }
    return null;
  }

  function uniqueGroupContainers(dialog) {
    const groups = [];
    const seen = new Set();

    for (const node of dialog?.querySelectorAll?.("div, span, p") || []) {
      const text = clean(node.textContent);
      if (!/^(?:OBRIGAT[ÓO]RIO|OPCIONAL)$/i.test(text)) continue;
      const header = node.closest?.(".sticky");
      const group = header?.parentElement;
      if (!group || seen.has(group)) continue;
      if (!group.querySelector('button[role="radio"], button[role="checkbox"], input[type="radio"], input[type="checkbox"]')) continue;
      seen.add(group);
      groups.push(group);
    }

    if (groups.length) return groups;

    // Fallback para possíveis temas sem o selo OBRIGATÓRIO/OPCIONAL.
    for (const control of dialog?.querySelectorAll?.('button[role="radio"], button[role="checkbox"], input[type="radio"], input[type="checkbox"]') || []) {
      let node = control.parentElement;
      while (node && node !== dialog) {
        const header = node.querySelector?.(".sticky");
        if (header && header.parentElement === node) {
          if (!seen.has(node)) {
            seen.add(node);
            groups.push(node);
          }
          break;
        }
        node = node.parentElement;
      }
    }

    return groups;
  }

  function optionContainer(control, group) {
    const clickable = control?.closest?.(".cursor-pointer");
    if (clickable && group.contains(clickable)) return clickable;

    let node = control?.parentElement || null;
    while (node && node !== group) {
      if (node.querySelector?.(".flex-1 p")) return node;
      node = node.parentElement;
    }
    return control?.parentElement || null;
  }

  function parseOption(control, group, baseUrl) {
    const container = optionContainer(control, group);
    if (!container) return null;

    const flex = container.querySelector(".flex-1") || container;
    const nameNode = flex.querySelector("p");
    const name = clean(nameNode?.textContent);
    if (!name) return null;

    const priceNode = flex.querySelector(".text-green-600") || container.querySelector(".text-green-600");
    const img = container.querySelector("img");
    const text = clean(container.textContent);

    return {
      tipo: "Opcao",
      nome: name,
      descricao: "",
      valor: money(priceNode?.textContent, "0,00") || "0,00",
      imagem: imageUrl(img, baseUrl),
      disponibilidade: /esgotado|indispon[ií]vel/i.test(text) ? "Visualizacao" : "Delivery"
    };
  }

  function inferGroupLimits(header, controls, optionCount) {
    const text = clean(header?.textContent);
    const required = Boolean(exactTextElement(header, /^OBRIGAT[ÓO]RIO$/i)) || /OBRIGAT[ÓO]RIO/i.test(text);
    const radio = controls.some((control) => (control.getAttribute("role") || control.type || "").toLowerCase() === "radio");
    const checkbox = controls.some((control) => (control.getAttribute("role") || control.type || "").toLowerCase() === "checkbox");

    let min = required ? 1 : 0;
    let max = radio ? 1 : Math.max(1, optionCount || controls.length || 1);

    let match = text.match(/(?:m[aá]x(?:imo)?\s*)?(\d+)\s*de\s*(\d+)/i);
    if (match && !radio) max = Number(match[2]);

    const explicitRange = text.match(/de\s+(\d+)\s+a\s+(\d+)/i);
    if (explicitRange) {
      min = Number(explicitRange[1]);
      max = Number(explicitRange[2]);
    }

    const minMatch = text.match(/m[ií]n(?:imo)?\s*[:\-]?\s*(\d+)/i);
    if (minMatch) min = Number(minMatch[1]);
    const maxMatch = text.match(/m[aá]x(?:imo)?\s*[:\-]?\s*(\d+)/i);
    if (maxMatch) max = Number(maxMatch[1]);

    if (radio) {
      max = 1;
      if (required) min = 1;
    }

    if (!Number.isFinite(min) || min < 0) min = required ? 1 : 0;
    if (!Number.isFinite(max) || max < 1) max = Math.max(1, optionCount || 1);
    if (min > max) min = max;

    return { min, max, radio, checkbox };
  }

  function parseGroup(group, baseUrl) {
    const header = group.querySelector(".sticky") || group.firstElementChild;
    const pNodes = Array.from(header?.querySelectorAll?.("p") || []);
    const name = clean(pNodes[0]?.textContent) || "Opções";

    const controls = Array.from(group.querySelectorAll('button[role="radio"], button[role="checkbox"], input[type="radio"], input[type="checkbox"]'));
    const options = [];
    const seenOptions = new Set();

    for (const control of controls) {
      const option = parseOption(control, group, baseUrl);
      if (!option) continue;
      const key = `${normalizeKey(option.nome)}|${option.valor}`;
      if (seenOptions.has(key)) continue;
      seenOptions.add(key);
      options.push(option);
    }

    if (!options.length) return null;

    const limits = inferGroupLimits(header, controls, options.length);
    return {
      tipo: "Complemento",
      nome,
      descricao: "",
      tipoComplemento: limits.radio || limits.max <= 1
        ? "Apenas uma opcao"
        : "Mais de uma opcao sem repeticao",
      qtdeMinima: String(limits.min),
      qtdeMaxima: String(limits.max),
      calculoComplementos: "Soma",
      reaproveitar: "Nao",
      options
    };
  }

  function productDescriptionArea(dialog) {
    return dialog?.querySelector('[class*="grid-area:description"]') ||
      dialog?.querySelector(".space-y-1.rounded-lg.bg-background") ||
      null;
  }

  function findProductDialogInRoot(root, preview) {
    const wanted = normalizeKey(preview?.name || "");
    const dialogs = Array.from(root?.querySelectorAll?.('[role="dialog"]') || []);

    for (const dialog of dialogs) {
      const area = productDescriptionArea(dialog);
      const imageAlt = clean(dialog.querySelector('img[alt^="Foto do produto"]')?.getAttribute("alt") || "")
        .replace(/^Foto do produto\s*/i, "");
      const paragraphs = Array.from(area?.querySelectorAll?.("p") || []);
      const candidate = clean(
        area?.querySelector("p.text-2xl")?.textContent ||
        paragraphs[0]?.textContent ||
        imageAlt ||
        ""
      );
      if (!area && !imageAlt) continue;

      const current = normalizeKey(candidate);
      if (!wanted || !current || current === wanted || current.includes(wanted) || wanted.includes(current)) return dialog;
    }

    return null;
  }

  function parseDetailDocument(doc, preview, productUrl) {
    const dialog = findProductDialogInRoot(doc, preview);
    if (!dialog) {
      return {
        tipo: "Produto",
        nome: preview.name,
        descricao: preview.description,
        valor: preview.value || "0,00",
        valorPromocional: preview.promotional || "",
        imagem: preview.image,
        disponibilidade: preview.unavailable ? "Visualizacao" : "Delivery",
        groups: []
      };
    }

    const area = productDescriptionArea(dialog);
    const paragraphs = Array.from(area?.querySelectorAll?.("p") || []);
    const name = clean(
      area?.querySelector("p.text-2xl")?.textContent ||
      paragraphs[0]?.textContent ||
      preview.name
    );

    let description = "";
    for (const p of paragraphs) {
      const text = clean(p.textContent);
      if (!text || text === name || /R\$\s*[\d.,]+/i.test(text)) continue;
      description = text;
      break;
    }
    if (!description) description = preview.description;

    const detailPrice = money(area?.querySelector(".text-green-600")?.textContent, "") || preview.value || "0,00";
    const fullImage = imageUrl(
      dialog.querySelector('img[alt^="Foto do produto"], img[alt*="produto"]'),
      productUrl
    ) || preview.image;

    const groups = uniqueGroupContainers(dialog)
      .map((group) => parseGroup(group, productUrl))
      .filter(Boolean);

    return {
      tipo: "Produto",
      nome,
      descricao: description,
      valor: preview.isFromPrice && groups.length ? "0,00" : detailPrice,
      valorPromocional: preview.isFromPrice && groups.length ? "" : (preview.promotional || ""),
      imagem: fullImage,
      disponibilidade: preview.unavailable ? "Visualizacao" : "Delivery",
      groups
    };
  }

  function previewFallback(preview) {
    return {
      tipo: "Produto",
      nome: preview.name,
      descricao: preview.description,
      valor: preview.value || "0,00",
      valorPromocional: preview.promotional || "",
      imagem: preview.image,
      disponibilidade: preview.unavailable ? "Visualizacao" : "Delivery",
      groups: []
    };
  }

  function findAnchorByProductId(productId) {
    for (const anchor of document.querySelectorAll('a[href*="produto="]')) {
      const id = productIdFromHref(anchor.getAttribute("href") || anchor.href || "");
      if (id === String(productId)) return anchor;
    }
    return null;
  }

  function productDialogName(dialog) {
    if (!dialog) return "";
    const area = productDescriptionArea(dialog);
    const name = clean(
      area?.querySelector("p.text-2xl")?.textContent ||
      area?.querySelector("p.font-medium")?.textContent ||
      dialog.querySelector('img[alt^="Foto do produto"]')?.getAttribute("alt")?.replace(/^Foto do produto\s*/i, "") ||
      ""
    );
    return name;
  }

  function findProductDialog(preview) {
    return findProductDialogInRoot(document, preview);
  }

  async function waitUntil(predicate, timeoutMs = 7000, intervalMs = 80) {
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < timeoutMs) {
      checkStop();
      try {
        const value = predicate();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    if (lastError) throw lastError;
    return null;
  }

  async function closeProductDialog(dialog) {
    if (!dialog) return;

    let closeButton = null;
    for (const button of dialog.querySelectorAll('button[type="button"], button')) {
      const text = clean(button.textContent);
      if (/^Fechar$/i.test(text) || button.querySelector('.lucide-x')) {
        closeButton = button;
        break;
      }
    }

    if (closeButton) {
      closeButton.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }

    const closed = await waitUntil(() => {
      if (!document.contains(dialog)) return true;
      if (dialog.getAttribute("data-state") === "closed") return true;
      if (getComputedStyle(dialog).display === "none") return true;
      return false;
    }, 3500, 70);

    if (!closed) {
      // Último recurso: tenta novamente via Escape. Não usamos history.back() para
      // evitar que a página inteira seja descarregada e encerre a extração.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      await sleep(180);
    }
  }

  function apiMoney(value, fallback = "") {
    if (value === null || value === undefined || value === "") return fallback;
    const raw = String(value).trim().replace(/R\$/gi, "").replace(/\s+/g, "");
    if (!raw) return fallback;

    let normalized = raw;
    if (raw.includes(",")) normalized = raw.replace(/\./g, "").replace(",", ".");
    const number = Number(normalized);
    if (!Number.isFinite(number)) return fallback;
    return number.toFixed(2).replace(".", ",");
  }

  function positiveInt(value, fallback = 0) {
    const parsed = Number.parseInt(String(value ?? ""), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }

  function apiPromotionValue(item, normalValue = "") {
    const candidates = [
      item?.val_preco_promocao,
      item?.val_preco_especial
    ];
    for (const candidate of candidates) {
      const value = apiMoney(candidate, "");
      if (value && value !== "0,00" && value !== normalValue) return value;
    }

    const finalValue = apiMoney(item?.val_preco_final, "");
    const normalNumber = Number(String(normalValue || "0").replace(".", "").replace(",", "."));
    const finalNumber = Number(String(finalValue || "0").replace(".", "").replace(",", "."));
    if (finalValue && Number.isFinite(normalNumber) && Number.isFinite(finalNumber) && finalNumber > 0 && finalNumber < normalNumber) {
      return finalValue;
    }
    return "";
  }

  function apiProductFromPayload(payload, productId) {
    const categories = Array.isArray(payload?.data) ? payload.data : [];
    for (const category of categories) {
      const products = Array.isArray(category?.estabelecimento_cardapio)
        ? category.estabelecimento_cardapio
        : [];
      for (const product of products) {
        if (String(product?.id || "") === String(productId || "")) return product;
      }
    }

    for (const category of categories) {
      const products = Array.isArray(category?.estabelecimento_cardapio)
        ? category.estabelecimento_cardapio
        : [];
      if (products.length === 1) return products[0];
    }
    return null;
  }

  function apiOption(item) {
    const normalValue = apiMoney(item?.val_preco, apiMoney(item?.val_preco_final, "0,00")) || "0,00";
    const promotional = apiPromotionValue(item, normalValue);
    const image = absoluteUrl(
      item?.des_caminho_foto_aberta ||
      item?.des_caminho_foto ||
      item?.des_caminho_imagem ||
      "",
      location.href
    );

    return {
      tipo: "Opcao",
      nome: clean(item?.des_item),
      descricao: clean(item?.des_complementar),
      valor: normalValue,
      valorPromocional: promotional,
      imagem: image,
      codigoPDV: clean(item?.cod_interno),
      disponibilidade: String(item?.ind_estoque_disponivel || "S").toUpperCase() === "N"
        ? "Visualizacao"
        : "Delivery"
    };
  }

  function apiGroup(element) {
    if (!element || typeof element !== "object") return null;
    const rawItems = Array.isArray(element.estabelecimento_cardapio_elemento_item)
      ? element.estabelecimento_cardapio_elemento_item
      : [];
    const options = rawItems.map(apiOption).filter((option) => option.nome);
    if (!options.length) return null;

    const shown = String(element.ind_mostra ?? "S").toUpperCase() !== "N";
    // O Pedidos10 inclui um grupo técnico "Tamanho / Único" com o preço total
    // mesmo quando ele não aparece no modal. Não exportamos esse grupo oculto,
    // senão o preço do produto seria cobrado duas vezes no Cardápio Web.
    if (!shown && options.length <= 1) return null;

    const name = clean(element.des_elemento) || "Opções";
    const min = positiveInt(element.qtd_item_min, 0);
    let max = positiveInt(element.qtd_item_max, options.length || 1);
    if (max < 1) max = Math.max(1, options.length || 1);
    const type = clean(element.ind_tipo_campo).toLowerCase();
    const radio = type === "radio" || max <= 1;
    const repeat = String(element.ind_repetir_item || "N").toUpperCase() === "S";

    const apiDefinesValue = String(element.ind_define_valor || "N").toUpperCase() === "S";

    return {
      tipo: "Complemento",
      nome: name,
      descricao: "",
      tipoComplemento: radio
        ? "Apenas uma opcao"
        : (repeat ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
      qtdeMinima: String(Math.min(min, max)),
      qtdeMaxima: String(max),
      calculoComplementos: "Soma",
      reaproveitar: "Nao",
      // Fonte principal: o próprio Pedidos10 informa quando um elemento define
      // o preço final (ind_define_valor=S). Mantemos os sinais antigos apenas
      // como compatibilidade para lojas/API antigas.
      priceDefining: apiDefinesValue || String(element.id_elemento || "") === "1" || /tamanho/i.test(normalizeKey(name)),
      options
    };
  }

  function priceNumber(value) {
    const raw = String(value ?? "")
      .replace(/R\$/gi, "")
      .replace(/\s+/g, "");
    if (!raw) return NaN;
    const normalized = raw.includes(",")
      ? raw.replace(/\./g, "").replace(",", ".")
      : raw;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : NaN;
  }

  function inferPriceDefiningGroup(group, productNormalValue, productPromotionalValue = "") {
    if (!group || group.priceDefining) return Boolean(group?.priceDefining);

    const min = positiveInt(group.qtdeMinima, 0);
    const max = positiveInt(group.qtdeMaxima, 0);
    const options = Array.isArray(group.options) ? group.options : [];

    // Um grupo que substitui o preço precisa ser uma escolha obrigatória e
    // exclusiva. Adicionais opcionais/múltiplos nunca entram nesta heurística.
    if (min < 1 || max !== 1 || options.length < 2) return false;

    const groupKey = normalizeKey(group.nome || "");
    if (/adicion|extra|turbine|acompanh|molho|borda|complement/.test(groupKey)) return false;

    const productNormal = priceNumber(productNormalValue);
    const productPromo = priceNumber(productPromotionalValue);
    const target = Number.isFinite(productPromo) && productPromo > 0 ? productPromo : productNormal;
    if (!Number.isFinite(target) || target <= 0) return false;

    // Fallback para payloads antigos que não trazem ind_define_valor: se todas
    // as opções de uma escolha única custam exatamente o preço exibido do
    // produto, esse valor representa a variação completa e não um acréscimo.
    return options.every((option) => {
      const promo = priceNumber(option?.valorPromocional);
      const normal = priceNumber(option?.valor);
      const effective = Number.isFinite(promo) && promo > 0 ? promo : normal;
      return Number.isFinite(effective) && effective > 0 && Math.abs(effective - target) < 0.005;
    });
  }

  function parseApiDetail(payload, preview) {
    const product = apiProductFromPayload(payload, preview.id);
    if (!product) throw new Error("produto não encontrado na resposta da API Pedidos10");

    const normalValue = apiMoney(product.val_preco, apiMoney(product.val_preco_final, preview.value || "0,00")) || preview.value || "0,00";
    const promotional = apiPromotionValue(product, normalValue) || preview.promotional || "";
    const elements = Array.isArray(product.estabelecimento_cardapio_elemento)
      ? product.estabelecimento_cardapio_elemento
      : [];
    const groups = elements.map(apiGroup).filter(Boolean);

    const visibleApiGroups = elements.filter((element) => {
      const items = Array.isArray(element?.estabelecimento_cardapio_elemento_item)
        ? element.estabelecimento_cardapio_elemento_item
        : [];
      return String(element?.ind_mostra ?? "S").toUpperCase() !== "N" && items.length > 0;
    });
    if (visibleApiGroups.length && !groups.length) {
      throw new Error("a API retornou grupos visíveis, mas nenhum complemento pôde ser interpretado");
    }

    for (const group of groups) {
      if (!group.priceDefining && inferPriceDefiningGroup(group, normalValue, promotional)) {
        group.priceDefining = true;
      }
    }

    const hasVisiblePriceDefiningGroup = groups.some((group) => group.priceDefining && (group.options || []).length);
    const image = absoluteUrl(
      product.des_caminho_foto ||
      product.fotos?.[0]?.url ||
      product.des_caminho_foto_listagem ||
      product.des_caminho_foto_mini ||
      preview.image ||
      "",
      location.href
    );

    return {
      tipo: "Produto",
      nome: clean(product.des_item) || preview.name,
      descricao: clean(product.des_complementar) || preview.description,
      valor: hasVisiblePriceDefiningGroup ? "0,00" : normalValue,
      valorPromocional: hasVisiblePriceDefiningGroup ? "" : promotional,
      imagem: image,
      disponibilidade: preview.unavailable || String(product.ind_esgotado || "N").toUpperCase() === "S"
        ? "Visualizacao"
        : "Delivery",
      groups: groups.map(({ priceDefining, ...group }) => group)
    };
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const runtimeError = chrome.runtime.lastError;
          if (runtimeError) {
            reject(new Error(runtimeError.message || String(runtimeError)));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  async function fetchDetailViaApi(preview) {
    checkStop();
    const apiToken = await discoverPedidos10ApiToken();
    let backgroundError = null;

    try {
      const response = await sendRuntimeMessage({
        type: "HERMES_PEDIDOS10_PRODUCT",
        productId: preview.id,
        apiToken
      });
      if (!response?.ok) throw new Error(response?.error || "falha desconhecida na API Pedidos10");
      return parseApiDetail(response.data, preview);
    } catch (error) {
      backgroundError = error;
    }

    // Fallback no contexto do content-script. O X-Token é obrigatório; sem
    // esse cabeçalho a API responde 403 mesmo para URLs válidas.
    try {
      const endpoint = `https://api-app-pwa.pedidos10.com.br/api-V2/cardapios/id_estabelecimento_cardapio/${encodeURIComponent(preview.id)}/ind_carrinho/T/des_token//id-origem/3/num-versao/20`;
      const response = await fetch(endpoint, {
        headers: {
          accept: "application/json, text/plain, */*",
          "X-Token": apiToken
        },
        cache: "no-store"
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseApiDetail(await response.json(), preview);
    } catch (directError) {
      throw new Error(`API via página/background: ${backgroundError?.message || backgroundError}; API direta: ${directError?.message || directError}`);
    }
  }

  async function openDetailViaUi(preview) {
    checkStop();

    const staleDialogs = Array.from(document.querySelectorAll('[role="dialog"]'))
      .filter((dialog) => productDescriptionArea(dialog) || dialog.querySelector('img[alt^="Foto do produto"], img[alt*="produto"]'));
    for (const stale of staleDialogs) {
      await closeProductDialog(stale);
    }

    const anchor = findAnchorByProductId(preview.id);
    if (!anchor) throw new Error(`card do produto ${preview.id} não foi encontrado no DOM`);

    anchor.scrollIntoView?.({ block: "center", inline: "nearest" });
    await sleep(35);
    anchor.click();

    const dialog = await waitUntil(() => findProductDialog(preview), 7500, 90);
    if (!dialog) {
      throw new Error("o modal do produto não apareceu após o clique");
    }

    // O dialog pode surgir antes de todas as opções terminarem de hidratar. Espera
    // um pequeno ciclo adicional quando houver cabeçalhos de opções visíveis.
    await waitUntil(() => {
      const state = dialog.getAttribute("data-state");
      if (state && state !== "open") return false;
      const text = clean(dialog.textContent);
      const hasOptionHeader = /OBRIGAT[ÓO]RIO|OPCIONAL|\d+\s+de\s+\d+/i.test(text);
      const hasControls = Boolean(dialog.querySelector('button[role="radio"], button[role="checkbox"], input[type="radio"], input[type="checkbox"]'));
      return !hasOptionHeader || hasControls;
    }, 1800, 70);

    const productUrl = buildProductUrl(preview.id);
    const detail = parseDetailDocument(document, preview, productUrl);

    if (!detail || !detail.nome) {
      await closeProductDialog(dialog);
      throw new Error("o modal abriu, mas os dados do produto não puderam ser interpretados");
    }

    const modalText = clean(dialog.textContent);
    const hasGroupHints = /OBRIGAT[ÓO]RIO|OPCIONAL|\d+\s+de\s+\d+/i.test(modalText);
    if (hasGroupHints && !(detail.groups || []).length) {
      await closeProductDialog(dialog);
      throw new Error("o modal possui grupos de opções, mas nenhum complemento pôde ser interpretado");
    }

    await closeProductDialog(dialog);
    await sleep(70);
    return detail;
  }

  function appendRows(rows, category, detail) {
    rows.push({ tipo: "Categoria", nome: category });
    rows.push({
      tipo: "Produto",
      nome: detail.nome,
      descricao: detail.descricao,
      valor: detail.valor || "0,00",
      valorPromocional: detail.valorPromocional || "",
      imagem: detail.imagem || "",
      disponibilidade: detail.disponibilidade || "Delivery"
    });

    for (const group of detail.groups || []) {
      rows.push({
        tipo: "Complemento",
        nome: group.nome,
        descricao: group.descricao || "",
        tipoComplemento: group.tipoComplemento,
        qtdeMinima: group.qtdeMinima,
        qtdeMaxima: group.qtdeMaxima,
        calculoComplementos: group.calculoComplementos || "Soma",
        reaproveitar: "Nao"
      });
      for (const option of group.options || []) rows.push(option);
    }
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Esta página não parece ser um cardápio Pedidos10.");
    }

    notify("Pedidos10: mapeando categorias e produtos...");
    const previews = collectCatalog();
    if (!previews.length) {
      throw new Error("Nenhum produto foi encontrado no cardápio Pedidos10.");
    }

    const rows = [];
    const warnings = [];
    let lastCategory = "";

    for (let index = 0; index < previews.length; index += 1) {
      checkStop();
      const preview = previews[index];
      notify(`Pedidos10: ${preview.name}`, index + 1, previews.length);

      let detail;
      try {
        detail = await fetchDetailViaApi(preview);
      } catch (apiError) {
        console.warn(`Hermes/Pedidos10: API falhou para ${preview.name}; tentando modal como fallback`, apiError);
        try {
          detail = await openDetailViaUi(preview);
          warnings.push({
            produto: preview.name,
            motivo: `A API Pedidos10 falhou (${apiError?.message || apiError}), mas o produto foi recuperado pelo modal.`
          });
        } catch (uiError) {
          console.warn(`Hermes/Pedidos10: API e modal falharam para ${preview.name}`, uiError);
          warnings.push({
            produto: preview.name,
            motivo: `API e modal falharam. Complementos podem estar ausentes. API: ${apiError?.message || apiError}; modal: ${uiError?.message || uiError}.`
          });
          detail = previewFallback(preview);
        }
      }

      if (preview.category !== lastCategory) {
        rows.push({ tipo: "Categoria", nome: preview.category });
        lastCategory = preview.category;
      }

      rows.push({
        tipo: "Produto",
        nome: detail.nome,
        descricao: detail.descricao,
        valor: detail.valor || "0,00",
        valorPromocional: detail.valorPromocional || "",
        imagem: detail.imagem || "",
        disponibilidade: detail.disponibilidade || "Delivery"
      });

      for (const group of detail.groups || []) {
        rows.push({
          tipo: "Complemento",
          nome: group.nome,
          descricao: group.descricao || "",
          tipoComplemento: group.tipoComplemento,
          qtdeMinima: group.qtdeMinima,
          qtdeMaxima: group.qtdeMaxima,
          calculoComplementos: group.calculoComplementos || "Soma",
          reaproveitar: "Nao"
        });
        for (const option of group.options || []) rows.push(option);
      }

      if (index < previews.length - 1) await sleep(55);
    }

    notify(`Pedidos10 concluído: ${previews.length} produto(s) processado(s).`, previews.length, previews.length);
    return { nomeArquivo: fileName(), dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.pedidos10 = { extract };
})();
