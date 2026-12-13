const platformEl = document.getElementById("platform");
const linkEl = document.getElementById("storeLink");
const btn = document.getElementById("btnExtrair");
const btnParar = document.getElementById("btnParar");
const uploadImagesEl = document.getElementById("uploadImages");
const statusCard = document.getElementById("statusCard");
const statusTitle = document.getElementById("statusTitle");
const statusDesc = document.getElementById("statusDesc");
const footerStatus = document.getElementById("footerStatus");
const failCard = document.getElementById("failCard");
const appVersionEl = document.getElementById("appVersion");
const footerVersionEl = document.getElementById("footerVersion");
const resultDetails = document.getElementById("resultDetails");
const resultDetailsToggle = document.getElementById("resultDetailsToggle");
const resultDetailsSummary = document.getElementById("resultDetailsSummary");
const resultDetailsPanel = document.getElementById("resultDetailsPanel");
const resultDetailsActionText = document.getElementById("resultDetailsActionText");
const coverageDetails = document.getElementById("coverageDetails");
const coverageDetailsTitle = document.getElementById("coverageDetailsTitle");
const coverageDetailsList = document.getElementById("coverageDetailsList");
const noPriceDetails = document.getElementById("noPriceDetails");
const noPriceDetailsTitle = document.getElementById("noPriceDetailsTitle");
const noPriceDetailsList = document.getElementById("noPriceDetailsList");
const warningDetails = document.getElementById("warningDetails");
const warningDetailsTitle = document.getElementById("warningDetailsTitle");
const warningDetailsList = document.getElementById("warningDetailsList");
const copyWarningsBtn = document.getElementById("copyWarningsBtn");
let currentWarnings = [];
copyWarningsBtn?.addEventListener("click", async () => {
  if (!currentWarnings.length) return;
  const text = currentWarnings.map((w, i) => `${i + 1}. ${w}`).join("\n");
  try { await navigator.clipboard.writeText(text); copyWarningsBtn.textContent = "Avisos copiados!"; }
  catch (_) { copyWarningsBtn.textContent = "Não foi possível copiar"; }
});

function atualizarVersaoVisual() {
  try {
    const versao = chrome.runtime.getManifest()?.version;
    if (appVersionEl && versao) appVersionEl.textContent = `Alpha ${versao}`;
    if (footerVersionEl && versao) footerVersionEl.textContent = `v${versao}`;
  } catch (_) {
    // Mantém o valor de fallback do HTML.
  }
}


