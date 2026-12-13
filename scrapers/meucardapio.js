(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "meucardapio";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    return Utils?.limparSeguro
      ? Utils.limparSeguro(value)
      : String(value ?? "").replace(/\r?\n|\r/g, " ").replace(/\s\s+/g, " ").trim();
  }

  function stopCheck() {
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
        message,
        current,
        total
      });
    } catch (_) {}
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    return element.getClientRects().length > 0;
  }

  async function waitFor(predicate, timeout = 5000, interval = 80) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      stopCheck();
      try {
        const value = predicate();
        if (value) return value;
      } catch (_) {}
      await sleep(interval);
    }
    return null;
  }

  function normalizeTextKey(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function money(text, fallback = "") {
    const raw = clean(text).replace(/\u00a0/g, " ");
    if (!raw) return fallback;

    const explicit = raw.match(/R\$\s*([\d.]+(?:,\d{1,2})?)/i);
    let value = explicit?.[1] || "";
    if (!value) {
      const simple = raw.match(/(?:^|\s)(\d+(?:\.\d{3})*(?:,\d{1,2})|\d+(?:\.\d{1,2})?)(?=\s|$)/);
      value = simple?.[1] || "";
    }
    if (!value) return fallback;

    if (value.includes(",")) {
      value = value.replace(/\./g, "");
      const [intPart, decPart = ""] = value.split(",");
      return `${intPart || "0"},${decPart.padEnd(2, "0").slice(0, 2)}`;
    }

    if (/^\d+\.\d{1,2}$/.test(value)) {
      const [intPart, decPart = ""] = value.split(".");
      return `${intPart},${decPart.padEnd(2, "0").slice(0, 2)}`;
    }

    return `${value},00`;
  }

  function moneyNumber(value) {
    const normalized = money(value, "");
    if (!normalized) return NaN;
    return Number(normalized.replace(/\./g, "").replace(",", "."));
  }

  function priceUnitFromNode(node) {
    if (!node) return "";
    const text = clean(node.innerText || node.textContent);
    if (!text) return "";

    const match = text.match(/\/\s*(kg|quilo(?:grama)?s?|g|gramas?|100\s*g|un(?:idade)?s?|l|litros?|ml)\b/i);
    if (!match) return "";

    const raw = clean(match[1]).replace(/\s+/g, " ");
    if (/^kg$/i.test(raw) || /^quilo/i.test(raw)) return "Kg";
    if (/^100\s*g$/i.test(raw)) return "100g";
    if (/^(?:g|grama)/i.test(raw)) return "g";
    if (/^ml$/i.test(raw)) return "ml";
    if (/^(?:l|litro)/i.test(raw)) return "L";
    if (/^un/i.test(raw)) return "unidade";
    return raw;
  }

  function descriptionWithPriceUnit(description, unit) {
    const base = clean(description);
    const normalizedUnit = clean(unit);
    if (!normalizedUnit) return base;

    const key = normalizeTextKey(base);
    const unitKey = normalizeTextKey(normalizedUnit);
    if (unitKey === "kg" && /(?:preco|valor).*(?:por\s+)?kg|\/\s*kg|por\s+quilo/.test(key)) return base;
    if (unitKey && key.includes(`preco por ${unitKey}`)) return base;

    const note = `Preço informado por ${normalizedUnit}.`;
    return base ? `${base} ${note}` : note;
  }

  function absoluteUrl(value) {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:)/i.test(raw)) return "";
    try {
      return new URL(raw, location.href).href;
    } catch (_) {
      return raw;
    }
  }

  function bestImage(root) {
    if (!root) return "";
    const imgs = Array.from(root.querySelectorAll("img[src], img[data-src], img[srcset]"));
    for (const img of imgs) {
      const url = absoluteUrl(img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src"));
      if (!url) continue;
      if (/logo-meucardapio|favicon|icon-|powered/i.test(url)) continue;
      return url;
    }
    return "";
  }

  function descriptionFrom(node) {
    if (!node) return "";
    let text = node.innerText || node.textContent || "";
    text = String(text).replace(/<br\s*\/?\s*>/gi, " ");
    return clean(text);
  }

  function platformDetected() {
    const host = String(location.hostname || "").toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)meucardapio\.ai$/i.test(host) ||
      document.querySelector('a[href*="meucardapio.ai"]') ||
      (document.querySelector("app-site-produto, app-site-campo-adicional, app-site-card-produto") &&
        document.querySelector(".secaoCategoria .produto .nome-produto")) ||
      (html.includes("fibo.promokit.com.br") && html.includes("app-site-campo-adicional"))
    );
  }

  function categorySections() {
    return Array.from(document.querySelectorAll(".secaoCategoria")).filter((section) =>
      section.querySelector(".produto .nome-produto")
    );
  }

  function categoryName(section) {
    return clean(
      section?.querySelector("h4.categoria")?.textContent ||
      section?.querySelector(".categoria")?.textContent ||
      "Cardápio"
    ) || "Cardápio";
  }

  function productPriceNodes(card) {
    return Array.from(card?.querySelectorAll(".preco") || []).filter((node) => {
      if (node.closest(".preco-atacado-card")) return false;
      return /R\$/i.test(node.textContent || "");
    });
  }

  function listingProduct(card, category, order) {
    const name = clean(card.querySelector(".nome-produto")?.textContent);
    if (!name) return null;

    const priceNodes = productPriceNodes(card);
    const oldNode = priceNodes.find((node) => node.classList.contains("antigo") || node.classList.contains("preco-antigo"));
    const currentNode = priceNodes.find((node) => node !== oldNode && !node.classList.contains("antigo")) || priceNodes[priceNodes.length - 1] || null;
    const currentPrice = money(currentNode?.textContent, "");
    const oldPrice = money(oldNode?.textContent, "");
    const sourceText = clean(card.innerText || card.textContent);

    return {
      category,
      order,
      name,
      description: descriptionFrom(card.querySelector(".descricao")),
      value: oldPrice || currentPrice || "0,00",
      promoValue: oldPrice && currentPrice ? currentPrice : "",
      displayedPrice: currentPrice || oldPrice || "0,00",
      priceUnit: priceUnitFromNode(currentNode || oldNode),
      image: bestImage(card),
      startsAt: /a\s+partir\s+de/i.test(sourceText),
      sourceText,
      card
    };
  }

  function collectProducts() {
    const products = [];
    let order = 0;
    for (const section of categorySections()) {
      const category = categoryName(section);
      for (const card of Array.from(section.querySelectorAll(".produto"))) {
        const product = listingProduct(card, category, order++);
        if (product) products.push(product);
      }
    }
    return products;
  }

  async function stabilizeCatalog() {
    let stable = 0;
    let previous = -1;
    const originalY = window.scrollY;

    for (let cycle = 0; cycle < 10 && stable < 3; cycle += 1) {
      stopCheck();
      const sections = categorySections();
      for (const section of sections) {
        section.scrollIntoView({ block: "center", behavior: "auto" });
        const horizontal = section.querySelector(".produtos_categoria");
        if (horizontal && horizontal.scrollWidth > horizontal.clientWidth + 10) {
          horizontal.scrollLeft = horizontal.scrollWidth;
          await sleep(80);
          horizontal.scrollLeft = 0;
        }
        await sleep(60);
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(180);
      const count = collectProducts().length;
      stable = count === previous ? stable + 1 : 0;
      previous = count;
    }

    window.scrollTo(0, originalY);
    await sleep(100);
  }

  function visibleProductDialog() {
    const dialogs = Array.from(document.querySelectorAll(".dialog-produto, .k-dialog-content")).filter(isVisible);
    return dialogs.find((dialog) => dialog.querySelector("app-site-produto")) || dialogs[0] || null;
  }

  function dialogProductName(dialog) {
    if (!dialog) return "";
    const headings = Array.from(dialog.querySelectorAll("app-site-produto h4"));
    const productHeading = headings.find((heading) => {
      if (heading.closest("app-header-tela, .headerCampo, footer")) return false;
      if (heading.classList.contains("preco") || heading.classList.contains("titulo")) return false;
      const text = clean(heading.textContent);
      return text && !/detalhes\s+do\s+produto/i.test(text);
    });
    return clean(productHeading?.textContent);
  }

  async function closeDialog() {
    const dialog = visibleProductDialog();
    if (!dialog) return true;

    const closeIcon = dialog.querySelector("app-header-tela .fa-times, app-header-tela .fa-close, .fa-times");
    const closeButton = closeIcon?.closest("button") || dialog.querySelector("app-header-tela button");
    if (closeButton) {
      closeButton.click();
      const gone = await waitFor(() => !visibleProductDialog(), 3000, 70);
      if (gone) return true;
    }

    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", bubbles: true }));
    } catch (_) {}
    return Boolean(await waitFor(() => !visibleProductDialog(), 1500, 70));
  }

  function parseRule(groupNode, optionCount) {
    const header = groupNode.querySelector(".headerCampo");
    const text = clean(header?.innerText || header?.textContent || groupNode.textContent);
    const key = normalizeTextKey(text);

    // Alpha 0.8.90: não usar input[required] como evidência de obrigatoriedade.
    // O MeuCardápio pode marcar os radios internos como required mesmo em grupos
    // que a interface apresenta como opcionais. A regra confiável é a marcação
    // explícita do GRUPO (badge/texto OBRIGATÓRIO ou atributo no próprio grupo).
    const requiredMarkers = Array.from(header?.querySelectorAll?.(".badge, [class*='obrig'], [data-required], [aria-required], [title], [aria-label]") || []);
    const explicitRequiredText = requiredMarkers.some((node) => {
      const marker = normalizeTextKey(`${node.textContent || ""} ${node.getAttribute?.("title") || ""} ${node.getAttribute?.("aria-label") || ""}`);
      return /^(obrigatorio|required)$/.test(marker) || /(?:^|\s)(obrigatorio|required)(?:\s|$)/.test(marker);
    });
    const required = explicitRequiredText
      || groupNode.getAttribute?.("data-required") === "true"
      || groupNode.getAttribute?.("aria-required") === "true";

    let min = required ? 1 : 0;
    let max = 1;
    let match;

    match = key.match(/escolha\s+de\s+(\d+)\s+(?:a|ate)\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]), required };

    match = key.match(/escolha\s+entre\s+(\d+)\s+e\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]), required };

    match = key.match(/minim[oa]\s+(?:de\s+)?(\d+).*maxim[oa]\s+(?:de\s+)?(\d+)/);
    if (match) return { min: Number(match[1]), max: Number(match[2]), required };

    match = key.match(/escolha\s+ate\s+(\d+)/);
    if (match) return { min: required ? 1 : 0, max: Number(match[1]), required };

    match = key.match(/escolha\s+(\d+)\s+op/);
    if (match) {
      const count = Number(match[1]);
      // MeuCardápio usa “Escolha N opção(ões)” também em grupos opcionais.
      // Só exigimos N escolhas quando houver evidência real de obrigatoriedade
      // (badge OBRIGATÓRIO / required no controle). Sem isso, N é apenas o teto.
      return { min: required ? count : 0, max: count, required };
    }

    match = key.match(/maxim[oa]\s+(?:de\s+)?(\d+)/);
    if (match) max = Number(match[1]);
    else if (groupNode.querySelector('input[type="checkbox"]')) max = Math.max(1, optionCount);
    else if (groupNode.querySelector(".botoes_mais_menos")) max = Math.max(1, optionCount);

    return { min, max, required };
  }

  function groupName(groupNode) {
    const heading = groupNode.querySelector(".headerCampo h4") || groupNode.querySelector("h4");
    if (!heading) return "Opções";
    const clone = heading.cloneNode(true);
    clone.querySelectorAll(".float-right, .badge, button, i").forEach((node) => node.remove());
    return clean(clone.textContent) || "Opções";
  }

  function explicitOptionPrice(row) {
    if (!row) return "";
    const priceNode = row.querySelector(".preco-extra, .variacao-preco, [class*='preco-extra']");
    if (priceNode && /R\$/i.test(priceNode.textContent || "")) return money(priceNode.textContent, "");

    const candidates = Array.from(row.querySelectorAll("span, small, strong, div"))
      .map((node) => clean(node.textContent))
      .filter((text) => /(?:\+\s*)?R\$\s*[\d.]+(?:,\d{1,2})?/i.test(text));
    const candidate = candidates.find((text) => /^\s*\+?\s*R\$/i.test(text)) || "";
    return candidate ? money(candidate, "") : "";
  }

  function optionFromRow(row) {
    if (!row) return null;
    const name = clean(
      row.querySelector(".nome_opcao")?.textContent ||
      row.querySelector(".variacao-nome")?.textContent ||
      row.querySelector("label")?.textContent
    ).replace(/(?:\+\s*)?R\$\s*[\d.]+(?:,\d{1,2})?/gi, "").trim();
    if (!name) return null;

    const input = row.querySelector("input");
    const disabled = Boolean(input?.disabled || row.matches(".desabilitada, [disabled]") || row.querySelector("[disabled]"));
    const explicitPrice = explicitOptionPrice(row);
    const descriptionNode = row.querySelector(".descricao");

    return {
      name,
      description: descriptionFrom(descriptionNode),
      value: explicitPrice || "0,00",
      explicitPrice: Boolean(explicitPrice),
      image: bestImage(row),
      availability: disabled ? "Visualizacao" : "Delivery"
    };
  }

  function collectOptionRows(groupNode) {
    const rows = [];
    const seenNodes = new Set();

    for (const row of Array.from(groupNode.querySelectorAll(".opcao-linha, .variacao-item"))) {
      if (!seenNodes.has(row)) {
        seenNodes.add(row);
        rows.push(row);
      }
    }

    if (!rows.length) {
      for (const label of Array.from(groupNode.querySelectorAll("label")).filter((node) => node.querySelector(".nome_opcao, input"))) {
        const row = label.closest(".mb-2, .ng-star-inserted, .row") || label;
        if (!seenNodes.has(row)) {
          seenNodes.add(row);
          rows.push(row);
        }
      }
    }

    return rows;
  }

  function inferCalculation(groupNode, name) {
    const key = normalizeTextKey(`${name} ${groupNode.querySelector(".headerCampo")?.textContent || ""}`);
    if (/media\s+dos\s+(?:precos|valores|sabores)|valor\s+medio|preco\s+medio/.test(key)) return "Media";
    if (/maior\s+(?:preco|valor)|mais\s+car[oa]|opcao\s+mais\s+car[oa]/.test(key)) return "Mais cara";
    if (/menor\s+(?:preco|valor)|mais\s+barat[oa]/.test(key)) return "Mais barato";
    return "Soma";
  }

  function parseGroups(dialog) {
    const groups = [];
    const nodes = Array.from(dialog.querySelectorAll("app-site-campo-adicional"));

    for (const groupNode of nodes) {
      const name = groupName(groupNode);
      const optionRows = collectOptionRows(groupNode);
      const options = [];
      const seenOptions = new Set();

      for (const row of optionRows) {
        const option = optionFromRow(row);
        if (!option) continue;
        const signature = `${normalizeTextKey(option.name)}::${option.value}::${option.image}`;
        if (seenOptions.has(signature)) continue;
        seenOptions.add(signature);
        options.push(option);
      }

      if (!options.length) continue;
      const rule = parseRule(groupNode, options.length);
      const hasQuantity = Boolean(groupNode.querySelector(".botoes_mais_menos"));
      const type = rule.max <= 1
        ? "Apenas uma opcao"
        : (hasQuantity ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao");

      groups.push({
        name,
        min: Math.max(0, Number(rule.min) || 0),
        max: Math.max(1, Number(rule.max) || 1),
        type,
        calc: inferCalculation(groupNode, name),
        options
      });
    }

    return groups;
  }

  function parseDialog(dialog, listing) {
    const modalName = dialogProductName(dialog);
    const description = descriptionFrom(
      Array.from(dialog.querySelectorAll("app-site-produto p.descricao, app-site-produto .descricao"))
        .find((node) => !node.closest("app-site-campo-adicional"))
    );

    const priceNodes = Array.from(dialog.querySelectorAll("app-site-produto h4.preco, app-site-produto .preco")).filter((node) =>
      !node.closest("app-site-campo-adicional, footer") && /R\$/i.test(node.textContent || "")
    );
    const oldNode = priceNodes.find((node) => node.classList.contains("antigo") || node.classList.contains("preco-antigo"));
    const currentNode = priceNodes.find((node) => node !== oldNode && !node.classList.contains("antigo")) || priceNodes[priceNodes.length - 1] || null;
    const currentPrice = money(currentNode?.textContent, "");
    const oldPrice = money(oldNode?.textContent, "");

    return {
      name: modalName || listing.name,
      description: description || listing.description,
      value: oldPrice || currentPrice || listing.value,
      promoValue: oldPrice && currentPrice ? currentPrice : listing.promoValue,
      displayedPrice: currentPrice || oldPrice || listing.displayedPrice,
      priceUnit: priceUnitFromNode(currentNode || oldNode) || listing.priceUnit || "",
      image: bestImage(dialog.querySelector("app-site-produto")) || listing.image,
      groups: parseGroups(dialog)
    };
  }

  function choosePriceOrigin(product, detail) {
    if (!product.startsAt || !detail.groups.length) return { zeroBase: false, groups: detail.groups };

    const base = moneyNumber(detail.displayedPrice || product.displayedPrice);
    if (!Number.isFinite(base) || base <= 0) return { zeroBase: false, groups: detail.groups };

    const groups = detail.groups.map((group) => ({ ...group, options: group.options.map((option) => ({ ...option })) }));

    for (const group of groups) {
      const explicit = group.options.filter((option) => option.explicitPrice);
      if (explicit.length < 2) continue;
      const values = explicit.map((option) => moneyNumber(option.value)).filter(Number.isFinite);
      if (values.length < 2) continue;
      const minValue = Math.min(...values);
      if (Math.abs(minValue - base) > 0.011) continue;

      const key = normalizeTextKey(group.name);
      const mandatorySingle = group.min >= 1 && group.max === 1;
      // Em produtos “A partir de”, duas ou mais opções de preço explícito cujo
      // menor valor coincide com o preço exibido provam que este grupo forma
      // o preço do produto. Mesmo que o MeuCardápio não exponha badge no DOM
      // capturado, selecionar uma dessas opções é necessário para precificar.
      const inferredPriceSingle = group.max === 1 && explicit.length >= 2;
      const flavorGroup = group.min >= 1 && group.max > 1 && /sabor|sabores|pizza/.test(key);
      if (!mandatorySingle && !inferredPriceSingle && !flavorGroup) continue;

      if (inferredPriceSingle) group.min = Math.max(1, Number(group.min) || 0);
      if (flavorGroup && group.calc === "Soma") group.calc = "Mais cara";
      return { zeroBase: true, groups, sourceGroup: group.name };
    }

    return { zeroBase: false, groups };
  }

  async function openProduct(product) {
    stopCheck();
    let card = product.card;
    if (!card?.isConnected) {
      const section = categorySections().find((node) => categoryName(node) === product.category);
      const candidates = Array.from(section?.querySelectorAll(".produto") || []).filter((node) =>
        clean(node.querySelector(".nome-produto")?.textContent) === product.name
      );
      card = candidates[0] || null;
    }
    if (!card) return null;

    card.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    await sleep(70);
    card.click();

    const dialog = await waitFor(() => {
      const current = visibleProductDialog();
      if (!current) return null;
      const modalName = dialogProductName(current);
      if (!modalName || normalizeTextKey(modalName) === normalizeTextKey(product.name)) return current;
      return null;
    }, 4500, 80);

    if (!dialog) return null;
    await sleep(100);
    return dialog;
  }

  function appendGroupRows(rows, group) {
    if (!group?.options?.length) return;
    rows.push({
      tipo: "Complemento",
      nome: group.name || "Opções",
      descricao: "",
      valor: "",
      valorCusto: "",
      valorPromocional: "",
      imagem: "",
      codigoPDV: "",
      disponibilidade: "",
      tipoComplemento: group.type,
      qtdeMinima: String(group.min ?? 0),
      qtdeMaxima: String(group.max ?? 1),
      calculoComplementos: group.calc || "Soma",
      reaproveitar: "Nao"
    });

    for (const option of group.options) {
      rows.push({
        tipo: "Opcao",
        nome: option.name,
        descricao: option.description || "",
        valor: option.value || "0,00",
        valorCusto: "",
        valorPromocional: "",
        imagem: option.image || "",
        codigoPDV: "",
        disponibilidade: option.availability || "Delivery"
      });
    }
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

  function storeSlug() {
    const host = String(location.hostname || "").toLowerCase();
    const hostMatch = host.match(/^([^.]+)\.meucardapio\.ai$/);
    if (hostMatch?.[1]) return slug(hostMatch[1]);
    const title = clean(document.querySelector(".nome_empresa")?.textContent || document.querySelector("h1")?.textContent || document.title);
    return slug(title.replace(/\s*-\s*card[aá]pio online.*$/i, "")) || "cardapio";
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("A página atual não parece ser um cardápio MeuCardápio.");
    }

    notify("MeuCardápio: aguardando o catálogo carregar...");
    await waitFor(() => categorySections().length && collectProducts().length, 9000, 120);
    await closeDialog();
    await stabilizeCatalog();

    const products = collectProducts();
    if (!products.length) {
      throw new Error("MeuCardápio detectado, mas nenhum produto foi encontrado no catálogo.");
    }

    const rows = [];
    const warnings = [];
    let currentCategory = "";

    for (let index = 0; index < products.length; index += 1) {
      stopCheck();
      const product = products[index];

      if (product.category !== currentCategory) {
        currentCategory = product.category;
        rows.push({ tipo: "Categoria", nome: currentCategory });
      }

      notify(`MeuCardápio: ${product.category} • ${product.name}`, index + 1, products.length);

      let detail = {
        name: product.name,
        description: product.description,
        value: product.value,
        promoValue: product.promoValue,
        displayedPrice: product.displayedPrice,
        priceUnit: product.priceUnit || "",
        image: product.image,
        groups: []
      };

      const dialog = await openProduct(product);
      if (dialog) {
        try {
          detail = parseDialog(dialog, product);
        } catch (error) {
          console.warn("Hermes MeuCardápio: falha ao interpretar detalhe", product.name, error);
          warnings.push({ produto: product.name, motivo: "O detalhe abriu, mas parte dos complementos não pôde ser interpretada; mantidos os dados visíveis no card." });
        } finally {
          const closed = await closeDialog();
          if (!closed) {
            warnings.push({ produto: product.name, motivo: "O modal de detalhes não fechou normalmente; a extração continuou com os dados já lidos." });
          }
        }
      } else {
        warnings.push({ produto: product.name, motivo: "O detalhe do produto não abriu; exportado com nome, descrição, preço e imagem visíveis no catálogo." });
      }

      const pricing = choosePriceOrigin(product, detail);
      if (pricing.zeroBase) {
        console.log(`Hermes MeuCardápio: preço de ${product.name} materializado pelo grupo ${pricing.sourceGroup}; produto base zerado.`);
      }

      rows.push({
        tipo: "Produto",
        nome: detail.name || product.name,
        descricao: descriptionWithPriceUnit(
          detail.description || product.description || "",
          detail.priceUnit || product.priceUnit || ""
        ),
        valor: pricing.zeroBase ? "0,00" : (detail.value || product.value || "0,00"),
        valorCusto: "",
        valorPromocional: pricing.zeroBase ? "" : (detail.promoValue || product.promoValue || ""),
        imagem: detail.image || product.image || "",
        codigoPDV: "",
        disponibilidade: "Delivery"
      });

      for (const group of pricing.groups) appendGroupRows(rows, group);

      if (dialog?.querySelector(".preco-atacado-card")) {
        warnings.push({ produto: product.name, motivo: "A plataforma exibe regra de preço por atacado/quantidade que não possui coluna equivalente no layout plano; foi preservado o preço unitário principal." });
      }
    }

    await closeDialog();
    window.scrollTo(0, 0);

    console.log("Hermes MeuCardápio:", {
      products: products.length,
      categories: new Set(products.map((item) => item.category)).size,
      rows: rows.length,
      warnings: warnings.length
    });

    return {
      dadosBrutos: rows,
      nomeArquivo: `catalogo_meucardapio_${storeSlug()}`,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.MeuCardapioDebug = {
    platformDetected,
    collectProducts,
    parseGroups,
    parseRule,
    choosePriceOrigin,
    visibleProductDialog
  };
})();
