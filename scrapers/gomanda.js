(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const PLATFORM = "gomanda";
  const Utils = window.CardapioExt.Utils;
  const PRODUCT_IMG_RE = /\/produto\/(?:thumb\/)?/i;
  const UI_TEXT_RE = /^(?:card[aá]pio|menu|in[ií]cio|buscar|pesquisar|carrinho|meus pedidos|pedidos|entrar|cadastre-se|voltar|adicionar|comprar|finalizar|continuar|fechar|quantidade)$/i;
  const ACTION_TEXT_RE = /^(?:voltar|fechar|continuar|finalizar|adicionar(?: ao carrinho)?|avan[cç]ar(?:\s+arrow_forward)?|arrow_forward|arrow_back|home|comprar|cancelar|menos|mais|add|remove|remover|observa[cç][aã]o|quantidade|\+|-|×|✕)$/i;

  function clean(value) {
    const raw = value == null ? "" : String(value);
    return Utils?.limparSeguro ? Utils.limparSeguro(raw) : raw.replace(/\s+/g, " ").trim();
  }

  function normalizeText(value) {
    return clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  const MATERIAL_ICON_NAMES_RE = /^(?:search|arrow_forward|arrow_back|zoom_in|home|add|remove|close|check|check_box|indeterminate_check_box|keyboard_arrow_right|keyboard_arrow_left)$/i;

  function textWithoutMaterialIcons(el) {
    if (!el) return "";
    try {
      const clone = el.cloneNode(true);
      for (const icon of clone.querySelectorAll(".material-icons,.material-icons-outlined,.material-symbols-outlined,.material-symbols-rounded,.q-icon")) {
        if (MATERIAL_ICON_NAMES_RE.test(clean(icon.textContent || ""))) icon.remove();
      }
      return clean(clone.textContent || "");
    } catch (_) {
      return clean(el.textContent || "");
    }
  }

  function stripMaterialIconTokens(value) {
    return clean(value)
      .replace(/\b(?:search|arrow_forward|arrow_back|zoom_in|home|add|remove|close|check|check_box|indeterminate_check_box|keyboard_arrow_right|keyboard_arrow_left)\b/gi, " ")
      // Quasar pode concatenar o texto do <i class=material-icons> ao label,
      // por exemplo "Saboressearch". Remove somente tokens conhecidos no fim.
      .replace(/(?:search|arrow_forward|arrow_back|zoom_in|keyboard_arrow_right|keyboard_arrow_left)$/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function sleep(ms) {
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise((resolve, reject) => {
      if (window.__CARDAPIO_STOP__) return reject(new Error("Extração Gomanda cancelada."));
      setTimeout(() => window.__CARDAPIO_STOP__ ? reject(new Error("Extração Gomanda cancelada.")) : resolve(), ms);
    });
  }

  function stopCheck() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração Gomanda cancelada.");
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

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || 1) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  }

  function parseMoneyNumber(text) {
    const s = clean(text).replace(/\u00a0/g, " ");
    const matches = [...s.matchAll(/(?:R\$\s*)?(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+[.,]\d{2})(?!\d)/gi)];
    if (!matches.length) return null;
    const raw = matches[matches.length - 1][1];
    const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }

  function money(value) {
    if (value == null || value === "") return "";
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "";
  }

  function absoluteUrl(value) {
    const raw = clean(value);
    if (!raw || /^(?:data|blob):/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; } catch (_) { return raw; }
  }

  function imageUrl(img) {
    if (!img) return "";
    return absoluteUrl(img.currentSrc || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("src") || "");
  }

  function backgroundImageUrl(el) {
    if (!el) return "";
    let value = "";
    try { value = el.style?.backgroundImage || getComputedStyle(el).backgroundImage || ""; } catch (_) {}
    const match = String(value).match(/url\([\"']?([^\"')]+)[\"']?\)/i);
    return match ? absoluteUrl(match[1]) : "";
  }

  function isProductImage(img) {
    const url = imageUrl(img);
    if (!url || !PRODUCT_IMG_RE.test(url)) return false;
    return !/\/(?:logo|icone|icon|avatar)\b/i.test(url);
  }

  function bestImage(root) {
    if (!root) return "";
    const product = [...root.querySelectorAll("img")].find(isProductImage);
    if (product) return imageUrl(product);
    for (const el of root.querySelectorAll(".q-img__image,[style*='background-image']")) {
      const url = backgroundImageUrl(el);
      if (!url) continue;
      if (/\/(?:logo|icone|icon|avatar)\b/i.test(url)) continue;
      if (/\/(?:produto|produto-opcionalbase)\//i.test(url)) return url;
    }
    for (const img of root.querySelectorAll("img")) {
      const url = imageUrl(img);
      if (!url) continue;
      const alt = normalizeText(img.alt || "");
      if (/logo|icone|icon|avatar|whatsapp/.test(alt + " " + normalizeText(url))) continue;
      return url;
    }
    for (const el of root.querySelectorAll("[style*='background-image']")) {
      const url = backgroundImageUrl(el);
      if (url && !/logo|icone|icon|avatar|whatsapp/i.test(normalizeText(url))) return url;
    }
    return "";
  }

  function productIdentityFromImage(url) {
    const raw = clean(url);
    const id = raw.match(/_(\d+)-\d+\.(?:webp|png|jpe?g)(?:\?|$)/i)?.[1] || raw.match(/\/produto\/(?:thumb\/)?[^?#]*?(\d{3,})(?:[-_.]|\?|$)/i)?.[1] || "";
    return id ? `id:${id}` : `img:${raw.split("?")[0]}`;
  }

  function platformDetected() {
    const host = location.hostname.toLowerCase();
    const html = (document.documentElement?.innerHTML || "").slice(0, 350000).toLowerCase();
    const desc = normalizeText(document.querySelector('meta[name="description"]')?.content || "");
    return host === "gomanda.app" || host.endsWith(".gomanda.app") ||
      host === "dinapoli.app.br" || host.endsWith(".dinapoli.app.br") ||
      desc.includes("gomanda") || html.includes("filialdigital") || html.includes("gomanda");
  }

  function filename() {
    const path = location.pathname.split("/").filter(Boolean);
    const title = clean(document.title).replace(/\s*[-–—|]\s*Gomanda.*$/i, "");
    const base = path[0] || title || location.hostname.split(".")[0] || "cardapio";
    return `catalogo_gomanda_${base}`
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
  }

  async function waitFor(predicate, timeout = 6000, interval = 120) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      stopCheck();
      try {
        const value = predicate();
        if (value) return value;
      } catch (_) {}
      await sleep(interval);
    }
    return null;
  }

  function scrollRoots() {
    const roots = [];
    const add = (el) => {
      if (!el || roots.includes(el)) return;
      if (el === document.scrollingElement || el === document.documentElement || el === document.body) {
        roots.push(document.scrollingElement || document.documentElement);
        return;
      }
      if (!(el instanceof Element) || !isVisible(el)) return;
      const style = getComputedStyle(el);
      if (!/(auto|scroll)/i.test(style.overflowY || "")) return;
      if (el.scrollHeight <= el.clientHeight + 120) return;
      roots.push(el);
    };
    add(document.scrollingElement || document.documentElement);
    for (const el of document.querySelectorAll("main,section,div")) add(el);
    return roots.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight)).slice(0, 4);
  }

  function rootPosition(root) {
    return root === document.scrollingElement || root === document.documentElement || root === document.body ? window.scrollY : root.scrollTop;
  }

  function rootViewport(root) {
    return root === document.scrollingElement || root === document.documentElement || root === document.body ? innerHeight : root.clientHeight;
  }

  function rootHeight(root) {
    return root === document.scrollingElement || root === document.documentElement || root === document.body ? document.documentElement.scrollHeight : root.scrollHeight;
  }

  function setRootPosition(root, top) {
    if (root === document.scrollingElement || root === document.documentElement || root === document.body) window.scrollTo({ top, behavior: "auto" });
    else root.scrollTop = top;
  }

  function currentProductImageCount() {
    return [...document.querySelectorAll("img")].filter(isProductImage).length;
  }

  async function sweepScrollRoot(root) {
    const initial = rootPosition(root);
    setRootPosition(root, 0);
    await sleep(100);
    let lastMax = -1;
    let stableBottom = 0;
    let rounds = 0;

    while (rounds < 80 && stableBottom < 3) {
      stopCheck();
      const viewport = Math.max(280, rootViewport(root));
      const max = Math.max(0, rootHeight(root) - viewport);
      const current = rootPosition(root);
      const next = Math.min(max, current + Math.max(220, Math.floor(viewport * 0.72)));
      setRootPosition(root, next);
      await sleep(125);
      rounds += 1;
      const refreshedMax = Math.max(0, rootHeight(root) - Math.max(280, rootViewport(root)));
      if (next >= refreshedMax - 4 && refreshedMax === lastMax) stableBottom += 1;
      else if (next >= refreshedMax - 4) stableBottom += 1;
      else stableBottom = 0;
      lastMax = refreshedMax;
    }

    setRootPosition(root, initial);
    await sleep(100);
  }

  async function loadCatalog() {
    notify("Gomanda: varrendo todas as áreas do cardápio...");
    const roots = scrollRoots();
    let previousCount = currentProductImageCount();
    let stablePasses = 0;

    for (let pass = 0; pass < 3 && stablePasses < 2; pass += 1) {
      for (const root of roots) await sweepScrollRoot(root);
      const count = currentProductImageCount();
      if (count <= previousCount) stablePasses += 1;
      else stablePasses = 0;
      previousCount = Math.max(previousCount, count);
    }
  }

  function directTextLines(root) {
    if (!root) return [];
    const raw = String(root.innerText || root.textContent || "");
    return raw.split(/\n+/).map(clean).filter(Boolean);
  }

  function productImageCount(root) {
    if (!root) return 0;
    return [...root.querySelectorAll("img")].filter(isProductImage).length;
  }

  function validNameText(text) {
    const value = clean(text);
    if (!value || value.length < 2 || value.length > 160) return false;
    if (/R\$/.test(value) || UI_TEXT_RE.test(value)) return false;
    if (/^(?:a partir de|por apenas|indispon[ií]vel|esgotado|novo|promo[cç][aã]o)$/i.test(value)) return false;
    return true;
  }

  function candidateName(root) {
    if (!root) return "";
    const selectors = [
      "[class*='produto-nome' i]", "[class*='product-name' i]", "[class*='item-name' i]",
      "[class*='nome-produto' i]", "[class*='titulo-produto' i]", "[class*='title' i]",
      "h1", "h2", "h3", "h4", "h5", "strong", "b"
    ];
    const candidates = [];
    for (const sel of selectors) {
      for (const el of root.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        if (el !== root && productImageCount(el) > 0) continue;
        const text = clean(el.textContent || "");
        if (!validNameText(text)) continue;
        const cls = normalizeText(`${el.className || ""} ${el.id || ""}`);
        let score = 0;
        if (/produto|product|item/.test(cls)) score += 8;
        if (/nome|name|titulo|title/.test(cls)) score += 5;
        if (/^h[1-5]$/i.test(el.tagName)) score += 3;
        if (text.length <= 80) score += 2;
        candidates.push({ text, score, el });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    if (candidates[0]) return candidates[0].text;

    const lines = directTextLines(root);
    return lines.find(validNameText) || "";
  }

  function gomandaHeaderDescription(root, name) {
    if (!root) return "";
    const scopes = [];
    const add = (el) => { if (el && !scopes.includes(el)) scopes.push(el); };

    // Inclui o próprio card/raiz: na listagem Gomanda o cabeçalho do produto
    // pode ser o próprio .q-item, não necessariamente um #produto/.produto.
    add(root);
    if (root.matches?.("#produto,.produto,.resumo")) add(root);
    add(root.querySelector?.("#produto"));
    add(root.querySelector?.(".resumo"));
    for (const el of root.querySelectorAll?.(".q-page-container.produto,.produto") || []) add(el);

    const wanted = normalizeText(name);
    let fallback = "";
    for (const scope of scopes) {
      const mains = [];
      if (scope.matches?.(".q-item__section--main")) mains.push(scope);
      for (const el of scope.querySelectorAll?.(".q-list > .q-item .q-item__section--main, .q-item.q-item--dense .q-item__section--main, :scope > .q-item__section--main") || []) {
        if (!mains.includes(el)) mains.push(el);
      }
      for (const main of mains) {
        const labels = [...main.querySelectorAll(":scope > .q-item__label")].map(el => clean(el.textContent || "")).filter(Boolean);
        if (!labels.length) continue;
        const headerName = clean(main.querySelector(":scope > .q-item__label strong")?.textContent || labels[0] || "");
        const normalizedHeader = normalizeText(headerName);

        // Se sabemos o nome do produto, NUNCA aceita descrição de outro item
        // materializado na mesma tela (sabor escolhido, Broto Kids, bebida etc.).
        if (wanted && normalizedHeader !== wanted) continue;

        const desc = labels.find(text => {
          const normalized = normalizeText(text);
          return normalized && normalized !== normalizedHeader && !/R\$/.test(text) && !UI_TEXT_RE.test(text) && text.length >= 3 && text.length <= 700;
        });
        if (!desc) continue;
        if (wanted) return desc;
        if (!fallback) fallback = desc;
      }
    }
    return wanted ? "" : fallback;
  }

  function candidateDescription(root, name, strictProduct = false) {
    const nativeDescription = gomandaHeaderDescription(root, name);
    if (nativeDescription) return nativeDescription;
    // Estrutura nativa Gomanda/Quasar: nome e descrição são labels irmãos no
    // cabeçalho do produto, sem classe "descricao".
    const productRoots = [];
    if (root?.matches?.("#produto,.produto")) productRoots.push(root);
    for (const el of root?.querySelectorAll?.("#produto,.q-page-container.produto,.produto") || []) productRoots.push(el);
    for (const productRoot of productRoots) {
      const mains = productRoot.querySelectorAll(".q-list > .q-item .q-item__section--main, .resumo .q-item .q-item__section--main");
      for (const main of mains) {
        const labels = [...main.querySelectorAll(":scope > .q-item__label")].map(el => clean(el.textContent || "")).filter(Boolean);
        if (!labels.some(text => normalizeText(text) === normalizeText(name))) continue;
        const desc = labels.find(text => text !== name && !/R\$/.test(text) && !UI_TEXT_RE.test(text) && text.length >= 3 && text.length <= 700);
        if (desc) return desc;
      }
    }

    // Em modo estrito, não usa seletores genéricos. Eles podem apontar para a
    // descrição de um sabor/opção que o Hermes selecionou só para avançar.
    if (strictProduct) return "";

    const selectors = ["[class*='descricao' i]", "[class*='description' i]", "[class*='detalhe' i]", "p"];
    for (const sel of selectors) {
      for (const el of root.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        const text = clean(el.textContent || "");
        if (text && text !== name && !/R\$/.test(text) && text.length >= 3 && text.length <= 700 && !UI_TEXT_RE.test(text)) return text;
      }
    }
    return "";
  }

  function productCardFromImage(img) {
    let cur = img;
    let best = null;
    let bestScore = -999;
    for (let depth = 0; cur && cur !== document.body && depth < 9; depth += 1, cur = cur.parentElement) {
      if (!(cur instanceof Element) || !isVisible(cur)) continue;
      const images = productImageCount(cur);
      if (images > 1) break;
      const text = clean(cur.innerText || cur.textContent || "");
      const price = parseMoneyNumber(text);
      const name = candidateName(cur);
      if (!name || price == null) continue;
      let score = 0;
      const cls = normalizeText(`${cur.className || ""} ${cur.id || ""}`);
      if (/produto|product|item|card/.test(cls)) score += 7;
      if (images === 1) score += 5;
      if (cur.matches("a,button,[role='button'],[onclick]") || cur.querySelector("a,button,[role='button'],[onclick]")) score += 2;
      if (text.length <= 450) score += 3;
      if (cur.querySelectorAll("*").length <= 40) score += 2;
      score -= depth * 0.15;
      if (score > bestScore) {
        best = cur;
        bestScore = score;
      }
    }
    return best;
  }

  function fallbackPriceCards() {
    const priceSeeds = [...document.querySelectorAll("body *")]
      .filter(el => isVisible(el) && /R\$\s*\d/i.test(el.textContent || "") && el.children.length <= 6);
    const cards = [];
    for (const seed of priceSeeds) {
      let cur = seed;
      for (let depth = 0; cur && cur !== document.body && depth < 6; depth += 1, cur = cur.parentElement) {
        if (!isVisible(cur)) continue;
        const text = clean(cur.innerText || "");
        if (text.length > 650) break;
        const name = candidateName(cur);
        if (!name || parseMoneyNumber(text) == null) continue;
        const cls = normalizeText(`${cur.className || ""} ${cur.id || ""}`);
        if (/produto|product|item|card/.test(cls) || cur.matches("a,button,[role='button']")) {
          cards.push(cur);
          break;
        }
      }
    }
    return cards;
  }

  function categoryCandidateText(el) {
    if (!el || !isVisible(el)) return "";
    const text = clean(el.textContent || "");
    if (!text || text.length > 100 || /R\$/.test(text) || UI_TEXT_RE.test(text)) return "";
    if (/^(?:ver mais|mostrar mais|todos|todas|destaques?|promo[cç][oõ]es?)$/i.test(text) && !/^promo/i.test(text)) return "";
    return text;
  }

  function collectCategoryHeadings(productCards) {
    const cardSet = new Set(productCards);
    const insideProduct = (el) => productCards.some(card => card === el || card.contains(el));
    const raw = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[class*='categoria' i],[class*='category' i],[class*='secao' i],[class*='section-title' i],[data-category]")];
    const list = [];
    const seen = new Set();
    for (const el of raw) {
      if (!isVisible(el) || insideProduct(el)) continue;
      if (el.closest("nav,header,[role='navigation']")) continue;
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.position === "sticky") continue;
      const text = categoryCandidateText(el);
      if (!text) continue;
      const key = `${normalizeText(text)}::${Math.round(el.getBoundingClientRect().top + window.scrollY)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ el, text });
    }
    return list;
  }

  function localSectionTitle(card) {
    let node = card;
    for (let depth = 0; node && node !== document.body && depth < 7; depth += 1, node = node.parentElement) {
      let sibling = node.previousElementSibling;
      let checked = 0;
      while (sibling && checked < 4) {
        checked += 1;
        if (productImageCount(sibling) > 0) break;
        const direct = [...sibling.querySelectorAll(":scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > h6,:scope > [class*='titulo' i],:scope > [class*='title' i],:scope > [class*='categoria' i],:scope > [class*='category' i]")]
          .map(categoryCandidateText).find(Boolean);
        const own = categoryCandidateText(sibling);
        const text = direct || own;
        if (text) return text;
        sibling = sibling.previousElementSibling;
      }

      const ownTitle = [...node.querySelectorAll(":scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > h6,:scope > [class*='categoria' i],:scope > [class*='category' i]")]
        .filter(el => !card.contains(el))
        .map(categoryCandidateText).find(Boolean);
      if (ownTitle) return ownTitle;
    }
    return "";
  }

  function precedingCategory(card, headings) {
    const local = localSectionTitle(card);
    if (local && !UI_TEXT_RE.test(local)) return local;
    let best = null;
    for (const h of headings) {
      if (h.el === card || card.contains(h.el)) continue;
      const pos = h.el.compareDocumentPosition(card);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) best = h;
    }
    return best?.text || "Cardápio";
  }

  function collectProducts() {
    const imageSeeds = [...document.querySelectorAll("img")].filter(isProductImage);
    const cards = [];
    const seenCards = new Set();
    for (const img of imageSeeds) {
      const card = productCardFromImage(img);
      if (card && !seenCards.has(card)) {
        seenCards.add(card);
        cards.push(card);
      }
    }
    if (!cards.length) {
      for (const card of fallbackPriceCards()) if (!seenCards.has(card)) { seenCards.add(card); cards.push(card); }
    }

    const headings = collectCategoryHeadings(cards);
    const products = [];
    const seenIdentity = new Set();
    for (const card of cards) {
      const name = candidateName(card);
      const price = parseMoneyNumber(card.innerText || card.textContent || "");
      const image = bestImage(card);
      if (!name || price == null) continue;
      const category = precedingCategory(card, headings);
      if (normalizeText(name) === normalizeText(category)) continue;
      if (UI_TEXT_RE.test(name)) continue;
      const identity = image && PRODUCT_IMG_RE.test(image) ? productIdentityFromImage(image) : `name:${normalizeText(name)}:${money(price)}`;
      if (seenIdentity.has(identity)) continue;
      seenIdentity.add(identity);
      products.push({
        identity,
        card,
        name,
        // Só guarda uma descrição do catálogo se ela estiver no mesmo cabeçalho
        // que contém EXATAMENTE o nome deste produto. Fallbacks genéricos ficam
        // proibidos para evitar herdar descrição de sabores/opções vizinhas.
        description: candidateDescription(card, name, true),
        price,
        image,
        category: category || "Cardápio",
        order: products.length
      });
    }
    return products;
  }

  function resolveProductCard(product) {
    if (product.card?.isConnected && isVisible(product.card)) return product.card;
    if (product.image) {
      const expected = product.identity;
      for (const img of document.querySelectorAll("img")) {
        if (!isProductImage(img)) continue;
        if (productIdentityFromImage(imageUrl(img)) !== expected) continue;
        const card = productCardFromImage(img);
        if (card) return card;
      }
    }
    const normalizedName = normalizeText(product.name);
    for (const el of document.querySelectorAll("h1,h2,h3,h4,h5,strong,b,[class*='nome' i],[class*='title' i]")) {
      if (!isVisible(el) || normalizeText(el.textContent || "") !== normalizedName) continue;
      let cur = el;
      for (let depth = 0; cur && cur !== document.body && depth < 7; depth += 1, cur = cur.parentElement) {
        if (parseMoneyNumber(cur.innerText || "") != null && clean(cur.innerText || "").length < 650) return cur;
      }
    }
    return null;
  }

  function modalCandidates() {
    const selectors = [
      "[role='dialog']", ".modal.show", ".modal.in", ".modal[style*='display: block']",
      ".modal[style*='display:block']", "[class*='modal' i]", "[class*='dialog' i]",
      ".swal2-popup", ".fancybox-content", "[class*='produto-detalhe' i]", "[class*='product-detail' i]"
    ];
    const unique = new Set();
    for (const sel of selectors) for (const el of document.querySelectorAll(sel)) unique.add(el);
    return [...unique].filter(el => {
      if (!isVisible(el)) return false;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const text = clean(el.innerText || "");
      const overlayLike = style.position === "fixed" || style.position === "absolute" || rect.width > innerWidth * 0.55;
      return overlayLike && text.length >= 10;
    });
  }

  function activeModal(exclude = new Set()) {
    const list = modalCandidates().filter(el => !exclude.has(el));
    return list.sort((a, b) => (b.getBoundingClientRect().width * b.getBoundingClientRect().height) - (a.getBoundingClientRect().width * a.getBoundingClientRect().height))[0] || null;
  }

  function detailControlsCount(root) {
    if (!root) return 0;
    return root.querySelectorAll("input[type='radio'],input[type='checkbox'],select,input[type='number'],[class*='opcao' i],[class*='option' i],[class*='sabor' i],[class*='borda' i],[class*='complement' i],[class*='adicion' i]").length;
  }

  function fullPageDetailRoot(product, beforeUrl, beforeTitle) {
    const urlChanged = location.href !== beforeUrl || document.title !== beforeTitle;
    const bodyText = normalizeText(document.body?.innerText || "");
    const productMentioned = bodyText.includes(normalizeText(product.name));
    if (!urlChanged && !productMentioned) return null;

    const selectors = [
      "main", "[class*='produto-detalhe' i]", "[class*='product-detail' i]", "[class*='produto' i]",
      "[class*='detalhe' i]", "[class*='content' i]", "body"
    ];
    let best = null;
    let bestScore = -1;
    for (const sel of selectors) {
      for (const root of document.querySelectorAll(sel)) {
        if (!isVisible(root)) continue;
        const text = normalizeText(root.innerText || "");
        if (!text.includes(normalizeText(product.name))) continue;
        let score = detailControlsCount(root) * 4;
        const interactionCount = optionishInteractiveRows(root).length;
        score += Math.min(12, interactionCount);
        if (/adicionar|escolha|selecione|sabor|borda|complement|op[cç][aã]o|recheio|adicion/i.test(root.innerText || "")) score += 5;
        if (/produto/i.test(document.title || "") && productMentioned) score += 4;
        if (root.matches("main,[class*='detalhe' i],[class*='detail' i],[class*='produto' i],[class*='product' i]")) score += 4;
        const sizePenalty = Math.min(8, Math.floor(root.querySelectorAll("*").length / 150));
        score -= sizePenalty;
        if (score > bestScore) { best = root; bestScore = score; }
      }
    }
    if (urlChanged && best) return best;
    return bestScore >= 4 ? best : null;
  }

  function clickCandidates(card) {
    const list = [];
    const add = (el) => { if (el && el instanceof Element && isVisible(el) && !list.includes(el)) list.push(el); };
    const img = [...card.querySelectorAll("img")].find(isProductImage) || card.querySelector("img");
    const nameEl = [...card.querySelectorAll("h1,h2,h3,h4,h5,strong,b,[class*='nome' i],[class*='title' i]")]
      .find(el => validNameText(el.textContent || ""));
    add(img?.closest("a[href],button,[role='button'],[onclick]"));
    add(nameEl?.closest("a[href],button,[role='button'],[onclick]"));
    add(card.matches("a[href],button,[role='button'],[onclick]") ? card : null);
    for (const el of card.querySelectorAll("a[href],button,[role='button'],[onclick]")) {
      const text = normalizeText(`${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.title || ""}`);
      if (/adicionar|carrinho|comprar|mais|menos|\+|favorit|quantidade|remover/.test(text)) continue;
      add(el);
    }
    add(nameEl);
    add(img);
    add(card);
    return list;
  }

  function optionLabel(input, container) {
    const id = input?.id;
    if (id) {
      try {
        const byFor = container.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (byFor) return byFor;
      } catch (_) {}
    }
    return input?.closest("label") || input?.parentElement || null;
  }

  function groupTitle(section) {
    const selectors = [
      ":scope > h1", ":scope > h2", ":scope > h3", ":scope > h4", ":scope > h5", ":scope > h6",
      ":scope > legend", ":scope > label", ":scope > strong", ":scope > [class*='title' i]",
      ":scope > [class*='titulo' i]", ":scope > [class*='nome' i]", ":scope > [class*='label' i]"
    ];
    for (const sel of selectors) {
      const text = clean(section.querySelector(sel)?.textContent || "");
      if (text && text.length <= 160 && !/R\$/.test(text) && !UI_TEXT_RE.test(text)) return text;
    }
    const lines = directTextLines(section);
    return lines.find(line => line.length <= 140 && !/R\$/.test(line) && !UI_TEXT_RE.test(line)) || "Opções";
  }

  function normalizeOptionName(text, price) {
    let name = clean(text).replace(/\bR\$\s*-?\d{1,3}(?:\.\d{3})*,\d{2}\b/gi, " ");
    name = name.replace(/\+\s*-?\d{1,3}(?:\.\d{3})*,\d{2}\b/g, " ");
    name = name.replace(/\b(?:adicionar|remover|selecionar|escolher)\b/gi, " ");
    name = name.replace(/\s+/g, " ").trim();
    if (price === 0) name = name.replace(/\bgr[aá]tis\b/ig, "").trim();
    return name;
  }

  function inferLimits(section, optionCount, radio, repeatable) {
    const text = normalizeText(section.innerText || "");
    let min = /obrigatori|selecione|escolha/.test(text) ? 1 : 0;
    let max = radio ? 1 : Math.max(1, optionCount);
    const exact = text.match(/(?:escolha|selecione|ate|at[eé]|max(?:imo)?)[^0-9]{0,22}(\d{1,2})/i);
    if (exact) max = Math.max(1, Number(exact[1]) || max);
    const minMatch = text.match(/min(?:imo)?[^0-9]{0,12}(\d{1,2})/i);
    if (minMatch) min = Math.max(0, Number(minMatch[1]) || min);
    if (/exatamente\s+(\d{1,2})/.test(text)) {
      const n = Number(text.match(/exatamente\s+(\d{1,2})/)?.[1] || 0);
      if (n > 0) min = max = n;
    }
    if (radio) max = 1;
    if (repeatable && max < 2) max = Math.max(2, optionCount);
    if (min > max) min = max;
    return { min, max };
  }

  function candidateGroupSections(root) {
    const selectors = [
      "fieldset", "[class*='grupo' i]", "[class*='group' i]", "[class*='complement' i]", "[class*='adicion' i]",
      "[class*='opcao' i]", "[class*='option' i]", "[class*='sabor' i]", "[class*='borda' i]", "[class*='escolha' i]",
      "[class*='variacao' i]", "[class*='variant' i]", "section", "article"
    ];
    const list = [];
    const seen = new Set();
    for (const sel of selectors) {
      for (const section of root.querySelectorAll(sel)) {
        if (!isVisible(section) || seen.has(section)) continue;
        const text = clean(section.innerText || "");
        if (!text || text.length > 7000) continue;
        const native = section.querySelectorAll("input[type='radio'],input[type='checkbox'],select").length;
        const optionish = section.querySelectorAll("[class*='opcao' i],[class*='option' i],[class*='sabor' i],[class*='adicion' i],label,li").length;
        const qty = section.querySelectorAll("input[type='number'],[class*='plus' i],[class*='minus' i],[class*='quant' i]").length;
        if (native || optionish >= 2 || qty >= 2) {
          seen.add(section);
          list.push(section);
        }
      }
    }
    return list.filter(section => !list.some(other => other !== section && section.contains(other) && detailControlsCount(other) >= detailControlsCount(section) * 0.75));
  }

  function genericOptionRows(section) {
    const selectors = [
      ":scope > label", ":scope > li", ":scope > div", ":scope > article",
      "[class*='opcao' i]", "[class*='option' i]", "[class*='adicion' i]", "[class*='sabor' i]", "[class*='item' i]"
    ];
    const rows = [];
    const seen = new Set();
    for (const sel of selectors) {
      for (const row of section.querySelectorAll(sel)) {
        if (!isVisible(row) || seen.has(row)) continue;
        const text = clean(row.innerText || row.textContent || "");
        if (!text || text.length > 320) continue;
        if (row.querySelector("h1,h2,h3,h4,h5,h6") && row.querySelectorAll("[class*='option' i],[class*='opcao' i],label,li").length > 1) continue;
        if (/^(?:adicionar ao carrinho|finalizar|continuar|voltar|observa[cç][aã]o|quantidade)$/i.test(text)) continue;
        seen.add(row);
        rows.push(row);
      }
    }
    return rows;
  }

  function optionishInteractiveRows(root) {
    if (!root) return [];
    const selectors = [
      "button", "[role='button']", "[onclick]", "label", "li",
      "[class*='opcao' i]", "[class*='option' i]", "[class*='sabor' i]", "[class*='borda' i]",
      "[class*='adicion' i]", "[class*='complement' i]", "[class*='variant' i]", "[class*='variacao' i]",
      "[class*='radio' i]", "[class*='checkbox' i]", "[class*='choice' i]", "[class*='select' i]"
    ];
    const rows = [];
    const seen = new Set();
    for (const sel of selectors) {
      for (const el of root.querySelectorAll(sel)) {
        if (!isVisible(el) || seen.has(el)) continue;
        const text = clean(el.innerText || el.textContent || el.getAttribute("aria-label") || el.title || "");
        if (!text || text.length < 2 || text.length > 260) continue;
        if (ACTION_TEXT_RE.test(text) || UI_TEXT_RE.test(text)) continue;
        if (/^(?:selecione|escolha)(?:\s+uma|\s+um|\s+at[eé])?\b/i.test(text) && text.length < 70) continue;
        if (/^(?:R\$\s*)?\d+[.,]\d{2}$/.test(text)) continue;
        if (el.querySelectorAll("button,[role='button'],[onclick],label,[class*='opcao' i],[class*='option' i]").length > 3) continue;
        if (productImageCount(el) > 0 && !/sabor|borda|opcao|option|adicion|complement/i.test(normalizeText(`${el.className || ''} ${el.id || ''}`))) continue;
        seen.add(el);
        rows.push(el);
      }
    }
    return rows;
  }

  function groupHeadingCandidates(root) {
    if (!root) return [];
    const list = [];
    const seen = new Set();
    const selectors = [
      "h1", "h2", "h3", "h4", "h5", "h6", "legend", "strong",
      "[class*='title' i]", "[class*='titulo' i]", "[class*='grupo' i]", "[class*='group' i]",
      "[class*='label' i]", "[class*='cabec' i]", "[class*='header' i]"
    ];
    const keywordRe = /sabor|sabores|borda|bordas|adicion|complement|op[cç][aã]o|op[cç][oõ]es|escolh|selecione|recheio|massa|tamanho|cobertura|ingrediente|bebida/i;
    for (const sel of selectors) {
      for (const el of root.querySelectorAll(sel)) {
        if (!isVisible(el) || seen.has(el)) continue;
        const text = clean(el.innerText || el.textContent || "");
        if (!text || text.length > 180 || /R\$/.test(text)) continue;
        const cls = normalizeText(`${el.className || ""} ${el.id || ""}`);
        if (!keywordRe.test(text) && !/grupo|group|opcao|option|complement|adicion|sabor|borda/.test(cls)) continue;
        seen.add(el);
        list.push(el);
      }
    }
    return list;
  }

  function sectionForHeading(heading) {
    let cur = heading;
    let best = null;
    for (let depth = 0; cur && cur !== document.body && depth < 5; depth += 1, cur = cur.parentElement) {
      if (!(cur instanceof Element) || !isVisible(cur)) continue;
      const rows = optionishInteractiveRows(cur).filter(row => row !== heading && !heading.contains(row));
      if (rows.length >= 2) {
        best = cur;
        if (rows.length <= 30 && clean(cur.innerText || "").length <= 6000) break;
      }
    }
    return best;
  }

  function canonicalGroupName(text) {
    const raw = clean(text).replace(/\b(?:escolha|selecione)\b[^:.-]{0,60}[:.-]?/i, "").trim();
    const norm = normalizeText(text);
    if (/sabor|recheio/.test(norm)) return "Sabores";
    if (/borda/.test(norm)) return "Borda";
    if (/adicion/.test(norm)) return "Adicionais";
    if (/complement/.test(norm)) return "Complementos";
    if (/massa/.test(norm)) return "Massa";
    if (/tamanho/.test(norm)) return "Tamanho";
    if (/cobertura/.test(norm)) return "Cobertura";
    if (/bebida/.test(norm)) return "Bebida";
    return raw && raw.length <= 120 ? raw : clean(text).slice(0, 120);
  }

  function gomandaOwnedRows(section, visibleOnly = true) {
    if (!section?.querySelectorAll) return [];
    return [...section.querySelectorAll(".opcionais-item")].filter(row => {
      // Alguns upsells da Gomanda contêm outro bloco .opcionais aninhado.
      // Sem este guard, as opções do filho eram atribuídas também ao pai
      // (caso Broto Kids), duplicando o mesmo conjunto de sabores.
      if (row.closest(".opcionais") !== section) return false;
      return !visibleOnly || isVisible(row);
    });
  }

  function gomandaLimits(section) {
    const caption = clean(section?.querySelector(":scope > .opcionais__header .text-caption")?.textContent || section?.querySelector(".opcionais__header .text-caption")?.textContent || section?.innerText || "");
    const min = Number(caption.match(/M[ií]nimo\s*:\s*(\d+)/i)?.[1] || 0);
    const maxRaw = Number(caption.match(/M[aá]ximo\s*:\s*(\d+)/i)?.[1] || 0);
    const selected = Number(caption.match(/Selecionados?\s*:\s*(\d+)/i)?.[1] || 0);
    const optionCount = gomandaOwnedRows(section, false).length;
    const max = maxRaw > 0 ? maxRaw : Math.max(1, optionCount);
    return { min: Math.max(0, min), max: Math.max(1, max), selected: Math.max(0, selected) };
  }

  function gomandaGroupTitle(section) {
    const titleEl =
      section?.querySelector(":scope > .opcionais__header .q-item__label.text-h6") ||
      section?.querySelector(":scope > .opcionais__header .text-h6") ||
      section?.querySelector(":scope > .opcionais__header .q-item__label.text-primary") ||
      section?.querySelector(".opcionais__header .q-item__label.text-h6") ||
      section?.querySelector(".opcionais__header .text-h6") ||
      section?.querySelector(".opcionais__header .q-item__label.text-primary");
    const title = stripMaterialIconTokens(textWithoutMaterialIcons(titleEl));
    return title || stripMaterialIconTokens(groupTitle(section)) || "Opções";
  }

  function gomandaOptionName(row) {
    const label = row?.querySelector("[data-test='btn-label'] .q-item__label") || row?.querySelector("[data-test='btn-label']") || row;
    if (!label) return "";
    const spans = [...label.querySelectorAll(":scope span, :scope .q-item__label > span")]
      .filter(el => !el.classList.contains("valor"));
    for (const span of spans) {
      const text = clean(span.textContent || "");
      if (text && !ACTION_TEXT_RE.test(text) && !UI_TEXT_RE.test(text) && !/^[+-]?\s*R\$/i.test(text)) return stripMaterialIconTokens(text);
    }
    const lines = directTextLines(label).filter(text => !/R\$/.test(text) && !ACTION_TEXT_RE.test(text) && !UI_TEXT_RE.test(text));
    return stripMaterialIconTokens(lines[0] || "");
  }

  function gomandaOptionImage(row) {
    if (!row) return "";
    const qimg = row.querySelector(".q-img__image");
    return backgroundImageUrl(qimg) || bestImage(row);
  }

  function isTeleZeroInformationalGroup(title, options) {
    const titleNorm = normalizeText(title);
    if (!/tele\s*zero/.test(titleNorm)) return false;
    if (!options?.length) return false;
    return options.every(option => {
      const optionNorm = normalizeText(option.name);
      const value = Number(option.value || 0);
      return value === 0 && /(?:agende|ganha.*frete|frete)/.test(optionNorm);
    });
  }

  function optionsSignature(group) {
    return (group?.options || [])
      .map(option => `${normalizeText(option.name)}::${money(Number(option.value || 0))}`)
      .sort()
      .join("||");
  }

  function dedupeKnownGomandaGroups(groups) {
    const list = (groups || []).filter(group => group?.options?.length);
    const result = [];
    for (const group of list) {
      const titleNorm = normalizeText(group.name);
      if (isTeleZeroInformationalGroup(group.name, group.options)) continue;

      // O bloco visual "Leve uma Broto Kids..." pode envolver o grupo real
      // "Promo - Sabores da Pizza Broto". Em versões anteriores, os mesmos
      // sabores eram exportados duas vezes. Se os conjuntos forem idênticos,
      // preserva o grupo de sabores, que contém a semântica correta.
      if (/broto\s*kids|super\s*desconto|leve\s+uma\s+broto/.test(titleNorm)) {
        const sig = optionsSignature(group);
        const realFlavor = list.find(other => {
          if (other === group) return false;
          const otherNorm = normalizeText(other.name);
          return /promo.*sabores.*pizza\s*broto|sabores.*pizza\s*broto/.test(otherNorm) && optionsSignature(other) === sig;
        });
        if (realFlavor) continue;
      }

      result.push(group);
    }
    return result;
  }

  function isPromotionalFlavorGroup(group) {
    const norm = normalizeText(group?.name || "");
    return /broto\s*kids|super\s*desconto|leve\s+uma\s+broto|promo\s*-?\s*sabores\s+da\s+pizza\s+broto/.test(norm);
  }

  function isFullPricePrimaryFlavorGroup(group, previewValue) {
    if (!group?.isFlavor || group.calc !== "Mais cara" || isPromotionalFlavorGroup(group)) return false;
    const options = group.options || [];
    if (!options.length) return false;
    const explicit = options.filter(option => !option.priceMissing);
    const positive = explicit.map(option => Number(option.value)).filter(value => Number.isFinite(value) && value > 0);
    if (!positive.length) return false;

    // Preço completo só é assumido quando quase todas as opções exibem preço.
    // Se muitas não exibem preço (ex.: Pizza Broto), elas significam "sem
    // acréscimo" e devem permanecer em R$ 0,00 sobre o preço base do produto.
    const explicitRatio = explicit.length / options.length;
    if (explicitRatio < 0.75) return false;

    const base = Number(previewValue || 0);
    if (base <= 0) return true;
    return Math.min(...positive) >= base * 0.65;
  }

  function applyGomandaFlavorPricing(groups, previewValue, productName, warnings) {
    const cleaned = dedupeKnownGomandaGroups(groups);
    const fullPriceGroups = new Set(cleaned.filter(group => isFullPricePrimaryFlavorGroup(group, previewValue)));
    for (const group of cleaned) {
      group.name = stripMaterialIconTokens(group.name);
      if (group.calc === "Mais cara") {
        const fullPrice = fullPriceGroups.has(group);
        const kept = [];
        for (const option of group.options) {
          if (option.priceMissing && fullPrice) {
            warnings.push({
              produto: productName,
              complemento: group.name,
              opcao: option.name,
              motivo: "Preço da opção não foi encontrado; opção removida para evitar R$ 0,00 incorreto em grupo de preço completo."
            });
            continue;
          }
          // Em grupo de acréscimos, ausência do span .valor é preço adicional
          // zero, não ausência de preço do produto.
          if (option.priceMissing) option.value = 0;
          kept.push(option);
        }
        group.options = kept;
      }
      for (const option of group.options) delete option.priceMissing;
    }
    return { groups: cleaned.filter(group => group.options.length), zeroBase: fullPriceGroups.size > 0 };
  }

  function gomandaExactGroups(root, productName) {
    if (!root) return [];
    const sections = [...root.querySelectorAll(".opcionais")].filter(section => isVisible(section));
    const groups = [];
    for (const section of sections) {
      const rows = gomandaOwnedRows(section);
      if (!rows.length) continue;
      const title = gomandaGroupTitle(section);
      const limits = gomandaLimits(section);
      const repeatable = rows.some(row => Boolean(row.querySelector(".quantidade [data-test='btn-add'], .quantidade [data-test='btn-remove']")));
      const hasChecks = rows.some(row => Boolean(row.querySelector("[data-test='checkbox'], input[type='checkbox']")));
      const options = [];
      for (const row of rows) {
        const name = gomandaOptionName(row);
        if (!name || ACTION_TEXT_RE.test(name) || UI_TEXT_RE.test(name)) continue;
        const priceEl = row.querySelector(".valor");
        const parsed = parseMoneyNumber(priceEl?.textContent || "");
        options.push({
          name: normalizeOptionName(name, parsed ?? 0),
          value: parsed ?? 0,
          image: gomandaOptionImage(row),
          priceMissing: parsed == null
        });
      }
      const uniqueOptions = options.filter((opt, idx, arr) => opt.name && arr.findIndex(x => normalizeText(x.name) === normalizeText(opt.name)) === idx);
      if (!uniqueOptions.length) continue;
      if (isTeleZeroInformationalGroup(title, uniqueOptions)) continue;

      const titleNorm = normalizeText(title);
      const productNorm = normalizeText(productName);
      const missingRatio = uniqueOptions.filter(opt => opt.priceMissing).length / uniqueOptions.length;
      const explicitFlavor = /sabor|sabores|recheio/.test(titleNorm);
      const implicitPizzaFlavor = /pizza|calzone/.test(productNorm) && limits.max > 1 && uniqueOptions.length >= 3 && missingRatio >= 0.6 && !/borda|bebid|refri|adicion|complement|turbine|massa|tamanho/.test(titleNorm);
      const isFlavor = explicitFlavor || implicitPizzaFlavor;
      const priced = uniqueOptions.map(opt => Number(opt.value)).filter(v => Number.isFinite(v) && v > 0);
      const calc = isFlavor && priced.length ? "Mais cara" : "Soma";
      const type = repeatable
        ? "Mais de uma opcao com repeticao"
        : ((hasChecks && limits.max > 1) ? "Mais de uma opcao sem repeticao" : (limits.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao"));

      groups.push({
        name: title,
        min: limits.min,
        max: limits.max,
        type,
        calc,
        isFlavor,
        sourceId: clean(section.id || ""),
        options: uniqueOptions
      });
    }
    return groups;
  }

  function selectedCountForSection(section) {
    const limits = gomandaLimits(section);
    const caption = clean(section?.querySelector(".opcionais__header .text-caption")?.textContent || "");
    let count = 0;
    for (const row of gomandaOwnedRows(section, false)) {
      const checked = row.querySelector("[aria-checked='true'], input[type='checkbox']:checked, input[type='radio']:checked");
      if (checked || row.classList.contains("opcional-item-active")) {
        const qty = Number(clean(row.querySelector(".quantidade strong")?.textContent || "1")) || 1;
        count += Math.max(1, qty);
      }
    }
    // Quasar atualiza o DOM e a legenda em ticks diferentes. Usa o maior
    // valor para não travar a varredura por alguns milissegundos de atraso.
    return /Selecionados?\s*:/i.test(caption) ? Math.max(limits.selected, count) : count;
  }

  async function satisfyGomandaMinimum(section) {
    const limits = gomandaLimits(section);
    if (limits.min <= 0) return true;
    let selected = selectedCountForSection(section);
    let attempts = 0;
    while (selected < limits.min && attempts < Math.max(12, limits.min * 4)) {
      stopCheck();
      const rows = gomandaOwnedRows(section);
      if (!rows.length) {
        // Wrapper estrutural de upsell com um .opcionais filho: o mínimo real
        // pertence ao grupo interno e será satisfeito no próprio filho.
        if (section.querySelector(":scope .opcionais .opcionais-item")) return true;
        return false;
      }
      let clicked = false;
      for (const row of rows) {
        if (selected >= limits.min) break;
        const active = row.classList.contains("opcional-item-active") || Boolean(row.querySelector("[aria-checked='true'],input:checked"));
        const add = row.querySelector("[data-test='btn-add']");
        const checkbox = row.querySelector("[data-test='checkbox'],[role='checkbox']");
        if (add && isVisible(add)) {
          try { add.click(); clicked = true; } catch (_) {}
        } else if (!active && checkbox && isVisible(checkbox)) {
          try { checkbox.click(); clicked = true; } catch (_) {}
        } else if (!active) {
          try { row.click(); clicked = true; } catch (_) {}
        }
        if (clicked) {
          await sleep(90);
          selected = selectedCountForSection(section);
          attempts += 1;
        }
      }
      if (!clicked) break;
    }
    return selected >= limits.min;
  }

  function mergeGomandaGroups(target, incoming) {
    for (const group of incoming || []) {
      if (!group?.options?.length) continue;
      const key = normalizeText(group.name);
      const current = target.find(item => normalizeText(item.name) === key);
      if (!current) {
        target.push({ ...group, options: group.options.map(opt => ({ ...opt })) });
        continue;
      }
      current.min = Math.max(Number(current.min || 0), Number(group.min || 0));
      current.max = Math.max(Number(current.max || 1), Number(group.max || 1));
      if (group.type === "Mais de uma opcao com repeticao") current.type = group.type;
      if (group.calc === "Mais cara") { current.calc = "Mais cara"; current.isFlavor = true; }
      for (const option of group.options) {
        const existing = current.options.find(opt => normalizeText(opt.name) === normalizeText(option.name));
        if (!existing) current.options.push({ ...option });
        else {
          if (!existing.image && option.image) existing.image = option.image;
          if ((!existing.value || existing.priceMissing) && option.value) existing.value = option.value;
          existing.priceMissing = Boolean(existing.priceMissing && option.priceMissing);
        }
      }
    }
    return target;
  }

  function currentDetailSignature(root) {
    const visibleSections = [...(root?.querySelectorAll?.(".opcionais") || [])].filter(isVisible);
    return [
      location.href,
      ...visibleSections.map(section => `${section.id || "sem-id"}:${gomandaGroupTitle(section)}:${clean(section.querySelector(".text-caption")?.textContent || "")}`),
      isVisible(root?.querySelector?.("#btnAddCarrinho")) ? "add-cart" : ""
    ].join("||");
  }

  function visibleButtonById(root, id) {
    const candidates = [];
    if (root?.querySelectorAll) candidates.push(...root.querySelectorAll(`#${id}`));
    if (document?.querySelectorAll) candidates.push(...document.querySelectorAll(`#${id}`));
    return candidates.find(isVisible) || null;
  }

  function fallbackGroupsFromInteractiveUI(root, productName, existingKeys = new Set()) {
    const groups = [];
    const headings = groupHeadingCandidates(root);
    const seenSections = new Set();
    for (const heading of headings) {
      const section = sectionForHeading(heading);
      if (!section || seenSections.has(section)) continue;
      seenSections.add(section);
      const titleText = clean(heading.innerText || heading.textContent || "");
      const title = canonicalGroupName(titleText) || "Opções";
      const titleNorm = normalizeText(title);
      const rows = optionishInteractiveRows(section);
      const options = [];
      for (const row of rows) {
        if (row === heading || heading.contains(row)) continue;
        const text = clean(row.innerText || row.textContent || row.getAttribute("aria-label") || row.title || "");
        if (!text || ACTION_TEXT_RE.test(text) || UI_TEXT_RE.test(text)) continue;
        if (normalizeText(text) === normalizeText(titleText) || normalizeText(text) === titleNorm) continue;
        const price = parseMoneyNumber(text);
        const name = normalizeOptionName(text, price ?? 0);
        if (!name || name.length < 2 || name.length > 160) continue;
        if (/^(?:obrigat[oó]rio|opcional|at[eé]\s+\d+|m[ií]nimo|maximo|m[aá]ximo)$/i.test(name)) continue;
        options.push({ name, value: price ?? 0, image: bestImage(row), priceMissing: price == null });
      }
      const uniqueOptions = options.filter((opt, idx, arr) => opt.name && arr.findIndex(x => normalizeText(x.name) === normalizeText(opt.name)) === idx);
      if (uniqueOptions.length < 2) continue;
      const key = `${titleNorm}::${uniqueOptions.map(o => normalizeText(o.name)).slice(0, 5).join("|")}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      const repeatable = Boolean(section.querySelector("input[type='number'],[class*='plus' i],[class*='minus' i],[class*='quantidade' i],[class*='quantity' i]"));
      const radios = section.querySelectorAll("input[type='radio']").length;
      const checks = section.querySelectorAll("input[type='checkbox']").length;
      const limits = inferLimits(section, uniqueOptions.length, radios > 0 && checks === 0, repeatable);
      const looksLikeFlavor = /sabor|recheio/.test(titleNorm) || (/pizza|calzone/.test(normalizeText(productName)) && /opcao|escolh/.test(titleNorm));
      const pricedOptions = uniqueOptions.filter(opt => Number(opt.value) > 0);
      const calc = looksLikeFlavor && pricedOptions.length ? "Mais cara" : "Soma";
      groups.push({
        name: title,
        min: limits.min,
        max: limits.max,
        type: (radios > 0 && checks === 0) || limits.max <= 1 ? "Apenas uma opcao" : (repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
        calc,
        isFlavor: looksLikeFlavor,
        options: uniqueOptions
      });
    }
    return groups;
  }

  function parseGroups(root, productName) {
    // A Gomanda atual expõe uma estrutura estável e explícita. Quando ela está
    // presente, não usa heurísticas genéricas (que antes confundiam #btnNext
    // com uma opção).
    const exactGroups = gomandaExactGroups(root, productName);
    if (exactGroups.length) return exactGroups;

    const groups = [];
    const seenKeys = new Set();
    for (const section of candidateGroupSections(root)) {
      const nativeInputs = [...section.querySelectorAll("input[type='radio'],input[type='checkbox']")].filter(input => !input.disabled);
      const radios = nativeInputs.filter(input => input.type === "radio");
      const checks = nativeInputs.filter(input => input.type === "checkbox");
      const selects = [...section.querySelectorAll("select")].filter(select => !select.disabled);
      const repeatable = Boolean(section.querySelector("input[type='number'], [class*='plus' i], [class*='minus' i], [class*='quantidade' i], [class*='quantity' i]"));
      const options = [];

      for (const select of selects) {
        for (const opt of [...select.options]) {
          const label = clean(opt.textContent || "");
          if (!label || opt.disabled || /^selecione|escolha/i.test(label)) continue;
          const value = parseMoneyNumber(label) ?? parseMoneyNumber(opt.getAttribute("data-price") || opt.getAttribute("data-valor") || "") ?? 0;
          const name = normalizeOptionName(label, value);
          if (name) options.push({ name, value, image: "", priceMissing: parseMoneyNumber(label) == null });
        }
      }

      for (const input of nativeInputs) {
        const labelEl = optionLabel(input, section);
        const text = clean(labelEl?.innerText || labelEl?.textContent || input.value || "");
        let value = parseMoneyNumber(text);
        if (value == null) value = parseMoneyNumber(input.getAttribute("data-price") || input.getAttribute("data-valor") || input.dataset?.price || input.dataset?.valor || "");
        const missing = value == null;
        if (value == null) value = 0;
        const name = normalizeOptionName(text, value);
        if (!name || /^(?:sim|nao|não)$/i.test(name)) continue;
        options.push({ name, value, image: bestImage(labelEl || input.parentElement), priceMissing: missing });
      }

      if (!options.length) {
        for (const row of genericOptionRows(section)) {
          const text = clean(row.innerText || row.textContent || "");
          const price = parseMoneyNumber(text);
          const cls = normalizeText(`${row.className || ""} ${row.id || ""}`);
          const isOptionish = /opcao|option|adicion|sabor|borda|item/.test(cls) || row.matches("label,li") || row.querySelector("button,input,[role='button']");
          if (!isOptionish) continue;
          const name = normalizeOptionName(text, price ?? 0);
          if (!name || name.length > 160 || UI_TEXT_RE.test(name)) continue;
          if (normalizeText(name) === normalizeText(groupTitle(section))) continue;
          options.push({ name, value: price ?? 0, image: bestImage(row), priceMissing: price == null });
        }
      }

      const uniqueOptions = options.filter((opt, idx, arr) => opt.name && arr.findIndex(x => normalizeText(x.name) === normalizeText(opt.name)) === idx);
      if (!uniqueOptions.length) continue; // materialization guard: jamais cria complemento vazio.

      let title = groupTitle(section);
      const normalizedTitle = normalizeText(title);
      const looksLikeFlavor = /sabor|sabores|recheio/.test(normalizedTitle) || (/pizza|calzone/.test(normalizeText(productName)) && /escolh|opcao/.test(normalizedTitle));
      const pricedOptions = uniqueOptions.filter(opt => Number(opt.value) > 0);
      const limits = inferLimits(section, uniqueOptions.length, radios.length > 0 && checks.length === 0, repeatable);
      const calc = looksLikeFlavor && pricedOptions.length ? "Mais cara" : (/mais car[ao]|maior valor|maximo valor/i.test(normalizeText(section.innerText || "")) ? "Mais cara" : "Soma");
      const key = `${normalizedTitle}::${uniqueOptions.map(o => normalizeText(o.name)).slice(0, 5).join("|")}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      groups.push({
        name: title || `Opções ${groups.length + 1}`,
        min: limits.min,
        max: limits.max,
        type: (radios.length > 0 && checks.length === 0) || limits.max <= 1
          ? "Apenas uma opcao"
          : (repeatable ? "Mais de uma opcao com repeticao" : "Mais de uma opcao sem repeticao"),
        calc,
        isFlavor: looksLikeFlavor,
        options: uniqueOptions
      });
    }

    // Gomanda/FilialDigital também materializa escolhas como cards/botões sem
    // radio/checkbox/select. Usa os títulos visuais para reconstruir esses grupos.
    for (const group of fallbackGroupsFromInteractiveUI(root, productName, seenKeys)) groups.push(group);
    return groups;
  }

  function modalSnapshot(root, fallback) {
    const name = candidateName(root) || fallback.name;
    // Snapshot de detalhe também usa somente o cabeçalho exato do produto.
    const description = gomandaHeaderDescription(root, fallback.name || name) || fallback.description;
    const rootPrice = parseMoneyNumber(root.innerText || "");
    const groups = parseGroups(root, fallback.name || name);
    const previewValue = Number(fallback.price || 0);
    const warnings = [];
    const pricing = applyGomandaFlavorPricing(groups, previewValue, fallback.name || name, warnings);

    return {
      name: fallback.name || name,
      description,
      price: pricing.zeroBase ? 0 : (fallback.price != null ? fallback.price : rootPrice),
      // A imagem do catálogo é a âncora do produto. Não substitui pela
      // primeira imagem do detalhe, que na SPA Gomanda pode ser de outro item.
      image: fallback.image || bestImage(root),
      groups: pricing.groups,
      warnings
    };
  }

  function catalogRouteReady(product, beforeHash) {
    const hash = String(location.hash || "");
    if (/\/produto\//i.test(hash)) return false;
    const activeProductPage = [...document.querySelectorAll("#produto")].some(isVisible) &&
      Boolean([...document.querySelectorAll("#btnNext,#btnAddCarrinho")].find(isVisible));
    if (activeProductPage) return false;
    if (product && resolveProductCard(product)) return true;
    // Se a rota original foi restaurada, dá tempo para a lista materializar.
    return hash === String(beforeHash || "") && currentProductImageCount() >= 2;
  }

  async function closeVisibleProductDialog() {
    for (let round = 0; round < 3; round += 1) {
      const dialog = [...document.querySelectorAll("#produto-dialog,[role='dialog'],.q-dialog")].filter(isVisible)[0];
      if (!dialog) return true;
      const back = [...dialog.querySelectorAll("button,[role='button'],a")].filter(isVisible).find(el => {
        const text = normalizeText(`${el.getAttribute("aria-label") || ""} ${el.title || ""} ${el.textContent || ""}`);
        return /arrow_back|voltar|fechar|close/.test(text) || Boolean(el.querySelector(".material-icons")?.textContent?.match(/arrow_back|close/));
      });
      if (back) { try { back.click(); } catch (_) {} }
      else {
        try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); } catch (_) {}
      }
      await waitFor(() => !isVisible(dialog), 1600, 80);
      await sleep(80);
    }
    return true;
  }

  async function closeDetail(detail, beforeState, product) {
    const beforeHash = String(beforeState?.hash || "");
    const beforeUrl = String(beforeState?.url || "");
    await closeVisibleProductDialog();

    if (catalogRouteReady(product, beforeHash)) return true;

    // A Gomanda usa hash routing e cada #btnNext cria uma nova entrada
    // (#/produto/ID?step=N). Restaurar o hash original pula todas as etapas
    // de uma vez sem recarregar o iframe/content script.
    try {
      if (location.hash !== beforeHash) location.hash = beforeHash;
      if (await waitFor(() => catalogRouteReady(product, beforeHash), 4200, 100)) {
        await sleep(120);
        return true;
      }
    } catch (_) {}

    // Alguns catálogos normalizam hash vazio para #/. Tenta a rota raiz SPA.
    if (!beforeHash && /\/produto\//i.test(location.hash || "")) {
      try {
        location.hash = "#/";
        if (await waitFor(() => catalogRouteReady(product, "#/") || Boolean(resolveProductCard(product)), 3200, 100)) {
          await sleep(120);
          return true;
        }
      } catch (_) {}
    }

    // Fallback Quasar: o botão data-test=go-back da página de produto deve
    // retornar à listagem. Repete apenas enquanto a rota ainda for /produto/.
    for (let tries = 0; tries < 8 && /\/produto\//i.test(location.hash || ""); tries += 1) {
      const back = [...document.querySelectorAll("[data-test='go-back'],button,[role='button']")].filter(isVisible).find(el => {
        if (el.matches?.("[data-test='go-back']")) return true;
        const text = normalizeText(`${el.getAttribute("aria-label") || ""} ${el.title || ""} ${el.textContent || ""}`);
        return /arrow_back|voltar/.test(text) || Boolean(el.querySelector(".material-icons")?.textContent?.match(/arrow_back/));
      });
      if (!back) break;
      try { back.click(); } catch (_) { break; }
      if (await waitFor(() => catalogRouteReady(product, beforeHash), 900, 90)) return true;
    }

    // Último fallback: volta o número aproximado de entradas criadas pelo fluxo.
    const delta = Math.max(0, Number(history.length || 0) - Number(beforeState?.historyLength || history.length));
    if (delta > 0) {
      try {
        history.go(-delta);
        if (await waitFor(() => catalogRouteReady(product, beforeHash), 3600, 100)) return true;
      } catch (_) {}
    }

    // Se o hash original voltou mas o Vue ainda está renderizando, aguarda mais.
    if (beforeUrl && location.href !== beforeUrl && location.hash === beforeHash) {
      await sleep(300);
    }
    return catalogRouteReady(product, beforeHash);
  }

  async function inspectProduct(product) {
    const card = resolveProductCard(product);
    if (!card) return { ...product, groups: [], warnings: [{ produto: product.name, motivo: "Card do produto não foi reencontrado após a navegação." }] };

    const beforeState = {
      url: location.href,
      hash: location.hash,
      title: document.title,
      historyLength: history.length,
      scrollX: window.scrollX,
      scrollY: window.scrollY
    };
    const beforeUrl = beforeState.url;
    const beforeTitle = beforeState.title;
    const existing = new Set(modalCandidates());
    card.scrollIntoView({ block: "center", behavior: "auto" });
    await sleep(100);

    let detail = null;
    for (const click of clickCandidates(card)) {
      stopCheck();
      try { click.click(); } catch (_) { continue; }
      detail = await waitFor(() => {
        const modal = activeModal(existing);
        if (modal) return { root: modal, modal };
        const root = fullPageDetailRoot(product, beforeUrl, beforeTitle);
        if (root && (location.href !== beforeUrl || document.title !== beforeTitle || detailControlsCount(root) > 0)) return { root, modal: null };
        return null;
      }, 3000, 90);
      if (detail) break;
    }

    if (!detail) return { ...product, groups: [], warnings: [{ produto: product.name, motivo: "Detalhes do produto não abriram; produto exportado sem complementos." }] };

    const warnings = [];
    const collectedGroups = [];

    // A descrição é congelada ANTES de qualquer seleção automática. A tela da
    // Gomanda passa a materializar sabores, upsells e bebidas depois dos cliques;
    // ler descrição após isso pode contaminar o produto principal.
    const initialDetailDescription = gomandaHeaderDescription(detail.root, product.name);
    let description = initialDetailDescription || product.description || "";
    let descriptionLocked = Boolean(initialDetailDescription || product.description);
    let lastRoot = detail.root;
    const seenSteps = new Set();

    for (let step = 0; step < 12; step += 1) {
      stopCheck();
      await sleep(step === 0 ? 280 : 160);
      const root = await waitFor(() => {
        const modal = activeModal(existing);
        if (modal) return modal;
        return fullPageDetailRoot(product, beforeUrl, beforeTitle) || lastRoot;
      }, 2200, 90) || lastRoot;
      lastRoot = root;
      if (!root) break;

      // Ainda antes de satisfazer mínimos, dá uma última chance apenas ao
      // cabeçalho EXATO do produto. Depois que a primeira etapa for manipulada,
      // a descrição fica definitivamente congelada.
      if (!descriptionLocked) {
        const exactDescription = gomandaHeaderDescription(root, product.name);
        if (exactDescription) {
          description = exactDescription;
          descriptionLocked = true;
        }
      }
      const signature = currentDetailSignature(root);
      if (seenSteps.has(signature)) break;
      seenSteps.add(signature);

      const exact = gomandaExactGroups(root, product.name);
      mergeGomandaGroups(collectedGroups, exact.length ? exact : parseGroups(root, product.name));

      // A partir daqui a etapa pode ser alterada por cliques automáticos.
      // Mesmo sem descrição encontrada, não aceita texto de opções materializadas.
      descriptionLocked = true;

      const addCart = visibleButtonById(root, "btnAddCarrinho");
      const next = visibleButtonById(root, "btnNext");
      if (addCart || !next) break; // nunca adiciona itens ao carrinho durante a extração.

      const sections = [...root.querySelectorAll(".opcionais")].filter(isVisible);
      let requirementsOk = true;
      for (const section of sections) {
        const ok = await satisfyGomandaMinimum(section);
        if (!ok) {
          requirementsOk = false;
          warnings.push({
            produto: product.name,
            complemento: gomandaGroupTitle(section),
            motivo: "Não foi possível materializar o mínimo exigido pela etapa; as opções visíveis foram exportadas, mas a navegação seguinte não pôde ser garantida."
          });
        }
      }
      if (!requirementsOk) break;

      const beforeStepSignature = currentDetailSignature(root);
      try { next.click(); } catch (_) { break; }
      const changed = await waitFor(() => {
        const modal = activeModal(existing);
        const candidate = modal || fullPageDetailRoot(product, beforeUrl, beforeTitle) || root;
        return currentDetailSignature(candidate) !== beforeStepSignature ? candidate : null;
      }, 3200, 100);
      if (!changed) {
        warnings.push({ produto: product.name, motivo: "O botão Avançar não mudou de etapa; extração interrompida antes de qualquer ação de carrinho." });
        break;
      }
      lastRoot = changed;
    }

    // Aplica a política de preço por grupo. Upsells/promos com preço completo
    // não podem zerar o preço base do produto principal (bug da Pizza Broto).
    const previewValue = Number(product.price || 0);
    const pricing = applyGomandaFlavorPricing(collectedGroups, previewValue, product.name, warnings);
    for (const group of pricing.groups) delete group.sourceId;

    const restored = await closeDetail({ ...detail, root: lastRoot }, beforeState, product);
    if (!restored) warnings.push({ produto: product.name, motivo: "O Hermes não confirmou o retorno ao catálogo após ler o produto; o próximo item será reencontrado pela identidade do card." });
    return {
      ...product,
      description,
      price: pricing.zeroBase ? 0 : product.price,
      image: product.image,
      groups: pricing.groups,
      warnings
    };
  }

  function rowsFromProducts(products) {
    const rows = [];
    let lastCategory = null;
    for (const product of products) {
      const category = clean(product.category) || "Cardápio";
      if (category !== lastCategory) {
        rows.push({ tipo: "Categoria", nome: category });
        lastCategory = category;
      }
      rows.push({
        tipo: "Produto",
        nome: product.name,
        descricao: product.description || "",
        valor: money(product.price),
        valorPromocional: "",
        imagem: product.image || "",
        disponibilidade: "Delivery"
      });
      for (const group of product.groups || []) {
        if (!Array.isArray(group.options) || !group.options.length) continue;
        rows.push({
          tipo: "Complemento",
          nome: group.name,
          tipoComplemento: group.type,
          qtdeMinima: String(group.min ?? 0),
          qtdeMaxima: String(group.max ?? 1),
          calculoComplementos: group.calc || "Soma",
          reaproveitar: "Nao"
        });
        for (const option of group.options) {
          rows.push({
            tipo: "Opcao",
            nome: option.name,
            valor: money(option.value ?? 0),
            imagem: option.image || "",
            disponibilidade: "Delivery"
          });
        }
      }
    }
    return rows;
  }

  async function extract() {
    if (!platformDetected()) throw new Error("A página atual não parece ser um cardápio Gomanda.");
    await waitFor(() => document.body && clean(document.body.innerText).length > 20, 10000, 150);
    await loadCatalog();

    let products = collectProducts();
    if (!products.length) throw new Error("Gomanda detectada, mas nenhum card de produto foi encontrado no frame do cardápio.");

    // Um título de seção jamais pode sobreviver como produto. Esta guarda cobre
    // explicitamente o falso positivo encontrado no primeiro teste ("Ofertas").
    products = products.filter(product => normalizeText(product.name) !== normalizeText(product.category));

    notify(`Gomanda: ${products.length} produto(s) encontrados. Abrindo detalhes...`, 0, products.length);
    const detailed = [];
    const warnings = [];
    for (let i = 0; i < products.length; i += 1) {
      stopCheck();
      const product = products[i];
      const catalogState = {
        url: location.href,
        hash: location.hash,
        title: document.title,
        historyLength: history.length,
        scrollX: window.scrollX,
        scrollY: window.scrollY
      };
      notify(`Gomanda: ${product.category} • ${product.name}`, i + 1, products.length);
      try {
        const result = await inspectProduct(product);
        detailed.push(result);
        if (Array.isArray(result.warnings)) warnings.push(...result.warnings);
        // Guarda de continuidade: mesmo que inspectProduct tenha lido tudo,
        // não inicia o próximo item enquanto a rota /produto/ continuar ativa.
        if (!catalogRouteReady(product, catalogState.hash)) {
          const restored = await closeDetail(null, catalogState, product);
          if (!restored) warnings.push({ produto: product.name, motivo: "O catálogo não foi confirmado antes do próximo produto; o Hermes tentará reencontrar o card pela identidade." });
        }
      } catch (error) {
        detailed.push({ ...product, groups: [] });
        warnings.push({ produto: product.name, motivo: `detalhes não puderam ser lidos (${clean(error?.message || error)})` });
        // Em caso de exceção, também restaura a rota inteira do catálogo em vez
        // de voltar apenas uma etapa do configurador.
        try { await closeDetail(null, catalogState, product); } catch (_) {}
      }
      await sleep(80);
    }

    const rows = rowsFromProducts(detailed);
    const productRows = rows.filter(row => row.tipo === "Produto").length;
    const categoryRows = rows.filter(row => row.tipo === "Categoria").length;
    const complementRows = rows.filter(row => row.tipo === "Complemento").length;
    if (!productRows) throw new Error("Gomanda: a varredura terminou sem produtos exportáveis.");

    if (categoryRows <= 1 && productRows >= 8) warnings.push({ motivo: "A Gomanda exibiu apenas uma categoria identificável no DOM; confira a organização do CSV." });
    if (!complementRows && detailed.some(p => /pizza|calzone/i.test(p.name))) warnings.push({ motivo: "Nenhum complemento foi materializado apesar de haver produtos de pizza/calzone; envie o CSV para validação." });

    console.log("Hermes Gomanda 0.8.76:", {
      href: location.href,
      produtos: productRows,
      categorias: categoryRows,
      complementos: complementRows,
      opcoes: rows.filter(row => row.tipo === "Opcao").length,
      warnings
    });

    return { nomeArquivo: filename(), dadosBrutos: rows, avisos: warnings };
  }

  window.CardapioExt.Scrapers[PLATFORM] = { extract };
  window.CardapioExt.GomandaDebug = { platformDetected, collectProducts, parseGroups, gomandaExactGroups, gomandaLimits, resolveProductCard, scrollRoots };
})();
