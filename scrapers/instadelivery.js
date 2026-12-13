(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;

  function clean(value) {
    return Utils?.limparSeguro ? Utils.limparSeguro(value) : String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function norm(value) {
    return clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function key(value) {
    return norm(value)
      .replace(/\b\d+\s*pts?\b/g, "")
      .replace(/\besgotado\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function checkStop() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  function sendProgress(current, total, productName = "") {
    try {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
      const suffix = productName ? ` — ${productName}` : "";
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        current,
        total,
        message: `InstaDelivery: lendo produto ${current}/${total}${suffix}`
      });
    } catch (_) {}
  }

  function sleep(ms) {
    checkStop();
    if (Utils?.sleep) return Utils.sleep(ms);
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function bridgeCarrier() {
    let carrier = document.getElementById("__hermes_instadelivery_bridge__");
    if (carrier) return carrier;
    try {
      carrier = document.createElement("script");
      carrier.id = "__hermes_instadelivery_bridge__";
      carrier.type = "application/json";
      carrier.style.display = "none";
      carrier.textContent = "{}";
      (document.documentElement || document.head || document.body)?.appendChild(carrier);
      return carrier;
    } catch (_) {
      return null;
    }
  }

  async function requestNativeSnapshot(productName = "", since = 0) {
    const carrier = bridgeCarrier();
    if (!carrier) return null;
    const requestId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    try {
      carrier.setAttribute("data-request-id", requestId);
      carrier.setAttribute("data-product-name", clean(productName));
      carrier.setAttribute("data-since", String(Math.max(0, Number(since) || 0)));
      document.dispatchEvent(new CustomEvent("HERMES_INSTADELIVERY_BRIDGE_REQUEST"));
    } catch (_) {
      return null;
    }

    const ready = await waitFor(() => carrier.getAttribute("data-response-id") === requestId ? carrier : null, 750, 35);
    if (!ready) return null;
    try {
      const payload = JSON.parse(carrier.textContent || "{}");
      if (!payload || payload.requestId !== requestId) return null;
      return payload;
    } catch (_) {
      return null;
    }
  }

  function allMoney(text) {
    return Array.from(String(text || "").matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/gi))
      .map(match => clean(match[1]))
      .filter(Boolean);
  }

  function moneyNumber(value) {
    const raw = clean(value).replace(/[^\d.,-]/g, "");
    if (!raw) return NaN;
    let normalized = raw;
    if (raw.includes(",")) normalized = raw.replace(/\./g, "").replace(",", ".");
    const n = Number(normalized);
    return Number.isFinite(n) ? n : NaN;
  }

  function firstMoney(text, fallback = "") {
    return allMoney(text)[0] || fallback;
  }

  function lastMoney(text, fallback = "") {
    const values = allMoney(text);
    return values.length ? values[values.length - 1] : fallback;
  }

  function cleanProductName(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone.querySelectorAll(".badge, .loyalty-points, i, svg").forEach(el => el.remove());
    return clean(clone.textContent || clone.innerText || "");
  }

  function cleanDescription(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone.querySelectorAll("a, button, i, svg").forEach(el => el.remove());
    return clean(clone.textContent || clone.innerText || "")
      .replace(/\s*Ver mais\s*$/i, "")
      .trim();
  }

  function imageFrom(node) {
    if (!node) return "";
    const img = node.matches?.("img") ? node : node.querySelector?.("img");
    return clean(img?.currentSrc || img?.src || img?.getAttribute?.("src") || "");
  }

  function bestImageFrom(root, fallback = "") {
    if (!root) return fallback || "";
    const images = Array.from(root.querySelectorAll('img')).filter(visible);
    let best = { score: -1, url: "" };
    for (const img of images) {
      const candidates = [];
      const srcset = clean(img.getAttribute('srcset') || '');
      if (srcset) {
        for (const part of srcset.split(',')) {
          const bits = clean(part).split(/\s+/);
          if (bits[0]) candidates.push(bits[0]);
        }
      }
      for (const attr of ['data-original', 'data-src', 'data-lazy-src', 'src']) {
        const value = clean(img.getAttribute(attr) || '');
        if (value) candidates.push(value);
      }
      const current = clean(img.currentSrc || '');
      if (current) candidates.push(current);

      const rect = img.getBoundingClientRect?.();
      const area = Math.max(1, Number(img.naturalWidth || rect?.width || 0) * Number(img.naturalHeight || rect?.height || 0));
      const semantic = /item|product|produto|photo|image/i.test(`${img.className || ''} ${img.alt || ''}`) ? 50000 : 0;
      const tinyPenalty = /icon|logo|avatar/i.test(`${img.className || ''} ${img.alt || ''}`) ? -100000 : 0;
      const score = area + semantic + tinyPenalty;
      for (const url of candidates) {
        if (!url || /^data:/i.test(url)) continue;
        if (score > best.score) best = { score, url };
      }
    }
    return best.url || fallback || "";
  }

  const imageProbeCache = new Map();

  function probeImage(url, timeoutMs = 650) {
    const target = clean(url);
    if (!target) return Promise.resolve(null);
    if (imageProbeCache.has(target)) return imageProbeCache.get(target);
    const promise = new Promise(resolve => {
      let done = false;
      const finish = value => {
        if (done) return;
        done = true;
        resolve(value);
      };
      try {
        const img = new Image();
        const timer = setTimeout(() => finish(null), timeoutMs);
        img.onload = () => {
          clearTimeout(timer);
          finish({ url: target, width: Number(img.naturalWidth || 0), height: Number(img.naturalHeight || 0) });
        };
        img.onerror = () => { clearTimeout(timer); finish(null); };
        img.src = target;
      } catch (_) { finish(null); }
    });
    imageProbeCache.set(target, promise);
    return promise;
  }

  async function resolveHighResImage(url) {
    const current = clean(url);
    if (!/_75_75(?=\.[a-z0-9]+(?:\?|$))/i.test(current)) return current;

    const candidates = [
      current.replace(/_75_75(?=\.[a-z0-9]+(?:\?|$))/i, ''),
      current.replace(/_75_75(?=\.[a-z0-9]+(?:\?|$))/i, '_300_300')
    ].filter(value => value && value !== current);

    // Testes em paralelo e com timeout curto: melhora a foto quando a CDN possui
    // o original, sem voltar a deixar a extração lenta.
    const results = await Promise.all(candidates.map(candidate => probeImage(candidate, 650)));
    const valid = results.filter(Boolean).sort((a, b) => (b.width * b.height) - (a.width * a.height));
    return valid[0]?.url || current;
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle?.(el);
    if (style && (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)) return false;
    const rect = el.getBoundingClientRect?.();
    return !rect || rect.width > 0 || rect.height > 0;
  }

  function modalCandidates() {
    // A InstaDelivery passou a usar, em algumas lojas, o container do
    // vue-js-modal diretamente (`.v--modal-box`/`.v--modal`) sem um
    // `.modal-content` Bootstrap interno. A 0.8.127 enxergava o card,
    // clicava nele, mas ficava aguardando um seletor de modal que nunca
    // aparecia, dando a impressão de congelamento.
    const selectors = [
      '.v--modal-overlay .v--modal-box',
      '.v--modal-overlay .v--modal',
      '.v--modal-overlay [role="dialog"]',
      '.v--modal-overlay .modal-dialog',
      '.v--modal-overlay .modal-content',
      '.modal.show .modal-content',
      '.modal.show',
      '.v--modal-box',
      '[role="dialog"] .modal-content',
      '[role="dialog"]',
      '.modal-content'
    ];

    const nodes = Array.from(document.querySelectorAll(selectors.join(', ')))
      .filter(visible)
      .filter(node => node.querySelector?.('.itemName, .modal-body, .item-desc, h4, h5, button'));

    // Mantemos apenas o container mais interno quando dois seletores
    // representam o mesmo modal (ex.: `.v--modal-box` + `.v--modal`).
    return nodes.filter(node => !nodes.some(other => other !== node && node.contains(other)));
  }

  function modalProductName(modal, expectedName = "") {
    if (!modal) return "";
    const body = modal.querySelector(".modal-body") || modal;
    const selectors = [
      '.itemName',
      '.modal-title',
      '.product-name',
      '.item-title',
      '.item-desc h5',
      '.item-desc h4',
      ':scope > .row h5',
      ':scope > .row h4',
      'h5',
      'h4',
      '.title'
    ];

    const nodes = Array.from(body.querySelectorAll(selectors.join(', ')));
    const candidates = nodes
      .map(node => cleanProductName(node))
      .filter(value => value && !/^R\$\s*[\d.,]+$/i.test(value))
      .filter(value => !/^(adicionar|fechar|voltar|login|ok!?)(?:\s|$)/i.test(value));

    const wanted = key(expectedName);
    if (wanted) {
      const exact = candidates.find(value => key(value) === wanted);
      if (exact) return exact;

      const compatible = candidates
        .filter(value => {
          const current = key(value);
          return current && (current.includes(wanted) || wanted.includes(current));
        })
        .sort((a, b) => Math.abs(a.length - expectedName.length) - Math.abs(b.length - expectedName.length))[0];
      if (compatible) return compatible;
    }

    return candidates[0] || "";
  }

  function modalTextKey(modal) {
    if (!modal) return "";
    return key(modal.textContent || modal.innerText || "");
  }

  function modalContainsProduct(modal, productName = "") {
    const wanted = key(productName);
    if (!modal || !wanted) return false;

    const detected = key(modalProductName(modal, productName));
    if (detected === wanted || detected.includes(wanted) || wanted.includes(detected)) return true;

    // Estruturas recentes do InstaDelivery nem sempre usam um elemento de título
    // previsível. O nome, porém, continua presente como texto no modal. Como cada
    // tentativa começa depois de fechar todos os modais, esta validação é segura e
    // evita rejeitar 100% dos detalhes só porque a classe do título mudou.
    const fullText = modalTextKey(modal);
    return Boolean(fullText && fullText.includes(wanted));
  }

  function findProductModal(productName = "", exact = false) {
    const wanted = key(productName);
    const modals = modalCandidates();
    if (!wanted) return modals[modals.length - 1] || null;

    for (let i = modals.length - 1; i >= 0; i -= 1) {
      const modal = modals[i];
      const current = key(modalProductName(modal, productName));
      if (current === wanted) return modal;

      // Mesmo no modo "exact", aceitamos quando o nome completo do card aparece
      // literalmente no texto normalizado do modal. Isto continua sendo uma
      // associação exata do produto, só não depende de uma classe CSS específica.
      if (modalContainsProduct(modal, productName)) return modal;
      if (!exact && current && (current.includes(wanted) || wanted.includes(current))) return modal;
    }
    return null;
  }

  function isTruncatedText(value) {
    const text = clean(value);
    return /(?:\.\.\.|…)(?:\s*\(?ver\s+mais\)?)?$/i.test(text) || /\(?ver\s+mais\)?$/i.test(text);
  }

  function modalTitleNode(modal, expectedName = "") {
    if (!modal) return null;
    const wanted = key(expectedName);
    const nodes = Array.from(modal.querySelectorAll(
      '.itemName, .modal-title, .product-name, .item-title, h1, h2, h3, h4, h5, h6, strong'
    ));

    if (wanted) {
      const exact = nodes.find(node => key(cleanProductName(node)) === wanted);
      if (exact) return exact;
      const compatible = nodes
        .filter(node => {
          const current = key(cleanProductName(node));
          return current && current.length >= 5 && (current.includes(wanted) || wanted.includes(current));
        })
        .sort((a, b) => Math.abs(cleanProductName(a).length - expectedName.length) - Math.abs(cleanProductName(b).length - expectedName.length))[0];
      if (compatible) return compatible;
    }

    return nodes.find(node => {
      const text = cleanProductName(node);
      return text && !/^R\$\s*[\d.,]+$/i.test(text) && !/^(adicionar|fechar|voltar|ok!?)(?:\s|$)/i.test(text);
    }) || null;
  }

  function descriptionTextIsNoise(text, expectedName = "") {
    const value = clean(text);
    if (!value || value.length < 6) return true;
    const normalized = norm(value);
    const wanted = key(expectedName);
    if (wanted && key(value) === wanted) return true;
    if (/^R\$\s*[\d.,]+$/i.test(value)) return true;
    if (/^(?:alguma\s+observa[cç][aã]o|observa[cç][aã]o|quantidade|adicionar|fechar|voltar|ok!?|login|carrinho)(?:\?|:|\s|$)/i.test(value)) return true;
    if (/^(?:\+|\-|×|x|\d{1,2})$/.test(value)) return true;
    if (/^(?:ver\s+mais|ver\s+menos)$/i.test(value.replace(/[()]/g, '').trim())) return true;
    if (/^(?:selecione|escolha|adicione)\b/i.test(value) && value.length < 55) return true;
    if (normalized.includes('sem itens no carrinho')) return true;
    return false;
  }

  function descriptionCandidatesFrom(root, expectedName = "") {
    if (!root) return [];
    const selectors = [
      '.item-desc', '.item-description', '.product-description', '.description', '.desc',
      '[class*="description"]', '[class*="descricao"]', '.text-muted',
      'p', 'h6', 'small'
    ];
    const nodes = Array.from(root.querySelectorAll(selectors.join(', ')))
      .filter(visible)
      .filter(node => !node.closest('ul, li, label, button, textarea, select'))
      .filter(node => !node.closest('.price, [class*="price"], [class*="cart"], [class*="quantity"], [class*="observ"]'));

    const parts = [];
    for (const node of nodes) {
      let text = cleanDescription(node);
      if (!text) continue;
      if (expectedName) {
        const escaped = expectedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = clean(text.replace(new RegExp(`^${escaped}\\s*[-–—:]?\\s*`, 'i'), ''));
      }
      if (descriptionTextIsNoise(text, expectedName)) continue;

      // Evita duplicar o mesmo parágrafo quando o tema possui um wrapper e um
      // filho com exatamente o mesmo texto. Quando o wrapper agrega dois
      // parágrafos, ele é mantido por ser mais completo.
      const duplicate = parts.some(existing => existing === text);
      if (duplicate) continue;
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (text.includes(parts[i]) && text.length > parts[i].length + 4) parts.splice(i, 1);
      }
      if (parts.some(existing => existing.includes(text) && existing.length > text.length + 4)) continue;
      parts.push(text);
    }
    return parts;
  }

  function modalDescription(modal, expectedName = "") {
    const body = modal?.querySelector('.modal-body') || modal;
    if (!body) return "";

    // Estrutura atual (2026): o InstaDelivery coloca título e textos no mesmo
    // bloco, mas as descrições podem ser <p>/<small> em vez do antigo h6.
    // Procuramos primeiro no contexto do título para não capturar textos de
    // complementos, observação, quantidade ou botão de adicionar.
    const title = modalTitleNode(body, expectedName);
    const contexts = [];
    if (title) {
      let parent = title.parentElement;
      for (let depth = 0; parent && parent !== body && depth < 3; depth += 1, parent = parent.parentElement) {
        contexts.push(parent);
        if (parent.matches?.('.col-md-10, .col-sm-10, .col-10, .item-desc, .product-info, [class*="detail"]')) break;
      }
    }
    contexts.push(body);

    for (const context of contexts) {
      const parts = descriptionCandidatesFrom(context, expectedName);
      if (!parts.length) continue;
      // No bloco do produto, preserve os parágrafos distintos da descrição.
      // Limite conservador impede que o texto de grupos abaixo seja agregado.
      return clean(parts.slice(0, 3).join(' '));
    }
    return modalNarrativeDescription(modal, expectedName);
  }

  function modalContentSignature(modal, expectedName = "") {
    if (!modal) return "";
    const body = modal.querySelector('.modal-body') || modal;
    const name = key(modalProductName(modal, expectedName));
    const description = modalDescription(modal, expectedName);
    const groups = directGroupRows(body).map(row => {
      const title = groupTitle(row);
      const options = optionNodes(row).map(node => clean(node.textContent || ''));
      return `${key(title)}:${options.join('|')}`;
    });
    return `${name}::${description}::${groups.join('||')}`;
  }

  function modalMatchesPreview(modal, preview) {
    if (!modal || !preview) return false;
    return modalContainsProduct(modal, preview.name);
  }

  const expandedModalKeys = new WeakMap();

  async function expandDescriptionIfNeeded(modal, expectedName = "") {
    if (!modal) return;
    // O vue-js-modal pode reutilizar o mesmo nó DOM para produtos diferentes.
    // Portanto o controle é por modal + produto, não apenas pelo elemento.
    const productKey = key(modalProductName(modal, expectedName) || expectedName || modal.textContent || '');
    if (productKey && expandedModalKeys.get(modal) === productKey) return;

    // Alguns temas atuais renderizam “(Ver mais)” em span/small com @click do Vue,
    // não necessariamente em <a> ou <button>. Aceitamos elementos curtos e
    // clicáveis sem tocar em textos longos da descrição.
    const controls = Array.from(modal.querySelectorAll('a, button, [role="button"], span, small, strong'));
    const more = controls.find(control => {
      const text = clean(control.textContent || '');
      if (!/ver\s+mais/i.test(text) || text.length > 28) return false;
      return /^(?:\(?\s*)?ver\s+mais(?:\s*\)?)?$/i.test(text) || /\(\s*ver\s+mais\s*\)/i.test(text);
    });
    if (!more) {
      if (productKey) expandedModalKeys.set(modal, productKey);
      return;
    }

    const beforeText = clean(modal.textContent || '');
    try { more.click(); } catch (_) { return; }
    await waitFor(() => {
      const after = clean(modal.textContent || '');
      return after !== beforeText || !/ver\s+mais/i.test(clean(more.textContent || ''));
    }, 480, 60);
    await sleep(80);
    if (productKey) expandedModalKeys.set(modal, productKey);
  }

  async function waitFor(predicate, timeoutMs = 4500, intervalMs = 90) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      checkStop();
      try {
        const value = predicate();
        if (value) return value;
      } catch (_) {}
      await sleep(intervalMs);
    }
    return null;
  }

  async function closeModal(modal = null) {
    const target = modal || modalCandidates().slice(-1)[0];
    if (!target) return;

    const box = target.closest('.v--modal-box, .v--modal, [role="dialog"], .modal') || target.parentElement || target;
    const explicitClose = box.querySelector(
      '.btn-close, .close, [data-dismiss="modal"], [aria-label="Close"], [aria-label="Fechar"], .v--modal-close, .modal-close'
    );
    const buttons = Array.from(box.querySelectorAll('button, [role="button"], .close, [data-dismiss="modal"]'));
    const preferred = explicitClose || buttons.find(button => {
      const text = clean(button.textContent).replace(/\s+/g, '');
      return /^(ok!?|fechar|voltar|x|×)$/i.test(text);
    });

    if (preferred) {
      try { preferred.click(); } catch (_) {}
    } else {
      // Alguns temas usam apenas um ícone de "X" dentro de um elemento clicável.
      const icon = box.querySelector('.fa-times, .fa-xmark, [class*="icon-close"], [class*="close-icon"]');
      const iconTarget = icon?.closest?.('button, a, [role="button"], div, span');
      if (iconTarget) {
        try { iconTarget.click(); } catch (_) {}
      } else {
        try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); } catch (_) {}
      }
    }

    await waitFor(() => !visible(target), 900, 70);
  }

  async function closeAllModals() {
    let guard = 0;
    while (modalCandidates().length && guard < 5) {
      guard += 1;
      const target = modalCandidates().slice(-1)[0];
      await closeModal(target);
      await sleep(70);
    }
    return modalCandidates().length === 0;
  }

  async function waitForStableProductModal(preview, timeoutMs = 3200) {
    const started = Date.now();
    let lastSignature = "";
    let stableHits = 0;
    let matchedAt = 0;

    while (Date.now() - started < timeoutMs) {
      checkStop();
      const modal = findProductModal(preview.name, true);
      if (!modal || !modalMatchesPreview(modal, preview)) {
        lastSignature = "";
        stableHits = 0;
        matchedAt = 0;
        await sleep(100);
        continue;
      }

      if (!matchedAt) matchedAt = Date.now();
      await expandDescriptionIfNeeded(modal, preview.name);
      const signature = modalContentSignature(modal, preview.name);
      const description = modalDescription(modal, preview.name);
      const previewWasTruncated = isTruncatedText(preview.description);
      const fullDescriptionReady = !previewWasTruncated || (
        description && !isTruncatedText(description) && description.length >= Math.max(8, preview.description.length - 3)
      );

      if (!signature || !fullDescriptionReady) {
        lastSignature = signature;
        stableHits = 0;
        await sleep(110);
        continue;
      }

      if (signature === lastSignature) stableHits += 1;
      else {
        lastSignature = signature;
        stableHits = 1;
      }

      // O nome pode mudar antes de descrição/complementos terminarem de renderizar.
      // Exigimos conteúdo idêntico em várias leituras e um pequeno tempo mínimo desde
      // a associação exata do modal ao produto clicado para evitar capturar estado intermediário.
      if (stableHits >= 2 && Date.now() - matchedAt >= 260) return modal;
      await sleep(90);
    }

    return null;
  }

  function parsePreview(card) {
    const nameNode = card.querySelector('.itemName, h5.itemName');
    const name = cleanProductName(nameNode);
    const description = cleanDescription(card.querySelector('.item-desc h6, .item-desc, h6'));
    const priceNode = card.querySelector('.price h5, .price');
    const strikeNode = priceNode?.querySelector?.('.strikePrice');
    const original = firstMoney(strikeNode?.textContent || "");

    let current = "";
    if (priceNode) {
      const clone = priceNode.cloneNode(true);
      clone.querySelectorAll('.strikePrice').forEach(el => el.remove());
      current = lastMoney(clone.textContent || "");
    }
    if (!current) current = lastMoney(priceNode?.textContent || "", "0,00");

    const isFromPrice = /a\s+partir\s+de/i.test(clean(priceNode?.textContent || ""));
    const image = imageFrom(card.querySelector('.image-wrap img, img[alt="Item image"], img.image-icon'));

    return {
      card,
      name,
      description,
      value: original || current || "0,00",
      promotional: original && current ? current : "",
      shownValue: current || original || "0,00",
      isFromPrice,
      image,
      imageKey: assetIdentityKey(image),
      identityIds: previewIdentityIds(card)
    };
  }

  function directGroupRows(body) {
    if (!body) return [];
    const found = [];
    const add = node => {
      if (!node || found.includes(node)) return;
      if (node.querySelector('textarea')) return;
      const legacyOptions = node.querySelectorAll('ul > li').length;
      const choices = node.querySelectorAll('input[type="radio"], input[type="checkbox"]').length;
      if (legacyOptions < 1 && choices < 1) return;
      found.push(node);
    };

    // Layout legado: cada grupo é uma .row com <ul><li>.
    Array.from(body.children || []).filter(child => child.matches?.('.row')).forEach(add);
    Array.from(body.querySelectorAll('.row')).forEach(add);

    // Layouts Vue atuais podem trocar <ul><li> por radio/checkbox dentro de
    // form-group/option-group. Subimos até o menor container que engloba o
    // conjunto de escolhas, sem aceitar o modal inteiro como um único grupo.
    const inputs = Array.from(body.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
    for (const input of inputs) {
      let node = input.closest(
        '.form-group, .complement-group, .additional-group, .additionals-group, .option-group, .modifier-group, [class*="complement"], [class*="additional"], [class*="modifier"], .row'
      );
      if (!node) {
        node = input.parentElement;
        while (node && node !== body && node.querySelectorAll('input[type="radio"], input[type="checkbox"]').length < 2) node = node.parentElement;
      }
      if (node && node !== body) add(node);
    }

    // Remove wrappers externos quando um grupo interno já representa as mesmas
    // escolhas. Isso evita duplicação de Complemento.
    return found.filter(node => !found.some(other => other !== node && node.contains(other) &&
      other.querySelectorAll('input[type="radio"], input[type="checkbox"], ul > li').length > 0));
  }

  function optionNodes(row) {
    const lis = Array.from(row?.querySelectorAll?.('ul > li') || []);
    if (lis.length) return lis;

    const nodes = [];
    const inputs = Array.from(row?.querySelectorAll?.('input[type="radio"], input[type="checkbox"]') || []);
    for (const input of inputs) {
      const id = input.id;
      let node = id ? Array.from(row.querySelectorAll('label')).find(label => label.htmlFor === id) : null;
      if (!node) node = input.closest('label, .form-check, .option, [class*="option"], li, .row, .col-12, .col-md-12') || input.parentElement;
      if (node && !nodes.includes(node)) nodes.push(node);
    }
    return nodes;
  }

  function groupTitle(row) {
    if (!row) return "";
    const optionSet = new Set(optionNodes(row));
    const headings = Array.from(row.querySelectorAll('h4, h5, h6, legend, .group-title, .title, strong, label'))
      .filter(node => !Array.from(optionSet).some(option => option === node || option.contains(node)))
      .map(node => clean(node.textContent || ''))
      .filter(text => text && !/^R\$\s*[\d.,]+$/i.test(text) && text.length < 140);
    if (headings.length) return headings[0].replace(/^[•\-\s]+/, '');

    const container = row.querySelector('.col-md-10, .col-sm-10') || row;
    let raw = clean(container.textContent || container.innerText || '');
    for (const option of optionNodes(row)) {
      const optionText = clean(option.textContent || option.innerText || '');
      if (optionText) raw = clean(raw.replace(optionText, ''));
    }
    raw = raw
      .replace(/(?:R\$\s*[\d.,]+\s*)+/gi, ' ')
      .replace(/^[•\-\s]+/, '')
      .trim();
    return clean(raw);
  }

  function optionFromNode(node) {
    const image = bestImageFrom(node, imageFrom(node.querySelector?.('img')));
    const clone = node.cloneNode(true);
    clone.querySelectorAll('img, input, button, i, svg').forEach(el => el.remove());
    const raw = clean(clone.textContent || clone.innerText || "");
    const price = lastMoney(raw, "0,00");
    let name = raw
      .replace(/\s*-\s*R\$\s*[\d.,]+\s*$/i, "")
      .replace(/\s*R\$\s*[\d.,]+\s*$/i, "")
      .replace(/^[•\-\s]+/, '')
      .trim();
    if (!name) name = clean(node.querySelector?.('.item-desc, .name, .title')?.textContent || "").replace(/\s*-\s*$/, "");
    return { nome: name, valor: price || "0,00", imagem: image, disponibilidade: "" };
  }

  function numberFromWords(text) {
    const n = norm(text);
    const words = {
      um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
      seis: 6, sete: 7, oito: 8, nove: 9, dez: 10
    };
    for (const [word, value] of Object.entries(words)) {
      if (new RegExp(`\\b${word}\\b`).test(n)) return value;
    }
    return null;
  }

  function comboTakeQuantity(productName, description = "") {
    const text = norm(`${productName} ${description}`);
    // Promoções do tipo "Compre 3, Leve 4" normalmente usam um único grupo
    // para escolher os sabores de todas as unidades entregues. Nesse cenário,
    // a quantidade correta do complemento é a quantidade após "Leve".
    const match = text.match(/\bcompre\s+(\d+)\s*[,;+\-]?\s*leve\s+(\d+)\b/i);
    if (!match) return null;
    const paid = Number(match[1]);
    const take = Number(match[2]);
    if (!Number.isFinite(paid) || !Number.isFinite(take)) return null;
    if (paid < 1 || take < paid || take > 30) return null;
    return { paid, take };
  }

  function parseLimits(row, title, productName, optionCount, productDescription = "") {
    const rawText = clean(row?.textContent || "");
    const text = norm(`${title} ${rawText}`);
    let min = null;
    let max = null;
    let inferred = false;
    let repeated = false;

    const minMatch = text.match(/(?:minimo|min\.?|selecione\s+no\s+minimo)\D{0,8}(\d+)/i);
    const maxMatch = text.match(/(?:maximo|max\.?|selecione\s+no\s+maximo)\D{0,8}(\d+)/i);
    const untilMatch = text.match(/(?:ate|no maximo)\s+(\d+)/i);
    const chooseMatch = text.match(/(?:escolha|selecione)\s+(\d+)\b/i);

    if (minMatch) min = Number(minMatch[1]);
    if (maxMatch) max = Number(maxMatch[1]);
    if (max === null && untilMatch) max = Number(untilMatch[1]);
    if (chooseMatch) {
      if (min === null) min = Number(chooseMatch[1]);
      if (max === null) max = Number(chooseMatch[1]);
    }

    const radios = row?.querySelectorAll?.('input[type="radio"]')?.length || 0;
    const checks = row?.querySelectorAll?.('input[type="checkbox"]')?.length || 0;
    const numbers = Array.from(row?.querySelectorAll?.('input[type="number"]') || []);
    const plusMinus = Boolean(row?.querySelector?.('.fa-plus, .fa-minus, [class*="plus"], [class*="minus"]'));

    if (radios) {
      max = 1;
      if (min === null && Array.from(row.querySelectorAll('input[type="radio"]')).some(input => input.required)) min = 1;
    }

    if (numbers.length || plusMinus) repeated = true;
    for (const input of numbers) {
      const attrMax = Number(input.getAttribute('max'));
      if (Number.isFinite(attrMax) && attrMax > 0) max = Math.max(max || 0, attrMax);
    }

    if (min === null) {
      if (/opcional|adicione|acrescente|turbine|leve\s*\+\s*\d+|troque\s+por/.test(text)) min = 0;
      else if (/obrigatorio|selecione|escolha|sabores?\s*:/.test(text)) min = 1;
      // Perguntas de preferência ("Como deseja...?", "Como prefere...?")
      // representam uma escolha principal, não um adicional opcional.
      else if (/^como\s+(?:deseja|prefere|quer)\b/.test(norm(title)) && optionCount > 1) {
        min = 1;
        inferred = true;
      }
      // "Deseja X?" continua tratado como adicional opcional.
      else if (/^deseja\b/.test(norm(title))) min = 0;
    }

    if (max === null && /leve\s*\+\s*(\d+)/.test(text)) {
      const match = text.match(/leve\s*\+\s*(\d+)/);
      max = Number(match?.[1] || 1);
    }

    if (max === null && /sabores?/.test(text)) {
      const combo = comboTakeQuantity(productName, productDescription);
      if (combo) {
        // Ex.: "Compre 3, Leve 4" => o cliente recebe 4 unidades e o grupo
        // de sabores precisa aceitar exatamente 4 escolhas, com repetição.
        max = combo.take;
        min = combo.take;
        repeated = true;
        inferred = true;
      }
    }

    if (max === null && /sabores?/.test(text)) {
      const productQty = norm(productName).match(/^\s*(\d+)\b/);
      const qty = Number(productQty?.[1]);
      if (Number.isFinite(qty) && qty > 1 && qty <= 20) {
        max = qty;
        min = min === null ? qty : Math.max(min, Math.min(qty, max));
        repeated = true;
        inferred = true;
      }
    }

    if (max === null) {
      const wordCount = numberFromWords(title);
      if (wordCount && /escolha|selecione|sabores?/.test(text)) {
        max = wordCount;
        if (min === null) min = wordCount;
        inferred = true;
      }
    }

    if (max === null) {
      max = 1;
      inferred = true;
    }
    if (min === null) {
      min = 0;
      inferred = true;
    }

    min = Math.max(0, Math.min(Number(min) || 0, Math.max(1, Number(max) || 1)));
    max = Math.max(1, Number(max) || 1);

    if (!repeated && checks && max > 1) repeated = false;
    if (max > optionCount && !repeated && optionCount > 0) max = optionCount;

    return {
      min,
      max,
      repeated,
      inferred,
      type: max <= 1
        ? "Apenas uma opcao"
        : repeated
          ? "Mais de uma opcao com repeticao"
          : "Mais de uma opcao sem repeticao"
    };
  }

  function identifyPriceDefiningGroup(groups, preview) {
    if (!preview.isFromPrice || !groups.length) return -1;
    const start = moneyNumber(preview.shownValue);
    if (!Number.isFinite(start) || start <= 0) return -1;

    let bestIndex = -1;
    let bestScore = Infinity;

    groups.forEach((group, index) => {
      const prices = group.options
        .map(option => moneyNumber(option.valor))
        .filter(value => Number.isFinite(value) && value > 0);
      if (!prices.length) return;
      const minPrice = Math.min(...prices);
      const ratio = minPrice / start;
      if (ratio < 0.55 || ratio > 2.5) return;
      const score = Math.abs(minPrice - start);
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });

    return bestIndex;
  }

  function applyPriceDefiningGroup(groups, preview) {
    const priceDefiningIndex = identifyPriceDefiningGroup(groups, preview);
    if (priceDefiningIndex < 0) return -1;

    const priceGroup = groups[priceDefiningIndex];
    priceGroup.calculoComplementos = "Mais cara";

    // Se o preço do Produto foi zerado porque este grupo define o valor
    // (casos "A partir de"), escolher nenhuma opção criaria um item de R$ 0,00.
    // Portanto o grupo definidor de preço é sempre obrigatório.
    if (priceGroup.limits.min < 1) {
      priceGroup.limits.min = 1;
      priceGroup.limits.inferred = true;
      priceGroup.limits.priceRequired = true;
    }
    if (priceGroup.limits.max < 1) priceGroup.limits.max = 1;
    priceGroup.limits.type = priceGroup.limits.max <= 1
      ? "Apenas uma opcao"
      : priceGroup.limits.repeated
        ? "Mais de uma opcao com repeticao"
        : "Mais de uma opcao sem repeticao";

    return priceDefiningIndex;
  }

  const STRUCTURED_NAME_KEY = /(?:^|[_-])(?:name|nome|title|titulo|productname|itemname|product_name|item_name|nm_item|nm_produto)(?:$|[_-])/i;
  const STRUCTURED_DESCRIPTION_KEY = /(?:description|descricao|descri[cç][aã]o|details?|detail|subtitle|subtitulo|texto|text|observacao)/i;
  const STRUCTURED_IMAGE_KEY = /(?:image|imagem|photo|foto|picture|thumb|thumbnail|urlimage|imageurl)/i;
  const STRUCTURED_GROUP_CONTEXT = /(?:complement|adicion|opcion|option|modifier|addon|additional|choice|extra|sabor|tamanho|variant|variation|escolha)/i;
  const STRUCTURED_OPTIONS_KEY = /(?:^|[_-])(?:options?|opcoes?|op[cç][oõ]es|items?|itens?|choices?|values?|additionals?|addons?|modifiers?|complements?|sabores?|tamanhos?|variants?)(?:$|[_-])/i;
  const STRUCTURED_MIN_KEY = /^(?:min|minimum|minimo|minimumQuantity|minQuantity|minSelections|minSelection|minimumSelections|minAllowed|minOptions|qtdMinima|quantidadeMinima)$/i;
  const STRUCTURED_MAX_KEY = /^(?:max|maximum|maximo|maximumQuantity|maxQuantity|maxSelections|maxSelection|maximumSelections|maxAllowed|maxOptions|qtdMaxima|quantidadeMaxima)$/i;
  const STRUCTURED_PRICE_KEY = /(?:^|[_-])(?:price|preco|valor|value|amount|additionalprice|extraprice|unitprice|saleprice|currentprice|pricecents|valuecents)(?:$|[_-])/i;

  function parseJsonLoose(raw) {
    let text = String(raw || "").trim();
    if (!text) return null;
    if (text.startsWith(")]}'")) {
      const pos = text.indexOf("\n");
      text = pos >= 0 ? text.slice(pos + 1).trim() : text.slice(4).trim();
    }
    for (let pass = 0; pass < 2; pass += 1) {
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed === "string" && /^[\[{]/.test(parsed.trim())) {
          text = parsed.trim();
          continue;
        }
        return parsed;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function structuredNameValues(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const values = [];
    for (const [prop, value] of Object.entries(obj)) {
      if (!STRUCTURED_NAME_KEY.test(prop) || !["string", "number"].includes(typeof value)) continue;
      const text = clean(value);
      if (text && text.length <= 320) values.push(text);
    }
    return values;
  }

  function structuredNameMatchKind(obj, productName) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "none";
    const wanted = key(productName);
    if (!wanted) return "none";
    let partial = false;
    for (const name of structuredNameValues(obj)) {
      const current = key(name);
      if (!current) continue;
      if (current === wanted) return "exact";
      if (current.length >= 6 && wanted.length >= 6 && (current.includes(wanted) || wanted.includes(current))) partial = true;
    }
    return partial ? "partial" : "none";
  }

  function assetIdentityKey(value) {
    const raw = clean(value);
    if (!raw) return "";
    try {
      const url = new URL(raw, location.href);
      const file = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
      return key(file.replace(/_\d+_\d+(?=\.[a-z0-9]+$)/i, "").replace(/\.[a-z0-9]+$/i, ""));
    } catch (_) {
      return key(raw.replace(/[?#].*$/, "").split("/").pop() || "");
    }
  }

  function previewIdentityIds(card) {
    const ids = new Set();
    if (!card) return [];
    const attrs = ["data-product-id", "data-productid", "data-item-id", "data-itemid", "data-produto-id", "data-id"];
    const nodes = [card, ...Array.from(card.querySelectorAll("[data-product-id], [data-productid], [data-item-id], [data-itemid], [data-produto-id], [data-id]"))].slice(0, 30);
    for (const node of nodes) {
      for (const attr of attrs) {
        const value = clean(node?.getAttribute?.(attr) || "");
        if (value && value.length <= 120) ids.add(value.toLowerCase());
      }
    }
    return Array.from(ids);
  }

  function structuredExplicitIds(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const ids = new Set();
    for (const [prop, value] of Object.entries(obj)) {
      if (!/(?:^(?:id|uuid)$|(?:product|produto|item)[_-]?id$|^id[_-]?(?:product|produto|item)$)/i.test(prop)) continue;
      if (!["string", "number"].includes(typeof value)) continue;
      const text = clean(value).toLowerCase();
      if (text && text.length <= 120) ids.add(text);
    }
    return Array.from(ids);
  }

  function structuredPartialIdentitySafe(obj, preview) {
    if (!obj || !preview) return false;
    const previewIds = new Set((preview.identityIds || []).map(value => clean(value).toLowerCase()).filter(Boolean));
    if (previewIds.size) {
      const objectIds = structuredExplicitIds(obj);
      if (objectIds.some(value => previewIds.has(value))) return true;
    }

    // Sem ID exposto no card, a imagem original é um fingerprint muito mais
    // seguro que apenas o prefixo do nome. Isso separa, por exemplo, produto
    // individual de versões "Serve X pessoas" e variantes com recheio.
    const previewImageKey = preview.imageKey || assetIdentityKey(preview.image || "");
    const objectImageKey = assetIdentityKey(structuredImageFrom(obj));
    if (previewImageKey && objectImageKey && previewImageKey === objectImageKey) return true;

    return false;
  }

  function structuredObjectScore(obj, productName, allowPartial = false) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return 0;
    const matchKind = structuredNameMatchKind(obj, productName);
    if (matchKind === "none" || (matchKind === "partial" && !allowPartial)) return 0;

    // Nome exato é a identidade primária. Match parcial nunca concorre com um
    // match exato; ele só pode ser usado explicitamente por um fallback seguro.
    let score = matchKind === "exact" ? 120 : 52;
    for (const [prop, value] of Object.entries(obj)) {
      if (STRUCTURED_DESCRIPTION_KEY.test(prop) && typeof value === "string" && clean(value).length >= 6) score += 14;
      if (STRUCTURED_IMAGE_KEY.test(prop) && typeof value === "string" && /https?:|\/|\.(?:png|jpe?g|webp)/i.test(value)) score += 7;
      if (STRUCTURED_GROUP_CONTEXT.test(prop) && (Array.isArray(value) || (value && typeof value === "object"))) score += 18;
    }
    return score;
  }

  function collectStructuredProductObjects(root, productName, source = "unknown", options = {}) {
    const allowPartial = options?.allowPartial === true;
    const preview = options?.preview || null;
    const results = [];
    const seen = new WeakSet();
    const signatures = new Set();
    let visited = 0;

    const walk = (value, path = "root", depth = 0) => {
      if (!value || typeof value !== "object" || depth > 10 || visited > 26000 || results.length >= 28) return;
      if (value.nodeType || value === window || value === document || seen.has(value)) return;
      seen.add(value);
      visited += 1;

      if (!Array.isArray(value)) {
        const matchKind = structuredNameMatchKind(value, productName);
        const score = structuredObjectScore(value, productName, allowPartial);
        const partialSafe = matchKind !== "partial" || structuredPartialIdentitySafe(value, preview);
        if (score >= (matchKind === "exact" ? 70 : 50) && partialSafe) {
          let signature = "";
          try { signature = JSON.stringify(value).slice(0, 7000); } catch (_) {}
          if (!signature || !signatures.has(signature)) {
            if (signature) signatures.add(signature);
            results.push({ score, path, source, matchKind, data: value });
          }
        }
      }

      if (Array.isArray(value)) {
        for (let i = 0; i < Math.min(value.length, 160); i += 1) walk(value[i], `${path}[${i}]`, depth + 1);
        return;
      }
      for (const [prop, child] of Object.entries(value)) {
        if (!child || typeof child !== "object" || typeof child === "function") continue;
        if (/^(?:window|document|ownerDocument|parentNode|nextSibling|previousSibling|__ob__|_watcher|_watchers)$/i.test(prop)) continue;
        walk(child, `${path}.${prop}`, depth + 1);
      }
    };

    walk(root);
    return results.sort((a, b) => b.score - a.score);
  }

  function absoluteAssetUrl(value) {
    const raw = clean(value);
    if (!raw || /^data:/i.test(raw)) return "";
    try { return new URL(raw, location.href).href; }
    catch (_) { return raw; }
  }

  function structuredDescriptionParts(obj, productName = "") {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const parts = [];
    for (const [prop, value] of Object.entries(obj)) {
      if (!STRUCTURED_DESCRIPTION_KEY.test(prop) || typeof value !== "string") continue;
      const text = clean(value)
        .replace(/<br\s*\/?>(?:\s*)/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (descriptionTextIsNoise(text, productName) || text.length > 12000) continue;
      if (parts.some(existing => existing === text || existing.includes(text))) continue;
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (text.includes(parts[i]) && text.length > parts[i].length + 5) parts.splice(i, 1);
      }
      parts.push(text);
    }
    return parts;
  }

  function structuredImageFrom(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "";
    const candidates = [];
    for (const [prop, value] of Object.entries(obj)) {
      if (!STRUCTURED_IMAGE_KEY.test(prop)) continue;
      if (typeof value === "string") {
        const url = absoluteAssetUrl(value);
        if (url && /https?:|\.(?:png|jpe?g|webp)(?:\?|$)/i.test(url)) candidates.push(url);
      } else if (value && typeof value === "object") {
        for (const nestedKey of ["url", "src", "path", "original", "large", "medium"]) {
          if (typeof value[nestedKey] !== "string") continue;
          const url = absoluteAssetUrl(value[nestedKey]);
          if (url) candidates.push(url);
        }
      }
    }
    return candidates.sort((a, b) => {
      const aTiny = /_75_75|thumb|thumbnail/i.test(a) ? 1 : 0;
      const bTiny = /_75_75|thumb|thumbnail/i.test(b) ? 1 : 0;
      return aTiny - bTiny;
    })[0] || "";
  }

  function primitiveNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value === "string") return moneyNumber(value);
    if (value && typeof value === "object") {
      for (const keyName of ["value", "amount", "price", "valor", "current", "total"]) {
        if (value[keyName] !== undefined) {
          const n = primitiveNumber(value[keyName]);
          if (Number.isFinite(n)) return n;
        }
      }
    }
    return NaN;
  }

  function directPriceInfo(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    for (const [prop, value] of Object.entries(obj)) {
      if (!STRUCTURED_PRICE_KEY.test(prop)) continue;
      const n = primitiveNumber(value);
      if (Number.isFinite(n)) return { value: n, key: prop };
    }
    return null;
  }

  function structuredMoneyScale(obj, preview) {
    const direct = directPriceInfo(obj);
    const shown = moneyNumber(preview?.shownValue || preview?.value || "");
    if (!direct || !Number.isFinite(shown) || shown <= 0 || direct.value <= 0) return 1;
    const ratio = direct.value / shown;
    if (ratio > 98 && ratio < 102) return 100;
    return 1;
  }

  function formatStructuredMoney(value, keyName = "", scale = 1) {
    let n = primitiveNumber(value);
    if (!Number.isFinite(n)) return "0,00";
    if (/cent|centavo/i.test(keyName)) n /= 100;
    else if (scale > 1) n /= scale;
    if (Math.abs(n) < 0.0001) return "0,00";
    return n.toFixed(2).replace(".", ",");
  }

  function structuredLabel(obj) {
    if (!obj || typeof obj !== "object") return "";
    for (const keyName of ["name", "nome", "title", "titulo", "label", "question", "pergunta", "displayName", "text", "texto"]) {
      const value = obj[keyName];
      if (!["string", "number"].includes(typeof value)) continue;
      const text = clean(value);
      if (text && text.length <= 220) return text;
    }
    return "";
  }

  function structuredOption(option, scale = 1) {
    if (typeof option === "string") {
      const name = clean(option);
      return name ? { nome: name, valor: "0,00", imagem: "", disponibilidade: "" } : null;
    }
    if (!option || typeof option !== "object" || Array.isArray(option)) return null;
    const name = structuredLabel(option);
    if (!name || name.length > 260) return null;

    let priceValue = null;
    let priceKey = "";
    for (const [prop, value] of Object.entries(option)) {
      if (!STRUCTURED_PRICE_KEY.test(prop)) continue;
      const n = primitiveNumber(value);
      if (!Number.isFinite(n)) continue;
      priceValue = value;
      priceKey = prop;
      break;
    }

    return {
      nome: name,
      valor: priceValue === null ? "0,00" : formatStructuredMoney(priceValue, priceKey, scale),
      imagem: structuredImageFrom(option),
      disponibilidade: ""
    };
  }

  function structuredBound(obj, regex) {
    for (const [prop, value] of Object.entries(obj || {})) {
      if (!regex.test(prop)) continue;
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return null;
  }

  function structuredLimits(group, title, productName, optionCount, description = "") {
    let min = structuredBound(group, STRUCTURED_MIN_KEY);
    let max = structuredBound(group, STRUCTURED_MAX_KEY);
    let repeated = false;
    let inferred = false;

    const required = group?.required === true || group?.mandatory === true || group?.isRequired === true || Number(group?.required) === 1;
    if (min === null && required) min = 1;

    for (const keyName of ["allowRepeat", "allowsRepeat", "repeatable", "canRepeat", "allowDuplicates", "allowsDuplicates"]) {
      const value = group?.[keyName];
      if (value === true || value === 1 || String(value).toLowerCase() === "true") repeated = true;
    }

    const typeHint = norm(`${group?.type || ""} ${group?.selectionType || ""} ${group?.mode || ""}`);
    if (/radio|single|singlechoice|unica/.test(typeHint)) max = 1;
    if (/multi|multiple|checkbox/.test(typeHint) && max === null) max = Math.max(1, optionCount);

    if (max === null) {
      const combo = comboTakeQuantity(productName, description);
      if (combo && /sabor/.test(norm(title))) {
        min = combo.take;
        max = combo.take;
        repeated = true;
      } else {
        max = 1;
        inferred = true;
      }
    }
    if (min === null) {
      const titleNorm = norm(title);
      min = /^como\s+(?:deseja|prefere|quer)\b/.test(titleNorm) ? 1 : 0;
      inferred = true;
    }

    max = Math.max(1, Math.floor(Number(max) || 1));
    min = Math.max(0, Math.min(Math.floor(Number(min) || 0), max));
    if (!repeated && optionCount > 0 && max > optionCount) max = optionCount;

    return {
      min,
      max,
      repeated,
      inferred,
      type: max <= 1
        ? "Apenas uma opcao"
        : repeated
          ? "Mais de uma opcao com repeticao"
          : "Mais de uma opcao sem repeticao"
    };
  }

  function extractStructuredGroups(productObject, preview, description = "") {
    if (!productObject || typeof productObject !== "object") return [];
    const groups = [];
    const signatures = new Set();
    const seen = new WeakSet();
    const scale = structuredMoneyScale(productObject, preview);

    const maybeGroup = (obj, path) => {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
      const title = structuredLabel(obj);
      const hasBounds = structuredBound(obj, STRUCTURED_MIN_KEY) !== null || structuredBound(obj, STRUCTURED_MAX_KEY) !== null;
      const required = obj.required === true || obj.mandatory === true || obj.isRequired === true;

      for (const [prop, value] of Object.entries(obj)) {
        if (!Array.isArray(value) || !value.length || !STRUCTURED_OPTIONS_KEY.test(prop)) continue;
        const context = norm(`${path} ${prop} ${title} ${obj.type || ""} ${obj.selectionType || ""}`);
        if (!STRUCTURED_GROUP_CONTEXT.test(context) && !hasBounds && !required) continue;

        // Arrays como `complements`/`modifierGroups` normalmente contêm
        // OUTROS GRUPOS, não opções. Se a maioria dos elementos possui uma
        // sublista de opções, deixamos a recursão chegar nesses grupos internos.
        const nestedGroups = value.filter(entry => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          return Object.entries(entry).some(([childKey, childValue]) =>
            Array.isArray(childValue) && childValue.length && STRUCTURED_OPTIONS_KEY.test(childKey)
          );
        }).length;
        if (nestedGroups >= Math.ceil(value.length / 2)) continue;

        const options = value.map(option => structuredOption(option, scale)).filter(Boolean);
        if (!options.length) continue;
        if (options.length > 120) continue;

        const groupName = title || clean(prop).replace(/[_-]+/g, " ") || "Complementos";
        const limits = structuredLimits(obj, groupName, preview?.name || "", options.length, description);
        const signature = `${key(groupName)}|${limits.min}|${limits.max}|${options.map(option => `${key(option.nome)}:${option.valor}`).join(";")}`;
        if (signatures.has(signature)) continue;
        signatures.add(signature);
        groups.push({
          nome: groupName,
          options,
          limits,
          calculoComplementos: "Soma",
          source: "native"
        });
      }
    };

    const walk = (value, path = "product", depth = 0) => {
      if (!value || typeof value !== "object" || depth > 7 || seen.has(value) || groups.length >= 40) return;
      seen.add(value);
      if (!Array.isArray(value)) maybeGroup(value, path);
      if (Array.isArray(value)) {
        for (let i = 0; i < Math.min(value.length, 150); i += 1) walk(value[i], `${path}[${i}]`, depth + 1);
        return;
      }
      for (const [prop, child] of Object.entries(value)) {
        if (!child || typeof child !== "object") continue;
        walk(child, `${path}.${prop}`, depth + 1);
      }
    };

    walk(productObject);
    return groups;
  }

  function nativeDetailFromSnapshot(snapshot, preview, forbiddenDescriptions = []) {
    if (!snapshot || !preview?.name) return null;
    const candidates = [];

    const vueMatches = Array.isArray(snapshot.vueMatches) ? snapshot.vueMatches : [];
    const captures = Array.isArray(snapshot.captures) ? snapshot.captures : [];

    const collectCandidates = allowPartial => {
      const collected = [];
      for (const match of vueMatches) {
        const data = match?.data || match;
        if (!data || typeof data !== "object") continue;
        collected.push(...collectStructuredProductObjects(data, preview.name, "vue", { allowPartial, preview }));
        const directKind = structuredNameMatchKind(data, preview.name);
        const directScore = structuredObjectScore(data, preview.name, allowPartial);
        if (directScore >= (directKind === "exact" ? 70 : 50) && (directKind !== "partial" || structuredPartialIdentitySafe(data, preview))) {
          collected.push({
            score: Math.max(directScore, Number(match?.score || 0)),
            source: "vue",
            matchKind: directKind,
            path: match?.path || "bridge.vue",
            data
          });
        }
      }

      for (const capture of captures) {
        const payload = parseJsonLoose(capture?.body || "");
        if (!payload || typeof payload !== "object") continue;
        const found = collectStructuredProductObjects(payload, preview.name, "network", { allowPartial, preview });
        for (const item of found) item.captureUrl = capture?.url || "";
        collected.push(...found);
      }
      return collected;
    };

    // Primeira passagem: somente identidade exata. Match parcial é um último
    // recurso e só entra quando possui evidência independente (ID ou imagem).
    candidates.push(...collectCandidates(false));
    if (!candidates.length) candidates.push(...collectCandidates(true));
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score);

    const uniqueCandidates = [];
    const signatures = new Set();
    for (const candidate of candidates) {
      let signature = "";
      try { signature = JSON.stringify(candidate.data).slice(0, 5000); } catch (_) {}
      if (signature && signatures.has(signature)) continue;
      if (signature) signatures.add(signature);
      uniqueCandidates.push(candidate);
      if (uniqueCandidates.length >= 16) break;
    }

    let description = "";
    let image = "";
    let groups = [];
    let fromVue = false;
    let fromNetwork = false;

    for (const candidate of uniqueCandidates) {
      if (candidate.source === "vue") fromVue = true;
      if (candidate.source === "network") fromNetwork = true;

      const parts = structuredDescriptionParts(candidate.data, preview.name)
        .filter(part => !descriptionEqualsForbidden(part, forbiddenDescriptions));
      if (parts.length) {
        const combined = clean(parts.slice(0, 4).join(" "));
        if (!description || (!isTruncatedText(combined) && isTruncatedText(description)) || combined.length > description.length) {
          description = combined;
        }
      }

      if (!image) image = structuredImageFrom(candidate.data);
      const candidateGroups = extractStructuredGroups(candidate.data, preview, description || preview.description || "");
      if (candidateGroups.length) groups = mergeComplementGroups(groups, candidateGroups);
    }

    return {
      name: preview.name,
      description,
      image,
      groups,
      fromVue,
      fromNetwork,
      candidateCount: uniqueCandidates.length,
      totalCaptures: Number(snapshot.totalCaptures || 0),
      usedPartialFallback: uniqueCandidates.some(candidate => candidate.matchKind === "partial")
    };
  }

  function mergeComplementGroups(primary = [], secondary = []) {
    const result = primary.map(group => ({ ...group }));
    const signature = group => `${key(group?.nome || "")}|${(group?.options || []).map(option => key(option?.nome || "")).sort().join(";")}`;
    const bySignature = new Map(result.map((group, index) => [signature(group), index]));
    const byName = new Map(result.map((group, index) => [key(group?.nome || ""), index]));

    for (const group of secondary) {
      if (!group?.nome || !Array.isArray(group.options) || !group.options.length) continue;
      const sig = signature(group);
      if (bySignature.has(sig)) {
        if (group.source === 'catalog-api') result[bySignature.get(sig)] = group;
        continue;
      }
      const nameKey = key(group.nome);
      const existingIndex = byName.get(nameKey);
      if (existingIndex !== undefined) {
        const existing = result[existingIndex];
        if (group.source === 'catalog-api' || (group.options?.length || 0) > (existing.options?.length || 0)) result[existingIndex] = group;
        continue;
      }
      bySignature.set(sig, result.length);
      byName.set(nameKey, result.length);
      result.push(group);
    }
    return result;
  }

  function descriptionEqualsForbidden(value, forbiddenDescriptions = []) {
    const current = key(value);
    if (!current) return false;
    return forbiddenDescriptions
      .map(clean)
      .filter(Boolean)
      .some(forbidden => key(forbidden) === current);
  }

  function chooseDescription(values = [], forbiddenDescriptions = [], productName = "") {
    const candidates = values
      .map(clean)
      .filter(value => value && !descriptionTextIsNoise(value, productName))
      .filter(value => !descriptionEqualsForbidden(value, forbiddenDescriptions));
    if (!candidates.length) return "";
    candidates.sort((a, b) => {
      const aTruncated = isTruncatedText(a) ? 1 : 0;
      const bTruncated = isTruncatedText(b) ? 1 : 0;
      if (aTruncated !== bTruncated) return aTruncated - bTruncated;
      return b.length - a.length;
    });
    return candidates[0];
  }

  // O InstaDelivery expõe botões internos "+" para adicionar o tamanho escolhido.
  // Esses botões não são grupos de complementos: quando o tamanho real já está
  // presente no mesmo produto, remover APENAS o espelho sem preço.
  function removeMirroredSizeButtons(groups = []) {
    const namedGroups = groups.filter(group =>
      key(group?.nome || "") !== "" && clean(group?.nome || "") !== "+" &&
      Array.isArray(group?.options) && group.options.length
    );
    const pricedOptions = new Set(namedGroups.flatMap(group =>
      (group.options || []).filter(option => moneyNumber(option.valor) > 0).map(option => key(option.nome))
    ));
    return groups.filter(group => {
      if (clean(group?.nome || "") !== "+") return true;
      if (!Array.isArray(group.options) || group.options.length !== 1) return true;
      const option = group.options[0];
      // Sem grupo correspondente validado, manter: não descartar complementos reais.
      if (moneyNumber(option?.valor) !== 0) return true;
      return !pricedOptions.has(key(option?.nome || ""));
    });
  }

  function mergeDetailSources(preview, domDetail = null, nativeDetail = null, forbiddenDescriptions = []) {
    const description = chooseDescription([
      nativeDetail?.description,
      domDetail?.description,
      preview?.description
    ], forbiddenDescriptions, preview?.name || "");
    const image = nativeDetail?.image || domDetail?.image || preview?.image || "";
    const groups = removeMirroredSizeButtons(mergeComplementGroups(domDetail?.groups || [], nativeDetail?.groups || []));
    const merged = {
      name: preview?.name || domDetail?.name || nativeDetail?.name || "",
      description,
      image,
      groups,
      priceDefiningIndex: -1,
      native: nativeDetail || null,
      dom: domDetail || null
    };
    merged.priceDefiningIndex = applyPriceDefiningGroup(merged.groups, preview);
    return merged;
  }

  function modalNarrativeDescription(modal, expectedName = "") {
    if (!modal) return "";
    const title = modalTitleNode(modal, expectedName);
    const stopNodes = Array.from(modal.querySelectorAll('textarea, input[type="number"], .quantity, [class*="quantity"], button'));
    const firstStop = stopNodes.find(node => visible(node)) || null;
    const candidates = [];
    const nodes = Array.from(modal.querySelectorAll('p, h6, small, span, div'));

    for (const node of nodes) {
      if (!visible(node) || node === title || node.contains(title)) continue;
      if (node.querySelector('textarea, input, button, select, ul, li')) continue;
      if (title && !(title.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (firstStop && (node.compareDocumentPosition(firstStop) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
      const text = cleanDescription(node);
      if (descriptionTextIsNoise(text, expectedName) || text.length < 8 || text.length > 2000) continue;
      if (/^R\$\s*[\d.,]+$/i.test(text)) continue;
      if (candidates.some(existing => existing === text || existing.includes(text))) continue;
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        if (text.includes(candidates[i]) && text.length > candidates[i].length + 5) candidates.splice(i, 1);
      }
      candidates.push(text);
      if (candidates.length >= 4) break;
    }
    return clean(candidates.join(" "));
  }


  function parseModal(modal, preview) {
    const body = modal?.querySelector('.modal-body') || modal;
    // O card é a fonte autoritativa para o nome. A estrutura do modal mudou entre
    // temas e algumas lojas colocam a descrição antes do título no DOM.
    const modalName = preview.name;

    const description = modalDescription(modal, preview.name) || preview.description;
    const image = bestImageFrom(body, preview.image) || preview.image;

    const groups = directGroupRows(body).map(row => {
      const title = groupTitle(row);
      const options = optionNodes(row).map(optionFromNode).filter(option => option.nome);
      if (!title || !options.length) return null;
      const limits = parseLimits(row, title, modalName, options.length, description);
      return {
        nome: title,
        options,
        limits,
        calculoComplementos: "Soma"
      };
    }).filter(Boolean);

    const priceDefiningIndex = applyPriceDefiningGroup(groups, preview);

    return {
      name: modalName,
      description,
      image,
      groups,
      priceDefiningIndex
    };
  }

  async function openProduct(preview) {
    checkStop();
    const maxAttempts = 2;
    let lastNativeSnapshot = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      checkStop();
      await closeAllModals();

      preview.card.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
      await sleep(attempt === 1 ? 70 : 120);

      const clickTargets = [
        preview.card.querySelector('.col-md-12.nopadding.mb-4'),
        preview.card.querySelector('.img-item'),
        preview.card.querySelector('.itemName'),
        preview.card
      ].filter(Boolean);
      const target = clickTargets[Math.min(attempt - 1, clickTargets.length - 1)] || preview.card;
      const clickedAt = Date.now();
      try { target.click(); } catch (_) {}

      const appeared = await waitFor(() => {
        const candidates = modalCandidates();
        return candidates.find(candidate => modalMatchesPreview(candidate, preview)) || (candidates.length ? candidates[candidates.length - 1] : null);
      }, attempt === 1 ? 1500 : 1900, 70);

      if (appeared) {
        const modal = await waitForStableProductModal(preview, attempt === 1 ? 2800 : 3400);
        lastNativeSnapshot = await requestNativeSnapshot(preview.name, clickedAt - 700);
        if (modal) return { modal, attempts: attempt, nativeSnapshot: lastNativeSnapshot };

        const fallback = modalCandidates().slice().reverse().find(candidate => modalMatchesPreview(candidate, preview));
        if (fallback) {
          await expandDescriptionIfNeeded(fallback, preview.name);
          await sleep(160);
          // Faz uma segunda leitura do estado Vue depois do "Ver mais" para
          // capturar a descrição já expandida quando o componente a atualiza.
          lastNativeSnapshot = await requestNativeSnapshot(preview.name, clickedAt - 700) || lastNativeSnapshot;
          return { modal: fallback, attempts: attempt, relaxed: true, nativeSnapshot: lastNativeSnapshot };
        }
      } else {
        // Mesmo sem um modal reconhecido, o clique pode ter disparado uma API ou
        // atualizado o produto selecionado no Vue. O bridge permite recuperar
        // esses dados sem depender da marcação visual do tema.
        lastNativeSnapshot = await requestNativeSnapshot(preview.name, clickedAt - 700) || lastNativeSnapshot;
      }

      await closeAllModals();
      await sleep(90 * attempt);
    }

    return { modal: null, attempts: maxAttempts, nativeSnapshot: lastNativeSnapshot };
  }

  function categoryName(card) {
    return clean(card.querySelector('.group-image-name')?.textContent || "");
  }

  function categoryDescription(card) {
    return cleanDescription(card?.querySelector?.('.group-description-whitespace, .group-description, [class*="group-description"]'));
  }

  function categoryProductCards(card) {
    // Alpha 0.8.127: a InstaDelivery passou a renderizar o próprio
    // `.item-container` como raiz do produto, sem o antigo filho `.item`.
    // Preferimos o container quando ele já contém um nome de produto; isso
    // mantém compatibilidade com a estrutura nova e também com lojas antigas.
    const containers = Array.from(card.querySelectorAll('.item-container'))
      .filter(container => container.querySelector('.itemName, h5.itemName'));
    if (containers.length) return Array.from(new Set(containers));

    // Fallback legado para snapshots/lojas que ainda usam `.item` interno.
    const primary = Array.from(card.querySelectorAll('.item-container > .item, .item-container .col-md-12.item'));
    if (primary.length) return Array.from(new Set(primary));
    return Array.from(new Set(card.querySelectorAll('.item-container .item')));
  }

  function isInformationalCategory(name, previews) {
    if (norm(name) !== "informacoes" && norm(name) !== "informacao") return false;
    if (!previews.length) return true;
    return previews.every(preview => {
      const value = moneyNumber(preview.shownValue);
      return Number.isFinite(value) && value === 0;
    });
  }

  async function loadAllCatalog() {
    let lastHeight = 0;
    let stable = 0;
    let cycles = 0;

    while (stable < 3 && cycles < 18) {
      checkStop();
      cycles += 1;
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(500);
      const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      if (height === lastHeight) stable += 1;
      else stable = 0;
      lastHeight = height;
    }

    window.scrollTo(0, 0);
    await sleep(180);
    return cycles;
  }

  // 0.8.169: reconcilia o catálogo renderizado com o JSON integral da própria loja.
  // Não confunde "linhas" da planilha com quantidade de produtos.
  async function authoritativeCatalog() {
    const snapshot = await requestNativeSnapshot("", 0);
    const captures = Array.isArray(snapshot?.captures) ? snapshot.captures : [];
    for (const capture of captures.slice().reverse()) {
      if (!/\/api\/stores\/by-slug\//i.test(capture?.url || "")) continue;
      try {
        const json = JSON.parse(capture.body || "{}");
        if (!Array.isArray(json.groups)) continue;
        return json.groups;
      } catch (_) {}
    }
    return null;
  }

  function authoritativePreview(item, category = "") {
    const price = Number(item?.price1 ?? item?.from_price ?? 0);
    const from = Number(item?.from_price ?? 0);
    const hasVariants = Array.isArray(item?.complementos) && item.complementos.some(group =>
      Array.isArray(group?.complements) && group.complements.length && Number(group.min) > 0 &&
      group.complements.some(option => Number(option.price) > 0)
    );
    const priceValue = hasVariants && from > 0 ? from : price;
    const formatted = Number.isFinite(priceValue) ? priceValue.toFixed(2).replace('.', ',') : '0,00';
    const image = clean(item?.image || '');
    return {
      card: null, name: clean(item?.name || ''), description: clean(item?.description || ''),
      value: formatted, shownValue: formatted, promotional: '',
      isFromPrice: Boolean(hasVariants && from > 0 && price === 0),
      image, imageKey: assetIdentityKey(image), identityIds: [String(item?.id || '')],
      nativeItem: item, nativeCategory: category
    };
  }

  function authoritativeGroups(item, preview) {
    const raw = Array.isArray(item?.complementos) ? item.complementos : [];
    return raw.filter(group => group && !group.deleted_at).map(group => {
      const options = (Array.isArray(group.complements) ? group.complements : [])
        .filter(option => option && !option.deleted_at && Number(option.is_invisible || 0) !== 1)
        .sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
        .map(option => ({
          nome: clean(option.name || ''),
          valor: Number(option.price || 0).toFixed(2).replace('.', ','),
          imagem: clean(option.image || ''), disponibilidade: ''
        })).filter(option => option.nome);
      if (!options.length) return null;
      const nome = clean(group.name || 'Complementos');
      const limits = structuredLimits(group, nome, preview.name, options.length, preview.description);
      // A plataforma informa diretamente min/max; não inferir limites do modal fechado.
      return { nome, options, limits, calculoComplementos: 'Soma', source: 'catalog-api' };
    }).filter(Boolean);
  }

  function fileName() {
    const slug = clean(location.pathname.split('/').filter(Boolean).pop() || "cardapio")
      .replace(/[^a-zA-Z0-9_-]+/g, "_");
    return `catalogo_instadelivery_${slug || "cardapio"}`;
  }

  window.CardapioExt.Scrapers.instadelivery = {
    async extract() {
      const dadosBrutos = [];
      const avisos = [];

      console.log("🚀 Hermes/InstaDelivery 0.8.132: associação estrita + anti-contaminação + Vue/rede + DOM fallback");
      const scrollCycles = await loadAllCatalog();

      // Se a página já foi salva com um detalhe aberto, fechamos antes da varredura.
      const initialModal = modalCandidates().slice(-1)[0];
      if (initialModal) await closeModal(initialModal);

      const categoryCards = Array.from(document.querySelectorAll('.card.mb-4'))
        .filter(card => categoryName(card));
      const catalogPlan = categoryCards.map(categoryCard => {
        const category = categoryName(categoryCard);
        const description = categoryDescription(categoryCard);
        const previews = categoryProductCards(categoryCard).map(parsePreview).filter(preview => preview.name);
        return { categoryCard, category, description, previews };
      });
      const apiCategories = await authoritativeCatalog();
      let recoveredMissing = 0;
      let authoritativeCount = 0;
      if (apiCategories?.length) {
        for (const apiCategory of apiCategories) {
          if (apiCategory.deleted_at || Number(apiCategory.is_invisible || 0) === 1) continue;
          const category = clean(apiCategory.name || 'Sem categoria');
          const items = (Array.isArray(apiCategory.itens) ? apiCategory.itens : [])
            .filter(item => item && !item.deleted_at && Number(item.is_invisible || 0) !== 1);
          authoritativeCount += items.length;
          let entry = catalogPlan.find(row => key(row.category) === key(category));
          if (!entry) {
            entry = { categoryCard: null, category, description: clean(apiCategory.description || ''), previews: [] };
            catalogPlan.push(entry);
          }
          const already = new Set(entry.previews.map(preview => key(preview.name)));
          for (const item of items) {
            const itemKey = key(item.name);
            const matching = entry.previews.find(preview => key(preview.name) === itemKey && !preview.nativeItem);
            if (matching) { matching.nativeItem = item; continue; }
            // Produtos homônimos com IDs diferentes não devem desaparecer.
            const duplicate = entry.previews.some(preview => String(preview.nativeItem?.id || '') === String(item.id));
            if (duplicate) continue;
            entry.previews.push(authoritativePreview(item, category));
            recoveredMissing += 1;
          }
        }
        if (recoveredMissing) avisos.push({ motivo: `InstaDelivery: ${recoveredMissing} produto(s) ausente(s) do HTML foram recuperados do catálogo da API.` });
      } else {
        avisos.push({ motivo: 'InstaDelivery: API completa do catálogo indisponível nesta aba. A integridade da contagem não pôde ser verificada; recarregue a loja antes da extração.' });
      }
      const totalProducts = catalogPlan.reduce((total, entry) => {
        if (!entry.previews.length || isInformationalCategory(entry.category, entry.previews)) return total;
        return total + entry.previews.length;
      }, 0);

      let productCount = 0;
      let modalCount = 0;
      let nativeDetailCount = 0;
      let vueDetailCount = 0;
      let networkDetailCount = 0;
      let bridgeResponses = 0;
      let complementCount = 0;
      let inferredLimits = 0;
      let detailRetries = 0;
      let detailFailures = 0;

      for (const { category, description: categoryDesc, previews } of catalogPlan) {
        checkStop();
        if (!previews.length) continue;

        if (isInformationalCategory(category, previews)) {
          avisos.push({ motivo: `Categoria informativa "${category}" ignorada (${previews.length} item(ns) de R$ 0,00).` });
          continue;
        }

        dadosBrutos.push({ tipo: "Categoria", nome: category, descricao: categoryDesc || "" });

        for (const preview of previews) {
          checkStop();
          productCount += 1;
          sendProgress(productCount, totalProducts || productCount, preview.name);

          let detail = null;
          let modal = null;
          let domDetail = null;
          let nativeDetail = null;
          let nativeSnapshot = null;
          let attempts = 1;
          try {
            const opened = preview.card ? await openProduct(preview) : { modal: null, attempts: 0, nativeSnapshot: null };
            modal = opened?.modal || null;
            attempts = Number(opened?.attempts || 1);
            nativeSnapshot = opened?.nativeSnapshot || null;
            if (attempts > 1) detailRetries += attempts - 1;

            if (!nativeSnapshot) nativeSnapshot = await requestNativeSnapshot(preview.name, 0);
            if (nativeSnapshot) {
              bridgeResponses += 1;
              nativeDetail = nativeDetailFromSnapshot(nativeSnapshot, preview, [categoryDesc]);
              const nativeHasContent = Boolean(nativeDetail?.description || nativeDetail?.groups?.length);
              if (nativeHasContent) {
                nativeDetailCount += 1;
                if (nativeDetail.fromVue) vueDetailCount += 1;
                if (nativeDetail.fromNetwork) networkDetailCount += 1;
              }
              if (nativeDetail?.usedPartialFallback) {
                avisos.push({
                  produto: preview.name,
                  motivo: "Detalhe nativo associado por fallback parcial somente após confirmação independente por ID/imagem; revise se esta loja usar variantes incomuns."
                });
              }
            }

            if (modal) {
              modalCount += 1;
              domDetail = parseModal(modal, preview);
            }

            if (preview.nativeItem) {
              const exact = {
                name: preview.name, description: preview.nativeItem.description || '',
                image: preview.nativeItem.image || '',
                groups: authoritativeGroups(preview.nativeItem, preview)
              };
              nativeDetail = {
                ...nativeDetail,
                description: exact.description || nativeDetail?.description || '',
                image: exact.image || nativeDetail?.image || '',
                groups: exact.groups.length ? exact.groups : (nativeDetail?.groups || [])
              };
            }
            detail = mergeDetailSources(preview, domDetail, nativeDetail, [categoryDesc]);
            detail.image = await resolveHighResImage(detail.image || preview.image);

            const recoveredNatively = Boolean(preview.nativeItem || nativeDetail?.description || nativeDetail?.groups?.length);
            if (!modal && !recoveredNatively) {
              detailFailures += 1;
              avisos.push({
                produto: preview.name,
                motivo: `Detalhe não pôde ser confirmado no modal nem no estado/rede nativos após ${attempts} tentativa(s). Hermes manteve os dados seguros do card.`
              });
            }
          } catch (error) {
            detailFailures += 1;
            detail = mergeDetailSources(preview, domDetail, nativeDetail, [categoryDesc]);
            detail.image = await resolveHighResImage(detail.image || preview.image);
            avisos.push({ produto: preview.name, motivo: `Falha ao enriquecer detalhe: ${error?.message || error}` });
          }

          const groups = detail?.groups || [];
          const hasPriceDefiningGroup = Number(detail?.priceDefiningIndex) >= 0;
          // Um rótulo "A partir de" não garante que os adicionais definam o
          // preço do produto. Se existe preço base positivo e nenhum grupo de
          // variações compatível, preserve-o; complementos opcionais continuam
          // somando somente seus próprios adicionais (ex.: Marmita 1 KG).
          // Avise apenas se faltar um valor base confiável: nunca zere o preço
          // e nunca torne adicionais opcionais obrigatórios por inferência.
          const variableWithoutDefiningGroup = preview.isFromPrice && !hasPriceDefiningGroup;
          if (variableWithoutDefiningGroup && moneyNumber(preview.value) <= 0) {
            avisos.push({
              produto: preview.name,
              motivo: 'Produto sem preço base positivo e sem grupo de variação de preço confirmado; confira o cardápio original.'
            });
          }

          dadosBrutos.push({
            tipo: "Produto",
            nome: detail?.name || preview.name,
            descricao: detail?.description || preview.description,
            valor: hasPriceDefiningGroup ? "0,00" : (preview.value || "0,00"),
            valorPromocional: hasPriceDefiningGroup ? "" : (preview.promotional || ""),
            imagem: detail?.image || preview.image,
            // Esgotado/loja fechada são estados operacionais temporários do InstaDelivery,
            // não canais do importador. O item continua migrado para Delivery.
            disponibilidade: ""
          });

          for (const group of groups) {
            complementCount += 1;
            if (group.limits.inferred) {
              inferredLimits += 1;
              avisos.push({
                produto: preview.name,
                complemento: group.nome,
                motivo: group.limits.priceRequired
                  ? `Complemento define o preço de um produto "A partir de"; Hermes tornou a seleção obrigatória (min=${group.limits.min}, max=${group.limits.max}) para impedir produto de R$ 0,00.`
                  : `Limites não aparecem explicitamente no modo fechado; Hermes inferiu min=${group.limits.min} e max=${group.limits.max}.`
              });
            }

            dadosBrutos.push({
              tipo: "Complemento",
              nome: group.nome,
              tipoComplemento: group.limits.type,
              qtdeMinima: String(group.limits.min),
              qtdeMaxima: String(group.limits.max),
              calculoComplementos: group.calculoComplementos,
              reaproveitar: "Nao"
            });

            for (const option of group.options) {
              dadosBrutos.push({
                tipo: "Opcao",
                nome: option.nome,
                valor: option.valor || "0,00",
                imagem: option.imagem || "",
                disponibilidade: ""
              });
            }
          }

          if (modal) await closeModal(modal);
          await sleep(100);
        }
      }

      if (!productCount) {
        throw new Error('InstaDelivery: nenhum produto foi encontrado. A página pode ter mudado de estrutura.');
      }

      if (!bridgeResponses) {
        avisos.push({
          motivo: 'Bridge nativo do InstaDelivery não respondeu nesta aba. O Hermes concluiu usando apenas o DOM; ao atualizar a extensão, recarregue a página da loja para habilitar a captura desde o início.'
        });
      }

      console.log(
        `🏁 InstaDelivery finalizado: ${productCount} produtos, ${modalCount} modal(is), ${nativeDetailCount} detalhe(s) nativo(s) (${vueDetailCount} Vue / ${networkDetailCount} rede), ${complementCount} complementos, ${inferredLimits} limite(s) inferido(s), ${detailRetries} retry(s), ${detailFailures} falha(s).`
      );

      return {
        nomeArquivo: fileName(),
        dadosBrutos,
        avisos,
        instadeliveryScan: {
          products: productCount,
          details: Math.max(modalCount, nativeDetailCount),
          modalDetails: modalCount,
          nativeDetails: nativeDetailCount,
          vueDetails: vueDetailCount,
          networkDetails: networkDetailCount,
          bridgeResponses,
          complements: complementCount,
          inferredLimits,
          detailRetries,
          detailFailures,
          authoritativeCount,
          recoveredMissing,
          scrollCycles
        }
      };
    }
  };
})();
