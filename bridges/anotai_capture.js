/* Hermes Anota AI - captura passiva da resposta que a propria vitrine recebe. */
(() => {
  if (window.__HERMES_ANOTAI_CAPTURE_INSTALLED__) return;
  window.__HERMES_ANOTAI_CAPTURE_INSTALLED__ = true;
  const KEY = '__HERMES_ANOTAI_MENU_CAPTURE_210__';
  const matches = url => String(url || '').includes('/nm-category/menu-merchant');
  const save = payload => {
    const catalog = payload?.data?.menu || payload?.menu || payload;
    if (!Array.isArray(catalog?.menu) || !Array.isArray(catalog?.menu_aux)) return;
    window.__HERMES_ANOTAI_CAPTURE_210__ = catalog;
    try { sessionStorage.setItem(KEY, JSON.stringify({ url: location.pathname, catalog })); } catch (_) {}
  };
  try {
    const prior = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (prior?.url === location.pathname) save(prior.catalog);
  } catch (_) {}
  const nativeFetch = window.fetch;
  window.fetch = function(...args) {
    const promise = nativeFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      if (matches(url)) promise.then(response => response.clone().json().then(save).catch(() => {})).catch(() => {});
    } catch (_) {}
    return promise;
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    this.__hermesAnotaMenu210 = matches(url);
    return nativeOpen.call(this, method, url, ...args);
  };
  XMLHttpRequest.prototype.send = function(...args) {
    if (this.__hermesAnotaMenu210) this.addEventListener('load', function() {
      try { save(typeof this.response === 'object' && this.response !== null ? this.response : JSON.parse(this.responseText)); } catch (_) {}
    });
    return nativeSend.apply(this, args);
  };
})();
