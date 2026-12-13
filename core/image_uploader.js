(function () {
  window.CardapioExt = window.CardapioExt || {};

  const CLOUD_NAME = "dqewgxxtn";
  const UPLOAD_PRESET = "CWCardapio";
  const cacheUploads = new Map();
  const errosUploads = new Map();

  function limparNomeArquivo(nome) {
    return String(nome || "imagem")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 80) || "imagem";
  }

  function imagemTemporaria(url) {
    return /^(?:blob:|data:image\/)/i.test(String(url || "").trim());
  }

  function deveSubirImagem(url) {
    if (!url || url === "-") return false;
    const value = String(url).trim();
    // URL já permanente no Cloudinary: evita upload duplo, principalmente no
    // WhatsApp, onde blobs agora são persistidos durante a própria coleta.
    if (/^https?:\/\/res\.cloudinary\.com\//i.test(value)) return false;
    return /^(?:https?:\/\/|blob:|data:image\/)/i.test(value);
  }

  function hashCurto(texto) {
    let hash = 2166136261;
    const value = String(texto || "");
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36).slice(0, 8);
  }

  function normalizarFormatoCloudinary(url, originalUrl) {
    const original = String(originalUrl || "");
    if (!/\.(?:jfif|jpe)(?:[?#]|$)/i.test(original)) return url;
    const value = String(url || "");
    if (!/res\.cloudinary\.com\//i.test(value) || !value.includes("/image/upload/")) return url;
    return value
      .replace("/image/upload/", "/image/upload/f_jpg/")
      .replace(/\.(?:jfif|jpe)(?=([?#]|$))/i, ".jpg");
  }

  async function fetchComTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 10000));
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (error?.name === "AbortError") throw new Error(`Tempo limite ao acessar ${String(url).slice(0, 120)}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function extensaoDoMime(mime) {
    const value = String(mime || "").toLowerCase();
    if (value.includes("png")) return "png";
    if (value.includes("webp")) return "webp";
    if (value.includes("gif")) return "gif";
    if (value.includes("avif")) return "avif";
    return "jpg";
  }

  async function anexarArquivoAoForm(form, imageUrl, nomeBase) {
    const value = String(imageUrl || "").trim();

    // URLs blob: do WhatsApp só existem dentro da aba. Convertemos o blob
    // enquanto ele ainda está vivo e enviamos o binário para o Cloudinary.
    if (/^(?:blob:|data:image\/)/i.test(value)) {
      const resp = await fetchComTimeout(value, {}, 10000);
      if (!resp.ok) throw new Error(`Não consegui ler a imagem temporária (${resp.status})`);
      const blob = await resp.blob();
      if (!blob || blob.size <= 0) throw new Error("A imagem temporária veio vazia");
      const ext = extensaoDoMime(blob.type);
      form.append("file", blob, `${limparNomeArquivo(nomeBase)}.${ext}`);
      return;
    }

    // Para URLs HTTP(S), o próprio Cloudinary busca o arquivo remoto.
    form.append("file", value);
  }

  async function enviarParaCloudinary(form, timeoutMs = 8000) {
    const resp = await fetchComTimeout(
      `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      { method: "POST", body: form },
      timeoutMs
    );
    let data = {};
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok) throw new Error(data?.error?.message || `Falha no upload da imagem (${resp.status})`);
    return data;
  }

  async function montarForm(imageUrl, nomeBase, forcarBinarioHttp = false) {
    const form = new FormData();
    const value = String(imageUrl || "").trim();

    if (forcarBinarioHttp && /^https?:\/\//i.test(value)) {
      const resp = await fetchComTimeout(value, { credentials: "include", cache: "no-store" }, 6000);
      if (!resp.ok) throw new Error(`Não consegui baixar a imagem original (${resp.status})`);
      const blob = await resp.blob();
      if (!blob || blob.size <= 0) throw new Error("A imagem original veio vazia");
      const ext = extensaoDoMime(blob.type);
      form.append("file", blob, `${limparNomeArquivo(nomeBase)}.${ext}`);
    } else {
      await anexarArquivoAoForm(form, value, nomeBase);
    }

    form.append("upload_preset", UPLOAD_PRESET);
    form.append("public_id", `${limparNomeArquivo(nomeBase)}-${hashCurto(value)}`);
    return form;
  }

  async function subirImagem(imageUrl, nomeBase) {
    if (!deveSubirImagem(imageUrl)) return imageUrl;

    const chaveCache = String(imageUrl || "").trim();
    errosUploads.delete(chaveCache);
    if (cacheUploads.has(chaveCache)) {
      return cacheUploads.get(chaveCache);
    }

    const promessa = (async () => {
      try {
        let data;
        try {
          // Caminho rápido: o Cloudinary busca a URL remota diretamente.
          data = await enviarParaCloudinary(await montarForm(imageUrl, nomeBase || "imagem", false));
        } catch (remoteError) {
          // Alguns cardápios bloqueiam hotlink/bots no servidor de imagens.
          // Nesse caso a própria aba, que já tem acesso ao host do cardápio,
          // baixa o binário e o envia ao Cloudinary. Isso estabiliza a URL.
          if (!/^https?:\/\//i.test(String(imageUrl || "").trim())) throw remoteError;
          console.warn("Hermes: upload remoto falhou; tentando binário da própria aba.", remoteError);
          data = await enviarParaCloudinary(await montarForm(imageUrl, nomeBase || "imagem", true));
        }

        const uploadedUrl = data.secure_url || data.url || imageUrl;
        return normalizarFormatoCloudinary(uploadedUrl, imageUrl);
      } catch (error) {
        cacheUploads.delete(chaveCache);
        errosUploads.set(chaveCache, String(error?.message || error).slice(0, 240));
        console.error("Erro ao subir imagem para o Cloudinary:", error);
        return imageUrl;
      }
    })();

    cacheUploads.set(chaveCache, promessa);
    return promessa;
  }

  async function processarImagensNosDados(dadosBrutos, opcoes = {}) {
    if (!Array.isArray(dadosBrutos)) return dadosBrutos;

    const somenteTemporarias = Boolean(opcoes?.somenteTemporarias);
    const concorrencia = Math.max(1, Math.min(10, Number(opcoes?.concorrencia) || 6));
    const tempoMaximoMs = Math.max(0, Number(opcoes?.tempoMaximoMs) || 0);
    const onProgress = typeof opcoes?.onProgress === "function" ? opcoes.onProgress : null;
    const inicio = Date.now();

    // Copia primeiro para nunca alterar os dados originais em caso de falha.
    const dadosProcessados = dadosBrutos.map(item =>
      item && typeof item === "object" ? { ...item } : item
    );

    // Agrupa pela URL. Alguns cardápios reutilizam a mesma foto em vários
    // produtos; ela deve ser enviada apenas uma vez ao Cloudinary.
    const grupos = new Map();
    dadosProcessados.forEach((item, index) => {
      if (!item || typeof item !== "object") return;
      const url = String(item.imagem || "").trim();
      if (!deveSubirImagem(url)) return;
      if (somenteTemporarias && !imagemTemporaria(url)) return;
      if (!grupos.has(url)) grupos.set(url, { url, nomeBase: item.nome || "imagem", indices: [] });
      grupos.get(url).indices.push(index);
    });

    const tarefas = Array.from(grupos.values());
    if (!tarefas.length) return dadosProcessados;

    let cursor = 0;
    let concluidas = 0;
    let limiteAtingido = false;

    const avisar = (tarefa, resultado, pulada = false) => {
      concluidas += 1;
      if (!onProgress) return;
      try {
        onProgress({
          current: concluidas,
          total: tarefas.length,
          nome: tarefa?.nomeBase || "imagem",
          original: tarefa?.url || "",
          resultado: resultado || tarefa?.url || "",
          pulada,
          limiteAtingido,
          erro: errosUploads.get(String(tarefa?.url || "").trim()) || ""
        });
      } catch (_) {}
    };

    async function worker() {
      while (true) {
        const index = cursor++;
        if (index >= tarefas.length) return;
        const tarefa = tarefas[index];

        if (tempoMaximoMs && Date.now() - inicio >= tempoMaximoMs) {
          limiteAtingido = true;
          avisar(tarefa, tarefa.url, true);
          continue;
        }

        let resultado = tarefa.url;
        try {
          resultado = await subirImagem(tarefa.url, tarefa.nomeBase);
        } catch (error) {
          console.warn("Hermes: imagem mantida na URL original após falha.", error);
        }

        for (const itemIndex of tarefa.indices) {
          if (dadosProcessados[itemIndex] && typeof dadosProcessados[itemIndex] === "object") {
            dadosProcessados[itemIndex].imagem = resultado || tarefa.url;
          }
        }
        avisar(tarefa, resultado, false);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concorrencia, tarefas.length) }, () => worker()));
    return dadosProcessados;
  }

  window.CardapioExt.ImageUploader = {
    subirImagem,
    processarImagensNosDados,
    imagemTemporaria
  };
})();
