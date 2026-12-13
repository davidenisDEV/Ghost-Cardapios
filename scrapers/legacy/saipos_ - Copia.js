(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;

  const normalizarTexto = txt =>
    Utils.limparSeguro(txt)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const extrairPreco = elemento => {
    if (!elemento) return "0,00";
    const texto = elemento.innerText || "0,00";
    if (texto.toLowerCase().includes("grátis")) return "0,00";
    return texto.replace("+", "").replace("R$", "").replace(/\s/g, "").trim();
  };

  const pegarTexto = (base, seletores) => {
    for (const seletor of seletores) {
      const el = base.querySelector(seletor);
      const txt = Utils.limparSeguro(el?.innerText || el?.textContent || "");
      if (txt) return txt;
    }
    return "";
  };

  const fecharModal = async () => {
    const modal = document.querySelector(".modal-item-details");
    const btnFechar =
      modal?.querySelector(".btn-close") ||
      modal?.querySelector('[aria-label="Close"]') ||
      modal?.querySelector('[data-bs-dismiss="modal"]') ||
      document.querySelector(".modal-close");

    if (btnFechar) btnFechar.click();
    else window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    await Utils.sleep(1000);
  };

  async function extract() {
    console.log("🚀 Iniciando Extração Saipos modular");

    const dadosBrutos = [];
    const todosElementos = document.querySelectorAll(".category-title, .item-content");

    if (!todosElementos.length) {
      throw new Error("Cardápio Saipos não detectado. Tente fazer scroll antes de iniciar.");
    }

    let categoriaAtual = "Geral";
    let categoriaAtualNormalizada = "geral";
    let categoriaJaAdicionada = false;
    let pulandoCategoria = false;

    const categoriasCapturadas = new Set();
    const produtosCapturados = new Set();

    for (const elemento of todosElementos) {
      if (elemento.classList.contains("category-title")) {
        categoriaAtual = Utils.limparSeguro(elemento.innerText) || "Geral";
        categoriaAtualNormalizada = normalizarTexto(categoriaAtual) || "geral";
        categoriaJaAdicionada = false;

        if (categoriasCapturadas.has(categoriaAtualNormalizada)) {
          pulandoCategoria = true;
          continue;
        }

        pulandoCategoria = false;
        categoriasCapturadas.add(categoriaAtualNormalizada);

        dadosBrutos.push({
          tipo: "Categoria",
          nome: categoriaAtual
        });

        categoriaJaAdicionada = true;
        continue;
      }

      if (pulandoCategoria) continue;

      const card = elemento;

      try {
        card.scrollIntoView({ block: "center" });
        await Utils.sleep(500);

        card.click();
        await Utils.sleep(1500);

        const modal = document.querySelector(".modal-item-details");
        if (!modal) continue;

        const nomeProd = pegarTexto(modal, [
          ".title",
          "[data-qa='item-details-title']",
          "h1",
          "h2"
        ]);

        const descProd = pegarTexto(modal, [
          '[data-qa="item-details-desc"]',
          "p[data-qa='item-details-desc']",
          ".description",
          "p.description"
        ]);

        const precoProd = extrairPreco(
          modal.querySelector(".price") ||
          modal.querySelector("[data-qa='item-details-price']")
        );

        const imgProd =
          modal.querySelector(".main-image")?.src ||
          modal.querySelector("img.main-image")?.src ||
          modal.querySelector("img")?.src ||
          "";

        const chaveProduto = `${categoriaAtualNormalizada}||${normalizarTexto(nomeProd)}`;

        if (produtosCapturados.has(chaveProduto)) {
          pulandoCategoria = true;
          await fecharModal();
          continue;
        }

        produtosCapturados.add(chaveProduto);

        if (!categoriaJaAdicionada) {
          dadosBrutos.push({
            tipo: "Categoria",
            nome: categoriaAtual
          });

          categoriaJaAdicionada = true;
        }

        dadosBrutos.push({
          tipo: "Produto",
          nome: nomeProd,
          descricao: descProd,
          valor: precoProd,
          imagem: imgProd
        });

        modal.querySelectorAll(".content-item").forEach(grupo => {
          const tituloComp = pegarTexto(grupo, [
            ".fw-medium",
            ".content-title",
            ".title",
            "h3",
            "h4"
          ]);

          if (!tituloComp) return;

          const ehObrigatorio = !!grupo
            .querySelector(".tag-required")
            ?.innerText
            ?.toLowerCase()
            .includes("obrigatório");

          const qtdeMin = ehObrigatorio ? "1" : "0";

          const qtdeTexto =
            grupo.querySelector(".tag:not(.tag-required)")?.innerText ||
            "0 / 1";

          const qtdeMax = qtdeTexto.split("/")[1]?.trim() || "1";

          let tipoComplemento = "Mais de uma opcao sem repeticao";

          if (grupo.querySelector('input[type="radio"]') || qtdeMax === "1") {
            tipoComplemento = "Apenas uma opcao";
          } else if (grupo.querySelector(".quantity")) {
            tipoComplemento = "Mais de uma opcao com repeticao";
          }

          dadosBrutos.push({
            tipo: "Complemento",
            nome: tituloComp,
            tipoComplemento,
            qtdeMinima: qtdeMin,
            qtdeMaxima: qtdeMax
          });

          grupo.querySelectorAll(".filter-list li").forEach(op => {
            const nomeOp = pegarTexto(op, [
              ".product-name",
              "[data-qa='product-name']",
              ".name"
            ]);

            if (!nomeOp) return;

            const descOp = pegarTexto(op, [
              ".product-description",
              "p.product-description",
              "[data-qa='product-description']",
              ".description"
            ]);

            dadosBrutos.push({
              tipo: "Opcao",
              nome: nomeOp,
              descricao: descOp,
              valor: extrairPreco(
                op.querySelector(".product-price") ||
                op.querySelector("[data-qa='product-price']")
              ),
              imagem:
                op.querySelector(".product-image")?.src ||
                op.querySelector("img.product-image")?.src ||
                op.querySelector("img")?.src ||
                ""
            });
          });
        });

        await fecharModal();
      } catch (err) {
        console.error("⚠️ Erro ao processar item Saipos", err);
        await fecharModal();
      }
    }

    return {
      nomeArquivo: `extração_saipos_${Date.now()}`,
      dadosBrutos
    };
  }

  window.CardapioExt.Scrapers.saipos = { extract };
})();