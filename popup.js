const { DEFAULTS, cleanName, uniqueNames, assignmentError } = globalThis.GhostDemandConfig;

const $ = (id) => document.getElementById(id);
let currentTab = null;
let saving = false;
let ready = false;

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;
  return currentTab;
}

function showFeedback(message, isError = false, target = "feedback") {
  const node = $(target);
  if (!node) return;
  node.textContent = message;
  node.style.color = isError ? "#d04444" : "#159766";
}

function applyTheme(theme) {
  const normalized = theme === "dark" ? "dark" : "light";
  document.body.dataset.theme = normalized;
  const button = $("themeToggle");
  if (button) {
    button.textContent = normalized === "dark" ? "☀" : "☾";
    button.setAttribute("aria-label", normalized === "dark" ? "Ativar tema claro" : "Ativar tema escuro");
    button.title = normalized === "dark" ? "Ativar tema claro" : "Ativar tema escuro";
  }
}

async function renderHistory() {
  const { ghostHistory = [] } = await chrome.storage.local.get("ghostHistory");
  const list = $("historyList");
  if (!ghostHistory.length) {
    list.innerHTML = '<p class="empty-history">Nenhuma atividade registrada.</p>';
    return;
  }
  list.replaceChildren();
  for (const item of ghostHistory.slice(0, 8)) {
    const article = document.createElement("div");
    article.className = "history-item";
    const title = document.createElement("strong");
    title.textContent = item.title || "Atividade identificada";
    const detail = document.createElement("span");
    const date = item.at ? new Date(item.at).toLocaleString("pt-BR") : "";
    detail.textContent = [item.detail, date].filter(Boolean).join(" · ");
    article.append(title, detail);
    list.append(article);
  }
}

function showWorkspace(workspace) {
  const demands = workspace === "demands";
  const extractor = workspace === "extractor";
  const macros = workspace === "macros";
  $("macrosWorkspace").classList.toggle("hidden", !macros);
  $("macrosTab").classList.toggle("active", macros);
  $("macrosTab").setAttribute("aria-selected", String(macros));
  if (macros && !$("macrosFrame").getAttribute("src")) $("macrosFrame").src = chrome.runtime.getURL("macros/manager.html");
  $("demandWorkspace").classList.toggle("hidden", !demands);
  $("extractorWorkspace").classList.toggle("hidden", !extractor);
  $("advancedWorkspace").classList.toggle("hidden", workspace !== "advanced");
  $("demandsTab").classList.toggle("active", demands);
  $("extractorTab").classList.toggle("active", extractor);
  $("advancedTab").classList.toggle("active", workspace === "advanced");
  $("demandsTab").setAttribute("aria-selected", String(demands));
  $("extractorTab").setAttribute("aria-selected", String(extractor));
  $("advancedTab").setAttribute("aria-selected", String(workspace === "advanced"));
  if (extractor && !$("extractorFrame").getAttribute("src")) {
    $("extractorFrame").src = chrome.runtime.getURL("extrator.html");
  }
}

$("demandsTab").addEventListener("click", () => showWorkspace("demands"));
$("extractorTab").addEventListener("click", () => showWorkspace("extractor"));
$("macrosTab").addEventListener("click", () => showWorkspace("macros"));
$("advancedTab").addEventListener("click", () => showWorkspace("advanced"));