const arquivosPorPlataforma = {
  ifood: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/ifood.js", "runner/content_entry.js"],
  appsimpliza: ["core/planilha_unica.js", "scrapers/appsimpliza.js", "runner/content_entry.js"],
  zesto: ["core/planilha_unica.js", "scrapers/zesto.js", "runner/content_entry.js"],
  sisfood: ["core/planilha_unica.js", "scrapers/sisfood.js", "runner/content_entry.js"],
  beefood: ["core/planilha_unica.js", "scrapers/beefood.js", "runner/content_entry.js"],
  deliverymuch: ["core/planilha_unica.js", "scrapers/deliverymuch.js", "runner/content_entry.js"],
  kodee: ["core/planilha_unica.js", "scrapers/kodee.js", "runner/content_entry.js"],
  eflorista: ["core/planilha_unica.js", "scrapers/eflorista.js", "runner/content_entry.js"],
  sirruscook: ["core/planilha_unica.js", "scrapers/sirruscook.js", "runner/content_entry.js"],
  compraqui: ["core/planilha_unica.js", "scrapers/compraqui.js", "runner/content_entry.js"],
  diggy: ["core/planilha_unica.js", "scrapers/diggy.js", "runner/content_entry.js"],
  menudino: ["core/planilha_unica.js", "scrapers/menudino.js", "runner/content_entry.js"],
  yooga: ["core/planilha_unica.js", "scrapers/yooga.js", "runner/content_entry.js"],
  saipos: ["core/planilha_unica.js", "scrapers/legacy/saipos.js", "runner/content_entry.js"],
  whatsapp: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/legacy/whatsapp.js", "runner/content_entry.js"],
  instadelivery: ["core/planilha_unica.js", "scrapers/instadelivery.js", "runner/content_entry.js"],
  takeat: ["core/planilha_unica.js", "scrapers/takeat.js", "runner/content_entry.js"],
  batataisfood: ["core/planilha_unica.js", "scrapers/batataisfood.js", "runner/content_entry.js"],
  pedidosite: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/pedidosite.js", "runner/content_entry.js"],
  pedidos10: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/pedidos10.js", "runner/content_entry.js"],
  prefirodelivery: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/prefirodelivery.js", "runner/content_entry.js"],
  pedicook: ["core/planilha_unica.js", "scrapers/pedicook.js", "runner/content_entry.js"],
  anotai: ["core/planilha_unica.js", "scrapers/legacy_imported/anotai.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  goomer: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/legacy_imported/goomer.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  deeliv: ["core/planilha_unica.js", "scrapers/deeliv.js", "runner/content_entry.js"],
  olaclick: ["core/planilha_unica.js", "scrapers/olaclick.js", "runner/content_entry.js"],
  levilo: ["core/planilha_unica.js", "scrapers/legacy_imported/levilo.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  hubt: ["core/planilha_unica.js", "scrapers/legacy_imported/hubt.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  jotaja: ["core/planilha_unica.js", "scrapers/legacy_imported/jotaja.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  cardapiodigital: ["core/planilha_unica.js", "scrapers/legacy_imported/cardapiodigital.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  neemo: ["core/planilha_unica.js", "scrapers/legacy_imported/neemo.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  legacycw: ["core/planilha_unica.js", "scrapers/cardapioweb.js", "runner/content_entry.js"],
  whatsmenu: ["core/planilha_unica.js", "scrapers/api_catalog.js", "runner/content_entry.js"],
  multipedidos: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/api_catalog.js", "runner/content_entry.js"],
  deliverydireto: ["core/planilha_unica.js", "scrapers/deliverydireto.js", "runner/content_entry.js"],
  semola: ["core/planilha_unica.js", "scrapers/legacy_imported/semola.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  menuintegrado: ["core/planilha_unica.js", "scrapers/legacy_imported/wolf.js", "scrapers/legacy_adapter.js", "runner/content_entry.js"],
  grandchef: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/grandchef.js", "runner/content_entry.js"],
  brendi: ["core/planilha_unica.js", "scrapers/brendi_adapter.js", "scrapers/brendi.js", "runner/content_entry.js"],
  aiqfome: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/aiqfome_adapter.js", "scrapers/aiqfome.js", "runner/content_entry.js"],
  alphi: ["core/planilha_unica.js", "scrapers/alphi.js", "runner/content_entry.js"],
  gomanda: ["core/planilha_unica.js", "scrapers/gomanda.js", "runner/content_entry.js"],
  meucardapio: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/meucardapio.js", "runner/content_entry.js"],
  mandarpedido: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/mandarpedido.js", "runner/content_entry.js"],
  gplustogo: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/gplustogo.js", "runner/content_entry.js"],
  bigd: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/bigd.js", "runner/content_entry.js"],
  sjinformatica: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/sjinformatica_snapshot.js", "scrapers/sjinformatica.js", "runner/content_entry.js"],
  expressodelivery: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/expressodelivery.js", "runner/content_entry.js"],
  "7cincoo": ["core/planilha_unica.js", "scrapers/7cincoo.js", "runner/content_entry.js"],
  eatfood: ["core/planilha_unica.js", "scrapers/eatfood.js", "runner/content_entry.js"],
  youdelivery: ["core/planilha_unica.js", "scrapers/youdelivery.js", "runner/content_entry.js"],
  nexpedidos: ["core/planilha_unica.js", "scrapers/nexpedidos.js", "runner/content_entry.js"],
  gesfood: ["core/planilha_unica.js", "scrapers/gesfood.js", "runner/content_entry.js"],
  xmenu: ["core/planilha_unica.js", "scrapers/xmenu.js", "runner/content_entry.js"],
  texanobar: ["core/planilha_unica.js", "scrapers/texanobar.js", "runner/content_entry.js"],
  matafoomi: ["core/planilha_unica.js", "scrapers/matafoomi.js", "runner/content_entry.js"],
  inovardelivery: ["core/planilha_unica.js", "scrapers/inovardelivery.js", "runner/content_entry.js"],
  maisdelivery: ["core/planilha_unica.js", "core/image_uploader.js", "scrapers/maisdelivery.js", "runner/content_entry.js"],
  gdoor: ["core/planilha_unica.js", "scrapers/gdoor.js", "runner/content_entry.js"],
  proteinup: ["core/planilha_unica.js", "scrapers/proteinup.js", "runner/content_entry.js"],
  dguests: ["core/planilha_unica.js", "scrapers/dguests.js", "runner/content_entry.js"],
  fastfood: ["core/planilha_unica.js", "scrapers/fastfood.js", "runner/content_entry.js"],
  wabiz: ["core/planilha_unica.js", "scrapers/wabiz.js", "runner/content_entry.js"],
  acaiestation: ["core/planilha_unica.js", "scrapers/acaiestation.js", "runner/content_entry.js"],
  adegadopatrao: ["core/planilha_unica.js", "scrapers/adegadohomi.js", "runner/content_entry.js"],
  universal: ["core/planilha_unica.js", "scrapers/universal.js", "runner/content_entry.js"]
};

const nomes = {
  gdoor: "GDoor Self-Service",
  ifood: "iFood",
  batataisfood: "Batatais Food",
  pedidosite: "PedidoSite / ClienteFiel",
  pedidos10: "Pedidos10",
  prefirodelivery: "Prefiro Delivery",
  pedicook: "Pedicook",
  appsimpliza: "AppSimpliza",
  zesto: "Zesto Menu",
  sisfood: "SisFood",
  beefood: "BeeFood",
  deliverymuch: "Delivery Much",
  kodee: "Kodee Online",
  eflorista: "eFlorista / Floricultura Helena",
  sirruscook: "Sirrus Cook",
  compraqui: "Compraqui / Movve Food",
  diggy: "Diggy Distribuidora",
  menudino: "MenuDino",
  yooga: "Yooga / Domínio próprio",
  saipos: "Saipos",
  whatsapp: "WhatsApp Catálogo",
  instadelivery: "InstaDelivery",
  takeat: "Takeat",
  anotai: "Anota Aí", goomer: "Goomer", olaclick: "OlaClick", deeliv: "Deeliv", levilo: "Levilo",
  hubt: "Hubt", jotaja: "JotaJá", cardapiodigital: "Cardápio Digital", neemo: "Neemo",
  legacycw: "Cardápio Web", whatsmenu: "WhatsMenu", multipedidos: "Pedir Delivery / MultiPedidos", deliverydireto: "Delivery Direto",
  semola: "Sêmola", menuintegrado: "Menu Integrado", grandchef: "GrandChef", brendi: "Brendi", aiqfome: "aiqfome", alphi: "Alphi", gomanda: "Gomanda", meucardapio: "MeuCardápio", mandarpedido: "Mandar Pedido / Suitable", gplustogo: "Gplus ToGO", bigd: "BigD", sjinformatica: "SJ Informática / Delivery Interativo", expressodelivery: "Expresso Delivery / Pedido.app.br", "7cincoo": "7cincoo", eatfood: "EatFood", youdelivery: "YouDelivery", nexpedidos: "NexPedidos", gesfood: "GesFood", xmenu: "XMenu", texanobar: "Texano Bar", matafoomi: "MataFoomi", inovardelivery: "Inovar Delivery", maisdelivery: "Mais Delivery", proteinup: "ProteinUp Food",
  dguests: "DGuests",
  fastfood: "FastFood / Cardapio.ai",
  wabiz: "Wabiz",
  acaiestation: "AçaíStation / Biblioteca Portátil",
  adegadopatrao: "NexApp / Adega do Homi",
  universal: "Extrator universal (experimental)"
};

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function setCard(tipo, titulo, desc) {
  statusCard.classList.remove("ok", "warning", "error", "detecting");
  statusCard.classList.add(tipo);
  statusTitle.textContent = titulo;
  statusDesc.textContent = desc;
}

function setFooter(texto) {
  footerStatus.textContent = texto;
}

function limparLista(el) {
  while (el?.firstChild) el.removeChild(el.firstChild);
}

function preencherLista(el, itens = [], restante = 0) {
  limparLista(el);
  for (const item of itens.filter(Boolean)) {
    const li = document.createElement("li");
    li.textContent = String(item);
    el.appendChild(li);
  }
  if (restante > 0) {
    const li = document.createElement("li");
    li.textContent = `+${restante} outro${restante === 1 ? "" : "s"}`;
    el.appendChild(li);
  }
}

function ocultarDetalhesResultado() {
  resultDetails?.classList.add("hidden");
  resultDetails?.classList.remove("open");
  resultDetailsPanel?.classList.add("hidden");
  if (resultDetailsToggle) resultDetailsToggle.setAttribute("aria-expanded", "false");
  if (resultDetailsActionText) resultDetailsActionText.textContent = "Ver detalhes";
}

function mostrarDetalhesResultado({ noPriceCount = 0, noPriceProducts = [], warningCount = 0, warnings = [], catalogScan = null } = {}) {
  const temSemPreco = Number(noPriceCount) > 0;
  const temAvisos = Number(warningCount) > 0;
  const temCobertura = Boolean(catalogScan && Number(catalogScan.products || 0) > 0);
  if (!temSemPreco && !temAvisos && !temCobertura) {
    ocultarDetalhesResultado();
    return;
  }

  const resumo = [];
  if (temCobertura) resumo.push(`${catalogScan.products} produto${catalogScan.products === 1 ? "" : "s"} varrido${catalogScan.products === 1 ? "" : "s"}`);
  if (temSemPreco) resumo.push(`${noPriceCount} produto${noPriceCount === 1 ? "" : "s"} sem preço no catálogo original`);
  if (temAvisos) resumo.push(`${warningCount} aviso${warningCount === 1 ? "" : "s"}`);
  resultDetailsSummary.textContent = `${temSemPreco || temAvisos ? "⚠ " : ""}${resumo.join(" • ")}`;

  if (temCobertura) {
    coverageDetails.classList.remove("hidden");
    coverageDetailsTitle.textContent = "Cobertura do catálogo";
    const fim = catalogScan.endConfirmed
      ? `Fim confirmado após ${catalogScan.stableCycles} ciclo${catalogScan.stableCycles === 1 ? "" : "s"} sem novos itens e ${catalogScan.bottomConfirmations} confirmação${catalogScan.bottomConfirmations === 1 ? "" : "ões"} de fundo.`
      : "A varredura terminou sem confirmação completa do fim do catálogo.";
    const secoes = Number(catalogScan.sections || 0);
    const totalCycles = Number(catalogScan.totalCycles || catalogScan.cycles || 0);
    let ciclos = `${catalogScan.cycles} ciclo${catalogScan.cycles === 1 ? "" : "s"} na seção mais longa.`;
    if (secoes > 1 && totalCycles > Number(catalogScan.cycles || 0)) {
      ciclos += ` ${totalCycles} ciclos no total em ${secoes} seções.`;
    }
    preencherLista(coverageDetailsList, [fim, ciclos]);
  } else {
    coverageDetails.classList.add("hidden");
    limparLista(coverageDetailsList);
  }

  if (temSemPreco) {
    noPriceDetails.classList.remove("hidden");
    noPriceDetailsTitle.textContent = `${noPriceCount} produto${noPriceCount === 1 ? "" : "s"} sem preço no catálogo original`;
    preencherLista(noPriceDetailsList, noPriceProducts, Math.max(0, noPriceCount - noPriceProducts.length));
  } else {
    noPriceDetails.classList.add("hidden");
    limparLista(noPriceDetailsList);
  }

  currentWarnings = Array.isArray(warnings) ? warnings.filter(Boolean).map(String) : [];
  if (copyWarningsBtn) copyWarningsBtn.textContent = "Copiar todos os avisos";
  if (temAvisos) {
    warningDetails.classList.remove("hidden");
    warningDetailsTitle.textContent = `${warningCount} aviso${warningCount === 1 ? "" : "s"} registrado${warningCount === 1 ? "" : "s"}`;
    preencherLista(warningDetailsList, warnings, Math.max(0, warningCount - warnings.length));
  } else {
    warningDetails.classList.add("hidden");
    limparLista(warningDetailsList);
  }

  resultDetails.classList.remove("hidden", "open");
  resultDetailsPanel.classList.add("hidden");
  resultDetailsToggle.setAttribute("aria-expanded", "false");
  resultDetailsActionText.textContent = "Ver detalhes";
}

resultDetailsToggle?.addEventListener("click", () => {
  const aberto = resultDetailsToggle.getAttribute("aria-expanded") === "true";
  resultDetailsToggle.setAttribute("aria-expanded", aberto ? "false" : "true");
  resultDetails.classList.toggle("open", !aberto);
  resultDetailsPanel.classList.toggle("hidden", aberto);
  resultDetailsActionText.textContent = aberto ? "Ver detalhes" : "Ocultar detalhes";
});

async function obterAbaAtual() {
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!aba || !aba.id) throw new Error("Não encontrei a aba atual.");
  return aba;
}

async function detectarPorConteudo(tabId) {
  try {
    const [resultado] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const html = document.documentElement?.innerHTML || "";
        // Detectores adicionais derivados dos HTMLs fornecidos pelo usuário.
        if (document.querySelector('div[id^="sectionCategoria"] article > section')) return "dguests";
        if (document.querySelector(".product-area.section .product.product-detais .product-title") && document.querySelector(".product-area.section .value-final")) return "fastfood";
        if (document.querySelector("ons-list-item .itemName") && document.querySelector("ons-list-item .itemPrice") && document.querySelector(".productListItems")) return "wabiz";
        if (document.querySelector('#listaProdutos .item-container .btn-add[data-id][data-titulo]')) return "acaiestation";
        if (document.querySelector('.list-product__items__wrapper .list-product__grid-column[data-product-card="true"]') && document.querySelector(".categories-menu__menu-list button.menu-item-slug")) return "adegadopatrao";

        const isAnotaAi = Boolean(
          /(?:^|\.)anota\.ai$/i.test(location.hostname) ||
          document.querySelector('iframe[src*="anota.ai"]') ||
          document.querySelector('a[href*="anota.ai"]') ||
          html.includes("app.anota.ai/p/") ||
          html.includes("pedido.anota.ai/loja/")
        );
        if (isAnotaAi) return "anotai";

        const isMeuCardapio = Boolean(
          /(?:^|\.)meucardapio\.ai$/i.test(location.hostname) ||
          document.querySelector('a[href*="meucardapio.ai"]') ||
          (document.querySelector(".secaoCategoria .produto .nome-produto") && document.querySelector("app-site-campo-adicional, app-powered-by")) ||
          (html.includes("fibo.promokit.com.br") && html.includes("app-site-campo-adicional"))
        );
        if (isMeuCardapio) return "meucardapio";

        const isGplusToGo = Boolean(
          /(?:^|\.)gplustogo\.com\.br$/i.test(location.hostname) ||
          document.querySelector('img[src*="image.gplustogo.com.br/"]') ||
          document.querySelector("app-cardapio app-lista-produto, app-produto-detalhe") ||
          (/Gplus\s*ToGO/i.test(document.title || "") && html.includes("app-produto"))
        );
        if (isGplusToGo) return "gplustogo";

        const isYooga = Boolean(
          /(?:^|\.)yooga\.com\.br$/i.test(location.hostname) ||
          document.querySelector('link[href*="cdn-yooga-delivery.s3-sa-east-1.amazonaws.com"]') ||
          document.querySelector('script[src*="cdn-yooga-delivery.s3-sa-east-1.amazonaws.com"]') ||
          document.querySelector('img[src*="cdn-production.yooga.com.br"]') ||
          Array.from(performance.getEntriesByType("resource") || []).some(entry =>
            /cdn-(?:yooga-delivery\.s3-sa-east-1\.amazonaws\.com|production\.yooga\.com\.br)/i.test(String(entry?.name || ""))
          ) ||
          (document.querySelector("app-store-information") &&
            document.querySelector("app-item-list .store-item") &&
            (document.querySelector('a[href*="yooga.com.br"]') || html.includes("yoogaAssinature.svg") || html.includes('window["_app_base"]')))
        );
        if (isYooga) return "yooga";

        const isBigD = Boolean(
          /(?:^|\.)bigd\.im$/i.test(location.hostname) ||
          (document.querySelector(".area-produtos .produto-wrapper .produto-card") &&
            document.querySelector('#menuNavegacao [id^="categoria"], .menu-navegacao [id^="categoria"]') &&
            (document.querySelector('a[href*="bigdim.com.br"]') || html.includes("storage.bigdim.com.br")))
        );
        if (isBigD) return "bigd";

        const isSJInformatica = Boolean(
          /(?:^|\.)pizzariatropykalycentro\.com\.br$/i.test(location.hostname) ||
          /sj\s*informatica/i.test(document.querySelector('meta[name="author"]')?.content || "") ||
          (document.querySelector('a[href^="categoria-"], a[href*="/categoria-"]') &&
            (html.includes("sistema/painel/images/") || html.includes("listar-itens-carrinho-icone.php")))
        );
        if (isSJInformatica) return "sjinformatica";

        const isEatFood = Boolean(
          /(?:^|\.)eatfood\.app$/i.test(location.hostname) ||
          (document.querySelector("flutter-view") && /EatFood - Card[aá]pio Digital Integrado ao WhatsApp/i.test(html)) ||
          html.includes("ajxapp.s3.sa-east-1.amazonaws.com/confempresas/")
        );
        if (isEatFood) return "eatfood";

        const is7Cincoo = Boolean(
          /(?:^|\.)app\.7cincoo\.com\.br$/i.test(location.hostname) ||
          /(?:^|\.)7cincoo\.com\.br$/i.test(location.hostname) ||
          document.querySelector('link[id="app-manifest"][href*="/api/public/pwa-manifest/"]') ||
          document.querySelector('img[src*="api.7cincoo.com.br/uploads/"]') ||
          html.includes("7cincoo - Sistema de Pedidos")
        );
        if (is7Cincoo) return "7cincoo";

        const isExpressoDelivery = Boolean(
          /(?:^|\.)pedido\.app\.br$/i.test(location.hostname) ||
          /expressodelivery\.com\.br/i.test(document.querySelector('meta[name="author"]')?.content || "") ||
          document.querySelector('script[src*="static.expressodelivery.com.br/"], link[href*="static.expressodelivery.com.br/"]') ||
          (html.includes("desktop-mobile-frame") && html.includes("expressodelivery")) ||
          html.includes("/exec/menu/getItemsBySession")
        );
        if (isExpressoDelivery) return "expressodelivery";

        const isMandarPedido = Boolean(
          /(?:^|\.)mandarpedido\.com$/i.test(location.hostname) ||
          Array.from(performance.getEntriesByType("resource") || []).some(entry => /\.stbl\.com\.br\/estoque\/v2\/app\//i.test(String(entry?.name || ""))) ||
          (html.includes("suitablecontents.com") && /Suitable|stbl\.app/i.test(html))
        );
        if (isMandarPedido) return "mandarpedido";

        const isGomanda = Boolean(
          /(?:^|\.)gomanda\.app$/i.test(location.hostname) ||
          /(?:^|\.)dinapoli\.app\.br$/i.test(location.hostname) ||
          /gomanda/i.test(document.querySelector('meta[name="description"]')?.content || "") ||
          html.toLowerCase().includes("filialdigital")
        );
        if (isGomanda) return "gomanda";

        const isAiqfome = Boolean(
          /(?:^|\.)aiqfome\.com$/i.test(location.hostname) ||
          /(?:const|let|var)\s+restaurantenovo\s*=/.test(html)
        );
        if (isAiqfome) return "aiqfome";

        const isAlphi = Boolean(
          /(?:^|\.)pedido\.alphi\.com\.br$/i.test(location.hostname) ||
          /(?:^|\.)alphi\.com\.br$/i.test(location.hostname) ||
          /Alphi/i.test(document.querySelector('meta[name="description"]')?.content || "") ||
          (html.includes("armazem.alphi.com.br") && html.includes("options-open-modal"))
        );
        if (isAlphi) return "alphi";

        const isBrendi = Boolean(
          /(?:^|\.)pedido\.brendi\.com\.br$/i.test(location.hostname) ||
          (document.getElementById("__NUXT_DATA__") && /Brendi/i.test(document.title || ""))
        );
        if (isBrendi) return "brendi";

        const isGrandChef = Boolean(
          /(?:^|\.)grandchef\.com\.br$/i.test(location.hostname) ||
          (document.getElementById("__APP_DATA__") && (
            document.querySelector('base[href*="grandchef.com.br"]') ||
            document.querySelector('script[src*="cdn.grandchef.com.br"]') ||
            html.includes("cdn.grandchef.com.br")
          ))
        );
        if (isGrandChef) return "grandchef";

        const isMenuDino = Boolean(
          document.querySelector('footer a[href*="menudino.com"]') ||
          document.querySelector('img[src*="files.menudino.com/merchants/"]') ||
          html.includes('"menudinoVersion"') ||
          /MenuDino/i.test(document.title || "")
        );
        if (isMenuDino) return "menudino";

        const isPedidoSite = Boolean(
          /\.(?:pedidosite\.com\.br|clientefiel\.app|entregar\.app)$/i.test(location.hostname) ||
          /^(?:pedidosite\.com\.br|clientefiel\.app|entregar\.app)$/i.test(location.hostname) ||
          html.includes("wapi.appclientefiel.com.br/rest/clientefiel/Manifest/") ||
          (document.querySelector('[id^="categoria-"] [id^="produto-"]') && html.includes("clientefiel-arquivos"))
        );
        if (isPedidoSite) return "pedidosite";

        const isPedidos10 = Boolean(
          /(?:^|\.)pedidos10\.com\.br$/i.test(location.hostname) ||
          /pedidos10\.com\.br\/produtos\//i.test(document.querySelector('meta[property="og:url"]')?.content || "") ||
          document.querySelector('img[src*="files2.pedidos10.com.br/extranet/"]') ||
          /Pedidos10\s*[–-]\s*Todos os direitos reservados/i.test(html)
        );
        if (isPedidos10) return "pedidos10";

        const isPrefiroDelivery = Boolean(
          /prefiro\s*delivery/i.test(document.querySelector('meta[name="author"]')?.content || "") ||
          /prefiro\s*delivery/i.test(document.title || "") ||
          (document.documentElement?.dataset?.scope === "cardapio" && document.querySelector(".pd-prd-group .pd-prd-buy-button"))
        );
        if (isPrefiroDelivery) return "prefirodelivery";

        const isPedicook = Boolean(
          /(?:^|\.)pedicook\.com$/i.test(location.hostname) ||
          (/pedifood/i.test(document.querySelector('meta[name="author"]')?.content || "") &&
            document.querySelector('.plus-setting[data-id]')) ||
          (html.includes('/slug/show_prod') && document.querySelector('.plus-setting[data-id]'))
        );
        if (isPedicook) return "pedicook";

        const isTakeat = Boolean(
          /(?:^|\.)(?:pedido|cardapio)\.takeat\.app$/i.test(location.hostname) ||
          ((document.querySelector("#accordionExample") || document.querySelector('[data-accordion-component="AccordionItem"]')) &&
            document.querySelector('img[src*="takeat-imgs.takeat.app"], [style*="takeat-imgs.takeat.app"]'))
        );
        if (isTakeat) return "takeat";

        const isInstaDelivery = Boolean(
          /(?:^|\.)instadelivery\.com\.br$/i.test(location.hostname) ||
          document.querySelector('img[src*="instadelivery-public.nyc3.cdn.digitaloceanspaces.com/itens/"]') ||
          (html.includes("instadelivery-public.nyc3.cdn.digitaloceanspaces.com") && html.includes("group-image-name"))
        );
        if (isInstaDelivery) return "instadelivery";

        if (/(?:^|\.)youdelivery\.com\.br$/i.test(location.hostname) || document.getElementById("urlConexaoApi")) return "youdelivery";

        const isDeliveryDireto = Boolean(
          document.querySelector('script[src*="deliverydireto.com.br/ss/"]') ||
          document.querySelector('link[href*="deliverydireto.com.br/ss/"]') ||
          (html.includes("img.deliverydireto.com.br") && html.includes("js-products-section"))
        );
        if (isDeliveryDireto) return "deliverydireto";

        const isCardapioWeb = Boolean(
          document.querySelector('a[href*="cardapioweb.com"]') ||
          document.querySelector('img[src*="prod-cardapio-web/"]') ||
          document.querySelector('[data-category-id] [data-key="h-product-card"][data-product-id]') ||
          (html.includes("companyUuid") && html.includes("companySlug")) ||
          (html.includes("companyId") && html.includes("prod-cardapio-web"))
        );
        if (isCardapioWeb) return "legacycw";

        if (/(?:^|\.)self-service\.gdoor\.com\.br$/i.test(location.hostname)) return "gdoor";
        if (/(?:^|\.)proteinupfood\.com\.br$/i.test(location.hostname) || (document.body?.classList?.contains("woocommerce") && /ProteinUp/i.test(document.title || html))) return "proteinup";

        if (/(?:^|\.)inovardelivery\.com$/i.test(location.hostname) || (document.querySelector("#category-list .product-card[data-url*=\"/carrinho/item/\"]") && /cdn\.inovardelivery\.com|inovarmenu\.s3/i.test(html))) return "inovardelivery";

        if (/(?:^|\.)matafoomi\.com\.br$/i.test(location.hostname) || (/ADICIONAR AO CARRINHO/i.test(html) && /currentValueAdditional_/i.test(html))) return "matafoomi";

        if (/(?:^|\.)gesfood\.com\.br$/i.test(location.hostname) || (document.querySelector(".product-section .product-card") && document.querySelector(".cardapio-hero-title"))) return "gesfood";

        if (location.hostname === "pedido.xmenu.com.br") return "xmenu";
        if (/(?:^|\.)cardapio\.texanobar\.com\.br$/i.test(location.hostname) || (document.querySelector('a[href^="#cat-"]') && /Texano Bar e Petiscaria/i.test(document.title || html))) return "texanobar";

        if (/(?:^|\.)nexpedidos\.com$/i.test(location.hostname) || document.querySelector('a[href*="modal="]') && /ADICIONAR AO CARRINHO|Ver Valores/i.test(html)) return "nexpedidos";

        return "";
      }
    });
    return resultado?.result || "";
  } catch (_) {
    return "";
  }
}

function detectarPorUrl(urlRaw) {
  const url = String(urlRaw || "").toLowerCase();
  if (url.includes("dguests.com.br")) return "dguests";
  if (url.includes("adegadopatrao") || url.includes("nexapp")) return "adegadopatrao";
  if (/^https?:\/\/(?:[^/]+\.)?deliverymuch\.com\.br\/lista-lojas\//i.test(url)) return "deliverymuch";
  if (/^https?:\/\/menu\.kodee\.online\/loja\//i.test(url)) return "kodee";
  if (url.includes("floriculturahelena.com.br")) return "eflorista";
  if (url.includes("self-service.gdoor.com.br")) return "gdoor";
  if (url.includes("proteinupfood.com.br")) return "proteinup";
  if (url.includes("inovardelivery.com")) return "inovardelivery";
  if (url.includes("matafoomi.com.br")) return "matafoomi";
  if (url.includes("gesfood.com.br")) return "gesfood";
  if (url.includes("pedido.xmenu.com.br")) return "xmenu";
  if (url.includes("cardapio.texanobar.com.br")) return "texanobar";
  if (url.includes("nexpedidos.com")) return "nexpedidos";
  if (url.includes("youdelivery.com.br")) return "youdelivery";
  if (url.includes("gplustogo.com.br")) return "gplustogo";
  if (/https?:\/\/[^/]*bigd\.im\/wapp\//i.test(url)) return "bigd";
  if (url.includes("pizzariatropykalycentro.com.br")) return "sjinformatica";
  if (url.includes("app.7cincoo.com.br") || url.includes("7cincoo.com.br/delivery/")) return "7cincoo";
  if (url.includes("eatfood.app")) return "eatfood";
  if (url.includes("pedido.app.br")) return "expressodelivery";
  if (url.includes("meucardapio.ai")) return "meucardapio";
  if (url.includes("mandarpedido.com")) return "mandarpedido";
  if (url.includes("gomanda.app") || url.includes("dinapoli.app.br")) return "gomanda";
  if (url.includes("aiqfome.com")) return "aiqfome";
  if (url.includes("pedido.alphi.com.br") || url.includes("alphi.com.br")) return "alphi";
  if (url.includes("pedido.brendi.com.br")) return "brendi";
  if (url.includes("grandchef.com.br")) return "grandchef";
  if (url.includes("ifood.com.br")) return "ifood";
  if (/^https?:\/\/[^/]+\.appsimpliza\.com\.br(?:[/:?#]|$)/i.test(url)) return "appsimpliza";
  if (url.includes("pedido.zesto.menu")) return "zesto";
  if (/^https?:\/\/(?:[^/]+\.)?beefood\.com\.br(?:[/:?#]|$)/i.test(url)) return "beefood";
  if (/^https?:\/\/(?:[^/]+\.)?sisfood\.com\.br\//i.test(url)) return "sisfood";
  if (/^https?:\/\/(?:[^/]+\.)?sirruscook\.app\//i.test(url)) return "sirruscook";
  if (url.includes("compraqui.app")) return "compraqui";
  if (url.includes("diggy.menu")) return "diggy";
  if (url.includes("menudino") || url.includes("menu.dino")) return "menudino";
  if (url.includes("yooga")) return "yooga";
  if (url.includes("saipos")) return "saipos";
  if (url.includes("web.whatsapp.com")) return "whatsapp";
  if (url.includes("pedido.takeat.app") || url.includes("cardapio.takeat.app")) return "takeat";
  if (url.includes("instadelivery")) return "instadelivery";
  if (url.includes("batataisfood.com.br") && !url.includes("painel.batataisfood.com.br")) return "batataisfood";
  if (url.includes("pedidosite.com.br") || url.includes("clientefiel.app") || url.includes("entregar.app")) return "pedidosite";
  if (url.includes("pedidos10.com.br")) return "pedidos10";
  if (url.includes("prefirodelivery.com.br") || url.includes("fiquelevee.com.br")) return "prefirodelivery";
  if (url.includes("pedicook.com")) return "pedicook";
  if (url.includes("anota.ai")) return "anotai";
  if (url.includes("whatsmenu.com.br")) return "whatsmenu";
  if (url.includes("pedir.delivery") || url.includes("multipedidos.com.br")) return "multipedidos";
  if (url.includes("goomer.app")) return "goomer";
  if (/^https?:\/\/(?:[^/]+\.)?deeliv\.app(?:\/|$)/i.test(url)) return "deeliv";
  if (url.includes("olaclick.net") || url.includes("ola.click")) return "olaclick";
  if (url.includes("hubt.com.br")) return "hubt";
  if (url.includes("maisdeliveryapp.com.br")) return "maisdelivery";
  if (url.includes("jotaja.com")) return "jotaja";
  if (url.includes("cardapiodigital.io")) return "cardapiodigital";
  if (url.includes("neemo.com.br")) return "neemo";
  if (url.includes("cardapio" + "web.com")) return "legacycw";
  if (url.includes("deliverydireto.com.br")) return "deliverydireto";
  if (url.includes("menuintegrado.com.br")) return "menuintegrado";
  if (url.includes("semola.strelo.com.br")) return "semola";
  return "";
}

function validarLink(link) {
  const valor = String(link || "").trim();
  if (!valor) return "";
  if (!/^https?:\/\//i.test(valor)) throw new Error("O link precisa começar com http:// ou https://");
  return new URL(valor).href;
}

function esperarAbaCarregar(tabId) {
  return new Promise(resolve => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 35000);
    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function esperarAbaEstavel(tabId, stableMs = 1200, timeoutMs = 30000) {
  const started = Date.now();
  let lastUrl = "";
  let stableSince = 0;

  while (Date.now() - started < timeoutMs) {
    let aba;
    try {
      aba = await chrome.tabs.get(tabId);
    } catch (_) {
      await sleep(300);
      continue;
    }

    const url = String(aba.url || "");
    if (aba.status === "complete" && url && url === lastUrl) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince >= stableMs) return aba;
    } else {
      stableSince = 0;
      lastUrl = url;
    }
    await sleep(300);
  }

  return chrome.tabs.get(tabId);
}

function erroDeFrameTemporario(erro) {
  const msg = String(erro?.message || erro || "");
  return /Frame with ID .* was removed|No frame with id|frame .* removed|The frame was removed|Receiving end does not exist/i.test(msg);
}

async function resolverTargetDaPlataforma(tabId, plataforma, timeoutMs = 10000) {
  if (plataforma === "gomanda") return { tabId, allFrames: true };
  if (plataforma !== "anotai") return { tabId };

  const started = Date.now();
  do {
    try {
      const frames = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => ({
          href: String(location.href || ""),
          hostname: String(location.hostname || "").toLowerCase(),
          hasAnotaFrame: Boolean(document.querySelector('iframe[src*="anota.ai"]'))
        })
      });

      const anotaFrame = frames.find(frame => {
        const hostname = String(frame?.result?.hostname || "");
        const href = String(frame?.result?.href || "");
        return /(?:^|\.)anota\.ai$/i.test(hostname) || /https?:\/\/[^/]*anota\.ai\//i.test(href);
      });

      if (anotaFrame && Number.isInteger(anotaFrame.frameId)) {
        if (anotaFrame.frameId !== 0) {
          setFooter("Anota Aí incorporado detectado. Extraindo diretamente do cardápio interno...");
        }
        return { tabId, frameIds: [anotaFrame.frameId] };
      }

      const wrapper = frames.find(frame => frame?.frameId === 0 && frame?.result?.hasAnotaFrame);
      if (!wrapper) break;
    } catch (erro) {
      if (!erroDeFrameTemporario(erro)) throw erro;
    }

    await sleep(350);
  } while (Date.now() - started < timeoutMs);

  // Mantém compatibilidade com páginas Anota Aí abertas diretamente e com a seleção manual.
  return { tabId };
}

async function injetarExtratorComRetry(tabId, plataforma, uploadImages, arquivos, tentativas = 6) {
  let ultimoErro;
  const runner = "runner/content_entry.js";
  const modulos = arquivos.filter((arquivo) => arquivo !== runner);

  for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
    try {
      await esperarAbaEstavel(tabId, tentativa === 1 ? 900 : 1400, 15000);

      const target = await resolverTargetDaPlataforma(tabId, plataforma);

      if (plataforma === "anotai") {
        // Prioriza a resposta capturada passivamente no MAIN world durante o
        // carregamento da vitrine; nao depende de novo fetch sujeito a 403.
        let passiveCatalog = null;
        try {
          const captured = await chrome.scripting.executeScript({
            target, world: 'MAIN', func: () => {
              const key = '__HERMES_ANOTAI_MENU_CAPTURE_210__';
              let catalog = window.__HERMES_ANOTAI_CAPTURE_210__ || null;
              if (!catalog) {
                try {
                  const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
                  if (saved?.url === location.pathname) catalog = saved.catalog;
                } catch (_) {}
              }
              return Array.isArray(catalog?.menu) && Array.isArray(catalog?.menu_aux) ? catalog : null;
            }
          });
          passiveCatalog = captured.find(x => x?.result)?.result || null;
        } catch (_) {}
        if (passiveCatalog) {
          await chrome.scripting.executeScript({target, world:'ISOLATED',
            func: catalog => { window.__HERMES_ANOTAI_CATALOG_177__ = catalog; window.__HERMES_ANOTAI_DIAGNOSTIC_177__ = ''; },
            args:[passiveCatalog]});
        } else {
        // Captura antecipada no contexto da pagina. O scraper isolado recebe uma
        // copia JSON validada, sem depender do cache 304 nem de seletores visuais.
        // Primeiro busca no service worker da extensao (host_permissions), evitando
        // CORS do contexto da pagina. Se falhar, preserva a tentativa MAIN anterior.
        let result = null;
        const errors = [];
        try {
          const viaExtension = await chrome.runtime.sendMessage({ type: 'HERMES_ANOTAI_FETCH_MENU_178' });
          if (viaExtension?.ok && viaExtension.catalog) result = { catalog: viaExtension.catalog };
          else errors.push('Extensao: ' + (viaExtension?.error || 'sem resposta'));
        } catch (error) { errors.push('Extensao: ' + String(error?.message || error)); }
        if (!result) {
          // Tenta no contexto autenticado da propria vitrine. "reload" evita
          // reutilizar respostas condicionais 304 sem corpo JSON legivel.
          const fetched = await chrome.scripting.executeScript({
            target, world: 'MAIN',
            func: async () => {
              const endpoint = 'https://api.anota.ai/clientauth/nm-category/menu-merchant?displaySources=DIGITAL_MENU';
              const errors = [];
              for (const mode of ['reload', 'no-store']) {
                try {
                  const response = await fetch(endpoint, {
                    credentials: 'include', cache: mode, headers: { Accept: 'application/json' }
                  });
                  if (!response.ok) throw new Error('HTTP ' + response.status);
                  const payload = await response.json();
                  const catalog = payload?.data?.menu || payload?.menu;
                  if (!Array.isArray(catalog?.menu) || !Array.isArray(catalog?.menu_aux)) throw new Error('Resposta sem menu/menu_aux');
                  return { catalog };
                } catch (error) { errors.push(mode + ': ' + String(error?.message || error)); }
              }
              return { error: errors.join('; ') };
            }
          });
          result = fetched.find(x => x?.result?.catalog)?.result || null;
          errors.push(...fetched.map(x => x?.result?.error).filter(Boolean));
        }
        await chrome.scripting.executeScript({
          target, world: 'ISOLATED',
          func: (catalog, diagnostic) => {
            window.__HERMES_ANOTAI_CATALOG_177__ = catalog;
            window.__HERMES_ANOTAI_DIAGNOSTIC_177__ = diagnostic;
          },
          args: [result?.catalog || null, result ? '' : errors.join('; ')]
        });
      }

      }

      if (plataforma === "instadelivery") {
        // Alpha 0.8.132: instala o bridge no MAIN world antes do scraper.
        // Ele enxerga o estado real do Vue e captura as respostas fetch/XHR
        // disparadas ao abrir produtos, enquanto o scraper continua isolado.
        await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          files: ["bridges/instadelivery_capture.js"]
        });
      }


      if (plataforma === "gplustogo") {
        await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          func: () => {
            if (window.__HERMES_GPLUS_MAIN_BRIDGE__) return;
            window.__HERMES_GPLUS_MAIN_BRIDGE__ = true;

            const clean = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
            const norm = (value) => clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
            const esc = (value) => window.CSS?.escape ? window.CSS.escape(String(value)) : String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);

            const cardName = (card) => clean(card?.querySelector(".produto .top h4, .produto h4, h4")?.textContent || "");
            const findCard = (name, categoryId, indexRaw) => {
              const selector = categoryId ? `#${esc(categoryId)} app-produto` : ".grupo-prod app-produto";
              const cards = Array.from(document.querySelectorAll(selector));
              const wanted = norm(name);
              const exact = cards.find((card) => norm(cardName(card)) === wanted);
              if (exact) return exact;
              const index = Number(indexRaw);
              if (Number.isInteger(index) && index >= 0 && cards[index]) return cards[index];
              return cards.find((card) => norm(cardName(card)).includes(wanted) || wanted.includes(norm(cardName(card)))) || null;
            };

            const click = (element) => {
              if (!element) return false;
              try {
                element.scrollIntoView({ behavior: "auto", block: "center" });
                const rect = element.getBoundingClientRect();
                const init = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
                for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
                  try { element.dispatchEvent(new MouseEvent(type, init)); } catch (_) {}
                }
                element.click();
                return true;
              } catch (_) {
                return false;
              }
            };

            document.addEventListener("HERMES_GPLUS_COMMAND", () => {
              const root = document.documentElement;
              const command = clean(root.getAttribute("data-hermes-gplus-command"));
              let ok = false;
              if (command === "open") {
                const card = findCard(
                  root.getAttribute("data-hermes-gplus-name"),
                  root.getAttribute("data-hermes-gplus-category"),
                  root.getAttribute("data-hermes-gplus-index")
                );
                ok = click(card?.querySelector(".produto") || card);
              } else if (command === "back") {
                const back = Array.from(document.querySelectorAll("app-toolbar button")).find((button) => clean(button.querySelector("mat-icon")?.textContent) === "arrow_back");
                ok = click(back);
                if (!ok && history.length > 1) {
                  try { history.back(); ok = true; } catch (_) {}
                }
              }
              root.setAttribute("data-hermes-gplus-result", ok ? "ok" : "not-found");
            });
          }
        });
      }


      if (plataforma === "goomer") {
        await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          func: () => {
            if (window.__HERMES_GOOMER_MAIN_BRIDGE__) return;
            window.__HERMES_GOOMER_MAIN_BRIDGE__ = true;

            const clean = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
            const complementPath = /(?:complement|opcion|optional|additional|addon|modifier|choice|extra)/i;
            const optionKey = /(?:options?|opcoes?|items?|choices?|additionals?|addons?|modifiers?|values?)/i;
            const minKey = /^(?:min|minimum|minQuantity|minSelections|minSelection|minimumSelections|minAllowed|minOptions)$/i;
            const maxKey = /^(?:max|maximum|maxQuantity|maxSelections|maxSelection|maximumSelections|maxAllowed|maxOptions)$/i;

            const primitive = (obj, keys) => {
              if (!obj || typeof obj !== "object") return undefined;
              for (const key of keys) {
                if (obj[key] !== undefined && obj[key] !== null && obj[key] !== "") return obj[key];
              }
              return undefined;
            };

            const labelOf = (obj) => clean(primitive(obj, ["name", "title", "label", "question", "text", "description", "displayName"]) || "");
            const numberOf = (value) => {
              if (value && typeof value === "object") value = primitive(value, ["value", "amount", "price", "total"]);
              let raw = String(value ?? "").replace(/[^0-9,.-]/g, "");
              if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
              else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, "");
              const n = Number(raw);
              return Number.isFinite(n) ? n : 0;
            };
            const priceOf = (obj) => numberOf(primitive(obj, ["price", "value", "amount", "additionalPrice", "extraPrice", "unitPrice", "salePrice", "currentPrice"]));

            const boundsOf = (obj) => {
              let min = 0, max = 0;
              for (const [key, value] of Object.entries(obj || {})) {
                if (minKey.test(key)) min = Number(value) || min;
                if (maxKey.test(key)) max = Number(value) || max;
              }
              if (!min && (obj?.required === true || obj?.mandatory === true || obj?.isRequired === true)) min = 1;
              return { min, max };
            };

            const normalizeOption = (option) => {
              if (!option || typeof option !== "object") return null;
              const name = labelOf(option);
              if (!name || name.length > 220) return null;
              return {
                optionTitle: name,
                optionPrice: priceOf(option).toFixed(2).replace(".", ","),
                optionDescription: clean(primitive(option, ["description", "subtitle", "details"]) || ""),
                optionImg: clean(primitive(option, ["image", "imageUrl", "picture", "pictureUrl", "photo", "urlImage"]) || "")
              };
            };

            const groups = [];
            const signatures = new Set();
            let seen = new WeakSet();
            let visited = 0;

            const maybeGroup = (obj, path) => {
              if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
              const entries = Object.entries(obj);
              let options = [];
              let optionsKeyName = "";
              for (const [key, value] of entries) {
                if (!Array.isArray(value) || !value.length || !optionKey.test(key)) continue;
                const normalized = value.map(normalizeOption).filter(Boolean);
                if (normalized.length > options.length) {
                  options = normalized;
                  optionsKeyName = key;
                }
              }
              if (!options.length) return;

              const { min, max } = boundsOf(obj);
              const typeHint = clean(primitive(obj, ["type", "kind", "mode", "selectionType"]) || "");
              const pathText = `${path} ${optionsKeyName} ${typeHint}`;
              const structurallyComplement = complementPath.test(pathText) || min > 0 || max > 0 || obj?.required === true || obj?.mandatory === true;
              if (!structurallyComplement) return;

              const name = labelOf(obj) || "Complementos";
              const boundedMax = max || (options.length === 1 ? 1 : options.length);
              const repeatHint = primitive(obj, ["allowRepeat", "allowsRepeat", "repeatable", "canRepeat", "allowDuplicates", "allowsDuplicates", "repeatOption"]);
              const repeats = repeatHint === true || String(repeatHint).toLowerCase() === "true" || Number(repeatHint) === 1;
              const typeComplement = boundedMax === 1 ? "Apenas uma opcao" : `Mais de uma opcao ${repeats ? "com" : "sem"} repeticao`;
              const signature = `${name.toLowerCase()}|${min}|${boundedMax}|${options.map(o => `${o.optionTitle.toLowerCase()}:${o.optionPrice}`).join(";")}`;
              if (signatures.has(signature)) return;
              signatures.add(signature);
              groups.push({ nameComplement: name, typeComplement, minQtd: min, maxQtd: boundedMax, options });
            };

            const walk = (value, path = "root", depth = 0) => {
              if (!value || typeof value !== "object" || depth > 8 || visited > 3500) return;
              if (value === window || value === document || value.nodeType) return;
              if (seen.has(value)) return;
              seen.add(value);
              visited += 1;
              maybeGroup(value, path);
              if (Array.isArray(value)) {
                for (let i = 0; i < Math.min(value.length, 80); i++) walk(value[i], `${path}[${i}]`, depth + 1);
                return;
              }
              for (const [key, child] of Object.entries(value)) {
                if (/^(?:children|parent|return|stateNode|ownerDocument|window)$/i.test(key) && depth > 2) continue;
                if (typeof child === "function") continue;
                walk(child, `${path}.${key}`, depth + 1);
              }
            };

            const inspectNode = (node) => {
              if (!node) return;
              for (const key of Object.getOwnPropertyNames(node)) {
                if (key.startsWith("__reactProps$") || key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$") || key.startsWith("__reactContainer$")) {
                  try {
                    const value = node[key];
                    if (key.startsWith("__reactContainer$")) {
                      walk(value?.memoizedProps, "container.memoizedProps", 0);
                      walk(value?.memoizedState, "container.memoizedState", 0);
                      walk(value?.child?.memoizedProps, "container.child.memoizedProps", 0);
                      walk(value?.child?.memoizedState, "container.child.memoizedState", 0);
                    } else if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
                      walk(value?.memoizedProps, "fiber.memoizedProps", 0);
                      walk(value?.pendingProps, "fiber.pendingProps", 0);
                      walk(value?.memoizedState, "fiber.memoizedState", 0);
                      let fiber = value?.return;
                      for (let i = 0; fiber && i < 5; i++, fiber = fiber.return) {
                        walk(fiber.memoizedProps, `fiber.return${i}.memoizedProps`, 0);
                        walk(fiber.memoizedState, `fiber.return${i}.memoizedState`, 0);
                      }
                    } else {
                      walk(value, "reactProps", 0);
                    }
                  } catch (_) {}
                }
              }
            };

            const visible = (node) => {
              try {
                const style = getComputedStyle(node);
                return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) !== 0 && node.getClientRects().length > 0;
              } catch (_) { return true; }
            };

            document.addEventListener("HERMES_GOOMER_INSPECT", () => {
              groups.length = 0;
              signatures.clear();
              seen = new WeakSet();
              visited = 0;
              const modal = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"], [class*="sc-1w3vq2h-"]')).find(visible) || null;
              const nodes = new Set();
              if (modal) {
                nodes.add(modal);
                for (const node of modal.querySelectorAll("div, section, fieldset, label, button, input")) nodes.add(node);
                let parent = modal.parentElement;
                for (let i = 0; parent && parent !== document.body && i < 4; i++, parent = parent.parentElement) nodes.add(parent);
              }
              for (const detailNode of document.querySelectorAll('[id^="product-image-"], [data-test*="option-group"], [data-testid*="option-group"], [data-test*="complement"], [data-testid*="complement"]')) {
                nodes.add(detailNode);
                let parent = detailNode.parentElement;
                for (let i = 0; parent && parent !== document.body && i < 3; i++, parent = parent.parentElement) nodes.add(parent);
              }
              for (const control of document.querySelectorAll('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]')) {
                nodes.add(control);
                let parent = control.parentElement;
                for (let i = 0; parent && parent !== document.body && i < 4; i++, parent = parent.parentElement) nodes.add(parent);
              }
              for (const node of nodes) inspectNode(node);

              let carrier = document.getElementById("__hermes_goomer_react_dump__");
              if (!carrier) {
                carrier = document.createElement("script");
                carrier.id = "__hermes_goomer_react_dump__";
                carrier.type = "application/json";
                (document.documentElement || document.body).appendChild(carrier);
              }
              try { carrier.textContent = JSON.stringify(groups.slice(0, 40)); }
              catch (_) { carrier.textContent = "[]"; }
            });
          }
        });
      }

      if (modulos.length) {
        await chrome.scripting.executeScript({ target, files: modulos });
      }

      await chrome.scripting.executeScript({
        target,
        func: (platform, shouldUploadImages) => {
          window.__CARDAPIO_MASTER_PLATFORM__ = platform;
          window.__CARDAPIO_STOP__ = false;
          const antigo = document.getElementById("__cardapio_master_upload_imgs__");
          if (antigo) antigo.remove();
          if (shouldUploadImages) {
            const flag = document.createElement("span");
            flag.id = "__cardapio_master_upload_imgs__";
            flag.style.display = "none";
            document.documentElement.appendChild(flag);
          }
        },
        args: [plataforma, uploadImages]
      });

      await sleep(120);
      await chrome.scripting.executeScript({ target, files: [runner] });
      return;
    } catch (erro) {
      ultimoErro = erro;
      if (!erroDeFrameTemporario(erro) || tentativa >= tentativas) throw erro;
      setFooter(`O site recriou a página. Repetindo a injeção completa (${tentativa}/${tentativas - 1})...`);
      await sleep(800 + tentativa * 400);
    }
  }

  throw ultimoErro || new Error("Não foi possível iniciar o extrator na página.");
}

