(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};
  const Utils = window.CardapioExt.Utils;

  const extrairQuantidades = (elementoGrupo) => {
    let min = "0", max = "1";
    const obrigatorioTag = elementoGrupo.querySelector(".choice-required");
    if (obrigatorioTag && obrigatorioTag.innerText.toUpperCase().includes("OBRIGATÓRIO")) min = "1";

    const fraseElem = elementoGrupo.parentElement?.querySelector(".text-medium-gray");
    if (fraseElem) {
      const txt = fraseElem.innerText.toLowerCase();
      const matchMax = txt.match(/(?:até|máx\.)\s*(\d+)/) || txt.match(/de\s*(\d+)/);
      if (matchMax) max = matchMax[1];
      const matchMin = txt.match(/pelo menos\s*(\d+)/);
      if (matchMin) min = matchMin[1];
    }
    return { min, max };
  };

  async function extract() {
    const TEMPO_ABRIR = 3500;
    const TEMPO_FECHAR = 1500;
    const dadosBrutos = [];

    console.log("🛠️ Iniciando Yooga modular");

    const elementosPagina = document.querySelectorAll(".category-name h3, .store-item");
    if (!elementosPagina.length) throw new Error("Cardápio Yooga não detectado.");

    for (let index = 0; index < elementosPagina.length; index++) {
      const el = elementosPagina[index];

      try {
        if (el.tagName === "H3" || el.classList.contains("category-name")) {
          dadosBrutos.push({ tipo: "Categoria", nome: Utils.limparSeguro(el.innerText) });
          continue;
        }

        if (!el.classList.contains("store-item")) continue;

        const nomeProd = Utils.limparSeguro(el.querySelector(".store-item-name")?.innerText || "Produto");
        const descProd = Utils.limparSeguro(el.querySelector(".store-item-description")?.innerText || "");
        const imgProd = el.querySelector("img.store-item-img")?.currentSrc || el.querySelector("img.store-item-img")?.src || "";

        const precoElem = el.querySelector(".store-item-price");
        let valorVenda = "0,00", valorPromocional = "";
        if (precoElem) {
          const clone = precoElem.cloneNode(true);
          const small = clone.querySelector("small");
          if (small) {
            valorPromocional = Utils.limparSeguro(clone.innerText.replace(small.innerText, "").replace("R$", ""));
            valorVenda = Utils.limparSeguro(small.innerText.replace("R$", ""));
          } else {
            valorVenda = Utils.limparSeguro(clone.innerText.replace("R$", ""));
          }
        }

        dadosBrutos.push({ tipo: "Produto", nome: nomeProd, descricao: descProd, valor: valorVenda, valorPromocional, imagem: imgProd });

        el.scrollIntoView({ block: "center", behavior: "smooth" });
        await Utils.sleep(800);
        el.click();
        await Utils.sleep(TEMPO_ABRIR);

        const modal = document.querySelector("ion-modal app-add-item");
        if (modal) {
          modal.querySelectorAll(".choice-header, .option-name-wrapper").forEach(item => {
            if (item.classList.contains("choice-header")) {
              const tituloComp = Utils.limparSeguro(item.querySelector(".d-inline-block")?.innerText || "Complemento");
              const qtds = extrairQuantidades(item);
              const tipoComplemento = parseInt(qtds.max, 10) > 1 ? "Mais de uma opcao com repeticao" : "Apenas uma opcao";
              dadosBrutos.push({ tipo: "Complemento", nome: tituloComp, tipoComplemento, qtdeMinima: qtds.min, qtdeMaxima: qtds.max, calculoComplementos: "Mais cara" });
            } else if (item.classList.contains("option-name-wrapper")) {
              const nomeOp = Utils.limparSeguro(item.querySelector(".option-name")?.innerText);
              if (!nomeOp) return;
              dadosBrutos.push({
                tipo: "Opcao",
                nome: nomeOp,
                descricao: Utils.limparSeguro(item.querySelector(".item-description")?.innerText),
                valor: Utils.limparSeguro(item.querySelector(".option-price")?.innerText.replace("R$", "")) || "0,00",
                imagem: item.querySelector(".option-img")?.src || ""
              });
            }
          });
        }

        const btnFechar = document.querySelector('ion-back-button, button.modal-close, .header-action-left button, [click*="dismiss"]');
        if (btnFechar) btnFechar.click(); else window.history.back();
        await Utils.sleep(TEMPO_FECHAR);
      } catch (err) {
        console.error(`❌ Erro no item Yooga ${index}`, err);
        window.history.back();
        await Utils.sleep(2000);
      }
    }

    return { nomeArquivo: "extração_yooga_estavel", dadosBrutos };
  }

  window.CardapioExt.Scrapers.yooga = { extract };
})();