function parseAssignees(value) {
  const names = String(value || "")
    .split(/[\r\n,;]+/)
    .map((name) => name.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return uniqueNames(names);
}

function renderAssignmentMode() {
  const team = $("assignmentMode").value === "team";
  $("teamSettings").classList.toggle("hidden", !team);
  $("assignmentModeHint").textContent = team
    ? "Distribui demandas entre os nomes abaixo, respeitando o limite por pessoa."
    : "Usa diretamente ME ATRIBUIR, independente do nome do colaborador.";
}
$("assignmentMode").addEventListener("change", renderAssignmentMode);

async function loadSettings() {
  const saved = await chrome.storage.local.get([...Object.keys(DEFAULTS), "settingsSavedAt", "ghostLastRefreshAt"]);
  const settings = { ...DEFAULTS, ...saved };
  document.querySelector(".version").textContent = chrome.runtime.getManifest().version;
  for (const key of ["autoAssign", "applyDateRange", "applyStatuses", "notify", "sound"]) {
    $(key).checked = Boolean(settings[key]);
  }
  $("refreshSeconds").value = Math.min(300, Math.max(5, Number(settings.refreshSeconds) || 30));
  $("perPage").value = settings.perPage || "50";
  $("maxAssignmentsPerCycle").value = String(settings.maxAssignmentsPerCycle ?? 2);
  const legacyNames = uniqueNames(settings.assignees);
  $("assignees").value = legacyNames.join("\n");
  $("assignmentMode").value = settings.assignmentMode === "team" ? "team" : "personal";
  $("profileName").value = cleanName(settings.profileName);
  $("profileState").textContent = cleanName(settings.profileName) ? "Perfil configurado" : "Configuração necessária";
  $("profileHint").textContent = cleanName(settings.profileName)
    ? "Perfil salvo neste navegador. Confira se corresponde à conta do Engine."
    : "Informe e salve seu próprio nome antes de ativar a atribuição. Os nomes de versões antigas não identificam sua conta.";
  renderAssignmentMode();
  $("monitorToggle").textContent = settings.monitoringEnabled ? "Pausar monitoramento" : "Ativar monitoramento";
  $("monitorToggle").classList.toggle("stop", settings.monitoringEnabled);
  $("statusDot").classList.toggle("active", settings.monitoringEnabled);
  $("statusTitle").textContent = settings.monitoringEnabled ? "Monitoramento ativo" : "Monitoramento pausado";
  applyTheme(settings.theme);
  $("settingsSavedLabel").textContent = saved.settingsSavedAt
    ? `Último salvamento: ${new Date(saved.settingsSavedAt).toLocaleString("pt-BR")}`
    : "Ainda não há registro de salvamento nesta instalação.";

  const tab = await getActiveTab();
  let onTarget = false;
  try { const url = new URL(tab?.url); onTarget = url.origin === "https://cw-engine-1.onrender.com" && url.pathname.replace(/\/$/, "") === "/fluxo-de-trabalho/producao-de-cardapio"; } catch (_) {}
  $("connectionText").textContent = onTarget
    ? "CW Engine identificado nesta aba."
    : "Abra a fila de produção do CW Engine para monitorar.";
  if (saved.ghostLastRefreshAt) {
    const refreshed = new Date(saved.ghostLastRefreshAt).toLocaleTimeString("pt-BR");
    $("connectionText").textContent += ` Último refresh: ${refreshed}.`;
  }
  await renderHistory();
}

function readForm() {
  const refresh = Number.parseInt($("refreshSeconds").value, 10);
  const maxAssignments = Number.parseInt($("maxAssignmentsPerCycle").value, 10);
  return {
    autoAssign: $("autoAssign").checked,
    applyDateRange: $("applyDateRange").checked,
    applyStatuses: $("applyStatuses").checked,
    notify: $("notify").checked,
    sound: $("sound").checked,
    refreshSeconds: Number.isFinite(refresh) ? Math.min(300, Math.max(5, refresh)) : 30,
    perPage: $("perPage").value,
    maxAssignmentsPerCycle: Number.isFinite(maxAssignments) ? Math.max(0, Math.min(100, maxAssignments)) : 2,
    assignees: parseAssignees($("assignees").value),
    profileName: cleanName($("profileName").value),
    assignmentMode: $("assignmentMode").value
  };
}

async function saveSettings(extra = {}, feedbackTarget = "feedback") {
  if (!ready || saving) throw new Error("Aguarde o carregamento ou salvamento atual.");
  saving = true;
  try {
  const formSettings = readForm();
  const previous = await chrome.storage.local.get(["monitoringEnabled", "profileName", "assignmentMode"]);
  const settings = { ...formSettings, ...extra, settingsSavedAt: Date.now() };
  // Do not resume automatically when editing the account or assignment mode while monitoring.
  if (previous.monitoringEnabled && (cleanName(previous.profileName) !== settings.profileName || previous.assignmentMode !== settings.assignmentMode)) {
    settings.monitoringEnabled = false;
  }
  const willMonitor = settings.monitoringEnabled ?? Boolean(previous.monitoringEnabled);
  const error = willMonitor && settings.autoAssign ? assignmentError(settings) : "";
  if (error) {
    if (!settings.profileName) showWorkspace("demands");
    else showWorkspace("advanced");
    throw new Error(error);
  }
  await chrome.storage.local.set(settings);
  await loadSettings();
  return settings;
  } finally { saving = false; }
}

$("saveButton").addEventListener("click", async () => {
  try {
    const result = await saveSettings();
    showFeedback(result.monitoringEnabled === false ? "Configurações salvas. Ative o monitoramento novamente." : "Configurações salvas no armazenamento local do Chrome.");
  } catch (error) {
    showFeedback(error.message, true, $("advancedWorkspace").classList.contains("hidden") ? "feedback" : "advancedFeedback");
  }
});

$("saveAdvancedButton").addEventListener("click", async () => {
  try {
    const result = await saveSettings({}, "advancedFeedback");
    showFeedback(result.monitoringEnabled === false ? "Configurações salvas. Ative o monitoramento novamente." : "Configurações avançadas salvas e persistidas.", false, "advancedFeedback");
  } catch (error) {
    showFeedback(error.message, true, $("advancedWorkspace").classList.contains("hidden") ? "feedback" : "advancedFeedback");
  }
});

$("themeToggle").addEventListener("click", async () => {
  const nextTheme = document.body.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
  await chrome.storage.local.set({ theme: nextTheme });
});

$("monitorToggle").addEventListener("click", async () => {
  const { monitoringEnabled = false } = await chrome.storage.local.get("monitoringEnabled");
  const next = !monitoringEnabled;
  try {
    if (!next) {
      // A pause must always succeed, even with unsaved or invalid profile fields.
      await chrome.storage.local.set({ monitoringEnabled: false });
      await loadSettings();
    } else {
      await saveSettings({ monitoringEnabled: true });
    }
  } catch (error) {
    showFeedback(error.message, true, $("advancedWorkspace").classList.contains("hidden") ? "feedback" : "advancedFeedback");
    return;
  }
  showFeedback(next ? "Monitoramento ativado e salvo. Abra ou recarregue a fila do CW Engine se necessário." : "Monitoramento pausado e salvo.");
});

$("scanButton").addEventListener("click", async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return showFeedback("Nenhuma aba ativa encontrada.", true);
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "GHOST_SCAN_NOW" });
    showFeedback(response?.message || "Verificação solicitada.", response?.ok === false);
  } catch (_) {
    showFeedback("Abra a página de produção de cardápios do CW Engine.", true);
  }
});

$("clearHistory").addEventListener("click", async () => {
  await chrome.storage.local.set({ ghostHistory: [] });
  await renderHistory();
  showFeedback("Histórico limpo.");
});

const controls = ["saveButton", "saveAdvancedButton", "monitorToggle"];
controls.forEach(id => $(id).disabled = true);
loadSettings().then(() => { ready = true; controls.forEach(id => $(id).disabled = false); }).catch(error => showFeedback(`Erro ao carregar: ${error.message}`, true));
