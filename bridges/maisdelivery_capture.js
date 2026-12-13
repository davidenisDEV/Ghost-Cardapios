(function () {
  'use strict';
  if (window.__HERMES_MAISDELIVERY_API_DIAG__) return;
  window.__HERMES_MAISDELIVERY_API_DIAG__ = true;
  const KEY = '__HERMES_MAISDELIVERY_OPERATIONS_V1__';
  const operations = [];
  const note = (url, body, response) => {
    try {
      if (!String(url).includes('/oapi/v1/controller/operacao_oapi.php')) return;
      const request = typeof body === 'string' ? JSON.parse(body) : null;
      if (!request || !Number.isFinite(Number(request.nr_operacao))) return;
      let parsed = null;
      try { parsed = JSON.parse(response); } catch (_) {}
      // Cache ONLY public menu structures. Never persist customer, account,
      // address, session or restaurant metadata from the API response.
      if (Number(request.nr_operacao)===21 && parsed?.retorno==='OK' && Array.isArray(parsed?.cardapio?.categorias)) {
        const pick=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj?.[k]]).filter(([,v])=>v!==undefined));
        const product=p=>({...pick(p,['idCardapio','dsNome','dsDescricao','vlItem','vlMinimo','dsImagem','dsImgPro','dsImgSub']),niveis:(p.niveis||[]).map(l=>({...pick(l,['dsTitulo','qtMinOpcao','qtMaxOpcao']),opcoesNivel:(l.opcoesNivel||[]).map(o=>pick(o,['dsNome','dsDescricao','vlItem','flgAtivo']))}))});
        const cat=c=>({...pick(c,['dsCategoria']),produtos:(c.produtos||[]).map(product),subcategorias:(c.subcategorias||[]).map(s=>({...pick(s,['dsSubCategoria']),produtos:(s.produtos||[]).map(product)}))});
        const promo=parsed.promocao?.categorias;
        const catalog={retorno:'OK',idRestaurante:String(request.idRestaurante||''),cardapio:{categorias:parsed.cardapio.categorias.map(cat)},promocao:promo?{categorias:{...pick(promo,['dsCategoria']),items:(promo.items||[]).map(p=>pick(p,['dsPromocao','dsNome','vlDesconto','vlNormal','dsImagem','dsImagemUrl']))}}:undefined};
        try { sessionStorage.setItem('__HERMES_MAISDELIVERY_MENU21_V2__',JSON.stringify(catalog)); } catch (_) {}
      }
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      const item = {op:Number(request.nr_operacao), count:Array.isArray(parsed)?parsed.length:null, keys:first && typeof first==='object'?Object.keys(first).slice(0,45):[], time:Date.now()};
      operations.push(item);
      while (operations.length>100) operations.shift();
      sessionStorage.setItem(KEY,JSON.stringify(operations));
    } catch (_) {}
  };
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function(input,init) {
      const url = typeof input === 'string' ? input : input && input.url;
      const body = init && init.body;
      const result = originalFetch.apply(this,arguments);
      if (String(url||'').includes('operacao_oapi.php')) result.then(r=>r.clone().text().then(t=>note(url,body,t)).catch(()=>{})).catch(()=>{});
      return result;
    };
  }
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const open=XHR.prototype.open,send=XHR.prototype.send;
    XHR.prototype.open=function(method,url){this.__hermesMaisUrl=String(url||'');return open.apply(this,arguments);};
    XHR.prototype.send=function(body){
      if (this.__hermesMaisUrl && this.__hermesMaisUrl.includes('operacao_oapi.php')) {
        const url=this.__hermesMaisUrl;
        this.addEventListener('load',function(){try{if(typeof this.responseText==='string')note(url,body,this.responseText);}catch(_){}});
      }
      return send.apply(this,arguments);
    };
  }
})();
