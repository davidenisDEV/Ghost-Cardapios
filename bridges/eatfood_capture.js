(function () {
  try {
    if (window.__HERMES_EATFOOD_CAPTURE_PATCHED__) return;
    window.__HERMES_EATFOOD_CAPTURE_PATCHED__ = true;

    const STORE_KEY = "__HERMES_EATFOOD_CAPTURE_V3__";
    const READY_KEY = "__HERMES_EATFOOD_CAPTURE_READY_V3__";
    const META_KEY = "__HERMES_EATFOOD_CAPTURE_META_V3__";
    const CARRIER_ID = "__hermes_eatfood_capture_data__";
    const MAX_ENTRIES = 240;
    const MAX_ENTRY_CHARS = 3000000;
    const MAX_TOTAL_CHARS = 18000000;
    const captures = [];

    const now = () => Date.now();
    const cleanUrl = (value) => {
      try { return new URL(String(value || ""), location.href).href; }
      catch (_) { return String(value || ""); }
    };

    function ensureCarrier() {
      try {
        let carrier = document.getElementById(CARRIER_ID);
        if (carrier) return carrier;
        carrier = document.createElement("script");
        carrier.id = CARRIER_ID;
        carrier.type = "application/json";
        carrier.style.display = "none";
        const parent = document.documentElement || document.head || document.body;
        if (!parent) return null;
        parent.appendChild(carrier);
        return carrier;
      } catch (_) { return null; }
    }

    function publish() {
      const json = JSON.stringify(captures);
      try { sessionStorage.setItem(STORE_KEY, json); } catch (_) {}
      try {
        const carrier = ensureCarrier();
        if (carrier) carrier.textContent = json;
      } catch (_) {}
    }

    function resetStore() {
      try {
        sessionStorage.removeItem(STORE_KEY);
        sessionStorage.setItem(READY_KEY, "1");
        sessionStorage.setItem(META_KEY, JSON.stringify({
          startedAt: now(),
          href: location.href,
          host: location.hostname,
          version: 3
        }));
      } catch (_) {}
      const createLater = () => {
        try {
          const marker = document.getElementById("__hermes_eatfood_capture_marker__") || document.createElement("meta");
          marker.id = "__hermes_eatfood_capture_marker__";
          marker.setAttribute("data-version", "3");
          if (!marker.isConnected) (document.head || document.documentElement || document.body)?.appendChild(marker);
          ensureCarrier();
          publish();
        } catch (_) {}
      };
      if (document.documentElement) createLater();
      else document.addEventListener("DOMContentLoaded", createLater, { once: true });
    }

    function looksJson(text, contentType) {
      const t = String(text || "").trim();
      const ct = String(contentType || "").toLowerCase();
      if (/json|graphql/.test(ct)) return true;
      return t.startsWith("{") || t.startsWith("[") || t.startsWith(")]}'") || ((t.startsWith('\"{') || t.startsWith('\"[')) && t.endsWith('\"')); 
    }

    function writeEntry(entry) {
      try {
        const rawBody = String(entry.body || "");
        const bodyTrimmed = rawBody.trim();
        const isJson = looksJson(bodyTrimmed, entry.contentType);
        // Para respostas não-JSON guardamos apenas uma amostra curta. Isso
        // permite diagnosticar protobuf/HTML/texto sem lotar sessionStorage.
        const body = isJson ? bodyTrimmed : bodyTrimmed.slice(0, 50000);
        if (isJson && body.length > MAX_ENTRY_CHARS) return;
        if (!body && !entry.url) return;

        const signature = [entry.method || "GET", entry.url || "", isJson ? "json" : "other", rawBody.length, body.slice(0, 140)].join("|");
        if (captures.some((row) => row && row.signature === signature)) return;

        captures.push({
          signature,
          time: now(),
          method: String(entry.method || "GET").toUpperCase(),
          url: cleanUrl(entry.url),
          status: Number(entry.status || 0),
          contentType: String(entry.contentType || ""),
          isJson,
          originalBodyLength: rawBody.length,
          requestBody: typeof entry.requestBody === "string" ? entry.requestBody.slice(0, 160000) : "",
          body
        });

        while (captures.length > MAX_ENTRIES) captures.shift();
        let total = captures.reduce((sum, row) => sum + String(row?.body || "").length, 0);
        while (captures.length > 1 && total > MAX_TOTAL_CHARS) {
          const first = captures.shift();
          total -= String(first?.body || "").length;
        }
        publish();
      } catch (_) {}
    }

    resetStore();

    try {
      const nativeFetch = window.fetch;
      if (typeof nativeFetch === "function") {
        window.fetch = async function (...args) {
          const input = args[0];
          const init = args[1] || {};
          const method = String(init.method || (input && input.method) || "GET").toUpperCase();
          const requestBody = typeof init.body === "string" ? init.body : "";
          const response = await nativeFetch.apply(this, args);
          try {
            const clone = response.clone();
            const url = clone.url || (typeof input === "string" ? input : input?.url) || "";
            const contentType = clone.headers?.get?.("content-type") || "";
            clone.text().then((body) => {
              writeEntry({ method, url, status: clone.status, contentType, requestBody, body });
            }).catch(() => {
              writeEntry({ method, url, status: clone.status, contentType, requestBody, body: "" });
            });
          } catch (_) {}
          return response;
        };
      }
    } catch (_) {}

    try {
      const NativeXHR = window.XMLHttpRequest;
      if (NativeXHR && NativeXHR.prototype) {
        const nativeOpen = NativeXHR.prototype.open;
        const nativeSend = NativeXHR.prototype.send;

        NativeXHR.prototype.open = function (method, url, ...rest) {
          try {
            this.__hermesEatFoodMethod = String(method || "GET").toUpperCase();
            this.__hermesEatFoodUrl = cleanUrl(url);
          } catch (_) {}
          return nativeOpen.call(this, method, url, ...rest);
        };

        NativeXHR.prototype.send = function (body) {
          try {
            this.__hermesEatFoodRequestBody = typeof body === "string" ? body : "";
            if (!this.__hermesEatFoodBound) {
              this.__hermesEatFoodBound = true;
              this.addEventListener("loadend", () => {
                try {
                  const contentType = this.getResponseHeader?.("content-type") || "";
                  let text = "";
                  if (this.responseType === "json" && this.response != null) {
                    try { text = JSON.stringify(this.response); } catch (_) {}
                  } else if (!this.responseType || this.responseType === "text") {
                    text = String(this.responseText || "");
                  } else if (this.responseType === "arraybuffer" && this.response) {
                    try { text = new TextDecoder("utf-8").decode(new Uint8Array(this.response)); } catch (_) {}
                  }
                  writeEntry({
                    method: this.__hermesEatFoodMethod || "GET",
                    url: this.responseURL || this.__hermesEatFoodUrl || "",
                    status: this.status || 0,
                    contentType,
                    requestBody: this.__hermesEatFoodRequestBody || "",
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


    // Alguns builds Flutter recebem detalhes por WebSocket/SSE em vez de fetch/XHR.
    try {
      const NativeWebSocket = window.WebSocket;
      if (typeof NativeWebSocket === "function") {
        const HermesWebSocket = function (url, protocols) {
          const ws = protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
          try {
            ws.addEventListener("message", (event) => {
              try {
                if (typeof event.data === "string" && looksJson(event.data, "application/json")) {
                  writeEntry({ method: "WS", url, status: 200, contentType: "application/json", body: event.data });
                }
              } catch (_) {}
            });
          } catch (_) {}
          return ws;
        };
        HermesWebSocket.prototype = NativeWebSocket.prototype;
        for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
          try { HermesWebSocket[k] = NativeWebSocket[k]; } catch (_) {}
        }
        window.WebSocket = HermesWebSocket;
      }
    } catch (_) {}

    try {
      const NativeEventSource = window.EventSource;
      if (typeof NativeEventSource === "function") {
        const HermesEventSource = function (url, config) {
          const es = new NativeEventSource(url, config);
          try {
            es.addEventListener("message", (event) => {
              try {
                if (typeof event.data === "string" && looksJson(event.data, "application/json")) {
                  writeEntry({ method: "SSE", url, status: 200, contentType: "application/json", body: event.data });
                }
              } catch (_) {}
            });
          } catch (_) {}
          return es;
        };
        HermesEventSource.prototype = NativeEventSource.prototype;
        window.EventSource = HermesEventSource;
      }
    } catch (_) {}
  } catch (_) {}
})();