async function estadoCapturaEatFood(tabId) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const STORE_KEY = "__HERMES_EATFOOD_CAPTURE_V3__";
        const READY_KEY = "__HERMES_EATFOOD_CAPTURE_READY_V3__";
        let count = 0;
        try {
          const carrier = document.getElementById("__hermes_eatfood_capture_data__");
          const raw = carrier?.textContent || sessionStorage.getItem(STORE_KEY) || "[]";
          const parsed = JSON.parse(raw);
          count = Array.isArray(parsed) ? parsed.length : 0;
        } catch (_) {}
        return {
          ready: sessionStorage.getItem(READY_KEY) === "1",
          count,
          marker: Boolean(document.getElementById("__hermes_eatfood_capture_marker__")),
          markerVersion: String(document.getElementById("__hermes_eatfood_capture_marker__")?.getAttribute("data-version") || "")
        };
      }
    });
    return result?.result || { ready: false, count: 0, marker: false };
  } catch (_) {
    return { ready: false, count: 0, marker: false };
  }
}

async function garantirCapturaEatFood(tabId) {
  // Alpha 0.8.126: o EatFood passa a ser lido diretamente pelo endpoint oficial
  // de bootstrap. A captura MAIN continua disponível apenas como fallback, mas
  // não força mais recarregamento da loja nem cria uma etapa extra para o usuário.
  const state = await estadoCapturaEatFood(tabId);
  if (state.count) {
    setFooter(`EatFood: ${state.count} resposta(s) já capturada(s); priorizando bootstrap oficial...`);
  } else {
    setFooter("EatFood: lendo bootstrap oficial do cardápio...");
  }
  return state;
}

