(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;

  const clean = (value) => Utils.limparSeguro(value);
  const sleep = (ms) => Utils.sleep(ms);

  function slug(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 70);
  }

  function textContent(el) {
    return clean(el?.textContent || el?.innerText || "");
  }

  function isYoogaPage() {
    const html = document.documentElement?.innerHTML || "";
    const host = String(location.hostname || "");
    const resourceYooga = Array.from(performance.getEntriesByType?.("resource") || []).some((entry) =>
      /cdn-(?:yooga-delivery\.s3-sa-east-1\.amazonaws\.com|production\.yooga\.com\.br)/i.test(String(entry?.name || ""))
    );

    return Boolean(
      /(?:^|\.)yooga\.com\.br$/i.test(host) ||
      document.querySelector('link[href*="cdn-yooga-delivery.s3-sa-east-1.amazonaws.com"]') ||
      document.querySelector('script[src*="cdn-yooga-delivery.s3-sa-east-1.amazonaws.com"]') ||
      document.querySelector('img[src*="cdn-production.yooga.com.br"]') ||
      resourceYooga ||
      (
        document.querySelector("app-store-information") &&
        document.querySelector("app-item-list .store-item") &&
        (
          document.querySelector('a[href*="yooga.com.br"]') ||
          html.includes("yoogaAssinature.svg") ||
          html.includes('window["_app_base"]') ||
          html.includes("window['_app_base']")
        )
      )
    );
  }

  async function waitFor(check, timeoutMs = 4500, intervalMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
      const value = check();
      if (value) return value;
      await sleep(intervalMs);
    }
    return null;
  }

  function parseMoney(value, fallback = "0,00") {
    const raw = clean(value).replace(/R\$\s*/gi, "");
    const match = raw.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/);
    if (!match) return fallback;
    let out = match[0];
    if (!out.includes(",") && out.includes(".")) out = out.replace(".", ",");
    if (!/[,.]\d{2}$/.test(out)) out = `${out},00`;
    return out;
  }

  function parseProductPrice(card) {
    const priceEl = card.querySelector(".store-item-price");
    if (!priceEl) return { valor: "0,00", valorPromocional: "" };

    const oldEl = priceEl.querySelector("small");
    const oldPrice = oldEl ? parseMoney(textContent(oldEl), "") : "";

    const clone = priceEl.cloneNode(true);
    clone.querySelectorAll("small").forEach((el) => el.remove());
    const currentPrice = parseMoney(textContent(clone), "0,00");

    if (oldPrice) {
      return { valor: oldPrice, valorPromocional: currentPrice };
    }
    return { valor: currentPrice, valorPromocional: "" };
  }

  function parseLimits(header) {
    const allText = textContent(header).toLowerCase();
    let min = 0;
    let max = 1;

    const minExplicit = allText.match(/pelo\s+menos\s+(\d+)/i) ||
      allText.match(/m[ií]n(?:imo|\.)?\s*[:.]?\s*(\d+)/i);
    const maxExplicit = allText.match(/m[aá]x(?:imo|\.)?\s*[:.]?\s*(\d+)/i) ||
      allText.match(/at[eé]\s+(\d+)/i);
    const counter = allText.match(/\b\d+\s+de\s+(\d+)\b/i);

    if (minExplicit) min = Number(minExplicit[1]) || 0;
    if (maxExplicit) max = Number(maxExplicit[1]) || 1;
    else if (counter) max = Number(counter[1]) || 1;

    const required = Boolean(header.querySelector(".choice-required")) || /obrigat[oó]rio/i.test(allText);
    if (required && min < 1) min = 1;
    if (max < min) max = min || 1;

    return { min: String(min), max: String(max) };
  }

  function calculationForGroup(name) {
    const normalized = clean(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    // Em pizzas da Yooga, grupos de sabores representam a composição do item;
    // quando houver preço por sabor, o importador deve considerar o mais caro.
    if (/\bsabor(?:es)?\b|pizza/.test(normalized)) return "Mais cara";
    return "Soma";
  }

  function parseOption(wrapper) {
    const name = textContent(wrapper.querySelector(".option-name"));
    if (!name) return null;

    const priceEl = wrapper.querySelector(".option-price");
    const imageEl = wrapper.querySelector(".option-img");
    const image = imageEl && !imageEl.hasAttribute("hidden") ? (imageEl.currentSrc || imageEl.src || "") : "";

    return {
      tipo: "Opcao",
      nome: name,
      descricao: textContent(wrapper.querySelector(".item-description")),
      valor: priceEl ? parseMoney(priceEl.textContent || priceEl.innerText || "", "0,00") : "0,00",
      imagem: image
    };
  }

  function optionIdentity(option) {
    // A Yooga pode repetir a mesma opção no DOM do modal.
    // O guard é deliberadamente conservador: só elimina a linha quando
    // nome, descrição, preço e imagem já normalizados forem idênticos.
    return JSON.stringify([
      clean(option?.nome || ""),
      clean(option?.descricao || ""),
      clean(option?.valor || "0,00"),
      clean(option?.imagem || "")
    ]);
  }

  function dedupeOptions(options) {
    const seen = new Set();
    const unique = [];
    let removed = 0;

    for (const option of options) {
      const key = optionIdentity(option);
      if (seen.has(key)) {
        removed += 1;
        continue;
      }
      seen.add(key);
      unique.push(option);
    }

    return { options: unique, removed };
  }

  function parseGroup(groupRow) {
    const header = groupRow.querySelector(".choice-header");
    if (!header) return null;

    const name = textContent(header.querySelector(".d-inline-block")) || "Complemento";
    const limits = parseLimits(header);
    const parsedOptions = Array.from(groupRow.querySelectorAll(".choice-option .option-name-wrapper, .option-name-wrapper"))
      .map(parseOption)
      .filter(Boolean);
    const deduped = dedupeOptions(parsedOptions);

    if (!deduped.options.length) return null;

    return {
      complemento: {
        tipo: "Complemento",
        nome: name,
        tipoComplemento: Number(limits.max) > 1 ? "Mais de uma opcao com repeticao" : "Apenas uma opcao",
        qtdeMinima: limits.min,
        qtdeMaxima: limits.max,
        calculoComplementos: calculationForGroup(name),
        reaproveitar: "Nao"
      },
      options: deduped.options,
      duplicatesRemoved: deduped.removed
    };
  }

  function getOpenModal() {
    const modals = Array.from(document.querySelectorAll("ion-modal app-add-item"));
    return modals.find((modal) => {
      const host = modal.closest("ion-modal");
      return !host || host.classList.contains("show-modal") || host.getAttribute("aria-hidden") !== "true";
    }) || null;
  }

  async function openProduct(card, expectedName) {
    card.scrollIntoView({ block: "center", behavior: "auto" });
    await sleep(120);
    card.click();

    const modal = await waitFor(() => {
      const current = getOpenModal();
      if (!current) return null;
      const modalName = textContent(current.querySelector(".item-name"));
      if (!expectedName || !modalName || modalName === expectedName) return current;
      return null;
    }, 5000, 100);

    if (modal) await sleep(120);
    return modal;
  }

  async function closeProduct(modal) {
    if (!modal) return;
    const host = modal.closest("ion-modal");
    const closeButton = modal.querySelector(
      'ion-header ion-buttons[slot="start"] ion-button, ion-header ion-buttons ion-button, button[aria-label*="fechar" i], button.modal-close, .header-action-left button'
    );

    if (closeButton) {
      closeButton.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }

    await waitFor(() => {
      if (!document.contains(modal)) return true;
      if (host && !host.classList.contains("show-modal")) return true;
      return false;
    }, 2500, 100);
    await sleep(100);
  }

  function collectSections() {
    const sections = Array.from(document.querySelectorAll(".sticky-category-element"));
    if (sections.length) {
      return sections.map((section, index) => ({
        name: textContent(section.querySelector(".category-name h3")) || `Categoria ${index + 1}`,
        cards: Array.from(section.querySelectorAll("app-item-list .store-item, .store-item"))
      })).filter((section) => section.cards.length);
    }

    const cards = Array.from(document.querySelectorAll("app-item-list .store-item, .store-item"));
    return cards.length ? [{ name: "Cardápio", cards }] : [];
  }

  function storeName() {
    return textContent(document.querySelector("app-store-information .store-title, .store-title")) ||
      clean(document.title).replace(/\s+Delivery\s*[|\-–—].*$/i, "") ||
      "Yooga";
  }

  async function extract() {
    if (!isYoogaPage()) {
      throw new Error("Yooga não detectado nesta página.");
    }

    const sections = collectSections();
    if (!sections.length) throw new Error("Yooga: nenhuma categoria/produto foi encontrado no cardápio.");

    const data = [];
    const warnings = [];
    const totalProducts = sections.reduce((sum, section) => sum + section.cards.length, 0);
    let processed = 0;
    let complementGroups = 0;
    let optionsCount = 0;
    let duplicateOptionsRemoved = 0;

    console.log(`Hermes Yooga 0.8.120: ${sections.length} categoria(s), ${totalProducts} produto(s).`);

    for (const section of sections) {
      data.push({ tipo: "Categoria", nome: section.name });

      for (const card of section.cards) {
        if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");

        const name = textContent(card.querySelector(".store-item-name")) || "Produto";
        const description = textContent(card.querySelector(".store-item-description"));
        const imageEl = card.querySelector("img.store-item-img");
        const image = imageEl?.currentSrc || imageEl?.src || "";
        const prices = parseProductPrice(card);

        data.push({
          tipo: "Produto",
          nome: name,
          descricao: description,
          valor: prices.valor,
          valorPromocional: prices.valorPromocional,
          imagem: image
        });

        processed += 1;
        try {
          chrome.runtime?.sendMessage?.({
            from: "HERMES_UNIVERSAL_EXTRACTOR",
            type: "progress",
            message: `Yooga: lendo ${processed}/${totalProducts} • ${name}`,
            current: processed,
            total: totalProducts
          });
        } catch (_) {}

        let modal = null;
        try {
          modal = await openProduct(card, name);
          if (!modal) {
            warnings.push({ produto: name, motivo: "detalhes não abriram; produto exportado sem complementos" });
            continue;
          }

          const groupRows = Array.from(modal.querySelectorAll("ion-row.sticky-choice-element"));
          for (const row of groupRows) {
            const parsed = parseGroup(row);
            if (!parsed) continue;
            data.push(parsed.complemento, ...parsed.options);
            complementGroups += 1;
            optionsCount += parsed.options.length;
            duplicateOptionsRemoved += parsed.duplicatesRemoved || 0;
          }
        } catch (error) {
          console.warn("Hermes Yooga: falha no detalhe", name, error);
          warnings.push({ produto: name, motivo: `falha ao ler complementos: ${error?.message || error}` });
        } finally {
          try {
            await closeProduct(modal || getOpenModal());
          } catch (error) {
            console.warn("Hermes Yooga: falha ao fechar detalhe", error);
          }
        }
      }
    }

    const name = storeName();
    console.log(`Hermes Yooga finalizado: ${totalProducts} produto(s), ${complementGroups} complemento(s), ${optionsCount} opção(ões), ${duplicateOptionsRemoved} duplicata(s) removida(s).`);

    return {
      nomeArquivo: `catalogo_yooga_${slug(name) || "cardapio"}`,
      dadosBrutos: data,
      avisos: warnings
    };
  }

  window.CardapioExt.Scrapers.yooga = { extract };
})();
