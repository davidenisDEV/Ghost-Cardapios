(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;

  const CONFIG = {
    anotai: { ctor: "ScrapyAnotai", method: "checkAndScrape" },
    goomer: { ctor: "ScrapyGoomer", method: "clickProductCards" },
    levilo: { ctor: "ScrapyLevilo", method: "clickProductCards" },
    olaclick: { ctor: "ScrapyOlaClick", method: "clickProductCards" },
    hubt: { ctor: "scrapyHubt", method: "clickProductCards" },
    jotaja: { ctor: "scrapyJotaja", method: "clickProductCards" },
    cardapiodigital: { ctor: "scrapyCardapioDigital", method: "clickProductCards" },
    neemo: { ctor: "scrapyNeemo", method: "clickProductCards" },
    legacycw: { ctor: "scrapyLegacyCW", method: "clickProductCards" },
    multipedidos: { ctor: "scrapyMultiPedidos", method: "clickProductCards" },
    deliverydireto: { ctor: "ScrapyCoisaRuim", method: "clickProductCards" },
    semola: { ctor: "scrapySemola", method: "clickProductCards" },
    menuintegrado: { ctor: "scrapyWolf", method: "clickProductCards" },
    whatsapp_old: { ctor: "ScrapyWhatsApp", method: "clickProductCards" }
  };

  function clean(v) {
    return Utils && Utils.limparSeguro ? Utils.limparSeguro(v) : String(v ?? "").trim();
  }

  function price(v) {
    const s = clean(v).replace(/\u00a0/g, " ");
    if (!s) return "";

    const m = s.match(/-?[\d.,]+/);
    if (!m) return "";
    let raw = m[0].trim();

    // Aceita tanto 1.234,56 quanto 1234.56 / 1234 / 31,9.
    if (raw.includes(",")) {
      raw = raw.replace(/\./g, "").replace(",", ".");
    } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(raw)) {
      raw = raw.replace(/\./g, "");
    }

    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return "";
    return numeric.toFixed(2).replace(".", ",");
  }

  function pick(obj, keys, fallback = "") {
    for (const key of keys) {
      if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") return obj[key];
    }
    return fallback;
  }

  function normalizeType(raw, min, max) {
    const t = clean(raw).toLowerCase();
    if (t.includes("apenas uma")) return "Apenas uma opcao";
    if (t.includes("mais de uma")) {
      if (t.includes("sem repet")) return "Mais de uma opcao sem repeticao";
      if (t.includes("com repet")) return "Mais de uma opcao com repeticao";
      return "Mais de uma opcao";
    }
    if (Number(max) === 1) return "Apenas uma opcao";
    return "Mais de uma opcao";
  }

  function convert(raw = []) {
    const out = [];
    const categories = Array.isArray(raw) ? raw : [];

    for (const cat of categories) {
      const categoryName = clean(pick(cat, ["categoryName", "categoria", "name", "title"], "Sem categoria"));
      const products = pick(cat, ["productsCategory", "products", "produtos", "items"], []);
      if (!Array.isArray(products)) continue;
      out.push({ tipo: "Categoria", nome: categoryName || "Sem categoria" });

      for (const product of products) {
        const productName = clean(pick(product, ["title", "name", "nome", "productTitle"]));
        if (!productName) continue;
        out.push({
          tipo: "Produto",
          nome: productName,
          descricao: clean(pick(product, ["descricao", "description", "productDescription"])),
          valor: price(pick(product, ["price", "valor", "productPrice"])),
          valorPromocional: price(pick(product, ["promoPrice", "promotionalPrice", "valorPromocional"])),
          imagem: clean(pick(product, ["imgSrc", "image", "imagem", "imageUrl"])),
          disponibilidade: "SIM"
        });

        const groups = pick(product, ["complementsDict", "complements", "complementos", "optionGroups"], []);
        if (!Array.isArray(groups)) continue;
        for (const group of groups) {
          const min = Number(pick(group, ["minQtd", "min", "minimum"], 0)) || 0;
          const max = Number(pick(group, ["maxQtd", "max", "maximum"], 0)) || 0;
          const groupName = clean(pick(group, ["nameComplement", "name", "nome", "title"]));
          if (!groupName) continue;
          out.push({
            tipo: "Complemento",
            nome: groupName,
            tipoComplemento: normalizeType(pick(group, ["typeComplement", "type", "tipo"]), min, max),
            qtdeMinima: min,
            qtdeMaxima: max || 1,
            calculoComplementos: clean(pick(group, ["calculoComplementos", "calculo", "calculation"], "Soma")) || "Soma",
            reaproveitar: clean(pick(group, ["reaproveitar", "reuse"], "Nao")) || "Nao"
          });
          const options = pick(group, ["options", "opcoes", "items"], []);
          if (!Array.isArray(options)) continue;
          for (const option of options) {
            const optionName = clean(pick(option, ["optionTitle", "title", "name", "nome"]));
            if (!optionName) continue;
            out.push({
              tipo: "Opcao",
              nome: optionName,
              descricao: clean(pick(option, ["optionDescription", "description", "descricao"])),
              valor: price(pick(option, ["optionPrice", "price", "valor"])),
              imagem: clean(pick(option, ["optionImg", "imgSrc", "image", "imagem"])),
              disponibilidade: "SIM"
            });
          }
        }
      }
    }
    return out;
  }

  async function extract(platform) {
    const cfg = CONFIG[platform];
    if (!cfg) throw new Error(`Adaptador legado desconhecido: ${platform}`);
    const Ctor = window[cfg.ctor];
    if (typeof Ctor !== "function") throw new Error(`Classe ${cfg.ctor} não foi carregada.`);
    const instance = new Ctor();
    if (typeof instance[cfg.method] !== "function") throw new Error(`Método ${cfg.method} não existe em ${cfg.ctor}.`);
    await instance[cfg.method]();
    const dadosBrutos = convert(instance.scrapedData || []);
    return {
      nomeArquivo: clean(instance.titleRestaurant || document.title || platform),
      dadosBrutos,
      avisos: Array.isArray(instance.avisos) ? instance.avisos : []
    };
  }

  Object.keys(CONFIG).forEach(platform => {
    window.CardapioExt.Scrapers[platform] = { extract: () => extract(platform) };
  });
})();