async function prepararAba(link) {
  const aba = await obterAbaAtual();
  if (!link) {
    setFooter("Confirmando que a página terminou de carregar...");
    await esperarAbaEstavel(aba.id, 1000, 20000);
    return aba.id;
  }
  setFooter("Abrindo link na mesma aba...");
  await chrome.tabs.update(aba.id, { url: link, active: true });
  await esperarAbaCarregar(aba.id);
  setFooter("Página carregada. Confirmando estabilidade antes de extrair...");
  await esperarAbaEstavel(aba.id, 1500, 30000);
  await sleep(1200);
  return aba.id;
}

async function detectarNaAbertura() {
  try {
    setCard("detecting", "Detectando plataforma...", "Vou verificar a aba aberta automaticamente.");
    const aba = await obterAbaAtual();
    const detectado = detectarPorUrl(aba.url) || await detectarPorConteudo(aba.id);
    if (detectado) {
      platformEl.value = detectado;
      document.getElementById("unknownSiteTools")?.classList.add("hidden");
      failCard.classList.add("hidden");
      setCard("ok", `${nomes[detectado]} detectado`, "Pode clicar em Gerar planilha.");
      setFooter("Pronto para iniciar.");
    } else {
      platformEl.value = "auto";
      failCard.classList.remove("hidden");
      document.getElementById("unknownSiteTools")?.classList.remove("hidden");
      setCard("error", "Plataforma não detectada", "Use o diagnóstico para mapear os cards, preços, descrições e fotos deste site.");
      setFooter("Site não reconhecido: diagnóstico disponível.");
    }
  } catch (erro) {
    failCard.classList.remove("hidden");
    document.getElementById("unknownSiteTools")?.classList.remove("hidden");
    setCard("error", "Erro ao detectar", erro.message || String(erro));
    setFooter("To be continued...");
  }
}


