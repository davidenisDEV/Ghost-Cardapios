(function () {
  // Extrator AçaíStation/Biblioteca Portátil: usa os atributos data-* que já trazem tamanhos e adicionais em JSON.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const parseJson = (value, fallback = []) => {
    try { const parsed = JSON.parse(value || "null"); return parsed ?? fallback; } catch (_) { return fallback; }
  };
  const moneyNumber = (value) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const raw = clean(value).replace(/R\$\s*/gi, "").replace(/\s/g, "");
    const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : 0;
  };
  const money = (value) => moneyNumber(value).toFixed(2).replace(".", ",");
  const abs = (value) => {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:)/i.test(raw) || /no-photo|sem-foto|placeholder|avatar|logo/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; } catch (_) { return ""; }
  };
  const typeFor = (min, max) => Number(max) <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao";

  function addOptionGroup(rows, name, description, min, max, options) {
    const valid = (Array.isArray(options) ? options : []).filter((option) => clean(option?.titulo || option?.name));
    if (!valid.length) return;
    const minimum = Math.max(0, Number(min) || 0);
    const maximum = Math.max(1, Number(max) || valid.length);
    rows.push({ tipo: "Complemento", nome: clean(name) || "Opções", descricao: clean(description), tipoComplemento: typeFor(minimum, maximum), qtdeMinima: String(minimum), qtdeMaxima: String(maximum), calculoComplementos: "Soma", reaproveitar: "Nao" });
    for (const option of valid) {
      const rawValue = option.valor ?? option.price;
      rows.push({ tipo: "Opcao", nome: clean(option.titulo || option.name), descricao: clean(option.descricao || option.description), valor: rawValue === undefined || rawValue === null || clean(rawValue) === "" ? "" : money(rawValue), codigoPDV: clean(option.id || option.codigo), disponibilidade: "" });
    }
  }

  async function extract() {
    const root = document.querySelector("#listaProdutos");
    if (!root) throw new Error("AçaíStation: não encontrei #listaProdutos.");
    const rows = [];
    const warnings = [];
    const seen = new Set();
    let category = "Sem categoria";
    let productCount = 0;
    let photoCount = 0;

    // Percorre a sequência do documento para associar cada card ao título de categoria imediatamente anterior.
    for (const node of [...root.children]) {
      if (node.matches?.(".estranha, .title-category")) {
        category = clean(node.querySelector("h1,h2,h3,p")?.textContent || node.textContent) || "Sem categoria";
        continue;
      }
      if (!node.matches?.(".item-container")) continue;
      const data = node.querySelector('.btn-add[data-id][data-titulo]');
      if (!data) continue;
      const id = clean(data.getAttribute("data-id"));
      const name = clean(data.getAttribute("data-titulo"));
      if (!name) continue;
      const key = id || `${category}|${name}|${data.getAttribute("data-valor")}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const description = clean(data.getAttribute("data-full-text") || node.querySelector(".detalhes-container, .item-description")?.textContent);
      const sizes = parseJson(data.getAttribute("data-tamanhos"), []);
      const additions = parseJson(data.getAttribute("data-adicionais"), []);
      const imageElement = node.querySelector(".box-img-item img, img");
      const image = abs(node.querySelector(".box-img-item a.lightbox-link")?.getAttribute("href") || imageElement?.getAttribute("src") || imageElement?.getAttribute("data-src") || imageElement?.currentSrc || "");
      const rawPriceText = clean(data.getAttribute("data-valor"));
      const rawPrice = rawPriceText ? moneyNumber(rawPriceText) : null;
      const sizePrices = (Array.isArray(sizes) ? sizes : []).map((size) => moneyNumber(size?.valor)).filter((value) => value > 0);
      const basePrice = sizePrices.length ? Math.min(...sizePrices) : rawPrice;
      const originalPriceText = clean(data.getAttribute("data-money-original"));
      const originalPrice = originalPriceText ? moneyNumber(originalPriceText) : null;
      const activeSale = String(data.getAttribute("data-active-sale") || "0") === "1";
      const hasSalePrice = activeSale && originalPrice !== null && rawPrice !== null && originalPrice > rawPrice;
      const itemValue = hasSalePrice ? originalPrice : basePrice;
      const promo = hasSalePrice ? rawPrice : null;

      if (rows.length === 0 || rows[rows.length - 1]?.nome !== category || rows[rows.length - 1]?.tipo !== "Categoria") rows.push({ tipo: "Categoria", nome: category });
      rows.push({ tipo: "Produto", nome, descricao, valor: itemValue === null ? "" : money(itemValue), valorPromocional: promo === null ? "" : money(promo), imagem: image, codigoPDV: id, disponibilidade: "" });
      productCount += 1;
      if (image) photoCount += 1;
      else warnings.push({ produto: name, motivo: "Foto não encontrada no card; o produto será exportado sem imagem." });

      if (sizes.length > 1) {
        const options = sizes.map((size) => ({ titulo: size?.titulo, descricao: size?.descricao, valor: Math.max(0, moneyNumber(size?.valor) - basePrice), id: size?.id }));
        addOptionGroup(rows, "Tamanhos", "Selecione o tamanho do produto", 1, 1, options);
      }

      if (Array.isArray(additions) && additions.length) {
        const groups = new Map();
        for (const option of additions) {
          const groupName = clean(option?.categoria || "Adicionais");
          if (!groups.has(groupName)) groups.set(groupName, []);
          groups.get(groupName).push(option);
        }
        for (const [groupName, options] of groups) {
          const min = Math.max(0, ...options.map((option) => Number(option?.min) || 0));
          const max = Math.max(1, ...options.map((option) => Number(option?.max) || 1));
          const groupDescription = clean(options[0]?.desc_categoria);
          addOptionGroup(rows, groupName, groupDescription, min, max, options.map((option) => ({ titulo: option.titulo, descricao: option.descricao, valor: option.valor, id: option.id })));
        }
      }
      if (!description) warnings.push({ produto: name, motivo: "Descrição não encontrada nos atributos data-full-text/detalhes-container." });
    }

    if (!productCount) throw new Error("AçaíStation: nenhum produto .item-container com .btn-add[data-titulo] foi localizado.");
    if (photoCount < productCount) warnings.unshift({ motivo: `${productCount - photoCount} de ${productCount} produtos não possuem foto utilizável.` });
    return { nomeArquivo: `cardapio_acaiestation_${new Date().toISOString().slice(0, 10)}`, dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.acaiestation = { extract };
})();
