(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "pedicook";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value);
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise(resolve => setTimeout(resolve, ms));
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

  function num(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    let raw = clean(value).replace(/R\$/gi, "").replace(/\s/g, "");
    if (!raw) return null;
    if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  function money(value, fallback = "") {
    const n = num(value);
    return n == null ? fallback : n.toFixed(2).replace(".", ",");
  }

  function slugFile(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
  }

  function normalizeImage(raw) {
    const value = clean(raw);
    if (!value || /placeholder|no[-_ ]?image/i.test(value)) return "";
    try { return new URL(value, location.href).href; } catch (_) { return value; }
  }

  function platformDetected() {
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)pedicook\.com$/i.test(location.hostname) ||
      (/pedifood/i.test(document.querySelector('meta[name="author"]')?.content || "") &&
        document.querySelector('.plus-setting[data-id]')) ||
      (html.includes('/slug/show_prod') && document.querySelector('.plus-setting[data-id]'))
    );
  }

  function storeName() {
    const candidates = [
      document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content,
      document.querySelector('meta[property="og:title"]')?.content,
      document.querySelector("h1")?.textContent,
      document.title
    ];
    for (const candidate of candidates) {
      const value = clean(candidate).replace(/\s*[|–—-]\s*Card[aá]pio\s+digital.*$/i, "");
      if (value) return value;
    }
    return clean(location.pathname.split("/").filter(Boolean)[0]) || "pedicook";
  }

  function storeBrandImages() {
    const urls = new Set();
    const selectors = [
      'meta[property="og:image"]',
      'link[rel~="apple-touch-icon"]'
    ];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      const raw = el?.content || el?.href || el?.getAttribute?.("content") || el?.getAttribute?.("href") || "";
      const url = normalizeImage(raw);
      if (url) urls.add(url);
    }
    return urls;
  }

  function isStoreBrandImage(raw) {
    const url = normalizeImage(raw);
    if (!url) return false;

    // Pedicook usa a logo da empresa como fallback quando um produto não tem foto.
    // Esses arquivos ficam no diretório /media/{empresa}/logo/ e não devem virar
    // imagem do produto no importável.
    try {
      const parsed = new URL(url, location.href);
      if (/\/media\/[^/]+\/logo\//i.test(parsed.pathname)) return true;
    } catch (_) {
      if (/\/media\/[^/]+\/logo\//i.test(url)) return true;
    }

    return storeBrandImages().has(url);
  }

  function cardImage(card) {
    const img = card?.querySelector('.div-prod-img img[src], img.img-prod[src], img[src]');
    const url = normalizeImage(img?.currentSrc || img?.src || img?.getAttribute("src") || "");
    return isStoreBrandImage(url) ? "" : url;
  }

  function categoryNameFromHeader(header) {
    if (!header) return "";
    const clone = header.cloneNode(true);
    clone.querySelectorAll("button, i, svg, .badge, .count").forEach(el => el.remove());
    return clean(clone.textContent);
  }

  function discoverCatalog() {
    const accordion = document.querySelector("#accordion") || document.querySelector("main") || document.body;
    const rows = [];
    const seenNodes = new Set();
    let currentCategory = "Cardápio";

    const directChildren = Array.from(accordion.children || []);
    for (const child of directChildren) {
      stopCheck();
      if (child.matches?.(".div-group, [class*='div-group-height']")) {
        currentCategory = categoryNameFromHeader(child) || currentCategory;
        continue;
      }

      const cards = Array.from(child.querySelectorAll?.('.plus-setting[data-id]') || []);
      for (const card of cards) {
        if (seenNodes.has(card)) continue;
        seenNodes.add(card);
        const id = clean(card.getAttribute("data-id"));
        const name = clean(card.getAttribute("data-name") || card.querySelector(".product")?.textContent);
        if (!id || !name) continue;
        rows.push({
          category: currentCategory || "Cardápio",
          id,
          name,
          description: clean(card.getAttribute("data-description") || card.querySelector(".description")?.textContent),
          psize: clean(card.getAttribute("data-psize") || "0"),
          price: card.getAttribute("data-price"),
          priceb: card.getAttribute("data-priceb"),
          pricep: card.getAttribute("data-pricep"),
          pricem: card.getAttribute("data-pricem"),
          priceg: card.getAttribute("data-priceg"),
          pricegg: card.getAttribute("data-pricegg"),
          image: cardImage(card),
          card
        });
      }
    }

    // Fallback para layouts que não usem os filhos diretos do #accordion.
    for (const card of Array.from(document.querySelectorAll('.plus-setting[data-id]'))) {
      if (seenNodes.has(card)) continue;
      const id = clean(card.getAttribute("data-id"));
      const name = clean(card.getAttribute("data-name") || card.querySelector(".product")?.textContent);
      if (!id || !name) continue;
      let category = "Cardápio";
      const group = card.closest('[id^="collapse"]');
      const prev = group?.previousElementSibling;
      if (prev) category = categoryNameFromHeader(prev) || category;
      rows.push({
        category,
        id,
        name,
        description: clean(card.getAttribute("data-description") || card.querySelector(".description")?.textContent),
        psize: clean(card.getAttribute("data-psize") || "0"),
        price: card.getAttribute("data-price"),
        priceb: card.getAttribute("data-priceb"),
        pricep: card.getAttribute("data-pricep"),
        pricem: card.getAttribute("data-pricem"),
        priceg: card.getAttribute("data-priceg"),
        pricegg: card.getAttribute("data-pricegg"),
        image: cardImage(card),
        card
      });
      seenNodes.add(card);
    }

    return rows;
  }

  function sendMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, error: "Resposta vazia do background." });
        });
      } catch (error) {
        resolve({ ok: false, error: error?.message || String(error) });
      }
    });
  }

  async function fetchDetailsViaMain(products) {
    const unique = [];
    const seen = new Set();
    for (const product of products) {
      const key = `${product.id}::${product.psize}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push({ id: product.id, psize: product.psize });
    }

    const details = new Map();
    const batchSize = 16;
    for (let start = 0; start < unique.length; start += batchSize) {
      stopCheck();
      const batch = unique.slice(start, start + batchSize);
      const end = Math.min(unique.length, start + batch.length);
      notify(`Pedicook: carregando detalhes ${start + 1}–${end} de ${unique.length}...`, end, unique.length);
      const response = await sendMessage({ type: "HERMES_PEDICOOK_PRODUCTS", items: batch });
      if (!response?.ok || !Array.isArray(response.results)) continue;
      for (const item of response.results) {
        if (!item?.id) continue;
        details.set(`${item.id}::${clean(item.psize || "0")}`, item);
      }
    }
    return details;
  }

  function groupType(max) {
    const n = Number.parseInt(max, 10);
    if (Number.isFinite(n) && n <= 1) return "Apenas uma opcao";
    // No Pedicook, grupos com max > 1 usam botões +/- por opção e portanto
    // permitem repetir a mesma opção até atingir o limite do grupo.
    return "Mais de uma opcao com repeticao";
  }

  function optionImage(option) {
    const filename = clean(option?.img_url || option?.image || "");
    if (!filename) return "";
    if (/^https?:\/\//i.test(filename)) return normalizeImage(filename);
    const companyId = clean(option?.company_id || "");
    if (!companyId) return normalizeImage(filename);
    const folder = option?.img_url ? "complement_images" : "products_images";
    return normalizeImage(`/media/${encodeURIComponent(companyId)}/${folder}/${filename}`);
  }

  function jsonGroupToModel(group) {
    if (!group || !Array.isArray(group.product) || !group.product.length) return null;
    const min = Math.max(0, Number.parseInt(group.min, 10) || 0);
    let max = Number.parseInt(group.max, 10);
    if (!Number.isFinite(max) || max < 1) max = Math.max(1, group.product.length);
    const options = group.product.map(option => ({
      id: clean(option?.id),
      name: clean(option?.name),
      description: clean(option?.description),
      value: Number(option?.add_price) === 1 ? money(option?.price, "0,00") : "0,00",
      image: optionImage(option)
    })).filter(option => option.name);
    if (!options.length) return null;
    return {
      id: clean(group.id),
      name: clean(group.name) || "Opções",
      min: Math.min(min, max),
      max,
      type: groupType(max),
      calculoComplementos: "Soma",
      options
    };
  }

  function sizeLabel(type) {
    const key = clean(type).toLowerCase();
    return ({ b: "Brotinho", p: "Pequena", m: "Média", g: "Grande", gg: "GG" })[key] || clean(type) || "Tamanho";
  }

  function variantOptions(detail, psize) {
    if (!detail) return [];
    if (String(psize) === "1" && Array.isArray(detail.price)) {
      return detail.price
        .filter(row => Array.isArray(row) && num(row[0]) > 0)
        .map(row => ({ key: clean(row[1]), name: sizeLabel(row[1]), value: money(row[0], "0,00") }));
    }
    if (String(psize) === "2" && Array.isArray(detail.compl_g)) {
      return detail.compl_g
        .filter(row => clean(row?.name) && num(row?.price) > 0)
        .map(row => ({ key: clean(row.id), name: clean(row.name), value: money(row.price, "0,00") }));
    }
    return [];
  }

  function variantBaseGroup(detail, psize) {
    const options = variantOptions(detail, psize);
    if (!options.length) return null;
    return {
      id: "pedicook-size",
      name: String(psize) === "1" ? "Selecione o tamanho" : "Selecione 1 opção",
      min: 1,
      max: 1,
      type: "Apenas uma opcao",
      calculoComplementos: "Soma",
      options: options.map(option => ({ id: option.key, name: option.name, description: "", value: option.value, image: "" }))
    };
  }

  function extraGroupsFromVariantDetail(detail) {
    const groups = [];
    if (Array.isArray(detail?.flavors_products) && detail.flavors_products.length) {
      const max = Math.max(1, Number.parseInt(detail.flavors_qt, 10) || 1);
      groups.push({
        id: "pedicook-flavors",
        name: "Deseja combinar mais sabores?",
        min: 0,
        max,
        type: groupType(max),
        calculoComplementos: "Media",
        options: detail.flavors_products.map(option => ({
          id: clean(option?.id),
          name: clean(option?.name),
          description: clean(option?.description),
          value: money(option?.price, "0,00"),
          image: optionImage(option)
        })).filter(option => option.name)
      });
    }
    for (const group of Array.isArray(detail?.compl) ? detail.compl : []) {
      const model = jsonGroupToModel(group);
      if (model) groups.push(model);
    }
    return groups;
  }

  function groupSignature(group) {
    return JSON.stringify({
      name: clean(group?.name).toLowerCase(),
      min: Number(group?.min || 0),
      max: Number(group?.max || 0),
      calc: clean(group?.calculoComplementos).toLowerCase(),
      options: (group?.options || []).map(o => ({
        name: clean(o?.name).toLowerCase(),
        value: clean(o?.value),
        description: clean(o?.description).toLowerCase()
      })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    });
  }

  function commonVariantGroups(variantDetails, variantKeys) {
    if (!variantKeys.length) return { groups: [], conditionalCount: 0 };
    const perVariant = variantKeys.map(key => extraGroupsFromVariantDetail(variantDetails?.[key] || {}));
    if (!perVariant.length) return { groups: [], conditionalCount: 0 };

    const counts = new Map();
    const models = new Map();
    for (const groups of perVariant) {
      const local = new Set();
      for (const group of groups) {
        const sig = groupSignature(group);
        if (local.has(sig)) continue;
        local.add(sig);
        counts.set(sig, (counts.get(sig) || 0) + 1);
        if (!models.has(sig)) models.set(sig, group);
      }
    }

    const common = [];
    let conditionalCount = 0;
    for (const [sig, count] of counts) {
      if (count === perVariant.length) common.push(models.get(sig));
      else conditionalCount += 1;
    }
    return { groups: common, conditionalCount };
  }

  function appendGroupRows(rows, group) {
    if (!group || !Array.isArray(group.options) || !group.options.length) return;
    rows.push({
      tipo: "Complemento",
      nome: group.name,
      tipoComplemento: group.type || groupType(group.max),
      qtdeMinima: String(Math.max(0, Number.parseInt(group.min, 10) || 0)),
      qtdeMaxima: String(Math.max(1, Number.parseInt(group.max, 10) || 1)),
      calculoComplementos: group.calculoComplementos || "Soma",
      reaproveitar: "Nao"
    });
    for (const option of group.options) {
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

  function domGroupName(card) {
    const a = card.querySelector(".card-title a") || card.querySelector(".card-title") || card.querySelector(".card-header");
    if (!a) return "Opções";
    const clone = a.cloneNode(true);
    clone.querySelectorAll(".float-right, i[data-pdk-badge], button, input, label").forEach(el => el.remove());
    return clean(clone.textContent) || "Opções";
  }

  function domOptionFromControl(control) {
    const row = control.closest(".row") || control.closest(".form-group") || control.parentElement?.parentElement;
    if (!row) return null;
    const h6 = row.querySelector("h6.fwb, h6.text-dark, h6");
    const clone = h6?.cloneNode(true);
    clone?.querySelectorAll("button, input, label, .custom-control, .p-compl").forEach(el => el.remove());
    const name = clean(clone?.textContent || "");
    if (!name) return null;
    const add = Number(control.getAttribute("data-add"));
    const price = add === 1 ? money(control.getAttribute("data-price"), "0,00") : "0,00";
    const descNodes = Array.from(row.querySelectorAll("h6.fs13")).filter(el => el !== h6);
    const description = clean(descNodes.map(el => el.textContent).join(" "));
    const img = row.querySelector("img[src]");
    return {
      id: clean(control.getAttribute("data-id") || control.getAttribute("data-type")),
      name,
      description,
      value: price,
      image: normalizeImage(img?.currentSrc || img?.src || "")
    };
  }

  function parseModalGroups(modal) {
    const groups = [];
    for (const card of Array.from(modal.querySelectorAll(".row-sales-compl .card"))) {
      const min = Math.max(0, Number.parseInt(card.getAttribute("data-min"), 10) || 0);
      let max = Number.parseInt(card.getAttribute("data-max"), 10);
      if (!Number.isFinite(max) || max < 1) max = 1;
      const controls = [
        ...Array.from(card.querySelectorAll(".checkbox-compl")),
        ...Array.from(card.querySelectorAll(".p-compl"))
      ];
      const seen = new Set();
      const options = [];
      for (const control of controls) {
        const option = domOptionFromControl(control);
        if (!option) continue;
        const key = `${option.id}::${option.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(option);
      }
      if (!options.length) continue;
      groups.push({
        name: domGroupName(card),
        min,
        max,
        type: groupType(max),
        calculoComplementos: "Soma",
        options
      });
    }
    return groups;
  }

  async function fallbackOpenProduct(product) {
    stopCheck();
    const modal = document.querySelector("#md-product");
    const clickable = product.card?.querySelector(".plus") || product.card;
    if (!modal || !clickable) return null;

    try { clickable.scrollIntoView({ block: "center", behavior: "auto" }); } catch (_) {}
    await sleep(40);
    try { clickable.click(); } catch (_) { return null; }

    const started = Date.now();
    let stable = 0;
    let lastSignature = "";
    while (Date.now() - started < 6500) {
      stopCheck();
      const add = modal.querySelector(`.add-product-cart[data-product="${CSS.escape(product.id)}"]`);
      if (add) {
        const sig = `${modal.querySelectorAll('.row-sales-compl .card').length}|${modal.querySelectorAll('.p-compl,.checkbox-compl').length}|${clean(modal.querySelector('#name-product')?.textContent)}`;
        if (sig === lastSignature) stable += 1;
        else stable = 0;
        lastSignature = sig;
        if (stable >= 2) break;
      }
      await sleep(100);
    }

    const add = modal.querySelector(`.add-product-cart[data-product="${CSS.escape(product.id)}"]`);
    if (!add) return null;
    const base = money(modal.querySelector(".qt-add-cart")?.getAttribute("data-price"), money(product.price, "0,00"));
    const groups = parseModalGroups(modal);

    try {
      const close = modal.querySelector(".md-product-back-btn, [data-dismiss='modal']");
      close?.click();
    } catch (_) {}
    await sleep(70);
    return { base, groups };
  }

  async function buildRows(products, detailMap) {
    const rows = [];
    const warnings = [];
    let currentCategory = "";
    let apiMisses = 0;
    let fallbackSuccess = 0;

    for (let index = 0; index < products.length; index += 1) {
      stopCheck();
      const product = products[index];
      if (product.category !== currentCategory) {
        currentCategory = product.category;
        rows.push({ tipo: "Categoria", nome: currentCategory });
      }

      notify(`Pedicook: ${currentCategory} • ${product.name}`, index + 1, products.length);
      const packet = detailMap.get(`${product.id}::${product.psize}`);
      const detail = packet?.detail || null;
      let groups = [];
      let baseValue = money(detail?.price, money(product.price, "0,00"));
      let promoValue = "";

      if (detail && Number(detail?.day_promo) === 1 && num(detail?.price_promo) > 0) {
        promoValue = money(detail.price_promo, "");
      }

      if (String(product.psize) === "0") {
        for (const group of Array.isArray(detail?.compl) ? detail.compl : []) {
          const model = jsonGroupToModel(group);
          if (model) groups.push(model);
        }
      } else if (detail) {
        baseValue = "0,00";
        const variantGroup = variantBaseGroup(detail, product.psize);
        if (variantGroup) groups.push(variantGroup);
        const variants = variantOptions(detail, product.psize);
        const common = commonVariantGroups(packet?.variantDetails || {}, variants.map(v => v.key));
        groups.push(...common.groups);
        if (common.conditionalCount > 0) {
          warnings.push({
            produto: product.name,
            motivo: `${common.conditionalCount} grupo(s) do Pedicook variam conforme tamanho/opção e não podem ser representados condicionalmente no layout plano; o Hermes manteve apenas grupos comuns a todas as variantes.`
          });
        }
      }

      if (!detail) {
        apiMisses += 1;
        const fallback = await fallbackOpenProduct(product);
        if (fallback) {
          fallbackSuccess += 1;
          baseValue = String(product.psize) === "0" ? fallback.base : "0,00";
          groups = fallback.groups;
        } else {
          warnings.push({ produto: product.name, motivo: "Detalhes/complementos não responderam; exportado apenas com os dados visíveis no card." });
        }
      }

      rows.push({
        tipo: "Produto",
        nome: product.name,
        descricao: product.description || "",
        valor: baseValue || "0,00",
        valorPromocional: promoValue,
        imagem: product.image || "",
        codigoPDV: product.id,
        disponibilidade: "Delivery"
      });
      for (const group of groups) appendGroupRows(rows, group);
    }

    if (apiMisses > 0) {
      warnings.push(`Pedicook: ${apiMisses} detalhe(s) não vieram pela API interna; ${fallbackSuccess} foram recuperados pelo modal.`);
    }
    return { rows, warnings, apiMisses, fallbackSuccess };
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("A página atual não parece ser um cardápio Pedicook.");
    }

    const products = discoverCatalog();
    if (!products.length) {
      throw new Error("Pedicook detectado, mas nenhum produto foi encontrado no catálogo visível.");
    }

    notify(`Pedicook: ${products.length} produto(s) encontrados. Carregando complementos...`, 0, products.length);
    const detailMap = await fetchDetailsViaMain(products);
    const built = await buildRows(products, detailMap);

    console.log("Hermes Pedicook:", {
      products: products.length,
      apiDetails: detailMap.size,
      apiMisses: built.apiMisses,
      fallbackSuccess: built.fallbackSuccess,
      rows: built.rows.length
    });

    return {
      nomeArquivo: `catalogo_pedicook_${slugFile(storeName()) || "extraido"}`,
      dadosBrutos: built.rows,
      avisos: built.warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.PedicookDebug = {
    discoverCatalog,
    jsonGroupToModel,
    variantOptions,
    variantBaseGroup,
    commonVariantGroups,
    parseModalGroups,
    isStoreBrandImage
  };
})();