let tabExecutando = null;
let timerSeguranca = null;

function entrarModoExecucao() {
  ocultarDetalhesResultado();
  document.documentElement.classList.add("is-running");
  document.body.classList.add("is-running");
  btn.disabled = true;
  btnParar.classList.remove("hidden");
}

function sairModoExecucao(textoFinal = "Pronto para iniciar.") {
  document.documentElement.classList.remove("is-running");
  document.body.classList.remove("is-running");
  btn.disabled = false;
  btnParar.classList.add("hidden");
  tabExecutando = null;
  if (timerSeguranca) clearTimeout(timerSeguranca);
  timerSeguranca = null;
  setFooter(textoFinal);
}

async function pararExtracao() {
  try {
    if (!tabExecutando) return sairModoExecucao("Extração parada.");
    await chrome.scripting.executeScript({
      target: { tabId: tabExecutando, allFrames: true },
      func: () => {
        window.__CARDAPIO_STOP__ = true;
        window.__cardapioMasterRodando__ = false;
      }
    });
    setCard("error", "Extração parada", "Você interrompeu a execução manualmente.");
    sairModoExecucao("Extração parada pelo usuário.");
  } catch (erro) {
    sairModoExecucao("Extração parada.");
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.from !== "HERMES_UNIVERSAL_EXTRACTOR") return;

  if (msg.type === "progress") {
    const detalhe = msg.total ? `${msg.current || 0}/${msg.total}` : "Em andamento";
    setCard("detecting", "Extraindo cardápio", msg.message || detalhe);
    setFooter(msg.message || detalhe);
  }

  if (msg.type === "done") {
    const warningCount = Number(msg.warningCount || 0);
    const noPriceCount = Number(msg.noPriceCount || 0);
    const warnings = Array.isArray(msg.warnings) ? msg.warnings.filter(Boolean) : [];
    const noPriceProducts = Array.isArray(msg.noPriceProducts) ? msg.noPriceProducts.filter(Boolean) : [];
    const total = Number(msg.total || 0);
    const catalogScan = msg.catalogScan && typeof msg.catalogScan === "object" ? msg.catalogScan : null;

    const resumo = [`${total} linha${total === 1 ? "" : "s"}`];
    if (noPriceCount > 0) resumo.push(`${noPriceCount} produto${noPriceCount === 1 ? "" : "s"} sem preço`);
    if (warningCount > 0) resumo.push(`${warningCount} aviso${warningCount === 1 ? "" : "s"}`);

    const varreduraIncompleta = Boolean(catalogScan && catalogScan.endConfirmed === false);
    const temAviso = noPriceCount > 0 || warningCount > 0 || varreduraIncompleta;
    setCard(
      temAviso ? "warning" : "ok",
      varreduraIncompleta ? "Extração parcial" : (temAviso ? "Extração finalizada com aviso" : "Extração finalizada"),
      resumo.join(" • ")
    );

    mostrarDetalhesResultado({ noPriceCount, noPriceProducts, warningCount, warnings, catalogScan });
    sairModoExecucao(
      varreduraIncompleta
        ? "A varredura não confirmou o fim. Um CSV PARCIAL foi baixado para conferência."
        : "Finalizado. A planilha foi baixada."
    );
  }

  if (msg.type === "empty") {
    ocultarDetalhesResultado();
    setCard("error", "Nenhum produto encontrado", "A extração terminou porque não encontrou mais itens.");
    sairModoExecucao("Finalizado sem produtos novos.");
  }

  if (msg.type === "stopped") {
    ocultarDetalhesResultado();
    setCard("error", "Extração parada", "Processo interrompido.");
    sairModoExecucao("Extração parada.");
  }

  if (msg.type === "error") {
    ocultarDetalhesResultado();
    failCard.classList.remove("hidden");
    setCard("error", "Não deu certo", msg.message || "Erro na extração.");
    sairModoExecucao("To be continued...");
  }
});

