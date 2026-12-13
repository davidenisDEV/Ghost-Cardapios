(function () {
  // Extrator para páginas do layout FastFood/Cardapio.ai identificadas pelos cards .product-detais.
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const progress = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };
  const absoluteUrl = (value) => {
    const raw = clean(value);
    if (!raw || /^(?:data:|blob:|javascript:)/i.test(raw) || /product-new-no-photo|no-photo|sem-foto/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; } catch (_) { return ""; }
  };
  const money = (raw) => {
    const match = clean(raw).match(/R\$\s*([\d.]+,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d+)/i);
    if (!match) return "";
    const normalized = match[1].includes(",") ? match[1].replace(/\./g, "").replace(",", ".") : match[1];
    const number = Number(normalized);
    return Number.isFinite(number) ? number.toFixed(2).replace(".", ",") : "";
  };

  async function extract() {
    const lists = [...document.querySelectorAll(".product-area .list-product, .list-product")];
    const rows = [];
    const warnings = [];
    const seen = new Set();
    const cards = new Map();

    // O layout pode renderizar uma cópia desktop e outra mobile; o código do card elimina duplicidades.
    for (const list of lists) {
      let category = "Sem categoria";
      for (const child of [...list.children]) {
        if (child.matches?.(".title-category")) {
          category = clean(child.textContent) || "Sem categoria";
          continue;
        }
        if (!child.matches?.(".list-left, .list-right")) continue;
        for (const card of child.querySelectorAll(".product.product-detais")) {
          const name = clean(card.querySelector(".product-title")?.textContent);
          if (!name) continue;
          const code = clean(card.getAttribute("cod") || card.querySelector('input[type="hidden"]')?.value);
          const currentPriceText = clean(card.querySelector(".value-final")?.textContent || card.querySelector(".product-value")?.textContent);
          const value = money(currentPriceText);
          const originalPrice = money(card.querySelector(".value-original, .value-old, del, s")?.textContent);
          const imageElement = card.querySelector(".product-image-area img, img");
          const image = absoluteUrl(imageElement?.getAttribute("src") || imageElement?.getAttribute("data-src") || imageElement?.getAttribute("data-original") || imageElement?.currentSrc || "");
          const description = clean(card.querySelector(".product-description, .description, .product-desc")?.textContent || card.querySelector(".product-weight")?.textContent);
          const key = code ? `${category}|id:${code}`.toLowerCase() : `${category}|${name}|${value}`.toLowerCase();
          if (!cards.has(key)) cards.set(key, { category, name, description, value, originalPrice, image, code });
        }
      }
    }

    const products = [...cards.values()];
    if (!products.length) throw new Error("FastFood: não encontrei cards .product.product-detais nesta página.");

    let previousCategory = "";
    for (let index = 0; index < products.length; index += 1) {
      const item = products[index];
      if (item.category !== previousCategory) {
        rows.push({ tipo: "Categoria", nome: item.category });
        previousCategory = item.category;
      }
      rows.push({
        tipo: "Produto", nome: item.name, descricao: item.description,
        valor: item.originalPrice && Number(item.originalPrice.replace(",", ".")) > Number(item.value.replace(",", ".")) ? item.originalPrice : item.value,
        valorPromocional: item.originalPrice && item.value && item.originalPrice !== item.value ? item.value : "",
        imagem: item.image, codigoPDV: item.code, disponibilidade: ""
      });
      if (!item.image) warnings.push({ produto: item.name, motivo: "Não foi encontrada foto própria; o HTML pode usar a imagem padrão 'sem foto'." });
      if (!item.value) warnings.push({ produto: item.name, motivo: "Preço não identificado no seletor .value-final." });
      if (!item.description) warnings.push({ produto: item.name, motivo: "Descrição não identificada neste card." });
      if ((index + 1) % 20 === 0 || index === products.length - 1) progress(`FastFood: ${index + 1}/${products.length} produtos lidos`, index + 1, products.length);
    }

    const noImages = products.filter((item) => !item.image).length;
    if (noImages) warnings.unshift({ motivo: `${noImages} produto(s) não possuem imagem própria reconhecível no HTML fornecido.` });
    return { nomeArquivo: `cardapio_fastfood_${new Date().toISOString().slice(0, 10)}`, dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.fastfood = { extract };
})();
