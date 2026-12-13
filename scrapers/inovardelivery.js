(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "inovardelivery";
  const Utils = window.CardapioExt.Utils;

  const clean = (v) => {
    const s = v == null ? "" : String(v);
    return Utils?.limparSeguro ? Utils.limparSeguro(s) : s.replace(/\s+/g, " ").trim();
  };
  const normalize = (v) => clean(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stop = () => { if (window.__CARDAPIO_STOP__) throw new Error("Extração Inovar Delivery cancelada pelo usuário."); };
  const notify = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };

  function row(type, extra = {}) {
    return {
      tipo: type, nome: "", descricao: "", valor: "", valorCusto: "", valorPromocional: "",
      imagem: "", codigoPDV: "", disponibilidade: "", tipoComplemento: "", qtdeMinima: "",
      qtdeMaxima: "", calculoComplementos: "", reaproveitar: "", ...extra
    };
  }

  function safeName(v) {
    return normalize(v).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "inovardelivery";
  }

  function abs(v) {
    const s = clean(v);
    if (!s || /^(?:data:|blob:)/i.test(s)) return "";
    try { return new URL(s, location.href).href; } catch (_) { return s; }
  }

  function money(v) {
    if (typeof v === "number" && Number.isFinite(v)) return v.toFixed(2).replace(".", ",");
    const raw = clean(v);
    if (!raw) return "0,00";
    const m = raw.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/);
    if (!m) return "0,00";
    let s = m[0];
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "0,00";
  }

  function calcFromPricingType(value) {
    const type = clean(value).toUpperCase();
    if (type === "B") return "Mais cara";
    if (type === "M") return "Media";
    return "Soma";
  }

  function cardImage(card) {
    const img = card.querySelector(".list-card-image img, img.item-img, img");
    return abs(img?.currentSrc || img?.src || img?.getAttribute("src") || "");
  }

  function cardData(card, category) {
    const name = clean(card.querySelector(".product-title")?.textContent);
    const description = clean(card.querySelector(".product-description")?.textContent);
    const priceText = clean(card.querySelector(".time .text-green, .text-green")?.textContent);
    const route = clean(card.querySelector(".product-card")?.getAttribute("data-url") || card.getAttribute("data-url"));
    return { category, card, name, description, value: money(priceText), image: cardImage(card), route };
  }

  function findProductImage(root) {
    const selectors = [
      ".product-image", ".modal-product-image img", ".product-info img", "figure img", ".modal-body img"
    ];
    for (const selector of selectors) {
      const img = root.querySelector(selector);
      const src = abs(img?.currentSrc || img?.src || img?.getAttribute?.("src") || "");
      if (src) return src;
    }
    return "";
  }

  function groupRequired(group) {
    const attr = clean(group.getAttribute("data-is-required"));
    if (/^(?:1|true|yes|sim|required)$/i.test(attr)) return true;
    const text = clean(group.querySelector(".product-header-item")?.textContent || group.textContent);
    if (/\bobrigat[oó]ri[oa]\b/i.test(text)) return true;
    if (/\bopcional\b/i.test(text)) return false;
    return false;
  }

  function optionFromLabel(label) {
    const named = label.querySelector("[data-name]");
    let name = clean(named?.getAttribute("data-name"));
    if (!name) name = clean(label.querySelector("p")?.textContent);
    if (!name) {
      const clone = label.cloneNode(true);
      clone.querySelectorAll("button,input,svg,.fs-16,.text-color").forEach((el) => el.remove());
      name = clean(clone.textContent);
    }
    const priced = label.querySelector("[data-price]");
    const price = priced ? money(priced.getAttribute("data-price")) : money(label.querySelector(".text-color")?.textContent || label.textContent);
    const image = abs(label.querySelector("img")?.currentSrc || label.querySelector("img")?.src || "");
    return name ? row("Opcao", { nome: name, valor: price, imagem: image }) : null;
  }

  function parseGroups(root, productName) {
    const rows = [];
    const warnings = [];
    let unnamedIndex = 0;

    for (const group of root.querySelectorAll(".group-product")) {
      stop();
      let name = clean(group.querySelector(".product-header-item h6")?.textContent);
      if (!name) {
        unnamedIndex += 1;
        name = unnamedIndex === 1 ? "Adicionais" : `Adicionais ${unnamedIndex}`;
      }

      const content = group.querySelector(".product-content:not(.hidden)") || group.querySelector(".product-content");
      const labels = [...group.querySelectorAll("label.product-content-item")];
      const options = [];
      const seen = new Set();
      for (const label of labels) {
        const opt = optionFromLabel(label);
        if (!opt) continue;
        const key = `${normalize(opt.nome)}|${opt.valor}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(opt);
      }

      // Alguns layouts usam inputs sem <label> externo.
      if (!options.length) {
        for (const input of group.querySelectorAll("input[data-name][data-price]")) {
          const optName = clean(input.getAttribute("data-name"));
          if (!optName) continue;
          const opt = row("Opcao", { nome: optName, valor: money(input.getAttribute("data-price")) });
          const key = `${normalize(opt.nome)}|${opt.valor}`;
          if (seen.has(key)) continue;
          seen.add(key);
          options.push(opt);
        }
      }

      if (!options.length) {
        warnings.push(`${productName}: grupo ${name} ignorado porque não apresentou opções materializadas.`);
        continue;
      }

      const required = groupRequired(group);
      const rawMin = Number(group.getAttribute("data-min-total"));
      const rawMax = Number(group.getAttribute("data-max-total"));
      const min = required ? (Number.isFinite(rawMin) && rawMin >= 0 ? rawMin : 1) : 0;
      const max = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : (group.querySelector("input[type='radio']") ? 1 : options.length);
      const repeatable = Boolean(group.querySelector(".optional-quantity, [data-component='counter'] input[data-item='total']"));
      const type = max <= 1 ? "Apenas uma opcao" : (repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao");
      const pricingType = content?.getAttribute("data-pricing-type") || group.getAttribute("data-pricing-type") || "I";

      rows.push(row("Complemento", {
        nome: name,
        tipoComplemento: type,
        qtdeMinima: String(min),
        qtdeMaxima: String(max),
        calculoComplementos: calcFromPricingType(pricingType),
        reaproveitar: "Nao"
      }));
      rows.push(...options);
    }

    return { rows, warnings };
  }

  async function fetchDetail(route) {
    if (!route) return null;
    const response = await fetch(abs(route), {
      method: "POST",
      credentials: "include",
      headers: { "X-Requested-With": "XMLHttpRequest", "Accept": "application/json, text/javascript, */*; q=0.01" }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    let html = "";
    try {
      const json = JSON.parse(text);
      html = typeof json?.html === "string" ? json.html : "";
    } catch (_) {
      html = text;
    }
    if (!html) return null;
    return new DOMParser().parseFromString(html, "text/html");
  }

  async function extractProduct(item, index, total, warnings) {
    stop();
    notify(`Inovar Delivery: lendo ${item.name} (${index + 1}/${total})...`, index + 1, total);

    let doc = null;
    try {
      doc = await fetchDetail(item.route);
    } catch (error) {
      warnings.push(`${item.name}: detalhe não pôde ser carregado (${error?.message || error}); dados do card foram mantidos.`);
    }

    let name = item.name;
    let description = item.description;
    let value = item.value || "0,00";
    let image = item.image;
    let extraRows = [];

    if (doc) {
      const modal = doc.querySelector("#add-product") || doc.body;
      name = clean(modal.querySelector(".product-info .product-title, .modal-product-header h4, .product-title")?.textContent) || name;
      description = clean(modal.querySelector(".product-info .product-description, .product-description")?.textContent) || description;
      const modalPrice = clean(modal.querySelector(".product-info .time .text-green, #add-product-to-cart")?.textContent);
      if (modalPrice) value = money(modalPrice) || value;
      image = findProductImage(modal) || image;

      const groups = parseGroups(modal, name);
      extraRows = groups.rows;
      warnings.push(...groups.warnings);
    }

    return [row("Produto", { nome: name, descricao: description, valor: value, imagem: image }), ...extraRows];
  }

  async function extract() {
    const detected = /(?:^|\.)inovardelivery\.com$/i.test(location.hostname) ||
      (document.querySelector("#category-list .product-card[data-url*='/carrinho/item/']") && /cdn\.inovardelivery\.com|inovarmenu\.s3/i.test(document.documentElement.innerHTML));
    if (!detected) throw new Error("Inovar Delivery não detectado nesta página.");

    const categoryList = document.querySelector("#category-list") || document;
    const catalog = [];
    let currentCategory = "Cardápio";
    for (const child of categoryList.children) {
      stop();
      if (child.matches?.("h5.category-title, .category-title")) {
        const clone = child.cloneNode(true);
        clone.querySelectorAll("small,.category-divisor").forEach((el) => el.remove());
        currentCategory = clean(clone.textContent) || currentCategory;
        continue;
      }
      if (!child.matches?.(".product-list, [id^='category-']")) continue;
      for (const wrapper of child.querySelectorAll(".product-item")) {
        const data = cardData(wrapper, currentCategory);
        if (data.name) catalog.push(data);
      }
    }

    // Fallback para pequenas variações do HTML.
    if (!catalog.length) {
      for (const section of document.querySelectorAll("#category-list .product-list")) {
        const id = clean(section.id);
        const heading = id ? document.querySelector(`.category-title[data-target='#${CSS.escape(id)}']`) : null;
        let category = clean(heading?.childNodes?.[0]?.textContent) || "Cardápio";
        for (const wrapper of section.querySelectorAll(".product-item")) {
          const data = cardData(wrapper, category);
          if (data.name) catalog.push(data);
        }
      }
    }

    if (!catalog.length) throw new Error("Inovar Delivery: nenhum produto foi encontrado no catálogo.");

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
      await sleep(35);
    }

    const company = clean(document.querySelector('meta[property="og:site_name"]')?.getAttribute("content")) ||
      clean(document.querySelector(".restaurant-detailed-header-left")?.textContent).replace(/FECHADO|ABERTO/gi, "") ||
      clean(document.title) || location.hostname.split(".")[0];
    const complements = rows.filter((r) => r.tipo === "Complemento").length;
    const options = rows.filter((r) => r.tipo === "Opcao").length;
    notify(`Inovar Delivery: ${catalog.length} produtos, ${complements} complementos e ${options} opções encontrados.`, catalog.length, catalog.length);

    return {
      nomeArquivo: `catalogo_inovardelivery_${safeName(company)}`,
      dadosBrutos: rows,
      avisos: warnings,
      meta: { products: catalog.length, complements, options }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
