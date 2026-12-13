(() => {
  if (window.__ghostCardapiosLoaded) return;
  window.__ghostCardapiosLoaded = true;

  const DEFAULTS = {
    monitoringEnabled: false,
    autoAssign: true,
    applyDateRange: true,
    applyStatuses: true,
    notify: true,
    sound: false,
    refreshSeconds: 30,
    perPage: "50",
    maxAssignmentsPerCycle: 5,
    assignees: ["David Denis"]
  };

  const PREFIX = "[Ghost Cardápios]";
  let settings = { ...DEFAULTS };
  let refreshTimer = null;
  let refreshRetryTimer = null;
  let knownFreeIds = new Set();
  let attempts = {};
  let firstScanCompleted = false;
  let isApplyingUrl = false;
  let refreshDueAt = 0;
  let generation = 0;
  let scanRunning = false;
  let assignmentCount = 0;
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
    if (!settings.notify) return;
    try {
      chrome.runtime.sendMessage({ type: "GHOST_NOTIFY", title, message });
    } catch (error) {
      log("Não foi possível enviar notificação:", error.message);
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
    const stored = await chrome.storage.local.get(["ghostKnownFreeIds", "ghostAttempts", "ghostInitialized"]);
    knownFreeIds = new Set(Array.isArray(stored.ghostKnownFreeIds) ? stored.ghostKnownFreeIds : []);
    firstScanCompleted = Boolean(stored.ghostInitialized) || knownFreeIds.size > 0;
    attempts = stored.ghostAttempts && typeof stored.ghostAttempts === "object" ? stored.ghostAttempts : {};
  }

  async function persistState() {
    await chrome.storage.local.set({
      ghostKnownFreeIds: [...knownFreeIds].slice(-500),
      ghostAttempts: attempts,
      ghostInitialized: true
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
        log("Servidor não manteve os filtros esperados; atribuição pausada neste ciclo.");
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
    for (const form of forms) {
      const button = exactClaimButton(form);
      const id = demandIdFromForm(form);
      if (!button || !id || !isVisible(button) || button.disabled) continue;

      const row = getDemandRow(form);
      const rowText = normalizedText(row);
      // O botão ME ATRIBUIR só é aceito junto à indicação explícita de demanda Livre.
      if (!isPendingFree(form)) continue;

      found.push({ id, form, button, row, rowText, client: clientNameFromRow(row) });
    }
    return found;
  }

  function isRecentlyAttempted(id) {
    const record = attempts[id];
    if (!record?.at) return false;
    return Date.now() - record.at < 120000;
  }

  function normalizeName(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function configuredAssignees() {
    const raw = Array.isArray(settings.assignees) ? settings.assignees : ["David Denis"];
    const unique = [...new Set(raw.map((name) => String(name || "").trim()).filter(Boolean))];
    return unique.length ? unique : ["David Denis"];
  }

  async function waitForElement(getter, timeoutMs = 7000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const result = getter();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("O seletor de responsáveis não respondeu a tempo.");
  }

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function assignThroughUserPicker(demand, assigneeName) {
    const wrapper = demand.form.closest("[x-data]");
    const trigger = wrapper?.querySelector('button[x-ref="trigger"]');
    if (!trigger) throw new Error("Não encontrei o seletor de responsáveis nesta demanda.");

    trigger.click();
    const pickerForm = await waitForElement(() =>
      [...document.querySelectorAll('form[data-controller="user-select"]')]
        .find((form) => form.isConnected && isVisible(form) && (form.getAttribute("action") || "").includes(`/demandas/${demand.id}/atualizar-contexto`))
    );
    const searchInput = pickerForm.querySelector('[data-user-select-target="input"]');
    const results = pickerForm.querySelector('[data-user-select-target="results"]');
    if (!searchInput || !results) throw new Error("O seletor de responsáveis abriu sem os campos esperados.");

    searchInput.focus();
    setInputValue(searchInput, assigneeName);

    const target = normalizeName(assigneeName);
    const option = await waitForElement(() => {
      const clickable = [...results.querySelectorAll('button, [role="option"], [data-action], a, [tabindex]')]
        .filter((element) => isVisible(element));
      const exact = clickable.find((element) => normalizeName(normalizedText(element)) === target);
      if (exact) return exact;
      return clickable.find((element) => normalizeName(normalizedText(element)).startsWith(`${target} `)) || null;
    }, 9000);

    if (!settings.monitoringEnabled || !settings.autoAssign || !demand.form.isConnected || !isPendingFree(demand.form)) throw new Error("Demanda não está mais livre ou monitor pausado.");
    option.click();
    return true;
  }

  async function confirmAfterClick(demand, attemptTime, assigneeName) {
    await new Promise((resolve) => setTimeout(resolve, 1800));
    let row = demand.row;
    if (demand.row?.id) row = document.getElementById(demand.row.id) || demand.row;
    const text = normalizedText(row);
    if (row?.isConnected && text.toLowerCase().includes(assigneeName.toLowerCase()) && !/\bME ATRIBUIR\b/i.test(text)) {
      attempts[demand.id] = { at: attemptTime, status: "confirmed", client: demand.client, assignee: assigneeName };
      await persistState();
      await addHistory(`Demanda atribuída a ${assigneeName}`, `${demand.client} · ID interno ${demand.id}`, demand.id);
      notify("Ghost Cardápios · Atribuição confirmada", `${demand.client} foi atribuído a ${assigneeName}.`);
      log("Atribuição confirmada:", demand.id, assigneeName);
      return;
    }

    attempts[demand.id] = { at: attemptTime, status: "submitted", client: demand.client, assignee: assigneeName };
    await persistState();
    await addHistory("Solicitação de atribuição enviada", `${demand.client} · ID ${demand.id}; responsável solicitado: ${assigneeName}. Confirme na fila se foi atualizado.`, demand.id);
    log("Envio realizado; confirmação visual ainda não encontrada:", demand.id, assigneeName);
  }

  async function assignDemand(demand, assigneeName) {
    if (!settings.monitoringEnabled || !settings.autoAssign || isRecentlyAttempted(demand.id) || !demand.button.isConnected || !isPendingFree(demand.form)) return false;

    const attemptTime = Date.now();
    attempts[demand.id] = { at: attemptTime, status: "attempting", client: demand.client, assignee: assigneeName };
    await persistState();
    await addHistory("Demanda livre identificada", `${demand.client} · ID interno ${demand.id}; destino: ${assigneeName}.`, demand.id);
    log("Atribuindo demanda livre:", demand.id, demand.client, "→", assigneeName);

    try {
      if (normalizeName(assigneeName) === normalizeName("David Denis")) {
        if (!settings.monitoringEnabled || !settings.autoAssign || !demand.button.isConnected || !isPendingFree(demand.form)) return false;
        demand.button.click();
      } else {
        await assignThroughUserPicker(demand, assigneeName);
      }
      void confirmAfterClick(demand, attemptTime, assigneeName);
      return true;
    } catch (error) {
      attempts[demand.id] = { at: attemptTime, status: "error", client: demand.client, assignee: assigneeName };
      await persistState();
      await addHistory("Falha ao tentar atribuir demanda", `${demand.client} · destino ${assigneeName} · ${error.message}`, demand.id);
      notify("Ghost Cardápios · Erro", `Não foi possível atribuir ${demand.client} a ${assigneeName}.`);
      return false;
    }
  }

  async function scan() {
    if (!settings.monitoringEnabled || scanRunning) return { count: 0, assigned: 0 };
    scanRunning = true;
    try {
    const demands = collectFreeDemands();
    const currentIds = demands.map((item) => item.id);
    const newlySeen = currentIds.filter((id) => !knownFreeIds.has(id));

    if (firstScanCompleted && newlySeen.length) {
      const first = demands.find((item) => newlySeen.includes(item.id));
      await addHistory("Nova demanda livre detectada", `${newlySeen.length} demanda(s) nova(s) na fila.`, first?.id || null);
      notify("Ghost Cardápios · Nova demanda", `${newlySeen.length} nova(s) demanda(s) livre(s) identificada(s).`);
    }

    for (const id of currentIds) knownFreeIds.add(id);
    await persistState();
    firstScanCompleted = true;

    let triggered = 0;
    if (settings.autoAssign) {
      const rawLimit = Number(settings.maxAssignmentsPerCycle);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : Infinity;
      const assignees = configuredAssignees();
      const counts = new Map(assignees.map(name => [normalizeName(name), 0]));
      const seen = new Set();
      const table = demands[0]?.row?.closest('table');
      if (demands.length && Number.isFinite(limit)) {
        const headers = [...(table?.querySelectorAll('thead th') || [])];
        const col = headers.findIndex(h => normalizeName(normalizedText(h)) === 'responsavel');
        if (col < 0) { log('Limite: coluna Responsável não identificada; atribuição pausada.'); return {count: demands.length, assigned: 0}; }
        for (const row of table.querySelectorAll('tbody tr')) {
          const status = row.querySelector('button[x-ref="trigger"][title="Pendente"], button[x-ref="trigger"][title="Em andamento"]');
          if (!status) continue;
          const cell = row.cells[col];
          const trigger = cell?.querySelector('button[x-ref="trigger"]');
          const name = normalizeName(trigger?.querySelector('span[title]')?.getAttribute('title') || normalizedText(trigger));
          if (!name) { log('Limite: responsável não identificado; atribuição pausada.'); return {count: demands.length, assigned: 0}; }
          if (counts.has(name)) counts.set(name, counts.get(name)+1);
          const id = row.querySelector('form[action*="/demandas/"]')?.getAttribute('action')?.match(/\/demandas\/(\d+)\//)?.[1] || row.id?.match(/\d+$/)?.[0];
          if (id && name !== 'livre') seen.add(id);
        }
        // Reserve unconfirmed requests across reloads, avoiding duplicate counting where IDs are visible.
        for (const [id, record] of Object.entries(attempts)) {
          const name = normalizeName(record.assignee);
          if (!seen.has(id) && counts.has(name) && ['attempting','submitted'].includes(record.status) && Date.now()-record.at < 120000) counts.set(name, counts.get(name)+1);
        }
        const paginated = [...document.querySelectorAll('a[href]')].some(a => { try { const u = new URL(a.href); return u.pathname === location.pathname && Number(u.searchParams.get('page')) > 1; } catch { return false; } });
        if (paginated || Number(new URL(location.href).searchParams.get('page')) > 1) { log('Limite: fila paginada; aumente a quantidade por página para contar todos os itens.'); return {count: demands.length, assigned: 0}; }
      }
      const stored = await chrome.storage.local.get('ghostAssigneeCursor');
      let cursor = Math.max(0, Number(stored.ghostAssigneeCursor) || 0) % assignees.length;
      for (const demand of demands) {
        if (isRecentlyAttempted(demand.id)) continue;
        let chosen = -1;
        for (let i=0;i<assignees.length;i++) { const j=(cursor+i)%assignees.length; if (counts.get(normalizeName(assignees[j])) < limit) { chosen=j; break; } }
        if (chosen < 0) break;
        const name = assignees[chosen];
        const started = await assignDemand(demand, name);
        if (started) { triggered++; counts.set(normalizeName(name), counts.get(normalizeName(name))+1); cursor=(chosen+1)%assignees.length; await chrome.storage.local.set({ghostAssigneeCursor:cursor}); }
      }
    } else if (newlySeen.length) {
      log("Demandas livres detectadas; atribuição automática está desativada.");
    }

    return { count: demands.length, assigned: triggered };
    } finally { scanRunning = false; }
  }

  function pageIsBusy() {
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return true;
    const openPanels = [...document.querySelectorAll('[x-show="open"]')];
    if (openPanels.some(isVisible)) return true;
    const visibleDialogs = [...document.querySelectorAll('[role="dialog"], dialog[open]')];
    if (visibleDialogs.some(isVisible)) return true;
    return false;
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

    // Protege uma interação recente, mas nunca deixa um campo/menu aberto bloquear o refresh indefinidamente.
    const interactionIsRecent = Date.now() - lastUserInteractionAt < 4000;
    const maxDeferralReached = refreshDueAt > 0 && Date.now() >= refreshDueAt + 12000;
    if ((scanRunning || (pageIsBusy() && interactionIsRecent)) && !maxDeferralReached) {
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
    const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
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
    settings = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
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
        message: `${result.count} demanda(s) livre(s) identificada(s); ${result.assigned} tentativa(s) de atribuição iniciada(s).`
      }));
      return true;
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some((key) => key in DEFAULTS)) {
      void startMonitor().catch(error => log("Falha no monitor:", error));
    }
  });

  ["pointerdown", "keydown", "input", "change"].forEach((eventName) => {
    document.addEventListener(eventName, () => { lastUserInteractionAt = Date.now(); }, true);
  });

  void initialize().catch(error => log("Falha na inicialização:", error));
})();