async function executarExtracao() {
  entrarModoExecucao();
  failCard.classList.add("hidden");
  setCard("detecting", "Extração iniciada", "A janela foi compactada. Aguarde a planilha ser gerada.");
  setFooter("Rodando extração na aba atual...");
  try {
    const link = validarLink(linkEl.value);
    const tabId = await prepararAba(link);
    tabExecutando = tabId;
    const aba = await esperarAbaEstavel(tabId, 900, 20000);
    const plataformaPelaAba = detectarPorUrl(aba.url || "");
    const plataformaPeloLink = detectarPorUrl(link || "");
    const plataformaPeloConteudo = (!plataformaPelaAba && !plataformaPeloLink)
      ? await detectarPorConteudo(tabId)
      : "";
    let plataforma = platformEl.value === "auto"
      ? (plataformaPelaAba || plataformaPeloLink || plataformaPeloConteudo)
      : platformEl.value;
    if (!plataforma || !arquivosPorPlataforma[plataforma]) {
      failCard.classList.remove("hidden");
      document.getElementById("unknownSiteTools")?.classList.remove("hidden");
      setCard("error", "Site não reconhecido", "Gere o diagnóstico para criar um extrator específico e revisar os seletores.");
      sairModoExecucao("Use 'Analisar site e gerar código' para continuar.");
      return;
    }

    setCard("ok", `${nomes[plataforma]} selecionado`, "Iniciando extração na aba atual.");
    setFooter("Carregando módulos da extensão...");

    if (plataforma === "eatfood") {
      const capture = await garantirCapturaEatFood(tabId);
      setFooter(capture.count
        ? `EatFood: ${capture.count} resposta(s) capturada(s); analisando catálogo...`
        : "EatFood: captura ativa; tentando catálogo e fallback Flutter...");
    }

    await injetarExtratorComRetry(
      tabId,
      plataforma,
      uploadImagesEl.checked || plataforma === "whatsapp",
      arquivosPorPlataforma[plataforma]
    );

    setFooter("Extração iniciada. A caixa ficou compacta para acompanhar a execução.");
    timerSeguranca = setTimeout(() => {
      setCard("error", "Tempo limite atingido", "A extensão liberou a tela para não ficar presa em infinito.");
      sairModoExecucao("Tempo limite atingido. Confira a aba.");
    }, 15 * 60 * 1000);
  } catch (erro) {
    failCard.classList.remove("hidden");
    const mensagem = erroDeFrameTemporario(erro)
      ? "A página continuou recarregando e o Hermes não conseguiu prender o frame principal. Aguarde o cardápio ficar visível e tente novamente."
      : (erro.message || String(erro));
    setCard("error", "Não deu certo", mensagem);
    sairModoExecucao("To be continued...");
  } finally {
    // O modo de execução é liberado por mensagem do content_entry.js ou pelo tratamento de erro acima.
  }
}

