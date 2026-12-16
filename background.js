import { rwolfCloneDefaults } from "./macros/defaults-module.js";
import "./demand-config.js";
const { DEFAULTS, installationChanges } = globalThis.GhostDemandConfig;

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get([...Object.keys(DEFAULTS), "autoAssign"]);
  const changes = installationChanges(current);
  if (Object.keys(changes).length) await chrome.storage.local.set(changes);
});

function isDemandQueue(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.origin === "https://cw-engine-1.onrender.com" &&
      url.pathname.replace(/\/$/, "") === "/fluxo-de-trabalho/producao-de-cardapio";
  } catch (_) { return false; }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GHOST_NOTIFY") {
    const tabId = sender?.tab?.id;
    if (!Number.isInteger(tabId) || !isDemandQueue(sender?.url || sender?.tab?.url)) {
      sendResponse?.({ ok: false });
      return false;
    }
    chrome.notifications.create(`ghost-demand-${tabId}-${crypto.randomUUID()}`, {
      type: "basic", iconUrl: "icons/icon128.png",
      title: String(message.title || "Ghost Cardápios · Nova demanda").slice(0, 100),
      message: String(message.message || "Uma demanda livre foi identificada.").slice(0, 240),
      priority: 1
    }, () => void chrome.runtime.lastError);
    sendResponse?.({ ok: true });
    return true;
  }
  if (message?.type === "GHOST_CONTENT_READY") {
    sendResponse?.({ ok: true });
    return true;
  }
});

// Clicking an alert only returns the user to the existing queue tab.
// It never submits a form, changes the responsible person or changes a status.
chrome.notifications.onClicked.addListener(async notificationId => {
  const match = /^ghost-demand-(\d+)-[0-9a-f-]+$/i.exec(notificationId);
  if (!match) return;
  try {
    const tab = await chrome.tabs.get(Number(match[1]));
    if (!isDemandQueue(tab?.url)) return;
    await chrome.tabs.update(tab.id, { active: true });
    if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.notifications.clear(notificationId);
  } catch (_) { /* The original tab may have been closed. */ }
});

// Zesto: POST JSON to the public storefront endpoints, restricted to the active Zesto tab.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_ZESTO_POST_214')return;
 (async()=>{try{
  const tab=new URL(sender?.tab?.url||'');
  if(tab.hostname!=='pedido.zesto.menu')throw Error('Aba Zesto não confirmada');
  const id=tab.pathname.match(/\/store\/[^/]+\/(\d+)/)?.[1];
  if(!id||String(message.body?.store_id)!==id)throw Error('Loja Zesto não autorizada');
  if(!['shop/index','item/detail'].includes(message.path))throw Error('Endpoint Zesto não autorizado');
  const url='https://menu-api.zesto.menu/bitoque/v1/api/'+message.path;
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(message.body),cache:'no-store'});
  if(!r.ok)throw Error('HTTP '+r.status);
  const json=await r.json();if(json.code!==0||!json.data)throw Error('API Zesto: '+(json.msg||json.code));
  sendResponse({ok:true,data:json.data});
 }catch(e){sendResponse({ok:false,error:String(e?.message||e)});}})();return true;
});

// Compraqui: execute the same GET used by the storefront in its page context.
// The extension service worker does not always receive the same response as the storefront.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_COMPRAQUI_PAGE_GET_206') return;
  (async () => {
    try {
      const tabId = sender?.tab?.id;
      const page = new URL(sender?.tab?.url || '');
      const url = new URL(String(message.url || ''));
      if (!Number.isInteger(tabId) || !page.hostname.endsWith('.compraqui.app') ||
          url.protocol !== 'https:' || url.hostname !== 'basiliskapi.compraqui.app' ||
          !/^\/api\/establishment\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(url.pathname) ||
          !['item','combo'].includes(url.searchParams.get('categoryType')) ||
          [...url.searchParams.keys()].some(k => k !== 'categoryType')) throw Error('Consulta Compraqui não autorizada');
      const [result] = await chrome.scripting.executeScript({
        target:{tabId}, world:'MAIN',
        func: async (apiUrl) => {
          try {
            const response = await fetch(apiUrl, {method:'GET',credentials:'include',headers:{Accept:'application/json, text/plain, */*','x-api-version':'3','x-app-id':'catalog','x-app-version':'2.2.3','hideerrormessage':'true'}});
            return {ok:response.ok,status:response.status,body:await response.text()};
          } catch(e) {return {ok:false,error:String(e?.message||e)};}
        }, args:[url.href]
      });
      const data = result?.result;
      if (!data?.ok) throw Error(data?.error || 'API na página HTTP '+(data?.status||'?'));
      sendResponse({ok:true,body:data.body});
    } catch(e) {sendResponse({ok:false,error:String(e?.message||e)});}
  })();
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_COMPRAQUI_API_202') return;
  (async () => {
    try {
      const page = new URL(sender?.tab?.url || '');
      if (!(page.hostname === 'compraqui.app' || page.hostname.endsWith('.compraqui.app')))
        throw Error('Aba Compraqui não confirmada');
      const url = new URL(String(message.url || ''));
      if (url.protocol !== 'https:' || url.hostname !== 'basiliskapi.compraqui.app' ||
          !/^\/api\/establishment\/[0-9a-f-]{36}\/(?:catalog|[0-9a-f-]{36})$/.test(url.pathname) ||
          (url.search && !/^\?categoryType=(?:item|combo)$/.test(url.search)))
        throw Error('Endpoint Compraqui não autorizado');
      const r = await fetch(url.href, {method:'GET',cache:'no-store',credentials:'include',headers:{Accept:'application/json, text/plain, */*','x-api-version':'3','x-app-id':'catalog','x-app-version':'2.2.3','hideerrormessage':'true'}});
      if (!r.ok) throw Error('API HTTP ' + r.status);
      sendResponse({ok:true,body:await r.text()});
    } catch(e) {sendResponse({ok:false,error:String(e?.message||e)});}
  })();
  return true;
});

