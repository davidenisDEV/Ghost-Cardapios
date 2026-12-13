(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "proteinup";
  const Utils = window.CardapioExt.Utils;

  const clean = (v) => {
    const s = v == null ? "" : String(v);
    return Utils?.limparSeguro ? Utils.limparSeguro(s) : s.replace(/\s+/g, " ").trim();
  };
  const normalize = (v) => clean(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stop = () => { if (window.__CARDAPIO_STOP__) throw new Error("Extração ProteinUp cancelada pelo usuário."); };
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
    return normalize(v).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "proteinup";
  }

  function abs(v, base = location.href) {
    const s = clean(v);
    if (!s || /^(?:data:|blob:)/i.test(s)) return "";
    try { return new URL(s, base).href; } catch (_) { return s; }
  }

  function money(v) {
    if (typeof v === "number" && Number.isFinite(v)) return v.toFixed(2).replace(".", ",");
    const raw = clean(v);
    if (!raw) return "0,00";
    const matches = raw.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/g);
    if (!matches?.length) return "0,00";
    let s = matches[matches.length - 1];
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "0,00";
  }

  async function fetchDoc(url) {
    stop();
    const response = await fetch(url, { credentials: "include", headers: { "Accept": "text/html,application/xhtml+xml" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    return new DOMParser().parseFromString(html, "text/html");
  }

  function productLinksFrom(doc, baseUrl) {
    const roots = [...doc.querySelectorAll("ul.products, .products, .shop-container")];
    const scope = roots.length ? roots : [doc];
    const out = [];
    const seen = new Set();
    for (const root of scope) {
      for (const a of root.querySelectorAll('a[href*="/produto/"]')) {
        const href = abs(a.getAttribute("href"), baseUrl);
        if (!href || seen.has(href)) continue;
        seen.add(href);
        out.push(href);
      }
    }
    return out;
  }

  function maxPageFrom(doc) {
    let max = 1;
    for (const el of doc.querySelectorAll(".woocommerce-pagination .page-numbers, nav.woocommerce-pagination a, a.page-numbers")) {
      const n = Number.parseInt(clean(el.textContent), 10);
      if (Number.isFinite(n)) max = Math.max(max, n);
      const href = clean(el.getAttribute?.("href"));
      const m = href.match(/\/page\/(\d+)\/?/i);
      if (m) max = Math.max(max, Number(m[1]));
    }
    const countText = clean(doc.querySelector(".woocommerce-result-count")?.textContent);
    const count = countText.match(/de\s+(\d+)\s+resultados/i);
    if (count) max = Math.max(max, Math.ceil(Number(count[1]) / 12));
    return Math.min(max, 100);
  }

  function currentPrice(root) {
    const sale = root.querySelector(".summary .price ins .woocommerce-Price-amount, .summary .price ins, p.price ins .woocommerce-Price-amount, p.price ins");
    if (sale) return money(sale.textContent);
    const normal = root.querySelector(".summary .price .woocommerce-Price-amount, .summary p.price, p.price .woocommerce-Price-amount, p.price");
    return money(normal?.textContent || "");
  }

  function productImage(doc, baseUrl) {
    const img = doc.querySelector(".woocommerce-product-gallery__image img, .woocommerce-product-gallery img.wp-post-image, img.wp-post-image");
    if (!img) return "";
    return abs(img.getAttribute("data-large_image") || img.currentSrc || img.getAttribute("src") || "", baseUrl);
  }

  function visibleText(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone.querySelectorAll("style, script, noscript, template, svg, link, meta").forEach((el) => el.remove());
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
    const comments = [];
    while (walker.nextNode()) comments.push(walker.currentNode);
    comments.forEach((node) => node.remove());
    return clean(clone.textContent || "");
  }

  function sanitizeDescription(text) {
    let out = clean(text);
    if (!out) return "";

    // Defesa extra para páginas Elementor que imprimem CSS como texto dentro do conteúdo.
    out = out
      .replace(/\/\*!?[\s\S]*?elementor[\s\S]*?\*\//gi, " ")
      .replace(/\.elementor-[^{\s]+(?:\s+\.elementor-[^{\s]+)*\s*\{[^{}]*\}/gi, " ")
      .replace(/(?:^|\s)\.[a-z0-9_-]*elementor[a-z0-9_.:#>+~\-\s]*\{[^{}]*\}/gi, " ");

    return clean(out);
  }

  function productDescription(doc) {
    const short = sanitizeDescription(visibleText(doc.querySelector(".woocommerce-product-details__short-description")));
    const long = sanitizeDescription(visibleText(doc.querySelector("#tab-description, .woocommerce-Tabs-panel--description")));
    if (short && long && !normalize(long).startsWith(normalize(short))) return clean(`${short} ${long}`);
    return long || short;
  }

  function categoryScore(name) {
    const n = normalize(name);

    // Categorias que descrevem o tipo real do item têm prioridade sobre linhas/dietas.
    const primary = new Map([
      ["caldos e sopas", 120], ["sopas", 120], ["caldos", 120],
      ["carne vermelha", 118], ["carne", 118], ["frango", 118], ["peixe", 118],
      ["empadas", 116], ["lanches", 116], ["mousse", 116], ["packs", 116],
      ["panquecas", 116], ["sobremesas", 116], ["sucos pura fruta", 116], ["sucos", 116]
    ]);
    if (primary.has(n)) return primary.get(n);

    // Refeições ainda é uma categoria válida, porém perde para proteína/tipo específico.
    if (n === "refeicoes" || n === "refeicao") return 70;

    // Linhas e restrições alimentares ficam apenas como fallback.
    const dietary = new Set([
      "fitness", "low carb", "sem gluten", "zero lactose", "vegana", "vegano",
      "vegetariano", "vegetariana", "linhas"
    ]);
    if (dietary.has(n)) return 30;
    if (n === "geral" || n === "produtos") return 5;
    return 60;
  }

  function productCategory(doc) {
    const links = [...doc.querySelectorAll(".product_meta .posted_in a, .posted_in a")]
      .map((a, index) => ({ name: clean(a.textContent), index }))
      .filter((item) => item.name);
    if (!links.length) return "Produtos";

    links.sort((a, b) => {
      const score = categoryScore(b.name) - categoryScore(a.name);
      if (score) return score;
      // Em empate, mantém a categoria mais específica conforme a ordem original do WooCommerce.
      return b.index - a.index;
    });
    return links[0].name || "Produtos";
  }

  function sku(doc) {
    return clean(doc.querySelector(".sku_wrapper .sku, .product_meta .sku")?.textContent).slice(0, 50);
  }

  function parseVariationGroups(doc, productName, warnings) {
    const rows = [];
    const form = doc.querySelector("form.variations_form");
    if (!form) return rows;

    let variations = [];
    const raw = form.getAttribute("data-product_variations");
    if (raw) {
      try { variations = JSON.parse(raw); } catch (_) {}
    }

    const selects = [...form.querySelectorAll("table.variations select")];
    if (!selects.length) return rows;

    if (selects.length === 1 && variations.length) {
      const select = selects[0];
      const label = clean(form.querySelector(`label[for="${CSS.escape(select.id)}"]`)?.textContent) ||
        clean(select.closest("tr")?.querySelector("th.label")?.textContent) || "Opções";
      const attrName = clean(select.getAttribute("name"));
      const opts = [...select.options].filter((o) => clean(o.value));
      const mapped = [];
      for (const opt of opts) {
        const val = clean(opt.value);
        const variation = variations.find((v) => clean(v?.attributes?.[attrName]) === val && v?.is_purchasable !== false);
        const display = Number(variation?.display_price);
        mapped.push(row("Opcao", {
          nome: clean(opt.textContent) || val,
          valor: Number.isFinite(display) ? money(display) : "0,00",
          imagem: abs(variation?.image?.full_src || variation?.image?.src || "")
        }));
      }
      if (mapped.length) {
        rows.push(row("Complemento", {
          nome: label,
          tipoComplemento: "Apenas uma opcao",
          qtdeMinima: "1",
          qtdeMaxima: "1",
          calculoComplementos: "Soma",
          reaproveitar: "Nao"
        }));
        rows.push(...mapped);
      }
      return rows;
    }

    if (selects.length > 1) {
      warnings.push(`${productName}: produto variável com múltiplos atributos; o Hermes manteve o preço principal e não materializou combinações para evitar preços incorretos.`);
    }
    return rows;
  }

  async function parseProduct(url, index, total, warnings) {
    stop();
    notify(`ProteinUp: lendo produto ${index + 1}/${total}...`, index + 1, total);
    const doc = await fetchDoc(url);
    const main = doc.querySelector("main, #main, .site-main") || doc;
    const title = clean(main.querySelector("h1.product_title, h1.entry-title")?.textContent);
    if (!title) throw new Error("produto sem título");

    const variationRows = parseVariationGroups(doc, title, warnings);
    let value = currentPrice(doc);
    if (variationRows.some((r) => r.tipo === "Opcao" && r.valor !== "0,00")) value = "0,00";

    return {
      category: productCategory(doc),
      rows: [row("Produto", {
        nome: title,
        descricao: productDescription(doc),
        valor: value,
        imagem: productImage(doc, url),
        codigoPDV: sku(doc)
      }), ...variationRows]
    };
  }

  async function extract() {
    if (!/(?:^|\.)proteinupfood\.com\.br$/i.test(location.hostname)) {
      throw new Error("ProteinUp Food não detectado nesta página.");
    }

    const origin = location.origin;
    const rootUrl = `${origin}/todos-produtos/`;
    notify("ProteinUp: localizando todas as páginas do catálogo...");
    const first = await fetchDoc(rootUrl);
    const maxPage = maxPageFrom(first);
    const productUrls = productLinksFrom(first, rootUrl);
    const seen = new Set(productUrls);

    for (let p = 2; p <= maxPage; p++) {
      stop();
      notify(`ProteinUp: varrendo página ${p}/${maxPage}...`, p, maxPage);
      try {
        const url = `${origin}/todos-produtos/page/${p}/`;
        const doc = await fetchDoc(url);
        for (const href of productLinksFrom(doc, url)) {
          if (!seen.has(href)) { seen.add(href); productUrls.push(href); }
        }
      } catch (_) {}
      await sleep(30);
    }

    if (!productUrls.length) throw new Error("ProteinUp: nenhum produto foi encontrado no catálogo.");

    const warnings = [];
    const parsed = [];
    for (let i = 0; i < productUrls.length; i++) {
      stop();
      try {
        parsed.push(await parseProduct(productUrls[i], i, productUrls.length, warnings));
      } catch (error) {
        warnings.push(`Produto ${i + 1}: não foi possível carregar ${productUrls[i]} (${error?.message || error}).`);
      }
      await sleep(35);
    }

    const rows = [];
    const grouped = new Map();
    for (const item of parsed) {
      const category = clean(item.category) || "Produtos";
      if (!grouped.has(category)) grouped.set(category, []);
      grouped.get(category).push(...item.rows);
    }
    for (const [category, items] of grouped.entries()) {
      rows.push(row("Categoria", { nome: category }), ...items);
    }

    if (!rows.some((r) => r.tipo === "Produto")) throw new Error("ProteinUp: os produtos foram encontrados, mas nenhum detalhe pôde ser materializado.");

    const products = rows.filter((r) => r.tipo === "Produto").length;
    const complements = rows.filter((r) => r.tipo === "Complemento").length;
    const options = rows.filter((r) => r.tipo === "Opcao").length;
    notify(`ProteinUp: ${products} produtos, ${complements} complementos e ${options} opções encontrados.`, products, products);

    return {
      nomeArquivo: `catalogo_proteinup_${safeName(document.title.replace(/[-|].*$/g, "") || "proteinup_food")}`,
      dadosBrutos: rows,
      avisos: warnings,
      meta: { products, complements, options, pages: maxPage }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
