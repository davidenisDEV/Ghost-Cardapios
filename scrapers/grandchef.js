(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "grandchef";

  function arr(container, key) {
    const value = container && container[key];
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.data)) return value.data;
    return [];
  }

  function clean(value) {
    return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
  }

  function num(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function money(value) {
    const n = num(value);
    return n == null ? "" : n.toFixed(2).replace(".", ",");
  }

  function parseBrl(text) {
    const s = clean(text).replace(/\u00a0/g, " ");
    const matches = [...s.matchAll(/R\$\s*(-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|-?\d+(?:[.,]\d{1,2})?)/gi)];
    if (!matches.length) return null;
    const raw = matches[matches.length - 1][1];
    const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }

  function normalizeUrl(value) {
    const s = clean(value);
    return s || "";
  }

  function imageKey(value) {
    const s = normalizeUrl(value);
    if (!s) return "";
    try {
      const u = new URL(s, location.href);
      u.hash = "";
      u.search = "";
      return u.href;
    } catch (_) {
      return s.split(/[?#]/)[0];
    }
  }

  function parseAppDataScriptText(scriptText) {
    const text = String(scriptText || "");
    const marker = "window.__APP_DATA__";
    const markerIndex = text.indexOf(marker);
    if (markerIndex < 0) return null;

    const eq = text.indexOf("=", markerIndex + marker.length);
    if (eq < 0) return null;
    const start = text.indexOf("{", eq + 1);
    if (start < 0) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  }

  function readState(doc) {
    const script = doc.getElementById("__APP_DATA__");
    if (!script) return null;
    return parseAppDataScriptText(script.textContent || script.innerText || "");
  }

  function browserSnapshot(doc) {
    const snapshot = {
      visibleCategoryIds: new Set(),
      cardsByImage: new Map(),
      cardsByCategoryAndName: new Map(),
      cardCount: 0
    };

    const groups = Array.from(doc.querySelectorAll(".group-list[data-id]"));
    let order = 0;
    for (const group of groups) {
      const categoryId = clean(group.getAttribute("data-id"));
      if (categoryId) snapshot.visibleCategoryIds.add(categoryId);

      const cards = Array.from(group.querySelectorAll(".product-card"));
      for (const card of cards) {
        const img = card.querySelector("img[src], img[data-src]");
        const image = normalizeUrl(img?.getAttribute("src") || img?.getAttribute("data-src") || "");

        const titleEl = card.querySelector(".q-item__label:not(.q-item__label--caption)");
        const labels = Array.from(card.querySelectorAll(".q-item__label"))
          .map((el) => clean(el.textContent))
          .filter(Boolean);
        const name = clean(titleEl?.textContent) || labels[0] || "";

        let price = null;
        const priceNodes = Array.from(card.querySelectorAll("a, .text-theme-green-7, .text-positive, span, div"));
        for (let i = priceNodes.length - 1; i >= 0; i -= 1) {
          const t = clean(priceNodes[i].textContent);
          if (!/R\$/i.test(t)) continue;
          const parsed = parseBrl(t);
          if (parsed != null) {
            price = parsed;
            break;
          }
        }

        const row = { categoryId, name, image, price, order: order++ };
        const ik = imageKey(image);
        if (ik) snapshot.cardsByImage.set(ik, row);
        if (categoryId && name) snapshot.cardsByCategoryAndName.set(`${categoryId}::${name.toLowerCase()}`, row);
        snapshot.cardCount += 1;
      }
    }

    return snapshot;
  }

  function buildProductMap(state) {
    const products = new Map();
    for (const product of arr(state, "product")) {
      if (product?.id != null) products.set(String(product.id), { ...product, id: String(product.id) });
    }

    // Produtos do tipo pacote podem existir apenas embutidos em promotional.data.
    for (const row of arr(state, "promotional")) {
      if (!row?.produto || row.produto_id == null) continue;
      const id = String(row.produto_id);
      if (!products.has(id)) products.set(id, { ...row.produto, id });
    }
    return products;
  }

  function normalizeCalc(value) {
    const t = clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (t.includes("maior") || t.includes("max")) return "Mais cara";
    if (t.includes("menor") || t.includes("min")) return "Mais barato";
    if (t.includes("media")) return "Media";
    return "Soma";
  }

  function buildCatalog(state, snapshot) {
    const categoryMap = new Map(arr(state, "category").map((c) => [String(c.id), c]));
    const productMap = buildProductMap(state);

    const groupsByParent = new Map();
    for (const group of arr(state, "group")) {
      if (!group || group.produto_id == null || group.data_arquivado != null) continue;
      const parentId = String(group.produto_id);
      const list = groupsByParent.get(parentId) || [];
      list.push({ ...group, id: String(group.id) });
      groupsByParent.set(parentId, list);
    }
    for (const list of groupsByParent.values()) {
      list.sort((a, b) => (num(a.ordem) || 0) - (num(b.ordem) || 0));
    }

    const packageEntriesByGroup = new Map();
    for (const entry of arr(state, "pacote")) {
      if (!entry || entry.grupo_id == null || entry.data_arquivado != null) continue;
      const groupId = String(entry.grupo_id);
      const list = packageEntriesByGroup.get(groupId) || [];
      list.push({ ...entry, id: String(entry.id) });
      packageEntriesByGroup.set(groupId, list);
    }

    function cardFor(product) {
      const ik = imageKey(product.imagem_url || product.foto_url || product.apresentacao_url);
      if (ik && snapshot.cardsByImage.has(ik)) return snapshot.cardsByImage.get(ik);
      const cid = product.categoria_id == null ? "" : String(product.categoria_id);
      const name = clean(product.descricao).toLowerCase();
      if (cid && name) return snapshot.cardsByCategoryAndName.get(`${cid}::${name}`) || null;
      return null;
    }

    function includeProduct(product) {
      const card = cardFor(product);
      if (snapshot.cardCount > 0) return Boolean(card);

      const cid = product.categoria_id == null ? "" : String(product.categoria_id);
      if (snapshot.visibleCategoryIds.size > 0) {
        return snapshot.visibleCategoryIds.has(cid) && product.data_arquivado == null && product.disponivel !== false;
      }
      return product.data_arquivado == null && product.disponivel !== false;
    }

    function optionGroups(parentId) {
      return (groupsByParent.get(String(parentId)) || []).map((group) => {
        const entries = (packageEntriesByGroup.get(String(group.id)) || [])
          .filter((entry) => entry.disponivel !== false)
          .map((entry) => {
            const child = entry.produto_id == null ? null : productMap.get(String(entry.produto_id));
            return {
              name: clean(child?.descricao) || `Opção ${entry.id}`,
              description: clean(child?.detalhes),
              value: num(entry.valor) ?? 0,
              image: normalizeUrl(child?.imagem_url || child?.foto_url || child?.apresentacao_url),
              code: child?.codigo == null ? "" : String(child.codigo),
              min: num(entry.quantidade_minima) ?? 0,
              max: num(entry.quantidade_maxima),
              available: entry.disponivel !== false
            };
          });

        const min = num(group.quantidade_minima) ?? 0;
        const max = num(group.quantidade_maxima);
        const allowsRepeat = (max != null && max > 1) && entries.some((entry) => (entry.max ?? 1) > 1);
        const type = max != null && max <= 1
          ? "Apenas uma opcao"
          : (allowsRepeat ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao");

        return {
          name: clean(group.nome || group.descricao) || "Opções",
          description: clean(group.descricao),
          min,
          max: max ?? (min > 0 ? min : 1),
          type,
          calc: normalizeCalc(group.funcao),
          options: entries
        };
      }).filter((group) => group.options.length > 0);
    }

    const items = [];
    for (const product of productMap.values()) {
      if (!includeProduct(product)) continue;
      const card = cardFor(product);
      const categoryId = product.categoria_id == null ? "" : String(product.categoria_id);
      const category = categoryMap.get(categoryId);
      const basePrice = num(product.preco_venda);
      const displayPrice = card?.price != null ? card.price : basePrice;

      items.push({
        id: String(product.id),
        name: clean(product.descricao),
        description: clean(product.detalhes),
        categoryId,
        category: clean(category?.descricao || product.categoria?.descricao || "Sem categoria"),
        categoryOrder: num(category?.ordem) || 0,
        domOrder: card?.order ?? Number.MAX_SAFE_INTEGER,
        code: product.codigo == null ? "" : String(product.codigo),
        basePrice,
        displayPrice,
        image: normalizeUrl(product.imagem_url || product.foto_url || product.apresentacao_url),
        available: card ? true : product.disponivel !== false,
        groups: optionGroups(product.id)
      });
    }

    items.sort((a, b) => {
      if (a.domOrder !== b.domOrder && (a.domOrder !== Number.MAX_SAFE_INTEGER || b.domOrder !== Number.MAX_SAFE_INTEGER)) {
        return a.domOrder - b.domOrder;
      }
      return a.categoryOrder - b.categoryOrder || a.category.localeCompare(b.category, "pt-BR") || a.name.localeCompare(b.name, "pt-BR");
    });

    return items;
  }

  function rowsFromCatalog(items) {
    const rows = [];
    let lastCategory = null;

    for (const item of items) {
      if (item.category !== lastCategory) {
        rows.push({ tipo: "Categoria", nome: item.category });
        lastCategory = item.category;
      }

      const base = item.basePrice;
      const shown = item.displayPrice;
      const hasPromo = base != null && shown != null && shown >= 0 && shown + 0.009 < base;
      const productValue = hasPromo ? base : shown;

      rows.push({
        tipo: "Produto",
        nome: item.name,
        descricao: item.description,
        valor: money(productValue),
        valorPromocional: hasPromo ? money(shown) : "",
        imagem: item.image,
        codigoPDV: item.code,
        disponibilidade: item.available ? "Delivery" : "Visualizacao"
      });

      for (const group of item.groups) {
        rows.push({
          tipo: "Complemento",
          nome: group.name,
          descricao: group.description,
          tipoComplemento: group.type,
          qtdeMinima: String(group.min ?? 0),
          qtdeMaxima: String(group.max ?? 1),
          calculoComplementos: group.calc,
          reaproveitar: "Nao"
        });

        for (const option of group.options) {
          // GrandChef: pacote.valor é o valor da escolha dentro deste pacote.
          // Não usar preco_venda do produto-filho aqui, pois isso inflaria combos.
          rows.push({
            tipo: "Opcao",
            nome: option.name,
            descricao: option.description,
            valor: money(option.value),
            imagem: option.image,
            codigoPDV: option.code,
            disponibilidade: option.available ? "Delivery" : "Visualizacao"
          });
        }
      }
    }
    return rows;
  }

  function filename() {
    const slug = clean(location.hostname)
      .replace(/\.grandchef\.com\.br$/i, "")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "loja";
    return `catalogo_grandchef_${slug}`;
  }

  async function extract() {
    const state = readState(document);
    if (!state) {
      throw new Error("GrandChef detectado, mas o script __APP_DATA__ não foi encontrado. Recarregue a página do cardápio e tente novamente.");
    }

    const snapshot = browserSnapshot(document);
    const items = buildCatalog(state, snapshot);
    const dadosBrutos = rowsFromCatalog(items);

    if (!items.length) {
      throw new Error("GrandChef: os dados estruturados foram encontrados, mas nenhum produto visível pôde ser relacionado ao cardápio.");
    }

    const warnings = [];
    const semPreco = items.filter((item) => item.displayPrice == null && item.basePrice == null);
    if (semPreco.length) warnings.push(`${semPreco.length} produto(s) GrandChef sem preço`);

    console.log("Hermes GrandChef:", {
      structuredProducts: arr(state, "product").length,
      structuredCategories: arr(state, "category").length,
      structuredGroups: arr(state, "group").length,
      packageEntries: arr(state, "pacote").length,
      renderedCards: snapshot.cardCount,
      exportedProducts: items.length,
      exportedRows: dadosBrutos.length
    });

    return {
      nomeArquivo: filename(),
      dadosBrutos,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };

  // Exposto apenas para smoke tests locais; não interfere no runner.
  window.CardapioExt.GrandChefDebug = {
    parseAppDataScriptText,
    buildCatalog,
    rowsFromCatalog,
    browserSnapshot
  };
})();
