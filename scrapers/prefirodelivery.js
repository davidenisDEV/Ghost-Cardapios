(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    return Utils?.limparSeguro
      ? Utils.limparSeguro(value ?? "")
      : String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
      setTimeout(() => {
        if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
        resolve();
      }, ms);
    });
  }

  function checkStop() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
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

  async function waitFor(predicate, timeout = 8000, interval = 120) {
    const started = Date.now();
    let lastError;
    while (Date.now() - started < timeout) {
      checkStop();
      try {
        const value = predicate();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }
    if (lastError) console.debug("Hermes/Prefiro Delivery: última falha de espera", lastError);
    return null;
  }

  function textWithout(root, selectors = []) {
    if (!root) return "";
    const clone = root.cloneNode(true);
    for (const selector of selectors) {
      clone.querySelectorAll(selector).forEach((el) => el.remove());
    }
    return clean(clone.textContent);
  }

  function money(value, fallback = "") {
    const text = clean(value);
    if (!text) return fallback;
    const matches = [...text.matchAll(/(?:R\$\s*)?([0-9]{1,6}(?:\.[0-9]{3})*,[0-9]{2}|[0-9]{1,6}\.[0-9]{2})/gi)];
    if (!matches.length) return fallback;
    let raw = matches[matches.length - 1][1] || "";
    if (!raw) return fallback;
    if (raw.includes(",")) return raw.replace(/\./g, "");
    const number = Number(raw);
    return Number.isFinite(number) ? number.toFixed(2).replace(".", ",") : fallback;
  }

  function absoluteUrl(value) {
    const raw = clean(value);
    if (!raw || /^(?:data|blob):/i.test(raw)) return "";
    try {
      return new URL(raw, location.href).href;
    } catch (_) {
      return raw;
    }
  }

  function imageFrom(root, selectors = ["img"]) {
    if (!root) return "";
    for (const selector of selectors) {
      const img = root.querySelector(selector);
      if (!img) continue;
      const candidates = [
        img.getAttribute("data-src"),
        img.getAttribute("data-lazy-src"),
        img.currentSrc,
        img.getAttribute("src")
      ];
      const found = candidates.find((value) => value && !String(value).startsWith("data:"));
      if (found) return absoluteUrl(found);
    }
    return "";
  }

  function filename() {
    const logoName = clean(document.querySelector(".pd-header-logo span, .pd-m-Header-bar-logo-text")?.textContent);
    const title = clean(document.title)
      .replace(/\s*[-–—|]\s*Prefiro\s*Delivery.*$/i, "")
      .replace(/\s*[-–—|]\s*Alimenta[cç][aã]o.*$/i, "");
    const host = location.hostname.replace(/^www\./i, "").split(".")[0];
    const base = logoName || title || host || "prefiro_delivery";
    return `catalogo_prefirodelivery_${base}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();
  }

  function categoryName(category) {
    return clean(
      category?.querySelector(":scope > .list-title .pd-prd-group-title > span")?.textContent ||
      category?.querySelector(".pd-prd-group-title > span")?.textContent ||
      category?.getAttribute("data-title") ||
      category?.id ||
      "Cardápio"
    );
  }

  function productId(card) {
    const id = clean(card?.id);
    const match = id.match(/loop-prod-(\d+)(?:-|$)/i);
    return match?.[1] || "";
  }

  function productCardSnapshot(card) {
    const name = clean(
      card.querySelector(".pd-prd-info-title.nome")?.textContent ||
      card.getAttribute("data-titulo") ||
      card.querySelector(".prdSearch")?.textContent
    );

    const descriptions = [...card.querySelectorAll(".pd-prd-info-desc.descricao")]
      .map((el) => clean(el.textContent))
      .filter(Boolean);

    const priceSelectors = [
      ".pd-prd-preco-buy-button",
      ".pd-prd-prices-price strong",
      ".pd-prd-prices-price",
      ".preco"
    ];
    let price = "";
    for (const selector of priceSelectors) {
      const value = money(card.querySelector(selector)?.textContent || "", "");
      if (value) {
        price = value;
        break;
      }
    }

    return {
      id: productId(card),
      name,
      description: descriptions[0] || "",
      price,
      image: imageFrom(card, [".pd-prd-image-container img", ".pd-prd-image img", "img"])
    };
  }

  function activeModal() {
    const candidates = [
      ...document.querySelectorAll(".pd-c-ModalProdutoCombo .modal.in, .pd-c-ModalProdutoCombo .modal.show"),
      ...document.querySelectorAll(".pd-c-ModalProdutoCombo .modal")
    ];
    return candidates.find((modal) => {
      const style = getComputedStyle(modal);
      return style.display !== "none" && style.visibility !== "hidden" && modal.querySelector("#pd-c-Produto-titulo, .product-title h3");
    }) || null;
  }

  async function closeModal() {
    const modal = activeModal();
    if (!modal) return;

    const close = modal.querySelector("button.close, .close, [data-dismiss='modal'], .btn-close");
    if (close) {
      close.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }

    await waitFor(() => !activeModal(), 4000, 100);
    await sleep(120);
  }

  async function loadAllProducts() {
    notify("Carregando todo o cardápio do Prefiro Delivery...");
    const originalY = window.scrollY;
    let previousHeight = 0;
    let previousCount = 0;
    let stableRounds = 0;

    for (let round = 0; round < 30 && stableRounds < 3; round += 1) {
      checkStop();
      window.scrollTo({ top: document.body.scrollHeight, behavior: "auto" });
      await sleep(350);
      const height = document.body.scrollHeight;
      const count = document.querySelectorAll(".pd-prd-group-loop-prod[id^='loop-prod-']").length;
      if (height === previousHeight && count === previousCount) stableRounds += 1;
      else stableRounds = 0;
      previousHeight = height;
      previousCount = count;
    }

    window.scrollTo({ top: originalY, behavior: "auto" });
    await sleep(180);
  }

  function inferLimits(section, options) {
    const header = section.querySelector(".pd-c-ModalProdutoCombo-nome-composicao");
    const title = textWithout(
      header?.querySelector(".pd-c-ModalProdutoCombo-topic"),
      [".bagde", ".badge"]
    );
    const subtitle = clean(header?.querySelector(".pd-c-ModalProdutoCombo-topic-sub")?.textContent);
    const instruction = `${title} ${subtitle}`;
    const normalized = instruction
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    const required = Boolean(header?.querySelector(".bagde--obrigatorio, .badge--obrigatorio")) || /\bobrigatorio\b/.test(normalized);
    const radio = Boolean(section.querySelector("input[type='radio']"));
    const repeatable = Boolean(section.querySelector(".pd-formQtd, .item-quantidade, .quantidade-opcao, input[type='number']"));

    let min = required ? 1 : 0;
    let max = radio ? 1 : Math.max(1, options.length || 1);

    const exactRange = normalized.match(/(?:escolha|selecione)\s+(\d+)\s*(?:a|ate|até)\s*(\d+)/i);
    const upTo = normalized.match(/(?:ate|até)\s+(\d+)\s*(?:opcao|opcoes|item|itens)?/i);
    const choose = normalized.match(/(?:escolha|selecione)\s+(\d+)/i);
    const minMatch = normalized.match(/(?:minimo|minima|mínimo|mínima)\s*(?:de\s*)?(\d+)/i);
    const maxMatch = normalized.match(/(?:maximo|maxima|máximo|máxima)\s*(?:de\s*)?(\d+)/i);

    if (exactRange) {
      min = Number(exactRange[1]);
      max = Number(exactRange[2]);
    } else if (upTo) {
      max = Number(upTo[1]);
      min = required ? 1 : 0;
    } else if (choose) {
      const n = Number(choose[1]);
      if (Number.isFinite(n) && n > 0) {
        max = n;
        min = required ? n : 0;
      }
    }

    if (minMatch) min = Number(minMatch[1]);
    if (maxMatch) max = Number(maxMatch[1]);
    if (radio) max = 1;
    if (!Number.isFinite(min) || min < 0) min = required ? 1 : 0;
    if (!Number.isFinite(max) || max < 1) max = 1;
    if (min > max) min = max;

    return {
      min: String(min),
      max: String(max),
      tipoComplemento: max <= 1
        ? "Apenas uma opcao"
        : (repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao")
    };
  }

  function parseOption(option) {
    const name = clean(
      option.querySelector(".pd-c-ModalProdutoCombo-option-descricao")?.textContent ||
      option.querySelector(".pd-c-ModalProdutoCombo-option-name")?.childNodes?.[0]?.textContent ||
      option.querySelector(".pd-c-ModalProdutoCombo-option-name")?.textContent
    );
    if (!name) return null;

    const description = textWithout(
      option.querySelector(".pd-c-ModalProdutoCombo-option-complemento"),
      []
    ).replace(/^\(\s*|\s*\)$/g, "").trim();

    const price = money(option.querySelector(".pd-c-ModalProdutoCombo-option-price")?.textContent || "", "0,00");
    const image = imageFrom(option, [".pd-c-ModalProdutoCombo-option-foto-img", ".pd-c-ModalProdutoCombo-option-foto img", "img"]);

    return {
      tipo: "Opcao",
      nome: name,
      descricao: description,
      valor: price || "0,00",
      imagem: image,
      disponibilidade: "Delivery"
    };
  }

  function parseModal(modal, fallback) {
    const name = clean(
      modal.querySelector("#pd-c-Produto-titulo")?.textContent ||
      modal.querySelector(".product-title h3")?.textContent ||
      fallback.name
    );

    const modalDescription = clean(
      modal.querySelector(".composicao-loop > .product-title p")?.textContent ||
      modal.querySelector(".composicao-loop .product-title p")?.textContent ||
      fallback.description
    );

    const price = money(
      modal.querySelector(".content-box > .product-title .container-preco .preco")?.textContent ||
      modal.querySelector(".product-title .container-preco .preco")?.textContent ||
      modal.querySelector(".container-preco .preco")?.textContent ||
      fallback.price,
      fallback.price || ""
    );

    const image = imageFrom(modal, [
      "#pd-imagem-principal",
      ".pd-c-ProdutoGaleria-foto-principal",
      ".pd-c-ProdutoGaleria-container img",
      "img"
    ]) || fallback.image;

    const rows = [{
      tipo: "Produto",
      nome: name || fallback.name || "Produto",
      descricao: modalDescription || fallback.description || "",
      valor: price || fallback.price || "0,00",
      imagem: image || "",
      disponibilidade: "Delivery"
    }];

    const sections = [...modal.querySelectorAll(".composicao-item")];
    for (const section of sections) {
      const header = section.querySelector(".pd-c-ModalProdutoCombo-nome-composicao");
      const title = textWithout(
        header?.querySelector(".pd-c-ModalProdutoCombo-topic"),
        [".bagde", ".badge"]
      );
      if (!title) continue;

      const options = [...section.querySelectorAll(".pd-c-ModalProdutoCombo-option")]
        .map(parseOption)
        .filter(Boolean);
      if (!options.length) continue;

      const limits = inferLimits(section, options);
      rows.push({
        tipo: "Complemento",
        nome: title,
        tipoComplemento: limits.tipoComplemento,
        qtdeMinima: limits.min,
        qtdeMaxima: limits.max,
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      });
      rows.push(...options);
    }

    return rows;
  }

  async function openProduct(card, fallback) {
    const button = card.querySelector(".pd-prd-buy-button, #buyButton");
    const clickTarget = button || card.querySelector(".pd-prd-body") || card;
    clickTarget.scrollIntoView({ block: "center", behavior: "auto" });
    await sleep(90);
    clickTarget.click();

    let modal = await waitFor(() => activeModal(), 7000, 120);
    if (!modal) return null;

    const expected = clean(fallback.name).toLowerCase();
    if (expected) {
      const matched = await waitFor(() => {
        const current = activeModal();
        if (!current) return null;
        const currentName = clean(current.querySelector("#pd-c-Produto-titulo, .product-title h3")?.textContent).toLowerCase();
        return !currentName || currentName === expected || currentName.includes(expected) || expected.includes(currentName)
          ? current
          : null;
      }, 3500, 100);
      if (matched) modal = matched;
    }

    await sleep(180);
    return modal;
  }

  async function extract() {
    if (!Utils) throw new Error("Core do Hermes não carregou.");

    const isPrefiroDelivery = Boolean(
      /prefiro\s*delivery/i.test(document.querySelector('meta[name="author"]')?.content || "") ||
      /prefiro\s*delivery/i.test(document.title || "") ||
      (document.documentElement?.dataset?.scope === "cardapio" && document.querySelector(".pd-prd-group .pd-prd-buy-button"))
    );
    if (!isPrefiroDelivery) throw new Error("Esta página não parece ser um cardápio Prefiro Delivery.");

    notify("Preparando extração do Prefiro Delivery...");
    await closeModal();
    await loadAllProducts();

    const rows = [];
    const warnings = [];
    const categories = [...document.querySelectorAll(".pd-prd-group[data-category]")]
      .filter((category) => category.querySelector(".pd-prd-group-loop-prod[id^='loop-prod-']"));

    const totalProducts = categories.reduce(
      (sum, category) => sum + category.querySelectorAll(".pd-prd-group-loop-prod[id^='loop-prod-']").length,
      0
    );

    let current = 0;
    for (const category of categories) {
      checkStop();
      const categoryTitle = categoryName(category);
      const cards = [...category.querySelectorAll(".pd-prd-group-loop-prod[id^='loop-prod-']")];
      if (!cards.length) continue;

      rows.push({ tipo: "Categoria", nome: categoryTitle || "Cardápio" });

      for (const card of cards) {
        checkStop();
        current += 1;
        const fallback = productCardSnapshot(card);
        notify(`Extraindo ${fallback.name || "produto"}...`, current, totalProducts);

        if (!fallback.name) {
          warnings.push({ produto: `ID ${fallback.id || "desconhecido"}`, motivo: "Produto sem nome no card" });
          continue;
        }

        let modal = null;
        try {
          modal = await openProduct(card, fallback);
          if (modal) {
            rows.push(...parseModal(modal, fallback));
          } else {
            rows.push({
              tipo: "Produto",
              nome: fallback.name,
              descricao: fallback.description,
              valor: fallback.price || "0,00",
              imagem: fallback.image,
              disponibilidade: "Delivery"
            });
            warnings.push({ produto: fallback.name, motivo: "Modal não abriu; produto exportado sem complementos" });
          }
        } catch (error) {
          console.warn(`Hermes/Prefiro Delivery: falha ao extrair ${fallback.name}`, error);
          rows.push({
            tipo: "Produto",
            nome: fallback.name,
            descricao: fallback.description,
            valor: fallback.price || "0,00",
            imagem: fallback.image,
            disponibilidade: "Delivery"
          });
          warnings.push({ produto: fallback.name, motivo: clean(error?.message || error || "Falha ao abrir detalhes") });
        } finally {
          try {
            await closeModal();
          } catch (_) {}
        }
      }
    }

    if (!rows.some((row) => row.tipo === "Produto")) {
      throw new Error("Nenhum produto foi encontrado no cardápio Prefiro Delivery.");
    }

    notify(`Prefiro Delivery concluído: ${current} produto(s) processado(s).`, current, totalProducts);
    return { nomeArquivo: filename(), dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers.prefirodelivery = { extract };
})();
