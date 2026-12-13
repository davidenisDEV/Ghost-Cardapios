(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;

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

  async function waitFor(predicate, timeout = 8000, interval = 100) {
    const started = Date.now();
    let lastError;
    while (Date.now() - started < timeout) {
      checkStop();
      try {
        const value = predicate();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }
    if (lastError) console.debug("Hermes/PedidoSite: última falha durante espera", lastError);
    return null;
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

  function moneyNumber(value) {
    const normalized = money(value, "");
    if (!normalized) return null;
    const number = Number(normalized.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }

  function absoluteUrl(value) {
    const raw = clean(value);
    if (!raw || /^(?:data|blob):/i.test(raw)) return "";
    try {
      return new URL(raw, location.href).href;
    } catch (_) {
      return raw;
    }
  }

  function normalizeImage(value) {
    const url = absoluteUrl(value);
    if (!url) return "";
    // Placeholder padrão da plataforma: não deve virar foto do produto no importável.
    if (/\/static\/media\/comida\.[^/]+\.svg(?:[?#]|$)/i.test(url)) return "";
    return url;
  }

  function backgroundImage(element) {
    if (!element) return "";
    let raw = element.style?.backgroundImage || "";
    if (!raw || raw === "none") {
      try { raw = getComputedStyle(element).backgroundImage || ""; } catch (_) {}
    }
    const match = raw.match(/url\(["']?(.*?)["']?\)/i);
    return normalizeImage(match?.[1] || "");
  }

  function firstBackgroundImage(root) {
    if (!root) return "";
    for (const node of root.querySelectorAll("[style*='background-image'], .MuiCardMedia-root")) {
      const url = backgroundImage(node);
      if (url) return url;
    }
    return "";
  }

  function platformDetected() {
    const host = location.hostname.toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      host.endsWith(".pedidosite.com.br") ||
      host === "pedidosite.com.br" ||
      host.endsWith(".clientefiel.app") ||
      host === "clientefiel.app" ||
      host.endsWith(".entregar.app") ||
      host === "entregar.app" ||
      html.includes("wapi.appclientefiel.com.br/rest/clientefiel/Manifest/")
    );
  }

  function isDetailView() {
    return Boolean(document.querySelector(".nome-produto-detalhe, section[id^='grupo-section-']"));
  }

  function catalogVisible() {
    return Boolean(document.querySelector("#divCatalago [id^='categoria-'], [id^='categoria-'] [id^='produto-']"));
  }

  async function ensureCatalogView() {
    if (catalogVisible()) return true;
    if (!isDetailView()) return false;

    notify("PedidoSite: retornando ao catálogo antes de começar...");
    const back = document.querySelector("button.cabecalho-icone-voltar, .cabecalho-icone-voltar");
    if (back) {
      try { back.click(); } catch (_) {}
    } else {
      try { history.back(); } catch (_) {}
    }

    const catalog = await waitFor(() => catalogVisible(), 9000, 120);
    return Boolean(catalog);
  }

  function storeName() {
    const candidates = [
      document.querySelector("#divCatalago")?.parentElement?.querySelector("h1"),
      ...Array.from(document.querySelectorAll("h1"))
    ].filter(Boolean);
    const visible = candidates.find((node) => clean(node.textContent));
    const title = clean(document.title).replace(/\s*[-–—|]\s*(?:Card[aá]pio|Cardapio).*$/i, "");
    return clean(visible?.textContent) || title || location.hostname.split(".")[0] || "pedidosite";
  }

  function fileName() {
    const base = storeName()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
    return `catalogo_pedidosite_${base || "extraido"}`;
  }

  function directCategoryName(category) {
    if (!category) return "";
    const candidates = Array.from(category.querySelectorAll("span,h2,h3,h4,h5,h6"));
    const header = candidates.find((node) => {
      if (node.closest("[id^='produto-']")) return false;
      return Boolean(clean(node.textContent));
    });
    return clean(header?.textContent) || "Cardápio";
  }

  function cardPriceInfo(root) {
    if (!root) return { value: "", promotional: "" };
    const candidates = Array.from(root.querySelectorAll("span,p,div"))
      .filter((node) => /R\$\s*[\d.,]+/i.test(clean(node.textContent)))
      .filter((node) => !Array.from(node.children || []).some((child) => /R\$\s*[\d.,]+/i.test(clean(child.textContent))));

    const seen = new Set();
    const prices = [];
    for (const node of candidates) {
      const value = money(node.textContent, "");
      if (!value) continue;
      let strike = false;
      try {
        const style = getComputedStyle(node);
        strike = /line-through/i.test(style.textDecorationLine || style.textDecoration || "");
      } catch (_) {}
      const key = `${value}|${strike}`;
      if (seen.has(key)) continue;
      seen.add(key);
      prices.push({ value, strike });
    }

    const oldPrice = prices.find((item) => item.strike)?.value || "";
    const currentPrice = prices.find((item) => !item.strike)?.value || prices[0]?.value || "";
    if (oldPrice && currentPrice && oldPrice !== currentPrice) {
      return { value: oldPrice, promotional: currentPrice };
    }
    return { value: currentPrice || oldPrice, promotional: "" };
  }

  function productPreview(productNode, categoryName) {
    const id = clean(productNode?.id).replace(/^produto-/, "");
    const button = productNode?.querySelector("button") || productNode;
    const nameNode = button?.querySelector(".MuiTypography-h5, h2, h3, h4, h5") || null;
    const descriptionNode = button?.querySelector(".MuiTypography-subtitle2") || null;
    const priceInfo = cardPriceInfo(button);
    const allText = clean(button?.textContent || "");
    const name = clean(nameNode?.textContent);
    const description = clean(descriptionNode?.textContent);
    const value = priceInfo.value || money(allText, "");
    const promotional = priceInfo.promotional || "";
    const isFromPrice = /a\s+partir\s+de/i.test(allText);

    return {
      id,
      category: clean(categoryName) || "Cardápio",
      name,
      description,
      value,
      promotional,
      isFromPrice,
      image: firstBackgroundImage(button || productNode),
      unavailable: /esgotado|indispon[ií]vel/i.test(allText)
    };
  }

  function snapshotCatalog(store) {
    for (const category of document.querySelectorAll("[id^='categoria-']")) {
      const categoryName = directCategoryName(category);
      for (const productNode of category.querySelectorAll("[id^='produto-']")) {
        const preview = productPreview(productNode, categoryName);
        if (!preview.id || !preview.name) continue;
        if (!store.has(preview.id)) store.set(preview.id, preview);
      }
    }
  }

  async function collectCatalogProgressively() {
    const store = new Map();
    const originalY = window.scrollY;
    snapshotCatalog(store);

    let stableRounds = 0;
    let previousCount = store.size;
    let previousHeight = 0;

    for (let round = 0; round < 40 && stableRounds < 3; round += 1) {
      checkStop();
      const height = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      const viewport = Math.max(window.innerHeight || 0, 600);
      const maxY = Math.max(0, height - viewport);
      const nextY = Math.min(maxY, round * Math.max(480, Math.floor(viewport * 0.75)));
      window.scrollTo({ top: nextY, behavior: "auto" });
      await sleep(120);
      snapshotCatalog(store);

      const count = store.size;
      const atBottom = nextY >= maxY - 30;
      if (atBottom && count === previousCount && height === previousHeight) stableRounds += 1;
      else if (atBottom) stableRounds = 0;

      previousCount = count;
      previousHeight = height;
    }

    window.scrollTo({ top: originalY, behavior: "auto" });
    await sleep(80);
    return Array.from(store.values());
  }

  function inferLimits(section, optionCount) {
    const subtitle = clean(section.querySelector(".subtitulo-grupo")?.textContent);
    const title = clean(section.querySelector(".nome-grupo")?.textContent);
    const source = `${subtitle} ${title}`;
    const required = Boolean(section.querySelector(".chip-grupo.obrigatorio")) || /obrigat[oó]rio/i.test(section.textContent || "");
    const radio = Boolean(section.querySelector("input[type='radio']"));
    const quantitative = Boolean(section.querySelector(".adicional-quantitativo, .quantidade-opcao"));
    let min = required ? 1 : 0;
    let max = radio ? 1 : Math.max(1, optionCount || 1);
    let match;

    match = source.match(/(?:escolha\s+)?de\s+(\d+)\s+a\s+(\d+)/i);
    if (match) {
      min = Number(match[1]);
      max = Number(match[2]);
    } else {
      match = source.match(/(?:escolha\s+)?at[eé]\s+(\d+)/i);
      if (match) {
        min = required ? 1 : 0;
        max = Number(match[1]);
      } else {
        match = source.match(/(?:escolha\s+)?(?:exatamente\s+)?(\d+)(?:\s+op(?:ç|c)[oõ]es?)?\b/i);
        if (match && /escolha/i.test(source)) {
          const count = Number(match[1]);
          min = required ? count : 0;
          max = count;
        } else {
          const numbers = source.match(/\d+/g)?.map(Number).filter(Number.isFinite) || [];
          if (numbers.length >= 2) {
            min = numbers[0];
            max = numbers[1];
          }
        }
      }
    }

    if (radio) {
      max = 1;
      if (required) min = 1;
    }

    if (!Number.isFinite(min) || min < 0) min = required ? 1 : 0;
    if (!Number.isFinite(max) || max < 1) max = radio ? 1 : Math.max(1, optionCount || 1);
    if (min > max) min = max;

    return { min, max, required, radio, quantitative };
  }

  function optionImage(option) {
    const img = option.querySelector(".imagem-adicional img, img");
    return normalizeImage(img?.currentSrc || img?.src || img?.getAttribute("src") || "");
  }

  function parseGroup(section) {
    const name = clean(section.querySelector(".nome-grupo")?.textContent) || "Opções";
    const description = clean(section.querySelector(".subtitulo-grupo")?.textContent);
    const optionNodes = Array.from(section.querySelectorAll(".opcao-container[id^='opcao-'], .opcao-container"));
    const options = [];

    for (const option of optionNodes) {
      const optionName = clean(option.querySelector(".nome-adicional")?.textContent);
      if (!optionName) continue;

      // IMPORTANTE: ausência do elemento de preço não significa preço zero.
      // Alguns PedidoSite simplesmente omitem .preco-adicional quando há uma
      // inconsistência cadastral. Mantemos esse estado internamente para que
      // grupos de preço completo (ex.: sabores de pizza) possam ser protegidos.
      const priceNode = option.querySelector(".preco-adicional");
      const parsedPrice = money(priceNode?.textContent, "");
      const priceMissing = !priceNode || !parsedPrice;

      options.push({
        tipo: "Opcao",
        nome: optionName,
        descricao: clean(option.querySelector(".descricao-adicional")?.textContent),
        valor: parsedPrice,
        imagem: optionImage(option),
        disponibilidade: /esgotado|indispon[ií]vel/i.test(option.textContent || "") ? "Visualizacao" : "Delivery",
        _priceMissing: priceMissing
      });
    }

    const limits = inferLimits(section, options.length);
    const normalizedName = normalizeKey(name);
    const isFlavor = /\bsabor(?:es)?\b/.test(normalizedName);
    const hasFullPriceOptions = options.some((option) => (moneyNumber(option.valor) || 0) > 0);

    return {
      tipo: "Complemento",
      nome: name,
      descricao: description,
      tipoComplemento: limits.radio || limits.max <= 1
        ? "Apenas uma opcao"
        : (limits.quantitative ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
      qtdeMinima: String(limits.min),
      qtdeMaxima: String(limits.max),
      calculoComplementos: isFlavor && hasFullPriceOptions ? "Mais cara" : "Soma",
      reaproveitar: "Nao",
      isFlavor,
      hasFullPriceOptions,
      options
    };
  }

  function parseDetail(preview) {
    const name = clean(document.querySelector(".nome-produto-detalhe")?.textContent) || preview.name;
    const description = clean(document.querySelector(".descricao-produto-detalhe")?.textContent) || preview.description;
    const detailImage = document.querySelector(".midia-produto img, .midia-produto video[poster]");
    const image = normalizeImage(
      detailImage?.currentSrc || detailImage?.src || detailImage?.poster || detailImage?.getAttribute("src") || detailImage?.getAttribute("poster") || ""
    ) || preview.image;
    const groups = Array.from(document.querySelectorAll("section[id^='grupo-section-']"))
      .map(parseGroup)
      .filter((group) => group.options.length);

    const previewValue = moneyNumber(preview.value) || 0;
    const hasPricedFlavor = groups.some((group) => group.isFlavor && group.hasFullPriceOptions);
    const hasFullPriceChoice = groups.some((group) => {
      const positive = (group.options || [])
        .map((option) => moneyNumber(option.valor))
        .filter((value) => Number.isFinite(value) && value > 0);
      if (!positive.length) return false;
      if (previewValue <= 0) return group.isFlavor;
      // Em PedidoSite, pizzas de preço variável costumam repetir o preço completo
      // em cada sabor. Já combos podem exibir apenas acréscimos. Comparar a escala
      // evita apagar o preço-base de um combo só porque existe um adicional pago.
      const minimum = Math.min(...positive);
      return (group.isFlavor || preview.isFromPrice) && minimum >= previewValue * 0.65;
    });
    const variablePricing = (previewValue <= 0 && hasPricedFlavor) || hasFullPriceChoice;
    const warnings = [];

    for (const group of groups) {
      const protectsFullPrice = group.calculoComplementos === "Mais cara" && group.hasFullPriceOptions;

      if (protectsFullPrice) {
        const kept = [];
        for (const option of group.options || []) {
          if (option._priceMissing) {
            warnings.push({
              produto: name,
              complemento: group.nome,
              opcao: option.nome,
              motivo: "Preço não encontrado no site; opção não exportada para evitar valor R$ 0,00 incorreto."
            });
            continue;
          }
          kept.push(option);
        }
        group.options = kept;
      }

      // Fora da proteção de preço completo, o comportamento legado é mantido:
      // opção sem preço aparente equivale a adicional sem acréscimo. Já um
      // R$ 0,00 explícito continua sendo exportado normalmente em qualquer grupo.
      for (const option of group.options || []) {
        if (!option.valor) option.valor = "0,00";
        delete option._priceMissing;
      }
    }

    return {
      tipo: "Produto",
      nome: name,
      descricao: description,
      valor: variablePricing ? "0,00" : (preview.value || "0,00"),
      valorPromocional: variablePricing ? "" : (preview.promotional || ""),
      imagem: image,
      disponibilidade: preview.unavailable ? "Visualizacao" : "Delivery",
      groups: groups.filter((group) => group.options.length),
      warnings
    };
  }

  function findCatalogProduct(id) {
    return document.querySelector(`#produto-${CSS.escape(String(id))}`);
  }

  async function openProduct(preview) {
    checkStop();
    const productNode = findCatalogProduct(preview.id);
    if (!productNode) return false;
    const button = productNode.querySelector("button") || productNode;
    button.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    await sleep(90);
    try { button.click(); } catch (_) { return false; }

    const opened = await waitFor(() => {
      const title = clean(document.querySelector(".nome-produto-detalhe")?.textContent);
      if (!title) return null;
      if (preview.name && normalizeKey(title) !== normalizeKey(preview.name)) return null;
      return true;
    }, 8000, 100);

    if (!opened) return false;
    await sleep(160);
    return true;
  }

  async function backToCatalog(preview) {
    checkStop();
    const back = document.querySelector("button.cabecalho-icone-voltar, .cabecalho-icone-voltar");
    if (back) {
      try { back.click(); } catch (_) {}
    } else {
      try { history.back(); } catch (_) {}
    }

    const restored = await waitFor(() => {
      const node = findCatalogProduct(preview.id);
      return node && catalogVisible() ? node : null;
    }, 9000, 110);

    if (!restored && isDetailView()) {
      try { history.back(); } catch (_) {}
      await waitFor(() => catalogVisible(), 6000, 120);
    }

    await sleep(100);
    return catalogVisible();
  }

  async function readProduct(preview, index, total) {
    notify(`PedidoSite: ${preview.name}`, index + 1, total);
    if (preview.unavailable) {
      return {
        tipo: "Produto",
        nome: preview.name,
        descricao: preview.description,
        valor: preview.value || "0,00",
        valorPromocional: preview.promotional || "",
        imagem: preview.image,
        disponibilidade: "Visualizacao",
        groups: []
      };
    }

    const opened = await openProduct(preview);
    if (!opened) {
      console.warn("Hermes/PedidoSite: produto não abriu; usando dados do catálogo", preview.id, preview.name);
      return {
        tipo: "Produto",
        nome: preview.name,
        descricao: preview.description,
        valor: preview.value || "0,00",
        valorPromocional: preview.promotional || "",
        imagem: preview.image,
        disponibilidade: "Delivery",
        groups: []
      };
    }

    const detail = parseDetail(preview);
    const returned = await backToCatalog(preview);
    if (!returned) {
      throw new Error(`Não consegui voltar ao catálogo depois de ler: ${preview.name}`);
    }
    return detail;
  }

  function rowsFromProducts(previews, details) {
    const rows = [];
    let currentCategory = "";

    for (let index = 0; index < previews.length; index += 1) {
      const preview = previews[index];
      const detail = details[index];
      if (!preview?.name || !detail?.nome) continue;

      const category = clean(preview.category) || "Cardápio";
      if (category !== currentCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        currentCategory = category;
      }

      rows.push({
        tipo: "Produto",
        nome: detail.nome,
        descricao: detail.descricao,
        valor: detail.valor,
        valorPromocional: detail.valorPromocional || "",
        imagem: detail.imagem,
        disponibilidade: detail.disponibilidade || "Delivery"
      });

      for (const group of detail.groups || []) {
        rows.push({
          tipo: "Complemento",
          nome: group.nome,
          descricao: group.descricao,
          tipoComplemento: group.tipoComplemento,
          qtdeMinima: group.qtdeMinima,
          qtdeMaxima: group.qtdeMaxima,
          calculoComplementos: group.calculoComplementos,
          reaproveitar: "Nao"
        });
        for (const option of group.options || []) rows.push(option);
      }
    }

    return rows;
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Abra uma loja do PedidoSite / ClienteFiel antes de iniciar a extração.");
    }

    const ready = await ensureCatalogView();
    if (!ready) {
      throw new Error("Não encontrei o catálogo do PedidoSite nesta página.");
    }

    notify("PedidoSite: mapeando categorias e produtos...");
    const previews = await collectCatalogProgressively();
    if (!previews.length) throw new Error("Nenhum produto foi encontrado no catálogo do PedidoSite.");

    // Volta ao topo para reduzir recriações de DOM antes de começar o ciclo de detalhes.
    window.scrollTo({ top: 0, behavior: "auto" });
    await sleep(100);

    const details = [];
    for (let index = 0; index < previews.length; index += 1) {
      checkStop();
      details.push(await readProduct(previews[index], index, previews.length));
    }

    const rows = rowsFromProducts(previews, details);
    const warnings = details.flatMap((detail) => Array.isArray(detail?.warnings) ? detail.warnings : []);

    if (warnings.length) {
      const plural = warnings.length === 1 ? "opção sem preço foi ignorada" : "opções sem preço foram ignoradas";
      notify(`PedidoSite: concluído com ${previews.length} produtos • ${warnings.length} ${plural}.`, previews.length, previews.length);
      console.warn("Hermes/PedidoSite: opções não exportadas por preço ausente", warnings);
    } else {
      notify(`PedidoSite: concluído com ${previews.length} produtos.`, previews.length, previews.length);
    }

    return { nomeArquivo: fileName(), dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.pedidosite = { extract };
})();