linkEl.addEventListener("input", () => {
  const detectado = detectarPorUrl(linkEl.value);
  if (detectado && platformEl.value === "auto") {
    setCard("ok", `${nomes[detectado]} reconhecido pelo link`, "O Ghosts usará essa plataforma ao iniciar a extração.");
    failCard.classList.add("hidden");
    unknownSiteTools?.classList.add("hidden");
  }
});

const unknownSiteTools = document.getElementById("unknownSiteTools");
const diagnosticButton = document.getElementById("btnDiagnostico");
const diagnosticStatus = document.getElementById("diagnosticStatus");

function downloadDiagnosticFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

function makeExtractorDraft(report) {
  const selector = JSON.stringify(report.bestSelector || "article");
  return `/* GHOSTS — extrator inicial gerado a partir do diagnóstico ${report.schema || ""}
 * ATENÇÃO: código-base heurístico. Teste e revise antes de importar os dados.
 * Não inventa dados: nome, preço, descrição e imagem ausentes permanecem vazios.
 */
(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const CARD_SELECTOR = ${selector};
  const clean = (v) => String(v ?? "").replace(/\\s+/g, " ").trim();
  const price = (v) => {
    const m = clean(v).match(/R\\$\\s*[\\d.]+,\\d{2}|R\\$\\s*\\d+\\.\\d{2}|R\\$\\s*\\d+(?:,\\d{2})?/i);
    if (!m) return "";
    const raw = m[0].replace(/R\\$\\s*/i, "").trim();
    const n = Number(raw.includes(",") ? raw.replace(/\\./g, "").replace(",", ".") : raw);
    return Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "";
  };
  async function extract() {
    const rows = [];
    const warnings = [];
    let currentCategory = "";
    const cards = [...document.querySelectorAll(CARD_SELECTOR)];
    const seen = new Set();
    for (const card of cards) {
      const title = card.querySelector('h1,h2,h3,h4,[itemprop="name"],[class*="product-title"],[class*="item-name"],[class*="itemName"],[class*="nome-produto"],[class*="titulo-prod"]');
      const name = clean(title?.textContent || card.querySelector("img[alt]")?.getAttribute("alt"));
      const priceNode = card.querySelector('[itemprop="price"],[class*="price"],[class*="valor"],[class*="preco"],[data-price]');
      const value = price(priceNode?.getAttribute("content") || priceNode?.getAttribute("data-price") || priceNode?.textContent || card.textContent);
      if (!name || !value) continue;
      const key = name.toLowerCase() + "|" + value;
      if (seen.has(key)) continue;
      seen.add(key);
      const description = clean([...card.querySelectorAll("p,[class*='description'],[class*='descricao'],[class*='desc']")].map(n => n.textContent).filter(t => clean(t).length > 3 && clean(t) !== name).sort((a,b) => b.length-a.length)[0]);
      const img = card.querySelector("img");
      const rawImage = img?.currentSrc || img?.getAttribute("src") || img?.getAttribute("data-src") || img?.getAttribute("data-original") || "";
      let image = "";
      try { image = rawImage ? new URL(rawImage, location.href).href : ""; } catch (_) {}
      let category = clean(card.closest("[data-category],[data-categoria]")?.getAttribute("data-category") || card.closest("[data-category],[data-categoria]")?.getAttribute("data-categoria"));
      if (!category) {
        let prev = card.previousElementSibling;
        for (let i = 0; prev && i < 6; i++, prev = prev.previousElementSibling) {
          if (/^H[1-6]$/.test(prev.tagName)) { category = clean(prev.textContent); break; }
        }
      }
      category = category || "Sem categoria";
      if (category !== currentCategory) { rows.push({ tipo: "Categoria", nome: category }); currentCategory = category; }
      rows.push({ tipo: "Produto", nome: name, descricao: description, valor: value, imagem: image, codigoPDV: card.getAttribute("data-id") || card.getAttribute("data-product-id") || "" });
      if (!description) warnings.push({ produto: name, motivo: "Descrição não identificada neste card." });
      if (!image) warnings.push({ produto: name, motivo: "Foto não identificada neste card; pode estar no detalhe ou em lazy loading." });
    }
    if (!rows.some(r => r.tipo === "Produto")) throw new Error("O seletor diagnosticado não encontrou produtos com nome e preço simultaneamente.");
    return { nomeArquivo: "cardapio_sitecustom", dadosBrutos: rows, avisos: warnings };
  }
  window.CardapioExt.Scrapers.sitecustom = { extract };
})();
`;
}

