(function () {
  window.CardapioExt = window.CardapioExt || {};
  window.CardapioExt.Scrapers = window.CardapioExt.Scrapers || {};

  const CABECALHO = [
    "TIPO",
    "NOME",
    "DESCRIÇÃO",
    "VALOR",
    "VALOR DE CUSTO",
    "VALOR PROMOCIONAL",
    "IMAGEM",
    "CODIGO PDV",
    "DISPONIBILIDADE DO ITEM",
    "TIPO COMPLEMENTO",
    "QTDE MINIMA",
    "QTDE MAXIMA",
    "CALCULO DOS COMPLEMENTOS",
    "REAPROVEITAR"
  ];

  const ORDEM = [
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

  function limparSeguro(valor) {
    if (valor === null || valor === undefined) return "";
    return String(valor)
      .replace(/\r?\n|\r/g, " ")
      .replace(/\s\s+/g, " ")
      .trim();
  }

  const LIMITE_CODIGO_PDV = 50;

  function hashCurtoCodigoPDV(valor) {
    // FNV-1a 32-bit: síncrono, determinístico e suficiente para diferenciar
    // códigos longos que compartilham o mesmo prefixo.
    const texto = String(valor || "");
    let hash = 0x811c9dc5;
    for (let i = 0; i < texto.length; i += 1) {
      hash ^= texto.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  function normalizarCodigoPDV(valor) {
    const codigo = limparSeguro(valor);
    if (!codigo || codigo.length <= LIMITE_CODIGO_PDV) return codigo;

    // MultiPedidos pode usar SHA-256 (64 hex) como identificador de sabor.
    // Os primeiros 50 caracteres ainda preservam 200 bits do identificador e
    // atendem ao limite do importador sem inventar outro código.
    if (/^[a-f0-9]{51,}$/i.test(codigo)) {
      return codigo.slice(0, LIMITE_CODIGO_PDV);
    }

    // Para códigos longos arbitrários, preserva o máximo possível do prefixo
    // e adiciona um sufixo estável para reduzir risco de colisão.
    const sufixo = hashCurtoCodigoPDV(codigo);
    const prefixo = codigo.slice(0, LIMITE_CODIGO_PDV - sufixo.length - 1);
    return `${prefixo}-${sufixo}`;
  }

  function normalizarTipo(tipo) {
    const t = limparSeguro(tipo).toLowerCase();
    if (t === "categoria") return "Categoria";
    if (t === "produto") return "Produto";
    if (t === "complemento") return "Complemento";
    if (t === "opcao" || t === "opção") return "Opcao";
    return limparSeguro(tipo);
  }

  function csvCampo(valor) {
    const texto = limparSeguro(valor);
    if (texto === "") return "";

    const precisaAspas = /[",\n\r]/.test(texto);
    const seguro = texto.replace(/"/g, '""');

    return precisaAspas ? `"${seguro}"` : seguro;
  }

  function normalizarCalculo(valor) {
    const bruto = limparSeguro(valor);
    if (!bruto) return "";
    const t = bruto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (t === "soma" || t === "somar") return "Soma";
    if (t === "media" || t === "media dos complementos" || t === "media dos opcionais") return "Media";
    if (t === "mais cara" || t === "mais caro" || t === "maior" || t === "max" || t === "maximo") return "Mais cara";
    if (t === "mais barato" || t === "mais barata" || t === "menor" || t === "min" || t === "minimo") return "Mais barato";
    return bruto;
  }

  function normalizarReaproveitar(valor) {
    const bruto = limparSeguro(valor);
    if (!bruto) return "";
    const t = bruto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (["sim", "s", "true", "1"].includes(t)) return "Sim";
    if (["nao", "n", "false", "0"].includes(t)) return "Nao";
    return bruto;
  }

  function semAcentos(valor) {
    return limparSeguro(valor).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function normalizarDisponibilidade(valor, tipo) {
    // Alpha 0.8.187: disponibilidade intencionalmente vazia em todas as linhas.
    // Nao exportar 0, Visualizacao ou qualquer outro canal.
    return "";
  }

  function normalizarTipoComplemento(valor, item = {}) {
    const max = Number.parseInt(item.qtdeMaxima, 10);
    const bruto = limparSeguro(valor);
    const t = semAcentos(bruto);

    if (Number.isFinite(max) && max <= 1) return "Apenas uma opcao";
    if (t.includes("apenas uma")) return "Apenas uma opcao";
    if (t.includes("mais de uma")) {
      if (t.includes("sem repeticao")) return "Mais de uma opcao sem repeticao";
      if (t.includes("com repeticao") || t.includes("repeticao")) {
        return "Mais de uma opcao com repeticao";
      }
      // O valor genérico "Mais de uma opcao" não é aceito pelo portal.
      return "Mais de uma opcao sem repeticao";
    }

    if (Number.isFinite(max) && max > 1) return "Mais de uma opcao sem repeticao";
    return "Apenas uma opcao";
  }

  function linhaPadrao(item = {}) {
    const tipo = normalizarTipo(item.tipo);
    const normalizado = { ...item, tipo };
    normalizado.codigoPDV = normalizarCodigoPDV(item.codigoPDV);

    // O importador da Cardápio Web valida estes campos como enums exatos.
    normalizado.disponibilidade = normalizarDisponibilidade(item.disponibilidade, tipo);

    if (tipo === "Complemento") {
      normalizado.tipoComplemento = normalizarTipoComplemento(item.tipoComplemento, item);
      normalizado.calculoComplementos = normalizarCalculo(item.calculoComplementos) || "Soma";
      normalizado.reaproveitar = normalizarReaproveitar(item.reaproveitar) || "Nao";
    } else {
      normalizado.tipoComplemento = "";
      normalizado.calculoComplementos = "";
      normalizado.reaproveitar = "";
    }

    return ORDEM.map(campo => csvCampo(normalizado[campo]));
  }

  function assinaturaOpcao(item = {}) {
    return {
      nome: limparSeguro(item.nome),
      descricao: limparSeguro(item.descricao),
      valor: limparSeguro(item.valor),
      valorCusto: limparSeguro(item.valorCusto),
      valorPromocional: limparSeguro(item.valorPromocional),
      imagem: limparSeguro(item.imagem),
      codigoPDV: normalizarCodigoPDV(item.codigoPDV),
      disponibilidade: normalizarDisponibilidade(item.disponibilidade, "Opcao")
    };
  }

  function assinaturaComplemento(item = {}, opcoes = []) {
    const normalizado = {
      nome: limparSeguro(item.nome),
      descricao: limparSeguro(item.descricao),
      valor: limparSeguro(item.valor),
      valorCusto: limparSeguro(item.valorCusto),
      valorPromocional: limparSeguro(item.valorPromocional),
      imagem: limparSeguro(item.imagem),
      codigoPDV: normalizarCodigoPDV(item.codigoPDV),
      tipoComplemento: normalizarTipoComplemento(item.tipoComplemento, item),
      qtdeMinima: limparSeguro(item.qtdeMinima),
      qtdeMaxima: limparSeguro(item.qtdeMaxima),
      calculoComplementos: normalizarCalculo(item.calculoComplementos) || "Soma",
      // Ordem visual das opções não altera a identidade do complemento.
      // Canonicalizamos para reaproveitar o mesmo grupo quando o site apenas
      // reorganiza as opções, sem esconder diferenças reais de preço/conteúdo.
      opcoes: opcoes
        .map(assinaturaOpcao)
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    };
    return JSON.stringify(normalizado);
  }

  function chaveNomeComplemento(item = {}) {
    return limparSeguro(item.nome)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function coletarConflitosDeNome(dadosBrutos = []) {
    // Alguns importadores resolvem REAPROVEITAR pelo nome visível do grupo.
    // Se o mesmo nome existir com estruturas diferentes (ex.: extra 80g vs
    // 160g), qualquer referência por nome se torna ambígua. Nesses casos,
    // desativamos o reaproveitamento para TODAS as ocorrências daquele nome e
    // exportamos cada grupo completo no seu produto.
    const assinaturasPorNome = new Map();

    for (let i = 0; i < dadosBrutos.length; i += 1) {
      const item = dadosBrutos[i];
      if (!item || typeof item !== "object" || normalizarTipo(item.tipo) !== "Complemento") continue;

      const opcoes = [];
      let j = i + 1;
      while (j < dadosBrutos.length && normalizarTipo(dadosBrutos[j]?.tipo) === "Opcao") {
        opcoes.push(dadosBrutos[j]);
        j += 1;
      }
      if (!opcoes.length) continue;

      const chaveNome = chaveNomeComplemento(item);
      if (!chaveNome) continue;
      if (!assinaturasPorNome.has(chaveNome)) assinaturasPorNome.set(chaveNome, new Set());
      assinaturasPorNome.get(chaveNome).add(assinaturaComplemento(item, opcoes));
      i = j - 1;
    }

    return new Set(
      Array.from(assinaturasPorNome.entries())
        .filter(([, assinaturas]) => assinaturas.size > 1)
        .map(([nome]) => nome)
    );
  }

  function assinaturaEstruturaComplemento(item = {}) {
    return JSON.stringify({
      nome: chaveNomeComplemento(item),
      tipoComplemento: normalizarTipoComplemento(item.tipoComplemento, item),
      qtdeMinima: limparSeguro(item.qtdeMinima),
      qtdeMaxima: limparSeguro(item.qtdeMaxima),
      calculoComplementos: normalizarCalculo(item.calculoComplementos) || "Soma"
    });
  }

  function coletarDefinicoesComplementos(dadosBrutos = []) {
    const porNome = new Map();

    for (let i = 0; i < dadosBrutos.length; i += 1) {
      const item = dadosBrutos[i];
      if (!item || typeof item !== "object" || normalizarTipo(item.tipo) !== "Complemento") continue;

      const opcoes = [];
      let j = i + 1;
      while (j < dadosBrutos.length && normalizarTipo(dadosBrutos[j]?.tipo) === "Opcao") {
        opcoes.push(dadosBrutos[j]);
        j += 1;
      }
      if (!opcoes.length) continue;

      const nome = chaveNomeComplemento(item);
      if (!nome) continue;

      const definicao = {
        item,
        opcoes,
        estrutura: assinaturaEstruturaComplemento(item),
        assinatura: assinaturaComplemento(item, opcoes)
      };
      if (!porNome.has(nome)) porNome.set(nome, []);

      // Evita multiplicar a mesma definição só porque ela aparece em vários produtos.
      if (!porNome.get(nome).some(atual => atual.assinatura === definicao.assinatura)) {
        porNome.get(nome).push(definicao);
      }

      i = j - 1;
    }

    return porNome;
  }

  function encontrarDefinicaoCompativel(item = {}, definicoesPorNome = new Map()) {
    const nome = chaveNomeComplemento(item);
    const candidatas = definicoesPorNome.get(nome) || [];
    if (!candidatas.length) return null;
    if (candidatas.length === 1) return candidatas[0];

    // Se existem grupos homônimos, só hidratamos quando regras/min/max/cálculo
    // identificam uma única estrutura. Nunca escolhemos por aproximação.
    const estrutura = assinaturaEstruturaComplemento(item);
    const exatas = candidatas.filter(definicao => definicao.estrutura === estrutura);
    return exatas.length === 1 ? exatas[0] : null;
  }

  function preencherCamposAusentesDoComplemento(item = {}, fonte = {}) {
    const campos = [
      "nome",
      "descricao",
      "valor",
      "valorCusto",
      "valorPromocional",
      "imagem",
      "codigoPDV",
      "tipoComplemento",
      "qtdeMinima",
      "qtdeMaxima",
      "calculoComplementos"
    ];
    const saida = { ...fonte, ...item, tipo: "Complemento", reaproveitar: "Nao" };
    for (const campo of campos) {
      if (!limparSeguro(item[campo])) saida[campo] = fonte[campo];
    }
    return saida;
  }

  function prepararReaproveitamento(dadosBrutos = []) {
    // Alpha 0.8.186: reaproveitamento conservador, sempre autocontido.
    // Um grupo reutilizado CONTINUA com suas opções na planilha: nunca
    // exportar referências sem opções, mesmo quando REAPROVEITAR=Sim.
    // Nomes que apontam para definições divergentes não são reaproveitados.
    const saida = [];
    const definicoesPorNome = coletarDefinicoesComplementos(dadosBrutos);
    const nomesConflitantes = coletarConflitosDeNome(dadosBrutos);
    const assinaturasJaExportadas = new Set();
    const relatorio = {
      gruposEncontrados: 0,
      gruposMaterializados: 0,
      referenciasVaziasEncontradas: 0,
      referenciasRecuperadas: 0,
      referenciasDescartadas: 0,
      reaproveitamentosDesativados: 0,
      reaproveitamentosSeguros: 0
    };

    for (let i = 0; i < dadosBrutos.length; i += 1) {
      const item = dadosBrutos[i];
      if (!item || typeof item !== "object") continue;

      const tipo = normalizarTipo(item.tipo);
      if (tipo !== "Complemento") {
        saida.push(item);
        continue;
      }

      relatorio.gruposEncontrados += 1;
      const opcoes = [];
      let j = i + 1;
      while (j < dadosBrutos.length && normalizarTipo(dadosBrutos[j]?.tipo) === "Opcao") {
        opcoes.push(dadosBrutos[j]);
        j += 1;
      }

      if (opcoes.length) {
        const nomeChave = chaveNomeComplemento(item);
        const assinatura = assinaturaComplemento(item, opcoes);
        const podeReaproveitar = !!nomeChave &&
          !nomesConflitantes.has(nomeChave) &&
          assinaturasJaExportadas.has(assinatura);
        if (normalizarReaproveitar(item.reaproveitar) === "Sim" && !podeReaproveitar) {
          relatorio.reaproveitamentosDesativados += 1;
        }
        if (podeReaproveitar) relatorio.reaproveitamentosSeguros += 1;
        saida.push({ ...item, reaproveitar: podeReaproveitar ? "Sim" : "Nao" });
        // Nunca retirar as opções, mesmo ao reutilizar o grupo.
        saida.push(...opcoes);
        if (!nomesConflitantes.has(nomeChave)) assinaturasJaExportadas.add(assinatura);
        relatorio.gruposMaterializados += 1;
        i = j - 1;
        continue;
      }

      relatorio.referenciasVaziasEncontradas += 1;
      const definicao = encontrarDefinicaoCompativel(item, definicoesPorNome);
      if (definicao) {
        const completo = preencherCamposAusentesDoComplemento(item, definicao.item);
        const nomeChave = chaveNomeComplemento(completo);
        const assinatura = assinaturaComplemento(completo, definicao.opcoes);
        const podeReaproveitar = !nomesConflitantes.has(nomeChave) && assinaturasJaExportadas.has(assinatura);
        saida.push({ ...completo, reaproveitar: podeReaproveitar ? "Sim" : "Nao" });
        saida.push(...definicao.opcoes.map(opcao => ({ ...opcao })));
        if (podeReaproveitar) relatorio.reaproveitamentosSeguros += 1;
        if (!nomesConflitantes.has(nomeChave)) assinaturasJaExportadas.add(assinatura);
        relatorio.gruposMaterializados += 1;
        relatorio.referenciasRecuperadas += 1;
      } else {
        relatorio.referenciasDescartadas += 1;
        console.warn("[Hermes] Complemento vazio bloqueado na exportação:", limparSeguro(item.nome) || "(sem nome)");
      }
    }

    // Mantém um diagnóstico acessível para debug sem alterar o formato do CSV.
    window.CardapioExt.__lastComplementGuardReport = relatorio;
    return saida;
  }

  function validarInvarianteComplementos(dadosPreparados = []) {
    const vazios = [];
    for (let i = 0; i < dadosPreparados.length; i += 1) {
      const item = dadosPreparados[i];
      if (!item || typeof item !== "object" || normalizarTipo(item.tipo) !== "Complemento") continue;
      if (normalizarTipo(dadosPreparados[i + 1]?.tipo) !== "Opcao") {
        vazios.push(limparSeguro(item.nome) || "(sem nome)");
      }
    }
    if (vazios.length) {
      throw new Error(`Hermes bloqueou ${vazios.length} complemento(s) sem opções antes da exportação: ${vazios.slice(0, 5).join(", ")}`);
    }
  }

  function montarCSV(dadosBrutos = []) {
    const linhas = [CABECALHO];
    const dadosPreparados = prepararReaproveitamento(dadosBrutos);
    validarInvarianteComplementos(dadosPreparados);

    for (const item of dadosPreparados) {
      if (!item || typeof item !== "object") continue;
      const tipo = normalizarTipo(item.tipo);
      const nome = limparSeguro(item.nome);
      if (!tipo && !nome) continue;
      linhas.push(linhaPadrao({ ...item, tipo }));
    }

    return linhas.map(linha => linha.join(",")).join("\n");
  }

  function baixarCSV(nomeArquivo, csvContent) {
    const nome = limparSeguro(nomeArquivo || "cardapio_extraido")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/\s+/g, "_");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");

    link.href = URL.createObjectURL(blob);
    link.download = `${nome}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  }

  const Utils = {
    sleep(ms) {
      return new Promise((resolve, reject) => {
        if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
        setTimeout(() => {
          if (window.__CARDAPIO_STOP__) return reject(new Error("Extração cancelada pelo usuário"));
          resolve();
        }, ms);
      });
    },
    limparSeguro,
    separarNomeDescricao(texto) {
      const textoLimpo = limparSeguro(texto);
      if (!textoLimpo) return { nome: "", descricao: "" };
      if (!textoLimpo.includes(" - ")) return { nome: textoLimpo, descricao: "" };

      const partes = textoLimpo.split(" - ");
      return {
        nome: partes[0].trim(),
        descricao: partes.slice(1).join(" - ").trim()
      };
    },
    pegarTextoSemFilhos(elemento) {
      if (!elemento) return "";
      let texto = "";
      for (const node of elemento.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) texto += node.textContent;
      }
      return limparSeguro(texto);
    },
    pegarPreco(texto) {
      const m = limparSeguro(texto).match(/R\$\s*[\d.,]+/);
      return m ? m[0].replace("R$", "").trim() : "";
    },
    formatarPrecoCentavos(valor) {
      if (valor === null || valor === undefined || valor === "") return "";
      const numero = Number(valor) / 100;
      if (Number.isNaN(numero)) return "";
      return numero.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    montarCSV,
    prepararReaproveitamento,
    baixarCSV,
    processarDadosEGerarPlanilha(nomeArquivo, dadosBrutos) {
      if (!Array.isArray(dadosBrutos) || dadosBrutos.length === 0) {
        throw new Error("Nenhum item foi extraído.");
      }

      const csvContent = montarCSV(dadosBrutos);
      baixarCSV(nomeArquivo, csvContent);
    }
  };

  window.CardapioExt.Utils = Utils;
})();
