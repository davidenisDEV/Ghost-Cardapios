(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    return Utils?.limparSeguro ? Utils.limparSeguro(value) : String(value ?? "").replace(/\s+/g, " ").trim();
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
        message,
        current,
        total
      });
    } catch (_) {}
  }

  async function waitFor(predicate, timeout = 9000, interval = 120) {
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
    if (lastError) console.debug("Hermes Cardápio Web: última falha durante espera", lastError);
    return null;
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    return element.getClientRects().length > 0;
  }

  // 0.8.313: extrair somente preços monetários, nunca quantidades do título.
  function price(text) {
    const raw = clean(text);
    if (!raw) return "";
    // Aceita R$ 32,99, R$ 32.99 e valores isolados de campos de preço.
    // Não aceita '2 Pizza', '8 fatias' ou '.' como valores.
    const money = raw.match(/R\$\s*([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2}|[0-9]+,[0-9]{1,2}|[0-9]+\.[0-9]{2}|[0-9]+)(?![\d.,])/i);
    const isolated = /^(?:[0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2}|[0-9]+,[0-9]{1,2}|[0-9]+\.[0-9]{2}|[0-9]+)$/.test(raw);
    const value = money ? money[1] : isolated ? raw : "";
    if (!value) return "";
    if (value.includes(",")) return value.replace(/\./g, "");
    if (/^[0-9]+\.[0-9]{2}$/.test(value)) return value.replace(".", ",");
    return value;
  }

  function deThumb(url) {
    const value = clean(url);
    if (!value) return "";
    return value.replace(/\/thumb_([^/?#]+)(?=\?|#|$)/i, "/$1");
  }

  function bestImage(root, pattern = "") {
    if (!root) return "";
    const images = Array.from(root.querySelectorAll("img[src], img[data-src]"));
    const urls = images
      .map((img) => clean(img.currentSrc || img.src || img.getAttribute("src") || img.getAttribute("data-src")))
      .filter((url) => /^https?:\/\//i.test(url));

    const matching = pattern ? urls.filter((url) => url.includes(pattern)) : urls;
    const pool = matching.length ? matching : urls;
    const original = pool.find((url) => !/\/thumb_/i.test(url));
    return deThumb(original || pool[0] || "");
  }

  function platformDetected() {
    const html = document.documentElement?.innerHTML || "";
    return Boolean(
      document.querySelector('a[href*="cardapioweb.com"]') ||
      document.querySelector('img[src*="prod-cardapio-web/"]') ||
      document.querySelector('[data-category-id] [data-key="h-product-card"][data-product-id]') ||
      (html.includes("companyUuid") && html.includes("companySlug")) ||
      (html.includes("companyId") && html.includes("prod-cardapio-web"))
    );
  }

  function restaurantName() {
    const h1 = Array.from(document.querySelectorAll("h1")).find(isVisible);
    return clean(h1?.textContent || document.title || "Cardapio Web");
  }

  function categoryCards() {
    return Array.from(document.querySelectorAll('[data-key="category-card"]')).filter(isVisible);
  }

  // Layout moderno do Cardápio Web: em muitas lojas (principalmente domínios
  // próprios) todas as categorias já ficam renderizadas na mesma página. Nesses
  // casos não existem category-card e tentar descobrir uma "categoria ativa"
  // faz o Hermes parar no primeiro bloco do DOM.
  function categorySections() {
    return Array.from(document.querySelectorAll('[data-category-id]')).filter((section) =>
      Boolean(section.querySelector('[data-key="h-product-card"][data-product-id]'))
    );
  }

  function categorySectionName(section) {
    if (!section) return "";
    return clean(section.querySelector("h2")?.textContent || section.getAttribute("data-category-name") || "");
  }

  function sectionProductCards(section) {
    if (!section) return [];
    return Array.from(section.querySelectorAll('[data-key="h-product-card"][data-product-id]'));
  }

  function categoryName(card) {
    if (!card) return "";
    const label = card.querySelector(".line-clamp-2, [class*='font-medium'], h2, h3");
    return clean(label?.textContent || card.textContent);
  }

  function activeCategoryRoot() {
    return Array.from(document.querySelectorAll("[data-category-id]")).find((node) => {
      if (!isVisible(node)) return false;
      return Boolean(node.querySelector('[data-key="h-product-card"][data-product-id]'));
    }) || null;
  }

  function activeCategoryName() {
    const root = activeCategoryRoot();
    if (!root) return "";
    return clean(root.querySelector("h2")?.textContent || "");
  }

  function visibleListingProductCards() {
    const activeRoot = activeCategoryRoot();
    if (activeRoot) {
      const horizontal = Array.from(activeRoot.querySelectorAll('[data-key="h-product-card"][data-product-id]')).filter(isVisible);
      if (horizontal.length) return horizontal;
    }

    const horizontal = Array.from(document.querySelectorAll('[data-key="h-product-card"][data-product-id]')).filter(isVisible);
    if (horizontal.length) return horizontal;

    const all = Array.from(document.querySelectorAll('[data-product-id]')).filter((card) => {
      if (!isVisible(card)) return false;
      if (card.closest('[role="dialog"]')) return false;
      // Na página inicial, v-product-card é o carrossel de Destaques. Ele só entra
      // como fallback quando não há cartões de categoria para percorrer.
      if (categoryCards().length && card.getAttribute("data-key") === "v-product-card") return false;
      return true;
    });
    return all;
  }

  function productId(card) {
    return clean(card?.getAttribute("data-product-id"));
  }

  function unavailable(card) {
    const text = clean(card?.textContent).toLowerCase();
    return /esgotado|indispon[ií]vel|produto indispon[ií]vel/.test(text);
  }

  function findVisibleProductDialog() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(isVisible);
    return dialogs.find((dialog) => dialog.querySelector("[data-addon-id], [data-key='subitem-card']")) ||
      dialogs.find((dialog) => /Detalhes do produto/i.test(dialog.textContent || "")) ||
      dialogs.find((dialog) => dialog.querySelector('img[src*="/uploads/item/image/"]') && dialog.querySelector("h3")) ||
      null;
  }

  function parseRule(text, required) {
    const value = clean(text).toLowerCase();
    let min = required ? 1 : 0;
    let max = 1;
    let match;

    match = value.match(/escolha\s+de\s+(\d+)\s+a\s+(\d+)/i);
    if (match) return { min: Number(match[1]), max: Number(match[2]) };

    match = value.match(/escolha\s+at[eé]\s+(\d+)\s+op/i);
    if (match) return { min: required ? 1 : 0, max: Number(match[1]) };

    match = value.match(/escolha\s+(\d+)\s+op/i);
    if (match) {
      const count = Number(match[1]);
      return { min: count, max: count };
    }

    match = value.match(/m[ií]nimo\s+(\d+).*m[aá]ximo\s+(\d+)/i);
    if (match) return { min: Number(match[1]), max: Number(match[2]) };

    return { min, max };
  }

  function inferCalculation(groupName, max, groupNode) {
    const source = clean(`${groupName || ""} ${groupNode?.textContent || ""}`)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    // O Cardápio Web informa a regra de preço no próprio grupo. Priorizar esse
    // texto é mais seguro do que inferir pelo nome "sabores".
    if (/valor final sera a media|media dos precos|media das opcoes|media dos complementos/.test(source)) return "Media";
    if (/maior preco|maior valor|opcao mais cara|mais caro|mais cara/.test(source)) return "Mais cara";
    if (/menor preco|menor valor|opcao mais barata|mais barato|mais barata/.test(source)) return "Mais barato";

    // Sem regra explícita, adicionais/bordas/opções unitárias são somados.
    return "Soma";
  }

  function hasQuantityControls(groupNode) {
    const optionCards = Array.from(groupNode.querySelectorAll('[data-key="subitem-card"][data-subitem-id]'));

    return optionCards.some((optionCard) => {
      const row = optionCard.parentElement || optionCard;

      // No Cardápio Web, grupos que permitem repetir uma mesma opção exibem
      // um contador por subitem acompanhado dos botões +/- (mesmo quando o
      // contador e o botão "-" estão ocultos enquanto a quantidade é zero).
      if (row.querySelector('.min-w-6.text-center')) return true;

      return Array.from(row.querySelectorAll('button svg path')).some((pathNode) => {
        const d = clean(pathNode.getAttribute('d')).replace(/\s+/g, '');
        return d === 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z' ||
          d === 'M19 13H5v-2h14v2z';
      });
    });
  }

  function extractGroups(dialog) {
    const groups = [];
    const nodes = Array.from(dialog.querySelectorAll("[data-addon-id]"));

    for (const node of nodes) {
      const header = node.querySelector(".MuiListSubheader-root") || node.querySelector("li");
      if (!header) continue;

      const name = clean(header.querySelector(".text-sm.font-medium")?.textContent || header.querySelector("[class*='font-medium']")?.textContent);
      if (!name) continue;

      const ruleText = clean(header.querySelector(".text-xs.font-light")?.textContent || "");
      const required = /obrigat[oó]rio/i.test(header.textContent || "");
      const { min, max } = parseRule(ruleText, required);
      const options = [];

      for (const optionCard of Array.from(node.querySelectorAll('[data-key="subitem-card"][data-subitem-id]'))) {
        const row = optionCard.parentElement || optionCard;
        const optionName = clean(
          optionCard.querySelector(".flex.items-center.text-sm.font-normal.text-gray-700")?.textContent ||
          optionCard.querySelector("[class*='text-sm'][class*='font-normal']")?.textContent
        );
        if (!optionName) continue;

        const optionDescription = clean(
          optionCard.querySelector(".text-xs.font-light.text-gray-700")?.textContent ||
          optionCard.querySelector("[class*='text-xs'][class*='font-light']")?.textContent
        );
        const optionPriceText = clean(
          optionCard.querySelector(".mt-1.text-xs.font-medium.text-gray-700")?.textContent ||
          Array.from(optionCard.querySelectorAll("div,span")).find((el) => /^\s*\+?\s*R\$/i.test(clean(el.textContent)))?.textContent ||
          ""
        );
        const optionImage = bestImage(row, "/uploads/subitem/image/");

        options.push({
          tipo: "Opcao",
          nome: optionName,
          descricao: optionDescription,
          valor: price(optionPriceText) || "0",
          imagem: optionImage,
          disponibilidade: unavailable(row) ? "Visualizacao" : "Delivery"
        });
      }

      const allowsRepetition = max > 1 && hasQuantityControls(node);

      groups.push({
        tipo: "Complemento",
        nome: name,
        tipoComplemento: max === 1
          ? "Apenas uma opcao"
          : allowsRepetition
            ? "Mais de uma opcao com repeticao"
            : "Mais de uma opcao sem repeticao",
        qtdeMinima: min,
        qtdeMaxima: max || 1,
        calculoComplementos: inferCalculation(name, max, node),
        reaproveitar: "Nao",
        options
      });
    }

    return groups;
  }

  function topProductInfo(dialog) {
    const candidates = Array.from(dialog.querySelectorAll("div.p-4.pt-0"));
    return candidates.find((node) => node.querySelector("h3")) || dialog;
  }

  // 0.8.314: preço da vitrine é o TOTAL MÍNIMO, não o preço-base.
  // Descontar somente as opções que o comprador é obrigado a pagar.
  function cents(value) {
    const parsed = price(value);
    if (!parsed) return NaN;
    const n = Number(parsed.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 100) : NaN;
  }

  function formatCents(value) {
    return (Math.max(0, value) / 100).toFixed(2).replace(".", ",");
  }

  function mandatoryMinimum(groups) {
    let total = 0;
    for (const group of groups || []) {
      const min = Math.max(0, Math.floor(Number(group.qtdeMinima) || 0));
      if (!min) continue;
      const values = (group.options || []).map(op => cents(op.valor || "0"));
      if (!values.length || values.some(v => !Number.isFinite(v) || v < 0)) return NaN;
      values.sort((a, b) => a - b);
      const repeated = group.tipoComplemento === "Mais de uma opcao com repeticao";
      if (!repeated && values.length < min) return NaN;
      const chosen = repeated ? Array(min).fill(values[0]) : values.slice(0, min);
      const calculation = group.calculoComplementos || "Soma";
      let amount;
      if (calculation === "Media") amount = Math.round(chosen.reduce((a,b) => a+b,0) / chosen.length);
      else if (calculation === "Mais cara") amount = Math.max(...chosen);
      else if (calculation === "Mais barato") amount = Math.min(...chosen);
      else amount = chosen.reduce((a,b) => a+b,0);
      total += amount;
    }
    return total;
  }

  function precoBaseDeAPartirDe(valorVitrine, groups, dialog) {
    const displayed = cents(valorVitrine);
    const mandatory = mandatoryMinimum(groups);
    if (!Number.isFinite(displayed) || !Number.isFinite(mandatory) || mandatory > displayed) {
      return valorVitrine;
    }
    const expectedBase = displayed - mandatory;
    // O botão de adicionar antes de escolher opções pode mostrar o preço-base
    // real. Só o utilizamos se confirmar a conta, nunca como total arbitrário.
    const buttons = Array.from(dialog?.querySelectorAll("button") || []);
    const add = buttons.find(btn => /adicionar/i.test(clean(btn.textContent)));
    const buttonValue = add ? cents(clean(add.textContent)) : NaN;
    if (Number.isFinite(buttonValue) && Math.abs(buttonValue - expectedBase) <= 1) {
      return formatCents(buttonValue);
    }
    return formatCents(expectedBase);
  }

  function extractProductFromDialog(dialog, id, preview = {}) {
    const info = topProductInfo(dialog);
    const title = clean(
      info.querySelector("h3.text-base.font-medium.leading-6.text-gray-700")?.textContent ||
      info.querySelector("h3")?.textContent ||
      preview.nome
    );
    const description = clean(
      info.querySelector("p.whitespace-pre-wrap.text-sm.font-light.text-gray-500")?.textContent ||
      info.querySelector("p")?.textContent ||
      preview.descricao
    );

    const promoText = clean(info.querySelector(".text-green-500")?.textContent || "");
    const oldText = clean(info.querySelector(".line-through")?.textContent || "");
    const infoTexts = Array.from(info.querySelectorAll("div,span"))
      .map((node) => clean(node.textContent))
      .filter(Boolean);
    const startingText = infoTexts.find((text) => /a partir de\s*r\$/i.test(text));
    const plainText = infoTexts.find((text) => /^r\$\s*[\d.,]+$/i.test(text));

    let normalValue = "";
    let promoValue = "";
    if (promoText) {
      promoValue = price(promoText);
      normalValue = price(oldText) || preview.valor || "";
    } else if (startingText) {
      // 0.8.312: o modal pode exibir um total dinâmico já acrescido do
      // menor adicional obrigatório (ex.: 127,88 -> 129,87). A vitrine
      // contém o preço original, antes das escolhas. Priorize-a.
      normalValue = price(preview.valor) || price(startingText) || "0";
    } else {
      normalValue = price(plainText) || preview.valor || "";
    }

    const imagePattern = id ? `/uploads/item/image/${id}/` : "/uploads/item/image/";
    const image = bestImage(dialog, imagePattern) || preview.imagem || "";
    const groups = extractGroups(dialog);
    if (!promoText && startingText) {
      normalValue = precoBaseDeAPartirDe(normalValue, groups, dialog);
    }

    return {
      tipo: "Produto",
      nome: title,
      descricao: description,
      valor: normalValue,
      valorPromocional: promoValue,
      imagem: image,
      disponibilidade: preview.disponibilidade || "Delivery",
      groups
    };
  }

  function extractPreview(card) {
    const name = clean(card.querySelector("h3")?.textContent || card.querySelector("[class*='font-medium']")?.textContent);
    const description = clean(card.querySelector("p")?.textContent || "");
    const promoText = clean(card.querySelector(".text-green-500")?.textContent || "");
    const oldText = clean(card.querySelector(".line-through")?.textContent || "");
    const texts = Array.from(card.querySelectorAll("div,span"))
      .map((node) => clean(node.textContent))
      .filter(Boolean);
    const startingText = texts.find((text) => /a partir de\s*r\$/i.test(text));
    const plainText = texts.find((text) => /^r\$\s*[\d.,]+$/i.test(text));

    let normalValue = "";
    let promoValue = "";
    if (promoText) {
      promoValue = price(promoText);
      normalValue = price(oldText);
    } else if (startingText) {
      normalValue = price(startingText) || "0";
    } else {
      normalValue = price(plainText);
    }

    return {
      tipo: "Produto",
      nome: name,
      descricao: description,
      valor: normalValue,
      valorPromocional: promoValue,
      imagem: bestImage(card, "/uploads/item/image/"),
      disponibilidade: unavailable(card) ? "Visualizacao" : "Delivery",
      groups: []
    };
  }

  async function closeProductDialog(dialog) {
    if (!dialog) return;
    const buttons = Array.from(dialog.querySelectorAll("button"));
    const closeButton =
      dialog.querySelector("button.absolute.right-0.top-0") ||
      buttons.find((button) => {
        const path = button.querySelector("svg path")?.getAttribute("d") || "";
        return path.startsWith("M18.3 5.71") || path.includes("M19 6.41L17.59 5");
      });

    if (closeButton) closeButton.click();
    else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));

    await waitFor(() => !findVisibleProductDialog(), 5000, 100);
  }

  async function openAndExtractProduct(id, totalIndex, totalProducts, preferredCard = null) {
    checkStop();
    const selector = `[data-product-id="${CSS.escape(id)}"]`;
    const card = preferredCard?.isConnected
      ? preferredCard
      : Array.from(document.querySelectorAll(selector)).find((el) => isVisible(el) && !el.closest('[role="dialog"]'));
    if (!card) return null;

    const preview = extractPreview(card);
    notify(`Cardápio Web: ${preview.nome || "abrindo produto"}`, totalIndex, totalProducts);

    if (preview.disponibilidade === "Visualizacao") return preview;

    // Um link compartilhado pode abrir a página já com ?id=...#produto e deixar
    // o body bloqueado. Antes de clicar em outro item garantimos que não restou
    // um modal de produto anterior prendendo a interface.
    const previousDialog = findVisibleProductDialog();
    if (previousDialog) {
      await closeProductDialog(previousDialog);
      await sleep(80);
    }

    card.scrollIntoView({ behavior: "auto", block: "center" });
    await sleep(100);
    card.click();

    const dialog = await waitFor(() => findVisibleProductDialog(), 7000, 120);
    if (!dialog) {
      console.warn("Hermes Cardápio Web: produto não abriu, usando dados do card", id, preview.nome);
      return preview;
    }

    await sleep(180);
    const product = extractProductFromDialog(dialog, id, preview);
    await closeProductDialog(dialog);
    await sleep(90);
    return product;
  }

  async function loadAllProducts() {
    let stableRounds = 0;
    let previousHeight = 0;
    let previousCount = 0;

    for (let round = 0; round < 24 && stableRounds < 3; round += 1) {
      checkStop();
      const cards = visibleListingProductCards();
      const height = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      window.scrollTo({ top: height, behavior: "auto" });
      await sleep(180);
      const nextCount = visibleListingProductCards().length;
      const nextHeight = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      if (nextCount === previousCount && nextHeight === previousHeight) stableRounds += 1;
      else stableRounds = 0;
      previousCount = nextCount;
      previousHeight = nextHeight;
    }
    window.scrollTo({ top: 0, behavior: "auto" });
    await sleep(120);
  }

  async function enterCategory(name) {
    const card = categoryCards().find((item) => categoryName(item) === name);
    if (!card) return false;
    const beforeUrl = location.href;
    card.scrollIntoView({ behavior: "auto", block: "center" });
    await sleep(80);
    card.click();

    const changed = await waitFor(() => {
      const activeName = activeCategoryName();
      const hCards = Array.from(document.querySelectorAll('[data-key="h-product-card"][data-product-id]')).filter(isVisible);
      return activeName === name || hCards.length > 0 || location.href !== beforeUrl || categoryCards().length === 0;
    }, 7000, 120);

    if (!changed) return false;
    const productsReady = await waitFor(() => {
      const activeName = activeCategoryName();
      return visibleListingProductCards().length > 0 && (!activeName || activeName === name);
    }, 7000, 140);
    if (!productsReady) return false;
    await loadAllProducts();
    return visibleListingProductCards().length > 0;
  }

  async function goHome(rootUrl) {
    if (categoryCards().length) return true;

    // Dentro de uma categoria o Cardápio Web expõe um voltar nativo. Usá-lo é
    // mais confiável do que depender do histórico/URL, porque várias lojas
    // trocam a categoria apenas no estado interno do React.
    const backHeader = Array.from(document.querySelectorAll('[data-key="go-back-header"]')).find(isVisible);
    if (backHeader) {
      backHeader.click();
      const restored = await waitFor(() => categoryCards().length > 0, 6000, 120);
      if (restored) return true;
    }

    // React Router normalmente preserva o mesmo documento; voltar pelo histórico
    // mantém o content script em execução e é preferível a recarregar a página.
    if (location.href !== rootUrl && history.length > 1) {
      history.back();
      const restored = await waitFor(() => categoryCards().length > 0, 6000, 120);
      if (restored) return true;
    }

    // Fallback pelo botão Início da própria aplicação, também sem reload completo.
    const homeButton = Array.from(document.querySelectorAll("button")).find((button) => isVisible(button) && clean(button.textContent) === "Início");
    if (homeButton) {
      homeButton.click();
      const restored = await waitFor(() => categoryCards().length > 0, 6000, 120);
      if (restored) return true;
    }

    return categoryCards().length > 0;
  }

  function appendProduct(out, product) {
    if (!product?.nome) return;
    const { groups = [], ...productRow } = product;
    out.push(productRow);
    for (const group of groups) {
      const { options = [], ...groupRow } = group;
      out.push(groupRow);
      for (const option of options) out.push(option);
    }
  }

  async function extractCurrentListing(category, out, progressState) {
    await loadAllProducts();
    const cards = visibleListingProductCards();
    const ids = [...new Set(cards.map(productId).filter(Boolean))];
    out.push({ tipo: "Categoria", nome: category || "Sem categoria" });

    for (let i = 0; i < ids.length; i += 1) {
      checkStop();
      progressState.current += 1;
      const product = await openAndExtractProduct(ids[i], progressState.current, progressState.total || ids.length);
      appendProduct(out, product);
    }
    return ids.length;
  }

  async function extractRenderedSections(sections, out) {
    // Tiramos um snapshot apenas de nomes/IDs. Abrir e fechar modais pode fazer o
    // React recriar nós do catálogo; guardar Elements aqui deixaria referências
    // antigas e poderia interromper uma extração longa no meio.
    const snapshot = sections.map((section, index) => ({
      category: categorySectionName(section) || `Categoria ${index + 1}`,
      ids: sectionProductCards(section).map(productId).filter(Boolean)
    }));
    const total = snapshot.reduce((sum, entry) => sum + entry.ids.length, 0);
    let current = 0;
    const seen = new Set();

    notify(`Cardápio Web: ${snapshot.length} categorias e ${total} produtos encontrados no DOM.`);

    for (let c = 0; c < snapshot.length; c += 1) {
      checkStop();
      const { category, ids } = snapshot[c];
      out.push({ tipo: "Categoria", nome: category });
      notify(`Cardápio Web: categoria ${c + 1}/${snapshot.length} — ${category}`, current, total);

      for (const id of ids) {
        checkStop();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        current += 1;
        const product = await openAndExtractProduct(id, current, total);
        appendProduct(out, product);
      }
    }

    return { total, extracted: seen.size };
  }

  async function extract() {
    if (!platformDetected()) throw new Error("A página atual não parece ser um Cardápio Web.");

    const out = [];
    const name = restaurantName();
    const rootUrl = location.href;

    // Links compartilhados do Cardápio Web podem iniciar a página com um produto
    // aberto (?id=...#produto). Fechamos esse modal para liberar o catálogo antes
    // de começar a varredura.
    const initiallyOpenDialog = findVisibleProductDialog();
    if (initiallyOpenDialog) {
      notify("Cardápio Web: fechando produto aberto para liberar o catálogo...");
      await closeProductDialog(initiallyOpenDialog);
      await sleep(140);
    }

    // Caminho prioritário do layout moderno: todas as categorias e produtos já
    // existem simultaneamente no DOM. Isso é comum em domínios próprios e evita
    // depender do seletor visual de categorias ou da rolagem da página.
    const renderedSections = categorySections();
    if (renderedSections.length > 1 || (renderedSections.length === 1 && categoryCards().length === 0)) {
      await extractRenderedSections(renderedSections, out);
    } else {
      // Compatibilidade com layouts antigos que ainda usam category-card e
      // navegação interna por categoria.
      if (!categoryCards().length && activeCategoryRoot()) {
        notify(`Cardápio Web: retornando da categoria ${activeCategoryName() || "atual"} para listar o catálogo...`);
        await goHome(rootUrl);
        await sleep(160);
      }

      const categories = categoryCards().map(categoryName).filter(Boolean);
      notify("Cardápio Web detectado. Preparando categorias...");

      if (categories.length) {
        const uniqueCategories = [...new Set(categories)];
        const progressState = { current: 0, total: 0 };

        for (let c = 0; c < uniqueCategories.length; c += 1) {
          checkStop();
          const category = uniqueCategories[c];
          notify(`Cardápio Web: abrindo categoria ${c + 1}/${uniqueCategories.length} — ${category}`);
          const entered = await enterCategory(category);
          if (!entered) {
            console.warn("Hermes Cardápio Web: categoria sem produtos ou não abriu", category);
            await goHome(rootUrl);
            continue;
          }

          const idsNow = [...new Set(visibleListingProductCards().map(productId).filter(Boolean))];
          progressState.total += idsNow.length;
          out.push({ tipo: "Categoria", nome: category });
          for (let i = 0; i < idsNow.length; i += 1) {
            checkStop();
            progressState.current += 1;
            const product = await openAndExtractProduct(idsNow[i], progressState.current, progressState.total);
            appendProduct(out, product);
          }

          if (c < uniqueCategories.length - 1) {
            const homeOk = await goHome(rootUrl);
            if (!homeOk) {
              console.warn("Hermes Cardápio Web: não foi possível retornar à tela de categorias após", category);
              break;
            }
            await sleep(180);
          }
        }
      } else {
        const listing = visibleListingProductCards();
        if (listing.length) {
          const heading = Array.from(document.querySelectorAll("h2")).find((el) => isVisible(el) && !/Destaques|Categorias/i.test(clean(el.textContent)));
          const progressState = { current: 0, total: listing.length };
          await extractCurrentListing(clean(heading?.textContent) || "Produtos", out, progressState);
        } else {
          const dialog = findVisibleProductDialog();
          if (dialog) {
            out.push({ tipo: "Categoria", nome: "Produtos" });
            appendProduct(out, extractProductFromDialog(dialog, "", {}));
          }
        }
      }
    }

    const productCount = out.filter((row) => row.tipo === "Produto").length;
    if (!productCount) throw new Error("Nenhum produto do Cardápio Web pôde ser extraído.");

    notify(`Cardápio Web: ${productCount} produtos extraídos. Gerando CSV...`, productCount, productCount);
    return {
      nomeArquivo: `catalogo_cardapioweb_${name}`,
      dadosBrutos: out
    };
  }

  window.CardapioExt.Scrapers.legacycw = { extract };
  window.CardapioExt.Scrapers.cardapioweb = { extract };
})();