function makeAIReviewPrompt(report) {
  return `Você é engenheiro de automação de extração de cardápios para a extensão Chrome Ghost Cardápios.
Analise o arquivo JSON de diagnóstico deste site e o HTML de amostra. Construa um extrator específico, robusto e revisável, compatível com o runner da extensão.

REQUISITOS:
1. Entregar um arquivo JavaScript IIFE que registre window.CardapioExt.Scrapers.<slug> = { extract }.
2. extract() deve retornar { nomeArquivo, dadosBrutos, avisos }, usando linhas tipo Categoria, Produto, Complemento e Opcao, quando existirem.
3. Extrair todos os produtos e categorias, incluindo paginação, rolagem lazy e subcategorias quando a página disponibilizar esses dados.
4. Priorizar dados estruturados/JSON públicos da própria página e DOM; abrir/consultar detalhe de produto de forma não destrutiva quando necessário. Não efetuar pedido, adicionar ao carrinho, login nem ações transacionais.
5. Capturar nome, descrição, preço, preço promocional, código, imagem original, tamanhos, complementos, grupos, quantidades mínimas/máximas e opções sempre que estiverem expostos.
6. Preservar ordem das categorias e produtos; deduplicar por ID estável, não apenas nome.
7. Não inventar dados. Quando faltar uma informação, deixar vazia e incluir aviso detalhado com produto e campo.
8. Converter URLs relativas em absolutas; ignorar placeholders como no-photo, logos e avatares.
9. Implementar timeouts, tratamento de erros e avisos de cobertura. Não usar eval, new Function, código remoto ou endpoints privados não expostos pela página.
10. Entregar também as mudanças necessárias para registrar o site em extrator.js (arquivosPorPlataforma, nomes, detectarPorConteudo e detectarPorUrl) e a opção correspondente em extrator.html.
11. Fornecer passos de validação com contagem esperada de categorias/produtos e exemplos.

CONTEXTO DO SITE:
URL: ${report.url}
Título: ${report.title}
Hostname: ${report.hostname}
Seletor candidato: ${report.bestSelector}

Use o JSON de diagnóstico anexado como fonte. Diferencie fatos observados de hipóteses e não declare extração completa sem evidência.`;
}

async function analisarSiteNaoReconhecido() {
  if (!diagnosticButton) return;
  diagnosticButton.disabled = true;
  if (diagnosticStatus) diagnosticStatus.textContent = "Analisando estrutura carregada...";
  try {
    const tab = await obterAbaAtual();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["scrapers/universal.js"] });
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        if (!window.GhostSiteAnalyzer?.diagnose) throw new Error("O analisador não foi carregado nesta página.");
        return await window.GhostSiteAnalyzer.diagnose();
      }
    });
    const report = result?.result;
    if (!report) throw new Error("O site não retornou um diagnóstico válido.");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeHost = String(report.hostname || "site").replace(/[^a-z0-9.-]/gi, "_");
    const pacote = {
      schema: "ghost-extractor-package-v1",
      generatedAt: new Date().toISOString(),
      diagnostic: report,
      starterExtractorJs: makeExtractorDraft(report),
      aiReviewPrompt: makeAIReviewPrompt(report),
      nextSteps: [
        "Anexe este JSON à conversa para que o extrator seja completado e integrado ao Ghost.",
        "Revise seletores, paginação, variantes, complementos e fotos no site real.",
        "Não execute código gerado sem revisão e teste."
      ]
    };
    downloadDiagnosticFile(`ghost-pacote-extrator-${safeHost}-${stamp}.json`, JSON.stringify(pacote, null, 2), "application/json");
    if (diagnosticStatus) diagnosticStatus.textContent = `Diagnóstico concluído. Melhor seletor: ${report.bestSelector || "não identificado"}. Um pacote JSON foi gerado com o relatório, código-base JavaScript e prompt técnico. Revise e teste o código antes de adicioná-lo ao Ghost.`;
    setCard("warning", "Diagnóstico gerado", "O analisador encontrou sinais e gerou um pacote com relatório, código-base e instruções técnicas.");
    setFooter("Diagnóstico concluído; revise os arquivos gerados.");
  } catch (error) {
    if (diagnosticStatus) diagnosticStatus.textContent = `Não foi possível analisar: ${error.message || String(error)}`;
    setCard("error", "Falha no diagnóstico", error.message || String(error));
  } finally {
    diagnosticButton.disabled = false;
  }
}

platformEl.addEventListener("change", () => {
  const isAuto = platformEl.value === "auto";
  if (!isAuto) unknownSiteTools?.classList.add("hidden");
  else if (!failCard?.classList.contains("hidden")) unknownSiteTools?.classList.remove("hidden");
});
diagnosticButton?.addEventListener("click", analisarSiteNaoReconhecido);

btn.addEventListener("click", executarExtracao);
btnParar.addEventListener("click", pararExtracao);
document.addEventListener("DOMContentLoaded", () => {
  atualizarVersaoVisual();
  detectarNaAbertura();
});
