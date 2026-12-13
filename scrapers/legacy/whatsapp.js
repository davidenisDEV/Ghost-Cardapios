(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;

  function pararSeSolicitado() {
    if (window.__CARDAPIO_STOP__) throw new Error("Extração cancelada pelo usuário");
  }

  const formatarTitulo = (texto) => {
    if (!texto) return "";
    let limpo = String(texto).replace(/"/g, "").trim();
    return limpo.toLowerCase().split(" ").filter(Boolean)
      .map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
  };

  function normalizarChave(texto) {
    return String(texto || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function visivel(el) {
    if (!el || !(el instanceof Element)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0;
  }

  function normalizarUrlImagem(url) {
    let value = String(url || "").trim();
    if (!value || value === "none" || value === "about:blank") return "";
    value = value.replace(/^['"]|['"]$/g, "");
    if (value.startsWith("//")) value = `${location.protocol}${value}`;
    if (!/^(?:https?:|blob:|data:image\/)/i.test(value)) return "";
    if (/^data:image\/svg\+xml/i.test(value)) return "";
    return value;
  }

  function imagemTemporaria(url) {
    return /^(?:blob:|data:image\/)/i.test(String(url || "").trim());
  }

  function urlsDoSrcset(srcset) {
    const value = String(srcset || "").trim();
    if (!value) return [];
    return value.split(",")
      .map(parte => parte.trim().split(/\s+/)[0])
      .map(normalizarUrlImagem)
      .filter(Boolean);
  }

  function urlsDoBackground(backgroundImage) {
    const value = String(backgroundImage || "");
    const urls = [];
    const regex = /url\((['"]?)(.*?)\1\)/gi;
    let match;
    while ((match = regex.exec(value))) {
      const url = normalizarUrlImagem(match[2]);
      if (url) urls.push(url);
    }
    return urls;
  }

  function pareceImagemDeProduto(url) {
    const value = String(url || "").toLowerCase();
    if (!value) return false;
    if (/emoji|favicon|sprite|icon[-_/]|logo|placeholder|avatar|profile[-_/]|default[-_/].*image/.test(value)) return false;
    return true;
  }

  function pontuarImagem(url, el, prioridade = 0) {
    if (!url || !pareceImagemDeProduto(url)) return -1;

    let score = prioridade;
    if (url.startsWith("blob:")) score += 170;
    else if (url.startsWith("data:image/")) score += 150;
    else if (/^https:\/\//i.test(url)) score += 140;
    else if (/^http:\/\//i.test(url)) score += 120;

    const rect = el?.getBoundingClientRect?.();
    const naturalWidth = Number(el?.naturalWidth || 0);
    const naturalHeight = Number(el?.naturalHeight || 0);
    const width = Math.max(naturalWidth, Number(rect?.width || 0));
    const height = Math.max(naturalHeight, Number(rect?.height || 0));
    const area = width * height;

    score += Math.min(180, Math.sqrt(Math.max(0, area)) / 2);
    if (width >= 250 && height >= 180) score += 45;
    if (width >= 500 && height >= 350) score += 45;
    if (width > 0 && height > 0 && (width < 48 || height < 48)) score -= 150;

    return score;
  }

  function coletarCandidatasImagem(container) {
    if (!container || !(container instanceof Element)) return [];
    const candidatas = [];
    const vistos = new Set();

    const adicionar = (url, el, prioridade = 0) => {
      const normalizada = normalizarUrlImagem(url);
      if (!normalizada || vistos.has(normalizada)) return;
      vistos.add(normalizada);
      const score = pontuarImagem(normalizada, el, prioridade);
      if (score < 0) return;
      const rect = el?.getBoundingClientRect?.();
      candidatas.push({
        url: normalizada,
        score,
        largura: Math.max(Number(el?.naturalWidth || 0), Number(rect?.width || 0)),
        altura: Math.max(Number(el?.naturalHeight || 0), Number(rect?.height || 0))
      });
    };

    const imgs = [];
    if (container.matches?.("img")) imgs.push(container);
    imgs.push(...container.querySelectorAll("img"));

    for (const img of imgs) {
      if (!visivel(img)) continue;
      adicionar(img.currentSrc, img, 45);
      adicionar(img.src, img, 35);
      for (const url of urlsDoSrcset(img.srcset)) adicionar(url, img, 55);
      for (const attr of ["data-src", "data-original", "data-lazy-src", "data-image", "data-img-src"]) {
        adicionar(img.getAttribute(attr), img, 30);
      }
    }

    const elementosComBackground = [container, ...container.querySelectorAll('[style*="background"], [class]')];
    let verificados = 0;
    for (const el of elementosComBackground) {
      if (!visivel(el)) continue;
      if (verificados++ > 160) break;
      const inline = el.style?.backgroundImage || "";
      const computed = getComputedStyle(el).backgroundImage || "";
      for (const url of [...urlsDoBackground(inline), ...urlsDoBackground(computed)]) {
        adicionar(url, el, 20);
      }
    }

    return candidatas.sort((a, b) => b.score - a.score);
  }

  function obterMelhorImagem(container) {
    return coletarCandidatasImagem(container)[0] || null;
  }

  function resolverCard(item) {
    if (!item) return null;
    const roleButton = item.closest?.('div[role="button"]');
    const listItem = item.closest?.('[role="listitem"]');

    const candidatos = [roleButton, listItem, item].filter(Boolean);
    for (const candidato of candidatos) {
      const texto = String(candidato.innerText || "").trim();
      if (texto && candidato.querySelector?.("img, [style*='background-image']")) return candidato;
    }
    return roleButton || listItem || item;
  }

  function encontrarContainerDetalhe(nomeProduto, permitirFallback = false) {
    const nome = String(nomeProduto || "").trim().toLowerCase();

    // Estrutura observada no WhatsApp Web atual (ago/2026). É muito mais
    // estável do que depender das classes x... geradas dinamicamente.
    const productDetails = Array.from(document.querySelectorAll('[data-testid="product-details"]'))
      .filter(visivel)
      .filter(el => {
        const texto = String(el.innerText || "").toLowerCase();
        return !nome || texto.includes(nome);
      });
    if (productDetails.length) return productDetails[productDetails.length - 1];

    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(visivel);
    const compativeis = dialogs.filter(el => {
      const texto = String(el.innerText || "").toLowerCase();
      return !nome || texto.includes(nome);
    });
    if (compativeis.length) return compativeis[compativeis.length - 1];
    if (dialogs.length) return dialogs[dialogs.length - 1];

    if (!permitirFallback) return null;

    const botoes = Array.from(document.querySelectorAll('button[aria-label], [role="button"][aria-label]'))
      .filter(visivel)
      .filter(el => /fechar|close|voltar|back/i.test(el.getAttribute("aria-label") || ""));

    for (const botao of botoes.reverse()) {
      let pai = botao.parentElement;
      for (let nivel = 0; pai && nivel < 9; nivel++, pai = pai.parentElement) {
        const texto = String(pai.innerText || "").toLowerCase();
        if (nome && !texto.includes(nome)) continue;
        const melhor = obterMelhorImagem(pai);
        const rect = pai.getBoundingClientRect();
        if (melhor && rect.width >= 300 && (melhor.largura >= 220 || melhor.altura >= 220)) return pai;
      }
    }

    return null;
  }

  async function esperarDetalhe(nomeProduto, timeoutMs = 2200) {
    const inicio = Date.now();
    while (Date.now() - inicio < timeoutMs) {
      pararSeSolicitado();
      const decorrido = Date.now() - inicio;
      const detalhe = encontrarContainerDetalhe(nomeProduto, decorrido >= 450);
      if (detalhe) return detalhe;
      await Utils.sleep(100);
    }
    return null;
  }

  async function fecharDetalhe(container) {
    if (!container) return;

    const seletores = [
      'button[aria-label*="Fechar" i]',
      '[role="button"][aria-label*="Fechar" i]',
      'button[aria-label*="Close" i]',
      '[role="button"][aria-label*="Close" i]',
      'button[aria-label*="Voltar" i]',
      '[role="button"][aria-label*="Voltar" i]',
      'button[aria-label*="Back" i]',
      '[role="button"][aria-label*="Back" i]'
    ];

    let fechou = false;
    for (const seletor of seletores) {
      const botao = container.querySelector(seletor);
      if (botao && visivel(botao)) {
        botao.click();
        fechou = true;
        break;
      }
    }

    // No DOM atual o cabeçalho com "Voltar" fica como irmão do
    // data-testid="product-details", e não dentro dele.
    if (!fechou && document.querySelector('[data-testid="product-details"]')) {
      const globalBack = Array.from(document.querySelectorAll(
        'button[aria-label*="Voltar" i], [role="button"][aria-label*="Voltar" i], button[aria-label*="Back" i], [role="button"][aria-label*="Back" i]'
      )).find(visivel);
      if (globalBack) {
        globalBack.click();
        fechou = true;
      }
    }

    if (!fechou) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", bubbles: true }));
    }

    await Utils.sleep(250);
  }

  async function enriquecerImagemPeloDetalhe(card, nomeProduto, imagemAtual, avisos) {
    const atual = imagemAtual || null;

    // Durante a varredura do catálogo, abrir e fechar o detalhe de todo item
    // faz o WhatsApp remontar a lista virtual e pode devolver o scroll para
    // uma janela anterior. Se a miniatura já é utilizável, persistimos ela
    // imediatamente e só abrimos o detalhe como fallback para imagem ausente
    // ou realmente pequena.
    if (atual && atual.largura >= 72 && atual.altura >= 72) return atual;
    if (!card || !visivel(card)) return atual;

    try {
      card.scrollIntoView({ block: "center", inline: "nearest" });
      await Utils.sleep(100);
      card.click();

      const detalhe = await esperarDetalhe(nomeProduto);
      if (!detalhe) return atual;

      await Utils.sleep(250);
      let melhorDetalhe = obterMelhorImagem(detalhe);

      // O blob do detalhe pode ser revogado assim que o painel for fechado.
      // Se ele for a melhor foto, persiste enquanto o product-details ainda
      // está montado no DOM.
      if (melhorDetalhe && imagemTemporaria(melhorDetalhe.url)) {
        const persistida = await tornarImagemPersistente(melhorDetalhe.url, nomeProduto, avisos);
        if (persistida && !imagemTemporaria(persistida)) {
          melhorDetalhe = { ...melhorDetalhe, url: persistida, score: melhorDetalhe.score + 25 };
        }
      }

      await fecharDetalhe(detalhe);

      if (!melhorDetalhe) return atual;
      if (!atual || melhorDetalhe.score > atual.score) return melhorDetalhe;
      return atual;
    } catch (erro) {
      console.warn(`Hermes WhatsApp: não consegui enriquecer a foto de ${nomeProduto}`, erro);
      return atual;
    }
  }

  async function tornarImagemPersistente(url, nomeProduto, avisos) {
    const value = normalizarUrlImagem(url);
    if (!value || !imagemTemporaria(value)) return value;

    const uploader = window.CardapioExt?.ImageUploader;
    if (!uploader || typeof uploader.subirImagem !== "function") {
      avisos.push({ produto: nomeProduto, motivo: "foto temporária encontrada, mas o módulo de upload não foi carregado" });
      return value;
    }

    try {
      // Faz o upload imediatamente: o WhatsApp pode revogar o blob quando o
      // produto sai do viewport durante a virtualização/scroll.
      const permanente = await uploader.subirImagem(value, nomeProduto);
      if (permanente && !imagemTemporaria(permanente)) return permanente;
      avisos.push({ produto: nomeProduto, motivo: "não foi possível converter a foto temporária para uma URL permanente" });
      return value;
    } catch (erro) {
      avisos.push({ produto: nomeProduto, motivo: `falha ao persistir foto: ${erro?.message || erro}` });
      return value;
    }
  }

  function nomeCategoriaDoBotao(btn) {
    const antigo = btn?.closest?.("div._ak8l")?.parentElement?.querySelector?.('span[title], span[dir="auto"]')?.innerText;
    if (antigo && normalizarChave(antigo) !== "mostrar tudo") return antigo;

    // Prioriza marcadores semânticos e headings. As classes x... do WhatsApp
    // mudam com frequência; quando não houver evidência clara, é mais seguro
    // usar "Geral" e mesclar as seções do que inventar uma categoria usando
    // o nome de um produto próximo.
    let pai = btn?.parentElement || null;
    for (let nivel = 0; pai && nivel < 7; nivel++, pai = pai.parentElement) {
      const candidatos = Array.from(pai.querySelectorAll(
        '[data-testid*="categor" i], h1, h2, h3, span[title]'
      ));
      const btnRect = btn.getBoundingClientRect?.();

      for (const el of candidatos) {
        if (!visivel(el) || el.closest?.('[role="listitem"]')) continue;
        const texto = String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        const chave = normalizarChave(texto);
        if (!texto || texto.length > 90) continue;
        if (/^(?:mostrar|ver|see)\s+(?:tudo|todos|all)$/i.test(texto)) continue;
        if (/^(?:brl|r\$)\s*[\d.,]+/i.test(texto)) continue;
        if (/^(?:catalogo|catálogo|produtos?)$/i.test(texto)) continue;
        if (!chave || chave === normalizarChave(btn.innerText || "")) continue;

        // Span[title] só é aceito quando está imediatamente acima/próximo do
        // botão; evita capturar nome de produto em outro bloco da seção.
        if (el.matches?.('span[title]') && btnRect) {
          const rect = el.getBoundingClientRect();
          const distancia = btnRect.top - rect.bottom;
          if (distancia < -8 || distancia > 180) continue;
        }

        return texto;
      }
    }

    return "Geral";
  }

  function assinaturaProduto(produto) {
    return [
      normalizarChave(produto?.nome),
      String(produto?.valor || ""),
      String(produto?.valorPromocional || ""),
      normalizarChave(produto?.descricao)
    ].join("|");
  }

  function mesclarSecoes(secoes) {
    const porCategoria = new Map();
    const ordem = [];

    for (const secao of secoes) {
      const nome = formatarTitulo(secao?.nome || "Geral") || "Geral";
      const chaveCategoria = normalizarChave(nome) || "geral";

      if (!porCategoria.has(chaveCategoria)) {
        porCategoria.set(chaveCategoria, { nome, produtos: new Map() });
        ordem.push(chaveCategoria);
      }

      const destino = porCategoria.get(chaveCategoria);
      for (const produto of secao?.produtos || []) {
        const assinatura = assinaturaProduto(produto);
        if (!destino.produtos.has(assinatura)) destino.produtos.set(assinatura, produto);
      }
    }

    const saida = [];
    for (const chave of ordem) {
      const secao = porCategoria.get(chave);
      if (!secao || !secao.produtos.size) continue;
      saida.push({ tipo: "Categoria", nome: secao.nome });
      saida.push(...secao.produtos.values());
    }
    return saida;
  }

  const SELETOR_ITEM_PRODUTO = 'div[role="button"] ._ak72, [role="listitem"], [data-testid*="product" i][role="button"]';

  function enviarProgressoWhatsApp(mensagem, extras = {}) {
    try {
      chrome.runtime.sendMessage({
        from: "HERMES_UNIVERSAL_EXTRACTOR",
        type: "progress",
        message: String(mensagem || "Extraindo catálogo do WhatsApp..."),
        ...extras
      });
    } catch (_) {
      // O scraper também pode ser executado fora do popup durante testes.
    }
  }

  function pareceItemDeProduto(item) {
    if (!item || !(item instanceof Element)) return false;
    if (item.closest?.('#pane-side, [data-testid="chat-list"], [data-testid*="chatlist" i]')) return false;
    if (item.closest?.('[data-testid="product-details"]')) return false;

    const card = resolverCard(item);
    if (!card || !(card instanceof Element)) return false;
    if (card.closest?.('#pane-side, [data-testid="chat-list"], [data-testid*="chatlist" i]')) return false;

    const texto = String(card.innerText || item.innerText || "").replace(/\s+/g, " ").trim();
    if (!texto || texto.length > 900) return false;

    const testid = `${item.getAttribute?.("data-testid") || ""} ${card.getAttribute?.("data-testid") || ""}`.toLowerCase();
    if (/product/.test(testid)) return true;
    if (/(?:BRL|R\$|Brl)\s?\d/i.test(texto)) return true;

    const imgs = Array.from(card.querySelectorAll?.("img") || []);
    const temImagemProduto = imgs.some(img => {
      const rect = img.getBoundingClientRect?.();
      const largura = Math.max(Number(img.naturalWidth || 0), Number(rect?.width || 0));
      const altura = Math.max(Number(img.naturalHeight || 0), Number(rect?.height || 0));
      const src = normalizarUrlImagem(img.currentSrc || img.src);
      // Produtos sem preço (ex.: "verificar disponibilidade") continuam sendo
      // cards válidos. As miniaturas do WhatsApp podem ter menos de 64 px no
      // layout atual, então não usamos preço nem um tamanho grande como requisito.
      return Boolean(src && pareceImagemDeProduto(src) && largura >= 32 && altura >= 32);
    });
    if (temImagemProduto) return true;

    // Último fallback: fora da lista de conversas, um card curto com texto
    // próprio e aparência clicável pode ser um produto sem foto/preço.
    const nomeProvavel = card.querySelector?.('span[title], ._ao3e, [data-testid="selectable-text"]')?.innerText || "";
    return Boolean(nomeProvavel && String(nomeProvavel).trim().length >= 2 && String(nomeProvavel).trim().length <= 180);
  }

  function coletarItensProdutos() {
    const vistos = new Set();
    const saida = [];
    for (const item of document.querySelectorAll(SELETOR_ITEM_PRODUTO)) {
      if (!pareceItemDeProduto(item)) continue;
      const card = resolverCard(item) || item;
      if (vistos.has(card)) continue;
      vistos.add(card);
      saida.push(item);
    }
    return saida;
  }

  function assinaturaJanelaProdutos(itens) {
    const nomes = [];
    for (const item of itens.slice(0, 24)) {
      const card = resolverCard(item);
      if (!card || card.closest?.('[data-testid="product-details"]')) continue;
      const nome = card.querySelector?.('span[title], ._ao3e, [data-testid="selectable-text"]')?.innerText ||
        item.querySelector?.('span[title], ._ao3e, [data-testid="selectable-text"]')?.innerText || "";
      const chave = normalizarChave(nome);
      if (chave) nomes.push(chave);
    }
    return nomes.join("||");
  }

  function ehDocumentoScrollable(el) {
    return el === document.scrollingElement || el === document.documentElement || el === document.body;
  }

  function estadoScroll(el) {
    if (!el) return { top: 0, max: 0, client: window.innerHeight || 0, noFim: true };
    if (ehDocumentoScrollable(el)) {
      const doc = document.scrollingElement || document.documentElement;
      const top = Number(window.scrollY || doc?.scrollTop || 0);
      const client = Number(window.innerHeight || doc?.clientHeight || 0);
      const max = Math.max(0, Number(doc?.scrollHeight || 0) - client);
      return { top, max, client, noFim: top >= max - 12 };
    }
    const top = Number(el.scrollTop || 0);
    const client = Number(el.clientHeight || 0);
    const max = Math.max(0, Number(el.scrollHeight || 0) - client);
    return { top, max, client, noFim: top >= max - 12 };
  }

  function definirScrollTop(el, top) {
    const destino = Math.max(0, Number(top || 0));
    if (!el || ehDocumentoScrollable(el)) {
      window.scrollTo(0, destino);
      return;
    }
    el.scrollTop = destino;
  }

  function encontrarScrollablesCatalogo(itens) {
    const pontuacao = new Map();
    const amostra = Array.from(itens || []).filter(item => item?.isConnected).slice(0, 30);

    for (const item of amostra) {
      let no = resolverCard(item) || item;
      for (let nivel = 0; no && nivel < 12; nivel++, no = no.parentElement) {
        if (!(no instanceof HTMLElement) || !no.isConnected) continue;
        if (no.closest?.('#pane-side, [data-testid="chat-list"], [data-testid*="chatlist" i]')) continue;
        if (no.closest?.('[data-testid="product-details"]')) continue;

        const client = Number(no.clientHeight || 0);
        const range = Number(no.scrollHeight || 0) - client;
        if (client < 170 || range < 80) continue;

        const rect = no.getBoundingClientRect?.();
        if (rect && (rect.width < 220 || rect.height < 170)) continue;

        let pontos = (pontuacao.get(no) || 0) + 12;
        const overflowY = String(getComputedStyle(no).overflowY || "").toLowerCase();
        if (/auto|scroll/.test(overflowY)) pontos += 10;
        if (range > 1200) pontos += 3;
        pontuacao.set(no, pontos);
      }
    }

    // Fallback global restrito ao painel que não é a lista de conversas.
    for (const el of document.querySelectorAll('div')) {
      if (!(el instanceof HTMLElement) || !el.isConnected) continue;
      if (el.closest?.('#pane-side, [data-testid="chat-list"], [data-testid*="chatlist" i]')) continue;
      if (el.closest?.('[data-testid="product-details"]')) continue;
      const client = Number(el.clientHeight || 0);
      const range = Number(el.scrollHeight || 0) - client;
      if (client < 200 || range < 120) continue;
      const overflowY = String(getComputedStyle(el).overflowY || "").toLowerCase();
      if (!/auto|scroll/.test(overflowY)) continue;
      if (!pontuacao.has(el)) pontuacao.set(el, 1);
    }

    return Array.from(pontuacao.entries())
      .map(([el, scoreBase]) => {
        const st = estadoScroll(el);
        return {
          el,
          score: scoreBase * 10000 + Math.min(st.max, 20000) + Math.min(st.client, 1200),
          estado: st
        };
      })
      .sort((a, b) => b.score - a.score)
      .map(item => item.el);
  }

  function encontrarScrollablePrincipal(itens) {
    return encontrarScrollablesCatalogo(itens)[0] || document.scrollingElement || document.documentElement;
  }

  async function moverUmScrollable(scrollEl, semNovos) {
    let antes = estadoScroll(scrollEl);
    const passo = Math.max(480, Math.min(980, Math.round((antes.client || 650) * 0.82)));
    const destino = Math.min(antes.max, antes.top + passo);
    definirScrollTop(scrollEl, destino);
    await Utils.sleep(170);

    let depois = estadoScroll(scrollEl);
    let moveu = depois.top > antes.top + 2;

    if (!moveu && antes.top < antes.max - 4 && scrollEl?.dispatchEvent) {
      try {
        scrollEl.dispatchEvent(new WheelEvent("wheel", { deltaY: passo, bubbles: true, cancelable: true }));
      } catch (_) {}
      await Utils.sleep(180);
      depois = estadoScroll(scrollEl);
      moveu = depois.top > antes.top + 2;
    }

    if (semNovos >= 3) {
      const base = estadoScroll(scrollEl);
      const recuo = Math.max(150, Math.min(300, Math.round((base.client || 600) * 0.28)));
      definirScrollTop(scrollEl, Math.max(0, base.top - recuo));
      await Utils.sleep(220);
      const aposRecuo = estadoScroll(scrollEl);
      definirScrollTop(scrollEl, Math.min(aposRecuo.max, Math.max(base.top, aposRecuo.top + passo + recuo)));
      await Utils.sleep(280);
      depois = estadoScroll(scrollEl);
      moveu = moveu || Math.abs(depois.top - antes.top) > 2;
    }

    return { antes, depois, moveu, noFim: depois.noFim, scrollEl };
  }

  async function moverScrollRobusto(itensAtuais, semNovos) {
    // O detalhe de produto pode fazer o React remontar a lista. Nunca usamos
    // ancestrais de nodes coletados antes dessa remontagem; os itens recebidos
    // aqui são sempre uma coleta fresca do DOM.
    const candidatos = encontrarScrollablesCatalogo(itensAtuais);
    const tentativas = candidatos.slice(0, 5);

    for (const candidato of tentativas) {
      if (!candidato?.isConnected) continue;
      const antes = estadoScroll(candidato);
      if (antes.max <= 4) continue;
      const resultado = await moverUmScrollable(candidato, semNovos);
      if (resultado.moveu || resultado.noFim) return resultado;
    }

    // Fallback final para o documento, apenas se ele tiver faixa de rolagem.
    const doc = document.scrollingElement || document.documentElement;
    if (estadoScroll(doc).max > 4) return moverUmScrollable(doc, semNovos);

    return {
      antes: { top: 0, max: 0, client: window.innerHeight || 0, noFim: true },
      depois: { top: 0, max: 0, client: window.innerHeight || 0, noFim: true },
      moveu: false,
      noFim: true,
      scrollEl: null
    };
  }

  async function extract() {
    const nomeLojaRaw = document.querySelector('[data-testid="conversation-info-header-chat-title"]')?.innerText ||
      document.querySelector('#main header span[dir="auto"]')?.innerText || "Catalogo";
    const nomeArquivo = `${nomeLojaRaw.replace(/[<>:"/\\|?*]/g, "").replace(/\s+/g, "_")}_WhatsApp`;
    const secoes = [];
    const avisos = [];
    const assinaturasGlobaisProgresso = new Set();

    const obterBotoes = () => Array.from(document.querySelectorAll("a, [role='button']"))
      .filter(a => /^(?:mostrar\s+tudo|ver\s+tudo|see\s+all)$/i.test(String(a.innerText || "").replace(/\s+/g, " ").trim()));

    const totalCategorias = obterBotoes().length;
    if (!totalCategorias) return { nomeArquivo, dadosBrutos: [], avisos };
    console.log(`🚀 Iniciando extração WhatsApp: ${nomeLojaRaw}`);

    for (let i = 0; i < totalCategorias; i++) {
      pararSeSolicitado();
      const btn = obterBotoes()[i];
      if (!btn) continue;

      const nomeCategoria = nomeCategoriaDoBotao(btn);
      btn.click();
      await Utils.sleep(2600);

      const produtosMapa = new Map();
      const CICLOS_SEM_NOVOS_PARA_CONFIRMAR = 7;
      const CONFIRMACOES_DE_FIM = 3;
      const MAX_CICLOS_SCROLL = 120;
      let totalAntes = 0;
      let ciclosSemNovos = 0;
      let confirmacoesFim = 0;
      let ciclosExecutados = 0;
      let ultimaAssinaturaJanela = "";
      let fimConfirmado = false;
      let atingiuLimiteSeguranca = false;

      enviarProgressoWhatsApp(`Abrindo ${nomeCategoria}: procurando produtos...`);

      while (ciclosExecutados < MAX_CICLOS_SCROLL) {
        pararSeSolicitado();
        ciclosExecutados++;
        const itens = coletarItensProdutos();
        const assinaturaAntesDoScroll = assinaturaJanelaProdutos(itens);

        for (const item of itens) {
          pararSeSolicitado();
          const card = resolverCard(item);
          if (!card || card.closest?.('[data-testid="product-details"]')) continue;

          const nomeRaw = card.querySelector('span[title], ._ao3e, [data-testid="selectable-text"]')?.innerText ||
            item.querySelector?.('span[title], ._ao3e, [data-testid="selectable-text"]')?.innerText || "";
          if (!nomeRaw) continue;

          try {
            card.scrollIntoView({ block: "center", inline: "nearest" });
          } catch (_) {}
          await Utils.sleep(80);

          const textoCard = card.innerText || item.innerText || "";
          const todosOsPrecosRaw = textoCard.match(/(?:BRL|R\$|Brl)\s?(\d+(?:[.]\d{3})*,\d{2})/gi);
          let valorOriginal = "0,00";
          let valorPromocional = "";

          if (todosOsPrecosRaw) {
            const precosNumeros = todosOsPrecosRaw
              .map(p => parseFloat(p.replace(/(?:BRL|R\$|Brl)\s?/i, "").replace(/\./g, "").replace(",", ".")))
              .filter(Number.isFinite);
            if (precosNumeros.length >= 2) {
              valorOriginal = Math.max(...precosNumeros).toFixed(2).replace(".", ",");
              valorPromocional = Math.min(...precosNumeros).toFixed(2).replace(".", ",");
            } else if (precosNumeros.length === 1) {
              valorOriginal = precosNumeros[0].toFixed(2).replace(".", ",");
            }
          }

          let descLimpa = textoCard.replace(nomeRaw, "");
          if (todosOsPrecosRaw) todosOsPrecosRaw.forEach(p => { descLimpa = descLimpa.replace(p, ""); });
          descLimpa = descLimpa.replace(/\n/g, " ").replace(/\s\s+/g, " ").trim();

          // Deduplica antes do upload para não enviar a mesma foto novamente
          // quando o scroll virtual do WhatsApp reapresenta o item.
          const chaveProvisoria = [
            normalizarChave(nomeRaw), valorOriginal, valorPromocional, normalizarChave(descLimpa)
          ].join("|");
          if (produtosMapa.has(chaveProvisoria)) continue;

          let melhorImagem = obterMelhorImagem(card);
          if (!melhorImagem) {
            await Utils.sleep(180);
            melhorImagem = obterMelhorImagem(card);
          }

          melhorImagem = await enriquecerImagemPeloDetalhe(card, nomeRaw, melhorImagem, avisos);

          let imgFinal = melhorImagem?.url || "";
          if (imgFinal) imgFinal = await tornarImagemPersistente(imgFinal, nomeRaw, avisos);
          if (!imgFinal) {
            avisos.push({ produto: nomeRaw, motivo: "foto não encontrada no DOM do WhatsApp" });
          }

          produtosMapa.set(chaveProvisoria, {
            tipo: "Produto",
            nome: formatarTitulo(nomeRaw),
            descricao: formatarTitulo(descLimpa),
            valor: valorOriginal,
            valorPromocional,
            imagem: imgFinal
          });
          assinaturasGlobaisProgresso.add(chaveProvisoria);
        }


        // Abrir/fechar detalhe ou subir blobs pode provocar uma remontagem da
        // lista virtual. Recoletamos os cards antes de decidir janela/scroll.
        const itensAtuais = coletarItensProdutos();
        const assinaturaAtual = assinaturaJanelaProdutos(itensAtuais) || assinaturaAntesDoScroll;

        const totalAtual = produtosMapa.size;
        const encontrouNovos = totalAtual > totalAntes;
        const janelaMudou = Boolean(
          assinaturaAtual && ultimaAssinaturaJanela && assinaturaAtual !== ultimaAssinaturaJanela
        );

        if (encontrouNovos) {
          totalAntes = totalAtual;
          ciclosSemNovos = 0;
          confirmacoesFim = 0;
        } else if (janelaMudou) {
          // O DOM virtual mudou de janela mesmo sem item inédito. Isso prova
          // que ainda estamos percorrendo o catálogo; não tratamos como fim.
          ciclosSemNovos = Math.max(0, ciclosSemNovos - 1);
          confirmacoesFim = 0;
        } else {
          ciclosSemNovos++;
        }
        ultimaAssinaturaJanela = assinaturaAtual || ultimaAssinaturaJanela;

        const scrollInfo = await moverScrollRobusto(itensAtuais, ciclosSemNovos);

        if (totalAtual > 0 && scrollInfo.noFim && !encontrouNovos && !janelaMudou) {
          confirmacoesFim++;
        } else if (!scrollInfo.noFim || encontrouNovos || janelaMudou) {
          confirmacoesFim = 0;
        }

        const totalGlobalProgresso = assinaturasGlobaisProgresso.size;
        enviarProgressoWhatsApp(
          `${totalGlobalProgresso} produto${totalGlobalProgresso === 1 ? "" : "s"} único${totalGlobalProgresso === 1 ? "" : "s"} encontrado${totalGlobalProgresso === 1 ? "" : "s"}` +
          (ciclosSemNovos ? ` • confirmando fim ${Math.min(ciclosSemNovos, CICLOS_SEM_NOVOS_PARA_CONFIRMAR)}/${CICLOS_SEM_NOVOS_PARA_CONFIRMAR}` : "")
        );

        if (
          ciclosSemNovos >= CICLOS_SEM_NOVOS_PARA_CONFIRMAR &&
          confirmacoesFim >= CONFIRMACOES_DE_FIM
        ) {
          fimConfirmado = true;
          break;
        }

        // O WhatsApp pode demorar para anexar a próxima janela de produtos
        // mesmo depois de o scroll já ter chegado ao fundo visível.
        const carregando = Array.from(document.querySelectorAll('[data-testid="loading-spinner"]')).some(visivel);
        const esperaBase = ciclosSemNovos >= 3 ? 1500 : 1050;
        const espera = carregando ? Math.max(1900, esperaBase) : esperaBase;
        await Utils.sleep(espera);
      }

      if (!fimConfirmado && ciclosExecutados >= MAX_CICLOS_SCROLL) {
        atingiuLimiteSeguranca = true;
        avisos.push({
          motivo: `varredura do WhatsApp atingiu o limite de segurança (${MAX_CICLOS_SCROLL} ciclos) antes de confirmar o fim do catálogo`
        });
      }

      console.log(
        `Hermes WhatsApp: categoria ${nomeCategoria} terminou com ${produtosMapa.size} produto(s), ` +
        `${ciclosExecutados} ciclo(s), ${ciclosSemNovos} ciclo(s) sem novos, ` +
        `${confirmacoesFim} confirmação(ões) de fundo, fim confirmado=${fimConfirmado}.`
      );

      secoes.push({
        nome: nomeCategoria,
        produtos: Array.from(produtosMapa.values()),
        diagnostico: {
          ciclos: ciclosExecutados,
          ciclosSemNovos,
          confirmacoesFim,
          fimConfirmado,
          atingiuLimiteSeguranca
        }
      });

      // Ao terminar uma categoria, volta apenas se não houver mais detalhe de
      // produto aberto. Assim evitamos confundir os dois botões "Voltar".
      if (!document.querySelector('[data-testid="product-details"]')) {
        const btnVoltar = Array.from(document.querySelectorAll(
          'button[aria-label="Voltar"], [role="button"][aria-label="Voltar"], button[aria-label="Back"], [role="button"][aria-label="Back"]'
        )).find(visivel) || document.querySelector("header button");
        if (btnVoltar) {
          btnVoltar.click();
          await Utils.sleep(2000);
        }
      }
    }

    const dadosBrutos = mesclarSecoes(secoes);
    const produtos = dadosBrutos.filter(item => item?.tipo === "Produto").length;
    const comFoto = dadosBrutos.filter(item => item?.tipo === "Produto" && item.imagem).length;
    const temporarias = dadosBrutos.filter(item => item?.tipo === "Produto" && imagemTemporaria(item.imagem)).length;
    console.log(`Hermes WhatsApp: ${comFoto}/${produtos} produtos com foto; ${temporarias} foto(s) ainda temporária(s).`);

    const diagnosticos = secoes.map(secao => secao?.diagnostico).filter(Boolean);
    const whatsappScroll = diagnosticos.length ? {
      // "ciclos" representa agora a seção que mais trabalhou, para ficar
      // comparável ao limite por seção. O total agregado é enviado separado.
      ciclos: Math.max(...diagnosticos.map(d => Number(d.ciclos || 0))),
      ciclosTotais: diagnosticos.reduce((soma, d) => soma + Number(d.ciclos || 0), 0),
      ciclosSemNovos: Math.max(...diagnosticos.map(d => Number(d.ciclosSemNovos || 0))),
      confirmacoesFim: Math.min(...diagnosticos.map(d => Number(d.confirmacoesFim || 0))),
      fimConfirmado: diagnosticos.every(d => Boolean(d.fimConfirmado)),
      atingiuLimiteSeguranca: diagnosticos.some(d => Boolean(d.atingiuLimiteSeguranca)),
      categorias: diagnosticos.length,
      produtos
    } : null;

    enviarProgressoWhatsApp(`${produtos} produtos únicos • finalizando planilha...`);
    return { nomeArquivo, dadosBrutos, avisos, whatsappScroll };
  }

  window.CardapioExt.Scrapers.whatsapp = { extract };
})();
