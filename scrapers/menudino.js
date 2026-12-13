(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    return Utils.limparSeguro(value || "");
  }

  function progress(current, total, message) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        current,
        total,
        message
      });
    } catch (_) {}
  }

  function absoluteImage(raw) {
    const value = clean(raw);
    if (!value) return "";
    if (value.startsWith("//")) return `https:${value}`;
    try {
      return new URL(value, location.href).href;
    } catch (_) {
      return value;
    }
  }

  function normalizeMoney(text, fallback = "") {
    const price = Utils.pegarPreco(text || "");
    return price || fallback;
  }

  function isNextMenuDino() {
    return Boolean(
      document.querySelector('[data-testid="product-card-title"]') ||
      document.querySelector('[data-id="full-product-modal"]') ||
      document.querySelector('footer a[href*="menudino.com"]') ||
      document.querySelector('img[src*="files.menudino.com/merchants/"]') ||
      document.documentElement.innerHTML.includes('"menudinoVersion"')
    );
  }

  function waitFor(getter, timeout = 5000, interval = 80) {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = () => {
        if (window.__CARDAPIO_STOP__) {
          reject(new Error("Extração cancelada pelo usuário"));
          return;
        }
        let value;
        try { value = getter(); } catch (_) { value = null; }
        if (value) {
          resolve(value);
          return;
        }
        if (Date.now() - started >= timeout) {
          reject(new Error("Tempo limite aguardando o produto abrir."));
          return;
        }
        setTimeout(tick, interval);
      };
      tick();
    });
  }

  function getProductCard(titleEl) {
    let el = titleEl;
    for (let i = 0; el && i < 8; i += 1, el = el.parentElement) {
      if (el.parentElement?.classList?.contains("cards-list")) return el;
      const parentClass = el.parentElement?.className || "";
      if (typeof parentClass === "string" && parentClass.includes("cards-list")) return el;
    }

    el = titleEl;
    for (let i = 0; el && i < 8; i += 1, el = el.parentElement) {
      if (el.querySelector?.("img") && /R\$\s*[\d.,]+/.test(el.innerText || "")) return el;
    }
    return titleEl.parentElement || titleEl;
  }

  function normalizeKey(value) {
    return clean(value).toLocaleLowerCase("pt-BR");
  }

  function categoryIdentity(section, categoryName) {
    const sectionId = section?.id || "";
    return sectionId || `name:${normalizeKey(categoryName)}`;
  }

  function snapshotNextProducts(store) {
    const sections = [...document.querySelectorAll(".content-categories")];

    for (const section of sections) {
      const categoryName = clean(section.querySelector("h2")?.innerText);
      if (!categoryName) continue;

      const identity = categoryIdentity(section, categoryName);
      let category = store.get(identity);
      if (!category) {
        category = {
          name: categoryName,
          sectionId: section.id || "",
          navId: section.id ? section.id.replace(/^section-/, "category-") : "",
          products: new Map()
        };
        store.set(identity, category);
      }

      for (const titleEl of section.querySelectorAll('[data-testid="product-card-title"]')) {
        const name = clean(titleEl.innerText);
        if (!name) continue;
        const card = getProductCard(titleEl);
        const key = normalizeKey(name);
        const existing = category.products.get(key) || {};
        category.products.set(key, {
          name,
          description: clean(card.querySelector("p")?.innerText) || existing.description || "",
          value: normalizeMoney(card.innerText) || existing.value || "",
          isFromPrice: /a\s+partir\s+de/i.test(card.innerText || "") || existing.isFromPrice || false,
          image: absoluteImage(card.querySelector("img")?.getAttribute("src") || card.querySelector("img")?.src || "") || existing.image || ""
        });
      }
    }
  }

  function countSnapshotProducts(store) {
    let count = 0;
    for (const category of store.values()) count += category.products.size;
    return count;
  }

  function findCategoryNav(category) {
    const navs = [...document.querySelectorAll('[data-testid="category-nav"], .category-nav')];
    if (category?.navId) {
      const byId = document.getElementById(category.navId);
      if (byId) return byId;
    }
    const wanted = normalizeKey(category?.name);
    return navs.find(el => normalizeKey(el.innerText) === wanted) || null;
  }

  async function collectNextProductsProgressively() {
    const store = new Map();
    const originalY = window.scrollY;
    snapshotNextProducts(store);

    // O MenuDino novo pode materializar categorias conforme a página é percorrida.
    // Acumulamos os cards encontrados em vez de confiar em um único snapshot do DOM.
    let lastCount = countSnapshotProducts(store);
    let lastHeight = 0;
    let stableBottomRounds = 0;

    for (let round = 0; round < 90; round += 1) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");

      const doc = document.documentElement;
      const body = document.body;
      const height = Math.max(doc?.scrollHeight || 0, body?.scrollHeight || 0);
      const viewport = Math.max(window.innerHeight || 0, 600);
      const maxY = Math.max(0, height - viewport);
      const step = Math.max(420, Math.floor(viewport * 0.72));
      const nextY = Math.min(maxY, round * step);

      window.scrollTo({ top: nextY, behavior: "auto" });
      await Utils.sleep(150);
      snapshotNextProducts(store);

      const count = countSnapshotProducts(store);
      const atBottom = nextY >= maxY - 40;
      if (atBottom) {
        if (count === lastCount && height === lastHeight) stableBottomRounds += 1;
        else stableBottomRounds = 0;
        if (stableBottomRounds >= 3) break;
        await Utils.sleep(220);
      }

      lastCount = count;
      lastHeight = height;
    }

    // Força cada categoria da barra a ficar ativa pelo menos uma vez. Isso cobre
    // layouts virtualizados em que apenas a categoria próxima da viewport existe no DOM.
    const navNames = [...document.querySelectorAll('[data-testid="category-nav"], .category-nav')]
      .map(el => ({ id: el.id || "", name: clean(el.innerText) }))
      .filter(item => item.name);

    for (const navInfo of navNames) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
      const nav = navInfo.id ? document.getElementById(navInfo.id) : [...document.querySelectorAll('[data-testid="category-nav"], .category-nav')].find(el => clean(el.innerText) === navInfo.name);
      if (!nav) continue;
      nav.scrollIntoView({ block: "nearest", inline: "center", behavior: "auto" });
      nav.click();
      await Utils.sleep(220);
      snapshotNextProducts(store);
    }

    window.scrollTo({ top: originalY, behavior: "auto" });
    await Utils.sleep(100);

    return [...store.values()]
      .map(category => ({ ...category, products: [...category.products.values()] }))
      .filter(category => category.products.length);
  }

  function findLiveProductCard(category, product) {
    let section = null;
    if (category?.sectionId) section = document.getElementById(category.sectionId);
    if (!section) {
      const wantedCategory = normalizeKey(category?.name);
      section = [...document.querySelectorAll(".content-categories")]
        .find(el => normalizeKey(el.querySelector("h2")?.innerText) === wantedCategory) || null;
    }

    const root = section || document;
    const wantedProduct = normalizeKey(product?.name);
    const titleEl = [...root.querySelectorAll('[data-testid="product-card-title"]')]
      .find(el => normalizeKey(el.innerText) === wantedProduct);
    return titleEl ? getProductCard(titleEl) : null;
  }

  async function ensureLiveProductCard(category, product) {
    let card = findLiveProductCard(category, product);
    if (card) return card;

    const nav = findCategoryNav(category);
    if (nav) {
      nav.scrollIntoView({ block: "nearest", inline: "center", behavior: "auto" });
      nav.click();
      try {
        card = await waitFor(() => findLiveProductCard(category, product), 3500, 100);
        if (card) return card;
      } catch (_) {}
    }

    // Último fallback: percorre a página procurando o produto, útil se a barra
    // de categorias não possuir handler clicável no tema atual.
    const docHeight = Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0);
    const viewport = Math.max(window.innerHeight || 0, 600);
    const step = Math.max(480, Math.floor(viewport * 0.8));
    for (let y = 0; y <= docHeight; y += step) {
      window.scrollTo({ top: y, behavior: "auto" });
      await Utils.sleep(100);
      card = findLiveProductCard(category, product);
      if (card) return card;
    }

    return null;
  }

  function modalTitle(modal) {
    return clean(modal?.querySelector("#modal-product-header h3, h3")?.innerText);
  }

  async function activateCategory(category) {
    const nav = findCategoryNav(category);
    if (nav) {
      nav.scrollIntoView({ block: "nearest", inline: "center", behavior: "auto" });
      try { nav.click(); } catch (_) {}
      await Utils.sleep(180);
    }

    let section = category?.sectionId ? document.getElementById(category.sectionId) : null;
    if (!section) {
      const wantedCategory = normalizeKey(category?.name);
      section = [...document.querySelectorAll(".content-categories")]
        .find(el => normalizeKey(el.querySelector("h2")?.innerText) === wantedCategory) || null;
    }
    return section;
  }

  function nativeProductClick(target) {
    if (!target) return false;
    try {
      // React/Next do MenuDino responde corretamente ao click() nativo. Eventos
      // construídos manualmente podem ser ignorados pelo handler da aplicação.
      target.click();
      return true;
    } catch (_) {
      try {
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  async function waitMatchingModal(product, timeout = 6500) {
    try {
      return await waitFor(() => {
        const modal = document.querySelector('[data-id="full-product-modal"], .generic-modal[data-id="full-product-modal"]');
        if (!modal) return null;
        const title = modalTitle(modal);
        if (!title || !product.name || normalizeKey(title) === normalizeKey(product.name)) return modal;
        return null;
      }, timeout, 80);
    } catch (_) {
      return null;
    }
  }

  async function waitModalReady(modal, product) {
    if (!modal) return null;
    try {
      await waitFor(() => {
        if (!modal.isConnected) return null;
        const title = modalTitle(modal);
        if (title && product?.name && normalizeKey(title) !== normalizeKey(product.name)) return null;

        const hasHeader = Boolean(modal.querySelector('#modal-product-header h3, h3'));
        const hasPrice = Boolean(modal.querySelector('[data-testid="item-price"]'));
        const hasAnswers = Boolean(modal.querySelector('[data-testid="answer"]'));
        const hasSizes = Boolean(modal.querySelector('[data-testid="product-size-select"]'));
        // Produtos "A partir de" podem hidratar primeiro apenas a etapa de tamanhos.
        // Nos demais, preço ou respostas indicam que o conteúdo principal está pronto.
        return hasHeader && (hasPrice || hasAnswers || hasSizes) ? true : null;
      }, 3500, 80);
    } catch (_) {}
    await Utils.sleep(120);
    return modal;
  }

  async function openProduct(category, product) {
    const staleModal = document.querySelector('[data-id="full-product-modal"]');
    if (staleModal) {
      try { await closeProduct(staleModal); } catch (_) {}
    }

    // Ativa/materializa a categoria e só depois busca uma referência viva do card.
    // O React do MenuDino pode recriar os nós durante a rolagem.
    await activateCategory(category);

    let card = await ensureLiveProductCard(category, product);
    if (!card) throw new Error(`Card não encontrado no DOM: ${product.name}`);

    card.scrollIntoView({ block: "center", behavior: "auto" });
    await Utils.sleep(260);

    // Relocaliza APÓS o scroll para não clicar em um nó desconectado.
    card = findLiveProductCard(category, product) || await ensureLiveProductCard(category, product);
    if (!card || !card.isConnected) throw new Error(`Card ficou indisponível após a rolagem: ${product.name}`);

    // 1ª tentativa: mesma estratégia que funcionou na 0.8.10, agora com card vivo.
    nativeProductClick(card);
    let modal = await waitMatchingModal(product, 6500);
    if (modal) return waitModalReady(modal, product);

    // 2ª tentativa: relocaliza de novo e clica diretamente no título.
    card = findLiveProductCard(category, product) || await ensureLiveProductCard(category, product);
    if (card) {
      const title = card.querySelector('[data-testid="product-card-title"]');
      nativeProductClick(title || card);
      modal = await waitMatchingModal(product, 5000);
      if (modal) return waitModalReady(modal, product);
    }

    // 3ª tentativa: usa a imagem, que em alguns temas ocupa toda a área clicável.
    card = findLiveProductCard(category, product);
    const image = card?.querySelector('img');
    if (image) {
      nativeProductClick(image);
      modal = await waitMatchingModal(product, 5000);
      if (modal) return waitModalReady(modal, product);
    }

    throw new Error(`Não foi possível abrir o modal de ${product.name}`);
  }

  async function closeProduct(modal) {
    if (!modal) return;
    const closeButton =
      modal.querySelector('[class*="back-button_close"]') ||
      modal.querySelector('[class*="backBtn"]') ||
      modal.querySelector('button[aria-label*="voltar" i], button[aria-label*="fechar" i]');

    if (closeButton) {
      closeButton.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }

    try {
      await waitFor(() => !document.querySelector('[data-id="full-product-modal"]') ? true : null, 2500, 60);
    } catch (_) {
      const fallback = document.querySelector('[data-id="full-product-modal"] [class*="back-button_"]');
      fallback?.click();
      await Utils.sleep(250);
    }
  }

  function groupHeaderText(group) {
    const candidates = [...group.querySelectorAll("b, strong")];
    const header = candidates.find(el => !el.closest('[data-testid="answer"]'));
    return clean(header?.innerText);
  }

  function groupInfoText(group) {
    const small = [...group.querySelectorAll("small")].find(el => !el.closest('[data-testid="answer"]'));
    return clean(small?.innerText);
  }

  function parseNumberAround(text, patterns) {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) return Number(match[1]);
    }
    return null;
  }

  function inferLimits(group, answers) {
    const infoRaw = groupInfoText(group);
    const info = infoRaw.toLowerCase();
    const answerCount = Math.max(1, answers.length);
    const hasRadio = Boolean(
      group.querySelector('[data-testid*="radio" i], input[type="radio"], [role="radio"]')
    );

    let min = /opcional/.test(info) ? 0 : null;
    let max = null;

    const range = info.match(/(?:de|entre)\s*(\d+)\s*(?:a|e|até|ate)\s*(\d+)/i);
    if (range) {
      min = Number(range[1]);
      max = Number(range[2]);
    }

    const explicitMin = parseNumberAround(info, [
      /(?:mínimo|minimo|mín\.?|min\.?)\s*(?:de\s*)?(\d+)/i,
      /(?:escolha|selecione)\s*(?:no\s*mínimo|no\s*minimo)\s*(\d+)/i
    ]);
    const explicitMax = parseNumberAround(info, [
      /(?:máximo|maximo|máx\.?|max\.?)\s*(?:de\s*)?(\d+)/i,
      /(?:escolha|selecione)\s*(?:até|ate)\s*(\d+)/i
    ]);
    if (explicitMin !== null) min = explicitMin;
    if (explicitMax !== null) max = explicitMax;

    if (max === null) {
      const exact = info.match(/(?:escolha|selecione)\s*(\d+)\s*(?:opç|opc|item|itens)/i);
      if (exact && !/(?:até|ate|máximo|maximo)/i.test(info)) {
        const value = Number(exact[1]);
        max = value;
        if (min === null && !/opcional/.test(info)) min = value;
      }
    }

    if (hasRadio) max = 1;
    if (max === null) max = hasRadio ? 1 : answerCount;
    if (min === null) min = /obrigat/i.test(info) ? 1 : 0;

    min = Math.max(0, Math.min(Number.isFinite(min) ? min : 0, max));
    max = Math.max(1, Number.isFinite(max) ? max : answerCount);

    return { min: String(min), max: String(max), hasRadio };
  }

  function moneyToNumber(value) {
    const text = clean(value).replace(/[^\d.,-]/g, "");
    if (!text) return null;
    const normalized = text.includes(",")
      ? text.replace(/\./g, "").replace(",", ".")
      : text;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
  }

  function numberToMoney(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "0,00";
    return number.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function parseSizeStep(modal, fallbackPrice = "") {
    const cards = [...modal.querySelectorAll('[data-testid="product-size-select"]')];
    if (!cards.length) return null;

    const sizes = cards.map((card, index) => {
      const spans = [...card.querySelectorAll("span")].map(el => clean(el.innerText)).filter(Boolean);
      const titleNode = [...card.querySelectorAll("span")].find(el => {
        const cls = String(el.className || "");
        return /title/i.test(cls) && !/acronym/i.test(cls);
      });
      const name = clean(titleNode?.innerText) || spans[spans.length - 1] || `Tamanho ${index + 1}`;
      const priceText = card.querySelector("b, strong")?.innerText || card.innerText || "";
      const price = moneyToNumber(normalizeMoney(priceText));
      const disabled = card.getAttribute("aria-disabled") === "true";
      return { card, name, price, disabled };
    }).filter(size => size.name);

    if (!sizes.length) return null;

    // Tamanhos desabilitados não são escolhas reais. Se houver só um tamanho
    // disponível (ex.: Sweet Onion -> apenas "Simples"), ainda selecionamos
    // esse card para avançar no fluxo do MenuDino, mas não criamos um
    // complemento redundante na Cardápio Web.
    const selectableSizes = sizes.filter(size => !size.disabled);
    const effectiveSizes = selectableSizes.length ? selectableSizes : sizes;

    const validPrices = effectiveSizes.map(size => size.price).filter(Number.isFinite);
    const fallbackNumber = moneyToNumber(fallbackPrice);
    const minPrice = validPrices.length ? Math.min(...validPrices) : null;
    const basePrice = Number.isFinite(fallbackNumber) ? fallbackNumber : minPrice;

    const rows = [];
    if (effectiveSizes.length > 1) {
      rows.push({
        tipo: "Complemento",
        nome: "Selecione o tamanho",
        tipoComplemento: "Apenas uma opcao",
        qtdeMinima: "1",
        qtdeMaxima: "1",
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      });

      for (const size of effectiveSizes) {
        const delta = Number.isFinite(size.price) && Number.isFinite(basePrice)
          ? Math.max(0, size.price - basePrice)
          : 0;
        rows.push({ tipo: "Opcao", nome: size.name, valor: numberToMoney(delta) });
      }
    }

    let baseSize = null;
    if (Number.isFinite(basePrice)) {
      baseSize = effectiveSizes.find(size => Number.isFinite(size.price) && Math.abs(size.price - basePrice) < 0.005) || null;
    }
    if (!baseSize && Number.isFinite(minPrice)) {
      baseSize = effectiveSizes.find(size => Number.isFinite(size.price) && Math.abs(size.price - minPrice) < 0.005) || null;
    }
    if (!baseSize) baseSize = effectiveSizes[0] || sizes[0];

    return { rows, sizes: effectiveSizes, baseSize, basePrice };
  }

  async function waitModalContentStable(product, timeout = 3500, interval = 140) {
    const started = Date.now();
    let lastSignature = null;
    let stableCycles = 0;
    let lastModal = null;

    while (Date.now() - started < timeout) {
      const current = document.querySelector('[data-id="full-product-modal"], .generic-modal[data-id="full-product-modal"]');
      if (current) {
        const title = modalTitle(current);
        const titleMatches = !title || !product?.name || normalizeKey(title) === normalizeKey(product.name);
        const stillAskingSize = Boolean(current.querySelector('[data-testid="product-size-select"]')) &&
          /selecione um tamanho para continuar/i.test(current.innerText || "");

        if (titleMatches && !stillAskingSize) {
          lastModal = current;
          const markers = current.querySelectorAll('.scroll-referrer[data-ordering]').length;
          const answers = current.querySelectorAll('[data-testid="answer"]').length;
          const price = clean(current.querySelector('[data-testid="item-price"]')?.innerText || "");
          const signature = `${markers}|${answers}|${price}|${clean(current.innerText || "").length}`;

          if (signature === lastSignature) stableCycles += 1;
          else {
            lastSignature = signature;
            stableCycles = 1;
          }

          // Quatro leituras idênticas (~560 ms) evitam capturar o React no meio
          // da transição tamanho -> complementos sem adicionar uma espera fixa longa.
          if (stableCycles >= 4) return current;
        } else {
          stableCycles = 0;
          lastSignature = null;
        }
      }
      await Utils.sleep(interval);
    }

    return lastModal || document.querySelector('[data-id="full-product-modal"]');
  }

  async function selectBaseSizeAndWait(modal, product, sizeStep) {
    const target = sizeStep?.baseSize?.card;
    if (!target || target.getAttribute("aria-disabled") === "true") return modal;

    nativeProductClick(target);

    try {
      // Primeiro confirma que a tela de tamanho realmente avançou.
      await waitFor(() => {
        const current = document.querySelector('[data-id="full-product-modal"], .generic-modal[data-id="full-product-modal"]');
        if (!current) return null;
        const title = modalTitle(current);
        if (title && product?.name && normalizeKey(title) !== normalizeKey(product.name)) return null;

        const stillAskingSize = Boolean(current.querySelector('[data-testid="product-size-select"]')) &&
          /selecione um tamanho para continuar/i.test(current.innerText || "");
        return !stillAskingSize ? current : null;
      }, 4500, 80);

      // Depois espera o DOM dos grupos/opções estabilizar antes de parsear. Isso
      // elimina resultados variáveis como Burger Bacon aparecer ora só com tamanho,
      // ora com todos os adicionais/restrições.
      const stable = await waitModalContentStable(product, 3500, 140);
      return stable || document.querySelector('[data-id="full-product-modal"]') || modal;
    } catch (_) {
      const stable = await waitModalContentStable(product, 1800, 140);
      return stable || document.querySelector('[data-id="full-product-modal"]') || modal;
    }
  }

  function parseGroups(modal) {
    const rows = [];
    const orderingMarkers = [...modal.querySelectorAll('.scroll-referrer[data-ordering]')];
    const groups = orderingMarkers
      .map(marker => marker.parentElement)
      .filter((group, index, arr) => group && arr.indexOf(group) === index)
      .sort((a, b) => Number(a.querySelector('.scroll-referrer[data-ordering]')?.dataset.ordering || 0) - Number(b.querySelector('.scroll-referrer[data-ordering]')?.dataset.ordering || 0));

    for (const group of groups) {
      const name = groupHeaderText(group);
      if (!name) continue;
      const answers = [...group.querySelectorAll('[data-testid="answer"]')];
      if (!answers.length) continue;

      const limits = inferLimits(group, answers);
      rows.push({
        tipo: "Complemento",
        nome: name,
        tipoComplemento: limits.max === "1" ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        qtdeMinima: limits.min,
        qtdeMaxima: limits.max,
        calculoComplementos: "Soma",
        reaproveitar: "Nao"
      });

      for (const answer of answers) {
        const titleNode = answer.querySelector("p span, p, [class*='answerTitle'] span, [class*='answerTitle']");
        const optionName = clean(titleNode?.innerText || answer.innerText.replace(/\+?R\$\s*[\d.,]+/g, ""));
        if (!optionName) continue;
        const priceNode = [...answer.querySelectorAll("span")].find(el => /R\$\s*[\d.,]+/.test(el.innerText || ""));
        const value = normalizeMoney(priceNode?.innerText || answer.innerText, "0,00") || "0,00";
        rows.push({
          tipo: "Opcao",
          nome: optionName,
          valor: value
        });
      }
    }

    return rows;
  }

  function parseModalProduct(modal, fallback) {
    const name = modalTitle(modal) || fallback.name;
    const description = clean(modal.querySelector("#modal-product-header p, [id='modal-product-header'] p")?.innerText) || fallback.description;
    const image = absoluteImage(modal.querySelector('[class*="largerImageContainer"] img, img')?.getAttribute("src") || fallback.image);
    const bottomPrice = modal.querySelector('[data-testid="item-price"]')?.innerText || "";
    const modalValue = normalizeMoney(bottomPrice, fallback.value) || fallback.value;
    // Em preço fixo, a vitrine é a fonte principal. O total inferior do modal pode
    // refletir estado temporário/seleções do React e não deve sobrescrever o card.
    const value = fallback.isFromPrice || !fallback.value ? modalValue : fallback.value;
    return { name, description, image, value, isFromPrice: Boolean(fallback.isFromPrice) };
  }

  async function extractNext() {
    const categories = await collectNextProductsProgressively();
    const totalProducts = categories.reduce((sum, category) => sum + category.products.length, 0);
    if (!totalProducts) throw new Error("MenuDino detectado, mas nenhum produto foi encontrado na página.");

    const dados = [];
    let current = 0;

    progress(0, totalProducts, `MenuDino: ${totalProducts} produtos encontrados. Abrindo produtos para ler complementos...`);

    for (const category of categories) {
      dados.push({ tipo: "Categoria", nome: category.name });

      for (const product of category.products) {
        current += 1;
        progress(current, totalProducts, `MenuDino ${current}/${totalProducts}: ${product.name}`);

        let modal = null;
        let modalProduct = { ...product };
        let groups = [];

        try {
          modal = await openProduct(category, product);

          // Produtos "A partir de" do MenuDino podem abrir primeiro uma etapa de
          // tamanho (ex.: Simples/Duplo). Exportamos o menor preço no Produto e
          // apenas a diferença de preço nas opções de tamanho. Depois selecionamos
          // o tamanho-base para acessar os complementos normais do produto.
          const sizeStep = parseSizeStep(modal, product.value);
          let sizeRows = [];
          if (sizeStep) {
            sizeRows = sizeStep.rows;
            modal = await selectBaseSizeAndWait(modal, product, sizeStep);
          }

          modalProduct = parseModalProduct(modal, product);
          groups = [...sizeRows, ...parseGroups(modal)];
        } catch (error) {
          console.warn("Hermes MenuDino: não consegui ler o modal de", product.name, error);
        }

        dados.push({
          tipo: "Produto",
          nome: modalProduct.name,
          descricao: modalProduct.description,
          valor: modalProduct.value,
          imagem: modalProduct.image,
          disponibilidade: "Delivery,Balcao"
        });
        dados.push(...groups);

        if (modal) {
          try { await closeProduct(modal); } catch (_) {}
        }
        await Utils.sleep(70);
      }
    }

    const merchantName = clean(document.querySelector("#page-header h1, h1")?.innerText || document.title.split("-")[0] || "menudino");
    const slug = merchantName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "loja";

    return { nomeArquivo: `catalogo_menudino_${slug}`, dadosBrutos: dados };
  }

  // Compatibilidade com a versão antiga do MenuDino (Ionic).
  async function clicarLegacy(el) {
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    await Utils.sleep(300);
    el.click();
    await Utils.sleep(900);
  }

  function pegarProdutosLegacy() {
    const lista = [];
    document.querySelectorAll("ion-item-group").forEach(group => {
      const categoria = clean(group.querySelector("h1")?.innerText);
      if (!categoria) return;
      lista.push({ tipo: "Categoria", nome: categoria });
      group.querySelectorAll("ion-card").forEach(card => {
        const nome = clean(card.querySelector(".item-name")?.innerText);
        if (!nome) return;
        lista.push({ tipo: "Produto", nome, descricao: clean(card.querySelector("p")?.innerText), valor: Utils.pegarPreco(card.innerText), imagem: card.querySelector("img")?.src || "", card });
      });
    });
    return lista;
  }

  async function fecharModalTamanhoLegacy() {
    const modal = document.querySelector("app-current-size-dialog");
    const btn = modal?.querySelector("ion-button");
    if (btn) { btn.click(); await Utils.sleep(700); }
  }

  const tituloComLegacy = palavra => clean([...document.querySelectorAll("ion-title, .card-accordion-header")].find(x => clean(x.innerText).toLowerCase().includes(palavra))?.innerText || "");
  function opcoesRadioLegacy() {
    return [...document.querySelectorAll("ion-item")].filter(i => i.querySelector("ion-radio")).map(item => ({ tipo: "Opcao", nome: clean(item.innerText).replace(/R\$\s*[\d.,]+/g, ""), valor: Utils.pegarPreco(item.innerText) }));
  }
  async function selecionarPrimeiroRadioLegacy() { const item = document.querySelector("ion-item:has(ion-radio)"); if (item) { item.click(); await Utils.sleep(600); } }
  async function voltarLegacy() { document.querySelector("ion-back-button, ion-header ion-button")?.click(); await Utils.sleep(900); }

  async function extractLegacy() {
    const dados = [];
    const itens = pegarProdutosLegacy();
    for (const item of itens) {
      if (item.tipo === "Categoria") { dados.push(item); continue; }
      dados.push({ ...item, card: undefined, disponibilidade: "Delivery,Balcao" });
      try {
        await clicarLegacy(item.card);
        await fecharModalTamanhoLegacy();
        const nomeBorda = tituloComLegacy("escolha") || "Escolha a Borda";
        const bordas = opcoesRadioLegacy();
        if (bordas.length) {
          dados.push({ tipo: "Complemento", nome: nomeBorda, tipoComplemento: "Apenas uma opcao", qtdeMinima: "1", qtdeMaxima: "1", calculoComplementos: "Soma", reaproveitar: "Nao" });
          dados.push(...bordas);
          await selecionarPrimeiroRadioLegacy();
        }
        const btns = [...document.querySelectorAll('[data-cy="btnFlavorsQuantity"]')];
        let max = "";
        if (btns.length) {
          const nums = btns.map(b => Number(b.innerText)).filter(Boolean);
          max = String(Math.max(...nums));
          const nomeQtd = tituloComLegacy("quantos sabores") || "Quantos sabores?";
          dados.push({ tipo: "Complemento", nome: nomeQtd, tipoComplemento: "Mais de uma opcao sem repeticao", qtdeMinima: "1", qtdeMaxima: max, calculoComplementos: "Soma", reaproveitar: "Nao" });
          nums.forEach(n => dados.push({ tipo: "Opcao", nome: String(n) }));
          await clicarLegacy(btns[btns.length - 1]);
        }
        const nomeSab = tituloComLegacy("sabores") || "Sabores";
        const sabores = [...document.querySelectorAll('[data-cy="flavorItem"]')].map(el => ({ tipo: "Opcao", nome: clean(el.innerText).replace(/R\$\s*[\d.,]+/g, ""), valor: Utils.pegarPreco(el.innerText) }));
        if (sabores.length) {
          dados.push({ tipo: "Complemento", nome: nomeSab, tipoComplemento: "Mais de uma opcao com repeticao", qtdeMinima: "1", qtdeMaxima: max || "1", calculoComplementos: "Soma", reaproveitar: "Nao" });
          dados.push(...sabores);
        }
        await voltarLegacy();
      } catch (e) { console.warn("Erro MenuDino legado:", item.nome, e); await voltarLegacy(); }
      await Utils.sleep(500);
    }
    return { nomeArquivo: "cardapio_menudino_extraido", dadosBrutos: dados };
  }

  async function extract() {
    if (isNextMenuDino()) return extractNext();
    return extractLegacy();
  }

  window.CardapioExt.Scrapers.menudino = { extract };
})();
