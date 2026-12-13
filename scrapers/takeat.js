(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "takeat";
  const HOST_RE = /(^|\.)(?:pedido|cardapio)\.takeat\.app$/i;

  // Takeat usa CloudFront e passa a responder 403 quando muitos detalhes
  // são abertos em sequência. O extrator mantém uma cadência conservadora,
  // com pausas por lote e retry exponencial.
  const DETAIL_DELAY_MIN = 1250;
  const DETAIL_DELAY_MAX = 1950;
  const SHORT_BATCH = 8;
  const SHORT_COOLDOWN_MIN = 2800;
  const SHORT_COOLDOWN_MAX = 3800;
  const LONG_BATCH = 32;
  const LONG_COOLDOWN_MIN = 7500;
  const LONG_COOLDOWN_MAX = 9500;
  // O layout moderno (cardapio.takeat.app) usa outro front-end e tolera
  // uma cadência um pouco mais rápida sem perder a proteção anti-burst.
  const MODERN_DETAIL_DELAY_MIN = 900;
  const MODERN_DETAIL_DELAY_MAX = 1400;
  const MODERN_SHORT_BATCH = 10;
  const MODERN_SHORT_COOLDOWN_MIN = 2200;
  const MODERN_SHORT_COOLDOWN_MAX = 3200;
  const MODERN_LONG_BATCH = 40;
  const MODERN_LONG_COOLDOWN_MIN = 6200;
  const MODERN_LONG_COOLDOWN_MAX = 7800;
  const CHECKPOINT_TTL = 2 * 60 * 60 * 1000;
  const CHECKPOINT_PREFIX = "__HERMES_TAKEAT_CHECKPOINT_V5__";

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const clean = (value) => String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const norm = (value) => clean(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const normalizeDescription = (value) => {
    const text = clean(value);
    return /^(none|null|undefined)$/i.test(text) ? "" : text;
  };

  const randomBetween = (min, max) => Math.round(min + Math.random() * (max - min));

  function cloudfrontBlocked() {
    const body = clean(document.body?.innerText || document.body?.textContent || "");
    return /403\s+ERROR/i.test(body) &&
      /request could not be satisfied/i.test(body) &&
      /cloudfront/i.test(body);
  }

  function assertPageHealthy() {
    if (cloudfrontBlocked()) {
      throw new Error("Takeat bloqueou temporariamente as requisições (CloudFront 403). O progresso foi salvo; recarregue a página, aguarde alguns minutos e execute novamente para continuar.");
    }
  }

  function simpleHash(value) {
    const text = String(value || "");
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function checkpointKey() {
    return `${CHECKPOINT_PREFIX}${storeSlug()}`;
  }

  function readCheckpoint(fingerprint) {
    try {
      const raw = localStorage.getItem(checkpointKey());
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || data.fingerprint !== fingerprint || Date.now() - Number(data.updatedAt || 0) > CHECKPOINT_TTL) {
        localStorage.removeItem(checkpointKey());
        return null;
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  function saveCheckpoint(data) {
    try {
      localStorage.setItem(checkpointKey(), JSON.stringify({ ...data, updatedAt: Date.now() }));
    } catch (_) {}
  }

  function clearCheckpoint() {
    try { localStorage.removeItem(checkpointKey()); } catch (_) {}
  }

  function productKey(product) {
    return [norm(product.category), norm(product.name), Number(product.occurrence || 0)].join("::");
  }

  function categoryKey(name) {
    return `category::${norm(name)}`;
  }

  function catalogFingerprint(catalog) {
    const signature = catalog.categories.map(category => {
      const products = catalog.products
        .filter(product => product.category === category)
        .map(product => `${product.name}:${product.value}:${product.priceFrom ? 1 : 0}:${product.occurrence || 0}`);
      return [category, ...products].join("|");
    }).join("||");
    return simpleHash(signature);
  }

  function isModernLayout() {
    return /(^|\.)cardapio\.takeat\.app$/i.test(location.hostname) || Boolean(
      document.querySelector('[data-accordion-component="AccordionItem"]') &&
      document.querySelector('img[src*="takeat-imgs.takeat.app"], [style*="takeat-imgs.takeat.app"]')
    );
  }

  async function trafficCooldown(detailCount) {
    assertPageHealthy();

    const modern = isModernLayout();
    let min = modern ? MODERN_DETAIL_DELAY_MIN : DETAIL_DELAY_MIN;
    let max = modern ? MODERN_DETAIL_DELAY_MAX : DETAIL_DELAY_MAX;
    let label = "controle anti-403";

    const longBatch = modern ? MODERN_LONG_BATCH : LONG_BATCH;
    const shortBatch = modern ? MODERN_SHORT_BATCH : SHORT_BATCH;
    if (detailCount > 0 && detailCount % longBatch === 0) {
      min = modern ? MODERN_LONG_COOLDOWN_MIN : LONG_COOLDOWN_MIN;
      max = modern ? MODERN_LONG_COOLDOWN_MAX : LONG_COOLDOWN_MAX;
      label = "pausa longa anti-403";
    } else if (detailCount > 0 && detailCount % shortBatch === 0) {
      min = modern ? MODERN_SHORT_COOLDOWN_MIN : SHORT_COOLDOWN_MIN;
      max = modern ? MODERN_SHORT_COOLDOWN_MAX : SHORT_COOLDOWN_MAX;
      label = "pausa anti-403";
    }

    const wait = randomBetween(min, max);
    if (wait >= 3000) notify(`Takeat: ${label} (${Math.ceil(wait / 1000)}s)...`);
    await sleep(wait);
    assertPageHealthy();
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração Takeat cancelada.");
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

  function moneyNumber(value) {
    const text = clean(value);
    const match = text.match(/R\$\s*([\d.]+(?:,\d{1,2})?)/i) ||
      text.match(/^([\d.]+(?:,\d{1,2})?)$/);
    if (!match) return 0;
    const number = Number(match[1].replace(/\./g, "").replace(",", "."));
    return Number.isFinite(number) ? number : 0;
  }

  function money(value) {
    const number = typeof value === "number" ? value : moneyNumber(value);
    return (Number.isFinite(number) ? number : 0).toFixed(2).replace(".", ",");
  }

  function isRealImage(src) {
    const value = clean(src);
    return Boolean(
      value &&
      !/\/placeholder(?:\.[^/?]+)?\.svg(?:$|\?)/i.test(value) &&
      !/^data:image\/svg/i.test(value)
    );
  }

  async function waitFor(predicate, { timeout = 4000, interval = 70 } = {}) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      stopCheck();
      assertPageHealthy();
      try {
        const result = predicate();
        if (result) return result;
      } catch (_) {}
      await sleep(interval);
    }
    return null;
  }

  function platformDetected() {
    return HOST_RE.test(location.hostname) || Boolean(
      (document.querySelector('#accordionExample') || document.querySelector('[data-accordion-component="AccordionItem"]')) &&
      document.querySelector('img[src*="takeat-imgs.takeat.app"], [style*="takeat-imgs.takeat.app"]')
    );
  }

  function storeName() {
    return clean(document.querySelector("header h1")?.textContent) ||
      clean(document.querySelector("header h3")?.textContent) ||
      clean(document.title) ||
      "Takeat";
  }

  function storeSlug() {
    return clean(location.pathname.split("/").filter(Boolean)[0] || "cardapio")
      .replace(/[^a-zA-Z0-9_-]+/g, "_");
  }

  function modernProductRoot(panel) {
    if (!panel) return null;
    const strong = panel.querySelector("strong");
    if (!strong) return panel;

    let node = strong.parentElement;
    while (node && node !== panel) {
      const text = clean(node.textContent);
      const strongCount = node.querySelectorAll("strong").length;
      if (node.tagName === "DIV" && strongCount === 1 && /R\$\s*[\d.,]+/i.test(text)) return node;
      node = node.parentElement;
    }
    return panel.firstElementChild?.firstElementChild || panel.firstElementChild || panel;
  }

  function categorySections() {
    if (isModernLayout()) {
      return Array.from(document.querySelectorAll('[data-accordion-component="AccordionItem"]')).map((section, sectionIndex) => {
        const header = section.querySelector('[data-accordion-component="AccordionItemButton"]');
        if (!header) return null;
        const named = header.querySelector('[name]');
        const name = clean(named?.getAttribute("name") || header.querySelector("strong")?.textContent || "");
        if (!name) return null;

        const panels = Array.from(section.querySelectorAll('[data-accordion-component="AccordionItemPanel"]'));
        const cards = panels.map(modernProductRoot).filter(card => {
          const productName = clean(card?.querySelector("strong")?.textContent);
          return Boolean(productName && /R\$\s*[\d.,]+/i.test(clean(card?.textContent)));
        });
        return { name, sectionIndex, cards, header, root: section, modern: true };
      }).filter(Boolean);
    }

    const accordion = document.querySelector("#accordionExample");
    if (!accordion) return [];

    return Array.from(accordion.children).map((section, sectionIndex) => {
      const children = Array.from(section.children);
      const header = children.find(el => el.id && el.querySelector("h2"));
      if (!header) return null;

      const name = clean(header.querySelector("h2")?.textContent || header.id);
      if (!name) return null;

      const body = children.find(el => el !== header && el.querySelector("h2"));
      if (!body) return null;

      const cards = Array.from(body.children).filter(card => {
        const productName = clean(card.querySelector("h2")?.textContent);
        return Boolean(productName && /R\$\s*[\d.,]+/i.test(clean(card.textContent)));
      });

      return { name, sectionIndex, cards, header, root: section, modern: false };
    }).filter(Boolean);
  }

  async function waitForStableCatalog({ timeout = 10000, interval = 350, stableReadsNeeded = 5 } = {}) {
    const started = Date.now();
    let previous = "";
    let stableReads = 0;
    let latest = [];

    while (Date.now() - started < timeout) {
      stopCheck();
      assertPageHealthy();
      latest = categorySections();
      const total = latest.reduce((sum, section) => sum + section.cards.length, 0);
      const signature = latest.map(section => `${section.name}:${section.cards.length}`).join("|");

      if (signature && total > 0) {
        if (signature === previous) stableReads += 1;
        else stableReads = 0;
        previous = signature;
        if (stableReads >= stableReadsNeeded) return latest;
      }

      await sleep(interval);
    }

    return latest;
  }

  function snapshotCatalog() {
    const categories = [];
    const products = [];

    for (const section of categorySections()) {
      if (!categories.includes(section.name)) categories.push(section.name);
      const occurrences = new Map();

      section.cards.forEach((card, index) => {
        const parsed = parseCard(card, section.name, index);
        if (!parsed.name) return;
        const base = `${norm(parsed.name)}::${parsed.value}`;
        const occurrence = occurrences.get(base) || 0;
        occurrences.set(base, occurrence + 1);
        products.push({
          ...parsed,
          card: null,
          occurrence
        });
      });
    }

    return { categories, products };
  }

  function mergeCatalog(target, snapshot) {
    for (const category of snapshot.categories || []) {
      if (!target.categories.includes(category)) target.categories.push(category);
    }
    for (const product of snapshot.products || []) {
      const key = productKey(product);
      if (!target.byKey.has(key)) {
        target.byKey.set(key, { ...product, card: null });
      } else {
        const current = target.byKey.get(key);
        target.byKey.set(key, {
          ...current,
          ...product,
          card: null,
          image: product.image || current.image || "",
          description: product.description || current.description || ""
        });
      }
    }
    target.products = Array.from(target.byKey.values());
    return target;
  }

  function newCatalogUnion(seed = null) {
    const union = { categories: [], products: [], byKey: new Map() };
    if (seed) mergeCatalog(union, seed);
    return union;
  }

  async function discoverFullCatalog({ seed = null, maxSweeps = 3, restoreScroll = true } = {}) {
    const union = newCatalogUnion(seed);
    const scroller = document.scrollingElement || document.documentElement;
    const originalY = Number(window.scrollY || scroller.scrollTop || 0);
    let previousCount = -1;
    let stableSweeps = 0;

    const capture = () => mergeCatalog(union, snapshotCatalog());
    capture();

    for (let sweep = 1; sweep <= maxSweeps; sweep += 1) {
      stopCheck();
      assertPageHealthy();
      notify(`Takeat: pré-varredura do catálogo ${sweep}/${maxSweeps}...`);

      const maxY = Math.max(0, scroller.scrollHeight - window.innerHeight);
      const step = Math.max(520, Math.round(window.innerHeight * 0.72));
      const positions = [];
      for (let y = 0; y < maxY; y += step) positions.push(y);
      positions.push(maxY);

      for (const y of positions) {
        stopCheck();
        window.scrollTo({ top: y, behavior: "auto" });
        await sleep(randomBetween(85, 135));
        capture();
      }

      // Uma volta para cima força componentes/lazy lists a materializar itens
      // que só aparecem quando a seção entra novamente no viewport.
      for (let i = positions.length - 1; i >= 0; i -= 2) {
        stopCheck();
        window.scrollTo({ top: positions[i], behavior: "auto" });
        await sleep(randomBetween(70, 115));
        capture();
      }

      const count = union.products.length;
      if (count === previousCount) stableSweeps += 1;
      else stableSweeps = 0;
      previousCount = count;

      if (sweep >= 2 && stableSweeps >= 1) break;
    }

    if (restoreScroll) {
      window.scrollTo({ top: originalY, behavior: "auto" });
      await sleep(120);
    }

    return { categories: union.categories, products: union.products };
  }

  function findCategorySection(name) {
    return categorySections().find(section => norm(section.name) === norm(name)) || null;
  }

  function findLiveCard(product) {
    const section = findCategorySection(product.category);
    if (!section) return null;
    const matches = section.cards.filter(card => {
      const cardName = clean(card.querySelector(section.modern ? "strong" : "h2")?.textContent);
      return norm(cardName) === norm(product.name);
    });
    return matches[Math.max(0, Number(product.occurrence || 0))] || matches[0] || null;
  }

  async function locateLiveCard(product) {
    let card = findLiveCard(product);
    if (card?.isConnected && (!isModernLayout() || !card.closest('[data-accordion-component="AccordionItemPanel"]')?.hasAttribute("hidden"))) return card;

    let section = findCategorySection(product.category);
    const sectionNode = section?.root || section?.cards?.[0]?.parentElement?.parentElement || null;
    const header = section?.header || Array.from(document.querySelectorAll('#accordionExample [id]'))
      .find(el => norm(el.id) === norm(product.category) && el.querySelector("h2"));

    if (header) {
      header.scrollIntoView({ block: "start", behavior: "auto" });
      if (section?.modern && header.getAttribute("aria-expanded") !== "true") {
        try { header.click(); } catch (_) {}
      }
      await sleep(randomBetween(section?.modern ? 140 : 180, section?.modern ? 220 : 280));
      card = findLiveCard(product);
      if (card?.isConnected) return card;
    }

    if (sectionNode) {
      const top = Math.max(0, window.scrollY + sectionNode.getBoundingClientRect().top - 120);
      const bottom = top + Math.max(sectionNode.scrollHeight, sectionNode.getBoundingClientRect().height);
      const step = Math.max(420, Math.round(window.innerHeight * 0.62));
      for (let y = top; y <= bottom; y += step) {
        stopCheck();
        window.scrollTo({ top: y, behavior: "auto" });
        await sleep(randomBetween(90, 140));
        card = findLiveCard(product);
        if (card?.isConnected) return card;
      }
    }

    const scroller = document.scrollingElement || document.documentElement;
    const maxY = Math.max(0, scroller.scrollHeight - window.innerHeight);
    const step = Math.max(620, Math.round(window.innerHeight * 0.85));
    for (let y = 0; y <= maxY; y += step) {
      stopCheck();
      window.scrollTo({ top: y, behavior: "auto" });
      await sleep(randomBetween(80, 125));
      card = findLiveCard(product);
      if (card?.isConnected) return card;
    }

    return null;
  }

  function parseCard(card, category, index) {
    const modern = isModernLayout();
    const name = clean(card.querySelector(modern ? "strong" : "h2")?.textContent);
    const paragraphs = Array.from(card.querySelectorAll("p"));
    const description = normalizeDescription(
      paragraphs
        .map(p => clean(p.textContent))
        .find(text => text && !/^R\$/i.test(text) && !/^a partir de/i.test(text)) || ""
    );

    const priceText = Array.from(card.querySelectorAll("p,span"))
      .map(el => clean(el.textContent))
      .find(text => /^R\$\s*[\d.,]+$/i.test(text)) || clean(card.textContent);

    const imageEl = card.querySelector("img");
    const image = imageEl
      ? clean(imageEl.currentSrc || imageEl.src || imageEl.getAttribute("src") || "")
      : "";

    return {
      id: "",
      category,
      index,
      card,
      name,
      description,
      value: money(priceText),
      priceFrom: /a partir de/i.test(clean(card.textContent)),
      image: isRealImage(image) ? image : "",
      groups: []
    };
  }

  function informationalCategory(name, products) {
    const normalized = norm(name);
    if (!["ajuda", "informacao", "informacoes", "suporte"].includes(normalized)) return false;
    return !products.length || products.every(product => moneyNumber(product.value) === 0);
  }

  function productIdFromLocation() {
    try {
      return clean(new URL(location.href).searchParams.get("produto") || "");
    } catch (_) {
      return "";
    }
  }

  function dialogProductName(dialog) {
    return clean(dialog?.querySelector("h1,h2")?.textContent || "");
  }

  function dialogSignature(dialog) {
    if (!dialog) return "";
    const inputs = Array.from(dialog.querySelectorAll('input[name^="category-"]'))
      .map(input => `${input.name}:${input.value}`)
      .join("|");
    const modernOptions = Array.from(dialog.querySelectorAll("li strong"))
      .map(el => clean(el.textContent))
      .join("|");
    return `${dialogProductName(dialog)}::${clean(dialog.textContent)}::${inputs}::${modernOptions}`;
  }

  async function closeDialog(dialog) {
    if (!dialog) return;

    // No Takeat, o primeiro botão do drawer é o fechamento e não possui texto.
    const buttons = Array.from(dialog.querySelectorAll("button"));
    const closeButton = buttons.find(button => !clean(button.textContent)) || buttons[0];
    if (closeButton) {
      try { closeButton.click(); } catch (_) {}
      await waitFor(() => !document.querySelector('[role="dialog"]'), { timeout: 1500, interval: 60 });
    }

    if (document.querySelector('[role="dialog"]')) {
      try {
        document.dispatchEvent(new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true
        }));
      } catch (_) {}
      await waitFor(() => !document.querySelector('[role="dialog"]'), { timeout: 900, interval: 60 });
    }
  }

  async function closeResidualDialogs() {
    const dialog = document.querySelector('[role="dialog"]');
    if (dialog) await closeDialog(dialog);
  }

  async function waitForStableDialog(expectedName, timeout = 4200) {
    const started = Date.now();
    let previous = "";
    let stableReads = 0;

    while (Date.now() - started < timeout) {
      stopCheck();
      const dialog = document.querySelector('[role="dialog"]');
      if (dialog) {
        const name = dialogProductName(dialog);
        if (name && norm(name) === norm(expectedName)) {
          const signature = dialogSignature(dialog);
          if (signature && signature === previous) stableReads += 1;
          else stableReads = 0;
          previous = signature;
          if (stableReads >= 2) return dialog;
        }
      }
      await sleep(90);
    }
    return null;
  }

  async function openProduct(product) {
    const targets = [
      product.card,
      product.card.querySelector("h2,strong"),
      product.card.firstElementChild
    ].filter(Boolean);

    // Duas tentativas no máximo. A 0.8.55 fazia até três cliques rápidos;
    // isso amplificava o burst quando um drawer demorava a responder.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      stopCheck();
      assertPageHealthy();
      await closeResidualDialogs();
      product.card.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
      await sleep(randomBetween(150, 260));

      const target = targets[Math.min(attempt - 1, targets.length - 1)] || product.card;
      try { target.click(); } catch (_) {}

      const dialog = await waitForStableDialog(product.name, attempt === 1 ? 5200 : 6800);
      if (dialog) return { dialog, attempts: attempt };

      await closeResidualDialogs();
      if (attempt < 2) {
        // Retry deliberadamente lento para não martelar o CloudFront.
        const backoff = randomBetween(3200, 4700);
        notify(`Takeat: aguardando ${Math.ceil(backoff / 1000)}s antes de tentar novamente • ${product.name}`);
        await sleep(backoff);
      }
    }

    return { dialog: null, attempts: 2 };
  }

  function findGroupRoot(input) {
    let node = input?.parentElement;
    for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
      if (!node.querySelector("h3")) continue;
      const names = new Set(
        Array.from(node.querySelectorAll('input[name^="category-"]')).map(el => el.name)
      );
      if (names.size === 1 && names.has(input.name)) return node;
    }
    return null;
  }

  function parseLimits(ruleText, root, optionCount) {
    const rule = norm(ruleText);
    const fullText = norm(root?.textContent || "");
    const required = /obrigatorio/.test(fullText);
    let max = Math.max(1, optionCount || 1);
    let min = 0;
    let exact = false;

    let match = rule.match(/escolha\s+ate\s+(\d+)/i);
    if (match) {
      max = Math.max(1, Number(match[1]));
      min = required ? 1 : 0;
    } else {
      match = rule.match(/escolha\s+(\d+)\s+op/i);
      if (match) {
        max = Math.max(1, Number(match[1]));
        exact = true;
        min = required ? max : 0;
      }
    }

    const minimumMatch = rule.match(/(?:minimo|minima|ao menos)\s+(\d+)/i);
    if (minimumMatch) min = Math.max(0, Number(minimumMatch[1]));

    if (!Number.isFinite(max) || max < 1) max = Math.max(1, optionCount || 1);
    if (!Number.isFinite(min) || min < 0) min = required ? 1 : 0;
    min = Math.min(min, max);

    return { min, max, required, exact };
  }

  function optionFromInput(input) {
    const label = input.closest("label") || input.parentElement?.parentElement;
    if (!label) return null;

    const paragraphs = Array.from(label.querySelectorAll("p"))
      .map(p => normalizeDescription(p.textContent));
    const name = paragraphs.find(Boolean) || clean(label.textContent).replace(/R\$\s*[\d.,]+.*/i, "");
    if (!name) return null;

    const description = paragraphs.filter(Boolean).slice(1).join(" ");
    const priceText = Array.from(label.querySelectorAll("span,p"))
      .map(el => clean(el.textContent))
      .find(text => /^R\$\s*[\d.,]+$/i.test(text)) || "";

    const image = Array.from(label.querySelectorAll("img"))
      .map(img => clean(img.currentSrc || img.src || img.getAttribute("src") || ""))
      .find(isRealImage) || "";

    return {
      id: clean(input.value),
      name: clean(name),
      description,
      value: money(priceText),
      image
    };
  }

  function modernOptionFromLi(li) {
    const name = clean(li.querySelector("strong")?.textContent || "");
    if (!name) return null;

    const pieces = Array.from(li.querySelectorAll("span,p"))
      .map(el => clean(el.textContent))
      .filter(Boolean);
    const priceText = pieces.find(text => /(?:^|\+)\s*R\$\s*[\d.,]+/i.test(text)) || "";
    const description = pieces
      .filter(text => norm(text) !== norm(name))
      .filter(text => !/(?:^|\+)\s*R\$\s*[\d.,]+/i.test(text))
      .join(" ");
    const image = Array.from(li.querySelectorAll("img"))
      .map(img => clean(img.currentSrc || img.src || img.getAttribute("src") || ""))
      .find(isRealImage) || "";

    return { id: "", name, description, value: money(priceText), image };
  }

  function parseModernGroups(dialog) {
    const groups = [];
    const seen = new Set();
    const containers = Array.from(dialog.querySelectorAll("div")).filter(div => {
      const children = Array.from(div.children || []);
      return children.length > 0 && children.every(child => child.tagName === "LI");
    });

    for (const list of containers) {
      const header = list.previousElementSibling;
      if (!header) continue;
      const ruleEl = Array.from(header.querySelectorAll("span,p,div"))
        .find(el => /^escolha\b/i.test(clean(el.textContent)));
      const ruleText = clean(ruleEl?.textContent || "");
      if (!ruleText) continue;

      const headerText = clean(header.textContent);
      let name = clean(headerText
        .replace(ruleText, " ")
        .replace(/obrigat[oó]rio/gi, " "));
      if (!name) name = `Complemento ${groups.length + 1}`;
      const key = `${norm(name)}::${norm(ruleText)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const options = Array.from(list.children).map(modernOptionFromLi).filter(Boolean);
      if (!options.length) continue;
      const limits = parseLimits(ruleText, header, options.length);

      groups.push({
        id: "",
        name,
        ruleText,
        min: limits.min,
        max: limits.max,
        required: limits.required,
        type: limits.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        calculoComplementos: "Soma",
        options
      });
    }

    return groups;
  }

  function parseGroups(dialog) {
    const inputs = Array.from(dialog.querySelectorAll('input[name^="category-"]'));
    if (!inputs.length) return parseModernGroups(dialog);

    const seen = new Set();
    const groups = [];

    for (const input of inputs) {
      if (!input.name || seen.has(input.name)) continue;
      seen.add(input.name);

      const same = inputs.filter(el => el.name === input.name);
      const root = findGroupRoot(input);
      const name = clean(root?.querySelector("h3")?.textContent) || input.name.replace(/^category-/, "Complemento ");
      const ruleText = Array.from(root?.querySelectorAll("p") || [])
        .map(p => clean(p.textContent))
        .find(text => /^escolha\b/i.test(text)) || "";
      const limits = parseLimits(ruleText, root, same.length);
      const options = same.map(optionFromInput).filter(Boolean);

      if (!options.length) continue;

      groups.push({
        id: input.name.replace(/^category-/, ""),
        name,
        ruleText,
        min: limits.min,
        max: limits.max,
        required: limits.required,
        type: limits.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        calculoComplementos: "Soma",
        options
      });
    }

    return groups;
  }

  function parseDialog(dialog, fallback) {
    const heading = dialog.querySelector("h1,h2");
    const name = clean(heading?.textContent) || fallback.name;

    if (isModernLayout()) {
      const headingBox = heading?.parentElement || dialog;
      const description = normalizeDescription(
        Array.from(headingBox.querySelectorAll("span,p"))
          .map(el => clean(el.textContent))
          .find(text => text && norm(text) !== norm(name) && !/^R\$/i.test(text)) ||
        fallback.description
      );
      const image = Array.from(dialog.querySelectorAll("img"))
        .map(img => clean(img.currentSrc || img.src || img.getAttribute("src") || ""))
        .find(isRealImage) || fallback.image;

      return {
        ...fallback,
        id: productIdFromLocation() || fallback.id,
        name,
        description,
        // O preço-base do layout moderno é mais confiável no card. Preços
        // dentro do modal podem pertencer a opções (+ R$ ...).
        value: fallback.value || "0,00",
        image,
        groups: parseGroups(dialog)
      };
    }

    let top = heading?.parentElement || dialog;
    for (let depth = 0; top && depth < 4; depth += 1) {
      const text = clean(top.textContent);
      if (/R\$\s*[\d.,]+/i.test(text) && top.querySelector("p")) break;
      top = top.parentElement;
    }
    if (!top || !dialog.contains(top)) top = dialog;

    const description = normalizeDescription(
      Array.from(top.querySelectorAll("p"))
        .map(p => clean(p.textContent))
        .find(text => text && !/^R\$/i.test(text) && !/^escolha\b/i.test(text)) || fallback.description
    );

    const priceText = Array.from(top.querySelectorAll("p,span"))
      .map(el => clean(el.textContent))
      .find(text => /^R\$\s*[\d.,]+$/i.test(text)) || fallback.value;

    const image = Array.from(dialog.querySelectorAll("img"))
      .map(img => clean(img.currentSrc || img.src || img.getAttribute("src") || ""))
      .find(isRealImage) || fallback.image;

    return {
      ...fallback,
      id: productIdFromLocation() || fallback.id,
      name,
      description,
      value: money(priceText),
      image,
      groups: parseGroups(dialog)
    };
  }

  function rowsForProduct(product) {
    const rows = [{
      tipo: "Produto",
      nome: product.name,
      descricao: product.description,
      valor: product.value || "0,00",
      imagem: product.image || "",
      codigoPDV: product.id || "",
      disponibilidade: "Delivery"
    }];

    for (const group of product.groups || []) {
      rows.push({
        tipo: "Complemento",
        nome: group.name,
        tipoComplemento: group.type,
        qtdeMinima: String(group.min),
        qtdeMaxima: String(group.max),
        calculoComplementos: group.calculoComplementos || "Soma",
        reaproveitar: "Nao"
      });

      for (const option of group.options || []) {
        rows.push({
          tipo: "Opcao",
          nome: option.name,
          descricao: option.description || "",
          valor: option.value || "0,00",
          imagem: option.image || "",
          codigoPDV: option.id || "",
          disponibilidade: "Delivery"
        });
      }
    }

    return rows;
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Abra um cardápio Takeat em pedido.takeat.app ou cardapio.takeat.app antes de iniciar a extração.");
    }

    assertPageHealthy();
    notify("Takeat: aguardando o catálogo carregar...");
    const catalogRoot = await waitFor(() =>
      document.querySelector("#accordionExample") ||
      document.querySelector('[data-accordion-component="AccordionItem"]'),
      { timeout: 9000, interval: 120 }
    );
    if (!catalogRoot) throw new Error("Takeat: o catálogo não ficou disponível na página.");

    await closeResidualDialogs();
    notify("Takeat: preparando catálogo completo...");
    await waitForStableCatalog({ timeout: 6500, interval: 300, stableReadsNeeded: 3 });

    // Alpha 0.8.60: suporta os dois front-ends Takeat e mantém a varredura completa do React.
    // A pré-varredura força todas as categorias a entrarem no viewport e
    // monta uma união dos itens vistos em múltiplas passagens.
    let catalog = await discoverFullCatalog({ maxSweeps: 3 });
    if (!catalog.products.length) throw new Error("Takeat: nenhum produto foi encontrado no catálogo.");

    let total = catalog.products.length;
    const fingerprint = catalogFingerprint(catalog);
    const restored = readCheckpoint(fingerprint);
    const processed = new Set(Array.isArray(restored?.processed) ? restored.processed : []);
    const rows = Array.isArray(restored?.rows) ? restored.rows : [];
    const warnings = Array.isArray(restored?.warnings) ? restored.warnings : [];
    const stats = {
      done: Number(restored?.stats?.done || 0),
      exportedProducts: Number(restored?.stats?.exportedProducts || 0),
      openedDetails: Number(restored?.stats?.openedDetails || 0),
      groupsFound: Number(restored?.stats?.groupsFound || 0),
      detailRetries: Number(restored?.stats?.detailRetries || 0),
      detailFailures: Number(restored?.stats?.detailFailures || 0),
      fromPrices: Number(restored?.stats?.fromPrices || 0),
      ignoredInformational: Number(restored?.stats?.ignoredInformational || 0),
      detailRequests: Number(restored?.stats?.detailRequests || 0),
      lateDiscovered: Number(restored?.stats?.lateDiscovered || 0),
      cardRelocations: Number(restored?.stats?.cardRelocations || 0)
    };

    if (restored && processed.size) {
      notify(`Takeat: retomando checkpoint (${stats.exportedProducts} produto(s) já salvos).`, stats.done, total);
      await sleep(randomBetween(4200, 5800));
    } else {
      notify(`Takeat: ${catalog.categories.length} categoria(s) e ${total} item(ns) encontrados após varredura.`, 0, total);
      saveCheckpoint({ fingerprint, processed: [], rows, warnings, stats });
    }

    const persist = () => saveCheckpoint({
      fingerprint,
      processed: Array.from(processed),
      rows,
      warnings,
      stats
    });

    const categoryProducts = (category) => catalog.products.filter(product => product.category === category);

    const processProduct = async (descriptor) => {
      stopCheck();
      assertPageHealthy();
      const itemKey = `product::${productKey(descriptor)}`;
      if (processed.has(itemKey)) return;

      if (descriptor.priceFrom) stats.fromPrices += 1;
      notify(`Takeat: ${descriptor.category} • ${descriptor.name}`, Math.min(total, stats.done + 1), total);

      await trafficCooldown(stats.detailRequests);
      assertPageHealthy();

      let product = { ...descriptor, card: null };
      let dialog = null;
      try {
        const liveCard = await locateLiveCard(descriptor);
        if (!liveCard) {
          stats.detailFailures += 1;
          warnings.push({
            produto: descriptor.name,
            motivo: "O produto foi descoberto na pré-varredura, mas o card não pôde ser relocalizado no DOM. Os dados visíveis da varredura foram preservados."
          });
        } else {
          stats.cardRelocations += 1;
          const livePreview = {
            ...parseCard(liveCard, descriptor.category, descriptor.index),
            occurrence: descriptor.occurrence,
            card: liveCard
          };
          // Preserva o melhor dado encontrado entre a varredura e o DOM atual.
          livePreview.description = livePreview.description || descriptor.description || "";
          livePreview.image = livePreview.image || descriptor.image || "";
          livePreview.value = livePreview.value || descriptor.value || "0,00";

          stats.detailRequests += 1;
          const opened = await openProduct(livePreview);
          dialog = opened.dialog;
          if (opened.attempts > 1) stats.detailRetries += opened.attempts - 1;

          if (dialog) {
            stats.openedDetails += 1;
            product = parseDialog(dialog, livePreview);
            product.occurrence = descriptor.occurrence;
            stats.groupsFound += product.groups.length;
            if (opened.attempts > 1) {
              warnings.push({
                produto: descriptor.name,
                motivo: `Detalhe do Takeat precisou de ${opened.attempts} tentativas para estabilizar.`
              });
            }
          } else {
            product = livePreview;
            stats.detailFailures += 1;
            warnings.push({
              produto: descriptor.name,
              motivo: descriptor.priceFrom
                ? 'Produto mostra "A partir de", mas o detalhe não abriu; o Hermes manteve o menor preço exibido no card e não inventou complementos.'
                : "Detalhe não abriu; o Hermes manteve os dados seguros exibidos no card."
            });
          }
        }
      } catch (error) {
        persist();
        if (cloudfrontBlocked() || /CloudFront 403/i.test(String(error?.message || error))) throw error;
        stats.detailFailures += 1;
        warnings.push({ produto: descriptor.name, motivo: `Falha ao ler detalhe: ${error?.message || error}` });
      } finally {
        if (dialog) {
          await closeDialog(dialog);
          await sleep(randomBetween(190, 310));
        }
      }

      rows.push(...rowsForProduct(product));
      stats.exportedProducts += 1;
      stats.done += 1;
      processed.add(itemKey);
      persist();
    };

    const processCatalog = async () => {
      for (const category of catalog.categories) {
        stopCheck();
        assertPageHealthy();
        const products = categoryProducts(category);
        if (!products.length) continue;
        const catKey = categoryKey(category);

        if (informationalCategory(category, products)) {
          for (const descriptor of products) {
            const itemKey = `product::${productKey(descriptor)}`;
            if (!processed.has(itemKey)) {
              processed.add(itemKey);
              stats.done += 1;
              stats.ignoredInformational += 1;
            }
          }
          if (!processed.has(catKey)) {
            processed.add(catKey);
            warnings.push({ motivo: `Categoria informativa "${category}" ignorada (${products.length} item(ns) de R$ 0,00).` });
          }
          persist();
          continue;
        }

        if (!processed.has(catKey)) {
          rows.push({ tipo: "Categoria", nome: category });
          processed.add(catKey);
          persist();
        }

        for (const descriptor of products) await processProduct(descriptor);
      }
    };

    await processCatalog();

    // Segunda leitura obrigatória: se algum item só apareceu depois de a página
    // ter sido percorrida/reativada pelos drawers, ele entra na mesma execução.
    notify("Takeat: conferindo se algum produto apareceu tardiamente...");
    const verifiedCatalog = await discoverFullCatalog({ seed: catalog, maxSweeps: 2 });
    const oldKeys = new Set(catalog.products.map(productKey));
    const lateProducts = verifiedCatalog.products.filter(product => !oldKeys.has(productKey(product)));

    if (lateProducts.length) {
      stats.lateDiscovered += lateProducts.length;
      warnings.push({
        motivo: `Takeat: ${lateProducts.length} produto(s) adicional(is) apareceram na verificação final e foram incluídos automaticamente.`
      });
      catalog = verifiedCatalog;
      total = catalog.products.length;
      notify(`Takeat: ${lateProducts.length} item(ns) tardio(s) encontrado(s); completando extração...`, stats.done, total);
      await processCatalog();
    } else {
      catalog = verifiedCatalog;
      total = catalog.products.length;
    }

    if (!stats.exportedProducts) throw new Error("Takeat: nenhuma categoria comercial com produtos foi encontrada.");

    const expectedCommercialProducts = catalog.categories.reduce((sum, category) => {
      const products = categoryProducts(category);
      return sum + (informationalCategory(category, products) ? 0 : products.length);
    }, 0);
    const rawProductCount = rows.filter(item => item && item.tipo === "Produto").length;
    if (rawProductCount !== expectedCommercialProducts) {
      warnings.push({
        motivo: `Validação Takeat: a varredura completa encontrou ${expectedCommercialProducts} produto(s) comerciais, mas ${rawProductCount} foram gravados. Execute novamente para completar os itens ausentes.`
      });
    }

    clearCheckpoint();
    notify(`Takeat: concluído com ${stats.exportedProducts} produto(s).`, total, total);
    console.log("Hermes Takeat:", {
      categories: catalog.categories.length,
      products: stats.exportedProducts,
      expectedCommercialProducts,
      details: stats.openedDetails,
      complements: stats.groupsFound,
      priceFrom: stats.fromPrices,
      detailRetries: stats.detailRetries,
      detailFailures: stats.detailFailures,
      detailRequests: stats.detailRequests,
      ignoredInformational: stats.ignoredInformational,
      lateDiscovered: stats.lateDiscovered,
      cardRelocations: stats.cardRelocations,
      anti403: true,
      fullCatalogSweep: true,
      rows: rows.length
    });

    return {
      nomeArquivo: `catalogo_takeat_${storeSlug() || "cardapio"}`,
      dadosBrutos: rows,
      avisos: warnings,
      takeatScan: {
        categories: catalog.categories.length,
        products: stats.exportedProducts,
        expectedCommercialProducts,
        details: stats.openedDetails,
        complements: stats.groupsFound,
        priceFrom: stats.fromPrices,
        detailRetries: stats.detailRetries,
        detailFailures: stats.detailFailures,
        detailRequests: stats.detailRequests,
        ignoredInformational: stats.ignoredInformational,
        lateDiscovered: stats.lateDiscovered,
        cardRelocations: stats.cardRelocations,
        anti403: true,
        fullCatalogSweep: true
      }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.TakeatDebug = {
    platformDetected,
    isModernLayout,
    categorySections,
    waitForStableCatalog,
    parseCard,
    parseGroups,
    parseModernGroups,
    parseDialog,
    parseLimits,
    money,
    storeName,
    cloudfrontBlocked,
    catalogFingerprint
  };
})();
