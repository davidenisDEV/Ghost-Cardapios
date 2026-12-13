(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "texanobar";
  const Utils = window.CardapioExt.Utils;

  const clean = (v) => {
    const s = v == null ? "" : String(v);
    return Utils?.limparSeguro ? Utils.limparSeguro(s) : s.replace(/\s+/g, " ").trim();
  };

  const normalize = (v) => clean(v)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const stop = () => {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração Texano Bar cancelada pelo usuário.");
  };

  const notify = (message, current = 0, total = 0) => {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message,
        current,
        total
      });
    } catch (_) {}
  };

  function row(type, extra = {}) {
    return {
      tipo: type,
      nome: "",
      descricao: "",
      valor: "",
      valorCusto: "",
      valorPromocional: "",
      imagem: "",
      codigoPDV: "",
      disponibilidade: "",
      tipoComplemento: "",
      qtdeMinima: "",
      qtdeMaxima: "",
      calculoComplementos: "",
      reaproveitar: "",
      ...extra
    };
  }

  function safeName(v) {
    return normalize(v)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "texanobar";
  }

  function abs(v) {
    const s = clean(v);
    if (!s || /^(?:data:|blob:)/i.test(s)) return "";
    try {
      const u = new URL(s, location.origin);
      if (u.pathname === "/_next/image" && u.searchParams.get("url")) {
        return new URL(u.searchParams.get("url"), location.origin).href;
      }
      return u.href;
    } catch (_) {
      return s;
    }
  }

  function money(v) {
    if (typeof v === "number" && Number.isFinite(v)) return v.toFixed(2).replace(".", ",");
    const raw = clean(v);
    if (!raw) return "0,00";
    const match = raw.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/);
    if (!match) return "0,00";
    let s = match[0];
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "0,00";
  }

  function extractBalancedObject(text, start) {
    if (!text || start < 0 || text[start] !== "{") return "";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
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
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return "";
  }

  function readFlightPayload() {
    for (const script of document.scripts) {
      stop();
      const source = script.textContent || "";
      if (!source.includes("self.__next_f.push") || !source.includes("itens")) continue;

      const pushMatch = source.match(/self\.__next_f\.push\((\[[\s\S]*\])\)\s*;?\s*$/);
      if (!pushMatch) continue;

      let decoded = "";
      try {
        const payload = JSON.parse(pushMatch[1]);
        decoded = typeof payload?.[1] === "string" ? payload[1] : "";
      } catch (_) {
        continue;
      }

      const marker = decoded.indexOf('{"itens":[');
      if (marker < 0) continue;
      const jsonText = extractBalancedObject(decoded, marker);
      if (!jsonText) continue;

      try {
        const parsed = JSON.parse(jsonText);
        if (Array.isArray(parsed?.itens) && Array.isArray(parsed?.categorias)) return parsed;
      } catch (_) {}
    }
    return null;
  }

  function findTextPrice(root) {
    const texts = [...root.querySelectorAll("p,span,strong,div")]
      .map((el) => clean(el.textContent))
      .filter(Boolean);
    return texts.find((t) => /R\$\s*\d/i.test(t)) || "";
  }

  function readDomFallback() {
    const categories = [];
    const items = [];
    const seen = new Set();

    const sections = [...document.querySelectorAll('section[id^="cat-"]')];
    for (const section of sections) {
      stop();
      const id = clean(section.id).replace(/^cat-/, "") || `categoria-${categories.length + 1}`;
      const heading = section.querySelector("h1,h2,h3,h4");
      const name = clean(heading?.textContent) || id;
      categories.push({ id, nome: name });

      for (const card of section.querySelectorAll("article")) {
        const img = card.querySelector("img");
        const image = abs(img?.getAttribute("src") || img?.currentSrc || img?.src || "");
        const paragraphs = [...card.querySelectorAll("p")]
          .map((el) => clean(el.textContent))
          .filter(Boolean);
        const priceText = findTextPrice(card);
        const nameCandidate = paragraphs.find((p) => p !== priceText && !/^R\$/i.test(p)) || clean(img?.alt);
        if (!nameCandidate) continue;
        const description = paragraphs.find((p) => p !== nameCandidate && p !== priceText && !/^R\$/i.test(p)) || "";
        const productId = (image.match(/produto_([^./?]+)/i)?.[1] || `${id}-${nameCandidate}`).slice(0, 50);
        const key = `${id}|${normalize(nameCandidate)}|${money(priceText)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          id: productId,
          nome: nameCandidate,
          descricao: description,
          preco: money(priceText),
          categoria: id,
          imagem: image
        });
      }
    }

    const company = clean(document.querySelector('img[alt="TEXANO BAR E PETISCARIA"]')?.alt)
      || clean(document.querySelector("header p")?.textContent)
      || clean(document.title).replace(/\s*[—-]\s*Card[aá]pio.*$/i, "")
      || "Texano Bar";

    return items.length ? {
      itens: items,
      categorias: categories,
      estabelecimento: { nome: company },
      __fallback: true
    } : null;
  }

  function parseExplicitAddons(description) {
    const text = clean(description);
    if (!text) return [];

    // Restrito a frases que declaram explicitamente ADICIONAIS + preço.
    // Isso evita transformar menções informativas como "DOSE: R$ 29,99"
    // em complementos do produto.
    const match = text.match(/\bADICIONAIS?\s+POR\s+(?:APENAS\s+)?R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:[.,]\d{1,2})?)\s*[-:]\s*([\s\S]+)$/i);
    if (!match) return [];

    const basePrice = money(match[1]);
    let body = clean(match[2]).replace(/^[*\-–—\s]+|[*\s]+$/g, "");
    if (!body) return [];

    const options = [];
    const overrideSpans = [];
    const overrideRegex = /(?:^|,\s*|\s+E\s+)([^,;.]+?)\s+POR\s+(?:APENAS\s+)?R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:[.,]\d{1,2})?)/gi;
    let m;
    while ((m = overrideRegex.exec(body))) {
      const rawName = clean(m[1]).replace(/^[,;\s]+|[,;.\s]+$/g, "");
      const nameParts = rawName.split(/\s+E\s+/i).map(clean).filter(Boolean);
      const name = nameParts.length ? nameParts.pop() : "";
      const inheritedPrefix = clean(nameParts.join(" E "));
      if (inheritedPrefix) options.push({ nome: inheritedPrefix, valor: basePrice });
      if (name) options.push({ nome: name, valor: money(m[2]) });
      overrideSpans.push([m.index, overrideRegex.lastIndex]);
    }

    // Remove os trechos que têm preço próprio; o restante herda o preço-base.
    if (overrideSpans.length) {
      let rebuilt = "";
      let cursor = 0;
      for (const [start, end] of overrideSpans) {
        rebuilt += body.slice(cursor, start);
        cursor = end;
      }
      rebuilt += body.slice(cursor);
      body = rebuilt;
    }

    body = body
      .replace(/^[,;\s]+|[,;.\s]+$/g, "")
      .replace(/\s+[Ee]\s*$/g, "")
      .replace(/[,;]\s*[Ee]\s*$/g, "");

    const baseNames = body
      .split(/\s*,\s*|\s+E\s+/i)
      .map((name) => clean(name).replace(/^[,;\s]+|[,;.\s]+$/g, ""))
      .filter(Boolean);

    for (const name of baseNames) options.push({ nome: name, valor: basePrice });

    const seen = new Set();
    return options.filter((option) => {
      const key = normalize(option.nome);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function catalogToRows(payload) {
    const rows = [];
    const categories = Array.isArray(payload?.categorias) ? payload.categorias : [];
    const items = Array.isArray(payload?.itens) ? payload.itens : [];
    const categoryMap = new Map(categories.map((cat) => [String(cat?.id || ""), clean(cat?.nome) || clean(cat?.id)]));
    const grouped = new Map();

    for (const item of items) {
      stop();
      const catId = String(item?.categoria || "sem-categoria");
      if (!grouped.has(catId)) grouped.set(catId, []);
      grouped.get(catId).push(item);
    }

    const orderedIds = categories.map((cat) => String(cat?.id || "")).filter(Boolean);
    for (const catId of grouped.keys()) if (!orderedIds.includes(catId)) orderedIds.push(catId);

    const seenProducts = new Set();
    for (const catId of orderedIds) {
      const list = grouped.get(catId) || [];
      if (!list.length) continue;
      rows.push(row("Categoria", { nome: categoryMap.get(catId) || catId || "Cardápio" }));

      for (const item of list) {
        const name = clean(item?.nome);
        if (!name) continue;
        const code = clean(item?.id).slice(0, 50);
        const key = code || `${catId}|${normalize(name)}|${money(item?.preco)}`;
        if (seenProducts.has(key)) continue;
        seenProducts.add(key);
        const description = clean(item?.descricao);
        rows.push(row("Produto", {
          nome: name,
          descricao: description,
          valor: money(item?.preco),
          imagem: abs(item?.imagem),
          codigoPDV: code
        }));

        const addons = parseExplicitAddons(description);
        if (addons.length) {
          rows.push(row("Complemento", {
            nome: "ADICIONAIS",
            tipoComplemento: addons.length > 1 ? "Mais de uma opcao sem repeticao" : "Apenas uma opcao",
            qtdeMinima: "0",
            qtdeMaxima: String(addons.length),
            calculoComplementos: "Soma",
            reaproveitar: "Nao"
          }));
          for (const addon of addons) {
            rows.push(row("Opcao", {
              nome: clean(addon.nome),
              valor: money(addon.valor)
            }));
          }
        }
      }
    }

    return rows;
  }

  async function extract() {
    const hostOk = /(?:^|\.)cardapio\.texanobar\.com\.br$/i.test(location.hostname);
    const signatureOk = Boolean(
      document.querySelector('a[href^="#cat-"]') &&
      /Texano Bar e Petiscaria/i.test(document.title || document.body?.innerText || "")
    );
    if (!hostOk && !signatureOk) throw new Error("Cardápio Texano Bar não detectado nesta página.");

    notify("Texano Bar: lendo dados estruturados do cardápio...");
    let payload = readFlightPayload();
    const warnings = [];

    if (!payload) {
      notify("Texano Bar: payload do Next.js não encontrado; usando leitura visual do cardápio...");
      payload = readDomFallback();
      if (payload) warnings.push("Texano Bar: payload estruturado do Next.js não estava disponível; Hermes utilizou o fallback pelo DOM.");
    }

    if (!payload || !Array.isArray(payload.itens) || !payload.itens.length) {
      throw new Error("Texano Bar: nenhum produto foi encontrado.");
    }

    const rows = catalogToRows(payload);
    const productCount = rows.filter((r) => r.tipo === "Produto").length;
    const categoryCount = rows.filter((r) => r.tipo === "Categoria").length;
    const company = clean(payload?.estabelecimento?.nome) || "Texano Bar e Petiscaria";

    notify(`Texano Bar: ${productCount} produtos em ${categoryCount} categorias encontrados.`, productCount, productCount);

    return {
      nomeArquivo: `catalogo_texanobar_${safeName(company)}`,
      dadosBrutos: rows,
      avisos: warnings,
      meta: {
        products: productCount,
        categories: categoryCount,
        source: payload.__fallback ? "dom" : "next-flight"
      }
    };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
})();
