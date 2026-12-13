(function () {
  // Leitor heurístico de catálogos para sites sem integração específica.
  // Não executa código remoto: apenas lê o DOM visível e os dados estruturados públicos da própria página.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const priceRegex = /R\$\s*[\d.]+,\d{2}|R\$\s*\d+\.\d{2}|R\$\s*\d+(?:,\d{2})?/i;
  const money = (value) => {
    const match = clean(value).match(priceRegex);
    if (!match) return "";
    const raw = match[0].replace(/R\$\s*/i, "").trim();
    const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
    const n = Number(normalized);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "";
  };
  const abs = (raw) => {
    const value = clean(raw);
    if (!value || /^(?:data:|blob:|javascript:)/i.test(value) || /logo|avatar|icon|placeholder|no-photo|sem-foto/i.test(value)) return "";
    try { return new URL(value, location.href).href; } catch (_) { return ""; }
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function cssEscape(value) {
    if (window.CSS?.escape) return window.CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
  }
  function stableSelector(element) {
    if (!element || element.nodeType !== 1) return "";
    const test = element.getAttribute("data-testid");
    const cy = element.getAttribute("data-cy");
    if (test) return `[data-testid="${String(test).replace(/"/g, '\\"')}"]`;
    if (cy) return `[data-cy="${String(cy).replace(/"/g, '\\"')}"]`;
    if (element.id && !/^\d/.test(element.id)) return `#${cssEscape(element.id)}`;
    const classes = [...element.classList].filter((name) => name.length > 2 && !/^(active|selected|open|visible|hidden|show|hide|ng-|css-|sc-)/i.test(name));
    return element.tagName.toLowerCase() + classes.slice(0, 3).map((name) => `.${cssEscape(name)}`).join("");
  }
  function imageFrom(root) {
    for (const img of root.querySelectorAll("img")) {
      const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original") || img.getAttribute("ng-src") || "";
      const value = abs(src);
      if (value) return value;
    }
    const imageNode = root.querySelector("[style*='background-image']");
    const match = String(imageNode?.getAttribute("style") || "").match(/url\([\"']?(.*?)[\"']?\)/i);
    return abs(match?.[1] || "");
  }
  function extractCard(root) {
    const titleNode = root.querySelector('h1,h2,h3,h4,h5,[itemprop="name"],[class*="product-title"],[class*="product_name"],[class*="item-name"],[class*="itemName"],[class*="nome-produto"],[class*="titulo-prod"]');
    let name = clean(titleNode?.textContent);
    if (!name) {
      const alt = root.querySelector("img[alt]")?.getAttribute("alt");
      name = clean(alt);
    }
    if (!name) {
      const lines = clean(root.textContent).split(/\s{2,}|\n/).map(clean).filter(Boolean);
      name = lines.find((line) => !priceRegex.test(line) && line.length >= 3 && line.length <= 100) || "";
    }
    const priceNode = root.querySelector('[itemprop="price"], [class*="price"], [class*="valor"], [class*="preco"], [data-price]');
    const value = money(priceNode?.getAttribute("content") || priceNode?.getAttribute("value") || priceNode?.getAttribute("data-price") || priceNode?.textContent || root.textContent);
    const paragraphs = [...root.querySelectorAll("p, [class*='description'], [class*='descricao'], [class*='desc']")]
      .map((node) => clean(node.textContent)).filter((text) => text.length > 4 && text !== name && !priceRegex.test(text));
    const description = paragraphs.sort((a, b) => b.length - a.length)[0] || "";
    const image = imageFrom(root);
    const code = clean(root.getAttribute("data-id") || root.getAttribute("data-product-id") || root.getAttribute("data-sku") || root.querySelector("[data-id], [data-product-id], [itemprop='sku']")?.getAttribute("data-id") || root.querySelector("[itemprop='sku']")?.textContent);
    const link = root.querySelector("a[href]")?.href || "";
    return { name, description, value, image, code, link };
  }

  function collectCandidates() {
    const selectors = new Set([
      "article", "li", "[data-product-card]", "[data-product]", "[data-testid*=product]", "[data-cy*=product]",
      "[class*=product-card]", "[class*=product-item]", "[class*=item-card]", "[class*=product]", "[class*=produto]", "[class*=item]"
    ]);
    for (const element of document.querySelectorAll("main div[class], main article[class], [role=main] div[class], [role=main] article[class]")) {
      const selector = stableSelector(element);
      if (selector && !selector.startsWith("div")) continue;
      if (selector && element.classList.length) selectors.add(selector);
    }

    const results = [];
    for (const selector of selectors) {
      let elements = [];
      try { elements = [...document.querySelectorAll(selector)]; } catch (_) { continue; }
      if (elements.length < 2 || elements.length > 1200) continue;
      const mapped = elements.map(extractCard);
      const valid = mapped.filter((item) => item.name && item.value);
      const photos = valid.filter((item) => item.image).length;
      const descriptions = valid.filter((item) => item.description).length;
      if (valid.length < 2) continue;
      const avgText = elements.reduce((sum, node) => sum + clean(node.textContent).length, 0) / elements.length;
      if (avgText < 12 || avgText > 2200) continue;
      const score = valid.length * 10 + photos * 3 + descriptions * 2 - Math.abs(avgText - 180) / 20;
      results.push({ selector, count: elements.length, productCount: valid.length, photos, descriptions, score: Math.round(score), sample: valid.slice(0, 5) });
    }
    results.sort((a, b) => b.score - a.score || b.productCount - a.productCount);
    // Reduz seletores redundantes: mantém a lista com maior cobertura e evita descendentes diretos da mesma família.
    return results.slice(0, 12);
  }

  function categoryFor(root) {
    const parent = root.closest("[data-category], [data-categoria], [class*=category], [class*=categoria]");
    const data = clean(parent?.getAttribute("data-category") || parent?.getAttribute("data-categoria"));
    if (data) return data;
    let sibling = root.previousElementSibling;
    for (let i = 0; sibling && i < 5; i += 1, sibling = sibling.previousElementSibling) {
      if (/^H[1-6]$/.test(sibling.tagName)) return clean(sibling.textContent) || "Sem categoria";
    }
    return "Sem categoria";
  }

  async function scrollForLazyContent() {
    const oldY = window.scrollY;
    let stable = 0;
    let lastHeight = 0;
    for (let i = 0; i < 50 && stable < 4; i += 1) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(180);
      const height = document.documentElement.scrollHeight;
      stable = height === lastHeight ? stable + 1 : 0;
      lastHeight = height;
    }
    window.scrollTo(0, oldY);
    await sleep(100);
  }

  async function diagnose() {
    await scrollForLazyContent();
    const candidates = collectCandidates();
    const best = candidates[0] || null;
    const jsonLd = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { jsonLd.push(JSON.parse(script.textContent || "null")); } catch (_) {}
    }
    const headings = [...document.querySelectorAll("h1,h2,h3,h4")].map((node) => clean(node.textContent)).filter(Boolean).slice(0, 100);
    const report = {
      schema: "ghost-site-diagnostic-v1",
      capturedAt: new Date().toISOString(),
      url: location.href,
      hostname: location.hostname,
      title: document.title,
      description: clean(document.querySelector('meta[name="description"]')?.content),
      frameworkHints: {
        next: Boolean(document.querySelector("#__NEXT_DATA__") || [...document.scripts].some((s) => (s.textContent || "").includes("__next_f.push"))),
        nuxt: Boolean(document.querySelector("#__NUXT_DATA__, #__NUXT__")),
        angular: Boolean(window.angular || document.querySelector("[ng-app], [ng-repeat]")),
        react: Boolean(document.querySelector("#__next, [data-reactroot]")),
        vue: Boolean(window.Vue || document.querySelector("[data-v-app], #app[data-v-app]"))
      },
      pageSignals: {
        images: document.images.length,
        links: document.links.length,
        buttons: document.querySelectorAll("button").length,
        iframes: document.querySelectorAll("iframe").length,
        bodyTextLength: clean(document.body?.innerText).length
      },
      categoryHeadings: headings,
      candidateSelectors: candidates,
      bestSelector: best?.selector || "article",
      bestProductSamples: best?.sample || [],
      jsonLd: jsonLd.slice(0, 30),
      htmlSamples: best ? [...document.querySelectorAll(best.selector)].slice(0, 5).map((node) => node.outerHTML.slice(0, 12000)) : [],
      notes: [
        "O diagnóstico é baseado apenas no DOM atualmente carregado e em dados estruturados expostos pela página.",
        "Itens carregados por rolagem infinita, abas, paginação ou modais podem exigir nova varredura.",
        "Dados de complementos/tamanhos ocultos só podem ser extraídos se a página os expuser no DOM ou em dados JSON acessíveis."
      ]
    };
    return report;
  }

  async function extract() {
    await scrollForLazyContent();
    const candidates = collectCandidates();
    const best = candidates[0];
    if (!best?.selector) throw new Error("Extrator universal: não encontrei cards repetidos com nome e preço. Use 'Analisar site não reconhecido' para gerar um diagnóstico.");
    const elements = [...document.querySelectorAll(best.selector)];
    const rows = [];
    const warnings = [];
    const seen = new Set();
    let previousCategory = "";
    for (const element of elements) {
      const item = extractCard(element);
      if (!item.name || !item.value) continue;
      const category = categoryFor(element);
      const key = `${category}|${item.name}|${item.value}|${item.code}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (category !== previousCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        previousCategory = category;
      }
      rows.push({ tipo: "Produto", nome: item.name, descricao: item.description, valor: item.value, imagem: item.image, codigoPDV: item.code, disponibilidade: "" });
      if (!item.image) warnings.push({ produto: item.name, motivo: "Foto não encontrada pelos seletores genéricos. O site pode carregar a imagem apenas no detalhe do produto." });
      if (!item.description) warnings.push({ produto: item.name, motivo: "Descrição não identificada no card genérico." });
    }
    if (!rows.some((row) => row.tipo === "Produto")) throw new Error("Extrator universal: encontrei elementos candidatos, mas nenhum produto passou pela validação de nome e preço.");
    warnings.unshift({ motivo: `Extrator heurístico usou o seletor ${best.selector}; cobertura estimada de ${best.photos}/${best.productCount} fotos e ${best.descriptions}/${best.productCount} descrições no conjunto avaliado. Revise antes de importar.` });
    return { nomeArquivo: `cardapio_site_nao_reconhecido_${new Date().toISOString().slice(0, 10)}`, dadosBrutos: rows, avisos: warnings };
  }

  window.GhostSiteAnalyzer = { diagnose };
  window.CardapioExt.Scrapers.universal = { extract, diagnose };
})();
