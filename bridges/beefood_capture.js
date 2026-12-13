// BeeFood: observe only catalog responses loaded by the website itself.
// No additional authenticated request, no credentials or network interception outside this page.
(() => {
  if (window.__HERMES_BEEFOOD_CAPTURE_223__) return;
  window.__HERMES_BEEFOOD_CAPTURE_223__ = true;
  const match = url => /https:\/\/app\.beetechapi\.be\/datasnap\/rest\/tempresa\/listaBeeshopDetalhe\/\d+\/\d+\/produto\/0\/1(?:[?#]|$)/i.test(String(url || ''));
  const save = (url, value) => {
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      if ((typeof parsed === 'string' && parsed.length > 100) || (Array.isArray(parsed) && parsed.length)) {
        window.__HERMES_BEEFOOD_CATALOG_223__ = {url: String(url), data: parsed, timestamp: Date.now()};
      }
    } catch (_) {}
  };
  const nativeFetch = window.fetch;
  window.fetch = function (...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
    const promise = nativeFetch.apply(this, args);
    if (match(url)) promise.then(response => {
      if (response.ok) response.clone().text().then(text => save(url, text)).catch(() => {});
    }).catch(() => {});
    return promise;
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hermesBeefoodUrl223 = match(url) ? String(url) : '';
    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__hermesBeefoodUrl223) this.addEventListener('load', () => {
      if (this.status >= 200 && this.status < 300) {
        try { save(this.__hermesBeefoodUrl223, this.responseType === 'json' ? this.response : this.responseText); } catch (_) {}
      }
    }, {once:true});
    return nativeSend.apply(this, args);
  };
})();
