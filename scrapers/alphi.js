(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "alphi";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    if (Utils?.limparSeguro) return Utils.limparSeguro(value || "");
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function plain(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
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
        current,
        total,
        message
      });
    } catch (_) {}
  }

  function money(value, fallback = "") {
    const raw = clean(value);
    if (!raw) return fallback;
    const matches = raw.match(/(?:R\$\s*)?-?\d[\d.,]*/g);
    if (!matches?.length) return fallback;

    const tokenRaw = matches.find(item => /\d/.test(item)) || "";
    let token = tokenRaw.replace(/R\$/gi, "").replace(/\s/g, "");
    if (!token) return fallback;

    if (token.includes(",")) token = token.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(token)) token = token.replace(/\./g, "");

    const number = Number(token);
    if (!Number.isFinite(number)) return fallback;
    return number.toFixed(2).replace(".", ",");
  }

  function absoluteUrl(raw, baseUrl) {
    const value = clean(raw);
    if (!value) return "";
    if (/^(?:data:|blob:)/i.test(value)) return "";
    try { return new URL(value, baseUrl || location.href).href; }
    catch (_) { return value; }
  }

  function platformDetected(doc = document, href = location.href) {
    let host = "";
    try { host = new URL(href).hostname; } catch (_) {}
    const html = doc.documentElement?.innerHTML || "";
    return Boolean(
      /(?:^|\.)pedido\.alphi\.com\.br$/i.test(host) ||
      /(?:^|\.)alphi\.com\.br$/i.test(host) ||
      /Alphi/i.test(doc.querySelector('meta[name="description"]')?.content || "") ||
      (html.includes("armazem.alphi.com.br") && html.includes("options-open-modal"))
    );
  }

  function storeName(doc = document) {
    const candidates = [
      doc.querySelector("header .brand .description h2")?.textContent,
      doc.querySelector("header .brand img.app-logo")?.getAttribute("alt"),
      doc.querySelector('meta[property="og:title"]')?.content,
      doc.title
    ];
    for (const candidate of candidates) {
      const value = clean(candidate).replace(/\s*[|\-–—]\s*Alphi.*$/i, "");
      if (value && !/^alphi$/i.test(value)) return value;
    }
    return "loja_alphi";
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

  function directText(node) {
    if (!node) return "";
    let out = "";
    for (const child of node.childNodes || []) {
      if (child.nodeType === Node.TEXT_NODE) out += ` ${child.textContent || ""}`;
    }
    return clean(out) || clean(node.textContent);
  }

  function firstDirectSection(form) {
    return Array.from(form?.children || []).find(child => child?.tagName === "SECTION") || null;
  }

  function outsideModal(node) {
    return !node?.closest?.(".form-group-modal");
  }

  function cardTitle(form) {
    const section = firstDirectSection(form);
    if (!section) return "";
    const candidates = Array.from(section.querySelectorAll("h6"));
    return clean(candidates.find(outsideModal)?.textContent);
  }

  function cardDescription(form) {
    const section = firstDirectSection(form);
    if (!section) return "";
    const candidates = Array.from(section.querySelectorAll(".subtitle small, .subtitle, small"));
    for (const node of candidates) {
      if (!outsideModal(node)) continue;
      const value = clean(node.textContent);
      if (value) return value;
    }
    return "";
  }

  function cardImage(form, baseUrl) {
    const section = firstDirectSection(form);
    if (!section) return "";
    const candidates = Array.from(section.querySelectorAll("img"));
    for (const img of candidates) {
      if (!outsideModal(img)) continue;
      const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "";
      const url = absoluteUrl(src, baseUrl);
      if (url) return url;
    }
    return "";
  }

  function pricesOutsideModal(form) {
    const section = firstDirectSection(form);
    if (!section) return [];
    const values = [];
    const seen = new Set();
    const nodes = Array.from(section.querySelectorAll("span,p,div,strong"));
    for (const node of nodes) {
      if (!outsideModal(node)) continue;
      const text = clean(node.textContent);
      if (!/R\$\s*[\d.,]+/i.test(text)) continue;
      if (Array.from(node.children || []).some(child => /R\$\s*[\d.,]+/i.test(clean(child.textContent)))) continue;
      const value = money(text, "");
      if (!value || seen.has(value)) continue;
      seen.add(value);
      let strike = false;
      try {
        const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
        strike = /line-through/i.test(style?.textDecorationLine || style?.textDecoration || "");
      } catch (_) {}
      values.push({ value, strike, text });
    }
    return values;
  }

  function priceInfo(form) {
    const values = pricesOutsideModal(form);
    const oldValue = values.find(item => item.strike)?.value || "";
    const current = values.find(item => !item.strike)?.value || values[0]?.value || "";
    if (oldValue && current && oldValue !== current) return { value: oldValue, promotional: current };
    return { value: current || oldValue, promotional: "" };
  }

  function optionRow(input, groupRoot) {
    if (!input) return null;

    // Alphi usa `w-100` tanto no container da opção quanto no próprio
    // <label>. Nas bordas o preço fica como irmão do label:
    // <div class="w-100"><label class="... w-100">...</label><span class="price">...</span></div>
    // Portanto, `input.closest(".w-100")` para cedo demais no LABEL e perde
    // o preço. Priorizamos containers DIV e só depois os layouts genéricos.
    const selectors = [
      "div.w-100",
      ".space-between.center-align.border-bottom",
      ".space-between.border-bottom",
      "div.border-bottom"
    ];
    for (const selector of selectors) {
      const row = input.closest(selector);
      if (row && groupRoot.contains(row) && row !== groupRoot) return row;
    }

    // Fallback para variações futuras da Alphi: se o ancestral imediato
    // encontrado for um label, sobe ao primeiro pai que também contenha
    // elementos de preço/opção fora do label.
    let row = input.closest(".w-100, .border-bottom");
    if (row?.tagName === "LABEL" && row.parentElement && groupRoot.contains(row.parentElement)) {
      row = row.parentElement;
    }
    return row && groupRoot.contains(row) ? row : (input.parentElement || null);
  }

  function optionName(row, input) {
    if (!row) return "";
    const byFor = input?.id ? row.ownerDocument?.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
    const candidates = [
      row.querySelector("label .max-90"),
      row.querySelector("p.max-90"),
      byFor,
      row.querySelector("label.mini-title"),
      row.querySelector("label"),
      row.querySelector(".mini-title")
    ];
    for (const candidate of candidates) {
      const value = clean(candidate?.textContent);
      if (value) return value;
    }
    return "";
  }

  function optionDescription(row) {
    if (!row) return "";
    const smalls = Array.from(row.querySelectorAll("small"));
    for (const small of smalls) {
      const value = clean(small.textContent);
      if (value) return value;
    }
    return "";
  }

  function optionPrice(row) {
    if (!row) return "0,00";

    // Primeiro procura o preço no container completo da opção. Isso cobre
    // sabores/adicionais e, principalmente, bordas cujo preço é irmão do label.
    const preferred = row.querySelector(":scope > .price, :scope > p > .price, .sc-iBkjds, span.price, p.price");
    const preferredValue = money(preferred?.textContent, "");
    if (preferredValue) return preferredValue;

    // Defesa extra para layouts em que recebemos um LABEL por engano.
    // O preço da Alphi pode estar imediatamente depois dele.
    if (row.tagName === "LABEL") {
      const sibling = row.nextElementSibling;
      if (sibling?.matches?.(".price, span.price, p.price, .sc-iBkjds")) {
        const siblingValue = money(sibling.textContent, "");
        if (siblingValue) return siblingValue;
      }
    }

    const leaves = Array.from(row.querySelectorAll("span,p,div"));
    for (const node of leaves) {
      const text = clean(node.textContent);
      if (!/R\$\s*[\d.,]+/i.test(text)) continue;
      if (Array.from(node.children || []).some(child => /R\$\s*[\d.,]+/i.test(clean(child.textContent)))) continue;
      const value = money(text, "");
      if (value) return value;
    }
    return "0,00";
  }

  function groupHeading(heading) {
    const value = directText(heading);
    return value.replace(/\s+(?:obrigat[oó]rio|opcional)\s*$/i, "").trim();
  }

  function numberFromHeading(text) {
    const normalized = plain(text);
    const m = normalized.match(/(?:ate|max(?:imo)?|escolha|selecione)\s*(\d+)/i) || normalized.match(/(\d+)\s*(?:op[cç][oõ]es?|sabores?)/i);
    return m ? Math.max(0, Number.parseInt(m[1], 10) || 0) : 0;
  }

  function isFlavorGroup(name) {
    const value = plain(name);
    return /sabor|sabores|recheio da pizza/.test(value);
  }

  function isOptionalGroup(name) {
    const value = plain(name);
    return /adicion|extra|opcional|acrescimo|acrescimos/.test(value);
  }

  function parseGroup(heading, productName) {
    const root = heading?.parentElement;
    if (!root) return null;

    const name = groupHeading(heading);
    if (!name || /observa[cç][aã]o/i.test(name)) return null;

    const allInputs = Array.from(root.querySelectorAll('input[type="radio"], input[type="checkbox"], input[type="number"]'));
    if (!allInputs.length) return null;

    const options = [];
    const seenRows = new Set();
    let hasRadio = false;
    let hasCheckbox = false;
    let hasNumber = false;
    let numberMax = 0;

    for (const input of allInputs) {
      const row = optionRow(input, root);
      if (!row || seenRows.has(row)) continue;
      seenRows.add(row);

      const inputType = clean(input.getAttribute("type")).toLowerCase();
      hasRadio ||= inputType === "radio";
      hasCheckbox ||= inputType === "checkbox";
      hasNumber ||= inputType === "number";
      if (inputType === "number") {
        const maxAttr = Number.parseInt(input.getAttribute("max") || "", 10);
        if (Number.isFinite(maxAttr)) numberMax = Math.max(numberMax, maxAttr);
      }

      const option = {
        nome: optionName(row, input),
        descricao: optionDescription(row),
        valor: optionPrice(row),
        imagem: "",
        disponibilidade: "Delivery"
      };
      const img = row.querySelector("img");
      if (img) option.imagem = absoluteUrl(img.currentSrc || img.getAttribute("src") || "", row.ownerDocument?.location?.href || location.href);
      if (option.nome) options.push(option);
    }

    if (!options.length) return null;

    let max = numberFromHeading(name);
    if (hasRadio) max = 1;
    if (hasNumber && numberMax > 0) max = numberMax;
    if (!max) max = hasCheckbox ? Math.max(1, options.length) : 1;

    let min = 0;
    const normalizedName = plain(name);
    const headingText = plain(heading.textContent || "");
    const explicitRequired = /obrigat/.test(headingText) || /escolha|selecione/.test(normalizedName);
    if (!isOptionalGroup(name) && explicitRequired) min = 1;
    if (isFlavorGroup(name)) min = 1;

    let tipoComplemento = "Apenas uma opcao";
    if (hasNumber && max > 1) tipoComplemento = "Mais de uma opcao com repeticao";
    else if (max > 1 || hasCheckbox) tipoComplemento = max > 1 ? "Mais de uma opcao sem repeticao" : "Apenas uma opcao";

    const pizzaFlavor = /pizza/i.test(productName) && isFlavorGroup(name);
    return {
      nome: name,
      tipoComplemento,
      qtdeMinima: String(min),
      qtdeMaxima: String(max),
      calculoComplementos: pizzaFlavor ? "Mais cara" : "Soma",
      options,
      pizzaFlavor
    };
  }

  function groupsFromForm(form, productName) {
    const section = firstDirectSection(form);
    if (!section) return [];
    const groups = [];
    const signatures = new Set();
    const headings = Array.from(section.querySelectorAll(".form-group-modal h6.text-bold"));

    for (const heading of headings) {
      const group = parseGroup(heading, productName);
      if (!group) continue;
      const signature = JSON.stringify({
        name: plain(group.nome),
        min: group.qtdeMinima,
        max: group.qtdeMaxima,
        calc: group.calculoComplementos,
        options: group.options.map(option => [plain(option.nome), option.valor, plain(option.descricao)])
      });
      if (signatures.has(signature)) continue;
      signatures.add(signature);
      groups.push(group);
    }
    return groups;
  }

  function productUnavailable(form) {
    const text = plain(firstDirectSection(form)?.textContent || "");
    return /indisponivel|esgotado|produto inativo/.test(text) && !/loja fechada|fechado/.test(text);
  }

  function parseProduct(form, baseUrl) {
    const name = cardTitle(form);
    if (!name || /^carrinho$/i.test(name)) return null;

    const groups = groupsFromForm(form, name);
    const prices = priceInfo(form);
    const flavorDefinesPrice = groups.some(group => group.pizzaFlavor && group.options.some(option => money(option.valor, "") !== "0,00"));
    const value = flavorDefinesPrice ? "0,00" : (prices.value || "0,00");
    const promotional = flavorDefinesPrice ? "" : (prices.promotional || "");

    return {
      nome: name,
      descricao: cardDescription(form),
      valor: value,
      valorPromocional: promotional,
      imagem: cardImage(form, baseUrl),
      disponibilidade: productUnavailable(form) ? "Visualizacao" : "Delivery",
      groups
    };
  }

  function categoryName(doc, href) {
    const active = doc.querySelector(".underline-title h5, .underline-title h6");
    const activeName = clean(active?.textContent);
    if (activeName) return activeName;

    let pathname = "";
    try { pathname = new URL(href).pathname; } catch (_) {}
    if (/\/pizza\/pizza\/?$/i.test(pathname)) return "Pizzas";
    if (/\/bebidas\/bebidas\/?$/i.test(pathname)) return "Bebidas";
    if (/\/promo_geral\/promo_geral\/?$/i.test(pathname)) return "Promoção Geral";
    return "Cardápio";
  }

  function parseCategoryDocument(doc, href, forcedName = "") {
    const forms = Array.from(doc.querySelectorAll(".forms.options-open-modal.border-bottom"));
    const products = forms.map(form => parseProduct(form, href)).filter(Boolean);
    return {
      name: clean(forcedName) || categoryName(doc, href),
      products
    };
  }

  function samePath(a, b) {
    try {
      const aa = new URL(a, location.href);
      const bb = new URL(b, location.href);
      return aa.origin === bb.origin && aa.pathname.replace(/\/+$/, "") === bb.pathname.replace(/\/+$/, "");
    } catch (_) {
      return false;
    }
  }

  function isCategoryPath(href) {
    try {
      return /\/\d+\/1\/(?:promo_geral|pizza|bebidas|produto)\//i.test(new URL(href, location.href).pathname);
    } catch (_) {
      return false;
    }
  }

  function categoryLinkName(anchor) {
    if (!anchor) return "";

    // Na grade inicial a Alphi usa ícones Material cujo textContent contém
    // valores como "camera_alt". Ler o texto inteiro do <a> mistura o
    // nome da categoria com o ícone. O título/alt é a fonte confiável.
    const explicit = [
      anchor.querySelector(".category-block h6")?.textContent,
      anchor.querySelector("h5")?.textContent,
      anchor.querySelector("h6")?.textContent,
      anchor.querySelector("img[alt]")?.getAttribute("alt")
    ];
    for (const candidate of explicit) {
      const value = clean(candidate);
      if (value) return value;
    }

    const clone = anchor.cloneNode(true);
    clone.querySelectorAll(".material-icons, .material-icons-outlined").forEach(node => node.remove());
    return clean(clone.textContent);
  }

  function menuLinks(doc = document) {
    const out = [];
    const seen = new Set();
    const currentHref = doc.location?.href || location.href;
    let currentOrigin = "";
    try { currentOrigin = new URL(currentHref).origin; } catch (_) {}

    // Etapa 1 da Alphi: /<loja> contém somente a grade de categorias.
    // Etapa 2: cada rota /<loja>/1/... contém os cards/produtos.
    for (const anchor of Array.from(doc.querySelectorAll('.category-grid a[href], .scroll-x a[href], article a[href]'))) {
      const raw = anchor.getAttribute("href") || "";
      let url;
      try { url = new URL(raw, currentHref); } catch (_) { continue; }
      if (currentOrigin && url.origin !== currentOrigin) continue;
      if (!isCategoryPath(url.href)) continue;
      const key = url.pathname.replace(/\/+$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: categoryLinkName(anchor) || categoryName(doc, url.href), href: url.href });
    }

    // Só inclui a página atual como categoria quando ela própria já está na
    // etapa 2. A raiz /<loja> nunca deve virar a categoria falsa "Cardápio".
    if (isCategoryPath(currentHref) && !out.some(item => samePath(item.href, currentHref))) {
      out.unshift({ name: categoryName(doc, currentHref), href: currentHref });
    }
    return out;
  }

  async function waitFrameReady(frame, timeout = 12000) {
    const started = Date.now();
    let navigationReadyAt = 0;
    let lastError = null;

    while (Date.now() - started < timeout) {
      stopCheck();
      try {
        const doc = frame.contentDocument;
        if (doc && doc.readyState !== "loading") {
          const appReady = doc.querySelector(".App, article.container, ._content");
          const hasNavigation = doc.querySelector(".scroll-x a[href], .category-grid a[href]");
          const hasProduct = doc.querySelector(".forms.options-open-modal.border-bottom");

          // Em páginas de categoria a navegação costuma aparecer antes dos
          // produtos. Retornar assim que o menu nasce causava categorias
          // vazias falsas. Produto presente tem prioridade; sem produto,
          // aguardamos uma pequena janela para confirmar categoria vazia.
          if (appReady && hasProduct) {
            await sleep(300);
            return doc;
          }
          if (appReady && hasNavigation) {
            if (!navigationReadyAt) navigationReadyAt = Date.now();
            if (Date.now() - navigationReadyAt >= 1800) return doc;
          }
        }
      } catch (error) {
        lastError = error;
      }
      await sleep(120);
    }
    throw lastError || new Error("A categoria Alphi não terminou de carregar.");
  }

  async function loadCategoryInFrame(href) {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;left:-10000px;top:-10000px;width:980px;height:900px;opacity:0;pointer-events:none;border:0;";
    document.documentElement.appendChild(frame);

    try {
      frame.src = href;
      const doc = await waitFrameReady(frame);
      return parseCategoryDocument(doc, href);
    } finally {
      frame.remove();
    }
  }

  function rowsFromCategories(categories) {
    const rows = [];
    for (const category of categories) {
      if (!category?.products?.length) continue;
      rows.push({ tipo: "Categoria", nome: clean(category.name) || "Cardápio" });

      for (const product of category.products) {
        rows.push({
          tipo: "Produto",
          nome: product.nome,
          descricao: product.descricao,
          valor: product.valor || "0,00",
          valorPromocional: product.valorPromocional || "",
          imagem: product.imagem,
          disponibilidade: product.disponibilidade || "Delivery"
        });

        for (const group of product.groups || []) {
          rows.push({
            tipo: "Complemento",
            nome: group.nome,
            tipoComplemento: group.tipoComplemento,
            qtdeMinima: group.qtdeMinima,
            qtdeMaxima: group.qtdeMaxima,
            calculoComplementos: group.calculoComplementos || "Soma",
            reaproveitar: "Nao"
          });
          for (const option of group.options || []) {
            rows.push({
              tipo: "Opcao",
              nome: option.nome,
              descricao: option.descricao,
              valor: option.valor || "0,00",
              imagem: option.imagem || "",
              disponibilidade: option.disponibilidade || "Delivery"
            });
          }
        }
      }
    }
    return rows;
  }

  async function extract() {
    if (!platformDetected()) {
      throw new Error("Abra um cardápio da Alphi antes de iniciar a extração.");
    }

    const links = menuLinks(document);
    const categories = [];
    const warnings = [];
    notify(`Alphi: ${links.length || 1} categoria(s) encontrada(s).`);

    const currentHref = location.href;
    const total = Math.max(1, links.length);
    for (let index = 0; index < links.length; index += 1) {
      stopCheck();
      const link = links[index];
      notify(`Alphi: lendo ${link.name || `categoria ${index + 1}`}...`, index + 1, total);

      try {
        let category;
        if (samePath(link.href, currentHref)) {
          category = parseCategoryDocument(document, link.href, link.name);
        } else {
          category = await loadCategoryInFrame(link.href);
          category.name = clean(link.name) || category.name;
        }
        if (category.products.length) categories.push(category);
        else console.info("Hermes Alphi: categoria sem produtos, ignorada:", link.name || link.href);
      } catch (error) {
        warnings.push(`Alphi: não consegui ler ${link.name || link.href}: ${error?.message || error}`);
      }
    }

    // Fallback: mesmo que a navegação das outras categorias seja bloqueada, a
    // categoria aberta pelo usuário ainda deve gerar um CSV utilizável.
    if (!categories.some(category => category.products?.length)) {
      const current = parseCategoryDocument(document, currentHref);
      if (current.products.length) categories.push(current);
    }

    const rows = rowsFromCategories(categories);
    const productCount = categories.reduce((sum, category) => sum + category.products.length, 0);
    if (!productCount || !rows.length) {
      throw new Error("Alphi: nenhum produto foi encontrado no cardápio aberto.");
    }

    const flavorGroups = categories.flatMap(category => category.products.flatMap(product => product.groups.filter(group => group.pizzaFlavor)));
    const malformedFlavor = flavorGroups.filter(group => group.calculoComplementos !== "Mais cara");
    if (malformedFlavor.length) warnings.push("Alphi: foi detectado grupo de sabores sem cálculo por maior preço.");

    notify(`Alphi: concluído com ${productCount} produtos.`, total, total);
    console.log("Hermes Alphi:", {
      categories: categories.length,
      products: productCount,
      rows: rows.length,
      warnings
    });

    return {
      nomeArquivo: `catalogo_alphi_${slugFile(storeName()) || "extraido"}`,
      dadosBrutos: rows,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.AlphiDebug = {
    platformDetected,
    menuLinks,
    parseCategoryDocument,
    parseProduct,
    groupsFromForm,
    rowsFromCategories,
    money
  };
})();
