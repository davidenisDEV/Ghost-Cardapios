(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const Utils = window.CardapioExt.Utils;
  const clean = (v) => {
    const s = v == null ? "" : String(v);
    return Utils?.limparSeguro ? Utils.limparSeguro(s) : s.replace(/\s+/g, " ").trim();
  };
  const norm = (v) => clean(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const money = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) return v.toFixed(2).replace(".", ",");
    let s = clean(v).replace(/[^0-9,.-]/g, "");
    if (!s) return "0,00";
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "0,00";
  };
  const abs = (v) => {
    const s = clean(v);
    if (!s || /^data:|^blob:/i.test(s)) return "";
    try { return new URL(s, location.href).href; } catch (_) { return s; }
  };
  const stop = () => { if (window.__CARDAPIO_STOP__) throw new Error("Extração MataFoomi cancelada pelo usuário."); };
  const notify = (message, current = 0, total = 0) => {
    try { chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type: "progress", message, current, total }); } catch (_) {}
  };

  function priceTokens(root) {
    const text = clean(root?.innerText || root?.textContent || "");
    return [...text.matchAll(/R\$\s*([0-9.]+,[0-9]{2})/gi)].map(m => m[1]);
  }

  function bestImage(root) {
    const imgs = [...(root?.querySelectorAll?.("img") || [])];
    for (const img of imgs) {
      const src = img.currentSrc || img.src || img.getAttribute("data-src") || img.getAttribute("src") || "";
      if (!src || /logo|icon|avatar|placeholder|loading/i.test(src)) continue;
      return abs(src);
    }
    return "";
  }

  function headingText(root, fallback = "") {
    const nodes = [...(root?.querySelectorAll?.("h1,h2,h3,h4,h5,h6,.title,.titulo,.nome,.name,[class*='title'],[class*='titulo'],[class*='nome']") || [])];
    for (const el of nodes) {
      const t = clean(el.innerText || el.textContent);
      if (t && t.length <= 160 && !/^(modal\s+title|modal)$/i.test(t) && !/adicionar ao carrinho|ver valores|quantidade|observa[cç][aã]o/i.test(t)) return t;
    }
    return clean(fallback);
  }

  function descriptionText(root, productName) {
    const selectors = "p,.description,.descricao,[class*='description'],[class*='descricao'],small";
    for (const el of [...(root?.querySelectorAll?.(selectors) || [])]) {
      const t = clean(el.innerText || el.textContent);
      if (!t || t === productName || /^R\$/i.test(t) || /adicionar ao carrinho|escolha|quantidade|observa[cç][aã]o/i.test(t)) continue;
      if (t.length >= 8 && t.length <= 800) return t;
    }
    return "";
  }

  function modalIdFromElement(el) {
    if (!el) return "";
    const attrs = [...(el.attributes || [])].map(a => `${a.name}=${a.value}`).join(" ");
    const href = el.getAttribute?.("href") || "";
    const all = `${href} ${attrs}`;
    return (all.match(/[?&]modal=(\d+)/i) || all.match(/modal[^0-9]{0,12}(\d{2,})/i) || all.match(/(?:produto|product|item)[^0-9]{0,16}(\d{2,})/i) || [])[1] || "";
  }


  function looksLikeProductCard(root) {
    if (!root || root === document.body) return false;
    const text = clean(root.innerText || root.textContent || "");
    if (!text || text.length < 3 || text.length > 1800) return false;
    if (/carrinho est[aá] vazio|finalizar pedido|subtotal|taxa de entrega|mais informa[cç][oõ]es/i.test(text)) return false;
    const hasPrice = priceTokens(root).length > 0 || /ver valores|a partir de/i.test(text);
    if (!hasPrice) return false;
    const name = headingText(root);
    return !!(name && name.length >= 2 && !/^(card[aá]pio|produtos em oferta)$/i.test(name));
  }

  function clickableFor(root) {
    if (!root) return null;
    if (root.matches?.("a,button,[role='button'],[onclick],[ng-click],[data-toggle],[data-bs-toggle]")) return root;
    return root.querySelector?.("a,button,[role='button'],[onclick],[ng-click],[data-toggle],[data-bs-toggle]") || root;
  }

  function visibleModal() {
    const candidates = [...document.querySelectorAll(
      ".modal.show,.modal.in,[role='dialog']:not([aria-hidden='true']),[class*='modal'][style*='display: block'],[class*='modal'][style*='display:block']"
    )].filter(el => {
      const r = el.getBoundingClientRect?.();
      const txt = clean(el.innerText || el.textContent);
      return (!r || (r.width > 0 && r.height > 0)) && txt.length > 3;
    });
    return candidates.sort((a,b) => clean(b.innerText).length - clean(a.innerText).length)[0] || null;
  }

  async function waitForModal(previous = null, timeout = 1800) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      stop();
      const modal = visibleModal();
      if (modal && modal !== previous && /adicionar|escolha|op[cç][oõ]es|observa[cç][aã]o|quantidade|R\$/i.test(clean(modal.innerText))) return modal;
      await new Promise(r => setTimeout(r, 80));
    }
    return visibleModal();
  }

  function closeModal(modal) {
    if (!modal) return;
    const btn = modal.querySelector?.("[data-dismiss='modal'],[data-bs-dismiss='modal'],.btn-close,.close,[aria-label='Close'],[aria-label='Fechar']");
    try { btn?.click(); } catch (_) {}
  }

  function productAnchors() {
    const found = [];
    const seen = new Set();

    // Estrutura nativa do MataFoomi: cada produto possui divItem_<id> e modalItem_<id>.
    // A deduplicação é sempre feita pelo ID nativo do produto, inclusive quando a página
    // já foi aberta com ?modal=<id> e o framework mantém cópias/representações do mesmo item no DOM.
    // Esta rota é preferida porque o cardápio inteiro já vem materializado no HTML,
    // inclusive quando os modais estão ocultos.
    const nativeCards = [...document.querySelectorAll('[id^="divItem_"]')];
    for (const root of nativeCards) {
      const m = String(root.id || "").match(/^divItem_(\d+)$/);
      if (!m) continue;
      const id = m[1];
      const nameEl = root.querySelector(`#item_name_${CSS.escape(id)}`);
      const name = clean(nameEl?.innerText || nameEl?.textContent || headingText(root));
      if (!name) continue;
      const key = `id:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const anchor = root.querySelector(`[data-bs-target="#modalItem_${CSS.escape(id)}"],[data-target="#modalItem_${CSS.escape(id)}"]`) || root;
      found.push({ id, anchor, root, cardName: name, native: true });
    }
    if (found.length) return found;

    const modalLinked = [...document.querySelectorAll(
      'a[href*="modal="],[ng-click*="modal"],[onclick*="modal"],[data-target*="modal"],[data-bs-target*="modal"]'
    )];
    for (const el of modalLinked) {
      const id = modalIdFromElement(el);
      let root = el;
      for (let i = 0; root?.parentElement && i < 7; i++, root = root.parentElement) {
        if (looksLikeProductCard(root)) break;
      }
      if (!looksLikeProductCard(root || el)) continue;
      const name = headingText(root || el);
      const key = id ? `id:${id}` : `card:${norm(name)}|${priceTokens(root || el).join("|")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ id: id || "", anchor: el, root: root || el, cardName: name });
    }

    const generic = [...document.querySelectorAll(
      "article,.card,.produto,.product,[class*='produto'],[class*='product'],[class*='item-card'],[class*='card-item'],li"
    )];
    for (const root of generic) {
      if (!looksLikeProductCard(root)) continue;
      const name = headingText(root);
      const id = modalIdFromElement(clickableFor(root)) || modalIdFromElement(root);
      const key = id ? `id:${id}` : `card:${norm(name)}|${priceTokens(root).join("|")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ id: id || `fallback-${found.length + 1}`, anchor: clickableFor(root), root, cardName: name });
    }
    return found;
  }

  function fallbackCards() {
    return productAnchors();
  }

  function detailFor(id, cardRoot) {
    if (!id || id.startsWith("fallback-")) return cardRoot;
    const direct = document.getElementById(`modalItem_${id}`) || document.getElementById(id) || document.querySelector(`#modal${CSS.escape(id)}, [id*='${CSS.escape(id)}']`);
    if (direct && /adicionar ao carrinho|escolha|op[cç][oõ]es/i.test(clean(direct.innerText))) return direct;

    const markers = [...document.querySelectorAll("input,select,textarea,[ng-model],[name],[ng-init],[value]")].filter(el => {
      const attrs = [...(el.attributes || [])].map(a => a.value).join(" ");
      return new RegExp(`(?:_|\\b)${id}(?:\\b|_)`).test(attrs);
    });
    for (const marker of markers) {
      let root = marker;
      for (let i = 0; root?.parentElement && i < 10; i++, root = root.parentElement) {
        const txt = clean(root.innerText || root.textContent);
        if (/adicionar ao carrinho/i.test(txt) && txt.length < 12000) return root;
      }
    }
    return cardRoot;
  }

  function categoryFor(cardRoot) {
    const nativeCategory = cardRoot?.closest?.('[id^="itemCategory_"]');
    if (nativeCategory) {
      const ownTitle = [...nativeCategory.children].find(el => el.matches?.('strong,h1,h2,h3,h4,h5,h6'));
      const t = clean(ownTitle?.innerText || ownTitle?.textContent);
      if (t) return t;
    }
    let node = cardRoot;
    for (let depth = 0; node && node !== document.body && depth < 8; depth++, node = node.parentElement) {
      let prev = node.previousElementSibling;
      for (let j = 0; prev && j < 12; j++, prev = prev.previousElementSibling) {
        const h = prev.matches?.("h1,h2,h3,h4,h5,h6,.category,.categoria,[class*='category'],[class*='categoria']")
          ? prev : prev.querySelector?.("h1,h2,h3,h4,h5,h6,.category,.categoria,[class*='category'],[class*='categoria']");
        const t = clean(h?.innerText || h?.textContent);
        if (t && t.length <= 100 && !/produtos em oferta|mais informa[cç][oõ]es|hor[aá]rio/i.test(t)) return t;
      }
    }
    return "Cardápio";
  }

  function inferLimits(text, count) {
    const t = norm(text);
    let min = /obrigat|selecione|escolha (?:o|a|um|uma)\b/.test(t) ? 1 : 0;
    let max = 1;
    const upto = t.match(/(?:escolha|selecione)\s+(?:at[eé]\s+)?(\d+)/i);
    if (upto) max = Math.max(1, Number(upto[1]) || 1);
    else if (/quantas quiser|ilimitad|a vontade/.test(t)) max = Math.max(1, count);
    else if (count > 1 && [...text.matchAll(/type=["']?checkbox/gi)].length) max = count;
    if (/at[eé]\s+\d+/i.test(text) && !/obrigat/i.test(t)) min = 0;
    return { min: Math.min(min, max), max: Math.min(Math.max(1, max), Math.max(1, count)) };
  }

  function optionName(control) {
    let label = "";
    if (control.id) {
      try { label = clean(document.querySelector(`label[for="${CSS.escape(control.id)}"]`)?.innerText); } catch (_) {}
    }
    if (!label) label = clean(control.closest("label")?.innerText);
    if (!label) {
      const parent = control.parentElement;
      label = clean(parent?.innerText || parent?.textContent);
    }
    if (!label) {
      const sibling = control.nextElementSibling || control.previousElementSibling;
      label = clean(sibling?.innerText || sibling?.textContent);
    }
    label = label.replace(/R\$\s*[0-9.]+,[0-9]{2}/gi, " ").replace(/\s+/g, " ").trim();
    if (/^(sim|n[aã]o)?$/i.test(label) || /observa[cç][aã]o|quantidade|remove|add/i.test(label)) return "";
    return label.slice(0, 180);
  }

  function groupRootFor(control, detail) {
    let node = control;
    let best = control.parentElement || detail;
    for (let i = 0; node?.parentElement && node.parentElement !== detail && i < 7; i++, node = node.parentElement) {
      const p = node.parentElement;
      const count = p.querySelectorAll?.('input[type="radio"],input[type="checkbox"],select')?.length || 0;
      const text = clean(p.innerText || p.textContent);
      if (count >= 2 && count <= 80 && text.length < 7000) best = p;
      if (p.matches?.("fieldset,.form-group,.grupo,.group,[class*='grupo'],[class*='group'],[class*='additional'],[class*='adicional'],[class*='option-group'],[class*='choice']")) return p;
    }
    return best;
  }

  function groupsFromDetail(detail) {
    if (!detail) return [];

    // MataFoomi nativo: cada grupo tem id div_item_additional_category_<grupo>_<produto>.
    // Os preços reais ficam em inputs hidden inputItemAdditionalPaid_<opcao>_<produto>.
    const nativeGroups = [...detail.querySelectorAll('[id^="div_item_additional_category_"]')];
    if (nativeGroups.length) {
      const out = [];
      for (const root of nativeGroups) {
        const gm = String(root.id || "").match(/^div_item_additional_category_(\d+)_(\d+)$/);
        if (!gm) continue;
        const groupId = gm[1], itemId = gm[2];
        const titleNode = root.querySelector('.mb-3 b, b, strong, h1,h2,h3,h4,h5,h6');
        let name = clean(titleNode?.innerText || titleNode?.textContent || "").replace(/^[:\s]+|[:\s]+$/g, "");
        if (!name) name = "Escolha uma opção";

        const options = [];
        const seenOptions = new Set();
        const ctrls = [...root.querySelectorAll(`input.form-check-item-${CSS.escape(itemId)}[id^="itemAdditionals_"], input[id^="itemAdditionals_"]`)];
        for (const c of ctrls) {
          const om = String(c.id || "").match(/^itemAdditionals_(\d+)_(\d+)$/);
          if (!om || om[2] !== itemId) continue;
          const optionId = om[1];
          const label = root.querySelector(`label[for="${CSS.escape(c.id)}"]`);
          const optionName = clean(label?.innerText || label?.textContent || "");
          if (!optionName || seenOptions.has(norm(optionName))) continue;
          seenOptions.add(norm(optionName));
          const priceInput = root.querySelector(`#inputItemAdditionalPaid_${CSS.escape(optionId)}_${CSS.escape(itemId)}`);
          const price = priceInput?.value || priceInput?.getAttribute('value') || '0';
          options.push({ name: optionName, price });
        }
        if (!options.length) continue;

        const maxInput = root.querySelector(`#inputItemAdditionalAmount_${CSS.escape(groupId)}_${CSS.escape(itemId)}`);
        let max = Number(maxInput?.value || maxInput?.getAttribute('value') || 1);
        if (!Number.isFinite(max) || max < 0) max = options.length;
        if (max === 0) max = 1;
        max = Math.max(1, Math.min(max, options.length));

        const rootText = clean(root.innerText || root.textContent || "");
        const minMatch = norm(rootText).match(/(?:minimo|minima|min)[^0-9]{0,12}(\d+)/i);
        let min = minMatch ? Number(minMatch[1]) : (/obrigat/i.test(norm(rootText)) ? 1 : 0);
        if (!Number.isFinite(min) || min < 0) min = 0;
        min = Math.min(min, max);

        out.push({ name, min, max, options });
      }
      if (out.length) return out;
    }

    // MataFoomi: os adicionais costumam usar bindings no formato
    // currentValueAdditional_<opcao>_<produto>. Agrupamos pelo bloco visual
    // para manter cada conjunto preso ao produto correto e evitar reaproveitamento vazio.
    const mfControls = [...detail.querySelectorAll('input,select')].filter(c => {
      const attrs = [...(c.attributes || [])].map(a => `${a.name}=${a.value}`).join(" ");
      return /currentValueAdditional_\d+_\d+/i.test(attrs);
    });
    if (mfControls.length) {
      const buckets = new Map();
      for (const c of mfControls) {
        const attrs = [...(c.attributes || [])].map(a => `${a.name}=${a.value}`).join(" ");
        const idm = attrs.match(/currentValueAdditional_(\d+)_(\d+)/i);
        if (!idm) continue;
        const productId = idm[2];
        const root = groupRootFor(c, detail);
        const key = `${productId}|${root}`;
        if (!buckets.has(key)) buckets.set(key, { root, ctrls: [] });
        buckets.get(key).ctrls.push(c);
      }
      const out = [];
      for (const { root, ctrls } of buckets.values()) {
        const options = [];
        const seen = new Set();
        for (const c of ctrls) {
          const attrs = [...(c.attributes || [])].map(a => `${a.name}=${a.value}`).join(" ");
          const idm = attrs.match(/currentValueAdditional_(\d+)_(\d+)/i);
          if (!idm) continue;
          let name = optionName(c);
          if (!name) {
            const parent = c.closest('label,.form-check,.checkbox,.radio,li,div') || c.parentElement;
            const txt = clean(parent?.innerText || parent?.textContent || "");
            name = txt.replace(/R\$\s*[0-9.]+,[0-9]{2}/gi, " ").replace(/\{\{[^}]+\}\}/g, " ").trim();
          }
          name = clean(name).replace(/\{\{[^}]+\}\}/g, " ").trim();
          if (!name || seen.has(norm(name)) || /observa[cç][aã]o|quantidade|adicionar ao carrinho/i.test(name)) continue;
          seen.add(norm(name));
          const box = c.closest('label,.form-check,.checkbox,.radio,li,[class*=option],[class*=item]') || c.parentElement || root;
          const priceAttr = [c.getAttribute('data-price'), c.getAttribute('data-value'), c.value, c.getAttribute('value'), c.getAttribute('ng-init')].filter(Boolean).join(' ');
          const raw = `${clean(box?.innerText || box?.textContent || '')} ${priceAttr}`;
          const pm = raw.match(/R\$\s*([0-9.]+,[0-9]{2})/i) || raw.match(/(?:^|[^0-9])(\d+[.,]\d{1,2})(?:[^0-9]|$)/);
          options.push({ name: name.slice(0,180), price: pm ? pm[1] : '0' });
        }
        if (!options.length) continue;
        const rootText = clean(root?.innerText || root?.textContent || '');
        let name = clean(root?.querySelector?.('legend,h1,h2,h3,h4,h5,h6,strong,b,.title,.titulo')?.innerText || '');
        if (!name || options.some(o => norm(o.name) === norm(name))) name = /adicionais/i.test(rootText) ? 'ADICIONAIS' : 'Escolha uma opção';
        const limits = inferLimits(rootText + ' ' + (root?.outerHTML || '').slice(0,5000), options.length);
        out.push({ name, min: limits.min, max: Math.max(limits.max, options.length > 1 ? options.length : 1), options });
      }
      if (out.length) return out;
    }

    const controls = [...detail.querySelectorAll('input[type="radio"],input[type="checkbox"],select')].filter(c => {
      const n = norm(`${c.name} ${c.id} ${c.getAttribute("ng-model") || ""}`);
      return !/cupom|termo|quantity|quantidade|qtd|delivery|retirada/.test(n);
    });

    const buckets = new Map();
    for (const control of controls) {
      stop();
      const root = groupRootFor(control, detail);
      const nameKey = clean(control.getAttribute("name") || control.getAttribute("ng-model") || "");
      const typeKey = control.tagName === "SELECT" ? `select:${controls.indexOf(control)}` : `${control.type || ""}:${nameKey}`;
      const key = nameKey ? `${typeKey}|${root}` : root;
      if (!buckets.has(key)) buckets.set(key, { root, ctrls: [] });
      buckets.get(key).ctrls.push(control);
    }

    const result = [];
    const emitted = new Set();
    for (const {root, ctrls} of buckets.values()) {
      const options = [];
      const seen = new Set();
      for (const c of ctrls) {
        if (c.tagName === "SELECT") {
          for (const opt of [...c.options]) {
            const raw = clean(opt.textContent);
            const name = raw.replace(/R\$\s*[0-9.]+,[0-9]{2}/gi, "").trim();
            if (!name || /selecione|escolha/i.test(name) || seen.has(norm(name))) continue;
            seen.add(norm(name));
            const p = (raw.match(/R\$\s*([0-9.]+,[0-9]{2})/i) || [])[1] || opt.dataset?.price || "0";
            options.push({ name, price: p });
          }
        } else {
          const name = optionName(c);
          if (!name || seen.has(norm(name))) continue;
          seen.add(norm(name));
          const box = c.closest("label,li,.option,.item,[class*='option'],[class*='item']") || c.parentElement || root;
          const p = priceTokens(box)[0] || c.getAttribute("data-price") || c.value?.match?.(/[0-9]+[.,][0-9]{2}/)?.[0] || "0";
          options.push({ name, price: p });
        }
      }
      if (!options.length) continue;

      const legend = clean(root.querySelector?.("legend,h1,h2,h3,h4,h5,h6,.title,.titulo,.label,[class*='title'],[class*='titulo']")?.innerText);
      const rootText = clean(root.innerText || root.textContent);
      let name = legend;
      if (!name || /^(modal\s+title|modal)$/i.test(name) || options.some(o => norm(o.name) === norm(name))) {
        name = (rootText.split(/\n+/).map(clean).find(x =>
          x && x.length <= 120 && /escolha|selecione|op[cç][oõ]es|adicionais|complementos|sabores|tamanho|molho|retirar/i.test(x)
        ) || "Escolha uma opção");
      }

      const signature = `${norm(name)}|${options.map(o=>norm(o.name)).join("|")}`;
      if (emitted.has(signature)) continue;
      emitted.add(signature);

      const limits = inferLimits(rootText + " " + root.outerHTML.slice(0, 4000), options.length);
      result.push({ name, min: limits.min, max: limits.max, options });
    }
    return result;
  }

  async function extract() {
    const host = location.hostname.toLowerCase();
    if (!/(?:^|\.)matafoomi\.com\.br$/i.test(host)) throw new Error("MataFoomi: abra uma loja em matafoomi.com.br antes de extrair.");
    notify("MataFoomi: mapeando produtos e complementos...");
    await new Promise(r => setTimeout(r, 350));

    let cards = productAnchors();
    if (!cards.length) cards = fallbackCards();
    if (!cards.length) throw new Error("MataFoomi: nenhum produto foi identificado. Recarregue o cardápio e tente novamente.");

    const dados = [];
    const avisos = [];
    const seenProducts = new Set();
    const seenProductIds = new Set();
    let currentCategory = "";
    let count = 0;

    for (let i = 0; i < cards.length; i++) {
      stop();
      const card = cards[i];
      let detail = detailFor(card.id, card.root);
      const existingModal = visibleModal();
      if ((!detail || detail === card.root || String(card.id).startsWith("fallback-")) && card.anchor) {
        try {
          card.anchor.scrollIntoView?.({ block: "center", behavior: "auto" });
          card.anchor.click?.();
          const opened = await waitForModal(existingModal);
          if (opened) detail = opened;
        } catch (_) {}
      }
      const cardName = clean(card.cardName || headingText(card.root));
      const detailName = headingText(detail);
      const name = card.native ? cardName : ((!detailName || /^(modal\s+title|modal)$/i.test(detailName)) ? cardName : detailName);
      if (!name || /produtos em oferta|card[aá]pio|ver valores/i.test(name)) continue;
      const prices = priceTokens(card.root).length ? priceTokens(card.root) : priceTokens(detail);
      const nativeId = (!String(card.id).startsWith("fallback-") && /^\d+$/.test(String(card.id))) ? String(card.id) : "";
      if (nativeId) {
        if (seenProductIds.has(nativeId)) continue;
        seenProductIds.add(nativeId);
      }
      const key = nativeId ? `id:${nativeId}` : `${norm(name)}|${card.id}`;
      if (seenProducts.has(key)) continue;
      seenProducts.add(key);

      const category = categoryFor(card.root);
      if (category !== currentCategory) {
        dados.push({ tipo: "Categoria", nome: category || "Cardápio" });
        currentCategory = category || "Cardápio";
      }

      const promotional = prices.length >= 2 ? prices[prices.length - 1] : "";
      const base = prices.length >= 2 ? prices[0] : (prices[0] || "0");
      dados.push({
        tipo: "Produto",
        nome: name,
        descricao: descriptionText(detail, name) || descriptionText(card.root, name),
        valor: /ver valores/i.test(clean(card.root.innerText)) && !prices.length ? "0,00" : money(base),
        valorCusto: "",
        valorPromocional: promotional && money(promotional) !== money(base) ? money(promotional) : "",
        imagem: bestImage(card.root) || bestImage(detail),
        codigoPDV: String(card.id).startsWith("fallback-") ? "" : String(card.id).slice(0, 50),
        disponibilidade: "0"
      });
      count++;

      const groups = groupsFromDetail(detail);
      for (const group of groups) {
        if (!group.options.length) continue;
        dados.push({
          tipo: "Complemento",
          nome: clean(group.name) || "Escolha uma opção",
          descricao: "",
          tipoComplemento: group.max <= 1 ? "Apenas uma opcao" : "Mais de uma opcao sem repeticao",
          qtdeMinima: String(group.min),
          qtdeMaxima: String(group.max),
          calculoComplementos: "Soma",
          reaproveitar: "Nao"
        });
        for (const opt of group.options) {
          dados.push({ tipo: "Opcao", nome: opt.name, descricao: "", valor: money(opt.price), imagem: "", codigoPDV: "", disponibilidade: "0" });
        }
      }
      if (detail && detail !== card.root && detail === visibleModal()) {
        closeModal(detail);
        await new Promise(r => setTimeout(r, 80));
      }
      if ((i + 1) % 8 === 0 || i + 1 === cards.length) notify(`MataFoomi: ${i + 1}/${cards.length} produtos analisados...`, i + 1, cards.length);
    }

    if (!count) throw new Error("MataFoomi: os blocos do catálogo foram encontrados, mas nenhum produto pôde ser materializado.");
    const slug = location.pathname.split("/").filter(Boolean)[0] || "loja";
    return { nomeArquivo: `catalogo_matafoomi_${slug}`, dadosBrutos: dados, avisos };
  }

  window.CardapioExt.Scrapers.matafoomi = { extract };
})();
