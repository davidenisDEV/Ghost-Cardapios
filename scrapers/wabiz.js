(function () {
  // Extrator Wabiz/AngularJS: lê cards ons-list-item e tenta acessar o objeto do ngRepeat.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const money = (raw) => {
    const match = clean(raw).match(/R\$\s*([\d.]+,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d+)/i);
    if (!match) return "";
    const normalized = match[1].includes(",") ? match[1].replace(/\./g, "").replace(",", ".") : match[1];
    const n = Number(normalized);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "";
  };
  const abs = (value) => {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:)/i.test(raw) || /no-photo|sem-foto|placeholder|avatar|logo/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; } catch (_) { return ""; }
  };
  const pick = (object, keys) => {
    if (!object || typeof object !== "object") return "";
    for (const key of keys) {
      const value = object[key];
      if (value !== undefined && value !== null && typeof value !== "object" && clean(value)) return clean(value);
    }
    return "";
  };

  function angularItem(card) {
    try {
      const scope = window.angular?.element?.(card)?.scope?.();
      return {
        scope,
        item: scope?.item || scope?.$parent?.item || scope?.$parent?.$parent?.item || null,
        category: scope?.category || scope?.$parent?.category || null,
        sub: scope?.sub || scope?.$parent?.sub || null
      };
    } catch (_) { return { scope: null, item: null, category: null, sub: null }; }
  }

  async function extract() {
    // Ativa imagens e itens com carregamento lazy antes de capturar os cards.
    const previousScroll = window.scrollY;
    const pageHeight = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
    for (let y = 0, steps = 0; y < pageHeight && steps < 120; y += 500, steps += 1) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 110));
    }
    window.scrollTo(0, previousScroll);
    await new Promise((resolve) => setTimeout(resolve, 250));

    const cards = [...document.querySelectorAll("ons-list-item .itemName, ons-list-item .itemContainer")]
      .map((node) => node.closest("ons-list-item")).filter(Boolean);
    const uniqueCards = [...new Set(cards)];
    if (!uniqueCards.length) throw new Error("Wabiz: não encontrei produtos ons-list-item/.itemName.");

    const rows = [];
    const warnings = [];
    const seen = new Set();
    let lastCategory = "";
    let count = 0;

    for (const card of uniqueCards) {
      const angularData = angularItem(card);
      const item = angularData.item;
      const name = pick(item, ["name", "title", "itemName", "productName", "description"]) || clean(card.querySelector(".itemName")?.textContent);
      if (!name) continue;
      const parentCategory = card.closest("ons-list.subCategory")?.getAttribute("_category") ||
        card.closest("div.category")?.getAttribute("_name") || pick(angularData.category, ["name", "title"]) || "Sem categoria";
      const subCategory = clean(card.closest("ons-list.subCategory")?.querySelector("ons-list-header.subCategory-header")?.textContent);
      const category = subCategory && subCategory !== parentCategory ? `${parentCategory} / ${subCategory}` : parentCategory;
      const description = pick(item, ["longDescription", "description", "details", "complementaryText"]) || clean(card.querySelector(".itemDetails")?.textContent);
      const imageRaw = pick(item, ["image", "imageUrl", "photo", "photoUrl", "img", "urlImage"]) ||
        card.querySelector(".thumb img")?.getAttribute("ng-src") || card.querySelector(".thumb img")?.getAttribute("data-src") || card.querySelector(".thumb img")?.getAttribute("data-original") || card.querySelector(".thumb img")?.getAttribute("src") || "";
      const image = abs(imageRaw);
      const prices = [...card.querySelectorAll(".itemPrice .bolder")].map((node) => money(node.textContent)).filter(Boolean);
      const value = prices[0] || money(item?.price?.value || item?.price || item?.value);
      const code = pick(item, ["id", "code", "productId", "externalId"]);
      const key = `${parentCategory}|${name}|${value}|${code}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      if (category !== lastCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        lastCategory = category;
      }
      rows.push({ tipo: "Produto", nome: name, descricao: description, valor: value, imagem: image, codigoPDV: code, disponibilidade: "" });
      count += 1;
      if (!image) warnings.push({ produto: name, motivo: "Foto não encontrada no card Wabiz. Algumas categorias podem estar configuradas sem miniaturas." });
      if (!value) warnings.push({ produto: name, motivo: "Preço não identificado no card Wabiz." });
      if (!description) warnings.push({ produto: name, motivo: "Descrição detalhada não apareceu no card; o objeto Angular também não expôs campo compatível." });

      // Se o item expõe mais de um valor, preserva os valores extras como aviso para revisão, evitando inventar nomes de tamanhos.
      if (prices.length > 1) warnings.push({ produto: name, motivo: `O card mostra ${prices.length} preços, mas os rótulos das configurações não puderam ser associados com segurança: ${prices.join(" / ")}.` });
    }

    if (!count) throw new Error("Wabiz: os cards foram encontrados, mas não foi possível identificar nomes de produtos.");
    return { nomeArquivo: `cardapio_wabiz_${new Date().toISOString().slice(0, 10)}`, dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.wabiz = { extract };
})();
