(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "gesfood";
  const Utils = window.CardapioExt.Utils;
  const clean = (v) => {
    const s = v == null ? "" : String(v);
    return Utils?.limparSeguro ? Utils.limparSeguro(s) : s.replace(/\s+/g, " ").trim();
  };
  const normalize = (v) => clean(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stop = () => { if (window.__CARDAPIO_STOP__) throw new Error("Extração GesFood cancelada pelo usuário."); };
  const notify = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };

  function money(v) {
    const raw = clean(v);
    const m = raw.match(/(?:R\$\s*)?(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+[.,]\d{2})/);
    if (!m) return "0,00";
    let s = m[1].replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "0,00";
  }

  function abs(v) {
    const s = clean(v);
    if (!s || /^data:|^blob:/i.test(s)) return "";
    try { return new URL(s, location.href).href; } catch (_) { return s; }
  }

  function safeName(v) {
    return normalize(v).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "gesfood";
  }

  function row(type, extra = {}) {
    return { tipo: type, nome: "", descricao: "", valor: "", valorCusto: "", valorPromocional: "", imagem: "", codigoPDV: "", disponibilidade: "", tipoComplemento: "", qtdeMinima: "", qtdeMaxima: "", calculoComplementos: "", reaproveitar: "", ...extra };
  }

  function priceParts(root) {
    const oldEl = root?.querySelector?.(".product-card-price-old,.product-modal-price-old,[class*='price-old'],[class*='old-price']");
    const promoEl = root?.querySelector?.(".product-card-price-promo,.promocao-modal-price-promo,[class*='price-promo'],[class*='promo-price']");
    const mainEl = root?.querySelector?.(".product-card-price,.product-modal-price,[class*='price']");
    const oldValue = oldEl ? money(oldEl.textContent) : "";
    const promoValue = promoEl ? money(promoEl.textContent) : "";
    const mainValue = mainEl ? money(mainEl.textContent) : "0,00";
    if (oldValue && promoValue && oldValue !== promoValue) return { value: oldValue, promo: promoValue };
    if (oldValue && mainValue && oldValue !== mainValue) return { value: oldValue, promo: mainValue };
    return { value: mainValue, promo: "" };
  }

  function visibleModal() {
    const modal = document.querySelector(".product-modal");
    if (!modal) return null;
    const st = getComputedStyle(modal);
    const r = modal.getBoundingClientRect();
    if (st.display === "none" || st.visibility === "hidden" || r.width < 10 || r.height < 10) return null;
    return modal;
  }

  async function waitModal(expectedName, timeout = 3500) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      stop();
      const modal = visibleModal();
      const name = clean(modal?.querySelector(".product-modal-name")?.textContent);
      const skeleton = modal?.querySelector(".product-modal-complementos-skeleton,.skeleton");
      if (modal && name && (!expectedName || normalize(name) === normalize(expectedName)) && !skeleton) return modal;
      await sleep(80);
    }
    return visibleModal();
  }

  async function closeModal() {
    const modal = visibleModal();
    const btn = modal?.querySelector(".product-modal-close,[aria-label='Fechar']");
    try { btn?.click(); } catch (_) {}
    for (let i = 0; i < 12 && visibleModal(); i++) await sleep(50);
  }

  function parseLimit(text, fallbackMax = 1) {
    const t = normalize(text);
    let min = /obrigatorio|required/.test(t) ? 1 : 0;
    let max = fallbackMax;
    const nums = [...String(text || "").matchAll(/\d+/g)].map((m) => Number(m[0])).filter(Number.isFinite);
    const minMatch = t.match(/min(?:imo)?\D*(\d+)/);
    const maxMatch = t.match(/max(?:imo)?\D*(\d+)/);
    if (minMatch) min = Number(minMatch[1]);
    if (maxMatch) max = Number(maxMatch[1]);
    else if (/ate\s+\d+|escolha\s+(?:no\s+maximo\s+)?\d+/.test(t) && nums.length) max = nums[nums.length - 1];
    else if (/\d+\s*\/\s*\d+/.test(t) && nums.length >= 2) max = nums[1];
    if (!Number.isFinite(max) || max < 1) max = 1;
    if (min > max) min = max;
    return { min, max };
  }

  function optionFromRoot(el) {
    const nameEl = el.querySelector(".complemento-item-name,.complemento-radio-name,.complemento-retirar-name,.sabor-list-item-name,.tamanho-name,[class*='option-name'],[class*='item-name']");
    let name = clean(nameEl?.textContent);
    if (!name) {
      const label = el.querySelector("label");
      name = clean(label?.textContent).replace(/R\$\s*[\d.,]+/g, "").trim();
    }
    if (!name) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll("button,input,.complemento-qty-controls").forEach((n) => n.remove());
      name = clean(clone.textContent).replace(/R\$\s*[\d.,]+/g, "").trim();
    }
    const priceEl = el.querySelector(".complemento-item-price,.complemento-radio-price,.sabor-list-item-price,.tamanho-price,[class*='price']");
    const price = priceEl ? money(priceEl.textContent) : money(el.textContent);
    return name ? row("Opcao", { nome: name, valor: price }) : null;
  }

  function parseComplementGroups(modal) {
    const rows = [];
    const warnings = [];
    for (const group of modal.querySelectorAll(".product-modal-complementos .complemento-group,.complemento-group")) {
      const name = clean(group.querySelector(".complemento-group-name")?.textContent) || "Complementos";
      const badge = clean(group.querySelector(".complemento-group-badge")?.textContent);
      const limitText = clean(group.querySelector(".complemento-group-limit")?.textContent);
      const hasRadio = Boolean(group.querySelector("input[type='radio'],.complemento-radio-row"));
      const roots = [...group.querySelectorAll(".complemento-item-row,.complemento-radio-row,.complemento-retirar-row")];
      const options = [];
      const seen = new Set();
      for (const rootEl of roots) {
        const opt = optionFromRoot(rootEl);
        if (!opt) continue;
        const key = `${normalize(opt.nome)}|${opt.valor}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(opt);
      }
      if (!options.length) {
        warnings.push(`GesFood: grupo ${name} ignorado porque não apresentou opções materializadas.`);
        continue;
      }
      const lim = parseLimit(`${badge} ${limitText}`, hasRadio ? 1 : options.length);
      rows.push(row("Complemento", {
        nome: name,
        tipoComplemento: lim.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        qtdeMinima: String(lim.min),
        qtdeMaxima: String(lim.max),
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      }));
      rows.push(...options);
    }
    return { rows, warnings };
  }

  function parseSizes(modal) {
    const roots = [...modal.querySelectorAll(".product-modal-tamanho-option")];
    if (!roots.length) return [];
    const options = roots.map(optionFromRoot).filter(Boolean);
    if (!options.length) return [];
    return [row("Complemento", { nome: clean(modal.querySelector(".product-modal-tamanhos-label")?.textContent) || "Tamanho", tipoComplemento: "Apenas uma opcao", qtdeMinima: "1", qtdeMaxima: "1", calculoComplementos: "Soma", reaproveitar: "Nao" }), ...options];
  }

  function parseFlavors(modal) {
    const roots = [...modal.querySelectorAll(".product-modal-sabores .sabor-list-item,.product-modal-sabores-add .sabor-list-item")];
    if (!roots.length) return [];
    const seen = new Set();
    const options = [];
    for (const el of roots) {
      const opt = optionFromRoot(el);
      if (!opt) continue;
      opt.imagem = abs(el.querySelector("img")?.currentSrc || el.querySelector("img")?.src || "");
      const key = `${normalize(opt.nome)}|${opt.valor}`;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push(opt);
    }
    if (!options.length) return [];
    const hint = clean(modal.querySelector(".sabores-add-pill,.sabores-add-label,.sabores-add-title")?.textContent);
    const lim = parseLimit(hint, 1);
    return [row("Complemento", { nome: "Sabores", tipoComplemento: lim.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao", qtdeMinima: String(lim.min), qtdeMaxima: String(lim.max), calculoComplementos: "Mais cara", reaproveitar: "Nao" }), ...options];
  }

  function cardData(card, category) {
    const name = clean(card.querySelector(".product-card-name")?.textContent);
    const description = clean(card.querySelector(".product-card-desc")?.textContent);
    const img = card.querySelector(".product-card-image img,img");
    const image = abs(img?.currentSrc || img?.src || img?.getAttribute("src") || "");
    const priceText = clean(card.querySelector(".product-card-price")?.textContent);
    const prices = priceParts(card);
    return { category, card, name, description, image, priceText, ...prices };
  }

  async function extractProduct(item, index, total, warnings) {
    stop();
    notify(`GesFood: lendo ${item.name} (${index + 1}/${total})...`, index + 1, total);
    let modal = null;
    try {
      item.card.scrollIntoView({ block: "center", behavior: "auto" });
      item.card.click();
      modal = await waitModal(item.name);
    } catch (_) {}

    let name = item.name;
    let description = item.description;
    let image = item.image;
    let value = item.value;
    let promo = item.promo;
    let extraRows = [];

    if (modal) {
      name = clean(modal.querySelector(".product-modal-name")?.textContent) || name;
      description = clean(modal.querySelector(".product-modal-desc")?.textContent) || description;
      image = abs(modal.querySelector(".product-modal-photo-wrap img")?.currentSrc || modal.querySelector(".product-modal-photo-wrap img")?.src || "") || image;
      const prices = priceParts(modal);
      if (prices.value !== "0,00" || value === "0,00") value = prices.value;
      if (prices.promo) promo = prices.promo;

      const sizes = parseSizes(modal);
      const flavors = parseFlavors(modal);
      const comps = parseComplementGroups(modal);
      warnings.push(...comps.warnings.map((w) => `${name}: ${w}`));
      extraRows = [...sizes, ...flavors, ...comps.rows];

      // GesFood exibe os preços de tamanhos como preço final. Para produtos "a partir de"
      // o valor precisa nascer zerado para o complemento formar corretamente o preço.
      if (sizes.length || /a\s+partir\s+de/i.test(item.priceText)) value = "0,00";
      await closeModal();
    } else {
      warnings.push(`${name}: modal não abriu/estabilizou; Hermes manteve os dados visíveis do card.`);
    }

    return [row("Produto", { nome: name, descricao: description, valor: value || "0,00", valorPromocional: promo || "", imagem: image }), ...extraRows];
  }

  async function extract() {
    if (!/(?:^|\.)gesfood\.com\.br$/i.test(location.hostname) && !document.querySelector(".product-section .product-card")) {
      throw new Error("GesFood não detectado nesta página.");
    }
    const sections = [...document.querySelectorAll(".product-section")];
    if (!sections.length) throw new Error("GesFood: nenhuma categoria de produtos foi encontrada.");

    const catalog = [];
    for (const section of sections) {
      const category = clean(section.querySelector(".product-section-title")?.textContent) || "Cardápio";
      for (const card of section.querySelectorAll(".product-card")) {
        const data = cardData(card, category);
        if (data.name) catalog.push(data);
      }
    }
    if (!catalog.length) throw new Error("GesFood: nenhum produto foi encontrado.");

    const rows = [];
    const warnings = [];
    let lastCategory = "";
    for (let i = 0; i < catalog.length; i++) {
      const item = catalog[i];
      if (item.category !== lastCategory) {
        rows.push(row("Categoria", { nome: item.category }));
        lastCategory = item.category;
      }
      rows.push(...await extractProduct(item, i, catalog.length, warnings));
      await sleep(60);
    }

    const company = clean(document.querySelector(".cardapio-hero-title")?.textContent) || clean(document.title).replace(/\s*[-–]\s*Delivery.*$/i, "") || location.hostname.split(".")[0];
    const complements = rows.filter((r) => r.tipo === "Complemento").length;
    const options = rows.filter((r) => r.tipo === "Opcao").length;
    notify(`GesFood: ${catalog.length} produtos, ${complements} complementos e ${options} opções encontrados.`, catalog.length, catalog.length);

    return {
      nomeArquivo: `catalogo_gesfood_${safeName(company)}`,
      dadosBrutos: rows,
      avisos: warnings,
      meta: { products: catalog.length, complements, options }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
