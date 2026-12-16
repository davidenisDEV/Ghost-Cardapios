(() => {
  // Do not refresh or assign while viewing/editing an individual demand.
  if (location.pathname.replace(/\/$/, "") !== "/fluxo-de-trabalho/producao-de-cardapio") return;
  if (window.__ghostCardapiosLoaded) return;
  window.__ghostCardapiosLoaded = true;

  const { DEFAULTS, normalizeName, recipients, assignmentError, useSelfButton } = globalThis.GhostDemandConfig;
  const MONITOR_KEYS = Object.keys(DEFAULTS).filter(key => key !== "theme");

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
    attempts = Object.fromEntries(Object.entries(stored.ghostAttempts || {}).filter(([, record]) => record?.at && Date.now() - record.at < 120000));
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

  function configuredAssignees() { return recipients(settings); }

  function responsibleName(row) {
    const table = row?.closest("table");
    const headers = [...(table?.querySelectorAll("thead th") || [])];
    const column = headers.findIndex(h => normalizeName(normalizedText(h)) === "responsavel");
    const trigger = column >= 0 ? row.cells?.[column]?.querySelector('button[x-ref="trigger"]') : null;
    const label = trigger?.querySelector("span[title]") || trigger?.querySelector("span.truncate");
    return label?.getAttribute("title") || normalizedText(label);
  }

  function findCurrentRow(demand) {
    if (demand.row?.isConnected) return demand.row;
    if (demand.row?.id) {
      const replacement = document.getElementById(demand.row.id);
      if (replacement) return replacement;
    }
    const reference = [...document.querySelectorAll('tr [href], tr form[action], [role="row"] [href], [role="row"] form[action]')]
      .find(el => (el.getAttribute("href") || el.getAttribute("action") || "").match(/\/demandas\/(\d+)(?:[/?#]|$)/)?.[1] === demand.id);
    return reference?.closest('tr, [role="row"]') || null;
  }

  async function allowedToSubmit(demand, assigneeName, cycle) {
    const current = { ...DEFAULTS, ...(await chrome.storage.local.get(MONITOR_KEYS)) };
    return cycle === generation && current.monitoringEnabled && current.autoAssign &&
      !assignmentError(current) && current.assignmentMode === settings.assignmentMode &&
      normalizeName(current.profileName) === normalizeName(settings.profileName) &&
      recipients(current).some(name => normalizeName(name) === normalizeName(assigneeName)) &&
      demand.button.isConnected && !demand.button.disabled && isVisible(demand.button) &&
      isPendingFree(demand.form);
  }

  async function waitForElement(getter, timeoutMs = 7000, message = "O seletor de responsáveis não respondeu a tempo.") {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const result = getter();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(message);
  }

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function assignThroughUserPicker(demand, assigneeName, cycle) {
    const wrapper = demand.form.closest("[x-data]");
    const trigger = wrapper?.querySelector('button[x-ref="trigger"]');
    if (!trigger) throw new Error("Seletor de responsáveis não encontrado.");
    if (!await allowedToSubmit(demand, assigneeName, cycle)) throw new Error("Demanda não está mais livre ou monitor pausado.");
    trigger.click();
    let submitted = false;
    try {
      const pickerForm = await waitForElement(() =>
        [...document.querySelectorAll('form[data-controller="user-select"]')]
          .find(form => isVisible(form) && (form.getAttribute("action") || "").match(/\/demandas\/(\d+)\/atualizar-contexto(?:[/?#]|$)/)?.[1] === demand.id),
        7000, "Seletor não abriu. Confira a permissão da sua conta no CW Engine."
      );
      const searchInput = pickerForm.querySelector('[data-user-select-target="input"]');
      const results = pickerForm.querySelector('[data-user-select-target="results"]');
      if (!searchInput || !results) throw new Error("O seletor abriu sem os campos de busca esperados.");

      searchInput.focus();
      setInputValue(searchInput, assigneeName);
      const target = normalizeName(assigneeName);
      const option = await waitForElement(() => {
        const error = pickerForm.querySelector('[data-user-select-target="error"]');
        if (isVisible(error) && normalizedText(error)) throw new Error("O CW Engine retornou um erro na busca de responsáveis.");
        const clickable = [...results.querySelectorAll('button, [role="option"], a')]
          .filter(el => isVisible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true");
        // Match the full name or an explicit child label, never a prefix of a longer name.
        const matches = clickable.filter(el => normalizeName(normalizedText(el)) === target ||
          [...el.querySelectorAll('[title], span, p, strong, div')].some(label =>
            normalizeName(label.getAttribute("title") || normalizedText(label)) === target));
        if (matches.length > 1) throw new Error("Mais de um responsável corresponde ao nome informado.");
        return matches[0] || null;
      }, 9000, "Responsável não encontrado. Confira o nome exato e sua permissão para atribuir.");

      if (!await allowedToSubmit(demand, assigneeName, cycle)) throw new Error("Demanda não está mais livre ou monitor pausado.");
      option.click();
      submitted = true;
    } finally {
      if (!submitted) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
  }

  async function confirmAfterClick(demand, attemptTime, assigneeName, self) {
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      await new Promise(resolve => setTimeout(resolve, 200));
      const row = findCurrentRow(demand);
      const actualName = responsibleName(row);
      const normalized = normalizeName(actualName);
      if (!normalized || normalized === "livre") continue;
      if (normalized === normalizeName(assigneeName)) {
        attempts[demand.id] = { at: attemptTime, status: "confirmed", assignee: assigneeName };
        await persistState();
        await addHistory("Atribuição confirmada", `ID ${demand.id} · responsável: ${actualName}`, demand.id);
        notify("Ghost Cardápios · Atribuição confirmada", `${demand.client} foi atribuído a ${actualName}.`);
        return true;
      }
      // Could be another collaborator winning the race, or a mismatched account name.
      // The site is authoritative; never substitute the actual responsible.
      attempts[demand.id] = { at: attemptTime, status: "conflict", assignee: assigneeName };
      await persistState();
      await addHistory("Responsável diferente do esperado", `ID ${demand.id} · esperado: ${assigneeName} · encontrado: ${actualName}. ${self ? "Confira seu perfil e a conta conectada." : "Demanda já atribuída por outro usuário ou pelo servidor."}`, demand.id);
      if (self) {
        settings.monitoringEnabled = false;
        await chrome.storage.local.set({ monitoringEnabled: false });
        stopTimers();
        notify("Ghost Cardápios · Confira seu perfil", "O responsável exibido não coincide com o nome configurado. Monitoramento pausado.");
      }
      return false;
    }
    attempts[demand.id] = { at: attemptTime, status: "submitted", assignee: assigneeName };
    await persistState();
    await addHistory("Solicitação ainda sem confirmação", `ID ${demand.id} · destino: ${assigneeName}. Confira na fila antes de tentar novamente.`, demand.id);
    return true;
  }

  async function assignDemand(demand, assigneeName) {
    const cycle = generation;
    if (isRecentlyAttempted(demand.id) || !await allowedToSubmit(demand, assigneeName, cycle)) return false;

    const attemptTime = Date.now();
    attempts[demand.id] = { at: attemptTime, status: "attempting", assignee: assigneeName };
    await persistState();
    const self = useSelfButton(settings, assigneeName);
    const method = self ? "ME ATRIBUIR" : "seletor de responsáveis";
    await addHistory("Demanda livre identificada", `ID ${demand.id} · destino: ${assigneeName} · via ${method}`, demand.id);

    try {
      if (self) {
        if (!await allowedToSubmit(demand, assigneeName, cycle)) throw new Error("Demanda não está mais livre ou monitor pausado.");
        demand.button.click();
      } else {
        await assignThroughUserPicker(demand, assigneeName, cycle);
      }
      return await confirmAfterClick(demand, attemptTime, assigneeName, self);
    } catch (error) {
      attempts[demand.id] = { at: attemptTime, status: "error", assignee: assigneeName };
      await persistState();
      const detail = `ID ${demand.id} · ${assigneeName} · via ${method}: ${error.message}`;
      await addHistory("Falha ao tentar atribuir demanda", detail, demand.id);
      notify("Ghost Cardápios · Erro de atribuição", detail);
      return false;
    }
  }

  async function scan() {
    if (!settings.monitoringEnabled || scanRunning) return { count: 0, assigned: 0 };
    scanRunning = true;
    try {
      // A single assignment cycle per browser origin, even with multiple queue tabs.
      if (navigator.locks?.request) {
        return await navigator.locks.request("ghost-demand-monitor", { ifAvailable: true }, lock =>
          lock ? scanQueue() : { count: 0, assigned: 0, message: "Outra aba do Ghost está verificando a fila." });
      }
      return await scanQueue();
    } finally { scanRunning = false; }
  }

  async function scanQueue() {
    if (!settings.monitoringEnabled) return { count: 0, assigned: 0 };
    const scanGeneration = generation;
    await loadState();
    if (scanGeneration !== generation) return { count: 0, assigned: 0 };
    // Never start automatic assignments without an explicitly configured personal profile.
    const configurationError = settings.autoAssign ? assignmentError(settings) : "";
    if (configurationError) {
      log(configurationError);
      return { count: 0, assigned: 0, message: configurationError };
    }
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
          const name = normalizeName(responsibleName(row));
          if (!name) { log('Limite: responsável não identificado; atribuição pausada.'); return {count: demands.length, assigned: 0}; }
          if (counts.has(name)) counts.set(name, counts.get(name)+1);
          const id = row.querySelector('form[action*="/demandas/"]')?.getAttribute('action')?.match(/\/demandas\/(\d+)\//)?.[1] || row.id?.match(/\d+$/)?.[0];
          if (id && name !== 'livre') seen.add(id);
        }
        // Reserve recent requests across reloads, avoiding duplicate counting where IDs are visible.
        for (const [id, record] of Object.entries(attempts)) {
          const name = normalizeName(record.assignee);
          if (!seen.has(id) && counts.has(name) && ['attempting','submitted','confirmed'].includes(record.status) && Date.now()-record.at < 120000) counts.set(name, counts.get(name)+1);
        }
        const paginated = [...document.querySelectorAll('a[href]')].some(a => { try { const u = new URL(a.href); return u.pathname === location.pathname && Number(u.searchParams.get('page')) > 1; } catch { return false; } });
        if (paginated || Number(new URL(location.href).searchParams.get('page')) > 1) { log('Limite: fila paginada; aumente a quantidade por página para contar todos os itens.'); return {count: demands.length, assigned: 0}; }
      }
      const stored = await chrome.storage.local.get('ghostAssigneeCursor');
      let cursor = Math.max(0, Number(stored.ghostAssigneeCursor) || 0) % assignees.length;
      for (const demand of demands) {
        if (scanGeneration !== generation || !settings.monitoringEnabled || !settings.autoAssign) break;
        if (isRecentlyAttempted(demand.id)) continue;
        let chosen = -1;
        for (let i=0;i<assignees.length;i++) { const j=(cursor+i)%assignees.length; if (counts.get(normalizeName(assignees[j])) < limit) { chosen=j; break; } }
        if (chosen < 0) break;
        const name = assignees[chosen];
        const started = await assignDemand(demand, name);
        if (started) { triggered++; counts.set(normalizeName(name), counts.get(normalizeName(name))+1); cursor=(chosen+1)%assignees.length; await chrome.storage.local.set({ghostAssigneeCursor:cursor}); }
        else break; // Do not repeat the same failure for every card in the cycle.
      }
    } else if (newlySeen.length) {
      log("Demandas livres detectadas; atribuição automática está desativada.");
    }

    return { count: demands.length, assigned: triggered };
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

    // Não interrompe uma atribuição em andamento; as pesquisas têm prazo definido. Interações manuais têm adiamento limitado.
    const interactionIsRecent = Date.now() - lastUserInteractionAt < 4000;
    const maxDeferralReached = refreshDueAt > 0 && Date.now() >= refreshDueAt + 12000;
    if (scanRunning || ((pageIsBusy() && interactionIsRecent) && !maxDeferralReached)) {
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
        message: result.message || `${result.count} demanda(s) livre(s) identificada(s); ${result.assigned} tentativa(s) de atribuição iniciada(s).`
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
    document.addEventListener(eventName, () => { lastUserInteractionAt = Date.now(); }, true);
  });

  void initialize().catch(error => log("Falha na inicialização:", error));
})();
