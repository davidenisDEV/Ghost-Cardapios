(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "bigd";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value);
    return String(value == null ? "" : value).replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
  }

  function normalized(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração BigD cancelada pelo usuário.");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração BigD cancelada pelo usuário."));
      setTimeout(() => window.__CARDAPIO_STOP__
        ? reject(new Error("Extração BigD cancelada pelo usuário."))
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

  async function waitFor(predicate, timeout = 2500, interval = 60) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      stopCheck();
      try {
        const result = predicate();
        if (result) return result;
      } catch (_) {}
      await sleep(interval);
    }
    return null;
  }

  function visible(element) {
    if (!element || !element.isConnected) return false;
    try {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
    } catch (_) {}
    return true;
  }

  function platformDetected() {
    const host = String(location.hostname || "").toLowerCase();
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)bigd\.im$/i.test(host) ||
      (document.querySelector(".area-produtos .produto-wrapper .produto-card") &&
        document.querySelector('#menuNavegacao [id^="categoria"], .menu-navegacao [id^="categoria"]') &&
        (document.querySelector('a[href*="bigdim.com.br"]') || html.includes("storage.bigdim.com.br")))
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
    const title = clean(document.title || "").replace(/\s+[|\-–—]\s+.*$/i, "");
    return title || clean(document.querySelector(".dados-empresa h1, .dados-empresa h2")?.textContent) || "BigD";
  }

  function storeSlug() {
    const parts = String(location.pathname || "").split("/").filter(Boolean);
    const wappIndex = parts.findIndex((part) => normalized(part) === "wapp");
    const tenant = wappIndex >= 0 ? parts[wappIndex + 1] : "";
    return slug(tenant || restaurantName()) || "loja";
  }

  function money(value, fallback = "") {
    const text = clean(value).replace(/\u00a0/g, " ");
    if (!text) return fallback;
    const match = text.match(/-?\d[\d.,]*/);
    if (!match) return fallback;
    let token = match[0];

    const comma = token.lastIndexOf(",");
    const dot = token.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      if (comma > dot) token = token.replace(/\./g, "").replace(",", ".");
      else token = token.replace(/,/g, "");
    } else if (comma >= 0) {
      token = token.replace(/\./g, "").replace(",", ".");
    } else if (dot >= 0) {
      const decimals = token.length - dot - 1;
      if (decimals === 3 && /^-?\d{1,3}(?:\.\d{3})+$/.test(token)) token = token.replace(/\./g, "");
    }

    const number = Number(token);
    return Number.isFinite(number) ? number.toFixed(2).replace(".", ",") : fallback;
  }

  function numberFromMoney(value) {
    const parsed = money(value, "");
    if (!parsed) return null;
    const number = Number(parsed.replace(".", "").replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }

  function priceInfo(root) {
    const text = clean(root?.textContent || root || "");
    const starting = /a\s+partir\s+de/i.test(text);
    const values = Array.from(text.matchAll(/R\$\s*(-?\d[\d.,]*)/gi))
      .map((match) => money(match[1], ""))
      .filter(Boolean);

    if (starting) return { value: "0,00", promotional: "", starting: true, fromValue: values[0] || "" };

    const crossed = money(root?.querySelector?.("s, del, .text-strike, [class*='strike'], [class*='riscado']")?.textContent || "", "");
    if (crossed && values.length) {
      const current = [...values].reverse().find((value) => value !== crossed) || values.at(-1) || "";
      return { value: crossed, promotional: current, starting: false, fromValue: "" };
    }

    if (values.length >= 2) return { value: values[0], promotional: values.at(-1), starting: false, fromValue: "" };
    return { value: values[0] || money(text, ""), promotional: "", starting: false, fromValue: "" };
  }

  function absoluteUrl(value) {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:)/i.test(raw)) return raw;
    try { return new URL(raw, location.href).href; } catch (_) { return raw; }
  }

  function backgroundUrl(element) {
    if (!element) return "";
    let value = clean(element.style?.backgroundImage || "");
    if (!value || value === "none") {
      try { value = clean(getComputedStyle(element).backgroundImage || ""); } catch (_) {}
    }
    const match = value.match(/url\((['"]?)(.*?)\1\)/i);
    return absoluteUrl(match?.[2] || "");
  }

  function imageFrom(root) {
    if (!root) return "";
    const img = root.querySelector?.("img[src], img[data-src]");
    const src = absoluteUrl(img?.currentSrc || img?.getAttribute?.("src") || img?.getAttribute?.("data-src") || "");
    if (src && !/sacola-vazia|placeholder/i.test(src)) return src;

    for (const node of root.querySelectorAll?.('[style*="background-image"], .produto-imagem') || []) {
      const url = backgroundUrl(node);
      if (url && !/placeholder/i.test(url)) return url;
    }
    return "";
  }

  function productTitle(card) {
    return clean(card?.querySelector(".produto-titulo")?.textContent || "");
  }

  function textWithBreaks(node) {
    if (node == null) return "";
    if (typeof node === "string") return clean(node);
    try {
      const clone = node.cloneNode(true);
      clone.querySelectorAll?.("br").forEach((br) => br.replaceWith(document.createTextNode(" ")));
      clone.querySelectorAll?.("script, style").forEach((el) => el.remove());
      return clean(clone.textContent || "");
    } catch (_) {
      return clean(node.textContent || "");
    }
  }

  function productDescription(card) {
    return textWithBreaks(card?.querySelector(".produto-texto"));
  }

  function productKey(categoryId, index) {
    const cat = clean(categoryId).replace(/\D+/g, "").slice(-10) || "0";
    return `BD-${cat}-${Number(index) + 1}`;
  }

  function parseProductCard(card, category, index) {
    const price = priceInfo(card.querySelector(".produto-preco") || card);
    return {
      tipo: "Produto",
      nome: productTitle(card),
      descricao: productDescription(card),
      valor: price.value || "0,00",
      valorCusto: "",
      valorPromocional: price.promotional,
      imagem: imageFrom(card),
      codigoPDV: productKey(category.id, index),
      disponibilidade: "Delivery",
      categoryId: category.id,
      indexInCategory: index,
      startingPrice: price.starting,
      displayedFromValue: price.fromValue,
      groups: []
    };
  }

  function collectCatalog() {
    const categories = [];
    const area = document.querySelector(".area-produtos") || document;
    const sections = Array.from(area.querySelectorAll(":scope > .row, .area-produtos > .row"));
    const seen = new Set();

    for (const section of sections) {
      const heading = section.querySelector('[id^="categoria"]');
      const name = clean(heading?.querySelector(".text-h5, span")?.textContent || heading?.textContent || "");
      const id = clean(heading?.id || "").replace(/^categoria/i, "") || slug(name);
      const cards = Array.from(section.querySelectorAll(".produto-wrapper .produto-card"));
      if (!name || !cards.length) continue;

      const products = [];
      cards.forEach((card, index) => {
        const product = parseProductCard(card, { id, name }, index);
        if (!product.nome) return;
        const signature = `${id}|${product.nome}|${product.codigoPDV}`;
        if (seen.has(signature)) return;
        seen.add(signature);
        products.push(product);
      });
      if (products.length) categories.push({ id, name, products });
    }

    return categories;
  }

  function dialogRoot() {
    const direct = document.getElementById("produtoDlg");
    if (direct && visible(direct.querySelector(".q-dialog__inner") || direct)) return direct;
    return Array.from(document.querySelectorAll(".q-dialog")).find((dialog) =>
      visible(dialog.querySelector(".q-dialog__inner") || dialog) && dialog.querySelector(".produto-dlg-adicionais, .produto-dlg-titulo")
    ) || null;
  }

  function dialogTitle(root = dialogRoot()) {
    return clean(root?.querySelector(".produto-dlg-titulo .text-h6, .produto-dlg-titulo")?.textContent || "");
  }

  function sameTitle(left, right) {
    const a = normalized(left);
    const b = normalized(right);
    if (!a || !b) return true;
    return a === b || a.includes(b) || b.includes(a);
  }

  function dispatchClick(element) {
    if (!element) return false;
    try {
      element.scrollIntoView({ behavior: "auto", block: "center" });
      const rect = element.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        button: 0,
        clientX: rect.left + Math.max(1, rect.width / 2),
        clientY: rect.top + Math.max(1, rect.height / 2)
      };
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        try { element.dispatchEvent(new MouseEvent(type, init)); } catch (_) {}
      }
      return true;
    } catch (_) {
      try { element.click(); return true; } catch (_) { return false; }
    }
  }

  function liveCard(product) {
    const allSections = Array.from(document.querySelectorAll(".area-produtos > .row"));
    const section = allSections.find((node) => {
      const heading = node.querySelector('[id^="categoria"]');
      const id = clean(heading?.id || "").replace(/^categoria/i, "") || slug(clean(heading?.textContent || ""));
      return id === product.categoryId;
    });
    const cards = Array.from((section || document).querySelectorAll(".produto-wrapper .produto-card"));
    const indexed = cards[product.indexInCategory];
    if (indexed && sameTitle(productTitle(indexed), product.nome)) return indexed;
    return cards.find((card) => normalized(productTitle(card)) === normalized(product.nome)) || indexed || null;
  }

  async function closeDetail() {
    const root = dialogRoot();
    if (!root) return true;
    const close = root.querySelector(".produto-dlg-titulo button, button[aria-label='Fechar'], button[title='Fechar']") ||
      Array.from(root.querySelectorAll("button")).find((button) => /times-circle|close|cancel/i.test(clean(button.querySelector("i")?.className || button.textContent || "")));
    if (close) dispatchClick(close);
    let gone = await waitFor(() => !dialogRoot(), 1400, 50);
    if (gone) return true;

    const backdrop = root.querySelector(".q-dialog__backdrop");
    if (backdrop) dispatchClick(backdrop);
    gone = await waitFor(() => !dialogRoot(), 800, 50);
    if (gone) return true;

    try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true })); } catch (_) {}
    await sleep(100);
    return !dialogRoot();
  }

  function optionControls(root) {
    if (!root) return [];
    const nodes = Array.from(root.querySelectorAll(
      "label.q-radio, label.q-checkbox, .q-radio, .q-checkbox, [role='radio'], [role='checkbox'], input[type='radio'], input[type='checkbox']"
    )).filter((node) => {
      if (node.matches("input") && node.closest(".q-radio, .q-checkbox, label")) return false;
      return true;
    });

    const unique = [];
    for (const node of nodes) {
      if (unique.some((parent) => parent === node || parent.contains(node))) continue;
      unique.push(node);
    }
    return unique;
  }

  function quantityOptionRows(root) {
    if (!root) return [];
    const candidates = Array.from(root.querySelectorAll(".q-item, .row, [class*='opcao'], [class*='option'], [class*='adicional'], [class*='item']"));
    const matched = candidates.filter((node) => {
      if (!textWithBreaks(node)) return false;
      const icons = normalized(Array.from(node.querySelectorAll("i, .material-icons")).map((icon) => clean(icon.textContent || icon.className)).join(" "));
      const buttons = node.querySelectorAll("button").length;
      return /\b(?:add|plus|remove|minus)\b|fa-plus|fa-minus/.test(icons) || buttons >= 2;
    });

    return matched.filter((node) => !matched.some((other) => other !== node && node.contains(other)));
  }

  function ignoredAdditionNode(node) {
    if (!node) return true;
    if (node.closest?.(".produto-rodape, .produto-dlg-imagem-wrapper, .compartilhar-wrapper")) return true;
    if (node.matches?.("textarea, input[type='text'], input[type='number']")) return true;
    if (node.querySelector?.("textarea") && !node.querySelector?.("input[type='radio'], input[type='checkbox'], .q-radio, .q-checkbox")) return true;
    const text = normalized(textWithBreaks(node));
    if (!text) return true;
    return /^(alguma observacao|observacao|observacoes|compartilhar|adicionar)$/.test(text);
  }

  function controlCount(node) {
    if (!node) return 0;
    const wrappers = [];
    const selector = ".q-radio, .q-checkbox, [role='radio'], [role='checkbox']";
    if (node.matches?.(selector)) wrappers.push(node);
    for (const candidate of node.querySelectorAll?.(selector) || []) {
      if (wrappers.some((parent) => parent === candidate || parent.contains(candidate))) continue;
      wrappers.push(candidate);
    }
    const standalone = Array.from(node.querySelectorAll?.("input[type='radio'], input[type='checkbox']") || [])
      .filter((input) => !input.closest(selector));
    return wrappers.length + standalone.length;
  }

  function nodeHasQuantityActions(node) {
    if (!node) return false;
    const icons = normalized(Array.from(node.querySelectorAll?.("i, .material-icons") || []).map((icon) => clean(icon.textContent || icon.className)).join(" "));
    const buttons = node.querySelectorAll?.("button")?.length || 0;
    return /\b(?:add|plus|remove|minus)\b|fa-plus|fa-minus/.test(icons) || buttons >= 2;
  }

  function genericOptionRows(root) {
    if (!root) return [];
    const selector = [
      ".q-item", "label", "li", "button", ".row", "[class*='opcao']", "[class*='option']",
      "[class*='adicional']", "[class*='sabor']", "[class*='variacao']", "[class*='complement']"
    ].join(",");
    const candidates = Array.from(root.querySelectorAll(selector)).filter((node) => {
      if (ignoredAdditionNode(node)) return false;
      const text = textWithBreaks(node);
      if (!text || text.length > 700 || !/[A-Za-zÀ-ÿ]/.test(text)) return false;

      const controls = controlCount(node);
      if (controls > 1) return false;
      const hasOwnControl = controls === 1 || node.matches?.(".q-radio, .q-checkbox, [role='radio'], [role='checkbox']");
      const hasPrice = /R\$\s*-?\d/i.test(text);
      const hasQuantity = nodeHasQuantityActions(node);
      const classHint = /(?:opcao|option|adicional|sabor|variacao|complement)/i.test(String(node.className || ""));

      if (hasOwnControl) return true;
      if (hasQuantity && (hasPrice || classHint)) return true;
      if (hasPrice && (classHint || node.matches?.(".q-item, label, button, li, .row"))) return true;
      return false;
    });

    return candidates.filter((node) => {
      // Prefere a linha completa da opção quando um radio/checkbox está dentro
      // dela, mas evita capturar o contêiner inteiro do grupo.
      const richerAncestor = candidates.find((other) =>
        other !== node && other.contains(node) && controlCount(other) <= 1 && textWithBreaks(other).length > textWithBreaks(node).length
      );
      if (richerAncestor) return false;

      const richerChild = candidates.find((other) =>
        other !== node && node.contains(other) && controlCount(node) === 0 && textWithBreaks(other).length >= Math.max(3, textWithBreaks(node).length - 10)
      );
      return !richerChild;
    });
  }

  function promoteControl(control, additions) {
    if (!control) return control;
    let best = control;
    let node = control.parentElement;
    for (let depth = 0; node && node !== additions && depth < 4; depth += 1, node = node.parentElement) {
      if (controlCount(node) > 1) break;
      const text = textWithBreaks(node);
      if (!text || ignoredAdditionNode(node)) continue;
      if (/R\$\s*-?\d/i.test(text) || /(?:opcao|option|adicional|sabor|variacao|complement)/i.test(String(node.className || ""))) {
        best = node;
      }
    }
    return best;
  }

  function collectOptionNodes(additions) {
    if (!additions) return [];
    const controls = optionControls(additions).map((control) => promoteControl(control, additions));
    const quantityRows = quantityOptionRows(additions);
    const genericRows = genericOptionRows(additions);
    const raw = [...controls, ...quantityRows, ...genericRows].filter(Boolean);
    const unique = [];

    for (const node of raw) {
      if (ignoredAdditionNode(node)) continue;
      const existingAncestor = unique.find((other) => other.contains?.(node) && controlCount(other) <= 1);
      if (existingAncestor) continue;
      for (let i = unique.length - 1; i >= 0; i -= 1) {
        if (node.contains?.(unique[i]) && controlCount(node) <= 1) unique.splice(i, 1);
      }
      unique.push(node);
    }
    return unique;
  }

  async function waitForDetailHydration(root, preview) {
    const additions = root?.querySelector(".produto-dlg-adicionais");
    if (!additions) return;

    const scroll = additions.querySelector(".q-scrollarea__container, .scroll");
    try { if (scroll) scroll.scrollTop = 0; } catch (_) {}

    let lastSignature = "";
    let stableCycles = 0;
    const started = Date.now();
    const timeout = preview?.startingPrice ? 2300 : 1150;

    while (Date.now() - started < timeout) {
      stopCheck();
      const text = textWithBreaks(additions);
      const count = additions.querySelectorAll("*").length;
      const options = collectOptionNodes(additions).length;
      const signature = `${count}|${text.length}|${options}`;
      if (signature === lastSignature) stableCycles += 1;
      else stableCycles = 0;
      lastSignature = signature;

      if (options > 0 && stableCycles >= 2) return;
      if (!preview?.startingPrice && stableCycles >= 3 && Date.now() - started >= 350) return;

      try {
        if (scroll && Date.now() - started > 250) scroll.scrollTop = scroll.scrollHeight;
      } catch (_) {}
      await sleep(90);
    }
  }

  async function expandCollapsedAdditionGroups(root) {
    const additions = root?.querySelector(".produto-dlg-adicionais");
    if (!additions) return false;
    const expanders = Array.from(additions.querySelectorAll(
      "[aria-expanded='false'], .q-expansion-item__container > .q-item, .q-expansion-item > .q-item"
    )).filter((node) => !ignoredAdditionNode(node));
    let changed = false;
    for (const node of expanders.slice(0, 12)) {
      stopCheck();
      if (node.getAttribute?.("aria-expanded") === "true") continue;
      dispatchClick(node);
      changed = true;
      await sleep(85);
    }
    return changed;
  }

  function headingOutsideOptions(node, options) {
    const selectors = "h1,h2,h3,h4,h5,h6,.text-h5,.text-h6,.text-subtitle1,.text-subtitle2,[class*='titulo'],[class*='title'],strong,b";
    for (const candidate of node.querySelectorAll(selectors)) {
      const text = clean(candidate.textContent);
      if (!text || /^R\$/i.test(text)) continue;
      if (options.some((option) => option === candidate || option.contains(candidate))) continue;
      if (/adicionar|alguma observa[cç][aã]o|compartilhar/i.test(text)) continue;
      return candidate;
    }
    return null;
  }

  function findGroupRoot(option, additions, allOptions) {
    let node = option?.parentElement;
    let fallback = null;
    while (node && node !== additions && additions.contains(node)) {
      const contained = allOptions.filter((candidate) => node.contains(candidate));
      if (contained.length) {
        fallback = node;
        const heading = headingOutsideOptions(node, contained);
        if (heading) return node;
      }
      node = node.parentElement;
    }
    return fallback || additions;
  }

  function optionName(option) {
    const preferred = option.querySelector?.(
      ".q-radio__label, .q-checkbox__label, .q-item__label:not(.q-item__label--caption), [class*='opcao-nome'], [class*='option-name'], [class*='nome'], [class*='descricao-adicional'], [class*='label']"
    );
    let text = textWithBreaks(preferred || option);
    text = clean(text
      .replace(/(?:\+\s*)?R\$\s*-?\d[\d.,]*/gi, " ")
      .replace(/\b(?:adicionar|remover)\b/gi, " "));
    if (!text) return "";
    return text.slice(0, 240);
  }

  function optionDescription(option, name) {
    const captions = Array.from(option.querySelectorAll?.(".q-item__label--caption, small, [class*='descricao'], [class*='description']") || [])
      .map((node) => clean(node.textContent))
      .filter((text) => text && normalized(text) !== normalized(name) && !/R\$/i.test(text));
    return captions[0] || "";
  }


  function splitCapturedOptionLabel(name, description) {
    let label = clean(name);
    let desc = clean(description);
    if (!label) return { name: "", description: desc };

    // Mantém a descoberta/hidratação da 0.8.98 intacta e atua apenas no
    // texto que já foi capturado. Se houver uma legenda semântica, remove-a
    // do final do nome e a preserva como descrição.
    if (desc && normalized(label) !== normalized(desc)) {
      const labelNorm = normalized(label);
      const descNorm = normalized(desc);
      if (labelNorm.endsWith(descNorm)) {
        const cutAt = Math.max(0, label.length - desc.length);
        const trimmed = clean(label.slice(0, cutAt));
        if (trimmed) label = trimmed;
      }
      return { name: label.slice(0, 240), description: desc.slice(0, 500) };
    }

    // Alguns tenants BigD imprimem o nome e uma legenda curta no mesmo nó,
    // sem classes próprias. Ex.: "YAKIMESHI Risoto oriental.". A regra é
    // deliberadamente restrita para não cortar nomes legítimos de opções.
    const inline = label.match(/^([A-ZÀ-Ý0-9][A-ZÀ-Ý0-9 '&+./()\-]{2,80})\s+([A-ZÀ-Ý][a-zà-ÿ][^.!?]{2,160}[.!?])$/);
    if (inline) {
      const candidateName = clean(inline[1]);
      const candidateDesc = clean(inline[2]);
      if (candidateName && candidateDesc && /[a-zà-ÿ]/.test(candidateDesc)) {
        label = candidateName;
        desc = candidateDesc;
      }
    }

    return { name: label.slice(0, 240), description: desc.slice(0, 500) };
  }

  function optionPrice(option) {
    const text = textWithBreaks(option);
    const explicit = text.match(/(?:\+\s*)?R\$\s*(-?\d[\d.,]*)/i);
    return money(explicit?.[1] || "", "0,00") || "0,00";
  }

  function optionDisabled(option) {
    return Boolean(
      option.matches?.("[disabled], .disabled, [aria-disabled='true']") ||
      option.querySelector?.("input:disabled, button:disabled, [aria-disabled='true']")
    );
  }

  function groupName(root, options, index) {
    const heading = headingOutsideOptions(root, options);
    let name = clean(heading?.textContent || "");
    name = clean(name
      .replace(/\b(?:obrigat[oó]rio|opcional)\b/gi, " ")
      .replace(/\(?\s*(?:min(?:imo)?|m[aá]x(?:imo)?)\.?\s*\d+\s*\)?/gi, " ")
      .replace(/\b(?:escolha|selecione)\s+(?:at[eé]\s+)?\d+.*$/i, " "));
    return name || `Opções ${index + 1}`;
  }

  function parseLimits(root, options, hasRadio, hasQuantity) {
    const text = normalized(textWithBreaks(root));
    const required = /obrigatorio|required/.test(text);
    let min = required ? 1 : 0;
    let max = hasRadio ? 1 : Math.max(1, options.length);
    let match;

    match = text.match(/(?:minimo|min\.?|de)\s*(\d+).*?(?:maximo|max\.?|ate)\s*(\d+)/);
    if (match) return { min: Number(match[1]), max: Math.max(Number(match[1]), Number(match[2])) };

    match = text.match(/(?:escolha|selecione)\s+(?:de\s+)?(\d+)\s+(?:a|ate|e)\s+(\d+)/);
    if (match) return { min: Number(match[1]), max: Math.max(Number(match[1]), Number(match[2])) };

    match = text.match(/(?:escolha|selecione)\s+(?:no\s+maximo\s+|ate\s+)(\d+)/);
    if (match) max = Math.max(1, Number(match[1]));

    match = text.match(/(?:escolha|selecione)\s+(\d+)\s+(?:opcao|opcoes|item|itens)/);
    if (match) {
      const count = Math.max(1, Number(match[1]));
      min = required ? count : Math.min(min, count);
      max = count;
    }

    match = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
    if (match && Number(match[2]) > 0) max = Math.max(1, Number(match[2]));

    if (hasQuantity && max < options.length) max = Math.max(max, options.length);
    min = Math.max(0, Math.min(min, max));
    return { min, max };
  }

  function complementType(hasRadio, hasQuantity, max) {
    if (hasRadio || max <= 1) return "Apenas uma opcao";
    return hasQuantity ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao";
  }

  function extractGroups(root, productCode, startingPrice) {
    const additions = root?.querySelector(".produto-dlg-adicionais");
    if (!additions) return [];

    const controls = optionControls(additions);
    const quantityRows = quantityOptionRows(additions);
    const allOptions = collectOptionNodes(additions);
    if (!allOptions.length) return [];

    const groupsByRoot = new Map();
    for (const option of allOptions) {
      const groupRoot = findGroupRoot(option, additions, allOptions);
      if (!groupsByRoot.has(groupRoot)) groupsByRoot.set(groupRoot, []);
      groupsByRoot.get(groupRoot).push(option);
    }

    const groups = [];
    let groupIndex = 0;
    for (const [groupRoot, rawOptions] of groupsByRoot.entries()) {
      const seenNames = new Set();
      const options = [];
      rawOptions.forEach((option, optionIndex) => {
        const capturedName = optionName(option);
        if (!capturedName) return;
        const capturedDescription = optionDescription(option, capturedName);
        const cleanedOption = splitCapturedOptionLabel(capturedName, capturedDescription);
        const name = cleanedOption.name;
        if (!name) return;
        const key = normalized(name);
        if (seenNames.has(key)) return;
        seenNames.add(key);
        options.push({
          tipo: "Opcao",
          nome: name,
          descricao: cleanedOption.description,
          valor: optionPrice(option),
          valorCusto: "",
          valorPromocional: "",
          imagem: imageFrom(option),
          codigoPDV: `${productCode}-G${groupIndex + 1}-O${optionIndex + 1}`,
          disponibilidade: optionDisabled(option) ? "Visualizacao" : "Delivery"
        });
      });
      if (!options.length) continue;

      const hasRadio = rawOptions.some((option) => option.matches?.(".q-radio, [role='radio']") || option.querySelector?.("input[type='radio'], .q-radio, [role='radio']"));
      const hasQuantity = rawOptions.some((option) => nodeHasQuantityActions(option) || quantityRows.some((row) => option === row || option.contains?.(row) || row.contains?.(option)));
      const limits = parseLimits(groupRoot, options, hasRadio, hasQuantity);
      if (startingPrice && groups.length === 0 && limits.min === 0) limits.min = 1;
      if (startingPrice && groups.length === 0 && limits.max < 1) limits.max = 1;

      groups.push({
        tipo: "Complemento",
        nome: groupName(groupRoot, rawOptions, groupIndex),
        descricao: "",
        valor: "",
        valorCusto: "",
        valorPromocional: "",
        imagem: "",
        codigoPDV: `${productCode}-G${groupIndex + 1}`,
        disponibilidade: "",
        tipoComplemento: complementType(hasRadio, hasQuantity, limits.max),
        qtdeMinima: String(limits.min),
        qtdeMaxima: String(limits.max),
        calculoComplementos: "Soma",
        reaproveitar: "Nao",
        options
      });
      groupIndex += 1;
    }

    return groups;
  }

  function detailInfo(root, preview) {
    const title = dialogTitle(root) || preview.nome;
    const description = textWithBreaks(root.querySelector(".produto-descricao-detalhe")) || preview.descricao;
    const image = imageFrom(root.querySelector(".produto-dlg-imagem")) || preview.imagem;
    const footerPrice = priceInfo(root.querySelector(".produto-rodape .acao-pnl, .produto-rodape") || "");
    const groups = extractGroups(root, preview.codigoPDV, preview.startingPrice);

    return {
      ...preview,
      nome: title,
      descricao: description,
      imagem: image,
      valor: preview.startingPrice ? "0,00" : (footerPrice.value || preview.valor || "0,00"),
      valorPromocional: preview.startingPrice ? "" : (preview.valorPromocional || footerPrice.promotional || ""),
      groups
    };
  }

  async function openAndExtract(preview, current, total, warnings) {
    notify(`BigD: ${current}/${total} • ${preview.nome}`, current, total);
    const card = liveCard(preview);
    if (!card) {
      if (preview.startingPrice) warnings.push({ produto: preview.nome, motivo: "produto 'A partir de' não pôde ser reaberto para capturar as opções" });
      return preview;
    }

    const findOpenedDetail = () => {
      const dlg = dialogRoot();
      if (!dlg) return null;
      const title = dialogTitle(dlg);
      return sameTitle(title, preview.nome) ? dlg : null;
    };

    dispatchClick(card);
    let root = await waitFor(findOpenedDetail, 1350, 55);
    if (!root) {
      // Algumas versões da BigD registram o click no wrapper, não no q-card.
      dispatchClick(card.closest(".produto-wrapper") || card);
      root = await waitFor(findOpenedDetail, 1350, 55);
    }

    if (!root) {
      if (preview.startingPrice) warnings.push({ produto: preview.nome, motivo: "detalhe não abriu; preço-base mantido em 0,00 para preservar o 'A partir de'" });
      return preview;
    }

    await waitForDetailHydration(root, preview);
    let enriched = detailInfo(root, preview);

    if (!enriched.groups.length) {
      const expanded = await expandCollapsedAdditionGroups(root);
      if (expanded) {
        await waitForDetailHydration(root, preview);
        enriched = detailInfo(root, preview);
      }
    }

    if (preview.startingPrice && !enriched.groups.length) {
      warnings.push({ produto: preview.nome, motivo: "produto 'A partir de' ficou com base 0,00, mas nenhuma opção foi encontrada no detalhe" });
    } else if (preview.startingPrice && enriched.groups.length) {
      const positive = enriched.groups.flatMap((group) => group.options || []).some((option) => (numberFromMoney(option.valor) || 0) > 0);
      if (!positive && preview.displayedFromValue) {
        warnings.push({ produto: preview.nome, motivo: `opções capturadas sem preço; o catálogo exibe valor inicial de R$ ${preview.displayedFromValue}` });
      }
    }

    await closeDetail();
    return enriched;
  }

  function appendProduct(rows, product) {
    const { groups = [], categoryId, indexInCategory, startingPrice, displayedFromValue, ...line } = product;
    rows.push(line);
    for (const group of groups) {
      if (!Array.isArray(group.options) || !group.options.length) continue;
      const { options, ...groupLine } = group;
      rows.push(groupLine);
      for (const option of options) rows.push(option);
    }
  }

  async function extract() {
    if (!platformDetected()) throw new Error("A página atual não parece ser um cardápio BigD.");

    stopCheck();
    if (dialogRoot()) {
      notify("BigD: fechando detalhe aberto antes da varredura...");
      await closeDetail();
    }

    notify("BigD: mapeando categorias e produtos...");
    const catalog = collectCatalog();
    const total = catalog.reduce((sum, category) => sum + category.products.length, 0);
    if (!catalog.length || !total) {
      throw new Error("BigD detectado, mas nenhum produto foi encontrado no catálogo renderizado.");
    }

    const rows = [];
    const warnings = [];
    let current = 0;

    notify(`BigD: ${catalog.length} categorias e ${total} produtos encontrados.`);
    for (const category of catalog) {
      stopCheck();
      rows.push({ tipo: "Categoria", nome: category.name });
      for (const product of category.products) {
        stopCheck();
        current += 1;
        const enriched = await openAndExtract(product, current, total, warnings);
        appendProduct(rows, enriched);
      }
    }

    try { window.scrollTo({ top: 0, behavior: "auto" }); } catch (_) {}

    console.log("Hermes BigD:", {
      categories: catalog.length,
      products: total,
      rows: rows.length,
      warnings: warnings.length
    });

    return {
      dadosBrutos: rows,
      nomeArquivo: `catalogo_bigd_${storeSlug()}`,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.BigDDebug = {
    platformDetected,
    collectCatalog,
    priceInfo,
    imageFrom,
    dialogRoot,
    extractGroups,
    collectOptionNodes,
    splitCapturedOptionLabel,
    textWithBreaks,
    waitForDetailHydration,
    storeSlug
  };
})();
