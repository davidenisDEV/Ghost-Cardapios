(()=>{
'use strict';
if(window.__HERMES_DM_BRIDGE_251__)return;
window.__HERMES_DM_BRIDGE_251__=true;
window.addEventListener('message',event=>{
 if(event.source!==window||event.origin!==location.origin)return;
 const msg=event.data;
 if(!msg||msg.source!=='HERMES_DM_CAPTURE_251'||typeof msg.path!=='string'||!msg.data)return;
 if(!(/^\/v1\/companies\/[^/]+\/[^/]+$/.test(msg.path)||/^\/companies\/[a-f0-9-]{36}\/products$/.test(msg.path)||/^\/products\/[^/]+\/menu$/.test(msg.path)))return;
 try{chrome.runtime.sendMessage({type:'HERMES_DM_STORE_251',path:msg.path,data:msg.data},()=>void chrome.runtime.lastError);}catch{}
});
})();
