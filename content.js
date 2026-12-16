(() => {
  // Do not refresh while viewing/editing an individual demand.
  if (location.pathname.replace(/\/$/, "") !== "/fluxo-de-trabalho/producao-de-cardapio") return;
  if (window.__ghostCardapiosLoaded) return;
  window.__ghostCardapiosLoaded = true;

  const { DEFAULTS } = globalThis.GhostDemandConfig;
  const MONITOR_KEYS = Object.keys(DEFAULTS).filter(key => key !== "theme");

  const PREFIX = "[Ghost Cardápios]";
  let settings = { ...DEFAULTS };
  let refreshTimer = null;
  let refreshRetryTimer = null;
  let knownFreeIds = new Set();
  let firstScanCompleted = false;
  let isApplyingUrl = false;
  let refreshDueAt = 0;
  let generation = 0;
  let scanRunning = false;
  let lastUserInteractionAt = 0;

  const log = (...args) => console.info(PREFIX, ...args);

  function localISO(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function nextBusinessDay(fromDate) {
    const date = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
    date.setDate(date.getDate() + 1);
    while (date.getDay() === 0 || date.getDay() === 6) {
      date.setDate(date.getDate() + 1);
    }
    return date;
  }

  function normalizedText(element) {
    return (element?.innerText || element?.textContent || "").replace(/\s+/g, " ").trim();
  }

  function exactClaimButton(form) {
    return [...form.querySelectorAll('button[type="submit"]')]
      .find((button) => normalizedText(button).toUpperCase() === "ME ATRIBUIR");
  }

  function demandIdFromForm(form) {
    const action = form.getAttribute("action") || form.action || "";
    const match = action.match(/\/demandas\/(\d+)\/assumir(?:[/?#]|$)/);
    return match?.[1] || null;
  }

  function getDemandRow(form) {
    return form.closest("tr") || form.closest('[role="row"]') || form.parentElement?.parentElement || form;
  }

  function clientNameFromRow(row) {
    const firstCell = row?.querySelector("td");
    const value = normalizedText(firstCell);
    return value.slice(0, 90) || "Cliente não identificado";
  }

  function isVisible(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }

  async function addHistory(title, detail, id = null) {
    const { ghostHistory = [] } = await chrome.storage.local.get("ghostHistory");
    const next = [{ title, detail, id, at: Date.now() }, ...ghostHistory].slice(0, 60);
    await chrome.storage.local.set({ ghostHistory: next });
  }

  function notify(title, message) {
    if (settings.notify) {
      try {
        chrome.runtime.sendMessage({ type: "GHOST_NOTIFY", title, message })?.catch?.(error => log("Falha no alerta:", error.message));
      } catch (error) {
        log("Não foi possível enviar notificação:", error.message);
      }
    }
    if (settings.sound) playTone();
  }

  function playTone() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.28);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.3);
      oscillator.onended = () => context.close();
    } catch (_) {
      // O navegador pode bloquear áudio iniciado sem interação do usuário.
    }
  }

  async function loadState() {
    const stored = await chrome.storage.local.get(["ghostKnownFreeIds", "ghostInitialized"]);
    knownFreeIds = new Set(Array.isArray(stored.ghostKnownFreeIds) ? stored.ghostKnownFreeIds : []);
    firstScanCompleted = Boolean(stored.ghostInitialized) || knownFreeIds.size > 0;
  }

  async function persistState(info) {
    await chrome.storage.local.set({
      ghostKnownFreeIds: [...knownFreeIds].slice(-5000),
      ghostInitialized: true,
      ghostLastScan: info
    });
  }

  // Monta uma URL corrigida apenas quando os filtros esperados estiverem ausentes ou diferentes.
  // Em um refresh normal, os parâmetros atuais são preservados sem reconstrução da URL.
  function buildFilteredUrl() {
    const url = new URL(location.href);
    let changed = false;
    const setParam = (key, value) => {
      if (url.searchParams.get(key) !== value) {
        url.searchParams.set(key, value);
        changed = true;
      }
    };

    if (settings.applyDateRange) {
      const today = new Date();
      const start = localISO(today);
      const end = localISO(nextBusinessDay(today));
      setParam("period", "range");
      setParam("quick_filter", "all");
      setParam("queue_date", start);
      setParam("range_start", start);
      setParam("range_end", end);
    }

    if (settings.applyStatuses) {
      const key = "queue_statuses[]";
      const current = url.searchParams.getAll(key);
      if (current.length !== 2 || !current.includes("to_start") || !current.includes("in_production")) {
        url.searchParams.delete(key);
        url.searchParams.append(key, "to_start");
        url.searchParams.append(key, "in_production");
        changed = true;
      }
    }

    if (settings.perPage !== "keep") {
      setParam("per_page", String(settings.perPage));
    }

    return changed ? url : null;
  }

  // Sincroniza os controles nativos, inclusive o x-model do Alpine.
  function syncNativeFilters() {
    if (settings.applyStatuses) {
      const desired = new Set(["to_start", "in_production"]);
      for (const input of document.querySelectorAll('input[type="checkbox"][name="queue_statuses[]"]')) {
        if (!input.disabled && input.checked !== desired.has(input.value)) input.click();
      }
    }
    if (settings.applyDateRange) {
      const today = new Date();
      for (const [id, value] of [["range_start", localISO(today)], ["range_end", localISO(nextBusinessDay(today))]]) {
        const input = document.getElementById(id);
        if (input?.type === "date" && !input.disabled && input.value !== value) {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    }
  }

  // A URL GET aplica os filtros no servidor; não presume um botão de aplicar desconhecido.
  function applyUrlFilters() {
    if (isApplyingUrl || (!settings.applyDateRange && !settings.applyStatuses && settings.perPage === "keep")) return false;
    const updated = buildFilteredUrl();
    syncNativeFilters();
    if (!updated) {
      try { sessionStorage.removeItem("ghostFilterNavigation"); } catch (_) {}
      return false;
    }
    const key = "ghostFilterNavigation";
    try {
      const previous = JSON.parse(sessionStorage.getItem(key) || "null");
      if (previous?.target === updated.href && Date.now() - previous.at < 60000) {
        log("Servidor não manteve os filtros esperados; verificação adiada neste ciclo.");
        scheduleRefresh();
        return true;
      }
      sessionStorage.setItem(key, JSON.stringify({ target: updated.href, at: Date.now() }));
    } catch (_) {}
    isApplyingUrl = true;
    log("Aplicando filtros de data/status:", updated.search);
    location.replace(updated.toString());
    return true;
  }

  // Fail closed: only an explicit pending status in the same queue row qualifies.
  function isPendingFree(form) {
    const row = form.closest('tr, [role="row"]');
    if (!row || !form.isConnected) return false;
    const statuses = [...row.querySelectorAll('button[x-ref="trigger"][title="Pendente"], button[x-ref="trigger"][title="Em andamento"]')];
    return statuses.length === 1 && statuses[0].title === "Pendente" &&
      normalizedText(form.parentElement?.querySelector('button[x-ref="trigger"] [title="Livre"]')) === "Livre";
  }

  function collectFreeDemands() {
    const forms = [...document.querySelectorAll('form[action*="/demandas/"][action*="/assumir"]')];
    const found = [];
    const ids = new Set();
    for (const form of forms) {
      const button = exactClaimButton(form);
      const id = demandIdFromForm(form);
      if (!button || !id || ids.has(id) || !isVisible(button) || button.disabled) continue;

      const row = getDemandRow(form);
      // O botão ME ATRIBUIR só é aceito junto à indicação explícita de demanda Livre.
      if (!isPendingFree(form)) continue;

      ids.add(id);
      found.push({ id, client: clientNameFromRow(row) });
    }
    return found;
  }

  // Read-only detection. No form submission, responsible selector or assignment request.
  async function scan() {
    if (!settings.monitoringEnabled) return { count: 0, message: "Ative o monitoramento para verificar a fila." };
    if (scanRunning) return { count: 0, message: "Uma verificação já está em andamento." };
    scanRunning = true;
    try {
      // One notification cycle across open queue tabs.
      if (navigator.locks?.request) {
        return await navigator.locks.request("ghost-demand-monitor", { ifAvailable: true }, lock =>
          lock ? scanQueue() : { count: 0, message: "Outra aba do Ghost está verificando a fila." });
      }
      return await scanQueue();
    } finally { scanRunning = false; }
  }

  async function scanQueue() {
    if (!settings.monitoringEnabled) return { count: 0 };
    const scanGeneration = generation;
    await loadState();
    if (scanGeneration !== generation || !settings.monitoringEnabled) return { count: 0 };
    const demands = collectFreeDemands();
    const newlySeen = demands.filter(item => !knownFreeIds.has(item.id));
    const wasInitialized = firstScanCompleted;
    for (const demand of demands) knownFreeIds.add(demand.id);
    // Mark IDs before notifying to avoid duplicate notices when the queue reloads.
    await persistState({ at: Date.now(), count: demands.length, newlySeen: wasInitialized ? newlySeen.length : 0 });
    firstScanCompleted = true;
    if (scanGeneration !== generation || !settings.monitoringEnabled) return { count: demands.length };
    if (wasInitialized && newlySeen.length) {
      const first = newlySeen[0];
      const label = newlySeen.length === 1 ? "Novo cardápio livre" : newlySeen.length + " novos cardápios livres";
      const detail = newlySeen.length === 1
        ? `ID ${first.id} · ${first.client}. Atribuição manual no CW Engine.`
        : `${newlySeen.length} demandas pendentes e livres na fila. Atribuição manual no CW Engine.`;
      await addHistory(label, detail, first.id);
      if (scanGeneration === generation && settings.monitoringEnabled) {
        notify("Ghost Cardápios · " + label,
          newlySeen.length === 1 ? `${first.client} · Clique para abrir a fila e assumir manualmente.`
            : `${newlySeen.length} demandas livres. Clique para abrir a fila e assumir manualmente.`);
      }
    }
    return { count: demands.length, newlySeen: wasInitialized ? newlySeen.length : 0 };
  }

  function stopTimers() {
    if (refreshTimer) clearTimeout(refreshTimer);
    if (refreshRetryTimer) clearTimeout(refreshRetryTimer);
    refreshTimer = null;
    refreshRetryTimer = null;
  }

  async function refreshPage() {
    if (!settings.monitoringEnabled) return;
    const cycle = generation;

    // Concede uma breve janela à interação manual, inclusive ao clique em ME ATRIBUIR.
    const interactionIsRecent = Date.now() - lastUserInteractionAt < 4000;
    const maxDeferralReached = refreshDueAt > 0 && Date.now() >= refreshDueAt + 12000;
    if (scanRunning || (interactionIsRecent && !maxDeferralReached)) {
      log("Recarga adiada brevemente para não interromper uma interação recente.");
      refreshRetryTimer = setTimeout(() => { void refreshPage(); }, 1000);
      return;
    }

    const refreshedAt = Date.now();
    log(`Executando refresh completo (${settings.refreshSeconds}s) no mesmo endereço para buscar novos cardápios.`);
    try {
      await chrome.storage.local.set({ ghostLastRefreshAt: refreshedAt });
    } catch (error) {
      log("Não foi possível gravar o horário do refresh; a recarga continuará:", error.message);
    }
    try {
      sessionStorage.setItem("ghostScrollY", String(window.scrollY));
      sessionStorage.setItem("ghostLastRefreshAt", String(refreshedAt));
    } catch (_) {}
    if (settings.monitoringEnabled && cycle === generation) window.location.reload();
  }

  function scheduleRefresh() {
    if (!settings.monitoringEnabled) return;
    const seconds = Math.max(5, Math.min(300, Number(settings.refreshSeconds) || 30));
    refreshDueAt = Date.now() + seconds * 1000;
    refreshTimer = setTimeout(() => { void refreshPage(); }, seconds * 1000);
    log(`Próxima recarga completa em ${seconds} segundos.`);
  }

  async function startMonitor() {
    const cycle = ++generation;
    stopTimers();
    const stored = await chrome.storage.local.get(MONITOR_KEYS);
    if (cycle !== generation) return;
    settings = { ...DEFAULTS, ...stored };
    if (!settings.monitoringEnabled) {
      log("Monitoramento pausado.");
      return;
    }

    // Na entrada/retorno à fila, restaura os filtros somente se estiverem ausentes ou diferentes.
    // Nos ciclos normais, o refresh mantém a URL e os filtros já selecionados.
    if (applyUrlFilters()) return;

    scheduleRefresh();
    await scan();
    log(`Monitoramento ativo: refresh completo no mesmo endereço a cada ${settings.refreshSeconds}s.`);
  }

  async function initialize() {
    await loadState();
    settings = { ...DEFAULTS, ...(await chrome.storage.local.get(MONITOR_KEYS)) };
    const savedScroll = Number(sessionStorage.getItem("ghostScrollY"));
    if (savedScroll > 0) {
      requestAnimationFrame(() => window.scrollTo(0, savedScroll));
      sessionStorage.removeItem("ghostScrollY");
    }
    await startMonitor();
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "GHOST_SETTINGS_UPDATED" || message?.type === "GHOST_START") {
      void startMonitor().then(() => sendResponse?.({ ok: true, message: "Configurações atualizadas." }));
      return true;
    }
    if (message?.type === "GHOST_STOP") {
      generation++;
      settings.monitoringEnabled = false;
      stopTimers();
      sendResponse?.({ ok: true, message: "Monitoramento pausado." });
      return false;
    }
    if (message?.type === "GHOST_SCAN_NOW") {
      void scan().then((result) => sendResponse?.({
        ok: true,
        message: result.message || `${result.count} demanda(s) pendente(s) e livre(s); ${result.newlySeen || 0} nova(s). Atribuição manual.`
      }));
      return true;
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some((key) => MONITOR_KEYS.includes(key))) {
      void startMonitor().catch(error => log("Falha no monitor:", error));
    }
  });

  ["pointerdown", "keydown", "input", "change"].forEach((eventName) => {
    document.addEventListener(eventName, event => { if (event.isTrusted) lastUserInteractionAt = Date.now(); }, true);
  });

  void initialize().catch(error => log("Falha na inicialização:", error));
})();
