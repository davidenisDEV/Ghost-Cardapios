(() => {
  if (window.__HERMES_YOUDELIVERY_BRIDGE__) return;
  window.__HERMES_YOUDELIVERY_BRIDGE__ = true;
  const ID='__hermes_youdelivery_data__';
  const cleanObj=(obj)=>{ try{return JSON.parse(JSON.stringify(obj,(k,v)=>typeof v==='function'?undefined:v));}catch(_){return null;} };
  function capture(){
    try {
      if (!window.angular) return;
      const categories=[]; const products=[]; const seenC=new Set(), seenP=new Set();
      document.querySelectorAll('[ng-repeat*="Itens.Categorias"]').forEach(el=>{
        try{const s=angular.element(el).scope(); const c=s&&s.c; if(c&&c.IdCategoria!=null&&!seenC.has(String(c.IdCategoria))){seenC.add(String(c.IdCategoria));categories.push(cleanObj(c));}}catch(_){}
      });
      document.querySelectorAll('[ng-repeat*="Itens.Produtos"]').forEach(el=>{
        try{const s=angular.element(el).scope(); const p=s&&s.p; if(p&&p.IdProduto!=null&&!seenP.has(String(p.IdProduto))){seenP.add(String(p.IdProduto));products.push(cleanObj(p));}}catch(_){}
      });
      let root=null, detail=null;
      try{root=angular.element(document.querySelector('[ng-controller*="NovoPedidoController"]')||document.body).scope(); detail=cleanObj(root&&root.ItemAdicionar);}catch(_){}
      let carrier=document.getElementById(ID); if(!carrier){carrier=document.createElement('script');carrier.type='application/json';carrier.id=ID;document.documentElement.appendChild(carrier);}
      carrier.textContent=JSON.stringify({version:1,categories,products,detail,at:Date.now()});
    } catch(_) {}
  }
  capture(); setTimeout(capture,500); setTimeout(capture,1500); setInterval(capture,5000);
  document.addEventListener('HERMES_YOUDELIVERY_CAPTURE',capture);
})();
