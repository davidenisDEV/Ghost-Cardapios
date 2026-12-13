(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "gplustogo";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    const raw = value == null ? "" : String(value);
    return Utils?.limparSeguro
      ? Utils.limparSeguro(raw)
      : raw.replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
  }

  function normalized(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração Gplus ToGO cancelada pelo usuário.");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração Gplus ToGO cancelada pelo usuário."));
      setTimeout(() => window.__CARDAPIO_STOP__
        ? reject(new Error("Extração Gplus ToGO cancelada pelo usuário."))
        : resolve(), ms);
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

  async function waitFor(predicate, timeout = 5000, interval = 80) {
    const start = Date.now();
    let lastError = null;
    while ((Date.now() - start) < timeout) {
      stopCheck();
      try {
        const value = predicate();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }
    if (lastError) console.debug("Hermes Gplus ToGO: última falha durante espera", lastError);
    return null;
  }

  function visible(element) {
    if (!element || !element.isConnected) return false;
    try {
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    } catch (_) {}
    return true;
  }

  function platformDetected() {
    const host = String(location.hostname || "").toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)gplustogo\.com\.br$/i.test(host) ||
      document.querySelector('img[src*="image.gplustogo.com.br/"]') ||
      document.querySelector("app-cardapio app-lista-produto, app-produto-detalhe") ||
      (/Gplus\s*ToGO/i.test(document.title || "") && /app-(?:cardapio|produto)/i.test(html))
    );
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

  function restaurantName() {
    return clean(
      document.querySelector(".profile .info h2")?.textContent ||
      document.querySelector(".profile h2")?.textContent ||
      document.querySelector("app-cardapio h2")?.textContent ||
      document.title ||
      "Gplus ToGO"
    );
  }

  function storeSlug() {
    const pathTenant = String(location.pathname || "").split("/").filter(Boolean)[0];
    return slug(pathTenant || restaurantName()) || "loja";
  }

  function invalidImageUrl(url) {
    const value = clean(url);
    if (!value) return true;

    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch (_) {}
    if (/\/(?:null|undefined|none|nan)(?:\/|[?#]|$)/i.test(decoded)) return true;

    try {
      const parsed = new URL(value, location.href);
      const parts = String(parsed.pathname || "").split("/").filter(Boolean);
      const file = clean(parts.at(-1) || "").toLowerCase();
      if (["null", "undefined", "none", "nan"].includes(file)) return true;
    } catch (_) {}

    return false;
  }

  function deThumb(url) {
    const value = clean(url);
    if (invalidImageUrl(value)) return "";
    const normalizedUrl = value.replace(/(\/produto\/\d+\/)t(?=[^/?#]+(?:[?#]|$))/i, "$1");
    return invalidImageUrl(normalizedUrl) ? "" : normalizedUrl;
  }

  function imageFrom(root) {
    if (!root) return "";
    const candidates = Array.from(root.querySelectorAll("img[src], img[data-src]"))
      .map((img) => deThumb(img.currentSrc || img.src || img.getAttribute("src") || img.getAttribute("data-src")))
      .filter((url) => /^https?:\/\//i.test(url) && !invalidImageUrl(url));
    if (!candidates.length) return "";
    const original = candidates.find((url) => /\/produto\/\d+\/(?!t)[^/?#]+/i.test(url));
    return deThumb(original || candidates[0]);
  }

  function money(text) {
    const raw = clean(text);
    if (!raw) return "";
    const match = raw.match(/R\$\s*([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i) ||
      raw.match(/^([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)$/);
    if (!match) return "";
    let value = String(match[1] || "").trim();
    if (value.includes(",")) value = value.replace(/\./g, "");
    else if (/^\d+\.\d{1,2}$/.test(value)) value = value.replace(".", ",");
    else if (/^\d+$/.test(value)) value = `${value},00`;
    return value;
  }

  function pricesIn(text) {
    const out = [];
    for (const match of clean(text).matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/gi)) {
      const parsed = money(`R$ ${match[1]}`);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  function parsePriceBlock(root) {
    if (!root) return { value: "", promotional: "", starting: false };
    const text = clean(root.textContent || "");
    const starting = /a\s+partir\s+de/i.test(text) || Boolean(clean(root.querySelector?.(".apartirDe")?.textContent));
    const crossed = money(root.querySelector?.("s, .line-through, [class*='line-through']")?.textContent || "");
    const values = pricesIn(text);

    if (starting) {
      return { value: "0,00", promotional: "", starting: true };
    }
    if (crossed && values.length) {
      const current = [...values].reverse().find((value) => value !== crossed) || values.at(-1) || "";
      return { value: crossed, promotional: current, starting: false };
    }
    if (values.length >= 2) {
      return { value: values[0], promotional: values.at(-1), starting: false };
    }
    return { value: values[0] || "", promotional: "", starting: false };
  }

  function catalogVisible() {
    return Array.from(document.querySelectorAll(".grupo-prod app-produto")).some(visible);
  }

  function detailShellRoot() {
    const candidates = Array.from(document.querySelectorAll("app-produto-detalhe-container, app-produto-detalhe"));
    return candidates.find(visible) || null;
  }

  function detailRoot() {
    const candidates = Array.from(document.querySelectorAll("app-produto-detalhe"));
    return candidates.find(visible) || null;
  }

  function detailTitle() {
    const root = detailRoot() || detailShellRoot();
    return clean(root?.querySelector(".card-info .card-title, .card-title, app-toolbar h3")?.textContent || "");
  }

  function sameProductTitle(a, b) {
    const left = normalized(a);
    const right = normalized(b);
    if (!left || !right) return true;
    return left === right || left.includes(right) || right.includes(left);
  }

  function bridgeCommand(command, payload = {}) {
    try {
      const root = document.documentElement;
      root.setAttribute("data-hermes-gplus-command", clean(command));
      root.setAttribute("data-hermes-gplus-name", clean(payload.name || ""));
      root.setAttribute("data-hermes-gplus-category", clean(payload.categoryId || ""));
      root.setAttribute("data-hermes-gplus-index", Number.isInteger(payload.indexInCategory) ? String(payload.indexInCategory) : "");
      root.setAttribute("data-hermes-gplus-result", "pending");
      document.dispatchEvent(new Event("HERMES_GPLUS_COMMAND", { bubbles: true }));
      return root.getAttribute("data-hermes-gplus-result") || "";
    } catch (_) {
      return "";
    }
  }

  function dispatchFullClick(element) {
    if (!element) return false;
    try {
      const rect = element.getBoundingClientRect();
      const init = {
        bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1,
        clientX: Math.round(rect.left + Math.max(1, rect.width / 2)),
        clientY: Math.round(rect.top + Math.max(1, rect.height / 2))
      };
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
        try { element.dispatchEvent(new MouseEvent(type, init)); } catch (_) {}
      }
      element.click();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function ensureCatalog() {
    if (catalogVisible()) return true;
    const detail = detailRoot();
    if (!detail) return false;

    const back = Array.from(document.querySelectorAll("app-toolbar button")).find((button) =>
      clean(button.querySelector("mat-icon")?.textContent) === "arrow_back"
    );
    if (back) {
      try { back.click(); } catch (_) {}
      const restored = await waitFor(() => catalogVisible() && !detailShellRoot(), 7000, 100);
      if (restored) return true;
    }

    if (history.length > 1) {
      try { history.back(); } catch (_) {}
      const restored = await waitFor(() => catalogVisible(), 7000, 120);
      if (restored) return true;
    }
    return catalogVisible();
  }

  async function loadAllCatalog() {
    let previousCount = 0;
    let previousHeight = 0;
    let stable = 0;
    for (let round = 0; round < 18 && stable < 3; round += 1) {
      stopCheck();
      const count = document.querySelectorAll(".grupo-prod app-produto").length;
      const height = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      window.scrollTo({ top: height, behavior: "auto" });
      await sleep(130);
      const nextCount = document.querySelectorAll(".grupo-prod app-produto").length;
      const nextHeight = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      if (nextCount === count && count === previousCount && nextHeight === height && height === previousHeight) stable += 1;
      else stable = 0;
      previousCount = nextCount;
      previousHeight = nextHeight;
    }
    window.scrollTo({ top: 0, behavior: "auto" });
    await sleep(100);
  }

  function productName(card) {
    return clean(card?.querySelector(".produto .top h4, .produto h4, h4")?.textContent || "");
  }

  function productDescription(card) {
    return clean(card?.querySelector(".produto .top .desc, .produto .desc, p.desc")?.textContent || "");
  }

  function productUnavailable(card) {
    const block = card?.querySelector(".produto") || card;
    const text = normalized(block?.textContent || "");
    return Boolean(
      block?.classList?.contains("indisponivel") ||
      /\b(?:indisponivel|esgotado|sem estoque)\b/.test(text)
    );
  }

  function extractPreview(card) {
    const priceRoot = card?.querySelector(".bottom .price, .price") || card;
    const parsed = parsePriceBlock(priceRoot);
    return {
      tipo: "Produto",
      nome: productName(card),
      descricao: productDescription(card),
      valor: parsed.value || "0,00",
      valorCusto: "",
      valorPromocional: parsed.promotional,
      imagem: imageFrom(card),
      codigoPDV: "",
      disponibilidade: productUnavailable(card) ? "Visualizacao" : "Delivery",
      startingPrice: parsed.starting,
      groups: []
    };
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") return window.CSS.escape(String(value));
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
  }

  function liveProductCard(product) {
    const selector = product.categoryId
      ? `#${cssEscape(product.categoryId)} app-produto`
      : ".grupo-prod app-produto";
    const cards = Array.from(document.querySelectorAll(selector));
    const exact = cards.filter((card) => productName(card) === product.name);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1 && product.image) {
      const imageMatch = exact.find((card) => deThumb(imageFrom(card)) === deThumb(product.image));
      if (imageMatch) return imageMatch;
    }
    if (Number.isInteger(product.indexInCategory) && cards[product.indexInCategory]) {
      const indexed = cards[product.indexInCategory];
      if (!product.name || productName(indexed) === product.name) return indexed;
    }
    return exact[0] || cards[product.indexInCategory] || null;
  }

  function collectSnapshot() {
    const categories = [];
    const seenSignatures = new Set();
    for (const section of Array.from(document.querySelectorAll(".grupo-prod"))) {
      const name = clean(section.querySelector(":scope > h3, h3")?.textContent || "");
      const categoryId = clean(section.id || "");
      const cards = Array.from(section.querySelectorAll("app-grupo-produto app-produto, :scope > app-produto"));
      if (!cards.length) continue;

      const products = [];
      cards.forEach((card, index) => {
        const preview = extractPreview(card);
        if (!preview.nome) return;
        const signature = `${categoryId}|${preview.nome}|${preview.imagem}|${preview.valor}`;
        if (seenSignatures.has(signature)) return;
        seenSignatures.add(signature);
        products.push({
          ...preview,
          categoryId,
          indexInCategory: index,
          image: preview.imagem
        });
      });
      if (products.length) categories.push({ name: name || "Sem categoria", id: categoryId, products });
    }
    return categories;
  }

  function parseLimits(groupNode, options) {
    const heading = groupNode.querySelector(".heading") || groupNode;
    const source = normalized(heading?.textContent || "");
    const required = /obrigatorio|required/.test(source);
    const hasRadio = Boolean(groupNode.querySelector('input[type="radio"], mat-radio-group'));
    const hasCheckbox = Boolean(groupNode.querySelector('input[type="checkbox"], mat-checkbox'));
    let min = required ? 1 : 0;
    let max = 1;
    let match;

    match = source.match(/escolha\s+(?:de|entre)\s+(\d+)\s+(?:a|e)\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]) };

    match = source.match(/minimo\s+(\d+).*maximo\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]) };

    match = source.match(/escolha\s+no\s+minimo\s+(\d+).*?(?:ate|maximo)\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]) };

    match = source.match(/escolha\s+ate\s+(\d+)/);
    if (match) {
      max = Math.max(1, Number(match[1]));
      return { min: required ? 1 : 0, max };
    }

    match = source.match(/(?:escolha|selecione)\s+(\d+)\s+op/);
    if (match) {
      const count = Math.max(1, Number(match[1]));
      return { min: count, max: count };
    }

    if (/escolha\s+uma\s+opcao/.test(source)) return { min: 1, max: 1 };

    match = source.match(/\b(\d+)\s*\/\s*(\d+)\b/);
    if (match) max = Math.max(1, Number(match[2]));
    else if (hasCheckbox) max = Math.max(1, options.length);
    else if (hasRadio) max = 1;

    min = Math.max(0, Math.min(min, max));
    return { min, max };
  }

  function optionHasQuantityControls(option) {
    if (!option) return false;
    if (option.querySelector(".controls")) return true;
    const icons = Array.from(option.querySelectorAll("mat-icon")).map((icon) => clean(icon.textContent));
    return icons.some((icon) => icon === "add_circle" || icon === "remove_circle");
  }

  function complementType(groupNode, max, options) {
    if (max <= 1) return "Apenas uma opcao";
    const repeatable = options.some(optionHasQuantityControls) || Boolean(groupNode.querySelector(".badge-max"));
    return repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao";
  }

  function complementCalculation(groupNode, groupName) {
    const source = normalized(`${groupName} ${groupNode?.textContent || ""} ${detailRoot()?.textContent || ""}`);
    if (/media\s+(?:dos|de)\s+precos|preco.*media|calculad[oa].*media/.test(source)) return "Media";
    if (/maior\s+preco|mais\s+car[oa]|maior\s+valor/.test(source)) return "Mais cara";
    if (/menor\s+preco|mais\s+barat[oa]|menor\s+valor/.test(source)) return "Mais barato";
    return "Soma";
  }

  function extractOption(option) {
    const info = option.querySelector(".info") || option;
    const name = clean(info.querySelector(":scope > p.mobile, p.mobile")?.textContent || "");
    if (!name) return null;

    const paragraphs = Array.from(info.querySelectorAll(":scope > p.item, p.item"));
    const priceNode = paragraphs.find((p) => /R\$/i.test(clean(p.textContent))) ||
      Array.from(info.querySelectorAll("p, span")).find((node) => /R\$/i.test(clean(node.textContent)));
    const description = clean(paragraphs.find((p) => {
      const text = clean(p.textContent);
      return text && !/R\$/i.test(text) && text !== name && !/^\d+$/.test(text);
    })?.textContent || "");

    return {
      tipo: "Opcao",
      nome: name,
      descricao: description,
      valor: money(priceNode?.textContent || "") || "0,00",
      valorCusto: "",
      valorPromocional: "",
      imagem: imageFrom(option),
      codigoPDV: "",
      disponibilidade: "Delivery"
    };
  }

  function extractGroups(root) {
    const groups = [];
    const nodes = Array.from(root?.querySelectorAll(
      "app-complementos .categoria, app-categorias-combo .categoria"
    ) || []);
    const seen = new Set();

    for (const node of nodes) {
      const name = clean(node.querySelector(".heading .info h4, .heading h4, h4")?.textContent || "");
      if (!name) continue;
      const optionNodes = Array.from(node.querySelectorAll(".content .complemento"));
      const options = optionNodes.map(extractOption).filter((option) => option?.nome);
      if (!options.length) continue;

      const key = `${clean(node.id)}|${name}|${options.map((o) => o.nome).join("|")}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const { min, max } = parseLimits(node, options);
      groups.push({
        tipo: "Complemento",
        nome: name,
        descricao: "",
        valor: "",
        valorCusto: "",
        valorPromocional: "",
        imagem: "",
        codigoPDV: "",
        disponibilidade: "",
        tipoComplemento: complementType(node, max, optionNodes),
        qtdeMinima: String(min),
        qtdeMaxima: String(max),
        calculoComplementos: complementCalculation(node, name),
        reaproveitar: "Nao",
        options
      });
    }
    return groups;
  }

  function extractDetail(preview) {
    const root = detailRoot();
    if (!root) return preview;
    const title = clean(root.querySelector(".card-info .card-title, .card-title")?.textContent || preview.nome);
    const description = clean(root.querySelector(".card-info .desc, .desc")?.textContent || preview.descricao);
    const priceRoot = root.querySelector(".card-info .price, .price");
    const parsed = parsePriceBlock(priceRoot);
    const groups = extractGroups(root);

    return {
      ...preview,
      nome: title || preview.nome,
      descricao: description,
      valor: parsed.value || preview.valor || "0,00",
      valorPromocional: parsed.promotional || preview.valorPromocional || "",
      imagem: imageFrom(root.querySelector("#image-container")) || preview.imagem,
      groups
    };
  }

  async function closeDetail(expectedName) {
    const before = detailShellRoot();

    // Primeiro tenta o clique no mundo principal, onde os handlers do Angular vivem.
    bridgeCommand("back", { name: expectedName });
    let restored = await waitFor(() => catalogVisible() && !detailShellRoot(), 3500, 80);
    if (restored) return true;

    const back = Array.from(document.querySelectorAll("app-toolbar button")).find((button) =>
      clean(button.querySelector("mat-icon")?.textContent) === "arrow_back"
    );
    if (back) {
      dispatchFullClick(back);
      restored = await waitFor(() => catalogVisible() && !detailShellRoot(), 3500, 80);
      if (restored) return true;
    }

    if (before && history.length > 1) {
      try { history.back(); } catch (_) {}
      restored = await waitFor(() => catalogVisible() && (!detailShellRoot() || !sameProductTitle(detailTitle(), expectedName)), 5500, 100);
      if (restored) return true;
    }
    return catalogVisible();
  }

  function detailHydrationSnapshot(root = detailRoot()) {
    if (!root) return null;
    const groupCount = root.querySelectorAll("app-complementos .categoria, app-categorias-combo .categoria").length;
    const optionCount = root.querySelectorAll("app-complementos .complemento, app-categorias-combo .complemento").length;
    const ghostCount = root.querySelectorAll("app-complementos-ghost, .ghost-text, [class*='skeleton'], [class*='loading']").length;
    const complementHosts = root.querySelectorAll("app-complementos, app-categorias-combo").length;
    const textLength = clean(root.textContent || "").length;
    return {
      groupCount,
      optionCount,
      ghostCount,
      complementHosts,
      textLength,
      signature: `${detailTitle()}|${groupCount}|${optionCount}|${ghostCount}|${complementHosts}|${textLength}`
    };
  }

  async function waitForStableDetail(expectedName, timeout = 10000) {
    const shell = await waitFor(() => {
      const root = detailShellRoot();
      if (!root) return null;
      const title = detailTitle();
      if (expectedName && title && !sameProductTitle(title, expectedName)) return null;
      return root;
    }, timeout, 75);
    if (!shell) return null;

    const opened = await waitFor(() => {
      const root = detailRoot();
      if (!root) return null;
      const title = detailTitle();
      if (expectedName && title && !sameProductTitle(title, expectedName)) return null;
      return root;
    }, Math.min(8000, timeout), 75);
    if (!opened) return null;

    // O shell do detalhe aparece antes de o Angular terminar os modifiers.
    // Exige estabilidade real por várias leituras e nunca aceita skeleton/ghost ativo.
    const started = Date.now();
    let previousSignature = "";
    let stableReads = 0;
    while ((Date.now() - started) < timeout) {
      stopCheck();
      const root = detailRoot();
      if (!root) return null;
      const title = detailTitle();
      if (expectedName && title && !sameProductTitle(title, expectedName)) {
        stableReads = 0;
        previousSignature = "";
        await sleep(120);
        continue;
      }

      const snapshot = detailHydrationSnapshot(root);
      if (snapshot && snapshot.signature === previousSignature && snapshot.ghostCount === 0) stableReads += 1;
      else stableReads = 0;
      previousSignature = snapshot?.signature || "";

      // 4 leituras estáveis (~600 ms) + pelo menos 900 ms desde a abertura.
      if (stableReads >= 4 && (Date.now() - started) >= 900) return root;
      await sleep(150);
    }
    return detailRoot();
  }

  async function confirmDetailAfterEmpty(expectedName, preview, extraWait = 1800) {
    const started = Date.now();
    let best = extractDetail(preview);
    let previousSignature = "";
    let stableEmptyReads = 0;

    while ((Date.now() - started) < extraWait) {
      stopCheck();
      const root = detailRoot();
      if (!root) break;
      const title = detailTitle();
      if (expectedName && title && !sameProductTitle(title, expectedName)) break;

      const current = extractDetail(preview);
      if ((current.groups?.length || 0) > (best.groups?.length || 0)) best = current;
      if (best.groups?.length) return best;

      const snapshot = detailHydrationSnapshot(root);
      if (snapshot && snapshot.ghostCount === 0 && snapshot.signature === previousSignature) stableEmptyReads += 1;
      else stableEmptyReads = 0;
      previousSignature = snapshot?.signature || "";

      // Mesmo vazio, dá uma janela mínima para requests tardios antes de confirmar.
      if (stableEmptyReads >= 5 && (Date.now() - started) >= 1200) break;
      await sleep(180);
    }
    return best;
  }

  async function openDetailAttempt(product, preview, attempt) {
    const card = liveProductCard(product);
    if (!card) return { detail: null, card: null, method: "missing-card" };

    try { card.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    await sleep(attempt > 1 ? 160 : 80);

    const useBridgeFirst = attempt % 2 === 1;
    const openByBridge = () => bridgeCommand("open", {
      name: preview.nome,
      categoryId: product.categoryId,
      indexInCategory: product.indexInCategory
    });
    const openByDom = () => dispatchFullClick(card.querySelector(".produto") || card);

    if (useBridgeFirst) openByBridge();
    else openByDom();

    let detail = await waitForStableDetail(preview.nome, attempt > 1 ? 9000 : 6500);
    if (!detail) {
      if (useBridgeFirst) openByDom();
      else openByBridge();
      detail = await waitForStableDetail(preview.nome, 9000);
    }
    return { detail, card, method: useBridgeFirst ? "bridge" : "dom" };
  }

  async function openAndExtract(product, current, total, warnings) {
    stopCheck();
    notify(`Gplus ToGO: ${product.name || product.nome}`, current, total);

    const initialCard = liveProductCard(product);
    if (!initialCard) {
      warnings.push({ produto: product.name || product.nome, motivo: "O produto não foi reencontrado no DOM após a navegação; mantidos os dados da listagem." });
      return product;
    }

    const previewData = extractPreview(initialCard);
    const preview = { ...previewData, nome: product.name || product.nome || previewData.nome };
    if (productUnavailable(initialCard)) return preview;

    let best = preview;
    let successfulOpen = false;
    let confirmedEmpty = 0;
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      stopCheck();
      if (attempt > 1) notify(`Gplus ToGO: reconfirmando complementos de ${preview.nome}`, current, total);

      const { detail } = await openDetailAttempt(product, preview, attempt);
      if (!detail) {
        // Se o shell ficou preso após uma abertura parcial, força retorno antes do retry.
        if (detailShellRoot()) await closeDetail(preview.nome);
        await ensureCatalog();
        continue;
      }

      successfulOpen = true;
      let enriched = extractDetail(preview);
      if (!enriched.groups?.length) {
        enriched = await confirmDetailAfterEmpty(preview.nome, preview, attempt === 1 ? 1800 : 2400);
      }

      if ((enriched.groups?.length || 0) > (best.groups?.length || 0)) best = enriched;
      else if (!best.groups?.length) best = enriched;

      const restored = await closeDetail(preview.nome);
      if (!restored) {
        throw new Error(`Gplus ToGO: não consegui voltar ao catálogo depois de ler ${preview.nome}.`);
      }
      await sleep(attempt > 1 ? 140 : 90);

      if (best.groups?.length) return best;
      confirmedEmpty += 1;

      // Um detalhe vazio não é aceito na primeira leitura. A segunda abertura usa
      // método de navegação alternado e uma janela de hidratação maior.
      if (attempt < maxAttempts) await ensureCatalog();
    }

    if (!successfulOpen) {
      warnings.push({ produto: preview.nome, motivo: "A tela de detalhes não abriu após duas tentativas independentes; produto exportado sem complementos." });
    } else if (!best.groups?.length && confirmedEmpty < maxAttempts) {
      warnings.push({ produto: preview.nome, motivo: "O detalhe abriu, mas o estado sem complementos não pôde ser confirmado duas vezes." });
    }
    return best;
  }

  function sanitizeRowImage(row) {
    if (!row || typeof row !== "object") return row;
    if (Object.prototype.hasOwnProperty.call(row, "imagem")) {
      row.imagem = deThumb(row.imagem);
    }
    return row;
  }

  function appendProduct(out, product) {
    if (!product?.nome) return;
    const { groups = [], startingPrice, categoryId, indexInCategory, image, name, ...row } = product;
    if (image && !row.imagem) row.imagem = image;
    if (name && !row.nome) row.nome = name;
    out.push(sanitizeRowImage(row));
    for (const group of groups) {
      const { options = [], ...groupRow } = group;
      out.push(sanitizeRowImage(groupRow));
      for (const option of options) out.push(sanitizeRowImage(option));
    }
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("A página atual não parece ser um cardápio Gplus ToGO.");
    }

    stopCheck();
    notify("Gplus ToGO: preparando catálogo...");
    const ready = await ensureCatalog();
    if (!ready) {
      throw new Error("Gplus ToGO detectado, mas o Hermes não encontrou a lista de produtos. Abra a rota /lista da loja e tente novamente.");
    }

    await loadAllCatalog();
    const categories = collectSnapshot();
    const total = categories.reduce((sum, category) => sum + category.products.length, 0);
    if (!total) {
      throw new Error("Gplus ToGO detectado, mas nenhum produto foi encontrado no catálogo renderizado.");
    }

    notify(`Gplus ToGO: ${categories.length} categorias e ${total} produtos encontrados.`);
    const rows = [];
    const warnings = [];
    let current = 0;

    for (const category of categories) {
      stopCheck();
      rows.push({ tipo: "Categoria", nome: category.name });
      for (const product of category.products) {
        stopCheck();
        current += 1;
        const enriched = await openAndExtract({
          ...product,
          name: product.nome,
          image: product.imagem
        }, current, total, warnings);
        appendProduct(rows, enriched);
      }
    }

    // Última barreira antes do CSV: nenhum valor sentinela de imagem pode sair do scraper.
    for (const row of rows) sanitizeRowImage(row);

    console.log("Hermes Gplus ToGO:", {
      categories: categories.length,
      products: total,
      rows: rows.length,
      warnings: warnings.length
    });

    return {
      dadosBrutos: rows,
      nomeArquivo: `catalogo_gplustogo_${storeSlug()}`,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.GplusToGODebug = {
    platformDetected,
    collectSnapshot,
    parseLimits,
    extractGroups,
    parsePriceBlock,
    deThumb,
    invalidImageUrl,
    detailShellRoot,
    bridgeCommand
  };
})();
