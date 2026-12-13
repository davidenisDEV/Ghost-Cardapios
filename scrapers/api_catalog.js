(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const CAMPOS = [
    "tipo",
    "nome",
    "descricao",
    "valor",
    "valorCusto",
    "valorPromocional",
    "imagem",
    "codigoPDV",
    "disponibilidade",
    "tipoComplemento",
    "qtdeMinima",
    "qtdeMaxima",
    "calculoComplementos",
    "reaproveitar"
  ];

  function enviarMensagem(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const erro = chrome.runtime.lastError;
        if (erro) {
          reject(new Error(erro.message || "Falha ao comunicar com o serviço de extração."));
          return;
        }
        resolve(response);
      });
    });
  }

  function linhaParaObjeto(linha) {
    const objeto = {};
    for (let indice = 0; indice < CAMPOS.length; indice += 1) {
      objeto[CAMPOS[indice]] = linha?.[indice] ?? "";
    }
    return objeto;
  }


  function decodificarEntidadesHtml(valor) {
    let texto = String(valor ?? "");
    if (!texto || !/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i.test(texto)) return texto;
    try {
      // Alguns campos do MultiPedidos chegam duplamente escapados. Duas
      // passadas resolvem M&amp;M e também casos como &amp;amp;, sem interpretar
      // tags HTML como marcação visual.
      for (let i = 0; i < 2; i += 1) {
        const textarea = document.createElement('textarea');
        textarea.innerHTML = texto;
        const decodificado = textarea.value;
        if (decodificado === texto) break;
        texto = decodificado;
      }
    } catch (_) {}
    return texto;
  }

  function textoLimpo(valor) {
    return decodificarEntidadesHtml(String(valor ?? ""))
      .replace(/\s+/g, " ")
      .trim();
  }

  function chaveNome(valor) {
    return textoLimpo(valor)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function urlImagemDoElemento(root) {
    if (!root) return "";

    const img = root.querySelector?.('img[src], img[data-src], source[srcset]');
    const direta = img?.getAttribute?.('src') || img?.getAttribute?.('data-src') || img?.getAttribute?.('srcset')?.split(',')?.[0]?.trim()?.split(/\s+/)?.[0];
    if (direta && /^https?:\/\//i.test(direta)) return direta;

    const candidatos = [root, ...Array.from(root.querySelectorAll?.('[style*="background-image"]') || [])];
    for (const el of candidatos) {
      const style = el?.style?.backgroundImage || window.getComputedStyle?.(el)?.backgroundImage || "";
      const match = String(style).match(/url\(["']?(.*?)["']?\)/i);
      if (match?.[1] && /^https?:\/\//i.test(match[1])) return match[1];
    }
    return "";
  }

  function precoVisivelDoCard(root) {
    if (!root) return "";
    const priceRoot = root.querySelector?.(
      '.product-card-label, .price-container, .price-content, [data-cy="menuItemPrice"], ion-card-content'
    );
    const text = textoLimpo(priceRoot?.textContent || "");
    const matches = [...text.matchAll(/R\$\s*([0-9.]+(?:,[0-9]{1,2})?)/gi)];
    if (!matches.length) return "";
    // Em promoção o preço atual costuma ser o último valor renderizado; em
    // cards "A partir de" existe um único valor, que também cai aqui.
    return String(matches.at(-1)?.[1] || "").trim();
  }

  function mapaProdutosDoDom() {
    const mapa = new Map();
    const roots = document.querySelectorAll(
      'ion-card[data-cy="menuItem"], .product-card-new-design, .product-card.hover-anim, card'
    );

    for (const root of roots) {
      const nome = textoLimpo(
        root.querySelector?.('.item-name, ion-card-title, [data-cy="menuItemName"], h2, h3')?.textContent
      );
      if (!nome) continue;
      const chave = chaveNome(nome);
      if (!chave || mapa.has(chave)) continue;

      const texto = chaveNome(root.textContent || "");
      const indisponivel = Boolean(
        root.matches?.('.card-product__without-stock, .product-card--disabled, [aria-disabled="true"]') ||
        root.querySelector?.('.card-product__without-stock, .product-card--disabled, [aria-disabled="true"]') ||
        /indisponivel no momento|produto indisponivel|sem estoque/.test(texto)
      );

      mapa.set(chave, {
        imagem: urlImagemDoElemento(root),
        preco: precoVisivelDoCard(root),
        indisponivel
      });
    }

    return mapa;
  }

  function mapaImagensDoDom() {
    const produtos = mapaProdutosDoDom();
    const mapa = new Map();
    for (const [chave, info] of produtos.entries()) {
      if (info?.imagem) mapa.set(chave, info.imagem);
    }
    return mapa;
  }

  function imagemMultipedidosValida(url) {
    const texto = textoLimpo(url);
    if (!texto) return false;
    if (/^https:\/\/images\.multipedidos\.com\.br\//i.test(texto)) return true;
    // URLs do tipo pedir.delivery/app/<slug>/<hash> são hashes tratados
    // incorretamente como caminho relativo e devem ser substituídas pelo DOM.
    if (/pedir\.delivery\/.*\/[a-f0-9]{40,128}$/i.test(texto)) return false;
    return /^https?:\/\//i.test(texto);
  }

  function completarImagensPeloDom(dados) {
    const mapa = mapaImagensDoDom();
    if (!mapa.size) return dados;

    return dados.map((item) => {
      if (!item || String(item.tipo).toLowerCase() !== 'produto') return item;
      const atual = textoLimpo(item.imagem);
      if (imagemMultipedidosValida(atual)) return item;
      const imagem = mapa.get(chaveNome(item.nome));
      return imagem ? { ...item, imagem } : item;
    });
  }

  function numeroPreco(valor) {
    const texto = textoLimpo(valor).replace(/[^0-9,.-]/g, "");
    if (!texto) return null;
    let normalizado = texto;
    const comma = normalizado.lastIndexOf(',');
    const dot = normalizado.lastIndexOf('.');
    if (comma > dot) normalizado = normalizado.replace(/\./g, '').replace(',', '.');
    else if (dot > comma && comma !== -1) normalizado = normalizado.replace(/,/g, '');
    else if (comma !== -1) normalizado = normalizado.replace(',', '.');
    const numero = Number.parseFloat(normalizado);
    return Number.isFinite(numero) ? numero : null;
  }

  function formatarPreco(numero) {
    return Number(numero).toFixed(2).replace('.', ',');
  }

  function aplicarGuardaProdutosPeloDom(dados) {
    const mapa = mapaProdutosDoDom();
    if (!mapa.size) return dados;

    const saida = [];
    let categoriaAtual = "";
    for (let i = 0; i < dados.length; i += 1) {
      const item = dados[i];
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') {
        categoriaAtual = chaveNome(item.nome);
        saida.push(item);
        continue;
      }
      if (tipo !== 'produto') {
        saida.push(item);
        continue;
      }

      const info = mapa.get(chaveNome(item.nome));
      if (!info) {
        saida.push(item);
        continue;
      }

      const proximoTipo = String(dados[i + 1]?.tipo || '').toLowerCase();
      const temComplementos = proximoTipo === 'complemento';
      const valorAtual = numeroPreco(item.valor);

      // Um card explicitamente indisponível, sem preço e sem estrutura própria
      // não deve virar um produto Delivery de R$ 0,00 no importável.
      if (info.indisponivel && (valorAtual ?? 0) === 0 && !temComplementos) continue;

      let atualizado = item;
      const precoDom = numeroPreco(info.preco);
      // Para pizzas com sabores precificados o Produto=0 é intencional, então
      // não substituímos pelo "A partir de" do card. Nos produtos simples, o
      // preço renderizado protege contra CDN/API desatualizada.
      if (categoriaAtual !== 'pizzas' && !temComplementos && precoDom !== null && precoDom >= 0) {
        if (valorAtual === null || Math.abs(valorAtual - precoDom) > 0.001) {
          atualizado = { ...atualizado, valor: formatarPreco(precoDom) };
        }
      }
      saida.push(atualizado);
    }

    return saida;
  }

  function aplicarRegraPizzaPeloDom(dados) {
    const textoPagina = chaveNome(document.body?.innerText || '');
    const ehMedia = /valor total sera calculado pela media do preco dos sabores/.test(textoPagina)
      || /calculado pela media .* sabores/.test(textoPagina);
    const ehMaisCara = /valor total .* sabor mais caro/.test(textoPagina)
      || /maior preco .* sabores/.test(textoPagina);
    if (!ehMedia && !ehMaisCara) return dados;

    return dados.map((item) => {
      if (!item || String(item.tipo).toLowerCase() !== 'complemento') return item;
      const nome = chaveNome(item.nome);
      if (!/sabor/.test(nome)) return item;
      return { ...item, calculoComplementos: ehMedia ? 'Media' : 'Mais cara' };
    });
  }


  function dormir(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function esperarCondicao(fn, timeout = 6000, interval = 100) {
    const inicio = Date.now();
    while ((Date.now() - inicio) < timeout) {
      try {
        const valor = fn();
        if (valor) return valor;
      } catch (_) {}
      await dormir(interval);
    }
    return null;
  }

  function elementoAtivo(el) {
    if (!el || !el.isConnected) return false;

    // O Ionic mantém rotas anteriores montadas no DOM. Em algumas transições
    // a classe ion-page-hidden fica no ancestral (router/tabs), e não no
    // próprio app-pizza. Ignorar ancestrais ocultos evita reutilizar a Pizza
    // Grande antiga ao abrir o Combo Pizza logo depois.
    let atual = el;
    while (atual && atual !== document.documentElement) {
      if (atual.classList?.contains('ion-page-hidden') || atual.getAttribute?.('aria-hidden') === 'true') return false;
      const styleAtual = window.getComputedStyle?.(atual);
      if (styleAtual && (styleAtual.display === 'none' || styleAtual.visibility === 'hidden')) return false;
      atual = atual.parentElement;
    }

    const rect = el.getBoundingClientRect?.();
    return !rect || rect.width > 0 || rect.height > 0;
  }

  function appPizzaAtivo() {
    const ativos = Array.from(document.querySelectorAll('app-pizza')).filter(elementoAtivo);
    // Prefere a rota mais nova caso o Ionic deixe duas instâncias brevemente
    // visíveis durante a animação de navegação.
    return ativos.length ? ativos[ativos.length - 1] : null;
  }

  function menuMultipedidosAtivo() {
    const menus = Array.from(document.querySelectorAll('app-menu')).filter(elementoAtivo);
    return menus.length ? menus[menus.length - 1] : null;
  }

  function categoriaPizzasDom() {
    const menu = menuMultipedidosAtivo();
    if (!menu) return null;
    return Array.from(menu.querySelectorAll('ion-item-group')).find((group) => {
      if (!elementoAtivo(group)) return false;
      const titulo = group.querySelector?.('.category-name');
      return chaveNome(titulo?.textContent || '') === 'pizzas';
    }) || null;
  }

  function nomeCardProduto(root) {
    return textoLimpo(root?.querySelector?.('.item-name, ion-card-title, [data-cy="menuItemName"], h2, h3')?.textContent || '');
  }

  function cardPizzaPorNome(nome) {
    const categoria = categoriaPizzasDom();
    if (!categoria) return null;
    const alvo = chaveNome(nome);
    const wrappers = Array.from(categoria.querySelectorAll('card'));
    const roots = wrappers.length ? wrappers : Array.from(categoria.querySelectorAll('ion-card[data-cy="menuItem"], .product-card-new-design, .product-card.hover-anim'));
    for (const wrapper of roots) {
      const card = wrapper.matches?.('ion-card[data-cy="menuItem"], .product-card-new-design, .product-card.hover-anim')
        ? wrapper
        : (wrapper.querySelector?.('ion-card[data-cy="menuItem"], .product-card-new-design, .product-card.hover-anim') || wrapper);
      if (chaveNome(nomeCardProduto(card)) === alvo) return card;
    }
    return null;
  }

  function tituloPizzaAtual(app) {
    return textoLimpo(
      app?.querySelector?.('ion-header ion-toolbar ion-row ion-col ion-label')?.textContent ||
      app?.querySelector?.('ion-header ion-toolbar ion-label')?.textContent || ''
    );
  }

  function precoEmElemento(root) {
    const match = textoLimpo(root?.textContent || '').match(/R\$\s*([0-9.]+(?:,[0-9]{1,2})?)/i);
    return numeroPreco(match?.[1] || '') ?? 0;
  }

  function extrairCodigoDeImagem(url) {
    const texto = textoLimpo(url);
    const match = texto.match(/\/flavors\/([a-f0-9]{32,128})\//i);
    return match?.[1] || '';
  }

  function coletarBordasDoApp(app) {
    const resultado = [];
    for (const radio of Array.from(app?.querySelectorAll?.('ion-radio[data-cy="crustDoughRadio"]') || [])) {
      const item = radio.closest?.('ion-item') || radio.parentElement;
      if (!item) continue;
      const nome = textoLimpo(item.querySelector?.('ion-label.text-wrap')?.childNodes?.[0]?.textContent || item.querySelector?.('ion-label.text-wrap')?.textContent || '');
      if (!nome) continue;
      const priceLabel = item.querySelector?.('.price-label');
      const valor = priceLabel ? precoEmElemento(priceLabel) : 0;
      resultado.push({ nome, descricao: '', valor, codigoPDV: textoLimpo(radio.getAttribute?.('value') || '') });
    }
    const vistos = new Set();
    return resultado.filter((item) => {
      const key = `${chaveNome(item.nome)}|${item.valor}`;
      if (!chaveNome(item.nome) || vistos.has(key)) return false;
      vistos.add(key);
      return true;
    });
  }

  async function selecionarBordaNeutra(app, bordas) {
    const radios = Array.from(app?.querySelectorAll?.('ion-radio[data-cy="crustDoughRadio"]') || []);
    if (!radios.length) return false;
    let indice = bordas.findIndex((item) => /sem borda/.test(chaveNome(item.nome)) && (item.valor ?? 0) === 0);
    if (indice < 0) indice = bordas.findIndex((item) => (item.valor ?? 0) === 0);
    if (indice < 0) indice = 0;
    const radio = radios[Math.min(indice, radios.length - 1)];
    const item = radio.closest?.('ion-item') || radio;
    try { item.scrollIntoView?.({ block: 'center' }); } catch (_) {}
    try { radio.click(); } catch (_) {}
    await dormir(80);
    if (radio.getAttribute?.('aria-checked') !== 'true') {
      try { item.click(); } catch (_) {}
    }
    await dormir(180);
    return true;
  }

  function botaoProximoPizza(app) {
    return app?.querySelector?.('ion-button[data-cy="btnFooterNext"]') || null;
  }

  async function avancarPizza(app, timeout = 3500) {
    const botao = await esperarCondicao(() => {
      const atual = appPizzaAtivo() || app;
      const btn = botaoProximoPizza(atual);
      if (!btn) return null;
      const disabled = btn.hasAttribute?.('disabled') || btn.getAttribute?.('aria-disabled') === 'true' || btn.classList?.contains('button-disabled');
      return disabled ? null : btn;
    }, timeout, 100);
    if (!botao) return false;
    try { botao.scrollIntoView?.({ block: 'center' }); } catch (_) {}
    botao.click();
    await dormir(250);
    return true;
  }

  function maxSaboresPeloTexto(app) {
    const texto = textoLimpo(app?.textContent || '');
    const match = texto.match(/selecione\s+(?:at[eé]\s*)?(\d+)\s+sabores?/i) || texto.match(/at[eé]\s*(\d+)\s+sabores?/i);
    return match ? Math.max(1, Number.parseInt(match[1], 10) || 1) : 1;
  }

  function calculoSaboresPeloTexto(app) {
    const texto = chaveNome(app?.textContent || '');
    if (/media do preco dos sabores|calculado pela media/.test(texto)) return 'Media';
    if (/sabor mais caro|maior preco/.test(texto)) return 'Mais cara';
    return '';
  }

  async function escolherQuantidadeSaboresSeNecessario(app) {
    const texto = chaveNome(app?.textContent || '');
    if (!/quantos sabores/.test(texto)) return null;

    const candidatos = Array.from(app.querySelectorAll('ion-button, button, [role="button"], ion-item, ion-col'))
      .map((el) => ({ el, text: textoLimpo(el.textContent || '') }))
      .filter(({ el, text }) => elementoAtivo(el) && /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 10)
      .sort((a, b) => Number(b.text) - Number(a.text));

    if (!candidatos.length) return null;
    const escolhido = candidatos[0];
    try { escolhido.el.scrollIntoView?.({ block: 'center' }); } catch (_) {}
    escolhido.el.click();
    await dormir(250);
    return Number(escolhido.text);
  }

  function coletarSaboresVisiveis(app) {
    const resultado = [];
    for (const item of Array.from(app?.querySelectorAll?.('ion-item[data-cy="flavorItem"]') || [])) {
      if (!elementoAtivo(item)) continue;
      const titulo = textoLimpo(
        item.querySelector?.('ion-col.line-break > b')?.textContent ||
        item.querySelector?.('.title-description-max-width > b')?.textContent ||
        item.querySelector?.('b')?.textContent || ''
      );
      if (!titulo) continue;
      const descricao = textoLimpo(item.querySelector?.('small')?.textContent || '');
      const precoLabel = item.querySelector?.('.flavor-price-label');
      const valor = precoLabel ? precoEmElemento(precoLabel) : 0;
      const imagem = textoLimpo(item.querySelector?.('img[src]')?.getAttribute?.('src') || '');
      resultado.push({ nome: titulo, descricao, valor, codigoPDV: extrairCodigoDeImagem(imagem), imagem });
    }
    return resultado;
  }

  async function coletarTodosSabores(app) {
    const sabores = [];
    const vistos = new Set();
    const adicionar = (lista) => {
      for (const item of lista) {
        const key = `${chaveNome(item.nome)}|${Number(item.valor || 0).toFixed(2)}`;
        if (!chaveNome(item.nome) || vistos.has(key)) continue;
        vistos.add(key);
        sabores.push(item);
      }
    };

    const abas = Array.from(app?.querySelectorAll?.('ion-button[data-cy="flavorCategories"]') || []);
    if (!abas.length) {
      adicionar(coletarSaboresVisiveis(app));
      return sabores;
    }

    for (let index = 0; index < abas.length; index += 1) {
      const atual = (appPizzaAtivo() || app).querySelectorAll?.('ion-button[data-cy="flavorCategories"]')?.[index];
      if (!atual) continue;
      try { atual.scrollIntoView?.({ block: 'center' }); } catch (_) {}
      atual.click();
      await dormir(180);
      adicionar(coletarSaboresVisiveis(appPizzaAtivo() || app));
    }
    return sabores;
  }

  async function selecionarSaboresParaAvancar(app, quantidade = 1) {
    let restantes = Math.max(1, Number(quantidade) || 1);
    let selecionados = 0;

    // Combos que exibem "Quantos sabores?" podem exigir exatamente a
    // quantidade escolhida antes de habilitar PRÓXIMO. A Pizza Grande normal
    // não tem essa exigência e chama esta função com quantidade=1.
    for (let tentativa = 0; tentativa < 12 && restantes > 0; tentativa += 1) {
      const atual = appPizzaAtivo() || app;
      const itens = Array.from(atual?.querySelectorAll?.('ion-item[data-cy="flavorItem"]') || []).filter(elementoAtivo);
      if (!itens.length) break;

      let clicou = false;
      for (const item of itens) {
        const plus = item.querySelector?.('ion-icon[data-cy="incrementFlavor"]');
        if (!plus || !elementoAtivo(plus) || plus.classList?.contains('invisible')) continue;
        try { item.scrollIntoView?.({ block: 'center' }); } catch (_) {}
        plus.click();
        await dormir(150);
        selecionados += 1;
        restantes -= 1;
        clicou = true;
        break;
      }
      if (!clicou) break;
    }
    return selecionados > 0 && restantes <= 0;
  }

  function raizAdicionaisAtiva() {
    const seletores = [
      'ion-modal',
      '[role="dialog"]',
      'app-additional',
      'app-additionals',
      'app-additional-flavor',
      '.modal-wrapper',
      '.modal-content'
    ].join(',');
    const candidatos = Array.from(document.querySelectorAll(seletores)).filter(elementoAtivo);
    for (let i = candidatos.length - 1; i >= 0; i -= 1) {
      if (/adiciona/.test(chaveNome(candidatos[i]?.textContent || ''))) return candidatos[i];
    }
    const pizza = appPizzaAtivo();
    return pizza && /adiciona/.test(chaveNome(pizza.textContent || '')) ? pizza : null;
  }

  function coletarAdicionaisVisiveis(root) {
    if (!root || !/adiciona/.test(chaveNome(root?.textContent || ''))) return [];
    const resultado = [];
    const candidatos = Array.from(root.querySelectorAll(
      'ion-item, ion-card, [data-cy*="extra" i], [data-cy*="additional" i], [data-cy*="addition" i]'
    ));

    for (const item of candidatos) {
      if (!elementoAtivo(item) || item.matches?.('[data-cy="flavorItem"]') || item.querySelector?.('ion-radio[data-cy="crustDoughRadio"]')) continue;
      // Evita capturar wrappers pais quando existe um item real aninhado.
      if (item.querySelector?.('ion-item') && !item.matches?.('ion-item')) continue;

      const textoItem = textoLimpo(item.textContent || '');
      const precoLabel = item.querySelector?.('.extra-price-label, .price-label, [class*="price"]');
      const temControleAdicionar = Boolean(item.querySelector?.(
        'ion-icon[name="add-outline"], ion-icon[data-cy*="increment" i], button[data-cy*="increment" i], ion-button[data-cy*="increment" i]'
      ));
      const temPreco = /R\$\s*[0-9]/i.test(textoItem) || Boolean(precoLabel);
      if (!temControleAdicionar && !temPreco) continue;

      const nomeEl = item.querySelector?.('.item-name, .extra-name, ion-label b, ion-label strong, ion-label, b, strong');
      let nome = textoLimpo(nomeEl?.textContent || textoItem)
        .replace(/R\$\s*[0-9.]+(?:,[0-9]{1,2})?/gi, '')
        .replace(/^[+\-]\s*/, '')
        .trim();
      if (!nome || /total|proximo|voltar|fechar|borda|sabor|adicionais?$/.test(chaveNome(nome))) continue;

      const valor = precoLabel ? precoEmElemento(precoLabel) : precoEmElemento(item);
      const descricao = textoLimpo(item.querySelector?.('small, .description, p')?.textContent || '');
      resultado.push({ nome, descricao, valor, codigoPDV: textoLimpo(item.getAttribute?.('data-id') || '') });
    }

    const vistos = new Set();
    return resultado.filter((item) => {
      const key = `${chaveNome(item.nome)}|${Number(item.valor || 0).toFixed(2)}`;
      if (!chaveNome(item.nome) || vistos.has(key)) return false;
      vistos.add(key);
      return true;
    });
  }

  function botoesSaboresNoModalAdicionais(root) {
    if (!root) return [];
    return Array.from(root.querySelectorAll('ion-button, button, [role="button"]'))
      .filter(elementoAtivo)
      .filter((el) => {
        const t = chaveNome(el.textContent || '');
        if (!t || /^\d+$/.test(t)) return false;
        if (/proximo|voltar|fechar|cancelar|confirmar|adicionais?|algum adicional/.test(t)) return false;
        // Botões de sabor da primeira tela do modal normalmente não possuem
        // preço nem ícone de navegação.
        return !/R\$/.test(textoLimpo(el.textContent || ''));
      });
  }

  async function tentarColetarAdicionais() {
    let root = await esperarCondicao(() => raizAdicionaisAtiva(), 2600, 100);
    if (!root) return [];

    const acumulados = [];
    const vistos = new Set();
    const adicionar = (lista) => {
      for (const item of lista || []) {
        const key = `${chaveNome(item.nome)}|${Number(item.valor || 0).toFixed(2)}`;
        if (!chaveNome(item.nome) || vistos.has(key)) continue;
        vistos.add(key);
        acumulados.push(item);
      }
    };

    adicionar(coletarAdicionaisVisiveis(root));
    const botoes = botoesSaboresNoModalAdicionais(root);

    // O modal primeiro pede "em qual sabor" aplicar o adicional. Varremos os
    // sabores selecionados e unimos os adicionais disponíveis, sem avançar até
    // o carrinho. Isso cobre pizzas com dois sabores diferentes.
    for (let i = 0; i < botoes.length; i += 1) {
      root = raizAdicionaisAtiva() || root;
      const atual = botoesSaboresNoModalAdicionais(root)[i] || botoesSaboresNoModalAdicionais(root)[0];
      if (!atual) break;
      try { atual.scrollIntoView?.({ block: 'center' }); } catch (_) {}
      atual.click();
      await dormir(220);
      const raizDepois = raizAdicionaisAtiva() || root;
      await esperarCondicao(() => coletarAdicionaisVisiveis(raizAdicionaisAtiva() || raizDepois).length > 0, 1200, 100);
      adicionar(coletarAdicionaisVisiveis(raizAdicionaisAtiva() || raizDepois));
    }

    return acumulados;
  }

  async function voltarAoMenuMultipedidos() {
    // Fecha primeiro qualquer modal de adicionais que esteja sobre a pizza.
    const modal = raizAdicionaisAtiva();
    if (modal && modal !== appPizzaAtivo()) {
      const fechar = Array.from(modal.querySelectorAll('ion-button, button, [role="button"]')).find((el) => {
        const t = chaveNome(el.textContent || '');
        return elementoAtivo(el) && (/fechar|voltar|cancelar/.test(t) || el.querySelector?.('ion-icon[name*="back"], ion-icon[name*="close"]'));
      });
      try { fechar?.click(); } catch (_) {}
      await dormir(220);
    }

    for (let tentativa = 0; tentativa < 7; tentativa += 1) {
      const categoria = categoriaPizzasDom();
      if (categoria) {
        await dormir(180);
        return true;
      }

      const app = appPizzaAtivo();
      const back = app?.querySelector?.('ion-header ion-buttons[slot="start"] ion-button');
      if (back) {
        back.click();
      } else {
        try { window.history.back(); } catch (_) {}
      }
      await dormir(420);
    }
    return Boolean(categoriaPizzasDom());
  }

  async function coletarDetalhePizzaPeloDom(nomeProduto) {
    // Garante que a rota do menu terminou de reaparecer antes de procurar o
    // próximo card. Isso é especialmente importante na segunda pizza da lista.
    await esperarCondicao(() => categoriaPizzasDom(), 4500, 100);
    let app = null;

    for (let tentativa = 0; tentativa < 3 && !app; tentativa += 1) {
      const card = cardPizzaPorNome(nomeProduto);
      if (!card) {
        await dormir(250);
        continue;
      }

      try { card.scrollIntoView?.({ block: 'center', behavior: 'auto' }); } catch (_) {}
      await dormir(100);

      // Alguns cards do Ionic escutam o clique no wrapper e outros no ion-card.
      // Dispara o clique nativo e, se necessário, um clique no wrapper pai.
      try { card.click(); } catch (_) {}
      const wrapper = card.closest?.('card');
      if (wrapper && wrapper !== card) {
        await dormir(60);
        try { wrapper.click(); } catch (_) {}
      }

      app = await esperarCondicao(() => {
        const atual = appPizzaAtivo();
        if (!atual) return null;
        const titulo = chaveNome(tituloPizzaAtual(atual));
        const alvo = chaveNome(nomeProduto);
        return titulo && (titulo === alvo || titulo.includes(alvo) || alvo.includes(titulo)) ? atual : null;
      }, 5500, 100);

      if (!app) {
        await voltarAoMenuMultipedidos();
        await dormir(250);
      }
    }
    if (!app) return null;

    const detalhe = {
      nome: nomeProduto,
      bordas: [],
      sabores: [],
      adicionais: [],
      maxSabores: 1,
      calculo: calculoSaboresPeloTexto(app),
      temEtapaBorda: Boolean(app.querySelector?.('ion-radio[data-cy="crustDoughRadio"]'))
    };

    detalhe.bordas = coletarBordasDoApp(app);
    if (detalhe.bordas.length) {
      await selecionarBordaNeutra(app, detalhe.bordas);
      await avancarPizza(app, 3500);
      app = appPizzaAtivo() || app;
    }

    const escolhido = await escolherQuantidadeSaboresSeNecessario(app);
    if (escolhido) {
      detalhe.maxSabores = escolhido;
      await esperarCondicao(() => (appPizzaAtivo()?.querySelectorAll?.('ion-item[data-cy="flavorItem"]')?.length || 0) > 0, 4000, 100);
      app = appPizzaAtivo() || app;
    }
    const quantidadeObrigatoriaParaAvancar = escolhido ? Math.max(1, escolhido) : 1;

    const sabores = await coletarTodosSabores(app);
    detalhe.sabores = sabores;
    detalhe.maxSabores = Math.max(detalhe.maxSabores, maxSaboresPeloTexto(app));
    detalhe.calculo = detalhe.calculo || calculoSaboresPeloTexto(app) || (detalhe.maxSabores > 1 ? 'Media' : 'Soma');

    // Tenta avançar somente para inspecionar adicionais. Não chega à etapa de
    // confirmação/carrinho; ao final a navegação volta ao cardápio.
    if (sabores.length && await selecionarSaboresParaAvancar(app, quantidadeObrigatoriaParaAvancar)) {
      if (await avancarPizza(app, 3000)) {
        await dormir(220);
        detalhe.adicionais = await tentarColetarAdicionais();
      }
    }

    await voltarAoMenuMultipedidos();
    return detalhe;
  }

  function objetoComplementoDom(nome, min, max, calculo = 'Soma') {
    return {
      tipo: 'Complemento', nome, descricao: '', valor: '', valorCusto: '', valorPromocional: '', imagem: '', codigoPDV: '', disponibilidade: '',
      tipoComplemento: max <= 1 ? 'Apenas uma opcao' : 'Mais de uma opcao sem repeticao',
      qtdeMinima: String(Math.max(0, min)), qtdeMaxima: String(Math.max(1, max)), calculoComplementos: calculo, reaproveitar: 'Nao'
    };
  }

  function objetoOpcaoDom(item) {
    return {
      tipo: 'Opcao', nome: textoLimpo(item?.nome || ''), descricao: textoLimpo(item?.descricao || ''),
      valor: formatarPreco(Number(item?.valor || 0)), valorCusto: '', valorPromocional: '', imagem: textoLimpo(item?.imagem || ''),
      codigoPDV: textoLimpo(item?.codigoPDV || ''), disponibilidade: '', tipoComplemento: '', qtdeMinima: '', qtdeMaxima: '', calculoComplementos: '', reaproveitar: ''
    };
  }

  function aplicarDetalhesPizzasPeloDom(dados, detalhes) {
    if (!(detalhes instanceof Map) || !detalhes.size) return dados;
    const saida = [];
    let categoriaAtual = '';

    for (let i = 0; i < dados.length; i += 1) {
      const item = dados[i];
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') {
        categoriaAtual = chaveNome(item.nome);
        saida.push(item);
        continue;
      }

      if (categoriaAtual !== 'pizzas' || tipo !== 'produto') {
        saida.push(item);
        continue;
      }

      const detalhe = detalhes.get(chaveNome(item.nome));
      if (!detalhe) {
        saida.push(item);
        continue;
      }

      // Descarta a estrutura de pizza produzida pela API para reconstruí-la com
      // o fluxo real renderizado pela própria loja. Isso elimina listas irmãs
      // misturadas (normal/combo) e evita complementos duplicados.
      while (i + 1 < dados.length) {
        const proximoTipo = String(dados[i + 1]?.tipo || '').toLowerCase();
        if (proximoTipo === 'produto' || proximoTipo === 'categoria') break;
        i += 1;
      }

      const saboresPositivos = detalhe.sabores.map((s) => Number(s.valor || 0)).filter((v) => Number.isFinite(v) && v > 0);
      const valorProduto = numeroPreco(item.valor) ?? 0;
      const minSabor = saboresPositivos.length ? Math.min(...saboresPositivos) : null;
      const saboresDefinemPreco = minSabor !== null && minSabor >= Math.max(0, valorProduto - 0.01);
      saida.push(saboresDefinemPreco ? { ...item, valor: '0,00', valorPromocional: '' } : item);

      if (detalhe.bordas.length) {
        saida.push(objetoComplementoDom('Escolha a borda', 1, 1, 'Soma'));
        detalhe.bordas.forEach((opcao) => saida.push(objetoOpcaoDom(opcao)));
      }

      if (detalhe.sabores.length) {
        saida.push(objetoComplementoDom('Escolha os sabores', 1, Math.max(1, detalhe.maxSabores || 1), detalhe.calculo || 'Media'));
        detalhe.sabores.forEach((opcao) => saida.push(objetoOpcaoDom(opcao)));
      }

      if (detalhe.adicionais.length) {
        saida.push(objetoComplementoDom('Adicionais', 0, Math.max(1, detalhe.adicionais.length), 'Soma'));
        detalhe.adicionais.forEach((opcao) => saida.push(objetoOpcaoDom(opcao)));
      }
    }
    return saida;
  }

  function aplicarBordasCompartilhadasEmCombosFalhos(dados, detalhes, falhas) {
    if (!(detalhes instanceof Map) || !detalhes.size || !Array.isArray(falhas) || !falhas.length) {
      return { dados, aplicados: 0 };
    }

    // Usa como referência a pizza hidratada com o maior conjunto de bordas.
    // No pedir.delivery, combos de pizza frequentemente reutilizam exatamente
    // a mesma etapa de borda da pizza principal, porém a segunda rota do Ionic
    // pode falhar ao abrir durante uma extração automática. Esse fallback só
    // atua em produtos cujo nome contém "combo" e somente quando eles ainda não
    // possuem um grupo de borda próprio vindo da API.
    const referencias = Array.from(detalhes.values())
      .filter((detalhe) => Array.isArray(detalhe?.bordas) && detalhe.bordas.length > 0)
      .sort((a, b) => b.bordas.length - a.bordas.length);
    const referencia = referencias[0];
    if (!referencia) return { dados, aplicados: 0 };

    const falhasSet = new Set(falhas.map(chaveNome));
    const saida = [];
    let categoriaAtual = '';
    let aplicados = 0;

    for (let i = 0; i < dados.length; i += 1) {
      const item = dados[i];
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') {
        categoriaAtual = chaveNome(item.nome);
        saida.push(item);
        continue;
      }

      if (categoriaAtual !== 'pizzas' || tipo !== 'produto') {
        saida.push(item);
        continue;
      }

      saida.push(item);
      const nome = chaveNome(item.nome);
      if (!falhasSet.has(nome) || !/\bcombo\b/.test(nome)) continue;

      let temBorda = false;
      let temSabores = false;
      for (let j = i + 1; j < dados.length; j += 1) {
        const proximoTipo = String(dados[j]?.tipo || '').toLowerCase();
        if (proximoTipo === 'produto' || proximoTipo === 'categoria') break;
        if (proximoTipo !== 'complemento') continue;
        const nomeGrupo = chaveNome(dados[j]?.nome || '');
        if (/borda|crust|recheio/.test(nomeGrupo)) temBorda = true;
        if (/sabor|flavor/.test(nomeGrupo)) temSabores = true;
      }

      // Só compartilha a borda quando o combo já possui sua própria estrutura
      // de sabores da API. Isso evita inventar uma pizza inteira a partir de
      // outro produto e mantém o fallback restrito ao dado confirmado.
      if (temBorda || !temSabores) continue;

      saida.push(objetoComplementoDom('Escolha a borda', 1, 1, 'Soma'));
      referencia.bordas.forEach((opcao) => saida.push(objetoOpcaoDom(opcao)));
      aplicados += 1;
    }

    return { dados: saida, aplicados };
  }


  function selecionarHintSaboresCombo(item, multipedidosHints) {
    const grupos = Array.isArray(multipedidosHints?.flavorGroups) ? multipedidosHints.flavorGroups : [];
    if (!grupos.length) return null;
    const codigo = chaveNome(item?.codigoPDV || '');

    const candidatos = grupos.map((group, index) => {
      const options = Array.isArray(group?.options) ? group.options : [];
      const validas = options.filter((option) => textoLimpo(option?.name || '')).map((option) => ({
        nome: textoLimpo(option?.name || ''),
        descricao: textoLimpo(option?.description || ''),
        valor: Number(option?.price || 0),
        codigoPDV: textoLimpo(option?.code || ''),
        imagem: textoLimpo(option?.image || '')
      }));
      const positivas = validas.filter((option) => Number.isFinite(option.valor) && option.valor > 0).length;
      const contexto = chaveNome(`${group?.name || ''} ${group?.context || ''}`);
      const tokens = new Set((group?.relationTokens || []).map((token) => chaveNome(token)));
      const relacaoDireta = Boolean(codigo && tokens.has(codigo));
      const marcadoCombo = /combo|promoc|promo/.test(contexto);
      const todosZerados = validas.length >= 2 && positivas === 0;

      let score = 0;
      if (relacaoDireta) score += 1000;
      if (marcadoCombo) score += 400;
      if (/salgad(?:os?)?\s*combo|combo.*salgad/.test(contexto)) score += 900;
      if (todosZerados) score += 250;
      if (validas.length >= 2 && validas.length <= 20) score += 80;
      if (/salgad/.test(contexto)) score += 20;
      score -= index * 0.001;

      return { group, options: validas, positivas, relacaoDireta, marcadoCombo, todosZerados, score };
    }).filter((entry) => (
      entry.options.length >= 2 &&
      entry.todosZerados &&
      (entry.relacaoDireta || entry.marcadoCombo)
    ));

    candidatos.sort((a, b) => b.score - a.score);
    return candidatos[0] || null;
  }

  function aplicarHintsSaboresEmCombosFalhos(dados, falhas, multipedidosHints) {
    if (!Array.isArray(falhas) || !falhas.length) return { dados, aplicados: [], semHint: [...(falhas || [])] };
    const falhasSet = new Set(falhas.map(chaveNome));
    const aplicados = [];
    const semHint = [];
    const saida = [];
    let categoriaAtual = '';

    for (let i = 0; i < dados.length; i += 1) {
      const item = dados[i];
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') {
        categoriaAtual = chaveNome(item.nome);
        saida.push(item);
        continue;
      }
      if (categoriaAtual !== 'pizzas' || tipo !== 'produto') {
        saida.push(item);
        continue;
      }

      const nome = chaveNome(item.nome);
      const alvo = falhasSet.has(nome) && /\bcombo\b/.test(nome);
      if (!alvo) {
        saida.push(item);
        continue;
      }

      // Captura o segmento do produto para não criar um segundo grupo de sabores
      // caso uma das fontes da API já tenha conseguido materializá-lo.
      const filhos = [];
      let j = i + 1;
      while (j < dados.length) {
        const proximoTipo = String(dados[j]?.tipo || '').toLowerCase();
        if (proximoTipo === 'produto' || proximoTipo === 'categoria') break;
        filhos.push(dados[j]);
        j += 1;
      }
      let quantidadeSaboresExistentes = 0;
      let dentroGrupoSabores = false;
      for (const row of filhos) {
        const rowTipo = String(row?.tipo || '').toLowerCase();
        if (rowTipo === 'complemento') {
          dentroGrupoSabores = /sabor|flavor/.test(chaveNome(row?.nome || ''));
          continue;
        }
        if (dentroGrupoSabores && rowTipo === 'opcao') quantidadeSaboresExistentes += 1;
      }

      const hint = selecionarHintSaboresCombo(item, multipedidosHints);
      if (hint) {
        // Em combos cuja hidratação ao vivo falhou, o hint Combo/Promo do payload
        // raiz é a fonte de segurança. Ele deve substituir inclusive um grupo
        // inline já existente quando esse grupo é parcial/errado (ex.: uma única
        // opção `sensada`), em vez de considerar que "já há sabores".
        const filhosSemSabores = [];
        let pulandoSabores = false;
        for (const row of filhos) {
          const rowTipo = String(row?.tipo || '').toLowerCase();
          if (rowTipo === 'complemento') {
            pulandoSabores = /sabor|flavor/.test(chaveNome(row?.nome || ''));
            if (pulandoSabores) continue;
          }
          if (pulandoSabores && rowTipo === 'opcao') continue;
          pulandoSabores = false;
          filhosSemSabores.push(row);
        }

        saida.push(item, ...filhosSemSabores);
        const maxHint = Number.parseInt(hint.group?.maxFlavors, 10);
        const maxSabores = Number.isFinite(maxHint) && maxHint > 0 ? maxHint : 2;
        saida.push(objetoComplementoDom('Escolha os sabores', 1, Math.max(1, maxSabores), 'Media'));
        hint.options.forEach((opcao) => saida.push(objetoOpcaoDom(opcao)));
        aplicados.push(item.nome);
      } else {
        saida.push(item, ...filhos);
        if (quantidadeSaboresExistentes >= 2) aplicados.push(item.nome);
        else semHint.push(item.nome);
      }

      i = j - 1;
    }

    return { dados: saida, aplicados, semHint };
  }

  async function enriquecerPizzasPeloDom(dados, multipedidosHints = null) {
    const nomes = [];
    let categoriaAtual = '';
    for (const item of dados) {
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') categoriaAtual = chaveNome(item.nome);
      else if (categoriaAtual === 'pizzas' && tipo === 'produto' && item?.nome) nomes.push(textoLimpo(item.nome));
    }
    if (!nomes.length || !categoriaPizzasDom()) return { dados, detalhes: 0, falhas: [] };

    const detalhes = new Map();
    const falhas = [];
    for (const nome of nomes) {
      try {
        const detalhe = await coletarDetalhePizzaPeloDom(nome);
        const completo = Boolean(detalhe?.sabores?.length) && (!detalhe?.temEtapaBorda || Boolean(detalhe?.bordas?.length));
        if (completo) detalhes.set(chaveNome(nome), detalhe);
        else falhas.push(nome);
      } catch (error) {
        console.warn(`Hermes MultiPedidos: falha ao hidratar pizza ${nome}`, error);
        falhas.push(nome);
        await voltarAoMenuMultipedidos();
      }
    }

    let dadosHidratados = aplicarDetalhesPizzasPeloDom(dados, detalhes);

    // Se a segunda rota do Ionic falhar, usa os hints compactos do payload raiz
    // para materializar PRIMEIRO os sabores zerados do combo. Depois disso o
    // fallback de bordas compartilhadas pode agir com segurança, porque o combo
    // já possui sua própria estrutura de sabores confirmada pela API.
    const fallbackSabores = aplicarHintsSaboresEmCombosFalhos(dadosHidratados, falhas, multipedidosHints);
    dadosHidratados = fallbackSabores.dados;
    const fallbackBordas = aplicarBordasCompartilhadasEmCombosFalhos(dadosHidratados, detalhes, falhas);
    dadosHidratados = fallbackBordas.dados;

    const resolvidas = new Set(fallbackSabores.aplicados.map(chaveNome));
    const falhasNaoResolvidas = falhas.filter((nome) => !resolvidas.has(chaveNome(nome)));

    return {
      dados: dadosHidratados,
      detalhes: detalhes.size,
      falhas: falhasNaoResolvidas,
      combosReconstruidosApi: fallbackSabores.aplicados.length,
      combosComBordaCompartilhada: fallbackBordas.aplicados
    };
  }

  function temPizzaNormalComSaboresPrecificados(dados) {
    let categoriaAtual = '';
    let produtoAtual = '';
    let grupoSabores = false;
    for (const item of dados || []) {
      const tipo = String(item?.tipo || '').toLowerCase();
      if (tipo === 'categoria') {
        categoriaAtual = chaveNome(item?.nome || '');
        produtoAtual = '';
        grupoSabores = false;
        continue;
      }
      if (categoriaAtual !== 'pizzas') continue;
      if (tipo === 'produto') {
        produtoAtual = chaveNome(item?.nome || '');
        grupoSabores = false;
        continue;
      }
      if (tipo === 'complemento') {
        grupoSabores = /sabor|flavor/.test(chaveNome(item?.nome || ''));
        continue;
      }
      if (tipo === 'opcao' && grupoSabores && !/\bcombo\b/.test(produtoAtual)) {
        const valor = numeroPreco(item?.valor);
        if (valor !== null && valor > 0) return true;
      }
    }
    return false;
  }

  async function extract() {
    const plataformaSelecionada = window.__CARDAPIO_MASTER_PLATFORM__ || "auto";
    const sourceUrl = window.location.href;

    const resposta = await enviarMensagem({
      type: "HERMES_EXTRACT_CATALOG",
      url: sourceUrl,
      platform: plataformaSelecionada
    });

    if (!resposta || resposta.ok !== true) {
      throw new Error(resposta?.error || "A API da plataforma não retornou um cardápio válido.");
    }

    if (!Array.isArray(resposta.rows) || resposta.rows.length === 0) {
      throw new Error("Nenhuma linha válida foi normalizada pela integração de API.");
    }

    let dadosBrutos = resposta.rows
      .filter((linha) => Array.isArray(linha) && linha.length > 0)
      .map(linhaParaObjeto);

    const avisosLocais = Array.isArray(resposta.warnings) ? [...resposta.warnings] : [];
    const ehMultipedidos = chaveNome(plataformaSelecionada) === 'multipedidos'
      || chaveNome(resposta.platform) === 'multipedidos'
      || /pedir\.delivery|multipedidos\.com\.br/i.test(sourceUrl);

    // O catálogo por API é a fonte principal, mas pizzas do pedir.delivery são
    // hidratadas sob demanda ao abrir o produto. Para essas pizzas, percorremos
    // apenas os cards da categoria Pizzas e reconstruímos bordas/sabores a partir
    // do DOM real. É muito mais rápido que o extrator legado produto-a-produto e
    // impede misturar a lista da pizza comum com o catálogo promocional do combo.
    if (ehMultipedidos) {
      const hidratacao = await enriquecerPizzasPeloDom(dadosBrutos, resposta.multipedidosHints);
      dadosBrutos = hidratacao.dados;
      if (hidratacao.detalhes > 0) {
        console.log(`Hermes MultiPedidos: ${hidratacao.detalhes} pizza(s) hidratada(s) pelo fluxo real da loja.`);
      }
      if (hidratacao.combosReconstruidosApi > 0) {
        console.log(`Hermes MultiPedidos: ${hidratacao.combosReconstruidosApi} combo(s) de pizza reconstruído(s) com sabores do payload raiz após falha da rota ao vivo.`);
      }
      if (hidratacao.combosComBordaCompartilhada > 0) {
        console.log(`Hermes MultiPedidos: ${hidratacao.combosComBordaCompartilhada} combo(s) recebeu/receberam bordas compartilhadas da pizza principal após falha da rota ao vivo.`);
      }
      if (hidratacao.falhas.length) {
        avisosLocais.push(`MultiPedidos: não foi possível hidratar completamente ${hidratacao.falhas.length} pizza(s): ${hidratacao.falhas.join(', ')}. O Hermes preservou os dados da API e aplicou fallbacks seguros quando disponíveis.`);
      }

      // O normalizador da API roda antes da hidratação ao vivo. Por isso ele
      // pode registrar que todos os sabores estavam zerados mesmo quando a
      // Pizza Grande foi corrigida depois com preços reais. Remove somente esse
      // diagnóstico obsoleto quando já existe uma pizza NÃO-combo com sabores
      // precificados no resultado final. Combos de preço fechado podem e devem
      // manter sabores em R$ 0,00 sem gerar alerta.
      if (temPizzaNormalComSaboresPrecificados(dadosBrutos)) {
        for (let i = avisosLocais.length - 1; i >= 0; i -= 1) {
          if (/sabores de pizza.*todos ficaram com valor 0,00/i.test(String(avisosLocais[i] || ''))) {
            avisosLocais.splice(i, 1);
          }
        }
      }
    }

    // O app frequentemente já tem miniaturas e estado de estoque renderizados
    // mesmo quando a API usa campos diferentes. Aplica as guardas somente depois
    // de voltar ao menu, para não confundir a tela interna da pizza com o catálogo.
    dadosBrutos = completarImagensPeloDom(dadosBrutos);
    if (ehMultipedidos) {
      dadosBrutos = aplicarGuardaProdutosPeloDom(dadosBrutos);
      dadosBrutos = aplicarRegraPizzaPeloDom(dadosBrutos);
    }

    // Normaliza entidades HTML também nas linhas que vieram diretamente da API
    // (não só nas opções hidratadas pelo DOM). Ex.: "Chocolate c/ M&amp;M".
    dadosBrutos = dadosBrutos.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const limpo = { ...item };
      for (const campo of CAMPOS) {
        if (typeof limpo[campo] === 'string') limpo[campo] = textoLimpo(limpo[campo]);
      }
      return limpo;
    });

    const plataformaArquivo = String(resposta.platform || plataformaSelecionada || "api")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .toLowerCase();

    const slugArquivo = String(resposta.slug || "catalogo")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();

    if (avisosLocais.length > 0) {
      console.warn("Hermes: avisos da integração por API", avisosLocais);
    }

    return {
      nomeArquivo: `catalogo_${plataformaArquivo}_${slugArquivo || "loja"}`,
      dadosBrutos,
      resumo: resposta.summary || {},
      avisos: avisosLocais
    };
  }

  window.CardapioExt.Scrapers.whatsmenu = { extract };
  window.CardapioExt.Scrapers.multipedidos = { extract };
})();