import { detectPlatform, extractCatalogFromUrl } from './src/platforms/index.js';
import { getMultipedidosSlug, selectMultipedidosPayloads } from './src/platforms/multipedidos.js';


async function readMultipedidosSsr(tabId, rawUrl) {
  if (!Number.isInteger(tabId)) throw new Error('Aba do MultiPedidos não identificada.');
  const slug = getMultipedidosSlug(rawUrl);
  const [execution] = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (shopSlug) => {
      const node = document.querySelector('script#ng-state[type="application/json"]');
      if (!node?.textContent) return null;
      const state = JSON.parse(node.textContent);
      const key = `cardapio:${shopSlug}`;
      const payload = state[key] || Object.entries(state).find(([name]) => name.startsWith('cardapio:'))?.[1];
      return payload?.cardapio?.menu ? { apiUrl: 'HTML SSR ng-state', payload } : null;
    },
    args: [slug]
  });
  if (!execution?.result?.payload) throw new Error('HTML SSR sem catálogo estruturado.');
  return selectMultipedidosPayloads(rawUrl, [execution.result]);
}

async function fetchMultipedidosThroughPage(tabId, rawUrl) {
  if (!Number.isInteger(tabId)) throw new Error('Aba do pedir.delivery não identificada.');
  const slug = getMultipedidosSlug(rawUrl);
  const urls = [
    `https://cardapio.multipedidos.com.br/${encodeURIComponent(slug)}/cardapio.json`,
    `https://api.multipedidos.com.br/restaurant/data/v2/${encodeURIComponent(slug)}`
  ];

  const [execution] = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: async (sourceUrls) => {
      const results = [];
      for (const url of sourceUrls) {
        try {
          const response = await fetch(url, {
            method: 'GET',
            cache: 'no-store',
            credentials: 'omit',
            headers: {
              Accept: 'application/json',
              'Cache-Control': 'no-cache',
              Pragma: 'no-cache'
            }
          });
          if (!response.ok) {
            results.push({ ok: false, apiUrl: url, error: `HTTP ${response.status}` });
            continue;
          }
          const payload = await response.json();
          results.push({ ok: true, apiUrl: url, payload });
        } catch (error) {
          results.push({
            ok: false,
            apiUrl: url,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
      return results;
    },
    args: [urls]
  });

  const results = Array.isArray(execution?.result) ? execution.result : [];
  const valid = results.filter((item) => item?.ok && item?.payload);
  if (!valid.length) {
    const errors = results.map((item) => `${item?.apiUrl || 'fonte'}: ${item?.error || 'falha desconhecida'}`);
    throw new Error(`A própria página também não conseguiu obter o cardápio. ${errors.join(' | ')}`);
  }
  return selectMultipedidosPayloads(rawUrl, valid);
}

async function sleepMs(ms) {
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function sjComparableRoute(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''));
    let path = url.pathname.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    // O servidor pode canonicalizar index/index.php e barra final; para
    // adicionais-* só precisamos garantir mesma origem + mesma rota lógica.
    path = path.replace(/\.php$/i, '');
    return { origin: url.origin, path: path.toLowerCase() };
  } catch (_) {
    return { origin: '', path: '' };
  }
}

function sjSameRequestedRoute(targetUrl, currentUrl) {
  const target = sjComparableRoute(targetUrl);
  const current = sjComparableRoute(currentUrl);
  if (!target.origin || target.origin !== current.origin) return false;
  if (target.path === current.path) return true;
  return target.path !== '/' && current.path === `${target.path}/`.replace(/\/$/, '');
}

