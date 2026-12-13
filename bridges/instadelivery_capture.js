(function () {
  try {
    if (window.__HERMES_INSTADELIVERY_BRIDGE_V2__) return;
    window.__HERMES_INSTADELIVERY_BRIDGE_V2__ = true;

    const CARRIER_ID = "__hermes_instadelivery_bridge__";
    const MARKER_ID = "__hermes_instadelivery_bridge_marker__";
    const EVENT_REQUEST = "HERMES_INSTADELIVERY_BRIDGE_REQUEST";
    const VERSION = 2;
    const MAX_CAPTURES = 180;
    const MAX_BODY_CHARS = 1800000;
    const MAX_TOTAL_BODY_CHARS = 12000000;
    const captures = [];

    const now = () => Date.now();
    const clean = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    const norm = (value) => clean(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const key = (value) => norm(value).replace(/[^a-z0-9]+/g, " ").trim();

    function ensureCarrier() {
      try {
        let carrier = document.getElementById(CARRIER_ID);
        if (carrier) return carrier;
        carrier = document.createElement("script");
        carrier.id = CARRIER_ID;
        carrier.type = "application/json";
        carrier.style.display = "none";
        carrier.textContent = JSON.stringify({ version: VERSION, ready: true, captures: [], vueMatches: [] });
        const parent = document.documentElement || document.head || document.body;
        if (!parent) return null;
        parent.appendChild(carrier);
        return carrier;
      } catch (_) {
        return null;
      }
    }

    function ensureMarker() {
      try {
        let marker = document.getElementById(MARKER_ID);
        if (!marker) {
          marker = document.createElement("meta");
          marker.id = MARKER_ID;
          (document.head || document.documentElement || document.body)?.appendChild(marker);
        }
        marker.setAttribute("data-version", String(VERSION));
      } catch (_) {}
    }

    if (document.documentElement) {
      ensureMarker();
      ensureCarrier();
    } else {
      document.addEventListener("DOMContentLoaded", () => {
        ensureMarker();
        ensureCarrier();
      }, { once: true });
    }

    function looksJson(text, contentType) {
      const body = String(text || "").trim();
      const ct = String(contentType || "").toLowerCase();
      return /json|graphql|javascript/.test(ct) || body.startsWith("{") || body.startsWith("[") || body.startsWith(")]}'");
    }

    function cleanUrl(value) {
      try { return new URL(String(value || ""), location.href).href; }
      catch (_) { return String(value || ""); }
    }

    function pushCapture(entry) {
      try {
        const bodyRaw = String(entry.body || "");
        const contentType = String(entry.contentType || "");
        if (!looksJson(bodyRaw, contentType)) return;
        let body = bodyRaw.trim();
        if (!body) return;
        if (body.length > MAX_BODY_CHARS) body = body.slice(0, MAX_BODY_CHARS);

        const url = cleanUrl(entry.url || "");
        const signature = `${String(entry.method || "GET").toUpperCase()}|${url}|${body.length}|${body.slice(0, 160)}`;
        if (captures.some(row => row.signature === signature)) return;

        captures.push({
          signature,
          time: now(),
          method: String(entry.method || "GET").toUpperCase(),
          url,
          status: Number(entry.status || 0),
          contentType,
          requestBody: typeof entry.requestBody === "string" ? entry.requestBody.slice(0, 100000) : "",
          body
        });

        while (captures.length > MAX_CAPTURES) captures.shift();
        let total = captures.reduce((sum, row) => sum + String(row.body || "").length, 0);
        while (captures.length > 1 && total > MAX_TOTAL_BODY_CHARS) {
          const removed = captures.shift();
          total -= String(removed?.body || "").length;
        }
      } catch (_) {}
    }

    try {
      const nativeFetch = window.fetch;
      if (typeof nativeFetch === "function") {
        window.fetch = async function (...args) {
          const input = args[0];
          const init = args[1] || {};
          const method = String(init.method || input?.method || "GET").toUpperCase();
          const requestBody = typeof init.body === "string" ? init.body : "";
          const response = await nativeFetch.apply(this, args);
          try {
            const clone = response.clone();
            const url = clone.url || (typeof input === "string" ? input : input?.url) || "";
            const contentType = clone.headers?.get?.("content-type") || "";
            clone.text().then(body => {
              pushCapture({ method, url, status: clone.status, contentType, requestBody, body });
            }).catch(() => {});
          } catch (_) {}
          return response;
        };
      }
    } catch (_) {}

    try {
      const NativeXHR = window.XMLHttpRequest;
      if (NativeXHR?.prototype) {
        const nativeOpen = NativeXHR.prototype.open;
        const nativeSend = NativeXHR.prototype.send;

        NativeXHR.prototype.open = function (method, url, ...rest) {
          try {
            this.__hermesInstadMethod = String(method || "GET").toUpperCase();
            this.__hermesInstadUrl = cleanUrl(url);
          } catch (_) {}
          return nativeOpen.call(this, method, url, ...rest);
        };

        NativeXHR.prototype.send = function (body) {
          try {
            this.__hermesInstadRequestBody = typeof body === "string" ? body : "";
            if (!this.__hermesInstadBound) {
              this.__hermesInstadBound = true;
              this.addEventListener("loadend", () => {
                try {
                  const contentType = this.getResponseHeader?.("content-type") || "";
                  let text = "";
                  if (this.responseType === "json" && this.response != null) {
                    try { text = JSON.stringify(this.response); } catch (_) {}
                  } else if (!this.responseType || this.responseType === "text") {
                    text = String(this.responseText || "");
                  }
                  pushCapture({
                    method: this.__hermesInstadMethod || "GET",
                    url: this.responseURL || this.__hermesInstadUrl || "",
                    status: this.status || 0,
                    contentType,
                    requestBody: this.__hermesInstadRequestBody || "",
                    body: text
                  });
                } catch (_) {}
              });
            }
          } catch (_) {}
          return nativeSend.call(this, body);
        };
      }
    } catch (_) {}

    function isDomLike(value) {
      try {
        return value === window || value === document || Boolean(value?.nodeType) || value instanceof Window || value instanceof Document || value instanceof Element;
      } catch (_) {
        return Boolean(value?.nodeType);
      }
    }

    function safeString(value, limit = 12000) {
      const text = String(value == null ? "" : value);
      return text.length > limit ? text.slice(0, limit) : text;
    }

    function sanitize(value, depth = 0, seen = new WeakSet()) {
      if (value == null) return value;
      if (typeof value === "string") return safeString(value);
      if (["number", "boolean"].includes(typeof value)) return value;
      if (typeof value === "bigint") return Number(value);
      if (typeof value === "function" || typeof value === "symbol") return undefined;
      if (isDomLike(value)) return undefined;
      if (depth > 6) return undefined;
      if (typeof value !== "object") return safeString(value);
      if (seen.has(value)) return undefined;
      seen.add(value);

      if (value instanceof Date) return value.toISOString();
      if (Array.isArray(value)) {
        const out = [];
        for (let i = 0; i < Math.min(value.length, 90); i += 1) {
          const child = sanitize(value[i], depth + 1, seen);
          if (child !== undefined) out.push(child);
        }
        return out;
      }

      const out = {};
      let count = 0;
      for (const [rawKey, childValue] of Object.entries(value)) {
        if (count >= 120) break;
        const prop = String(rawKey || "");
        if (!prop) continue;
        if (/^(?:__ob__|_watcher|_watchers|_events|_renderProxy|_self|_vnode|\$el|\$parent|\$root|\$children)$/i.test(prop)) continue;
        if (typeof childValue === "function" || isDomLike(childValue)) continue;
        const child = sanitize(childValue, depth + 1, seen);
        if (child === undefined) continue;
        out[prop] = child;
        count += 1;
      }
      return out;
    }

    const NAME_KEYS = /(?:^|[_-])(?:name|nome|title|titulo|productname|itemname|product_name|item_name|nm_item|nm_produto)(?:$|[_-])/i;
    const DESCRIPTION_KEYS = /(?:description|descricao|descri[cç][aã]o|details?|detail|subtitle|subtitulo|texto|text|observacao)/i;
    const IMAGE_KEYS = /(?:image|imagem|photo|foto|picture|thumb|thumbnail|urlimage|imageurl)/i;
    const GROUP_KEYS = /(?:complement|adicion|opcion|option|modifier|addon|additional|choice|extra|sabor|tamanho|variant|variation)/i;

    function primitiveNameValues(obj) {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
      const values = [];
      for (const [prop, value] of Object.entries(obj)) {
        if (!NAME_KEYS.test(prop) || !["string", "number"].includes(typeof value)) continue;
        const text = clean(value);
        if (text && text.length <= 300) values.push(text);
      }
      return values;
    }

    function objectMatchScore(obj, wanted) {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return 0;
      let score = 0;
      const names = primitiveNameValues(obj);
      for (const name of names) {
        const current = key(name);
        if (!current) continue;
        // Alpha 0.8.132: somente nomes DIRETAMENTE exatos habilitam um objeto
        // como candidato de produto no bridge. Relações por prefixo/sufixo eram
        // perigosas em famílias como "Brownie" vs "Brownie - Recheio..." e
        // bolos individuais vs versões "Serve X pessoas".
        if (current === wanted) score = Math.max(score, 120);
      }
      if (!score) return 0;

      for (const [prop, value] of Object.entries(obj)) {
        if (DESCRIPTION_KEYS.test(prop) && typeof value === "string" && clean(value).length >= 6) score += 18;
        if (IMAGE_KEYS.test(prop) && typeof value === "string" && /https?:|\/|\.(?:png|jpe?g|webp)/i.test(value)) score += 8;
        if (GROUP_KEYS.test(prop) && (Array.isArray(value) || (value && typeof value === "object"))) score += 18;
      }
      return score;
    }

    function collectVueRoots() {
      const roots = [];
      const add = value => {
        if (!value || typeof value !== "object" || roots.includes(value)) return;
        roots.push(value);
      };

      const nodes = new Set();
      const selectors = [
        "#app",
        ".v--modal-overlay",
        ".v--modal-box",
        ".v--modal",
        ".modal.show",
        '[role="dialog"]',
        ".item-container"
      ];
      try {
        for (const node of document.querySelectorAll(selectors.join(","))) {
          nodes.add(node);
          let parent = node.parentElement;
          for (let i = 0; parent && i < 5; i += 1, parent = parent.parentElement) nodes.add(parent);
        }
      } catch (_) {}

      for (const node of nodes) {
        try { add(node.__vue__); } catch (_) {}
        try { add(node.__vueParentComponent); } catch (_) {}
        try { add(node.__vue_app__?._instance); } catch (_) {}
      }

      try {
        const app = document.getElementById("app");
        add(app?.__vue__);
        add(app?.__vue_app__?._instance);
      } catch (_) {}

      for (const globalName of ["__INITIAL_STATE__", "__PRELOADED_STATE__", "__STORE__", "store", "$store", "app", "vm", "vueApp"]) {
        try {
          const value = window[globalName];
          if (value && typeof value === "object" && !isDomLike(value)) add(value);
        } catch (_) {}
      }
      return roots;
    }

    function inspectProductState(productName) {
      const wanted = key(productName);
      if (!wanted) return [];

      const matches = [];
      const signatures = new Set();
      const visitedObjects = new WeakSet();
      const visitedComponents = new WeakSet();
      let visited = 0;

      const maybeAdd = (obj, path) => {
        const score = objectMatchScore(obj, wanted);
        if (score < 70) return;
        let snapshot;
        try { snapshot = sanitize(obj); } catch (_) { return; }
        if (!snapshot || typeof snapshot !== "object") return;
        let json = "";
        try { json = JSON.stringify(snapshot); } catch (_) { return; }
        if (!json || json.length > 240000) return;
        const signature = json.slice(0, 4000);
        if (signatures.has(signature)) return;
        signatures.add(signature);
        matches.push({ score, path: safeString(path, 500), data: snapshot });
      };

      const walkValue = (value, path = "root", depth = 0) => {
        if (!value || typeof value !== "object" || depth > 10 || visited > 26000 || matches.length >= 18) return;
        if (isDomLike(value) || visitedObjects.has(value)) return;
        visitedObjects.add(value);
        visited += 1;

        if (!Array.isArray(value)) maybeAdd(value, path);

        if (Array.isArray(value)) {
          for (let i = 0; i < Math.min(value.length, 140); i += 1) walkValue(value[i], `${path}[${i}]`, depth + 1);
          return;
        }

        let entries = [];
        try { entries = Object.entries(value); } catch (_) { return; }
        for (const [prop, child] of entries) {
          if (typeof child === "function" || !child || typeof child !== "object") continue;
          if (/^(?:window|document|ownerDocument|parentNode|nextSibling|previousSibling|_watcher|_watchers|_events|_vnode|__ob__)$/i.test(prop)) continue;
          walkValue(child, `${path}.${prop}`, depth + 1);
        }
      };

      const walkComponent = (component, path = "component", depth = 0) => {
        if (!component || typeof component !== "object" || depth > 12 || visitedComponents.has(component) || matches.length >= 18) return;
        visitedComponents.add(component);

        try { walkValue(component.$data, `${path}.$data`, 0); } catch (_) {}
        try { walkValue(component.$props, `${path}.$props`, 0); } catch (_) {}
        try { walkValue(component.$options?.propsData, `${path}.$options.propsData`, 0); } catch (_) {}
        try { walkValue(component.$store?.state, `${path}.$store.state`, 0); } catch (_) {}
        try { walkValue(component.data, `${path}.data`, 0); } catch (_) {}
        try { walkValue(component.props, `${path}.props`, 0); } catch (_) {}
        try { walkValue(component.setupState, `${path}.setupState`, 0); } catch (_) {}
        try { walkValue(component.ctx, `${path}.ctx`, 0); } catch (_) {}

        try {
          const children = Array.isArray(component.$children) ? component.$children : [];
          for (let i = 0; i < Math.min(children.length, 120); i += 1) walkComponent(children[i], `${path}.$children[${i}]`, depth + 1);
        } catch (_) {}

        try {
          const subTree = component.subTree;
          if (subTree?.component) walkComponent(subTree.component, `${path}.subTree.component`, depth + 1);
          if (Array.isArray(subTree?.children)) {
            for (let i = 0; i < Math.min(subTree.children.length, 80); i += 1) {
              const child = subTree.children[i];
              if (child?.component) walkComponent(child.component, `${path}.subTree.children[${i}].component`, depth + 1);
            }
          }
        } catch (_) {}
      };

      const roots = collectVueRoots();
      for (let i = 0; i < roots.length && matches.length < 18; i += 1) {
        const root = roots[i];
        if (root?.$data || root?.$children || root?.setupState || root?.subTree) walkComponent(root, `root[${i}]`, 0);
        else walkValue(root, `global[${i}]`, 0);
      }

      return matches.sort((a, b) => b.score - a.score).slice(0, 12);
    }

    function captureMatchesProduct(capture, productName) {
      const body = String(capture?.body || "");
      if (!body) return false;
      const direct = clean(productName).toLowerCase();
      if (direct && body.toLowerCase().includes(direct)) return true;
      const tokens = key(productName).split(/\s+/).filter(token => token.length >= 4).sort((a, b) => b.length - a.length).slice(0, 3);
      if (!tokens.length) return false;
      const normalizedBody = norm(body);
      return tokens.slice(0, Math.min(2, tokens.length)).every(token => normalizedBody.includes(token));
    }

    document.addEventListener(EVENT_REQUEST, () => {
      const carrier = ensureCarrier();
      if (!carrier) return;
      const requestId = carrier.getAttribute("data-request-id") || String(now());
      const productName = carrier.getAttribute("data-product-name") || "";
      const since = Number(carrier.getAttribute("data-since") || 0);

      let vueMatches = [];
      try { vueMatches = inspectProductState(productName); } catch (_) {}

      const matching = captures.filter(row => captureMatchesProduct(row, productName));
      const recent = since > 0 ? captures.filter(row => Number(row.time || 0) >= since).slice(-16) : captures.slice(-8);
      const selected = [];
      const signatures = new Set();
      for (const row of [...matching.slice(-18), ...recent]) {
        if (!row || signatures.has(row.signature)) continue;
        signatures.add(row.signature);
        selected.push(row);
        if (selected.length >= 28) break;
      }

      const payload = {
        version: VERSION,
        ready: true,
        requestId,
        generatedAt: now(),
        href: location.href,
        totalCaptures: captures.length,
        captures: selected,
        vueMatches
      };

      try { carrier.textContent = JSON.stringify(payload); }
      catch (_) { carrier.textContent = JSON.stringify({ version: VERSION, ready: true, requestId, captures: [], vueMatches: [] }); }
      carrier.setAttribute("data-response-id", requestId);
    });
  } catch (_) {}
})();
