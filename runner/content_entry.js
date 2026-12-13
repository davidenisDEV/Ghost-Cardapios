(function () {
  (async function () {
  const enviarStatus = (type, payload = {}) => {
    try {
      chrome.runtime.sendMessage({ from: "HERMES_UNIVERSAL_EXTRACTOR", type, ...payload });
    } catch (e) {
      console.log("Hermes: não consegui enviar status ao popup", e);
    }
  };

  if (window.__cardapioMasterRodando__) {
    console.log("Hermes: extração já está em andamento nesta aba.");
    return;
  }

  window.__cardapioMasterRodando__ = true;

  try {
    const app = window.CardapioExt || {};
    const Utils = app.Utils;
    const plataforma = window.__CARDAPIO_MASTER_PLATFORM__ || "auto";

    if (window.__CARDAPIO_STOP__) {
      enviarStatus("stopped");
      return;
    }

    // Gomanda costuma usar uma página-wrapper com iframe. Quando o Hermes é
    // injetado em todos os frames, somente o frame que contém o catálogo deve
    // materializar o CSV; o wrapper externo encerra silenciosamente.
    if (plataforma === "gomanda" && window.top === window && document.querySelector('iframe[src*="index.html"], iframe[name="iframe"]')) {
      console.log("Hermes Gomanda: wrapper externo ignorado; extração seguirá no iframe do cardápio.");
      return;
    }

    if (!Utils || typeof Utils.processarDadosEGerarPlanilha !== "function") {
      throw new Error("O arquivo central core/planilha_unica.js não foi carregado.");
    }

    let resultado;

    if (plataforma === "ifood") {
      if (!app.ScraperIFood || typeof app.ScraperIFood.extrairDadosIFood !== "function") {
        throw new Error("Scraper do iFood não carregou.");
      }
      resultado = await app.ScraperIFood.extrairDadosIFood();
    } else {
      const scraper = app.Scrapers && app.Scrapers[plataforma];
      if (!scraper || typeof scraper.extract !== "function") {
        throw new Error(`Scraper não encontrado: ${plataforma}`);
      }
      resultado = await scraper.extract();
    }

    if (window.__CARDAPIO_STOP__) {
      enviarStatus("stopped");
      return;
    }

    const nomeArquivo = resultado?.nomeArquivo || "cardapio_extraido";
    let dados = Array.isArray(resultado?.dadosBrutos) ? resultado.dadosBrutos : [];

    if (!dados.length) {
      enviarStatus("empty");
      console.log("Hermes: nenhum produto encontrado; extração encerrada sem gerar CSV.");
      return;
    }

    const uploadMarcado = Boolean(document.getElementById("__cardapio_master_upload_imgs__"));
    const ehWhatsApp = plataforma === "whatsapp";
    const ehSJInformatica = plataforma === "sjinformatica";
    const ehGoomer = plataforma === "goomer";
    const ehMaisDelivery = plataforma === "maisdelivery";
    const ehImagemTemporaria = (url) => /^(?:blob:|data:image\/)/i.test(String(url || "").trim());
    const diagnosticoImagens = { total: 0, convertidas: 0, falhas: [], puladas: 0, executado: false };
    const temporariasAntes = dados.filter(item => item?.tipo === "Produto" && ehImagemTemporaria(item?.imagem)).length;

    if (
      app.ImageUploader &&
      typeof app.ImageUploader.processarImagensNosDados === "function" &&
      (uploadMarcado || ehSJInformatica || ehGoomer || ehMaisDelivery || (ehWhatsApp && temporariasAntes > 0))
    ) {
      // No WhatsApp, blob:/data: nunca podem chegar ao CSV. Na SJ Informática
      // e no Goomer, as imagens do servidor próprio são estabilizadas no
      // Cloudinary mesmo sem o checkbox, pois o importador de destino pode não
      // conseguir buscar as URLs diretamente do cardápio.
      const imagensParaProcessar = new Set(dados.map(item => {
        const url = String(item?.imagem || "").trim();
        if (!url || url === "-") return "";
        if (ehWhatsApp && !uploadMarcado) return ehImagemTemporaria(url) ? url : "";
        return /^https?:\/\/res\.cloudinary\.com\//i.test(url) ? "" : url;
      }).filter(Boolean));

      diagnosticoImagens.executado = true;
      diagnosticoImagens.total = imagensParaProcessar.size;
      if (imagensParaProcessar.size) {
        enviarStatus("progress", {
          message: `${ehMaisDelivery ? "Mais Delivery: " : (ehSJInformatica ? "SJ Informática: " : (ehGoomer ? "Goomer: " : ""))}processando imagens 0/${imagensParaProcessar.size}...`,
          current: 0,
          total: imagensParaProcessar.size
        });
      }

      dados = await app.ImageUploader.processarImagensNosDados(dados, {
        somenteTemporarias: ehWhatsApp && !uploadMarcado,
        concorrencia: ehMaisDelivery ? 3 : ((ehSJInformatica || ehGoomer) ? 8 : 6),
        // Na SJ Informática a estabilização é automática, mas jamais pode
        // impedir a criação do CSV. Após 90 s, novas imagens mantêm a URL
        // original e a exportação segue normalmente.
        tempoMaximoMs: (ehSJInformatica || ehGoomer || ehMaisDelivery) ? 90000 : 0,
        onProgress: ({ current, total, original, resultado, erro, pulada }) => {
          if (ehMaisDelivery) {
            if (/^https?:\/\/res\.cloudinary\.com\//i.test(String(resultado || ""))) diagnosticoImagens.convertidas++;
            else if (pulada) diagnosticoImagens.puladas++;
            else if (diagnosticoImagens.falhas.length < 8) diagnosticoImagens.falhas.push({ url: String(original || "").slice(0, 100), motivo: String(erro || "O serviço não retornou URL Cloudinary").slice(0, 200) });
          }
          if (!total) return;
          if (current === total || current === 1 || current % 5 === 0) {
            enviarStatus("progress", {
              message: `${ehMaisDelivery ? "Mais Delivery: " : (ehSJInformatica ? "SJ Informática: " : (ehGoomer ? "Goomer: " : ""))}processando imagens ${current}/${total}...`,
              current,
              total
            });
          }
        }
      });
    }

    if (ehMaisDelivery && !diagnosticoImagens.executado) {
      diagnosticoImagens.falhas.push({ motivo: "Módulo de imagens não carregado ou processamento não iniciado" });
    }

    if (ehWhatsApp) {
      const temporariasRestantes = dados.filter(item => item?.tipo === "Produto" && ehImagemTemporaria(item?.imagem));
      if (temporariasRestantes.length) {
        const exemplo = temporariasRestantes[0]?.nome || "produto sem nome";
        throw new Error(
          `WhatsApp: ${temporariasRestantes.length} foto(s) ainda estão temporárias (blob/data), incluindo ${exemplo}. ` +
          "O Hermes bloqueou o CSV para não exportar links que expiram. Confira a conexão/Cloudinary e tente novamente."
        );
      }
    }

    if (window.__CARDAPIO_STOP__) {
      enviarStatus("stopped");
      return;
    }

    const varreduraWhatsAppIncompleta = Boolean(
      ehWhatsApp && resultado?.whatsappScroll && !resultado.whatsappScroll.fimConfirmado
    );
    const nomeArquivoFinal = varreduraWhatsAppIncompleta ? `${nomeArquivo}_PARCIAL` : nomeArquivo;

    Utils.processarDadosEGerarPlanilha(nomeArquivoFinal, dados);
    console.log(
      `Hermes: CSV ${varreduraWhatsAppIncompleta ? "parcial " : ""}gerado apenas pelo core/planilha_unica.js com ${dados.length} linhas.`
    );

    const avisosBrutos = Array.isArray(resultado?.avisos) ? [...resultado.avisos] : [];
    if (ehSJInformatica || ehGoomer || ehMaisDelivery) {
      const produtosImagens = dados.filter(item => item?.tipo === "Produto");
      const imagensOriginais = produtosImagens.filter(item => {
        const url = String(item?.imagem || "").trim();
        return /^https?:\/\//i.test(url) && !/^https?:\/\/res\.cloudinary\.com\//i.test(url);
      });
      if (imagensOriginais.length) {
        avisosBrutos.push({ motivo: `${ehMaisDelivery ? "Mais Delivery: " : (ehGoomer ? "Goomer: " : "")}${imagensOriginais.length} imagem(ns) não puderam ser estabilizadas no Cloudinary; o CSV manteve a URL original.` });
      }
    }
    if (ehMaisDelivery) {
      avisosBrutos.push({ motivo: `Mais Delivery imagens: ${diagnosticoImagens.convertidas}/${diagnosticoImagens.total} URL(s) convertida(s) no Cloudinary; ${diagnosticoImagens.puladas} ignorada(s) pelo limite de tempo.` });
      if (diagnosticoImagens.falhas.length) avisosBrutos.push({ motivo: `Mais Delivery imagens: falha exemplificada: ${diagnosticoImagens.falhas[0].motivo}${diagnosticoImagens.falhas[0].url ? ` (${diagnosticoImagens.falhas[0].url})` : ""}.` });
      const semFoto = dados.filter(item => item?.tipo === "Produto" && !String(item?.imagem || "").trim());
      if (semFoto.length) {
        avisosBrutos.push({ motivo: `Mais Delivery: ${semFoto.length} produto(s) sem URL de imagem na origem: ${semFoto.slice(0, 5).map(item => item.nome).join(", ")}.` });
      }
    }
    let resumoWhatsApp = null;

    if (ehWhatsApp) {
      const produtosWhatsApp = dados.filter(item => item?.tipo === "Produto");
      const semFotoItens = produtosWhatsApp.filter(item => !String(item?.imagem || "").trim());
      const semPrecoItens = produtosWhatsApp.filter(item => {
        const valor = String(item?.valor || "").trim();
        return !valor || valor === "0,00" || valor === "0.00";
      });

      const nomesSemPreco = semPrecoItens
        .map(item => String(item?.nome || "").trim())
        .filter(Boolean);

      resumoWhatsApp = {
        produtos: produtosWhatsApp.length,
        semFoto: semFotoItens.length,
        semPreco: semPrecoItens.length,
        nomesSemPreco
      };

      if (semFotoItens.length) {
        avisosBrutos.push({ motivo: `${semFotoItens.length} produto(s) ficaram sem foto` });
      }
    }

    const avisos = avisosBrutos.map((aviso) => {
      if (typeof aviso === "string") return aviso;
      const caminho = [aviso?.produto, aviso?.complemento, aviso?.opcao].filter(Boolean).join(" > ");
      const motivo = String(aviso?.motivo || "").trim();
      return [caminho, motivo].filter(Boolean).join(": ");
    }).filter(Boolean);

    enviarStatus("done", {
      total: dados.length,
      warningCount: avisos.length,
      warnings: avisos,
      productCount: resumoWhatsApp?.produtos || 0,
      noPriceCount: resumoWhatsApp?.semPreco || 0,
      noPriceProducts: resumoWhatsApp?.nomesSemPreco?.slice(0, 8) || [],
      catalogScan: ehWhatsApp && resultado?.whatsappScroll ? {
        products: Number(resultado.whatsappScroll.produtos || 0),
        cycles: Number(resultado.whatsappScroll.ciclos || 0),
        totalCycles: Number(resultado.whatsappScroll.ciclosTotais || resultado.whatsappScroll.ciclos || 0),
        sections: Number(resultado.whatsappScroll.categorias || 0),
        stableCycles: Number(resultado.whatsappScroll.ciclosSemNovos || 0),
        bottomConfirmations: Number(resultado.whatsappScroll.confirmacoesFim || 0),
        endConfirmed: Boolean(resultado.whatsappScroll.fimConfirmado),
        safetyLimitHit: Boolean(resultado.whatsappScroll.atingiuLimiteSeguranca)
      } : null
    });
  } catch (erro) {
    console.error("Hermes: erro na extração", erro);
    if (window.__CARDAPIO_STOP__) {
      enviarStatus("stopped");
    } else {
      enviarStatus("error", { message: `${erro.message || String(erro)}${erro.stack ? " | " + String(erro.stack).split("\n").slice(1, 3).map(x=>x.trim()).join(" | ") : ""}` });
      alert(`Hermes - erro na extração: ${erro.message || erro}\n\nOrigem do erro:\n${String(erro.stack || "Pilha indisponível").slice(0, 1100)}`);
    }
  } finally {
    window.__cardapioMasterRodando__ = false;
  }
  })();
})();
