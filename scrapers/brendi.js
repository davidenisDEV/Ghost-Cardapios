(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "brendi";

  function clean(value) {
    return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
  }

  function moneyFromCents(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "";
    return (n / 100).toFixed(2).replace(".", ",");
  }


  const FIREBASE_BUCKET = "brendi-app.appspot.com";

  function firebaseObjectBase(path) {
    const cleanPath = clean(path);
    if (!cleanPath || !/^public\//i.test(cleanPath)) return "";
    return `https://firebasestorage.googleapis.com/v0/b/${FIREBASE_BUCKET}/o/${encodeURIComponent(cleanPath)}`;
  }

  async function resolveFirebasePicture(path) {
    const base = firebaseObjectBase(path);
    if (!base) return /^https?:\/\//i.test(clean(path)) ? clean(path) : "";

    // O metadata do Firebase expõe downloadTokens para objetos públicos.
    // Se CORS/regras impedirem a consulta, mantemos o endpoint ?alt=media
    // como fallback em vez de perder a imagem no CSV.
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
      const response = await fetch(base, {
        method: "GET",
        credentials: "omit",
        signal: controller?.signal
      });
      if (timer) clearTimeout(timer);

      if (response.ok) {
        const metadata = await response.json();
        const token = clean(metadata?.downloadTokens).split(",").map(v => v.trim()).filter(Boolean)[0] || "";
        return `${base}?alt=media${token ? `&token=${encodeURIComponent(token)}` : ""}`;
      }
    } catch (_) {
      // fallback abaixo
    }
    return `${base}?alt=media`;
  }

  async function hydrateSourceImages(result) {
    const cache = new Map();
    const entities = [];

    for (const product of result?.products || []) {
      entities.push(product);
      for (const group of product?.complements || []) {
        for (const choice of group?.choices || []) entities.push(choice);
      }
    }

    const pending = [];
    for (const entity of entities) {
      const path = clean(entity?.sourcePicturePath);
      if (!path || !/^public\//i.test(path)) continue;

      // Se a página já renderizou uma URL otimizada da Brendi, ela é preferida.
      const current = clean(entity.image);
      if (/^https:\/\/images\.brendi\.com\.br\/optimized\//i.test(current)) continue;

      if (!cache.has(path)) cache.set(path, resolveFirebasePicture(path));
      pending.push(cache.get(path).then((url) => {
        if (url) entity.image = url;
      }));
    }

    await Promise.all(pending);
    return result;
  }

  function complementType(group) {
    const type = clean(group?.type).toLowerCase();
    const max = Math.max(0, Number(group?.maxChoices) || 0);
    if (type === "unique" || max <= 1) return "Apenas uma opcao";
    if (type === "increase") return "Mais de uma opcao com repeticao";
    return "Mais de uma opcao sem repeticao";
  }

  function rowsFromResult(result) {
    const rows = [];

    for (const category of result?.categories || []) {
      const products = Array.isArray(category?.products) ? category.products : [];
      if (!products.length) continue;

      rows.push({ tipo: "Categoria", nome: clean(category.name) || "Sem categoria" });

      for (const product of products) {
        const hasPromo = Boolean(product.isPromotion && product.promotionalPriceCents != null);
        const priceCents = hasPromo ? product.originalPriceCents : product.priceCents;
        const code = clean(product?.source?.pdvCode || product.id);

        rows.push({
          tipo: "Produto",
          nome: clean(product.name),
          descricao: clean(product.description),
          valor: moneyFromCents(priceCents),
          valorPromocional: hasPromo ? moneyFromCents(product.promotionalPriceCents) : "",
          imagem: clean(product.image),
          codigoPDV: code,
          disponibilidade: "Delivery"
        });

        for (const group of product.complements || []) {
          const min = Math.max(0, Number(group.minChoices) || 0);
          const max = Math.max(min, Number(group.maxChoices) || (min > 0 ? min : 1));

          rows.push({
            tipo: "Complemento",
            nome: clean(group.name) || "Opções",
            tipoComplemento: complementType(group),
            qtdeMinima: String(min),
            qtdeMaxima: String(max),
            calculoComplementos: "Soma",
            reaproveitar: "Nao"
          });

          for (const choice of group.choices || []) {
            rows.push({
              tipo: "Opcao",
              nome: clean(choice.name),
              descricao: clean(choice.description),
              valor: moneyFromCents(choice.priceCents),
              imagem: clean(choice.image),
              codigoPDV: clean(choice?.source?.pdvCode || choice.id),
              disponibilidade: "Delivery"
            });
          }
        }
      }
    }

    return rows;
  }

  function filename(result) {
    const slug = clean(result?.store?.slug || location.pathname.split("/").filter(Boolean)[0] || "loja")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "loja";
    return `catalogo_brendi_${slug}`;
  }

  async function extract() {
    const adapter = globalThis.HermesBrendiExtractor;
    if (!adapter || typeof adapter.extract !== "function") {
      throw new Error("Brendi: adaptador de dados não carregou.");
    }

    if (!adapter.detect(location.href, document)) {
      throw new Error("Brendi: a página atual não foi reconhecida como um cardápio Brendi.");
    }

    const result = adapter.extract(document, location.href);
    await hydrateSourceImages(result);
    const dadosBrutos = rowsFromResult(result);
    if (!result.products?.length || !dadosBrutos.length) {
      throw new Error("Brendi: o payload SSR foi encontrado, mas nenhum produto ativo foi localizado.");
    }

    const avisos = [];
    const semFoto = result.products.filter((product) => !clean(product.image));
    if (semFoto.length) {
      avisos.push(`${semFoto.length} produto(s) Brendi ficaram sem foto renderizada na página atual`);
    }

    const escolhasComFotoNaFonte = result.products.flatMap(product =>
      (product.complements || []).flatMap(group =>
        (group.choices || []).filter(choice => clean(choice.sourcePicturePath))
      )
    );
    const escolhasSemFotoResolvida = escolhasComFotoNaFonte.filter(choice => !clean(choice.image));
    if (escolhasSemFotoResolvida.length) {
      avisos.push(`${escolhasSemFotoResolvida.length} opção(ões) Brendi têm foto na fonte, mas a URL não pôde ser resolvida`);
    }

    console.log("Hermes Brendi:", {
      categories: result.stats?.categories || 0,
      products: result.stats?.products || 0,
      productsWithComplements: result.stats?.productsWithComplements || 0,
      complementGroups: result.stats?.complementGroups || 0,
      complementChoices: result.stats?.complementChoices || 0,
      exportedRows: dadosBrutos.length
    });

    return {
      nomeArquivo: filename(result),
      dadosBrutos,
      avisos
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.BrendiDebug = { rowsFromResult, complementType, firebaseObjectBase, resolveFirebasePicture, hydrateSourceImages };
})();
