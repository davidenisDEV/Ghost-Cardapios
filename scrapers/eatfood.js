(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "eatfood";
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    const raw = value == null ? "" : String(value);
    return Utils?.limparSeguro
      ? Utils.limparSeguro(raw)
      : raw.replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();
  }

  function key(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  function slug(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 90) || "loja";
  }

  function number(value, fallback = 0) {
    if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
    let raw = clean(value).replace(/[^0-9,.-]/g, "");
    if (!raw) return fallback;
    const comma = raw.lastIndexOf(",");
    const dot = raw.lastIndexOf(".");
    if (comma > dot) raw = raw.replace(/\./g, "").replace(",", ".");
    else if (dot > comma && comma >= 0) raw = raw.replace(/,/g, "");
    else if (comma >= 0) raw = raw.replace(",", ".");
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  function money(value) {
    return number(value, 0).toFixed(2).replace(".", ",");
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração EatFood cancelada pelo usuário.");
  }

  function notify(message, current = 0, total = 0) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message: clean(message),
        current,
        total
      });
    } catch (_) {}
  }

  function platformDetected() {
    const host = clean(location.hostname).toLowerCase();
    const html = String(document.documentElement?.innerHTML || "");
    return Boolean(
      /(?:^|\.)eatfood\.app$/i.test(host) ||
      (/flutter-view|flt-semantics-host/i.test(html) && /EatFood - Card[aá]pio Digital Integrado ao WhatsApp/i.test(html)) ||
      /ajxapp\.s3\.sa-east-1\.amazonaws\.com\/confempresas\//i.test(html)
    );
  }

  function fieldEntries(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    return Object.entries(obj).map(([k, v]) => [key(k), v, k]);
  }

  function field(obj, names, fallback = undefined) {
    if (!obj || typeof obj !== "object") return fallback;
    const entries = fieldEntries(obj);
    for (const name of names) {
      const wanted = key(name);
      const found = entries.find(([k]) => k === wanted);
      if (found) return found[1];
    }
    return fallback;
  }

  function arrayField(obj, names) {
    const value = field(obj, names, null);
    return Array.isArray(value) ? value : [];
  }

  function stringField(obj, names) {
    const value = field(obj, names, "");
    if (value == null || typeof value === "object") return "";
    return clean(value);
  }

  function idField(obj) {
    return stringField(obj, [
      "id", "codigo", "cod", "codigoPdv", "codigo_pdv", "sku", "externalCode",
      "idProduto", "produtoId", "id_produto", "idItem", "itemId", "codProduto",
      "codigoProduto", "produtoCodigo", "produto_codigo", "codItem", "codigoItem",
      "idComplemento", "idOpcao", "idGrupo", "idCategoria", "categoriaId", "codCategoria",
      "codigoCategoria", "categoriaCodigo"
    ]);
  }

  function nameField(obj) {
    return stringField(obj, [
      "nome", "name", "titulo", "title", "descricaoResumida", "descricao_resumida",
      "nomeProduto", "produtoNome", "label", "produto", "descProduto", "descricaoProduto",
      "nomeItem", "itemNome", "descItem", "descricaoItem", "nomeOpcao", "opcaoNome",
      "nomeGrupo", "grupoNome", "descricao", "description", "desc"
    ]);
  }

  function descriptionField(obj) {
    const description = stringField(obj, [
      "__hermesDescription", "descricaoCompleta", "detalheProduto", "detalhes", "details", "observacao", "observacoes",
      "composicao", "ingredientes", "texto", "subtitulo", "subtitle", "complementoDescricao",
      "description", "descricao"
    ]);
    return key(description) === key(nameField(obj)) ? "" : description;
  }

  function normalizeImageUrl(value) {
    const raw = clean(value);
    if (!raw) return "";
    if (/^data:/i.test(raw)) return "";
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith("//")) return `https:${raw}`;
    if (/^(?:assets?\/|images?\/|uploads?\/|produtos?\/|fotos?\/)/i.test(raw) || /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i.test(raw)) {
      try { return new URL(raw, location.origin).href; } catch (_) { return raw; }
    }
    return "";
  }

  function imageFromValue(value, depth = 0) {
    if (value == null || depth > 3) return "";
    if (typeof value === "string" || typeof value === "number") return normalizeImageUrl(value);
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 8)) {
        const found = imageFromValue(item, depth + 1);
        if (found) return found;
      }
      return "";
    }
    if (typeof value !== "object") return "";
    const preferred = [
      "url", "src", "link", "path", "caminho", "arquivo", "file", "filename",
      "imagem", "image", "foto", "photo", "thumbnail", "thumb", "original"
    ];
    for (const name of preferred) {
      const nested = field(value, [name], undefined);
      if (nested === undefined) continue;
      const found = imageFromValue(nested, depth + 1);
      if (found) return found;
    }
    for (const [k, nested] of fieldEntries(value)) {
      if (!/imagem|image|foto|photo|thumb|arquivo|file|url|src|path/.test(k)) continue;
      const found = imageFromValue(nested, depth + 1);
      if (found) return found;
    }
    return "";
  }

  function imageField(obj) {
    if (!obj || typeof obj !== "object") return "";
    const names = [
      "__hermesImage", "imagem", "image", "foto", "photo", "urlImagem", "imagemUrl", "imageUrl",
      "url_foto", "fotoUrl", "thumb", "thumbnail", "src", "caminhoImagem", "pathImagem",
      "arquivoImagem", "imagemProduto", "fotoProduto", "linkImagem", "urlFoto", "fotoPrincipal",
      "imagemPrincipal", "arquivoFoto", "urlArquivo", "linkFoto", "link_foto", "pathFoto"
    ];
    for (const name of names) {
      const value = field(obj, [name], undefined);
      if (value === undefined) continue;
      const found = imageFromValue(value);
      if (found) return found;
    }
    for (const [k, value] of fieldEntries(obj)) {
      if (!/imagem|image|foto|photo|thumb/.test(k)) continue;
      const found = imageFromValue(value);
      if (found) return found;
    }
    return "";
  }

  function priceValue(obj) {
    const candidates = [
      "valor", "preco", "price", "valorVenda", "precoVenda", "valorUnitario", "precoUnitario",
      "vlr", "vlrVenda", "salePrice", "basePrice", "amount", "valorProduto", "vlVenda",
      "vlr_venda", "valor_venda", "preco_venda", "preco1", "valor1", "vlUnitario",
      "vlrUnitario", "precoAtual", "valorAtual", "precoDelivery", "valorDelivery",
      "precoVendaDelivery", "valorVendaDelivery", "vlVendaDelivery", "precoProduto"
    ];
    for (const name of candidates) {
      const value = field(obj, [name], undefined);
      if (value !== undefined && value !== null && value !== "") return number(value, 0);
    }
    return 0;
  }

  function promoValue(obj) {
    const candidates = [
      "valorPromocional", "precoPromocional", "promoPrice", "promotionPrice", "salePrice",
      "valorOferta", "precoOferta", "discountPrice"
    ];
    for (const name of candidates) {
      const value = field(obj, [name], undefined);
      if (value !== undefined && value !== null && value !== "") {
        const n = number(value, 0);
        if (n > 0) return n;
      }
    }
    return 0;
  }

  function boolField(obj, names) {
    const value = field(obj, names, undefined);
    if (value === undefined || value === null || value === "") return null;
    if (typeof value === "boolean") return value;
    const s = key(value);
    if (["true", "1", "sim", "s", "ativo", "disponivel"].includes(s)) return true;
    if (["false", "0", "nao", "n", "inativo", "indisponivel"].includes(s)) return false;
    return null;
  }

  function optionArrays(group) {
    if (Array.isArray(group?.__hermesInjectedOptions) && group.__hermesInjectedOptions.length) return group.__hermesInjectedOptions;
    const preferred = [
      "opcoes", "options", "itens", "items", "adicionais", "complementos", "valores",
      "sabores", "choices", "alternativas", "subitens", "produtos", "itensGrupo",
      "opcoesGrupo", "itensComplemento", "complementoItens", "respostas", "alternatives"
    ];
    for (const name of preferred) {
      const arr = arrayField(group, [name]);
      if (arr.length) return arr;
    }
    const nested = field(group, ["grupo", "group"], null);
    if (nested && typeof nested === "object") return optionArrays(nested);
    return [];
  }

  function groupArrays(product) {
    const injected = Array.isArray(product?.__hermesGroups) ? product.__hermesGroups.filter(Boolean) : [];
    const names = [
      "complementos", "adicionais", "opcionais", "grupos", "groups", "optionsGroups",
      "optionGroups", "modifierGroups", "modificadores", "variacoes", "perguntas",
      "acrescimos", "complementGroups", "grupoComplementos", "etapa", "etapas", "steps",
      "gruposComplementos", "grupoAdicionais", "adicionaisProduto", "opcionaisProduto",
      "complementosProduto", "gruposOpcionais", "escolhas"
    ];
    const found = [...injected];
    for (const [normalized, value] of fieldEntries(product)) {
      if (!Array.isArray(value) || !value.length) continue;
      if (names.map(key).includes(normalized)) found.push(...value);
    }
    return found;
  }

  function groupName(group) {
    const nested = field(group, ["grupo", "group"], null);
    return nameField(group) || nameField(nested) || "Escolha uma opção";
  }

  function groupMin(group) {
    const nested = field(group, ["grupo", "group"], null);
    const value = field(group, [
      "min", "minimo", "quantidadeMinima", "qtdeMinima", "minSelect", "minQty", "minimoSelecao"
    ], field(nested, ["min", "minimo", "quantidadeMinima", "qtdeMinima", "minQty"], 0));
    return Math.max(0, Number.parseInt(value, 10) || 0);
  }

  function groupMax(group, optionCount) {
    const nested = field(group, ["grupo", "group"], null);
    const value = field(group, [
      "max", "maximo", "quantidadeMaxima", "qtdeMaxima", "maxSelect", "maxQty", "maximoSelecao"
    ], field(nested, ["max", "maximo", "quantidadeMaxima", "qtdeMaxima", "maxQty"], 0));
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : Math.max(1, optionCount || 1);
  }

  function calcMode(group) {
    const raw = key(field(group, ["calculo", "calculation", "calcMode", "tipoCalculo", "modoCalculo"], ""));
    if (/media|average|avg/.test(raw)) return "Media";
    if (/maior|max|maiscar/.test(raw)) return "Mais cara";
    if (/menor|min|maisbarat/.test(raw)) return "Mais barato";
    return "Soma";
  }

  let __eatfoodImageResourcesCache = null;
  function eatfoodImageResources() {
    if (__eatfoodImageResourcesCache) return __eatfoodImageResourcesCache;
    __eatfoodImageResourcesCache = Array.from(performance.getEntriesByType?.("resource") || [])
      .map(entry => clean(entry?.name))
      .filter(url => /^https?:\/\//i.test(url) && /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i.test(url));
    return __eatfoodImageResourcesCache;
  }

  function resourceImageForProduct(product) {
    const id = idField(product);
    const nameKey = key(nameField(product));
    const urls = eatfoodImageResources();
    if (id) {
      const byId = urls.find(url => String(url).includes(String(id)));
      if (byId) return byId;
    }
    if (nameKey && nameKey.length >= 6) {
      const byName = urls.find(url => key(decodeURIComponent(String(url))).includes(nameKey));
      if (byName) return byName;
    }
    return "";
  }

  function productRow(product) {
    const base = priceValue(product);
    const promo = promoValue(product);
    return {
      tipo: "Produto",
      nome: nameField(product),
      descricao: descriptionField(product),
      valor: money(base),
      valorCusto: "",
      valorPromocional: promo > 0 && promo < base ? money(promo) : "",
      imagem: imageField(product) || resourceImageForProduct(product),
      codigoPDV: idField(product),
      disponibilidade: "0"
    };
  }

  function complementRows(product, detailFallback = null) {
    const rows = [];
    let groups = groupArrays(product);
    if (!groups.length && detailFallback) groups = groupArrays(detailFallback);

    for (const group of groups) {
      stopCheck();
      const options = optionArrays(group).filter(item => item && typeof item === "object" && nameField(item));
      if (!options.length) continue;
      const min = groupMin(group);
      const max = groupMax(group, options.length);
      rows.push({
        tipo: "Complemento",
        nome: groupName(group),
        descricao: "",
        valor: "",
        valorCusto: "",
        valorPromocional: "",
        imagem: "",
        codigoPDV: "",
        disponibilidade: "",
        tipoComplemento: max <= 1 ? "Apenas uma opcao" : (max > options.length ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
        qtdeMinima: String(Math.min(min, max)),
        qtdeMaxima: String(max),
        calculoComplementos: calcMode(group),
        reaproveitar: "Nao"
      });
      for (const option of options) {
        const active = boolField(option, ["ativo", "active", "disponivel", "available", "habilitado", "enabled"]);
        if (active === false) continue;
        rows.push({
          tipo: "Opcao",
          nome: nameField(option),
          descricao: descriptionField(option),
          valor: money(priceValue(option)),
          valorCusto: "",
          valorPromocional: "",
          imagem: imageField(option),
          codigoPDV: idField(option),
          disponibilidade: "0"
        });
      }
    }
    return rows;
  }

  function looksLikeProduct(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    const name = nameField(obj);
    if (!name) return false;
    const keys = fieldEntries(obj).map(([k]) => k);
    const hasPrice = keys.some(k => /(?:^|_)(?:preco|price|valor|amount|vlr|vl)(?:$|venda|unit|produto|delivery|atual|promo)/.test(k) || /^(?:preco|price|valor|amount|vlr|vl)/.test(k));
    const hasImage = keys.some(k => /imagem|image|foto|photo|thumb/.test(k));
    const hasProductId = keys.some(k => /(?:id|codigo|cod).*produto|produto.*(?:id|codigo|cod)/.test(k));
    const hasGroups = groupArrays(obj).length > 0;
    const explicitProductKey = keys.some(k => /^(?:produto|product)$/.test(k));
    return hasPrice || hasImage || hasProductId || hasGroups || explicitProductKey;
  }

  function productArrayFromCategory(category) {
    const names = ["produto", "produtos", "products", "itens", "items", "menuItems", "produtosCategoria", "listaProdutos", "lista", "data", "produtoList", "itensCategoria"];
    for (const name of names) {
      const arr = arrayField(category, [name]);
      if (arr.some(looksLikeProduct)) return arr.filter(looksLikeProduct);
    }
    return [];
  }

  function categoryName(category) {
    return stringField(category, ["tipo", "nome", "categoria", "category", "nomeCategoria", "descricaoCategoria", "descCategoria", "categoriaDescricao", "descricao"]) || nameField(category) || "Cardápio";
  }

  function eatFoodIsVisible(obj) {
    const raw = field(obj, ["exibir", "ativo", "disponivel"], undefined);
    if (raw === undefined || raw === null || raw === "") return true;
    if (typeof raw === "boolean") return raw;
    return !["n", "nao", "false", "0", "inativo", "indisponivel"].includes(key(raw));
  }

  function eatFoodPdvCode(obj) {
    return stringField(obj, [
      "produto_interno", "produtoInterno", "item_interno", "itemInterno",
      "adicional_interno", "adicionalInterno", "opcao_interno", "opcaoInterno",
      "codigo_interno", "codigoInterno", "cod_interno", "codInterno",
      "codigoPdv", "codigo_pdv", "sku", "codigo", "cod", "id"
    ]);
  }

  function eatFoodBasePrice(product) {
    const online = field(product, ["valor_online", "valorOnline"], undefined);
    if (online !== undefined && online !== null && online !== "") return number(online, 0);
    return priceValue(product);
  }

  function eatFoodPromoPrice(product, base) {
    const onlineEnabled = key(field(product, ["promocao_online", "promocaoOnline"], "")) === "s";
    const onlinePromo = field(product, ["valor_online_promocao", "valorOnlinePromocao"], undefined);
    if (onlineEnabled && onlinePromo !== undefined && onlinePromo !== null && onlinePromo !== "") {
      const value = number(onlinePromo, 0);
      if (value > 0 && value < base) return value;
    }
    const localEnabled = key(field(product, ["ativarpromo", "ativarPromo"], "")) === "s";
    const localPromo = field(product, ["promocao", "valor_promocao", "valorPromocao"], undefined);
    if (localEnabled && localPromo !== undefined && localPromo !== null && localPromo !== "") {
      const value = number(localPromo, 0);
      if (value > 0 && value < base) return value;
    }
    return 0;
  }

  function eatFoodNativeProductRow(product) {
    const base = eatFoodBasePrice(product);
    const promo = eatFoodPromoPrice(product, base);
    return {
      tipo: "Produto",
      nome: stringField(product, ["produto", "nome", "name"]),
      descricao: stringField(product, ["descricao", "description"]),
      valor: money(base),
      valorCusto: "",
      valorPromocional: promo > 0 ? money(promo) : "",
      imagem: imageFromValue(field(product, ["img", "imagem", "image", "foto"], "")) || resourceImageForProduct(product),
      codigoPDV: eatFoodPdvCode(product),
      disponibilidade: "0"
    };
  }

  function eatFoodNativeOptionRows(product) {
    const rows = [];
    const groups = arrayField(product, ["etapa", "etapas"])
      .filter(group => group && typeof group === "object" && !Array.isArray(group));

    for (const group of groups) {
      const options = arrayField(group, ["itens", "items", "opcoes", "options"])
        .filter(option => option && typeof option === "object" && !Array.isArray(option) && eatFoodIsVisible(option));
      if (!options.length) continue;
      const min = Math.max(0, Number.parseInt(field(group, ["minimo", "min"], 0), 10) || 0);
      const maxRaw = Number.parseInt(field(group, ["maximo", "max"], 0), 10);
      const max = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : Math.max(1, options.length);
      rows.push({
        tipo: "Complemento",
        nome: stringField(group, ["nome", "name", "etapa"]) || "Escolha uma opção",
        descricao: "",
        valor: "",
        valorCusto: "",
        valorPromocional: "",
        imagem: "",
        codigoPDV: "",
        disponibilidade: "",
        tipoComplemento: max <= 1 ? "Apenas uma opcao" : (max > options.length ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
        qtdeMinima: String(Math.min(min, max)),
        qtdeMaxima: String(max),
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      });
      for (const option of options) {
        const optionName = stringField(option, ["nome", "produto", "descricao", "name", "item"]);
        if (!optionName) continue;
        const optionPrice = field(option, ["valor_online", "valorOnline"], undefined);
        rows.push({
          tipo: "Opcao",
          nome: optionName,
          descricao: "",
          valor: money(optionPrice !== undefined && optionPrice !== null && optionPrice !== "" ? optionPrice : priceValue(option)),
          valorCusto: "",
          valorPromocional: "",
          imagem: imageFromValue(field(option, ["img", "imagem", "image", "foto"], "")),
          codigoPDV: eatFoodPdvCode(option),
          disponibilidade: "0"
        });
      }
    }
    return rows;
  }

  function eatFoodBootstrapStore(data) {
    const candidates = Array.isArray(data) ? data : [data];
    for (const obj of candidates) {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
      const types = arrayField(obj, ["tipo"]);
      if (!types.length) continue;
      const hasNativeCategories = types.some(cat => cat && typeof cat === "object" && Array.isArray(field(cat, ["produto"], null)));
      const eatfoodFlag = key(field(obj, ["eatfood_usar", "eatfoodUsar"], ""));
      if (hasNativeCategories && (eatfoodFlag === "s" || stringField(obj, ["nomeonline", "nomeOnline"]) || field(obj, ["cod_empresa"], undefined) !== undefined)) return obj;
    }
    return null;
  }

  function buildEatFoodBootstrapCandidate(data, sourceLabel = "") {
    const store = eatFoodBootstrapStore(data);
    if (!store) return null;

    const rows = [];
    let productCount = 0;
    let complementCount = 0;
    let optionCount = 0;
    const seen = new Set();
    const categories = arrayField(store, ["tipo"])
      .filter(cat => cat && typeof cat === "object" && !Array.isArray(cat) && eatFoodIsVisible(cat))
      .sort((a, b) => number(field(a, ["sequencia"], 9999), 9999) - number(field(b, ["sequencia"], 9999), 9999));

    for (const category of categories) {
      const products = arrayField(category, ["produto"])
        .filter(product => product && typeof product === "object" && !Array.isArray(product) && eatFoodIsVisible(product))
        .sort((a, b) => number(field(a, ["sequencia"], 9999), 9999) - number(field(b, ["sequencia"], 9999), 9999));
      if (!products.length) continue;
      rows.push({ tipo: "Categoria", nome: categoryName(category) });
      for (const product of products) {
        const name = stringField(product, ["produto", "nome", "name"]);
        if (!name) continue;
        const signature = `${field(product, ["id", "produto_interno"], "")}|${key(name)}`;
        if (seen.has(signature)) continue;
        seen.add(signature);
        rows.push(eatFoodNativeProductRow(product));
        const extras = eatFoodNativeOptionRows(product);
        rows.push(...extras);
        productCount += 1;
        complementCount += extras.filter(row => row.tipo === "Complemento").length;
        optionCount += extras.filter(row => row.tipo === "Opcao").length;
      }
    }

    if (!productCount) return null;
    const imageCount = rows.filter(row => row.tipo === "Produto" && clean(row.imagem)).length;
    const descCount = rows.filter(row => row.tipo === "Produto" && clean(row.descricao)).length;
    return {
      rows,
      warnings: [],
      productCount,
      complementCount,
      optionCount,
      score: 1000000 + productCount * 100 + complementCount * 20 + optionCount * 3 + imageCount * 5 + descCount,
      sourceLabel: `${sourceLabel}:native-bootstrap`,
      nativeBootstrap: true
    };
  }

  function categoryId(product) {
    const direct = stringField(product, [
      "__hermesCategoryId", "categoriaId", "categoryId", "idCategoria", "categoria_id", "category_id", "grupoId", "idGrupo",
      "codGrupo", "codigoGrupo", "grupoCodigo", "codCategoria", "codigoCategoria", "categoriaCodigo", "categoria_cod", "cod_categoria",
      "grupoProdutoId", "idGrupoProduto", "grupo_produto_id", "id_grupo_produto",
      "familiaId", "idFamilia", "departamentoId", "idDepartamento", "secaoId", "idSecao",
      "grupo", "grupoIdProduto", "idGrupoItem", "tipoProdutoId", "idTipoProduto", "classeId", "idClasse"
    ]);
    if (direct) return direct;
    const cat = field(product, ["categoria", "category"], null);
    return idField(cat) || nameField(cat);
  }

  function categoryObjectName(product) {
    const injected = stringField(product, ["__hermesCategoryName"], "");
    if (injected) return injected;
    const cat = field(product, ["categoria", "category", "grupoProduto", "familia", "departamento", "secao"], null);
    if (cat && typeof cat === "object") return nameField(cat);
    return stringField(product, [
      "categoria", "category", "nomeCategoria", "categoriaNome", "descricaoCategoria", "descCategoria",
      "nomeGrupoProduto", "grupoProdutoNome", "descricaoGrupoProduto", "nomeFamilia", "familiaNome",
      "nomeDepartamento", "departamentoNome", "nomeSecao", "secaoNome",
      "grupoNome", "nomeGrupo", "tipoProdutoNome", "nomeTipoProduto", "classeNome", "nomeClasse"
    ]);
  }

  function looksLikeModifierGroupObject(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    const entries = fieldEntries(obj);
    const keys = new Set(entries.map(([k]) => k));
    const groupKeys = [
      "opcoes", "options", "choices", "alternativas", "respostas", "itensgrupo",
      "opcoesgrupo", "itenscomplemento", "complementoitens"
    ].map(key);
    const limitKeys = [
      "min", "minimo", "quantidademinima", "qtdeminima", "minselect", "minqty",
      "max", "maximo", "quantidademaxima", "qtdemaxima", "maxselect", "maxqty"
    ].map(key);
    const hasGroupArray = groupKeys.some(k => keys.has(k));
    const hasLimits = limitKeys.some(k => keys.has(k));
    const hasExplicitGroupId = Array.from(keys).some(k => /^(?:idgrupo|grupoid|idgrupocomplemento|grupocomplementoid|idgrupoadicional|grupoadicionalid|idpergunta|perguntaid)$/.test(k));
    const hasProductRef = Array.from(keys).some(k => /^(?:idproduto|produtoid|codproduto|codigoproduto|produtocodigo)$/.test(k));
    const nested = field(obj, ["grupo", "group"], null);
    const label = key(nameField(obj) || nameField(nested) || "");
    const groupishName = /escolh|adicion|complement|opcion|sabor|borda|tamanho|acompanh|ingrediente/.test(label);
    return (hasGroupArray && Boolean(label || hasLimits || hasExplicitGroupId)) ||
      (optionArrays(obj).length > 0 && (hasLimits || groupishName || hasExplicitGroupId)) ||
      (groupishName && (hasLimits || (hasExplicitGroupId && hasProductRef)));
  }

  function collectObjects(root, maxDepth = 7) {
    const out = [];
    const seen = new WeakSet();
    function walk(value, depth) {
      if (!value || typeof value !== "object" || depth > maxDepth) return;
      if (seen.has(value)) return;
      seen.add(value);
      if (!Array.isArray(value)) out.push(value);
      const entries = Array.isArray(value) ? value.slice(0, 500) : Object.values(value);
      for (const child of entries) walk(child, depth + 1);
    }
    walk(root, 0);
    return out;
  }

  function productReferenceId(obj) {
    if (!obj || typeof obj !== "object") return "";
    const direct = stringField(obj, [
      "idProduto", "produtoId", "id_produto", "produto_id", "codProduto", "codigoProduto",
      "produtoCodigo", "produto_codigo", "fkProduto", "produtoFk", "idItemProduto", "itemProdutoId"
    ]);
    if (direct) return direct;
    const product = field(obj, ["produto", "product"], null);
    return product && typeof product === "object" ? idField(product) : "";
  }

  function groupOwnId(obj) {
    return stringField(obj, [
      "idGrupoComplemento", "grupoComplementoId", "id_grupo_complemento", "grupo_complemento_id",
      "idGrupoAdicional", "grupoAdicionalId", "id_grupo_adicional", "grupo_adicional_id",
      "idPergunta", "perguntaId", "idEtapa", "etapaId", "idGrupo", "grupoId",
      "idComplemento", "complementoId", "codigoGrupo", "codGrupo", "id", "codigo"
    ]);
  }

  function optionGroupReferenceId(obj) {
    return stringField(obj, [
      "idGrupoComplemento", "grupoComplementoId", "id_grupo_complemento", "grupo_complemento_id",
      "idGrupoAdicional", "grupoAdicionalId", "id_grupo_adicional", "grupo_adicional_id",
      "idPergunta", "perguntaId", "idEtapa", "etapaId", "idGrupo", "grupoId",
      "grupo_id", "idComplementoGrupo", "complementoGrupoId"
    ]);
  }

  function looksLikeOptionObject(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || !nameField(obj)) return false;
    if (looksLikeModifierGroupObject(obj)) return false;
    const keys = fieldEntries(obj).map(([k]) => k);
    const explicit = keys.some(k => /opcao|option|alternativa|resposta|adicionalitem|itemadicional|complementoitem|itemcomplemento/.test(k));
    const groupRef = optionGroupReferenceId(obj);
    return Boolean(groupRef && (explicit || keys.some(k => /grupo(?:complemento|adicional)|pergunta|etapa/.test(k))));
  }

  function looksLikeProductVariant(obj) {
    if (!looksLikeProduct(obj) || looksLikeModifierGroupObject(obj) || looksLikeOptionObject(obj)) return false;
    const keys = fieldEntries(obj).map(([k]) => k);
    if (keys.some(k => /^(?:idopcao|opcaoid|idcomplementoitem|iditemcomplemento)$/.test(k))) return false;
    return true;
  }

  function addIndexed(map, k, value) {
    const normalized = clean(k);
    if (!normalized || !value) return;
    if (!map.has(normalized)) map.set(normalized, []);
    const list = map.get(normalized);
    if (!list.includes(value)) list.push(value);
  }

  function buildCategoryIndex(sources) {
    const byId = new Map();
    const categoryArrayNames = [
      "categorias", "categories", "gruposCategorias", "categoryList", "listaCategorias",
      "gruposProdutos", "grupoProdutos", "familias", "departamentos", "secoes", "sections",
      "tiposProdutos", "tipoProdutos", "classes", "grupos", "groups"
    ];

    function addCategory(obj) {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
      if (looksLikeProductVariant(obj) || looksLikeModifierGroupObject(obj)) return;
      const id = idField(obj);
      const name = categoryName(obj);
      if (id && name && key(name) !== "cardapio") byId.set(String(id), name);
    }

    for (const source of sources) {
      const categoryEndpoint = /categ|category|grupo.?prod|depart|secao|se[cç][aã]o|familia/i.test(clean(source?.label));
      for (const obj of collectObjects(source.data, 7)) {
        for (const arrName of categoryArrayNames) {
          const arr = arrayField(obj, [arrName]);
          for (const cat of arr) addCategory(cat);
        }
        if (productArrayFromCategory(obj).length || categoryEndpoint) addCategory(obj);
      }
    }
    return byId;
  }

  function buildProductVariantIndex(sources) {
    const byId = new Map();
    const byName = new Map();
    for (const source of sources) {
      for (const obj of collectObjects(source.data, 8)) {
        if (!looksLikeProductVariant(obj)) continue;
        const id = idField(obj);
        const name = key(nameField(obj));
        if (id) addIndexed(byId, id, obj);
        if (name) addIndexed(byName, name, obj);
      }
    }
    return { byId, byName };
  }

  function buildModifierRelationIndex(sources) {
    const groupById = new Map();
    const groups = [];
    const all = [];
    for (const source of sources) all.push(...collectObjects(source.data, 8));

    for (const obj of all) {
      if (!looksLikeModifierGroupObject(obj)) continue;
      const clone = obj;
      const id = groupOwnId(obj);
      if (id && !groupById.has(id)) groupById.set(id, clone);
      groups.push(clone);
    }

    for (const obj of all) {
      if (!looksLikeOptionObject(obj)) continue;
      const gid = optionGroupReferenceId(obj);
      const group = gid ? groupById.get(gid) : null;
      if (!group) continue;
      if (!Array.isArray(group.__hermesInjectedOptions)) group.__hermesInjectedOptions = [];
      const sig = `${idField(obj)}|${key(nameField(obj))}|${priceValue(obj).toFixed(4)}`;
      if (!group.__hermesInjectedOptions.some(item => `${idField(item)}|${key(nameField(item))}|${priceValue(item).toFixed(4)}` === sig)) {
        group.__hermesInjectedOptions.push(obj);
      }
    }

    const byProductId = new Map();
    function attach(productId, group) {
      if (!productId || !group) return;
      if (!byProductId.has(productId)) byProductId.set(productId, []);
      const list = byProductId.get(productId);
      const sig = `${groupOwnId(group)}|${key(groupName(group))}`;
      if (!list.some(item => `${groupOwnId(item)}|${key(groupName(item))}` === sig)) list.push(group);
    }

    for (const group of groups) attach(productReferenceId(group), group);

    for (const obj of all) {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
      const productId = productReferenceId(obj);
      if (!productId) continue;
      const gid = optionGroupReferenceId(obj);
      if (gid && groupById.has(gid)) attach(productId, groupById.get(gid));
      const arrays = [
        "grupos", "groups", "complementos", "adicionais", "opcionais", "modifierGroups",
        "optionGroups", "gruposComplementos", "grupoAdicionais", "perguntas", "etapas"
      ];
      for (const name of arrays) {
        const arr = arrayField(obj, [name]);
        for (const candidate of arr) {
          if (candidate && typeof candidate === "object") attach(productId, candidate);
          else if (candidate != null && groupById.has(String(candidate))) attach(productId, groupById.get(String(candidate)));
        }
      }
    }

    return { byProductId };
  }

  function bestVariantValue(variants, getter) {
    for (const variant of variants) {
      try {
        const value = getter(variant);
        if (value !== undefined && value !== null && value !== "" && !(typeof value === "number" && !Number.isFinite(value))) return value;
      } catch (_) {}
    }
    return "";
  }

  function enrichProduct(product, context) {
    if (!product || typeof product !== "object" || !context) return product;
    const id = idField(product);
    const name = key(nameField(product));
    const variants = [product];
    for (const item of (id ? context.productVariants.byId.get(id) || [] : [])) if (!variants.includes(item)) variants.push(item);
    for (const item of (name ? context.productVariants.byName.get(name) || [] : [])) if (!variants.includes(item)) variants.push(item);

    const merged = { ...product };
    const description = bestVariantValue(variants, descriptionField);
    if (description) merged.__hermesDescription = description;
    const image = bestVariantValue(variants, imageField);
    if (image) merged.__hermesImage = image;

    if (priceValue(merged) <= 0) {
      const p = bestVariantValue(variants, item => {
        const n = priceValue(item);
        return n > 0 ? n : "";
      });
      if (p !== "") merged.valor = p;
    }

    let catId = "";
    let catName = "";
    for (const variant of variants) {
      catId = catId || categoryId(variant);
      catName = catName || categoryObjectName(variant);
      if (catId && catName) break;
    }
    if (catId) merged.__hermesCategoryId = catId;
    if (!catName && catId) catName = context.categoryById.get(String(catId)) || "";
    if (catName) merged.__hermesCategoryName = catName;

    const groups = [];
    const signatures = new Set();
    function addGroup(group) {
      if (!group || typeof group !== "object") return;
      const sig = `${groupOwnId(group)}|${key(groupName(group))}`;
      if (signatures.has(sig)) return;
      signatures.add(sig);
      groups.push(group);
    }
    for (const variant of variants) for (const group of groupArrays(variant)) addGroup(group);
    for (const group of (id ? context.modifiers.byProductId.get(id) || [] : [])) addGroup(group);
    if (groups.length) merged.__hermesGroups = groups;
    return merged;
  }

  function buildDetailIndex(sources) {
    const byId = new Map();
    const byName = new Map();
    for (const source of sources) {
      for (const obj of collectObjects(source.data, 6)) {
        if (!looksLikeProduct(obj) || !groupArrays(obj).length) continue;
        const id = idField(obj);
        const name = key(nameField(obj));
        if (id && !byId.has(id)) byId.set(id, obj);
        if (name && !byName.has(name)) byName.set(name, obj);
      }
    }
    return { byId, byName };
  }

  function detailFor(product, index) {
    const id = idField(product);
    if (id && index.byId.has(id)) return index.byId.get(id);
    const name = key(nameField(product));
    return name ? index.byName.get(name) || null : null;
  }

  function buildCandidateFromObject(obj, detailIndex, context, sourceLabel = "") {
    if (looksLikeModifierGroupObject(obj)) return null;
    const rows = [];
    const warnings = [];
    const categories = arrayField(obj, ["categorias", "categories", "gruposCategorias", "categoryList", "tipo"]);
    const rootProducts = arrayField(obj, ["produtos", "products", "itens", "items", "menuItems", "catalogo", "cardapio"])
      .filter(looksLikeProduct);

    const nestedCategories = categories
      .map(cat => ({ cat, products: productArrayFromCategory(cat) }))
      .filter(item => item.products.length);

    let productCount = 0;
    let complementCount = 0;
    let optionCount = 0;
    const seenProducts = new Set();

    function addProduct(product) {
      product = enrichProduct(product, context);
      const name = nameField(product);
      if (!name) return;
      const signature = `${idField(product)}|${key(name)}`;
      if (seenProducts.has(signature)) return;
      seenProducts.add(signature);
      rows.push(productRow(product));
      const extras = complementRows(product, detailFor(product, detailIndex));
      rows.push(...extras);
      productCount += 1;
      complementCount += extras.filter(r => r.tipo === "Complemento").length;
      optionCount += extras.filter(r => r.tipo === "Opcao").length;
    }

    if (nestedCategories.length) {
      for (const { cat, products } of nestedCategories) {
        rows.push({ tipo: "Categoria", nome: categoryName(cat) });
        for (const product of products) addProduct(product);
      }
    } else if (rootProducts.length) {
      const categoryMap = new Map(context?.categoryById || []);
      for (const cat of categories) {
        const id = idField(cat);
        if (id) categoryMap.set(id, categoryName(cat));
      }
      const grouped = new Map();
      for (const rawProduct of rootProducts) {
        const product = enrichProduct(rawProduct, context);
        const catId = categoryId(product);
        const catName = categoryMap.get(String(catId || "")) || categoryObjectName(product) || "Cardápio";
        if (!grouped.has(catName)) grouped.set(catName, []);
        grouped.get(catName).push(product);
      }
      for (const [catName, products] of grouped.entries()) {
        rows.push({ tipo: "Categoria", nome: catName });
        for (const product of products) addProduct(product);
      }
    }

    if (!productCount) return null;
    if (!complementCount) warnings.push("EatFood: nenhum complemento apareceu no snapshot inicial; o Hermes abriu os produtos para capturar os detalhes sob demanda e usou a acessibilidade Flutter como fallback.");

    const imageCount = rows.filter(r => r.tipo === "Produto" && clean(r.imagem)).length;
    const descCount = rows.filter(r => r.tipo === "Produto" && clean(r.descricao)).length;
    const categoryCount = rows.filter(r => r.tipo === "Categoria").length;
    const score = productCount * 20 + complementCount * 12 + optionCount * 2 + imageCount * 5 + descCount * 2 + Math.min(categoryCount, 12) * 8 + (nestedCategories.length ? 30 : 0);
    return { rows, warnings, productCount, complementCount, optionCount, score, sourceLabel };
  }

  function allCandidatesFromData(data, detailIndex, context, label) {
    const out = [];
    const seen = new WeakSet();

    function walk(value, depth) {
      if (!value || typeof value !== "object" || depth > 6 || seen.has(value)) return;
      seen.add(value);

      if (Array.isArray(value)) {
        const objects = value.filter(item => item && typeof item === "object" && !Array.isArray(item));
        if (objects.length) {
          const categoryLike = objects.filter(item => !looksLikeModifierGroupObject(item) && productArrayFromCategory(item).length);
          if (categoryLike.length >= Math.min(2, objects.length)) {
            const candidate = buildCandidateFromObject({ categorias: objects }, detailIndex, context, `${label}:array-categories`);
            if (candidate) out.push(candidate);
          }
          const productLike = objects.filter(looksLikeProduct);
          if (productLike.length >= Math.min(2, objects.length)) {
            const candidate = buildCandidateFromObject({ produtos: productLike }, detailIndex, context, `${label}:array-products`);
            if (candidate) out.push(candidate);
          }
        }
        for (const child of value.slice(0, 500)) walk(child, depth + 1);
        return;
      }

      const candidate = buildCandidateFromObject(value, detailIndex, context, label);
      if (candidate) out.push(candidate);
      for (const child of Object.values(value)) walk(child, depth + 1);
    }

    walk(data, 0);
    return out;
  }

  function isStaticResource(url) {
    const s = clean(url);
    return /\.(?:js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|webp|gif|svg|ico|avif|mp4|webm|mp3|wav|wasm)(?:[?#]|$)/i.test(s);
  }

  function likelyJsonResource(url) {
    const s = clean(url);
    if (!/^https?:\/\//i.test(s) || isStaticResource(s)) return false;
    return /api|menu|cardap|categ|produt|item|loja|empresa|config|catalog|delivery|food|graphql|query|search|list|detail/i.test(s) || /\.json(?:[?#]|$)/i.test(s);
  }

  function candidateDataResource(entry) {
    const url = clean(entry?.name || entry);
    if (!/^https?:\/\//i.test(url) || isStaticResource(url)) return false;
    const initiator = key(entry?.initiatorType || "");
    let sameOrigin = false;
    try { sameOrigin = new URL(url, location.href).origin === location.origin; } catch (_) {}
    // Flutter frequentemente usa endpoints sem palavras como "api"/"produto".
    // Recursos iniciados por fetch/XHR e URLs same-origin não-estáticas são
    // tentados mesmo quando o caminho é opaco. O parser abaixo só aceita JSON.
    return sameOrigin || /fetch|xmlhttprequest|beacon/.test(initiator) || likelyJsonResource(url);
  }

  async function fetchJson(url) {
    try {
      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json, text/plain, */*" }
      });
      if (!response.ok) return null;
      const text = await response.text();
      return parseJsonText(text);
    } catch (_) {
      return null;
    }
  }

  function parseJsonText(raw) {
    let text = String(raw || "").replace(/^\uFEFF/, "").trim();
    if (!text) return null;
    // Alguns backends usam prefixos anti-XSSI antes do JSON.
    text = text.replace(/^\)\]\}',?\s*/, "").trim();
    if (!text.startsWith("{") && !text.startsWith("[")) {
      // Alguns endpoints devolvem o JSON serializado dentro de uma string JSON.
      if (text.startsWith('"') && text.endsWith('"')) {
        try {
          const inner = JSON.parse(text);
          if (typeof inner === "string") return parseJsonText(inner);
        } catch (_) {}
      }
      return null;
    }
    try { return JSON.parse(text); } catch (_) { return null; }
  }

  function eatFoodGlobalSlug() {
    try {
      const saved = parseJsonText(localStorage.getItem("eatfoodGET11") || "");
      const value = clean(saved?.global || saved?.key || "");
      if (value) return value;
    } catch (_) {}
    const host = clean(location.hostname).toLowerCase();
    const subdomain = host.endsWith(".eatfood.app") ? host.slice(0, -".eatfood.app".length) : "";
    if (subdomain && subdomain !== "www") return subdomain;
    const canonical = document.querySelector('link[rel="canonical"]')?.href || "";
    const match = canonical.match(/\/l\/([^/#?]+)/i);
    return match ? decodeURIComponent(match[1]) : "";
  }

  async function directBootstrapSource() {
    const global = eatFoodGlobalSlug();
    if (!global) return null;
    const url = `https://apionline.com.br:8443/v2/eatfood/bootstrap/nome/${encodeURIComponent(global)}`;
    const data = await fetchJson(url);
    return data ? { label: `direct:${url}`, data } : null;
  }

  function capturedNetworkSources() {
    const out = [];
    let raw = "";
    try {
      raw = String(document.getElementById("__hermes_eatfood_capture_data__")?.textContent || "");
    } catch (_) {}
    if (!raw) {
      try { raw = sessionStorage.getItem("__HERMES_EATFOOD_CAPTURE_V3__") || ""; } catch (_) {}
    }
    const entries = parseJsonText(raw);
    if (!Array.isArray(entries)) return out;

    for (const entry of entries) {
      const data = parseJsonText(entry?.body);
      if (!data) continue;
      const method = clean(entry?.method || "GET");
      const url = clean(entry?.url || "");
      out.push({ label: `captured:${method}:${url}`, data });
    }
    return out;
  }

  function storageSources() {
    const out = [];
    for (const [storage, label] of [[localStorage, "localStorage"], [sessionStorage, "sessionStorage"]]) {
      try {
        for (let i = 0; i < storage.length; i += 1) {
          const k = storage.key(i);
          if (/^__HERMES_EATFOOD_CAPTURE_/i.test(String(k || ""))) continue;
          const raw = storage.getItem(k);
          if (!raw || raw.length < 20) continue;
          const t = raw.trim();
          if (!t.startsWith("{") && !t.startsWith("[")) continue;
          try { out.push({ label: `${label}:${k}`, data: JSON.parse(t) }); } catch (_) {}
        }
      } catch (_) {}
    }
    return out;
  }

  async function cacheSources() {
    const out = [];
    try {
      if (!("caches" in window)) return out;
      const names = await caches.keys();
      for (const cacheName of names.slice(0, 12)) {
        const cache = await caches.open(cacheName);
        const requests = await cache.keys();
        for (const request of requests.slice(0, 220)) {
          if (!candidateDataResource({ name: request.url, initiatorType: "cache" })) continue;
          try {
            const response = await cache.match(request);
            if (!response) continue;
            const data = parseJsonText(await response.clone().text());
            if (data) out.push({ label: `cache:${request.url}`, data });
          } catch (_) {}
        }
      }
    } catch (_) {}
    return out;
  }

  async function resourceSources() {
    const entries = Array.from(performance.getEntriesByType?.("resource") || [])
      .filter(candidateDataResource)
      .sort((a, b) => {
        const pa = /fetch|xmlhttprequest/i.test(String(a?.initiatorType || "")) ? 2 : (likelyJsonResource(a?.name) ? 1 : 0);
        const pb = /fetch|xmlhttprequest/i.test(String(b?.initiatorType || "")) ? 2 : (likelyJsonResource(b?.name) ? 1 : 0);
        return pb - pa;
      });
    const unique = [];
    const seen = new Set();
    for (const entry of entries) {
      const url = clean(entry?.name);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      unique.push(url);
      if (unique.length >= 160) break;
    }
    const out = [];
    const workers = 6;
    let cursor = 0;
    async function worker() {
      while (cursor < unique.length) {
        const index = cursor++;
        stopCheck();
        const url = unique[index];
        const data = await fetchJson(url);
        if (data) out.push({ label: `network:${url}`, data });
      }
    }
    await Promise.all(Array.from({ length: Math.min(workers, unique.length || 1) }, worker));
    return out;
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  async function enableFlutterSemantics() {
    let placeholder = document.querySelector("flt-semantics-placeholder");
    if (!placeholder) return false;
    try {
      placeholder.click();
      placeholder.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
      placeholder.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
    } catch (_) {}
    for (let i = 0; i < 12; i += 1) {
      await sleep(180);
      if (document.querySelector("flt-semantics-host flt-semantics[aria-label], flt-semantics-host [role='button'][aria-label]")) return true;
    }
    return false;
  }

  function semanticNodes() {
    const root = document.querySelector("flt-semantics-host");
    if (!root) return [];
    return Array.from(root.querySelectorAll("flt-semantics, [aria-label], [role]"))
      .map((el, index) => ({
        el,
        index,
        role: clean(el.getAttribute?.("role")),
        label: clean(el.getAttribute?.("aria-label") || el.textContent),
        rect: el.getBoundingClientRect?.()
      }))
      .filter(item => item.label);
  }

  function visibleSemantic(node) {
    const r = node?.rect;
    if (!r) return true;
    return r.width >= 0 && r.height >= 0 && r.bottom >= -40 && r.top <= innerHeight + 40;
  }

  function parsePriceFromText(text) {
    const matches = Array.from(clean(text).matchAll(/R\$\s*([0-9.]+(?:,[0-9]{1,2})?)/gi));
    if (!matches.length) return null;
    return number(matches.at(-1)?.[1], 0);
  }

  function stripPrices(text) {
    return clean(text)
      .replace(/(?:a\s+partir\s+de\s*)?R\$\s*[0-9.]+(?:,[0-9]{1,2})?/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isNavLabel(label) {
    const k = key(label);
    return /^(voltar|fechar|close|inicio|home|carrinho|perfil|buscar|pesquisar|menu|categorias|continuar|adicionar|remover|mais|menos)$/.test(k) ||
      /politica|privacidade|whatsapp|endereco|entrega|retirada/.test(k);
  }

  function clickableAncestor(el) {
    let node = el;
    for (let i = 0; node && i < 6; i += 1, node = node.parentElement) {
      const role = clean(node.getAttribute?.("role"));
      if (/button|link/i.test(role) || node.tabIndex >= 0 || typeof node.onclick === "function") return node;
    }
    return el || null;
  }

  function findClickableForProduct(productName) {
    const target = key(productName);
    if (!target) return null;
    const all = semanticNodes().filter(n => !isNavLabel(n.label));
    const interactive = all.filter(n => /button|link/i.test(n.role) || n.el.tabIndex >= 0);
    let exact = interactive.find(n => key(stripPrices(n.label)) === target);
    if (exact) return clickableAncestor(exact.el);
    exact = interactive.find(n => key(n.label).includes(target) || target.includes(key(stripPrices(n.label))));
    if (exact) return clickableAncestor(exact.el);
    // Flutter às vezes coloca o nome em um nó filho sem role/tabindex e a ação no ancestral.
    exact = all.find(n => key(stripPrices(n.label)) === target) ||
      all.find(n => key(n.label).includes(target) || target.includes(key(stripPrices(n.label))));
    return exact ? clickableAncestor(exact.el) : null;
  }

  async function activate(el) {
    if (!el) return false;
    try {
      el.scrollIntoView?.({ block: "center", inline: "center" });
      await sleep(100);
      try { el.focus?.({ preventScroll: true }); } catch (_) {}
      try {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
        el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
      } catch (_) {}
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      el.click?.();
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse", isPrimary: true }));
      // Se o nó semântico não tiver handler próprio, tenta o ponto central sobre a camada Flutter.
      try {
        const r = el.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0) {
          const x = Math.max(1, Math.min(innerWidth - 1, r.left + r.width / 2));
          const y = Math.max(1, Math.min(innerHeight - 1, r.top + r.height / 2));
          const hit = document.elementFromPoint(x, y);
          if (hit && hit !== el) hit.click?.();
        }
      } catch (_) {}
      return true;
    } catch (_) {
      try { el.click?.(); return true; } catch (_) { return false; }
    }
  }

  function semanticGroupHeader(label) {
    const k = key(label);
    if (!label || isNavLabel(label) || /R\$/.test(label)) return false;
    return /escolh|adicion|complement|opcion|sabor|borda|tamanho|acompanh|ingrediente|observa|prefer/.test(k) ||
      /obrigatorio|opcional|ate\d|selecione|selecao/.test(k);
  }

  function semanticGroupLimits(label, optionCount) {
    const t = clean(label).toLowerCase();
    let min = /obrigat[oó]rio/.test(t) ? 1 : 0;
    let max = 0;
    const maxMatch = t.match(/(?:at[eé]|m[aá]ximo|max\.?|escolha)\s*(\d+)/i);
    const minMatch = t.match(/(?:m[ií]nimo|min\.?)\s*(\d+)/i);
    if (maxMatch) max = Number.parseInt(maxMatch[1], 10) || 0;
    if (minMatch) min = Number.parseInt(minMatch[1], 10) || min;
    if (!max) max = Math.max(1, optionCount || 1);
    return { min: Math.min(min, max), max };
  }

  function parseSemanticGroups(productName) {
    const nodes = semanticNodes().filter(visibleSemantic);
    const groups = [];
    let current = null;
    for (const node of nodes) {
      const label = clean(node.label);
      if (!label || key(label) === key(productName) || isNavLabel(label)) continue;
      if (semanticGroupHeader(label)) {
        current = { name: stripPrices(label) || "Escolha uma opção", options: [] };
        groups.push(current);
        continue;
      }
      const isControl = /radio|checkbox|switch/i.test(node.role) || (/button/i.test(node.role) && /R\$/.test(label));
      if (!isControl) continue;
      if (!current) {
        current = { name: "Escolha uma opção", options: [] };
        groups.push(current);
      }
      const optionName = stripPrices(label);
      if (!optionName || isNavLabel(optionName)) continue;
      const price = parsePriceFromText(label) || 0;
      const sig = `${key(optionName)}|${price.toFixed(2)}`;
      if (!current.options.some(o => o.sig === sig)) current.options.push({ name: optionName, price, sig });
    }

    return groups.filter(group => group.options.length).map(group => {
      const limits = semanticGroupLimits(group.name, group.options.length);
      return {
        name: group.name.replace(/\s*(?:obrigat[oó]rio|opcional).*$/i, "").trim() || "Escolha uma opção",
        min: limits.min,
        max: limits.max,
        options: group.options
      };
    });
  }

  async function closeDetail() {
    const nodes = semanticNodes().filter(n => /button/i.test(n.role) || n.el.tabIndex >= 0);
    const back = nodes.find(n => /^(voltar|fechar|close|back)$/i.test(clean(n.label))) ||
      nodes.find(n => /voltar|fechar|close|back/i.test(clean(n.label)));
    if (back) {
      await activate(back.el);
      await sleep(240);
      return true;
    }
    try { history.back(); await sleep(350); return true; } catch (_) { return false; }
  }

  async function hydrateMissingComplements(candidate) {
    if (!candidate?.rows?.length) return candidate;
    const enabled = await enableFlutterSemantics();
    if (!enabled) return candidate;

    const productIndexes = [];
    for (let i = 0; i < candidate.rows.length; i += 1) {
      if (candidate.rows[i]?.tipo !== "Produto") continue;
      if (candidate.rows[i + 1]?.tipo === "Complemento") continue;
      productIndexes.push(i);
    }
    if (!productIndexes.length) return candidate;

    const additions = new Map();
    let hydrated = 0;
    for (let p = 0; p < productIndexes.length; p += 1) {
      stopCheck();
      const index = productIndexes[p];
      const product = candidate.rows[index];
      notify(`EatFood: verificando complementos ${p + 1}/${productIndexes.length} • ${product.nome}`, p + 1, productIndexes.length);
      let clickable = findClickableForProduct(product.nome);
      if (!clickable) continue;
      const before = location.href;
      const captureBefore = capturedNetworkSources().length;
      if (!await activate(clickable)) continue;

      // Muitos cardápios EatFood carregam os complementos somente ao abrir o produto.
      // O capturador MAIN já está ativo; aguardamos a resposta de detalhe antes de depender do DOM Flutter.
      for (let wait = 0; wait < 10; wait += 1) {
        await sleep(wait === 0 ? 220 : 120);
        if (capturedNetworkSources().length > captureBefore) break;
      }

      let rows = [];
      const liveSources = capturedNetworkSources();
      if (liveSources.length) {
        const liveContext = {
          categoryById: buildCategoryIndex(liveSources),
          productVariants: buildProductVariantIndex(liveSources),
          modifiers: buildModifierRelationIndex(liveSources)
        };
        const liveDetailIndex = buildDetailIndex(liveSources);
        const enriched = enrichProduct(product, liveContext);
        const enrichedRow = productRow(enriched);
        if (enrichedRow.descricao && !product.descricao) candidate.rows[index].descricao = enrichedRow.descricao;
        if (enrichedRow.imagem && !product.imagem) candidate.rows[index].imagem = enrichedRow.imagem;
        if (enrichedRow.valorPromocional && !product.valorPromocional) candidate.rows[index].valorPromocional = enrichedRow.valorPromocional;
        rows = complementRows(enriched, detailFor(enriched, liveDetailIndex));
      }

      if (!rows.length) {
        const groups = parseSemanticGroups(product.nome);
        if (groups.length) {
          for (const group of groups) {
            rows.push({
              tipo: "Complemento",
              nome: group.name,
              descricao: "",
              valor: "",
              valorCusto: "",
              valorPromocional: "",
              imagem: "",
              codigoPDV: "",
              disponibilidade: "",
              tipoComplemento: group.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
              qtdeMinima: String(group.min),
              qtdeMaxima: String(group.max),
              calculoComplementos: "Soma",
              reaproveitar: "Nao"
            });
            for (const option of group.options) rows.push({
              tipo: "Opcao",
              nome: option.name,
              descricao: "",
              valor: money(option.price),
              valorCusto: "",
              valorPromocional: "",
              imagem: "",
              codigoPDV: "",
              disponibilidade: "0"
            });
          }
        }
      }

      if (rows.length) {
        additions.set(index, rows);
        hydrated += 1;
      }
      await closeDetail();
      if (location.href !== before) {
        for (let wait = 0; wait < 8; wait += 1) {
          await sleep(120);
          if (findClickableForProduct(product.nome)) break;
        }
      }
    }

    if (!additions.size) return candidate;
    const rows = [];
    for (let i = 0; i < candidate.rows.length; i += 1) {
      rows.push(candidate.rows[i]);
      if (additions.has(i)) rows.push(...additions.get(i));
    }
    const complementCount = rows.filter(r => r.tipo === "Complemento").length;
    const optionCount = rows.filter(r => r.tipo === "Opcao").length;
    return {
      ...candidate,
      rows,
      complementCount,
      optionCount,
      warnings: candidate.warnings.filter(w => !/nenhum complemento apareceu/i.test(String(w)))
        .concat(`EatFood: ${hydrated} produto(s) tiveram complementos hidratados ao abrir os detalhes (rede/Flutter).`)
    };
  }

  function semanticCatalogFallback() {
    const nodes = semanticNodes().filter(visibleSemantic);
    const products = [];
    const seen = new Set();
    for (const node of nodes) {
      if (!/button|link/i.test(node.role) && node.el.tabIndex < 0) continue;
      const price = parsePriceFromText(node.label);
      if (price === null || price < 0) continue;
      const name = stripPrices(node.label);
      if (!name || isNavLabel(name) || name.length > 180) continue;
      const sig = `${key(name)}|${price.toFixed(2)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      products.push({ tipo: "Produto", nome, descricao: "", valor: money(price), imagem: "", codigoPDV: "", disponibilidade: "0" });
    }
    if (!products.length) return null;
    return {
      rows: [{ tipo: "Categoria", nome: "Cardápio" }, ...products],
      warnings: ["EatFood: o catálogo foi obtido pelo fallback de acessibilidade do Flutter; categorias, fotos ou complementos podem exigir uma nova captura de HAR com as requisições preservadas."],
      productCount: products.length,
      complementCount: 0,
      optionCount: 0,
      score: products.length,
      sourceLabel: "flutter-semantics"
    };
  }

  function storeNameFromPage() {
    const og = clean(document.querySelector('meta[property="og:image"]')?.content || "");
    const imgName = og.match(/\/confempresas\/([^/?#]+?)(?:\.[a-z0-9]+)?(?:[?#]|$)/i)?.[1] || "";
    const title = clean(document.title).replace(/\s*[-|]\s*EatFood.*$/i, "");
    const host = clean(location.hostname).replace(/\.eatfood\.app$/i, "");
    if (title && !/^EatFood\b/i.test(title) && !/card[aá]pio digital/i.test(title)) return title;
    return imgName || host || "eatfood";
  }

  function rawCapturedEntries() {
    let raw = "";
    try { raw = String(document.getElementById("__hermes_eatfood_capture_data__")?.textContent || ""); } catch (_) {}
    if (!raw) { try { raw = sessionStorage.getItem("__HERMES_EATFOOD_CAPTURE_V3__") || ""; } catch (_) {} }
    const parsed = parseJsonText(raw);
    return Array.isArray(parsed) ? parsed : [];
  }

  function sensitiveKey(value) {
    return /(?:^|[_-])(auth|token|secret|password|senha|cookie|jwt|session|bearer|apikey|api_key|access[_-]?key|refresh[_-]?token)(?:$|[_-])/i.test(String(value || ""));
  }

  function redactStructured(value, depth = 0, seen = new WeakSet()) {
    if (depth > 7) return "[MAX_DEPTH]";
    if (typeof value === "string") return value.length > 5000 ? `${value.slice(0, 5000)}... [TRUNCATED ${value.length - 5000} CHARS]` : value;
    if (value == null || typeof value !== "object") return value;
    if (seen.has(value)) return "[CIRCULAR]";
    seen.add(value);
    if (Array.isArray(value)) return value.slice(0, 80).map(item => redactStructured(item, depth + 1, seen));
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 160)) {
      if (sensitiveKey(k)) out[k] = "[REDACTED]";
      else out[k] = redactStructured(v, depth + 1, seen);
    }
    return out;
  }

  function redactUrl(raw) {
    const value = clean(raw);
    if (!value) return "";
    try {
      const u = new URL(value, location.href);
      for (const [k] of u.searchParams) if (sensitiveKey(k)) u.searchParams.set(k, "[REDACTED]");
      return u.href;
    } catch (_) { return value; }
  }

  function compactJsonText(raw, maxChars = 180000) {
    const original = String(raw || "");
    let text = original;
    const parsed = parseJsonText(original);
    if (parsed) {
      try { text = JSON.stringify(redactStructured(parsed)); } catch (_) {}
    }
    if (text.length <= maxChars) return { text, originalLength: original.length, truncated: false };
    const head = Math.max(1000, Math.floor(maxChars * 0.78));
    const tail = Math.max(500, maxChars - head);
    return {
      text: `${text.slice(0, head)}\n... [HERMES TRUNCATED ${text.length - head - tail} CHARS] ...\n${text.slice(-tail)}`,
      originalLength: original.length,
      truncated: true
    };
  }

  function compactCapturedEntries() {
    const entries = rawCapturedEntries();
    const out = [];
    let budget = 1800000;
    for (const entry of entries.slice(-140)) {
      if (budget <= 10000) break;
      const body = compactJsonText(entry?.body, Math.min(180000, budget));
      const request = compactJsonText(entry?.requestBody, 30000);
      const row = {
        time: entry?.time || 0,
        method: clean(entry?.method || "GET"),
        url: redactUrl(entry?.url || ""),
        status: Number(entry?.status || 0),
        contentType: clean(entry?.contentType || ""),
        isJson: entry?.isJson !== false,
        originalBodyLength: Number(entry?.originalBodyLength || body.originalLength || 0),
        requestBody: request.text,
        requestBodyLength: request.originalLength,
        requestBodyTruncated: request.truncated,
        body: body.text,
        bodyLength: body.originalLength,
        bodyTruncated: body.truncated
      };
      out.push(row);
      budget -= body.text.length + request.text.length + 1200;
    }
    return { totalCaptured: entries.length, included: out.length, entries: out };
  }

  function shapeSummary(value, depth = 0) {
    if (depth > 3) return typeof value;
    if (Array.isArray(value)) {
      const first = value.find(item => item != null);
      return { type: "array", length: value.length, sample: first == null ? null : shapeSummary(first, depth + 1) };
    }
    if (!value || typeof value !== "object") return { type: typeof value, sample: typeof value === "string" ? clean(value).slice(0, 80) : value };
    const keys = Object.keys(value).slice(0, 60);
    const children = {};
    for (const k of keys.slice(0, 18)) children[k] = shapeSummary(value[k], depth + 1);
    return { type: "object", keys, children };
  }

  function storageDiagnostics() {
    const storage = {};
    let budget = 650000;
    for (const [store, label] of [[localStorage, "localStorage"], [sessionStorage, "sessionStorage"]]) {
      storage[label] = [];
      try {
        for (let i = 0; i < store.length && budget > 5000; i += 1) {
          const k = store.key(i);
          const v = store.getItem(k) || "";
          if (/^__HERMES_EATFOOD_CAPTURE_/i.test(String(k || ""))) continue;
          if (sensitiveKey(k)) {
            storage[label].push({ key: k, value: "[REDACTED]", originalLength: v.length });
            continue;
          }
          const compact = compactJsonText(v, Math.min(110000, budget));
          storage[label].push({ key: k, value: compact.text, originalLength: v.length, truncated: compact.truncated });
          budget -= compact.text.length + 500;
        }
      } catch (_) {}
    }
    return storage;
  }

  async function indexedDbDiagnostics() {
    const result = [];
    try {
      if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return result;
      const dbs = await indexedDB.databases();
      for (const info of (dbs || []).filter(x => x?.name).slice(0, 6)) {
        const name = String(info.name);
        const row = { name, version: info.version || 0, stores: [], samples: {} };
        const db = await new Promise(resolve => {
          let settled = false;
          const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, 1200);
          try {
            const req = indexedDB.open(name);
            req.onsuccess = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(req.result); } };
            req.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(null); } };
            req.onblocked = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(null); } };
          } catch (_) { clearTimeout(timer); resolve(null); }
        });
        if (!db) { row.error = "open_failed_or_timeout"; result.push(row); continue; }
        try {
          row.stores = Array.from(db.objectStoreNames || []);
          const interesting = row.stores.filter(store =>
            /product|produto|menu|cardap|catalog|categor|item|option|opcao|complement|modifier|adicion|empresa|restaurant|config|cache/i.test(store) &&
            !/auth|token|session|user|usuario|cliente|customer|address|endereco|payment|pagamento|cart|carrinho|order|pedido/i.test(store)
          ).slice(0, 6);
          for (const storeName of interesting) {
            try {
              const sample = await new Promise(resolve => {
                let settled = false;
                const timer = setTimeout(() => { if (!settled) { settled = true; resolve([]); } }, 900);
                const tx = db.transaction(storeName, "readonly");
                const req = tx.objectStore(storeName).getAll(null, 3);
                req.onsuccess = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(req.result || []); } };
                req.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); resolve([]); } };
              });
              row.samples[storeName] = redactStructured(sample);
            } catch (_) {}
          }
        } finally { try { db.close(); } catch (_) {} }
        result.push(row);
      }
    } catch (_) {}
    return result;
  }

  async function cacheDiagnostics() {
    const out = [];
    try {
      if (!("caches" in window)) return out;
      const names = await caches.keys();
      for (const name of names.slice(0, 12)) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        out.push({ name, urls: requests.slice(0, 100).map(r => redactUrl(r.url)) });
      }
    } catch (_) {}
    return out;
  }

  async function buildDebugPayload(best, sources) {
    let captureMeta = null;
    try { captureMeta = parseJsonText(sessionStorage.getItem("__HERMES_EATFOOD_CAPTURE_META_V3__") || ""); } catch (_) {}
    const carrierText = (() => { try { return String(document.getElementById("__hermes_eatfood_capture_data__")?.textContent || ""); } catch (_) { return ""; } })();
    const semantic = semanticNodes().slice(0, 900).map(n => ({ role: n.role, label: clean(n.label).slice(0, 1500), tabIndex: n.el?.tabIndex ?? -1 }));
    const resources = Array.from(performance.getEntriesByType?.("resource") || []).slice(0, 1800).map(e => ({
      name: redactUrl(e?.name),
      initiatorType: clean(e?.initiatorType || ""),
      duration: Math.round(Number(e?.duration || 0)),
      transferSize: Number(e?.transferSize || 0),
      encodedBodySize: Number(e?.encodedBodySize || 0)
    }));
    const [indexedDBInfo, cacheInfo] = await Promise.all([indexedDbDiagnostics(), cacheDiagnostics()]);
    return {
      hermesVersion: "0.8.126",
      generatedAt: new Date().toISOString(),
      href: location.href,
      host: location.hostname,
      title: document.title,
      store: storeNameFromPage(),
      result: {
        source: best?.sourceLabel || "",
        products: Number(best?.productCount || 0),
        categories: best?.rows?.filter(r => r.tipo === "Categoria").length || 0,
        complements: best?.rows?.filter(r => r.tipo === "Complemento").length || 0,
        options: best?.rows?.filter(r => r.tipo === "Opcao").length || 0,
        images: best?.rows?.filter(r => r.tipo === "Produto" && clean(r.imagem)).length || 0,
        descriptions: best?.rows?.filter(r => r.tipo === "Produto" && clean(r.descricao)).length || 0
      },
      captureStatus: {
        markerVersion: clean(document.getElementById("__hermes_eatfood_capture_marker__")?.getAttribute?.("data-version") || ""),
        carrierPresent: Boolean(document.getElementById("__hermes_eatfood_capture_data__")),
        carrierChars: carrierText.length,
        meta: captureMeta
      },
      captures: compactCapturedEntries(),
      sourceSummaries: sources.slice(0, 220).map(source => ({ label: redactUrl(source?.label || ""), shape: shapeSummary(source?.data) })),
      performanceResources: resources,
      scripts: Array.from(document.scripts || []).map(script => redactUrl(script.src || "")).filter(Boolean).slice(0, 120),
      storage: storageDiagnostics(),
      indexedDB: indexedDBInfo,
      caches: cacheInfo,
      serviceWorker: {
        controller: redactUrl((typeof navigator !== "undefined" && navigator.serviceWorker?.controller?.scriptURL) || "")
      },
      semantic
    };
  }

  async function extract() {
    if (!platformDetected()) throw new Error("EatFood não detectado nesta página.");
    stopCheck();
    notify("EatFood: procurando o catálogo já carregado pelo aplicativo...");

    const captured = capturedNetworkSources();
    const directBootstrap = await directBootstrapSource();
    const sources = [...(directBootstrap ? [directBootstrap] : []), ...captured, ...storageSources()];
    const [cached, network] = await Promise.all([cacheSources(), resourceSources()]);
    sources.push(...cached, ...network);
    if (directBootstrap) notify("EatFood: bootstrap oficial carregado diretamente da API.");
    else if (captured.length) notify(`EatFood: ${captured.length} resposta(s) JSON capturada(s) desde o carregamento.`);

    const context = {
      categoryById: buildCategoryIndex(sources),
      productVariants: buildProductVariantIndex(sources),
      modifiers: buildModifierRelationIndex(sources)
    };
    const detailIndex = buildDetailIndex(sources);
    const candidates = [];
    for (const source of sources) {
      stopCheck();
      const nativeBootstrap = buildEatFoodBootstrapCandidate(source.data, source.label);
      if (nativeBootstrap) candidates.push(nativeBootstrap);
      candidates.push(...allCandidatesFromData(source.data, detailIndex, context, source.label));
    }
    candidates.sort((a, b) => b.score - a.score || b.productCount - a.productCount);

    let best = candidates[0] || null;
    if (best) {
      if (best.nativeBootstrap) {
        notify(`EatFood: ${best.productCount} produtos encontrados no bootstrap oficial.`, best.productCount, best.productCount);
      } else {
        notify(`EatFood: ${best.productCount} produtos encontrados; verificando complementos...`, best.productCount, best.productCount);
        best = await hydrateMissingComplements(best);
      }
    } else {
      notify("EatFood: ativando a acessibilidade do Flutter como fallback...");
      await enableFlutterSemantics();
      best = semanticCatalogFallback();
    }

    if (!best?.rows?.length || !best.productCount) {
      const captureInfo = captured.length
        ? `O capturador registrou ${captured.length} resposta(s) JSON, mas nenhuma delas foi reconhecida como catálogo. `
        : "Nenhuma resposta JSON do cardápio foi capturada durante o carregamento. ";
      throw new Error(
        "EatFood: o app foi reconhecido, mas nenhum catálogo estruturado ficou acessível. " +
        captureInfo +
        "Recarregue a página e tente novamente; se persistir, envie o novo erro ao desenvolvimento do Hermes."
      );
    }

    const categories = best.rows.filter(r => r.tipo === "Categoria").length;
    const complements = best.rows.filter(r => r.tipo === "Complemento").length;
    const options = best.rows.filter(r => r.tipo === "Opcao").length;
    notify(`EatFood: ${best.productCount} produtos, ${complements} complementos e ${options} opções encontrados.`, best.productCount, best.productCount);

    const warnings = [...(best.warnings || [])];

    return {
      nomeArquivo: `catalogo_eatfood_${slug(storeNameFromPage())}`,
      dadosBrutos: best.rows,
      avisos: warnings,
      meta: {
        source: best.sourceLabel,
        categories,
        products: best.productCount,
        complements,
        options,
        snapshots: sources.length,
        capturedResponses: captured.length
      }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
