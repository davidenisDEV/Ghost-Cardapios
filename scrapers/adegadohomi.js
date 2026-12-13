(function () {
  // Extrator NexApp usado no cardápio da Adega do Homi.
  // Evita os cards promocionais/recentes e lê somente a grade principal de produtos.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const progress = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };
  const absolute = (value, base = location.href) => {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:)/i.test(raw) || /data:image\/svg\+xml/i.test(raw)) return "";
    try { return new URL(raw, base).href; } catch (_) { return ""; }
  };
  const price = (value) => {
    const raw = clean(value).replace(/R\$\s*/i, "");
    const match = raw.match(/[\d.]+,\d{2}|\d+\.\d{2}|\d+/);
    if (!match) return "";
    const normalized = match[0].includes(",") ? match[0].replace(/\./g, "").replace(",", ".") : match[0];
    const n = Number(normalized);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "";
  };
  const parseJson = (raw) => { try { return JSON.parse(raw); } catch (_) { return null; } };

  function productFromCard(card, category) {
    const link = card.querySelector('a.list-product__grid-column__link[href], a[href*="/product/"]');
    const title = clean(card.querySelector(".list-product__grid-column__title, h2, h3")?.textContent);
    const codeText = clean(card.querySelector(".list-product__grid-column__id")?.textContent);
    const code = codeText.match(/(?:Código|Cod\.?)[\s:]*([\w-]+)/i)?.[1] || "";
    const value = price(card.querySelector("data.list-product__grid-column__div-section__price__current")?.getAttribute("value") || card.querySelector(".list-product__grid-column__div-section__price__current")?.textContent || card.textContent);
    const imageNode = card.querySelector(".list-product__grid-column__img img, img");
    const image = absolute(imageNode?.getAttribute("src") || imageNode?.getAttribute("data-src") || imageNode?.getAttribute("data-nimg") || imageNode?.currentSrc || "");
    const href = link?.href || "";
    return { name: title, description: "", value, image, code, href, category: category || "Sem categoria" };
  }

  function extractDetail(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    let name = clean(doc.querySelector('meta[property="og:title"]')?.content || doc.querySelector("h1")?.textContent);
    let description = clean(doc.querySelector('meta[property="og:description"]')?.content || doc.querySelector('meta[name="description"]')?.content);
    let image = absolute(doc.querySelector('meta[property="og:image"]')?.content || doc.querySelector(".product-detail__content__image__more-img img, img[data-cy='product-main-image']")?.getAttribute("src") || "", pageUrl);
    let value = price(doc.querySelector('meta[property="product:price:amount"]')?.content || doc.querySelector('data[itemprop="price"]')?.getAttribute("value") || "");

    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const data = parseJson(script.textContent || "");
      const entries = Array.isArray(data) ? data : [data];
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const candidate = entry['@type'] === "Product" ? entry : (entry['@graph'] || []).find((item) => item?.['@type'] === "Product");
        if (!candidate) continue;
        name ||= clean(candidate.name);
        description ||= clean(candidate.description);
        image ||= absolute(Array.isArray(candidate.image) ? candidate.image[0] : candidate.image, pageUrl);
        value ||= price(candidate.offers?.price || candidate.offers?.lowPrice || "");
      }
    }

    if (!description) {
      const descNode = doc.querySelector('[data-cy*="description"], [class*="description"], [class*="Description"], .product-detail__content__description');
      if (descNode) description = clean(descNode.textContent);
    }
    if (!description) {
      const detailTexts = [...doc.querySelectorAll("main p, main li, [role='main'] p, [role='main'] li")]
        .map((node) => clean(node.textContent)).filter((text) => text.length > 20 && text.length < 1000 && !/R\$\s*[\d.,]+/.test(text));
      description = detailTexts.sort((a, b) => b.length - a.length)[0] || "";
    }
    return { name, description, image, value, source: pageUrl };
  }

  async function scrollAndCollect(container, category, catalog) {
    let stable = 0;
    let previousCount = 0;
    for (let cycle = 0; cycle < 70 && stable < 4; cycle += 1) {
      const cards = [...document.querySelectorAll('.list-product__items__wrapper .list-product__grid-column[data-product-card="true"], .list-product__items__wrapper .list-product__grid-column, .list-product__grid-column[data-product-card="true"]')];
      for (const card of cards) {
        const item = productFromCard(card, category);
        if (item.name && (item.code || item.href)) {
          const key = item.code || item.href || `${item.name}|${item.value}`;
          const existing = catalog.get(key);
          if (!existing || (!existing.image && item.image)) catalog.set(key, item);
          else if (existing.category === "Sem categoria" && category && category !== "Todos") existing.category = category;
        }
      }

      if (container) {
        container.scrollTop = container.scrollHeight;
        container.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(320);
      const count = catalog.size;
      stable = count === previousCount ? stable + 1 : 0;
      previousCount = count;
      const loadButton = [...document.querySelectorAll("button,a")].find((node) => /carregar mais|ver mais|mostrar mais/i.test(clean(node.textContent)) && node.offsetParent !== null);
      if (loadButton) {
        loadButton.click();
        await sleep(450);
      }
    }
  }

  async function fetchDetails(items, warnings) {
    let cursor = 0;
    const worker = async () => {
      while (cursor < items.length) {
        const index = cursor++;
        const item = items[index];
        if (!item.href || !/^https?:/i.test(item.href)) continue;
        try {
          const response = await fetch(item.href, { credentials: "include", cache: "no-store", headers: { Accept: "text/html" } });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const html = await response.text();
          const detail = extractDetail(html, item.href);
          if (detail.description) item.description = detail.description;
          if (detail.image) item.image = detail.image;
          if (!item.value && detail.value) item.value = detail.value;
          if (!item.name && detail.name) item.name = detail.name;
        } catch (error) {
          warnings.push({ produto: item.name, motivo: `Não foi possível ler a página de detalhe (${error.message}). Mantidos os dados da listagem.` });
        }
        if ((index + 1) % 10 === 0 || index === items.length - 1) progress(`Adega do Homi: lendo detalhes ${index + 1}/${items.length}`, index + 1, items.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, () => worker()));
  }

  async function extract() {
    if (!document.querySelector('.list-product__items__wrapper .list-product__grid-column[data-product-card="true"], .list-product__grid-column[data-product-card="true"]')) {
      throw new Error("Adega do Homi/NexApp: não encontrei a grade principal de produtos.");
    }
    const container = document.querySelector('[data-scroll-container="true"]') || document.querySelector(".list-product__items__wrapper");
    const previousScroll = container?.scrollTop || 0;
    const buttons = [...document.querySelectorAll(".categories-menu__menu-list button.menu-item-slug")];
    const categories = buttons.map((button) => ({ button, name: clean(button.textContent) })).filter((entry) => entry.name && !/^(todos|promoções)$/i.test(entry.name));
    const catalog = new Map();
    const warnings = [];
    const allButton = buttons.find((button) => /^todos$/i.test(clean(button.textContent)));

    progress("Adega do Homi: percorrendo categorias e carregando produtos...");
    if (allButton) {
      allButton.click();
      await sleep(350);
    }
    await scrollAndCollect(container, "Sem categoria", catalog);

    // As categorias servem como filtro do catálogo. A extensão visita cada uma para não deixar itens fora da primeira página.
    for (let index = 0; index < categories.length; index += 1) {
      const entry = categories[index];
      try {
        entry.button.click();
        await sleep(300);
        await scrollAndCollect(container, entry.name, catalog);
      } catch (error) {
        warnings.push({ motivo: `Não foi possível percorrer a categoria ${entry.name}: ${error.message}` });
      }
      progress(`Adega do Homi: categoria ${index + 1}/${categories.length}`, index + 1, categories.length);
    }
    if (allButton) {
      allButton.click();
      await sleep(250);
    }

    const products = [...catalog.values()];
    if (!products.length) throw new Error("Adega do Homi/NexApp: a grade não retornou produtos. Verifique se o cardápio está completamente carregado.");
    await fetchDetails(products, warnings);
    if (container) container.scrollTop = previousScroll;

    const rows = [];
    const seen = new Set();
    let currentCategory = "";
    for (const item of products) {
      const category = item.category || "Sem categoria";
      if (category !== currentCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        currentCategory = category;
      }
      const key = `${item.code}|${item.name}|${item.value}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ tipo: "Produto", nome: item.name, descricao: item.description, valor: item.value, imagem: item.image, codigoPDV: item.code, disponibilidade: "" });
      if (!item.image) warnings.push({ produto: item.name, motivo: "Foto não localizada na grade nem na página de detalhes." });
      if (!item.description) warnings.push({ produto: item.name, motivo: "Descrição não localizada na grade nem na página de detalhes. O exemplo HTML fornecido não contém descrição visível para esse item." });
      if (!item.value) warnings.push({ produto: item.name, motivo: "Preço não encontrado na grade nem na página de detalhes." });
    }

    const missingImages = products.filter((item) => !item.image).length;
    if (missingImages) warnings.unshift({ motivo: `${missingImages} de ${products.length} produtos sem imagem resolvida.` });
    return { nomeArquivo: `cardapio_adega_do_homi_${new Date().toISOString().slice(0, 10)}`, dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.adegadopatrao = { extract };
})();
