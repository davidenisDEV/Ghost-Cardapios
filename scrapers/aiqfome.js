(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "aiqfome";

  function clean(value) {
    return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
  }

  function money(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return number.toFixed(2).replace(".", ",");
  }

  function typeFor(min, max) {
    const maximum = Math.max(1, Number(max) || 1);
    if (maximum <= 1) return "Apenas uma opcao";
    return "Mais de uma opcao sem repeticao";
  }

  function optionSignature(option) {
    return `${clean(option?.name).toLowerCase()}|${Number(option?.price) || 0}|${clean(option?.code)}`;
  }

  function groupSignature(group) {
    return `${clean(group?.name).toLowerCase()}|${Number(group?.min) || 0}|${Number(group?.max) || 0}|${(group?.options || []).map(optionSignature).join(";")}`;
  }

  function mergeVariantGroups(product) {
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const groups = [];
    const seen = new Set();

    // Se houver mais de um tamanho com preço, o menor valor fica no Produto e
    // a diferença de cada tamanho vira uma escolha obrigatória.
    if (variants.length > 1) {
      const basePrice = Math.min(...variants.map((variant) => Number(variant.price)).filter(Number.isFinite));
      groups.push({
        name: "Tamanhos",
        min: 1,
        max: 1,
        description: "",
        options: variants.map((variant) => ({
          name: clean(variant.name) || "Único",
          price: Math.max(0, Number(variant.price) - basePrice),
          code: clean(variant.code)
        }))
      });
    }

    // Grupos obrigatórios do aiqfome já carregam limites e preços completos.
    for (const variant of variants) {
      for (const sourceGroup of variant.optionGroups || []) {
        const group = {
          name: clean(sourceGroup.name) || "Opções",
          min: Math.max(0, Number(sourceGroup.min) || 0),
          max: Math.max(1, Number(sourceGroup.max) || 1),
          description: "",
          options: (sourceGroup.options || []).map((option) => ({
            name: clean(option.name),
            description: clean(option.description),
            price: Number(option.price) || 0,
            code: clean(option.code)
          })).filter((option) => option.name)
        };
        if (!group.options.length) continue;
        const signature = groupSignature(group);
        if (seen.has(signature)) continue;
        seen.add(signature);
        groups.push(group);
      }
    }

    // Adicionais são definidos por tamanho/categoria. Para produtos com um só
    // tamanho, preservamos exatamente o grupo. Em múltiplos tamanhos fazemos a
    // união das opções para não perder dados do cadastro.
    const additionsByVariant = variants
      .map((variant) => ({
        size: clean(variant.name),
        max: Math.max(0, Number(variant.additionLimit) || (variant.additions || []).length),
        options: variant.additions || []
      }))
      .filter((entry) => entry.options.length > 0);

    if (additionsByVariant.length) {
      const optionMap = new Map();
      for (const entry of additionsByVariant) {
        for (const option of entry.options) {
          const normalized = {
            name: clean(option.name),
            price: Number(option.price) || 0,
            code: clean(option.code)
          };
          if (!normalized.name) continue;
          const key = optionSignature(normalized);
          if (!optionMap.has(key)) optionMap.set(key, normalized);
        }
      }
      const options = [...optionMap.values()];
      const max = Math.max(1, ...additionsByVariant.map((entry) => entry.max || entry.options.length));
      if (options.length) {
        groups.push({
          name: "Adicionais",
          min: 0,
          max: Math.min(max, options.length),
          description: variants.length > 1 && additionsByVariant.length !== variants.length
            ? `Disponibilidade varia por tamanho: ${additionsByVariant.map((entry) => entry.size).filter(Boolean).join(", ")}`
            : "",
          options
        });
      }
    }

    return groups;
  }

  function rowsFromResult(result) {
    const rows = [];

    for (const category of result?.categories || []) {
      if (!category?.products?.length) continue;
      rows.push({ tipo: "Categoria", nome: clean(category.name) || "Sem categoria" });

      for (const product of category.products) {
        const variants = Array.isArray(product.variants) ? product.variants : [];
        if (!variants.length) continue;

        const currentPrices = variants.map((variant) => Number(variant.price)).filter(Number.isFinite);
        if (!currentPrices.length) continue;
        const baseCurrent = Math.min(...currentPrices);

        // Promoção só vai para a coluna promocional quando o tamanho-base tem
        // um preço original maior. Nos demais casos exportamos o preço atual.
        const baseVariant = variants.find((variant) => Number(variant.price) === baseCurrent) || variants[0];
        const original = Number(baseVariant?.originalPrice);
        const hasPromotion = Number.isFinite(original) && original > baseCurrent + 0.009;

        rows.push({
          tipo: "Produto",
          nome: clean(product.name),
          descricao: clean(product.description),
          valor: money(hasPromotion ? original : baseCurrent),
          valorPromocional: hasPromotion ? money(baseCurrent) : "",
          imagem: clean(product.image),
          codigoPDV: clean(product.code || baseVariant?.code),
          // A loja fechada não transforma o cadastro em Visualização: o Hermes
          // extrai o canal real e ignora apenas o bloqueio operacional do horário.
          disponibilidade: "Delivery"
        });

        for (const group of mergeVariantGroups(product)) {
          const min = Math.max(0, Number(group.min) || 0);
          const max = Math.max(1, Number(group.max) || 1);
          rows.push({
            tipo: "Complemento",
            nome: clean(group.name) || "Opções",
            descricao: clean(group.description),
            tipoComplemento: typeFor(min, max),
            qtdeMinima: String(min),
            qtdeMaxima: String(max),
            calculoComplementos: "Soma",
            reaproveitar: "Nao"
          });

          for (const option of group.options || []) {
            rows.push({
              tipo: "Opcao",
              nome: clean(option.name),
              descricao: clean(option.description),
              valor: money(option.price || 0),
              codigoPDV: clean(option.code),
              disponibilidade: "Delivery"
            });
          }
        }
      }
    }

    return rows;
  }

  function filename(result) {
    const raw = clean(result?.store?.slug || location.pathname.split("/").filter(Boolean).pop() || "loja");
    const slug = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "loja";
    return `catalogo_aiqfome_${slug}`;
  }

  async function extract() {
    const adapter = globalThis.HermesAiqfomeExtractor;
    if (!adapter || typeof adapter.extractFromDocument !== "function") {
      throw new Error("aiqfome: adaptador de dados não carregou.");
    }
    if (!adapter.detect(location.href, document)) {
      throw new Error("aiqfome: a página atual não foi reconhecida como um cardápio aiqfome.");
    }

    const result = adapter.extractFromDocument(document);
    const dadosBrutos = rowsFromResult(result);
    if (!result?.stats?.products || !dadosBrutos.length) {
      throw new Error("aiqfome: o objeto restaurantenovo foi encontrado, mas nenhum produto ativo com preço pôde ser extraído.");
    }

    const warnings = [];
    if (result.store?.isOpen === false) {
      warnings.push("Loja fechada: o Hermes ignorou somente o bloqueio operacional 'Restaurante fechado!' e extraiu o cadastro ativo do menu.");
    }
    if (result.stats?.skippedInactiveProducts > 0) {
      warnings.push(`${result.stats.skippedInactiveProducts} produto(s) realmente inativo(s) foram ignorados`);
    }
    if (result.stats?.skippedUnavailableSizes > 0) {
      warnings.push(`${result.stats.skippedUnavailableSizes} tamanho(s) indisponível(is) por motivo diferente de loja fechada foram ignorados`);
    }

    const products = (result.categories || []).flatMap((category) => category.products || []);
    const withoutImage = products.filter((product) => !clean(product.image));
    if (withoutImage.length) warnings.push(`${withoutImage.length} produto(s) aiqfome não possuem imagem no cadastro`);

    console.log("Hermes aiqfome:", {
      storeOpen: result.store?.isOpen,
      sourceCategories: result.stats?.sourceCategories || 0,
      categories: result.stats?.categories || 0,
      products: result.stats?.products || 0,
      variants: result.stats?.variants || 0,
      skippedInactiveProducts: result.stats?.skippedInactiveProducts || 0,
      skippedUnavailableSizes: result.stats?.skippedUnavailableSizes || 0,
      exportedRows: dadosBrutos.length
    });

    return {
      nomeArquivo: filename(result),
      dadosBrutos,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.AiqfomeDebug = { rowsFromResult, mergeVariantGroups, typeFor };
})();
