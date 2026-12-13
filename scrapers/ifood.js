(function () {
  window.CardapioExt = window.CardapioExt || {};
  const Utils = window.CardapioExt.Utils;

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  function melhorarUrlImagem(url) {
    if (!url) return "";

    let novaUrl = String(url).split("?")[0];
    novaUrl = novaUrl.replace(/w_\d+/g, "w_1000");
    novaUrl = novaUrl.replace(/h_\d+/g, "h_1000");
    novaUrl = novaUrl.replace(/c_fill/g, "c_limit");

    return novaUrl;
  }

  async function esperarImagemProduto(modal) {
    let imgElement = null;

    for (let tentativa = 0; tentativa < 15; tentativa++) {
      imgElement =
        modal.querySelector(".dish-content__img-container img.dish-content__img") ||
        modal.querySelector(".dish-content__img-container img") ||
        modal.querySelector("img.dish-content__img");

      if (imgElement?.src && !imgElement.src.includes("placeholder")) {
        return imgElement;
      }

      await sleep(300);
    }

    return imgElement;
  }

  async function rolarAteFinal() {
    console.log("🔽 Rolando página até o final para carregar todos os produtos...");

    let alturaAnterior = 0;
    let tentativasParadas = 0;

    while (tentativasParadas < 3) {
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1300);

      const novaAltura = document.body.scrollHeight;

      if (novaAltura === alturaAnterior) {
        tentativasParadas++;
      } else {
        tentativasParadas = 0;
        alturaAnterior = novaAltura;
      }
    }

    window.scrollTo(0, 0);
    await sleep(1000);

    console.log("✅ Página carregada totalmente");
  }

  function pegarPrecoDeElemento(el) {
    if (!el) return "";

    const match = String(el.innerText || "").match(/R\$\s?(\d+,\d{2})/);
    return match ? match[1] : "";
  }

  function precoParaCentavos(valor) {
    const texto = String(valor || "0")
      .replace(/R\$/gi, "")
      .replace(/\./g, "")
      .replace(/,/g, ".")
      .replace(/[^0-9.-]/g, "");

    const numero = Number.parseFloat(texto);
    return Number.isFinite(numero) ? Math.round(numero * 100) : 0;
  }

  function centavosParaPreco(centavos) {
    const valor = Math.max(0, Number.parseInt(centavos, 10) || 0);
    return (valor / 100).toFixed(2).replace(".", ",");
  }

  function extrairPrecoAPartirDe(texto) {
    const match = String(texto || "").match(/a\s+partir\s+de(?:\s*:)?\s*R\$\s?(\d+(?:\.\d{3})*,\d{2})/i);
    return match ? match[1] : "";
  }

  function nomeIndicaFracao(nome, divisor) {
    const texto = String(nome || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    const fracao = new RegExp(`(^|\\s)1\\s*\\/\\s*${divisor}(?=\\s|$|[^0-9])`, "i");
    if (fracao.test(texto)) return true;

    if (divisor === 2) {
      return /(^|\s)(meia|meio|metade)(?=\s|$|[^a-z0-9])/i.test(texto);
    }

    return false;
  }

  function deveExpandirPrecosFracionados({
    ehAPartirDe,
    valorAPartirDeCard,
    min,
    max,
    opcoes
  }) {
    if (!ehAPartirDe) return false;

    const minimo = Number.parseInt(min, 10);
    const maximo = Number.parseInt(max, 10);

    if (!Number.isFinite(minimo) || !Number.isFinite(maximo)) return false;
    if (minimo !== maximo || minimo < 2 || minimo > 4) return false;

    const divisor = minimo;
    const precosPositivos = (opcoes || [])
      .map(opcao => precoParaCentavos(opcao.valor))
      .filter(valor => valor > 0);

    if (!precosPositivos.length) return false;

    const opcoesComFracao = (opcoes || []).filter(opcao =>
      nomeIndicaFracao(opcao.nome, divisor)
    );

    // Guard conservador: só transforma grupos em que a maioria das opções
    // deixa explícito que cada item representa uma fração (ex.: "1/2 Mussarela").
    if (opcoesComFracao.length < Math.ceil((opcoes || []).length * 0.6)) {
      return false;
    }

    const precoInicial = precoParaCentavos(valorAPartirDeCard);
    if (precoInicial <= 0) return false;

    const menorOpcao = Math.min(...precosPositivos);
    const tolerancia = 2;

    // No iFood, pizzas metade/metade podem expor cada sabor como metade do
    // preço inteiro. Valida a relação antes de multiplicar para não alterar
    // adicionais comuns que também permitem múltiplas escolhas.
    return Math.abs((menorOpcao * divisor) - precoInicial) <= tolerancia;
  }

  function grupoObrigatorioDefinePrecoAPartirDe({
    ehAPartirDe,
    valorAPartirDeCard,
    min,
    max,
    opcoes
  }) {
    if (!ehAPartirDe) return false;

    const minimo = Number.parseInt(min, 10);
    const maximo = Number.parseInt(max, 10);

    // Guard conservador: para seletores de preço total (ex.: tamanho),
    // só considera grupos obrigatórios de escolha única.
    if (minimo !== 1 || maximo !== 1) return false;

    const lista = Array.isArray(opcoes) ? opcoes : [];

    // Um único adicional obrigatório não prova que o preço-base vem dele.
    // Ex.: produto R$ 139 + complemento obrigatório R$ 59.
    if (lista.length < 2) return false;

    const precos = lista.map(opcao => precoParaCentavos(opcao.valor));

    // Em um seletor que define o preço total, todas as opções devem trazer
    // preço explícito e positivo. Isso evita confundir adicionais comuns.
    if (precos.some(valor => valor <= 0)) return false;

    const precoInicial = precoParaCentavos(valorAPartirDeCard);
    if (precoInicial <= 0) return false;

    const menorOpcao = Math.min(...precos);
    const tolerancia = 2;

    // O "a partir de" precisa coincidir com a opção mais barata do grupo.
    return Math.abs(menorOpcao - precoInicial) <= tolerancia;
  }

  function grupoVarianteDefinePrecoAPartirDe({ ehAPartirDe, titulo, min, max, opcoes }) {
    if (!ehAPartirDe || Number(min) !== 1 || Number(max) !== 1) return false;
    const lista = Array.isArray(opcoes) ? opcoes : [];
    if (lista.length < 2 || lista.some(opcao => precoParaCentavos(opcao.valor) <= 0)) return false;
    const nome = String(titulo || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    // Só variantes com preço próprio, não grupos de adicionais obrigatórios.
    return /\b(sabor|sabores|tamanho|tamanhos|volume|litros?|ml|versao|modelo|tipo de sorvete)\b/.test(nome) &&
      !/\b(adiciona|acompanhamento|extra|borda|cobertura|calda|complemento|deixar ainda|increment)\b/.test(nome);
  }

  function extrairPrecoCard(card) {
    let valorOriginalCard = "0,00";
    let valorPromocionalCard = "";

    const textoCardOriginal = card.innerText || "";
    const textoCardTotal = textoCardOriginal.toLowerCase();
    const ehAPartirDe = textoCardTotal.includes("a partir de");
    const valorAPartirDeCard = ehAPartirDe
      ? (extrairPrecoAPartirDe(textoCardOriginal) || pegarPrecoDeElemento(card))
      : "";

    if (ehAPartirDe) {
      // Alpha 0.8.87: preserva o valor exibido como candidato.
      // O produto só será zerado depois que os complementos provarem
      // que esse preço realmente é definido por um grupo obrigatório.
      valorOriginalCard = valorAPartirDeCard || "0,00";

      return {
        valorOriginalCard,
        valorPromocionalCard,
        ehAPartirDe,
        valorAPartirDeCard
      };
    }

    const originalElCard = card.querySelector(
      ".dish-card__price--original, .dish-price__original"
    );

    const discountElCard = card.querySelector(
      ".dish-card__price--discount, .dish-price__discount"
    );

    const priceContainer = card.querySelector(
      ".dish-card__price, .dish-price"
    );

    if (originalElCard && discountElCard) {
      valorOriginalCard = pegarPrecoDeElemento(originalElCard) || "0,00";

      const descontoClone = discountElCard.cloneNode(true);

      const originalDentro = descontoClone.querySelector(
        ".dish-card__price--original, .dish-price__original"
      );

      if (originalDentro) originalDentro.remove();

      valorPromocionalCard =
        String(descontoClone.innerText || "").match(/R\$\s?(\d+,\d{2})/)?.[1] || "";
    } else {
      const textoPreco = priceContainer?.innerText || card.innerText || "";
      const matchPreco = textoPreco.match(/R\$\s?(\d+,\d{2})/);

      valorOriginalCard = matchPreco ? matchPreco[1] : "0,00";
    }

    return {
      valorOriginalCard,
      valorPromocionalCard,
      ehAPartirDe,
      valorAPartirDeCard
    };
  }

  function extrairPrecoModal(
    modal,
    precoCardOriginal,
    precoCardPromocional,
    ehAPartirDe = false
  ) {
    let valorOriginal = precoCardOriginal || "0,00";
    let valorPromocional = precoCardPromocional || "";

    // Alpha 0.8.87: "a partir de" sozinho não basta para zerar o produto.
    // Mantém o valor do card como candidato e deixa a validação dos
    // complementos decidir se o preço-base deve virar R$ 0,00.
    if (ehAPartirDe) {
      return {
        valorOriginal: precoCardOriginal || "0,00",
        valorPromocional: ""
      };
    }

    const originalElModal = modal.querySelector(".dish-price__original");
    const discountElModal = modal.querySelector(".dish-price__discount");

    if (originalElModal && discountElModal) {
      valorOriginal = pegarPrecoDeElemento(originalElModal) || valorOriginal;

      const descontoClone = discountElModal.cloneNode(true);
      const originalDentro = descontoClone.querySelector(".dish-price__original");

      if (originalDentro) originalDentro.remove();

      valorPromocional =
        String(descontoClone.innerText || "").match(/R\$\s?(\d+,\d{2})/)?.[1] ||
        valorPromocional;
    } else {
      const precoNormalModal =
        modal.querySelector(".dish-price") ||
        modal.querySelector("[data-test-id='dish-content-price']");

      const precoModal = pegarPrecoDeElemento(precoNormalModal);

      if (precoModal) {
        valorOriginal = precoModal;
      }
    }

    return {
      valorOriginal,
      valorPromocional
    };
  }

  async function extrairDadosIFood() {
    const nomeLojaRaw =
      document.querySelector(".merchant-info__title")?.innerText.trim() ||
      "cardapio_extraido";

    const nomeArquivo = nomeLojaRaw
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/\s+/g, "_");

    console.log(`🚀 Iniciando extração: ${nomeLojaRaw}`);

    await rolarAteFinal();

    const dadosBrutos = [];
    const grupos = document.querySelectorAll(".restaurant-menu-group");

    for (const grupo of grupos) {
      const nomeCategoria = Utils.limparSeguro(
        grupo.querySelector(".restaurant-menu-group__title")?.innerText || "Geral"
      );

      dadosBrutos.push({
        tipo: "Categoria",
        nome: nomeCategoria
      });

      const cards = grupo.querySelectorAll(".dish-card");

      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];

        const textoBrutoCard = Utils.limparSeguro(
          card.querySelector(".dish-card__description")?.innerText || "Produto"
        );

        const {
          nome: nomeNoCard,
          descricao: descricaoCard
        } = Utils.separarNomeDescricao(textoBrutoCard);

        const {
          valorOriginalCard,
          valorPromocionalCard,
          ehAPartirDe,
          valorAPartirDeCard
        } = extrairPrecoCard(card);

        try {
          card.scrollIntoView({ behavior: "smooth", block: "center" });
          await sleep(1000);
          card.click();

          let modal = null;

          for (let tentativa = 0; tentativa < 12; tentativa++) {
            modal = document.querySelector(
              ".ReactModal__Content, .dish-modal, [role='dialog']"
            );

            if (modal) break;
            await sleep(600);
          }

          if (modal) {
            // ⏳ aguarda 3 segundos após abrir o modal
            await sleep(3000);

            modal.scrollTo(0, 300);
            await sleep(800);

            modal.scrollTo(0, 0);
            await sleep(1200);

            const nomeModal = Utils.limparSeguro(
              modal.querySelector(".nav-header__title")?.innerText || ""
            );

            const nomeProdutoFinal = nomeModal || nomeNoCard || "Produto";

            const imgElement = await esperarImagemProduto(modal);

            const imgPrincipal =
              imgElement?.src ? melhorarUrlImagem(imgElement.src) : "-";

            let descRaw =
              modal.querySelector(
                ".dish-content__container.dish-content__details, .dish-modal__details"
              )?.innerText || "";

            let descricaoModal = Utils.limparSeguro(
              descRaw.split(/\s?\+?\s?R\$/i)[0]
            );

            let descricaoFinal = descricaoModal || descricaoCard || "";

            const {
              valorOriginal,
              valorPromocional
            } = extrairPrecoModal(
              modal,
              valorOriginalCard,
              valorPromocionalCard,
              ehAPartirDe
            );

            const produtoAtual = {
              tipo: "Produto",
              nome: nomeProdutoFinal,
              descricao: descricaoFinal,
              valor: valorOriginal,
              valorPromocional: valorPromocional,
              imagem: imgPrincipal
            };

            dadosBrutos.push(produtoAtual);

            // Só será ativado quando algum grupo obrigatório comprovar
            // matematicamente que ele é responsável pelo preço "a partir de".
            let deveZerarProdutoAPartirDe = false;
            const gruposParaConferenciaPreco = [];

            const secoes = modal.querySelectorAll(".garnish-choices__list");

            secoes.forEach(secao => {
              const tituloElemento = secao.querySelector(".garnish-choices__title");
              if (!tituloElemento) return;

              const tituloComp = Utils.limparSeguro(
                tituloElemento.innerText.split("\n")[0]
              );

              const textoInstrucao =
                secao.querySelector(".garnish-choices__title-desc")?.innerText.toLowerCase() || "";

              const tags =
                secao.querySelector(".garnish-choices__tags")?.innerText.toUpperCase() || "";

              let min = "0";
              let max = "1";

              const numeroNoTexto = textoInstrucao.match(/(\d+)/);
              const valorExtraido = numeroNoTexto ? numeroNoTexto[0] : "1";

              if (textoInstrucao.includes("escolha")) {
                if (textoInstrucao.includes("até")) {
                  min = "0";
                  max = valorExtraido;
                } else {
                  min = valorExtraido;
                  max = valorExtraido;
                }
              } else {
                min = tags.includes("OBRIGATÓRIO") ? "1" : "0";

                const numeroTag = tags.match(/(\d+)/);
                max = numeroTag ? numeroTag[0] : valorExtraido;
              }

              let tipoComplemento =
                parseInt(max, 10) > 1
                  ? (
                      textoInstrucao.includes("repetir")
                        ? "Mais de uma opcao com repeticao"
                        : "Mais de uma opcao sem repeticao"
                    )
                  : "Apenas uma opcao";

              const itensOpcao = secao.querySelectorAll(
                ".garnish-choices__option, .garnish-choices__content"
              );

              const opcoesSecao = [];

              itensOpcao.forEach(op => {
                const nomeElemento = op.querySelector(
                  ".garnish-choices__option-desc, .garnish-choices__option-name"
                );

                let nomeOp = Utils.pegarTextoSemFilhos(nomeElemento);

                let descOp = Utils.limparSeguro(
                  op.querySelector(".garnish-choices__option-details")?.innerText || ""
                );

                if (nomeOp.includes("R$")) {
                  nomeOp = nomeOp.split("R$")[0].trim();
                }

                nomeOp = nomeOp.replace(/[+\-:\s]+$/, "").trim();

                const precoOpMatch = op.innerText.match(/R\$\s?(\d+,\d{2})/);
                const precoOp = precoOpMatch ? precoOpMatch[1] : "0,00";

                const imgOp = melhorarUrlImagem(
                  op.querySelector("img")?.src || ""
                );

                if (nomeOp && nomeOp !== tituloComp) {
                  opcoesSecao.push({
                    tipo: "Opcao",
                    nome: nomeOp,
                    descricao: descOp,
                    valor: precoOp,
                    imagem: imgOp
                  });
                }
              });

              // 0.8.315: "A partir de" não significa que um grupo de
              // sabores/variantes substitua o preço-base. Valores de opções
              // podem ser apenas adicionais (ex.: sushi +R$ 5,50).
              // Guardamos os mínimos obrigatórios e só zeramos quando a soma
              // dos preços das escolhas obrigatórias reproduz o preço da vitrine.
              const minimoGrupo = Number.parseInt(min, 10) || 0;
              const precosGrupo = opcoesSecao.map(opcao => precoParaCentavos(opcao.valor));
              // iFood cobra os adicionais de cada escolha nos grupos de múltipla
              // seleção (ex.: dois sabores de R$ 1,99 somam R$ 3,98).
              // O modo exportado deve reproduzir a mesma conta do mínimo.
              const modoCalculoGrupo = "Soma";
              if (minimoGrupo > 0 && precosGrupo.length < minimoGrupo) {
                gruposParaConferenciaPreco.push({ titulo: tituloComp, minimo: minimoGrupo, menorCusto: 0, incompleto: true });
              }
              if (minimoGrupo > 0 && precosGrupo.length >= minimoGrupo) {
                const ordenados = [...precosGrupo].sort((a, b) => a - b);
                const menorCusto = tipoComplemento.includes("com repeticao")
                  ? ordenados[0] * minimoGrupo
                  : ordenados.slice(0, minimoGrupo).reduce((a, b) => a + b, 0);
                gruposParaConferenciaPreco.push({
                  titulo: tituloComp,
                  minimo: minimoGrupo,
                  menorCusto,
                  modoCalculo: modoCalculoGrupo
                });
              }

              dadosBrutos.push({
                tipo: "Complemento",
                nome: tituloComp,
                tipoComplemento: tipoComplemento,
                qtdeMinima: min,
                qtdeMaxima: max,
                calculoComplementos: modoCalculoGrupo
              });

              opcoesSecao.forEach(opcao => dadosBrutos.push(opcao));
            });

            if (ehAPartirDe) {
              const precoInicialCentavos = precoParaCentavos(valorAPartirDeCard);
              const somaMinimos = gruposParaConferenciaPreco.reduce(
                (soma, grupo) => soma + grupo.menorCusto, 0
              );
              // O preço "a partir de" já inclui as opções obrigatórias mais
              // baratas. Exportar o mesmo valor como base duplicaria a cobrança.
              // Somente subtrair quando o preço monetário da vitrine foi lido
              // com segurança e existem opções suficientes para todos os grupos.
              if (precoInicialCentavos > 0 && somaMinimos > 0 &&
                  somaMinimos <= precoInicialCentavos &&
                  !gruposParaConferenciaPreco.some(grupo => grupo.incompleto)) {
                const baseCentavos = precoInicialCentavos - somaMinimos;
                produtoAtual.valor = centavosParaPreco(baseCentavos);
                produtoAtual.valorPromocional = "";
                console.log(
                  `[Hermes iFood] "${nomeProdutoFinal}": vitrine R$ ` +
                  `${centavosParaPreco(precoInicialCentavos)}, mínimos obrigatórios ` +
                  `R$ ${centavosParaPreco(somaMinimos)}, base R$ ` +
                  `${produtoAtual.valor}.`
                );
              } else {
                console.warn(
                  `[Hermes iFood] "${nomeProdutoFinal}": não foi possível ` +
                  `conciliar mínimos obrigatórios (R$ ${centavosParaPreco(somaMinimos)}) ` +
                  `com preço da vitrine (R$ ${centavosParaPreco(precoInicialCentavos)}); ` +
                  `preço original preservado para revisão.`
                );
              }
            }

            const btnFechar = modal.querySelector(
              ".nav-header__right-button, .dish-modal__header-back-button, .ReactModal__Close"
            );

            if (btnFechar) {
              btnFechar.click();
              await sleep(1200);
            } else {
              window.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape" })
              );
              await sleep(1200);
            }
          }
        } catch (err) {
          console.error("Erro ao processar produto:", nomeNoCard, err);

          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape" })
          );

          await sleep(2000);
        }
      }
    }

    return {
      nomeArquivo,
      dadosBrutos
    };
  }

  window.CardapioExt.ScraperIFood = {
    extrairDadosIFood
  };
})();