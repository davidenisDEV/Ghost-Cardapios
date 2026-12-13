(function () {
  // Extrator dedicado para cardápios DGuests.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const progress = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };
  const absoluteUrl = (value) => {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:|javascript:)/i.test(raw) || /no-photo|sem-foto|placeholder|product-new-no-photo/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; } catch (_) { return ""; }
  };
  const price = (root) => {
    const candidates = [...root.querySelectorAll("div,span,p,strong")];
    const leaf = candidates.find((node) => node.children.length === 0 && /R\$\s*[\d.,]+/i.test(node.textContent || ""));
    const match = String(leaf?.textContent || root.textContent || "").match(/R\$\s*([\d.]+,?\d{0,2}|\d+,\d{2}|\d+\.\d{2})/i);
    if (!match) return "";
    const normalized = match[1].includes(",") ? match[1].replace(/\./g, "").replace(",", ".") : match[1];
    const number = Number(normalized);
    return Number.isFinite(number) ? number.toFixed(2).replace(".", ",") : "";
  };

  async function extract() {
    const oldY = window.scrollY;
    progress("DGuests: carregando imagens e percorrendo categorias...");
    // Ativa imagens com loading=lazy antes da leitura do catálogo.
    let y = 0;
    let steps = 0;
    while (y < Math.max(document.body.scrollHeight, document.documentElement.scrollHeight) && steps < 160) {
      window.scrollTo(0, y);
      await sleep(120);
      y += 500;
      steps += 1;
    }
    window.scrollTo(0, 0);
    await sleep(350);

    const rows = [];
    const warnings = [];
    const seen = new Set();
    const sections = [...document.querySelectorAll('div[id^="sectionCategoria"]')];
    let photoCount = 0;

    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index];
      const category = clean(section.querySelector('div[corcardapio] p, p')?.textContent) || "Sem categoria";
      const cards = [...section.querySelectorAll("article > section")];
      const products = cards.length ? cards : [...section.querySelectorAll("article")];
      if (!products.length) continue;
      rows.push({ tipo: "Categoria", nome: category });

      for (const card of products) {
        const nameElement = card.querySelector("p, h2, h3, h4, [class*='nome'], [class*='title']");
        const name = clean(nameElement?.textContent);
        if (!name) continue;
        const descriptionElement = nameElement?.nextElementSibling;
        const description = clean(descriptionElement?.textContent);
        const imageElement = card.querySelector("img");
        const imageRaw = imageElement?.getAttribute("src") || imageElement?.getAttribute("data-src") || imageElement?.getAttribute("data-lazy-src") || imageElement?.currentSrc || "";
        const image = absoluteUrl(imageRaw);
        const value = price(card);
        const key = `${category}|${name}|${value}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push({
          tipo: "Produto", nome: name, descricao: description, valor: value,
          imagem: image, codigoPDV: clean(card.getAttribute("data-id") || card.getAttribute("id")),
          disponibilidade: ""
        });
        if (image) photoCount += 1;
        else warnings.push({ produto: name, motivo: "Produto sem foto identificável no HTML da DGuests." });
        if (!value) warnings.push({ produto: name, motivo: "Preço não encontrado no card; conferir se o produto usa preço variável." });
        if (!description) warnings.push({ produto: name, motivo: "Descrição não encontrada no elemento seguinte ao nome do produto." });
      }
      progress(`DGuests: categoria ${index + 1}/${sections.length}`, index + 1, sections.length);
    }

    window.scrollTo(0, oldY);
    const total = rows.filter((row) => row.tipo === "Produto").length;
    if (!total) throw new Error("DGuests: não encontrei produtos em div[id^='sectionCategoria'].");
    if (photoCount < total) warnings.push({ motivo: `${total - photoCount} produto(s) sem URL de foto utilizável.` });
    return {
      nomeArquivo: `cardapio_dguests_${new Date().toISOString().slice(0, 10)}`,
      dadosBrutos: rows,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers.dguests = { extract };
})();