async function fetchSjHtmlByNavigation(sender, targetUrl, timeoutMs = 30000) {
  const sourceTabId = sender?.tab?.id;
  if (!Number.isInteger(sourceTabId)) throw new Error('Aba de origem SJ Informática não identificada.');

  const sourceTab = await chrome.tabs.get(sourceTabId);
  const sourceUrl = String(sourceTab?.url || '');
  let sourceOrigin = '';
  let targetOrigin = '';
  try {
    sourceOrigin = new URL(sourceUrl).origin;
    targetOrigin = new URL(targetUrl).origin;
  } catch (_) {}
  if (!sourceOrigin || sourceOrigin !== targetOrigin) {
    throw new Error('A navegação auxiliar SJ foi bloqueada porque a rota não pertence ao mesmo site da aba atual.');
  }

  let workerTabId = null;
  try {
    const created = await chrome.tabs.create({
      url: targetUrl,
      active: false,
      windowId: Number.isInteger(sourceTab?.windowId) ? sourceTab.windowId : undefined,
      openerTabId: sourceTabId
    });
    workerTabId = created?.id;
    if (!Number.isInteger(workerTabId)) throw new Error('Não consegui criar a aba auxiliar SJ Informática.');

    const startedAt = Date.now();
    let lastError = '';
    let targetObserved = false;
    while (Date.now() - startedAt < Math.max(10000, Number(timeoutMs) || 30000)) {
      try {
        // Chrome pode criar a aba em about:blank antes de iniciar a URL
        // solicitada. A 0.8.106 capturava esse documento cedo demais e todas
        // as páginas adicionais-* acabavam rejeitadas. Só executamos o parser
        // depois que a própria aba confirma que chegou à rota pedida.
        const tabState = await chrome.tabs.get(workerTabId);
        const currentUrl = String(tabState?.url || '');
        const pendingUrl = String(tabState?.pendingUrl || '');
        const currentMatches = sjSameRequestedRoute(targetUrl, currentUrl);
        const pendingMatches = sjSameRequestedRoute(targetUrl, pendingUrl);
        if (currentMatches) targetObserved = true;

        if (!targetObserved) {
          // pendingMatches significa que a navegação começou, mas o documento
          // atual ainda pode ser about:blank. Esperamos a troca efetiva.
          await sleepMs(pendingMatches ? 90 : 140);
          continue;
        }

        const [execution] = await chrome.scripting.executeScript({
          target: { tabId: workerTabId },
          world: 'MAIN',
          func: () => ({
            readyState: document.readyState,
            html: document.documentElement?.outerHTML || '',
            finalUrl: location.href,
            title: document.title || ''
          })
        });
        const result = execution?.result;
        if (!result || !sjSameRequestedRoute(targetUrl, result.finalUrl)) {
          lastError = `rota atual diferente da solicitada (${String(result?.finalUrl || currentUrl || 'sem URL')})`;
          await sleepMs(120);
          continue;
        }

        if (result.readyState !== 'loading' && typeof result.html === 'string' && result.html.length >= 80) {
          // Pequena janela para o template terminar handlers síncronos após
          // DOMContentLoaded. O site é PHP server-rendered; não esperamos
          // imagens ou outros recursos pesados para capturar complementos.
          await sleepMs(180);
          const [finalExecution] = await chrome.scripting.executeScript({
            target: { tabId: workerTabId },
            world: 'MAIN',
            func: () => ({
              readyState: document.readyState,
              html: document.documentElement?.outerHTML || '',
              finalUrl: location.href,
              title: document.title || ''
            })
          });
          const finalResult = finalExecution?.result || result;
          if (!sjSameRequestedRoute(targetUrl, finalResult?.finalUrl || result.finalUrl)) {
            lastError = 'a aba saiu da rota de adicionais antes da captura final';
            await sleepMs(120);
            continue;
          }
          return {
            ok: true,
            html: String(finalResult?.html || result.html || ''),
            finalUrl: String(finalResult?.finalUrl || result.finalUrl || targetUrl),
            title: String(finalResult?.title || result.title || ''),
            source: 'background-tab-navigation-synchronized'
          };
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await sleepMs(140);
    }
    throw new Error(`Timeout na navegação real SJ${lastError ? `: ${lastError}` : ''}`);
  } finally {
    if (Number.isInteger(workerTabId)) {
      try { await chrome.tabs.remove(workerTabId); } catch (_) {}
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'HERMES_XMENU_PAGE_JSONP_193') {
    (async () => {
      try {
        const u=new URL(String(message.url||''));
        if (u.protocol !== 'https:' || u.hostname !== 'adm.netcontroll.com.br' ||
            !/^\/wsxmenu3\/WSXMenu5\.asmx\/(NSCarregaProdutos0203|NSConsultaAcompanhamentosItem2)$/.test(u.pathname))
          throw new Error('Endpoint XMenu não permitido');
        if (!Number.isInteger(_sender?.tab?.id) || !/^https:\/\/pedido\.xmenu\.com\.br\//.test(_sender.tab.url||''))
          throw new Error('Abra a vitrine XMenu na aba ativa');
        const [run]=await chrome.scripting.executeScript({
          target:{tabId:_sender.tab.id},world:'MAIN',
          func:async (url) => {
            const u=new URL(url);
            const cb=u.searchParams.get('callback');
            if (!/^cb_[a-zA-Z0-9_]+$/.test(cb)) return {ok:false,error:'Callback inválido'};
            return await new Promise(resolve=>{
              let done=false;
              const script=document.createElement('script');
              const finish=(value)=>{if(done)return;done=true;clearTimeout(timeout);script.remove();try{delete window[cb]}catch(_){}resolve(value)};
              const timeout=setTimeout(()=>finish({ok:false,error:'Tempo limite de consulta pela página'}),20000);
              window[cb]=(data)=>finish({ok:true,data});
              script.onerror=()=>finish({ok:false,error:'Script JSONP bloqueado pela página'});
              script.src=u.href;
              (document.head||document.documentElement).appendChild(script);
            });
          },args:[u.href]
        });
        sendResponse(run?.result||{ok:false,error:'Sem retorno da página'});
      } catch(e){sendResponse({ok:false,error:String(e?.message||e)})}
    })();return true;
  }

  if (message?.type === 'HERMES_XMENU_FETCH_189') {
    (async () => {
      try {
        const url = new URL(String(message.url || ''));
        if (url.protocol !== 'https:' || url.hostname !== 'adm.netcontroll.com.br' ||
            !/^\/wsxmenu3\/WSXMenu5\.asmx\/(NSCarregaProdutos0203|NSConsultaAcompanhamentosItem2)$/.test(url.pathname)) {
          throw new Error('Endpoint XMenu não permitido');
        }
        const response = await fetch(url.href, {method:'GET', cache:'no-store', credentials:'omit'});
        if (!response.ok) throw new Error('XMenu HTTP ' + response.status);
        const body = (await response.text()).trim().replace(/;\s*$/, '');
        // Read the callback from the actual response, instead of imposing a
        // newly generated callback that the XMenu service might not honor.
        const match = body.match(/^([A-Za-z_$][\w$]*)\s*\(([\s\S]*)\)$/);
        if (!match) throw new Error('Resposta JSONP inesperada do XMenu: ' + body.slice(0, 120));
        const expected = (url.searchParams.get('callback') || '').trim();
        if (match[1] !== expected) throw new Error('Callback XMenu diferente do solicitado');
        const data = JSON.parse(match[2]);
        sendResponse({ok:true, data});
      } catch (error) {
        sendResponse({ok:false,error:String(error?.message || error)});
      }
    })();
    return true;
  }

  if (message?.type === 'HERMES_ANOTAI_FETCH_MENU_178') {
    (async () => {
      try {
        const url = 'https://api.anota.ai/clientauth/nm-category/menu-merchant?displaySources=DIGITAL_MENU';
        const response = await fetch(url, { method: 'GET', credentials: 'include', cache: 'reload', headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const payload = await response.json();
        const catalog = payload?.data?.menu || payload?.menu;
        if (!Array.isArray(catalog?.menu) || !Array.isArray(catalog?.menu_aux)) throw new Error('Resposta sem menu/menu_aux');
        sendResponse({ ok: true, catalog });
      } catch (error) { sendResponse({ ok: false, error: String(error?.message || error) }); }
    })();
    return true;
  }

  if (message?.type === 'HERMES_DOWNLOAD_TEXT_FILE') {
    (async () => {
      try {
        const rawName = String(message.filename || 'hermes_debug.json').trim() || 'hermes_debug.json';
        const filename = rawName.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9._() -]+/g, '_').slice(0, 180);
        const content = String(message.content || '');
        if (!content) throw new Error('Conteúdo do diagnóstico vazio.');

        const bytes = new TextEncoder().encode(content);
        // Mantém o data URL em uma faixa segura para o chrome.downloads.
        // O scraper EatFood compacta o diagnóstico antes de chegar aqui.
        if (bytes.byteLength > 5_500_000) {
          throw new Error(`Diagnóstico muito grande (${bytes.byteLength} bytes).`);
        }

        let binary = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        }
        const base64 = btoa(binary);
        const mime = String(message.mimeType || 'application/octet-stream').replace(/[\r\n]/g, '');
        const url = `data:${mime};base64,${base64}`;
        const downloadId = await chrome.downloads.download({
          url,
          filename,
          conflictAction: 'uniquify',
          saveAs: false
        });
        sendResponse({ ok: true, downloadId, filename, bytes: bytes.byteLength });
      } catch (error) {
        console.error('[Hermes] Falha ao baixar arquivo de diagnóstico:', error);
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (message?.type === 'HERMES_SJ_NAVIGATE_HTML') {
    (async () => {
      const targetUrl = String(message.url || '').trim();
      try {
        if (!/^https?:\/\//i.test(targetUrl)) throw new Error('URL SJ Informática inválida.');
        const result = await fetchSjHtmlByNavigation(_sender, targetUrl, 30000);
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (message?.type === 'HERMES_SJ_FETCH_HTML') {
    (async () => {
      const targetUrl = String(message.url || '').trim();
      try {
        if (!/^https?:\/\//i.test(targetUrl)) throw new Error('URL SJ Informática inválida.');
        const tabId = _sender?.tab?.id;
        let pageError = null;

        // Caminho principal: executa o fetch no MAIN world da própria página.
        // Isso replica cookies, sessão, origem e comportamento do navegador,
        // evitando respostas incompletas que alguns templates PHP devolvem a
        // content scripts quando dezenas de páginas de adicionais são lidas.
        if (Number.isInteger(tabId)) {
          try {
            const [execution] = await chrome.scripting.executeScript({
              target: { tabId },
              world: 'MAIN',
              func: async (url) => {
                try {
                  const response = await fetch(url, {
                    method: 'GET',
                    credentials: 'include',
                    cache: 'no-store',
                    redirect: 'follow',
                    headers: { Accept: 'text/html,application/xhtml+xml' }
                  });
                  const html = await response.text();
                  return {
                    ok: response.ok,
                    status: response.status,
                    html,
                    finalUrl: response.url || url,
                    error: response.ok ? '' : `HTTP ${response.status}`
                  };
                } catch (error) {
                  return { ok: false, status: 0, html: '', finalUrl: url, error: error instanceof Error ? error.message : String(error) };
                }
              },
              args: [targetUrl]
            });
            const result = execution?.result;
            if (result?.ok && typeof result.html === 'string' && result.html.length >= 40) {
              sendResponse({ ok: true, html: result.html, finalUrl: result.finalUrl || targetUrl, source: 'page-main' });
              return;
            }
            pageError = result?.error || `HTTP ${result?.status || 0}`;
          } catch (error) {
            pageError = error instanceof Error ? error.message : String(error);
          }
        }

        // Fallback: service worker com <all_urls>. As páginas públicas da SJ
        // normalmente não dependem de autenticação para mostrar o cardápio.
        const response = await fetch(targetUrl, {
          method: 'GET',
          cache: 'no-store',
          redirect: 'follow',
          headers: { Accept: 'text/html,application/xhtml+xml' }
        });
        const html = await response.text();
        if (!response.ok || !html || html.length < 40) {
          throw new Error(`${pageError ? `Página: ${pageError}. ` : ''}Background: HTTP ${response.status}${!html ? ' sem HTML' : ''}.`);
        }
        sendResponse({ ok: true, html, finalUrl: response.url || targetUrl, source: 'background' });
      } catch (error) {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }
  if (message?.type === 'HERMES_DETECT_PLATFORM') {
    sendResponse({ ok: true, platform: detectPlatform(message.url) });
    return false;
  }

  if (message?.type === 'HERMES_PEDIDOS10_PRODUCT') {
    (async () => {
      try {
        const productId = String(message.productId || '').trim();
        if (!/^\d+$/.test(productId)) throw new Error('ID de produto Pedidos10 inválido.');

        const apiToken = String(message.apiToken || 'A2016xkLosPrwqPcdpfPpOa595').trim();
        const endpoint = `https://api-app-pwa.pedidos10.com.br/api-V2/cardapios/id_estabelecimento_cardapio/${encodeURIComponent(productId)}/ind_carrinho/T/des_token//id-origem/3/num-versao/20`;
        let pageError = null;

        // Faz a chamada primeiro no MAIN world da própria aba. Assim a
        // requisição sai com a mesma origem/referer do PWA oficial e replica
        // o comportamento observado no HAR do Pedidos10.
        const tabId = _sender?.tab?.id;
        if (Number.isInteger(tabId)) {
          try {
            const [execution] = await chrome.scripting.executeScript({
              target: { tabId },
              world: 'MAIN',
              func: async (url, token) => {
                try {
                  const response = await fetch(url, {
                    headers: {
                      accept: 'application/json, text/plain, */*',
                      'X-Token': token
                    },
                    cache: 'no-store',
                    credentials: 'omit'
                  });
                  const text = await response.text();
                  let data = null;
                  try { data = text ? JSON.parse(text) : null; } catch (_) {}
                  return {
                    ok: response.ok,
                    status: response.status,
                    data,
                    error: response.ok ? '' : `HTTP ${response.status}`
                  };
                } catch (error) {
                  return { ok: false, status: 0, error: error instanceof Error ? error.message : String(error) };
                }
              },
              args: [endpoint, apiToken]
            });
            const result = execution?.result;
            if (result?.ok && result.data) {
              sendResponse({ ok: true, data: result.data, source: 'page-main' });
              return;
            }
            pageError = new Error(`API pela página retornou ${result?.error || `HTTP ${result?.status || 0}`}.`);
          } catch (error) {
            pageError = error;
          }
        }

        // Segundo caminho: service worker com host_permissions. Mantém o mesmo
        // X-Token público usado pelo PWA.
        const response = await fetch(endpoint, {
          headers: {
            accept: 'application/json, text/plain, */*',
            'X-Token': apiToken
          },
          cache: 'no-store',
          credentials: 'omit'
        });

        if (!response.ok) {
          const prefix = pageError ? `Página: ${pageError.message} ` : '';
          throw new Error(`${prefix}Background: API Pedidos10 retornou HTTP ${response.status}.`);
        }
        const data = await response.json();
        sendResponse({ ok: true, data, source: 'background' });
      } catch (error) {
        console.error('[Hermes] Falha ao consultar produto Pedidos10:', error);
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    })();
    return true;
  }

  if (message?.type === 'HERMES_PEDICOOK_PRODUCTS') {
    (async () => {
      try {
        const items = Array.isArray(message.items)
          ? message.items.slice(0, 24).map(item => ({
              id: String(item?.id || '').trim(),
              psize: String(item?.psize ?? '0').trim() || '0'
            })).filter(item => /^\d+$/.test(item.id))
          : [];
        if (!items.length) throw new Error('Lista de produtos Pedicook vazia ou inválida.');

        const tabId = _sender?.tab?.id;
        if (!Number.isInteger(tabId)) throw new Error('Aba do Pedicook não identificada.');

        const [execution] = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: async (inputItems) => {
            const clean = (value) => value == null ? '' : String(value).trim();
            const csrf = clean(document.querySelector('meta[name="csrf-token"]')?.getAttribute('content'));
            const slug = clean(location.pathname.split('/').filter(Boolean)[0]);

            const candidates = (action) => {
              const urls = [new URL(`/slug/${action}`, location.origin).href];
              if (slug && slug.toLowerCase() !== 'slug') {
                urls.push(new URL(`/${encodeURIComponent(slug)}/${action}`, location.origin).href);
              }
              return [...new Set(urls)];
            };

            async function postJson(action, data) {
              let last = null;
              for (const url of candidates(action)) {
                try {
                  const body = new URLSearchParams();
                  Object.entries(data || {}).forEach(([key, value]) => body.set(key, value == null ? '' : String(value)));
                  body.set('_method', 'GET');
                  const headers = {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest'
                  };
                  if (csrf) headers['X-CSRF-TOKEN'] = csrf;

                  const response = await fetch(url, {
                    method: 'POST',
                    headers,
                    body: body.toString(),
                    credentials: 'include',
                    cache: 'no-store'
                  });
                  const text = await response.text();
                  let json = null;
                  try { json = text ? JSON.parse(text) : null; } catch (_) {}
                  if (response.ok && json && typeof json === 'object') return { ok: true, json, url };
                  last = `HTTP ${response.status}${text ? `: ${text.slice(0, 120)}` : ''}`;
                } catch (error) {
                  last = error instanceof Error ? error.message : String(error);
                }
              }
              return { ok: false, error: last || `Falha em ${action}` };
            }

            function variantRequests(detail, psize) {
              const requests = [];
              if (String(psize) === '1' && Array.isArray(detail?.price)) {
                for (const row of detail.price) {
                  if (!Array.isArray(row) || Number(row[0]) <= 0) continue;
                  const type = clean(row[1]);
                  if (!type) continue;
                  const map = {
                    b: detail?.pizza_config?.b_flavors,
                    p: detail?.pizza_config?.p_flavors,
                    m: detail?.pizza_config?.m_flavors,
                    g: detail?.pizza_config?.g_flavors,
                    gg: detail?.pizza_config?.gg_flavors
                  };
                  requests.push({ key: type, type, flavors: map[type] ?? 0 });
                }
              } else if (String(psize) === '2' && Array.isArray(detail?.compl_g)) {
                for (const option of detail.compl_g) {
                  const type = clean(option?.id);
                  if (!type || Number(option?.price) <= 0) continue;
                  requests.push({ key: type, type, flavors: 0 });
                }
              }
              return requests;
            }

            async function loadOne(item) {
              const shown = await postJson('show_prod', { id: item.id, psize: item.psize });
              if (!shown.ok) return { id: item.id, psize: item.psize, ok: false, error: shown.error };

              const detail = shown.json;
              const variantDetails = {};
              const requests = variantRequests(detail, item.psize);
              for (const request of requests) {
                const extra = await postJson('get-compl', {
                  id: item.id,
                  type: request.type,
                  flavors: request.flavors
                });
                if (extra.ok) variantDetails[request.key] = extra.json;
              }
              return {
                id: item.id,
                psize: item.psize,
                ok: true,
                detail,
                variantDetails,
                sourceUrl: shown.url
              };
            }

            const results = new Array(inputItems.length);
            let cursor = 0;
            const workerCount = Math.min(4, inputItems.length);
            async function worker() {
              while (true) {
                const index = cursor++;
                if (index >= inputItems.length) return;
                results[index] = await loadOne(inputItems[index]);
              }
            }
            await Promise.all(Array.from({ length: workerCount }, worker));
            return { ok: true, results };
          },
          args: [items]
        });

        const result = execution?.result;
        if (!result?.ok || !Array.isArray(result.results)) {
          throw new Error(result?.error || 'A página Pedicook não retornou os detalhes esperados.');
        }
        sendResponse({ ok: true, results: result.results });
      } catch (error) {
        console.error('[Hermes] Falha ao consultar detalhes Pedicook:', error);
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (message?.type === 'HERMES_NEEMO_MENU') {
    (async () => {
      try {
        const slug = String(message.slug || '').trim().replace(/^\/+|\/+$/g, '');
        if (!slug) throw new Error('Slug da loja Neemo ausente.');
        const base = `https://ecommerce-api.prod.neemo.com.br/api/ecommerce/v1/merchants/${encodeURIComponent(slug)}`;
        const fetchJson = async (url, required = false, attempts = 2) => {
          let lastError = null;
          for (let attempt = 1; attempt <= attempts; attempt += 1) {
            try {
              const response = await fetch(url, {
                headers: { accept: 'application/json' },
                cache: 'no-store'
              });
              if (response.ok) return await response.json();
              lastError = new Error(`HTTP ${response.status}`);
            } catch (error) {
              lastError = error;
            }
            if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 180 * attempt));
          }
          if (required) throw lastError || new Error('Falha ao consultar API Neemo.');
          return null;
        };

        const [menu, menuSettings] = await Promise.all([
          fetchJson(`${base}/menu`, true, 2),
          fetchJson(`${base}/menu_settings`, false, 3)
        ]);
        sendResponse({ ok: true, menu, menuSettings });
      } catch (error) {
        console.error('[Hermes] Falha ao consultar API Neemo:', error);
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    })();
    return true;
  }

  if (message?.type !== 'HERMES_EXTRACT_CATALOG') return false;

  (async () => {
    try {
      let result;
      let primaryError = null;
      try {
        result = await extractCatalogFromUrl(message.url);
      } catch (error) {
        primaryError = error;
      }

      // O HTML SSR do pedir.delivery traz o catálogo já carregado pelo Angular.
      // Preferimos essa fonte quando disponível, mesmo se a API legada respondeu.
      if (detectPlatform(message.url) === 'multipedidos') {
        try {
          const ssrResult = await readMultipedidosSsr(_sender?.tab?.id, message.url);
          if (!result || ssrResult.rows.filter(row => row?.[0] === 'Produto').length >=
              result.rows.filter(row => row?.[0] === 'Produto').length) result = ssrResult;
        } catch (ssrError) {
          if (!result) primaryError = ssrError;
        }
      }

      // pedir.delivery é a interface atual do MultiPedidos. Em algumas lojas o
      // mesmo JSON que o app consegue carregar pode falhar quando solicitado
      // diretamente pelo service worker da extensão. Nessa situação repetimos
      // as duas fontes no MAIN world da aba e normalizamos o melhor payload.
      if (!result && detectPlatform(message.url) === 'multipedidos') {
        try {
          result = await fetchMultipedidosThroughPage(_sender?.tab?.id, message.url);
          result.warnings = [
            ...(result.warnings || []),
            `A leitura direta da API falhou e o Hermes recuperou o catálogo pela própria página: ${primaryError instanceof Error ? primaryError.message : String(primaryError || '')}`
          ];
        } catch (pageError) {
          throw new Error(
            `MultiPedidos/pedir.delivery: leitura direta falhou (${primaryError instanceof Error ? primaryError.message : String(primaryError)}). ` +
            `Fallback pela página também falhou (${pageError instanceof Error ? pageError.message : String(pageError)}).`
          );
        }
      }

      if (!result) throw primaryError || new Error('A plataforma não retornou um catálogo válido.');

      // O TSV completo não precisa atravessar o canal de mensagens: o Hermes
      // reutiliza as linhas normalizadas e gera o CSV no core central.
      const { tsv: _tsv, ...payload } = result;
      sendResponse(payload);
    } catch (error) {
      console.error('[Hermes] Falha de extração por API:', error);
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  })();

  return true;
});

// Sirrus Cook: read-only public menu API; restrict to the store of the requesting tab.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_SIRRUS_GET_215') return;
  (async () => {
    try {
      const page = new URL(sender?.tab?.url || '');
      if (page.hostname !== 'sirruscook.app' && !page.hostname.endsWith('.sirruscook.app')) throw Error('Aba Sirrus Cook não confirmada');
      const shop = decodeURIComponent(page.pathname.split('/').filter(Boolean)[0] || '');
      if (!/^[a-z0-9_-]+$/i.test(shop)) throw Error('Loja inválida');
      const allowed = ['api/empresa/' + shop, 'api/empresa/' + shop + '/grupos/produtos'];
      if (!allowed.includes(message.path)) throw Error('Endpoint não autorizado');
      const response = await fetch('https://cloud.sirruscook.app/' + message.path, {headers:{Accept:'application/json'},cache:'no-store'});
      if (!response.ok) throw Error('API Sirrus Cook HTTP ' + response.status);
      sendResponse({ok:true,data:await response.json()});
    } catch(e) {sendResponse({ok:false,error:String(e?.message||e)});}
  })();
  return true;
});

// BeeFood: requisita o catálogo no contexto da própria página, preservando
// Origin/Referer esperados pela API. Não utiliza credenciais artificiais.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_BEEFOOD_GET_220') return;
  (async () => {
    try {
      const tabId = sender?.tab?.id;
      const page = new URL(sender?.tab?.url || '');
      if (!Number.isInteger(tabId) || !(page.hostname === 'beefood.com.br' || page.hostname.endsWith('.beefood.com.br')))
        throw Error('Aba BeeFood não confirmada');
      const target = new URL(String(message.url || ''));
      if (target.protocol !== 'https:' || target.hostname !== 'app.beetechapi.be' ||
          !/^\/datasnap\/rest\/tempresa\/listaBeeshopDetalhe\/\d+\/\d+\/produto\/0\/1$/.test(target.pathname) ||
          target.search || target.hash)
        throw Error('Endpoint BeeFood não autorizado');
      const executions = await chrome.scripting.executeScript({
        target: {tabId, frameIds: [sender.frameId ?? 0]},
        world: 'MAIN',
        args: [target.href],
        func: async url => {
          try {
            const response = await fetch(url, {method:'GET', mode:'cors', credentials:'omit', headers:{Accept:'application/json, text/plain, */*'}});
            if (!response.ok) return {ok:false,error:'BeeFood API HTTP '+response.status+' (contexto da página)'};
            const data = await response.json();
            if (typeof data !== 'string' && !Array.isArray(data)) return {ok:false,error:'BeeFood: formato inesperado da API'};
            return {ok:true,data};
          } catch (error) {return {ok:false,error:'BeeFood: falha na consulta pela página: '+String(error?.message||error)};}
        }
      });
      const result = executions?.[0]?.result;
      sendResponse(result || {ok:false,error:'BeeFood: página não retornou resposta'});
    } catch (error) {sendResponse({ok:false,error:String(error?.message||error)});}
  })();
  return true;
});

// Read only the previously observed BeeFood catalog in the matching tab.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_BEEFOOD_CAPTURE_223') return;
  (async () => {
    try {
      const tabId = sender?.tab?.id;
      const page = new URL(sender?.tab?.url || '');
      const url = new URL(String(message.url || ''));
      if (!Number.isInteger(tabId) || page.hostname !== 'menu.beefood.com.br' ||
          url.hostname !== 'app.beetechapi.be' || !/^\/datasnap\/rest\/tempresa\/listaBeeshopDetalhe\/\d+\/\d+\/produto\/0\/1$/.test(url.pathname))
        throw Error('Origem ou endpoint não confirmado');
      const scripts = await chrome.scripting.executeScript({
        target:{tabId,frameIds:[sender.frameId ?? 0]},world:'MAIN',
        args:[url.href],func: expected => {
          const cache = window.__HERMES_BEEFOOD_CATALOG_223__;
          return cache?.url === expected ? {ok:true,data:cache.data} : {ok:false};
        }
      });
      sendResponse(scripts?.[0]?.result || {ok:false});
    } catch (error) {sendResponse({ok:false,error:String(error?.message || error)});}
  })();
  return true;
});

// Delivery Much: persist public storefront responses captured during ordinary browsing.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_DM_STORE_251')return;
 (async()=>{try{
  const page=new URL(sender?.url||sender?.tab?.url||'');
  if(!/(^|\.)deliverymuch\.com\.br$/.test(page.hostname))throw Error('Origem inválida');
  const path=String(message.path||'');
  if(!(/^\/v1\/companies\/[^/]+\/[^/]+$/.test(path)||/^\/companies\/[a-f0-9-]{36}\/products$/i.test(path)||/^\/products\/[^/]+\/menu$/.test(path)))throw Error('Rota inválida');
  const data=message.data;
  if(!data||typeof data!=='object'||JSON.stringify(data).length>3000000)throw Error('Resposta inválida');
  const key='hermes_dm_251_'+page.hostname+page.pathname+'_'+path;
  await chrome.storage.local.set({[key]:{data,at:Date.now()}});
  sendResponse({ok:true});
 }catch(e){sendResponse({ok:false,error:String(e.message||e)});}})();return true;
});

// Delivery Much: non-invasive capture diagnostics for the active storefront.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_DM_DIAGNOSTICS_252')return;
 (async()=>{try{
  const page=new URL(sender?.tab?.url||'');
  if(!/(^|\.)deliverymuch\.com\.br$/.test(page.hostname))throw Error('Aba inválida');
  const tabId=sender?.tab?.id;
  const frames=await chrome.scripting.executeScript({target:{tabId,allFrames:true},world:'MAIN',func:()=>window.__HERMES_DM_CAPTURE_247__?.diagnostics?.()||null});
  const prefix='hermes_dm_251_'+page.hostname+page.pathname+'_';
  const all=await chrome.storage.local.get(null);
  const paths=Object.keys(all).filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length));
  sendResponse({ok:true,frames:frames.map(x=>x.result).filter(Boolean),storedPaths:paths});
 }catch(e){sendResponse({ok:false,error:String(e.message||e)});}})();return true;
});

// Delivery Much: consulta exclusiva ao cache capturado, sem gerar novas requisições bloqueadas.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_DELIVERYMUCH_CAPTURE_249')return;
 (async()=>{try{
  const page=new URL(sender?.tab?.url||'');
  if(!/(^|\.)deliverymuch\.com\.br$/.test(page.hostname))throw Error('Aba inválida');
  const path=String(message.path||'');
  if(!/^\/products\/[^/]+\/menu$/.test(path))throw Error('Caminho inválido');
  const tabId=sender?.tab?.id;if(!Number.isInteger(tabId))throw Error('Aba indisponível');
  const result=await chrome.scripting.executeScript({target:{tabId,allFrames:true},world:'MAIN',args:[path],func:p=>window.__HERMES_DM_CAPTURE_247__?.get(p)||null});
  let data=result?.find(x=>x.result)?.result;
  if(!data){try{const key='hermes_dm_251_'+page.hostname+page.pathname+'_'+path;data=(await chrome.storage.local.get(key))[key]?.data;}catch(e){}}
  sendResponse(data?{ok:true,data}:{ok:false});
 }catch(e){sendResponse({ok:false,error:String(e.message||e)});}})();return true;
});

// Delivery Much: acesso somente às APIs públicas da loja aberta na aba solicitante.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_DELIVERYMUCH_GET_245')return;
 (async()=>{try{
  const page=new URL(sender?.tab?.url||'');
  if(!/(^|\.)deliverymuch\.com\.br$/.test(page.hostname))throw Error('Aba Delivery Much não confirmada');
  const match=page.pathname.match(/^\/lista-lojas\/([^/]+)\/([^/?#]+)/);
  if(!match)throw Error('Página da loja inválida');
  const path=String(message.path||'');
  const allowed=path==='/v1/companies/'+match[1]+'/'+match[2]||
   /^\/companies\/[a-f0-9-]{36}\/products$/i.test(path)||
   /^\/products\/[^/]+\/menu$/.test(path);
  if(!allowed)throw Error('Endpoint não autorizado');
  // Prefer structured responses captured while the storefront loaded normally.
  const tabId=sender?.tab?.id;
  if(Number.isInteger(tabId)){
   try{
    const captured=await chrome.scripting.executeScript({target:{tabId,frameIds:[sender.frameId??0]},world:'MAIN',args:[path],func:p=>window.__HERMES_DM_CAPTURE_247__?.get(p)||null});
    if(captured?.[0]?.result){sendResponse({ok:true,data:captured[0].result});return;}
   }catch(e){}
  }
  // Read persisted browser-captured responses before any network request.
  const capturedKey='hermes_dm_251_'+page.hostname+page.pathname+'_'+path;
  try{const item=(await chrome.storage.local.get(capturedKey))[capturedKey];if(item?.data){sendResponse({ok:true,data:item.data,fromCapture:true});return;}}catch(e){}
  // Persist confirmed storefront responses for later runs when the API rejects extension requests.
  const cacheKey='hermes_dm_250_'+page.hostname+page.pathname+'_'+path;
  const persist=async data=>{try{await chrome.storage.local.set({[cacheKey]:{data,at:Date.now()}});}catch(e){}};
  const cached=async()=>{try{const x=(await chrome.storage.local.get(cacheKey))[cacheKey];return x?.data||null;}catch(e){return null;}};
  let failure='';
  try {
   const response=await fetch('https://bffnewsite.devmuch.com.br'+path,{headers:{Accept:'application/json'},credentials:'include',cache:'no-store',signal:AbortSignal.timeout(3500)});
   if(response.ok){const data=await response.json();await persist(data);sendResponse({ok:true,data});return;}
   failure='HTTP '+response.status;
  }catch(e){failure=String(e?.message||e);}
  // Retry in the actual storefront tab, using the page's own origin, cookies and CORS context.
  // No injected tokens, synthetic headers or third-party proxy.
  if(!Number.isInteger(tabId))throw Error(failure);
  const result=await chrome.scripting.executeScript({target:{tabId,frameIds:[sender.frameId??0]},world:'MAIN',args:[path],func:async p=>{
   try{
    const r=await fetch('https://bffnewsite.devmuch.com.br'+p,{credentials:'include',headers:{Accept:'application/json'},signal:AbortSignal.timeout(3500)});
    if(!r.ok)return {ok:false,error:'HTTP '+r.status};
    return {ok:true,data:await r.json()};
   }catch(e){return {ok:false,error:String(e?.message||e)};}
  }});
  const attempt=result?.[0]?.result;
  if(attempt?.ok){await persist(attempt.data);sendResponse(attempt);return;}
  const previous=await cached();if(previous){sendResponse({ok:true,data:previous,fromCache:true});return;}
  throw Error('API bloqueada ('+failure+'; tentativa na página: '+(attempt?.error||'indisponível')+')');
 }catch(e){sendResponse({ok:false,error:String(e.message||e)});}})();return true;
});

// OlaClick: API pública de detalhes, acessada pelo service worker para evitar CORS da loja.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HERMES_OLACLICK_PRODUCT_DETAIL_261') return;
  (async () => {
    try {
      const page = new URL(sender?.tab?.url || '');
      if (!(page.hostname === 'ola.click' || page.hostname.endsWith('.ola.click') ||
            page.hostname === 'olaclick.net' || page.hostname.endsWith('.olaclick.net')))
        throw new Error('Aba OlaClick não confirmada');
      const companyId = String(message.companyId || '');
      const slug = String(message.slug || '');
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(companyId) ||
          !/^[a-z0-9][a-z0-9_-]{0,199}$/i.test(slug)) throw new Error('Parâmetros inválidos');
      const url = `https://api.olaclick.app/ms-products/public/companies/${companyId}/products/${encodeURIComponent(slug)}`;
      const response = await fetch(url, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`API HTTP ${response.status}`);
      sendResponse({ ok: true, body: await response.json() });
    } catch (error) { sendResponse({ ok: false, error: String(error?.message || error) }); }
  })();
  return true;
});

// AppSimpliza: consulta de detalhes com parâmetros da própria vitrine aberta.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='HERMES_APPSIMPLIZA_DETAIL_301')return;
 (async()=>{try{
  const tab=new URL(sender?.tab?.url||'');
  if(!/^[a-z0-9-]+\.appsimpliza\.com\.br$/i.test(tab.hostname))throw Error('Aba AppSimpliza não autorizada');
  const data=message.data||{};
  const allowed=['codItem','codCat','titulo','descricao','preco','harrypotter','destino','corPrimaria','corSecundaria','corTexto'];
  if(!data.codItem||!data.codCat||!data.harrypotter)throw Error('Parâmetros incompletos');
  const body=new URLSearchParams();for(const k of allowed)body.set(k,String(data[k]??''));body.set('evento','Individual');body.set('acao','Popula Modal itens');
  const response=await fetch('https://appsimpliza.com.br/template1/eventosSitePedidos.php',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},body:body.toString(),credentials:'include',signal:AbortSignal.timeout(14000)});
  if(!response.ok)throw Error('HTTP '+response.status);
  const html=await response.text();if(!html.includes('modal-item'))throw Error('Resposta sem detalhes do item');
  sendResponse({ok:true,html});
 }catch(e){sendResponse({ok:false,error:String(e.message||e)});}})();return true;
});

async function initGhostMacros(){ const {ghostMacros}=await chrome.storage.local.get("ghostMacros"); if(ghostMacros==null) await chrome.storage.local.set({ghostMacros:rwolfCloneDefaults()}); }
chrome.runtime.onInstalled.addListener(()=>initGhostMacros().catch(console.error));
chrome.runtime.onStartup.addListener(()=>initGhostMacros().catch(console.error));
