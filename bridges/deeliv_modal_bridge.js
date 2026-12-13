(function(){
'use strict';
if(window.__HERMES_DEELIV_BRIDGE__)return;
window.__HERMES_DEELIV_BRIDGE__=true;
window.addEventListener('hermes-deeliv-open-request',function(ev){
 const detail=ev.detail||{};const id=String(detail.id||'');
 if(!/^\d+$/.test(id))return;
 let ok=false,error='';
 try{
  if(window.itens&&typeof window.itens.modal==='function'){window.itens.modal(Number(id));ok=true;}
  else if(window.itens&&typeof window.itens.modal==='object'&&typeof window.itens.modal.open==='function'){window.itens.modal.open(Number(id));ok=true;}
  else error='Função itens.modal não disponível';
 }catch(e){error=String(e?.message||e)}
 window.dispatchEvent(new CustomEvent('hermes-deeliv-open-result',{detail:{token:detail.token,ok,error}}));
});
window.addEventListener('hermes-deeliv-close-request',function(){try{if(window.jQuery){window.jQuery('#estModal').modal('hide');}const close=document.querySelector('#estModal [data-dismiss=modal],#estModal .close');if(close)close.click();}catch(e){}});
})();
