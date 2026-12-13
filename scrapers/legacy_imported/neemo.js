class scrapyNeemo {
  constructor() {
    this.scrapedData = [];
    this.titleRestaurant = "";
    this._categoryByRow = new Map();
    this._items = new Map();
    this._categoryOrder = [];
    this._initialScrollY = 0;
    this._apiInformationalItemIds = new Set();
  }

  sleep(ms) {
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
      setTimeout(() => {
        if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
        resolve();
      }, ms);
    });
  }

  text(el) {
    return String(el?.textContent || "").replace(/\s+/g, " ").trim();
  }

  directText(el) {
    if (!el) return "";
    let out = "";
    for (const node of el.childNodes || []) {
      if (node.nodeType === Node.TEXT_NODE) out += ` ${node.textContent || ""}`;
    }
    return out.replace(/\s+/g, " ").trim();
  }

  price(text) {
    const raw = String(text || "").replace(/\u00a0/g, " ");
    const match = raw.match(/R\$\s*([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i);
    if (!match) return "";
    let value = match[1].trim();
    if (value.includes(",")) {
      value = value.replace(/\.(?=\d{3}(?:\D|$))/g, "");
      return value;
    }
    if (/^\d+\.\d{1,2}$/.test(value)) return value.replace(".", ",");
    return value;
  }

  uniqueTexts(elements) {
    const seen = new Set();
    const out = [];
    for (const el of elements || []) {
      const value = this.text(el);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
    return out;
  }

  isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
    return true;
  }

  async waitFor(fn, timeout = 10000, interval = 180) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
      try {
        const result = fn();
        if (result) return result;
      } catch (_) {}
      await this.sleep(interval);
    }
    return null;
  }

  currentModal() {
    const candidates = Array.from(document.querySelectorAll('.MuiModal-root, [role="dialog"], [role="presentation"]'))
      .filter((el) => this.isVisible(el))
      .filter((el) => el.querySelector('#pizzaModal, [id^="comp_pizza_"], input[type="checkbox"], input[type="radio"], .icon-close, button'));
    return candidates.length ? candidates[candidates.length - 1] : null;
  }

  async closeAnyModal() {
    const modal = this.currentModal();
    if (!modal) return;

    const close = modal.querySelector(
      '.icon-close, [data-test*="close"], [aria-label*="fechar" i], [aria-label*="close" i], button[title*="fechar" i], button[title*="close" i]'
    );
    if (close) {
      close.click();
      await this.waitFor(() => !this.currentModal(), 4000, 120);
      return;
    }

    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      await this.waitFor(() => !this.currentModal(), 2500, 120);
    } catch (_) {}
  }

  categoryButtons() {
    return Array.from(document.querySelectorAll('[data-test^="category-button-"]'))
      .sort((a, b) => {
        const ai = Number((a.getAttribute("data-test") || "").match(/(\d+)$/)?.[1] || 0);
        const bi = Number((b.getAttribute("data-test") || "").match(/(\d+)$/)?.[1] || 0);
        return ai - bi;
      });
  }

  readCategoryOrder() {
    const names = this.categoryButtons().map((el) => this.text(el)).filter(Boolean);
    this._categoryOrder = [...new Set(names)];
    return this._categoryOrder;
  }

  async waitForMenu() {
    const ready = await this.waitFor(() => {
      const hasCategories = document.querySelector('[data-test^="category-button-"]');
      const hasItems = document.querySelector('[data-test^="item-"], [data-test^="pizza-size-"]');
      return hasCategories || hasItems;
    }, 22000, 250);

    if (!ready) {
      throw new Error("O Neemo carregou, mas o Hermes não encontrou categorias/produtos renderizados.");
    }

    // A loja pode estar fechada. Isso não é condição de erro: o catálogo continua
    // disponível e deve ser lido pelos identificadores estáveis do próprio Neemo.
    await this.sleep(500);
  }

  getRowIndex(el) {
    const row = el?.closest?.('[data-index]');
    const raw = row?.getAttribute("data-index");
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  getCategoryHeadingFromRow(row) {
    if (!row) return "";
    const direct = Array.from(row.children || []).find((child) => /^\d+$/.test(String(child.id || "")));
    if (!direct) return "";

    // Nos blocos do catálogo Neemo o primeiro filho do container numérico é o título
    // da categoria. Usar apenas esse filho evita engolir todo o texto de pizzas/swipers.
    const first = direct.firstElementChild;
    const name = this.text(first);
    if (!name || /^R\$/i.test(name)) return "";
    return name;
  }

  categoryForRow(rowIndex, fallback = "") {
    if (rowIndex === null || rowIndex === undefined) return fallback || this._categoryOrder[0] || "Sem categoria";
    let bestIndex = -Infinity;
    let bestName = "";
    for (const [idx, name] of this._categoryByRow.entries()) {
      if (idx <= rowIndex && idx >= bestIndex) {
        bestIndex = idx;
        bestName = name;
      }
    }
    return bestName || fallback || this._categoryOrder[0] || "Sem categoria";
  }

  snapshotCard(node, fallbackCategory = "") {
    if (!node) return null;
    const key = node.getAttribute("data-test") || "";
    if (!/^(?:item|pizza-size)-\d+$/i.test(key)) return null;

    const kind = key.startsWith("pizza-size-") ? "pizza" : "item";
    const rowIndex = this.getRowIndex(node);
    const category = this.categoryForRow(rowIndex, fallbackCategory);
    const img = node.querySelector("img");
    const image = img?.currentSrc || img?.src || "";
    const allText = this.text(node);
    const priceValue = this.price(allText);

    let title = String(img?.alt || "").trim();
    if (!title || /^banner-|Company Brand|Powered by Neemo$/i.test(title)) {
      const candidates = this.uniqueTexts(node.querySelectorAll("h1,h2,h3,h4,h5,strong,p,div"));
      title = candidates.find((t) =>
        t.length <= 160 &&
        !/^R\$/i.test(t) &&
        !/^A partir de R\$/i.test(t) &&
        !/^Escolha\b/i.test(t) &&
        !/^\d+\s*\/\s*\d+$/.test(t)
      ) || "";
    }

    let description = "";
    const descCandidates = this.uniqueTexts(node.querySelectorAll("p, div"))
      .filter((t) => t !== title)
      .filter((t) => !/R\$\s*[\d.,]+/i.test(t))
      .filter((t) => !/^A partir de\b/i.test(t))
      .filter((t) => t.length >= 8 && t.length <= 700);

    if (kind === "item") {
      description = descCandidates.find((t) => !/^Escolha\b/i.test(t) && !t.includes(title)) || "";
    } else {
      description = descCandidates.find((t) => /^Escolha\b/i.test(t)) || "";
    }

    const row = node.closest('[data-index]');
    const approxY = row
      ? Math.max(0, window.scrollY + row.getBoundingClientRect().top - 180)
      : Math.max(0, window.scrollY + node.getBoundingClientRect().top - 180);

    return {
      key,
      kind,
      id: key.match(/(\d+)$/)?.[1] || "",
      rowIndex,
      approxY,
      category,
      title,
      description,
      price: kind === "pizza" || /A partir de/i.test(allText) ? "0" : priceValue,
      displayedPrice: priceValue,
      image
    };
  }

  collectVisible(fallbackCategory = "") {
    const rows = Array.from(document.querySelectorAll('[data-index]'))
      .map((row) => ({ row, idx: Number(row.getAttribute("data-index")) }))
      .filter((x) => Number.isFinite(x.idx))
      .sort((a, b) => a.idx - b.idx);

    let currentCategory = fallbackCategory || this._categoryOrder[0] || "Sem categoria";

    for (const { row, idx } of rows) {
      const heading = this.getCategoryHeadingFromRow(row);
      if (heading) {
        currentCategory = heading;
        this._categoryByRow.set(idx, heading);
      } else {
        currentCategory = this.categoryForRow(idx, currentCategory);
      }

      const cards = row.querySelectorAll('[data-test^="item-"], [data-test^="pizza-size-"]');
      for (const card of cards) {
        const snap = this.snapshotCard(card, currentCategory);
        if (!snap?.key || !snap.title) continue;
        const old = this._items.get(snap.key);
        if (!old) {
          this._items.set(snap.key, snap);
        } else {
          this._items.set(snap.key, {
            ...old,
            ...Object.fromEntries(Object.entries(snap).filter(([, v]) => v !== "" && v !== null && v !== undefined))
          });
        }
      }
    }

    // Alguns cards podem não estar dentro de [data-index] dependendo do breakpoint.
    for (const card of document.querySelectorAll('[data-test^="item-"], [data-test^="pizza-size-"]')) {
      const snap = this.snapshotCard(card, currentCategory);
      if (!snap?.key || !snap.title) continue;
      if (!this._items.has(snap.key)) this._items.set(snap.key, snap);
    }
  }

  async discoverCatalog() {
    this.readCategoryOrder();
    this._initialScrollY = window.scrollY || 0;

    // Primeiro fecha algum detalhe que o usuário tenha deixado aberto. Um modal do
    // Neemo trava o overflow do body e impediria a lista virtualizada de percorrer.
    await this.closeAnyModal();

    window.scrollTo({ top: 0, behavior: "auto" });
    await this.sleep(450);
    this.collectVisible(this._categoryOrder[0] || "");

    let y = 0;
    let stagnant = 0;
    let previousCount = this._items.size;
    let previousHeight = 0;
    const maxLoops = 90;

    for (let loop = 0; loop < maxLoops; loop += 1) {
      const doc = document.documentElement;
      const body = document.body;
      const scrollHeight = Math.max(doc?.scrollHeight || 0, body?.scrollHeight || 0);
      const viewport = Math.max(window.innerHeight || 700, 500);
      const step = Math.max(360, Math.floor(viewport * 0.72));
      const maxY = Math.max(0, scrollHeight - viewport);

      y = Math.min(maxY, loop === 0 ? 0 : y + step);
      window.scrollTo({ top: y, behavior: "auto" });
      await this.sleep(260);
      this.collectVisible();

      const count = this._items.size;
      if (count === previousCount && scrollHeight === previousHeight) stagnant += 1;
      else stagnant = 0;

      previousCount = count;
      previousHeight = scrollHeight;

      if (y >= maxY - 4 && stagnant >= 2) break;
      if (y >= maxY - 4 && loop > 2) {
        // Uma passada extra no final ajuda o react-window/react-virtualized a materializar
        // a última faixa antes de considerarmos o catálogo descoberto.
        await this.sleep(500);
        this.collectVisible();
        if (this._items.size === count) break;
      }
    }

    // Fallback complementar: clicar nos atalhos das categorias força o Neemo a levar a
    // lista virtualizada para seções que, em alguns breakpoints, não apareceram na passada.
    const buttons = this.categoryButtons();
    for (let i = 0; i < buttons.length; i += 1) {
      const name = this.text(buttons[i]) || this._categoryOrder[i] || "";
      const before = this._items.size;
      try {
        buttons[i].click();
        await this.sleep(300);
        this.collectVisible(name);
        window.scrollBy({ top: Math.min(520, Math.max(260, (window.innerHeight || 700) * 0.45)), behavior: "auto" });
        await this.sleep(220);
        this.collectVisible(name);
      } catch (_) {}

      // Se o clique não trouxe nada novo não há problema; a passada vertical já é a fonte principal.
      if (this._items.size > before) await this.sleep(80);
    }

    if (!this._items.size) {
      throw new Error("Nenhum produto Neemo foi encontrado. A loja pode ter mudado o layout ou ainda não terminou de carregar.");
    }

    return Array.from(this._items.values()).sort((a, b) => {
      const ar = Number.isFinite(a.rowIndex) ? a.rowIndex : Number.MAX_SAFE_INTEGER;
      const br = Number.isFinite(b.rowIndex) ? b.rowIndex : Number.MAX_SAFE_INTEGER;
      if (ar !== br) return ar - br;
      return String(a.key).localeCompare(String(b.key));
    });
  }

  async locateCard(item) {
    const selector = `[data-test="${item.key}"]`;
    let card = document.querySelector(selector);
    if (card) return card;

    const targets = [
      Math.max(0, Number(item.approxY || 0)),
      Math.max(0, Number(item.approxY || 0) - 420),
      Math.max(0, Number(item.approxY || 0) + 420)
    ];

    for (const target of targets) {
      window.scrollTo({ top: target, behavior: "auto" });
      await this.sleep(260);
      this.collectVisible(item.category);
      card = document.querySelector(selector);
      if (card) return card;
    }

    // Último fallback: usa a categoria visível para forçar o salto do menu.
    const categoryButton = this.categoryButtons().find((btn) => this.text(btn) === item.category);
    if (categoryButton) {
      try {
        categoryButton.click();
        await this.sleep(330);
        card = document.querySelector(selector);
        if (card) return card;
      } catch (_) {}
    }

    return null;
  }

  async openItem(item) {
    await this.closeAnyModal();
    const card = await this.locateCard(item);
    if (!card) return null;

    const clickable = card.querySelector("button") || card;
    try {
      clickable.scrollIntoView({ block: "center", behavior: "auto" });
      await this.sleep(160);
      clickable.click();
    } catch (_) {
      return null;
    }

    const modal = await this.waitFor(() => this.currentModal(), 6500, 150);
    if (!modal) return null;
    await this.sleep(300);
    return modal;
  }

  parseLimitText(text, required = false, fallbackMax = 1) {
    const raw = String(text || "").replace(/\s+/g, " ").trim();
    let min = required ? 1 : 0;
    let max = fallbackMax || 1;

    let m = raw.match(/Escolha\s+entre\s+(\d+)\s+e\s+(\d+)/i);
    if (m) return { min: Number(m[1]), max: Number(m[2]) };

    m = raw.match(/Escolha\s+at[eé]\s+(\d+)/i);
    if (m) return { min, max: Number(m[1]) };

    m = raw.match(/Escolha\s+(?:apenas\s+)?(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      return { min: required ? n : Math.max(min, n === 1 ? 1 : 0), max: n };
    }

    m = raw.match(/(\d+)\s*\/\s*(\d+)/);
    if (m) return { min, max: Number(m[2]) || max };

    return { min, max };
  }

  calculationFromText(text, fallback = "Soma") {
    const raw = String(text || "").toLowerCase();
    if (/m[eé]dia/.test(raw)) return "Media";
    if (/mais\s+car[oa]|maior\s+pre[cç]o/.test(raw)) return "Mais cara";
    if (/mais\s+barat[oa]|menor\s+pre[cç]o/.test(raw)) return "Mais barato";
    return fallback;
  }

  optionRowForInput(input, section) {
    let cur = input;
    let best = null;
    for (let i = 0; cur && cur !== section && i < 9; i += 1, cur = cur.parentElement) {
      const text = this.text(cur);
      if (!text) continue;
      const inputs = cur.querySelectorAll?.('input[type="checkbox"], input[type="radio"]')?.length || 0;
      if (inputs === 1 && text.length <= 1200) best = cur;
      if (inputs === 1 && /R\$\s*[\d.,]+/i.test(text) && cur.querySelector("h4,h5,h6,strong,label,p")) return cur;
    }
    return best || input.parentElement;
  }

  extractOptionFromInput(input, section, groupName = "") {
    const row = this.optionRowForInput(input, section);
    if (!row) return null;

    const image = row.querySelector("img")?.currentSrc || row.querySelector("img")?.src || "";
    const price = this.price(this.text(row)) || "0";

    let title = this.uniqueTexts(row.querySelectorAll("h4,h5,h6,strong,label"))
      .find((t) => t !== groupName && !/R\$/i.test(t));

    const leafTexts = this.uniqueTexts(row.querySelectorAll("p,span,div"))
      .filter((t) => t !== groupName)
      .filter((t) => !/^R\$/i.test(t) && !/^\+?\s*R\$/i.test(t))
      .filter((t) => !/^\d+\s*\/\s*\d+$/.test(t))
      .filter((t) => !/^(Obrigat[oó]rio|Opcional)$/i.test(t))
      .filter((t) => !/^Escolha\b/i.test(t));

    if (!title) {
      title = leafTexts.find((t) => t.length >= 1 && t.length <= 180) || String(row.querySelector("img")?.alt || "").trim();
    }
    if (!title) return null;

    const description = leafTexts.find((t) => t !== title && t.length > title.length && t.length <= 700) || "";

    return {
      optionTitle: title,
      optionPrice: price,
      optionDescription: description,
      optionImg: image
    };
  }

  genericComplementSections(modal) {
    const instructionNodes = Array.from(modal.querySelectorAll("p,span,div"))
      .filter((el) => {
        const own = this.directText(el) || (el.children.length === 0 ? this.text(el) : "");
        return /\b(?:Escolha|Selecione)\b/i.test(own) && /(op[cç][oõ]es?|itens?|adicionais?|sabores?)/i.test(own);
      });

    const sections = [];
    const seen = new Set();

    for (const instruction of instructionNodes) {
      let cur = instruction.parentElement;
      let chosen = null;
      for (let i = 0; cur && cur !== modal && i < 8; i += 1, cur = cur.parentElement) {
        const count = cur.querySelectorAll('input[type="checkbox"], input[type="radio"]').length;
        if (count > 0 && count <= 60) {
          chosen = cur;
          if (cur.querySelector("h3,h4,h5,h6,strong")) break;
        }
      }
      if (!chosen || seen.has(chosen)) continue;
      seen.add(chosen);
      sections.push({ section: chosen, instruction });
    }

    return sections;
  }

  parseGenericComplements(modal, productTitle = "") {
    const groups = [];

    for (const { section, instruction } of this.genericComplementSections(modal)) {
      const sectionText = this.text(section);
      const required = /Obrigat[oó]rio/i.test(sectionText);
      const instructionText = this.text(instruction);
      const counterText = this.uniqueTexts(section.querySelectorAll("span,div,p")).find((t) => /^\d+\s*\/\s*\d+$/.test(t)) || "";
      const limits = this.parseLimitText(`${instructionText} ${counterText}`, required, 1);

      const headingTexts = this.uniqueTexts(section.querySelectorAll("h2,h3,h4,h5,h6,strong"));
      let name = headingTexts.find((t) =>
        t !== productTitle &&
        t !== instructionText &&
        !/R\$/i.test(t) &&
        !/^Deseja adicionar mais sabores/i.test(t)
      ) || "";

      if (!name && /sabor/i.test(instructionText)) name = "Sabores";
      if (!name) name = `Complemento ${groups.length + 1}`;

      const inputs = Array.from(section.querySelectorAll('input[type="checkbox"], input[type="radio"]'));
      const options = [];
      const optionNames = new Set();
      for (const input of inputs) {
        const option = this.extractOptionFromInput(input, section, name);
        if (!option?.optionTitle || optionNames.has(option.optionTitle)) continue;
        optionNames.add(option.optionTitle);
        options.push(option);
      }

      if (!options.length) continue;

      const hasQuantityControls = Boolean(section.querySelector('.icon-add, [class*="icon-add"], [data-test*="add"], button[aria-label*="adicionar" i]'));
      const type = limits.max <= 1
        ? "Apenas uma opcao"
        : `Mais de uma opcao ${hasQuantityControls ? "com repeticao" : "sem repeticao"}`;

      groups.push({
        nameComplement: name,
        typeComplement: type,
        minQtd: limits.min,
        maxQtd: Math.max(1, limits.max),
        required: required ? "Obrigatório" : "",
        calculoComplementos: this.calculationFromText(sectionText, "Soma"),
        options
      });
    }

    return groups;
  }

  parsePizzaModal(modal, item) {
    const pizzaRoot = modal.querySelector("#pizzaModal") || modal.querySelector('[id^="comp_pizza_"]') || modal;
    const text = this.text(pizzaRoot);
    const inputs = Array.from(pizzaRoot.querySelectorAll('input[type="checkbox"], input[type="radio"]'));
    const options = [];
    const seen = new Set();

    for (const input of inputs) {
      const option = this.extractOptionFromInput(input, pizzaRoot, "Sabores");
      if (!option?.optionTitle || seen.has(option.optionTitle)) continue;
      seen.add(option.optionTitle);
      options.push(option);
    }

    // Em algumas versões o input só aparece depois de interação. Usa os h4 dos sabores
    // como fallback, procurando o menor ancestral com preço e imagem.
    if (!options.length) {
      for (const heading of pizzaRoot.querySelectorAll("h4,h5")) {
        const title = this.text(heading);
        if (!title || seen.has(title)) continue;
        let row = heading.parentElement;
        for (let i = 0; row && row !== pizzaRoot && i < 7; i += 1, row = row.parentElement) {
          if (/R\$\s*[\d.,]+/.test(this.text(row))) break;
        }
        if (!row) continue;
        const optionPrice = this.price(this.text(row)) || "0";
        const optionImg = row.querySelector("img")?.currentSrc || row.querySelector("img")?.src || "";
        const desc = this.uniqueTexts(row.querySelectorAll("p"))
          .find((t) => t !== title && !/R\$/.test(t)) || "";
        seen.add(title);
        options.push({ optionTitle: title, optionPrice, optionDescription: desc, optionImg });
      }
    }

    let fallbackMax = 1;
    const fromCard = `${item.title || ""} ${item.description || ""}`.match(/(?:at[eé]\s+)?(\d+)\s+sabores?/i);
    if (fromCard) fallbackMax = Number(fromCard[1]) || 1;
    const counter = this.uniqueTexts(pizzaRoot.querySelectorAll("span,div,p")).find((t) => /^\d+\s*\/\s*\d+$/.test(t)) || "";
    const instruction = this.uniqueTexts(pizzaRoot.querySelectorAll("p,h3"))
      .find((t) => /Escolha.*sabor/i.test(t)) || "";
    const limits = this.parseLimitText(`${instruction} ${counter}`, true, fallbackMax);

    const group = options.length ? [{
      nameComplement: "Sabores",
      typeComplement: limits.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
      minQtd: 1,
      maxQtd: Math.max(1, limits.max),
      required: "Obrigatório",
      calculoComplementos: this.calculationFromText(text, limits.max > 1 ? "Media" : "Soma"),
      options
    }] : [];

    return {
      title: item.title,
      price: "0",
      imgSrc: item.image,
      descricao: item.description,
      complementsDict: group
    };
  }

  parseStandardModal(modal, item) {
    const modalText = this.text(modal);
    const images = Array.from(modal.querySelectorAll("img"));
    const image = images.find((img) => {
      const src = img.currentSrc || img.src || "";
      return /cdn\.neemo\.com\.br\/uploads\/(?:item|pizza_sabor)\//i.test(src);
    });

    let title = item.title;
    const heading = this.uniqueTexts(modal.querySelectorAll("h1,h2,h3,h4,h5"))
      .find((t) => t === item.title) || "";
    if (heading) title = heading;

    let description = item.description || "";
    const paragraphs = this.uniqueTexts(modal.querySelectorAll("p"))
      .filter((t) => t !== title)
      .filter((t) => !/R\$\s*[\d.,]+/.test(t))
      .filter((t) => !/^Escolha\b/i.test(t))
      .filter((t) => !/^Importante:/i.test(t));
    if (paragraphs.length) {
      const best = paragraphs.find((t) => t.length >= 15 && t.length <= 1000);
      if (best) description = best;
    }

    let price = item.price;
    if (!price || price === "0") {
      const modalPrice = this.price(modalText);
      if (modalPrice && !/A partir de/i.test(modalText)) price = modalPrice;
    }

    const groups = this.parseGenericComplements(modal, title);

    return {
      title,
      price: price || "0",
      imgSrc: image?.currentSrc || image?.src || item.image || "",
      descricao: description,
      complementsDict: groups
    };
  }

  async enrichItem(item) {
    const modal = await this.openItem(item);
    if (!modal) {
      return {
        title: item.title,
        price: item.price || "0",
        imgSrc: item.image || "",
        descricao: item.description || "",
        complementsDict: []
      };
    }

    let product;
    try {
      product = item.kind === "pizza"
        ? this.parsePizzaModal(modal, item)
        : this.parseStandardModal(modal, item);
    } catch (err) {
      console.warn("Hermes/Neemo: falha ao interpretar modal", item.key, err);
      product = {
        title: item.title,
        price: item.price || "0",
        imgSrc: item.image || "",
        descricao: item.description || "",
        complementsDict: []
      };
    }

    await this.closeAnyModal();
    await this.sleep(80);
    return product;
  }


  getStoreSlug() {
    const parts = String(location.pathname || "")
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean);
    return parts[0] || "";
  }

  async fetchApiCatalog() {
    const slug = this.getStoreSlug();
    if (!slug) throw new Error("Não foi possível identificar o slug da loja Neemo.");

    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      try {
        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage(
            { type: "HERMES_NEEMO_MENU", slug },
            (payload) => {
              const err = chrome.runtime.lastError;
              if (err) reject(new Error(err.message));
              else resolve(payload);
            }
          );
        });
        if (response?.ok && response.menu?.data?.categories) {
          // A 0.8.24 podia receber /menu normalmente e /menu_settings nulo em
          // uma falha transitória. Não devolvemos silenciosamente a resposta
          // incompleta: isso faria pizzas de vários sabores cair em "Soma".
          if (response.menuSettings) return response;
          console.warn("Hermes/Neemo: /menu veio sem /menu_settings; tentando recuperar as configurações novamente.");
        } else if (response?.error) {
          throw new Error(response.error);
        }
      } catch (err) {
        console.warn("Hermes/Neemo: service worker não conseguiu obter a API; tentando fetch direto.", err);
      }
    }

    const base = `https://ecommerce-api.prod.neemo.com.br/api/ecommerce/v1/merchants/${encodeURIComponent(slug)}`;
    const fetchJson = async (url, required = false, attempts = 2) => {
      let lastError = null;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const response = await fetch(url, {
            headers: { accept: "application/json" },
            cache: "no-store"
          });
          if (!response.ok) {
            lastError = new Error(`${url.endsWith("/menu") ? "API Neemo /menu" : "API Neemo /menu_settings"} respondeu HTTP ${response.status}.`);
          } else {
            return await response.json();
          }
        } catch (err) {
          lastError = err;
        }
        if (attempt < attempts) await this.sleep(180 * attempt);
      }
      if (required) throw lastError || new Error("Falha ao consultar a API Neemo.");
      console.warn("Hermes/Neemo: não foi possível carregar menu_settings após novas tentativas.", lastError);
      return null;
    };

    const [menu, menuSettings] = await Promise.all([
      fetchJson(`${base}/menu`, true, 2),
      fetchJson(`${base}/menu_settings`, false, 3)
    ]);
    return { ok: true, menu, menuSettings };
  }

  imageOriginal(image) {
    return String(image?.original || image?.large || image?.medium || image?.small || "").trim();
  }

  apiChannelEnabled(entity) {
    const channels = Array.isArray(entity?.available_sales_channels) ? entity.available_sales_channels : [];
    return channels.length === 0 || channels.includes("ECOMMERCE");
  }

  apiItemPrice(item) {
    const prices = Array.isArray(item?.prices) ? item.prices : [];
    for (const priceRow of prices) {
      if (priceRow?.enabled === false) continue;
      for (const modalityName of ["delivery", "store"]) {
        const modality = priceRow?.[modalityName];
        if (!modality?.enabled) continue;
        const base = Number(modality.value ?? priceRow.value ?? 0) || 0;
        const promoEnabled = Boolean(modality.enabled_promotion);
        const promo = promoEnabled ? (Number(modality.promotion_value) || 0) : 0;
        return {
          base,
          promo: promo > 0 && promo < base ? promo : 0,
          modality: modalityName
        };
      }
    }
    return null;
  }

  apiItemVisible(item) {
    if (!item || item.enabled === false || item.show_on_menu === false) return false;
    if (!this.apiChannelEnabled(item)) return false;
    return Boolean(this.apiItemPrice(item));
  }

  isInformationalZeroItem(category, item, priceInfo) {
    const noComplements = !Array.isArray(item?.complement_categories) || item.complement_categories.length === 0;
    const zeroPrice = !priceInfo || (Number(priceInfo.base || 0) === 0 && Number(priceInfo.promo || 0) === 0);
    if (!noComplements || !zeroPrice) return false;

    const categoryTitle = String(category?.title || "").trim();
    const itemTitle = String(item?.title || "").trim();
    return (
      /^sobre\b/i.test(categoryTitle) ||
      /^(?:entenda|saiba mais|informa[cç][aã]o|informa[cç][oõ]es|como funciona)\b/i.test(itemTitle)
    );
  }

  rememberApiInformationalItems(menuPayload) {
    const root = menuPayload?.data || menuPayload || {};
    const categories = Array.isArray(root.categories) ? root.categories : [];
    const ids = new Set();

    for (const category of categories) {
      for (const item of Array.isArray(category?.items) ? category.items : []) {
        const priceInfo = this.apiItemPrice(item);
        if (this.isInformationalZeroItem(category, item, priceInfo) && item?.id !== undefined && item?.id !== null) {
          ids.add(String(item.id));
        }
      }
    }

    this._apiInformationalItemIds = ids;
    return ids;
  }

  numericPrice(value) {
    const raw = String(value ?? "").trim().replace(/\s+/g, "");
    if (!raw) return 0;
    const normalized = raw.includes(",")
      ? raw.replace(/\./g, "").replace(",", ".")
      : raw;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : 0;
  }

  isInformationalDomProduct(item, product) {
    if (!item || item.kind !== "item" || !product) return false;

    const groups = Array.isArray(product.complementsDict) ? product.complementsDict : [];
    if (groups.length > 0) return false;

    const productPrice = this.numericPrice(product.price);
    const displayedPrice = this.numericPrice(item.displayedPrice || item.price);
    if (productPrice !== 0 || displayedPrice !== 0) return false;

    // Quando /menu respondeu, mesmo que /menu_settings tenha falhado e o Hermes
    // tenha precisado cair para o DOM, usamos o ID estrutural da API para evitar
    // reimportar cards editoriais como produtos gratuitos.
    if (this._apiInformationalItemIds.has(String(item.id || ""))) return true;

    const categoryTitle = String(item.category || "").trim();
    const itemTitle = String(product.title || item.title || "").trim();
    const description = String(product.descricao || item.description || "").trim();
    const informationalLabel = (
      /^(?:sobre|informa[cç][aã]o|informa[cç][oõ]es|conhe[cç]a|saiba mais)\b/i.test(categoryTitle) ||
      /^(?:entenda|saiba mais|informa[cç][aã]o|informa[cç][oõ]es|como funciona|conhe[cç]a)\b/i.test(itemTitle)
    );

    // Heurística secundária para layouts onde a API não pôde ser lida: exige ao
    // mesmo tempo preço zero, ausência total de complementos e forte sinal
    // editorial. Isso preserva pizzas/tamanhos de R$ 0,00, pois são kind=pizza e
    // possuem o grupo Sabores.
    return informationalLabel && description.length >= 20;
  }

  apiComplementGroups(groups) {
    const source = Array.isArray(groups) ? groups : [];
    return source
      .filter((group) => group && group.enabled !== false)
      .map((group) => {
        const options = (Array.isArray(group.complements) ? group.complements : [])
          .filter((option) => option && option.enabled !== false)
          .map((option) => ({
            optionTitle: String(option.title || "").trim(),
            optionPrice: Number(option.price || 0),
            optionDescription: String(option.description || "").trim(),
            optionImg: this.imageOriginal(option.image)
          }))
          .filter((option) => option.optionTitle);

        const min = Math.max(0, Number(group.minimum_choice || 0) || 0);
        let max = Math.max(0, Number(group.maximum_choice || 0) || 0);
        if (!max) max = group.choose_more_than_one ? Math.max(1, options.length) : 1;

        return {
          nameComplement: String(group.title || "Complemento").trim(),
          typeComplement: max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
          minQtd: min,
          maxQtd: Math.max(1, max),
          required: min > 0 ? "Obrigatório" : "",
          calculoComplementos: "Soma",
          options
        };
      })
      .filter((group) => group.nameComplement && group.options.length);
  }

  apiPizzaVisible(pizza) {
    if (!pizza || pizza.enabled === false) return false;
    const lower = pizza.lower_price || {};
    return Number(lower.delivery || 0) > 0 || Number(lower.store || 0) > 0;
  }

  pizzaMaxFlavors(pizza) {
    const allowed = pizza?.quantity_of_flavors_allowed || {};
    if (allowed.four) return 4;
    if (allowed.three) return 3;
    if (allowed.two) return 2;
    return 1;
  }

  booleanSetting(value) {
    if (value === true || value === 1) return true;
    if (value === false || value === 0) return false;
    const text = String(value ?? "").trim().toLowerCase();
    if (["true", "1", "sim", "yes"].includes(text)) return true;
    if (["false", "0", "nao", "não", "no"].includes(text)) return false;
    return null;
  }

  findPizzaSettings(payload) {
    const visited = new Set();
    const queue = [payload];
    let inspected = 0;

    while (queue.length && inspected < 80) {
      const value = queue.shift();
      if (!value || typeof value !== "object" || visited.has(value)) continue;
      visited.add(value);
      inspected += 1;

      if (
        Object.prototype.hasOwnProperty.call(value, "charge_highest_value") ||
        Object.prototype.hasOwnProperty.call(value, "complement_charge_average_value")
      ) {
        return value;
      }

      if (value.pizza_settings && typeof value.pizza_settings === "object") {
        queue.unshift(value.pizza_settings);
      }
      for (const nested of Object.values(value)) {
        if (nested && typeof nested === "object") queue.push(nested);
      }
    }
    return null;
  }

  pizzaCalculation(menuSettings, maxFlavors) {
    if (maxFlavors <= 1) return "Soma";

    const settings = this.findPizzaSettings(menuSettings);
    const chargeHighest = this.booleanSetting(settings?.charge_highest_value);
    const chargeAverage = this.booleanSetting(settings?.complement_charge_average_value);

    if (chargeHighest === true) return "Mais cara";
    if (chargeAverage === true) return "Media";
    if (chargeHighest === false && chargeAverage === false) return "Soma";

    // Não inventa a regra quando /menu_settings estiver ausente. Para a API
    // Neemo, configuração de cobrança é necessária para pizzas multi-sabor.
    // A exceção faz o fluxo API cair no fallback DOM, que lê o aviso exibido
    // no próprio modal (média/mais cara/soma) em vez de exportar valor errado.
    throw new Error("Neemo: menu_settings sem regra de cobrança para pizza de múltiplos sabores.");
  }

  apiPizzaProduct(pizza, menuSettings) {
    const maxFlavors = this.pizzaMaxFlavors(pizza);
    const flavorRows = Array.isArray(pizza?.flavors_and_prices) ? pizza.flavors_and_prices : [];
    const options = [];
    const seen = new Set();

    for (const row of flavorRows) {
      const flavor = row?.flavor;
      if (!flavor || flavor.enabled === false || !this.apiChannelEnabled(flavor)) continue;
      const title = String(flavor.title || "").trim();
      if (!title || seen.has(title)) continue;
      seen.add(title);
      options.push({
        optionTitle: title,
        optionPrice: Number(row?.price?.price || 0),
        optionDescription: String(flavor.description || "").trim(),
        optionImg: this.imageOriginal(flavor.photo || flavor.image)
      });
    }

    if (!options.length) return null;
    const firstImage = options.find((option) => option.optionImg)?.optionImg || "";
    const description = maxFlavors > 1 ? `Escolha até ${maxFlavors} sabores` : "Escolha 1 sabor";

    return {
      title: String(pizza.title || "").trim(),
      price: 0,
      imgSrc: firstImage,
      descricao: description,
      complementsDict: [{
        nameComplement: "Sabores",
        typeComplement: maxFlavors <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
        minQtd: 1,
        maxQtd: maxFlavors,
        required: "Obrigatório",
        calculoComplementos: this.pizzaCalculation(menuSettings, maxFlavors),
        options
      }]
    };
  }

  buildFromApi(menuPayload, menuSettingsPayload) {
    const categories = menuPayload?.data?.categories;
    if (!Array.isArray(categories)) return [];

    const output = [];
    const ordered = [...categories].sort((a, b) =>
      (Number(a?.order || 0) - Number(b?.order || 0)) ||
      (Number(a?.id || 0) - Number(b?.id || 0))
    );

    for (const category of ordered) {
      if (!category || category.enabled === false) continue;
      const products = [];

      for (const item of Array.isArray(category.items) ? category.items : []) {
        if (!this.apiItemVisible(item)) continue;
        const priceInfo = this.apiItemPrice(item);
        if (this.isInformationalZeroItem(category, item, priceInfo)) {
          console.log(`Hermes/Neemo API: ignorando card informativo sem preço: ${item.title || item.id}`);
          continue;
        }

        products.push({
          title: String(item.title || "").trim(),
          price: Number(priceInfo?.base || 0),
          promoPrice: Number(priceInfo?.promo || 0) || "",
          imgSrc: this.imageOriginal(item.image),
          descricao: String(item.description || "").trim(),
          complementsDict: this.apiComplementGroups(item.complement_categories),
          __order: Number(item.order || 0)
        });
      }

      for (const pizza of Array.isArray(category.pizzas) ? category.pizzas : []) {
        if (!this.apiPizzaVisible(pizza)) continue;
        const product = this.apiPizzaProduct(pizza, menuSettingsPayload);
        if (product?.title) products.push({ ...product, __order: Number(pizza.order || 0) });
      }

      if (products.length) {
        products.sort((a, b) => (Number(a.__order || 0) - Number(b.__order || 0)) || a.title.localeCompare(b.title));
        for (const product of products) delete product.__order;
        output.push({
          categoryName: String(category.title || "Sem categoria").trim(),
          productsCategory: products,
          __order: Number(category.order || 0)
        });
      }
    }

    output.sort((a, b) => (Number(a.__order || 0) - Number(b.__order || 0)) || a.categoryName.localeCompare(b.categoryName));
    for (const category of output) delete category.__order;
    return output;
  }

  async clickProductCards() {
    this.titleRestaurant = String(document.title || "Neemo").replace(/\s*\|\s*Neemo\s*$/i, "").trim();
    console.log("Hermes/Neemo: iniciando extração independente do status aberto/fechado...");

    let api = null;
    try {
      api = await this.fetchApiCatalog();
      this.rememberApiInformationalItems(api?.menu);
      const apiData = this.buildFromApi(api?.menu, api?.menuSettings);
      if (apiData.length) {
        this.scrapedData = apiData;
        const totalProducts = apiData.reduce((sum, category) => sum + (category.productsCategory?.length || 0), 0);
        console.log(`Hermes/Neemo API: finalizado com ${apiData.length} categorias e ${totalProducts} produtos/tamanhos.`);
        return;
      }
      console.warn("Hermes/Neemo API: resposta válida, mas sem produtos ecommerce. Ativando fallback pelo DOM.");
    } catch (err) {
      console.warn("Hermes/Neemo API: falhou; ativando fallback pelo DOM.", err);
    }

    await this.waitForMenu();
    const items = await this.discoverCatalog();
    console.log(`Hermes/Neemo DOM fallback: ${items.length} cards/tamanhos descobertos.`);

    const byCategory = new Map();
    const categoryOrder = [];

    for (let i = 0; i < items.length; i += 1) {
      if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
      const item = items[i];
      const category = item.category || "Sem categoria";
      if (!byCategory.has(category)) {
        byCategory.set(category, []);
        categoryOrder.push(category);
      }

      console.log(`Hermes/Neemo DOM: [${i + 1}/${items.length}] ${category} > ${item.title}`);
      const product = await this.enrichItem(item);
      if (this.isInformationalDomProduct(item, product)) {
        console.log(`Hermes/Neemo DOM: ignorando card informativo sem preço: ${product?.title || item.title || item.id}`);
        continue;
      }
      if (product?.title) byCategory.get(category).push(product);
    }

    this.scrapedData = categoryOrder
      .map((categoryName) => ({ categoryName, productsCategory: byCategory.get(categoryName) || [] }))
      .filter((cat) => cat.productsCategory.length > 0);

    try {
      window.scrollTo({ top: this._initialScrollY, behavior: "auto" });
    } catch (_) {}

    console.log(`Hermes/Neemo DOM fallback: finalizado com ${this.scrapedData.length} categorias.`);
  }
}

window.scrapyNeemo = typeof scrapyNeemo !== "undefined" ? scrapyNeemo : window.scrapyNeemo;
