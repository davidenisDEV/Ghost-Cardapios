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
  assignees: ["David Denis"],
  theme: "light"
};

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
  return [...new Set(names)].slice(0, 20);
}

async function loadSettings() {
  const saved = await chrome.storage.local.get([...Object.keys(DEFAULTS), "settingsSavedAt", "ghostLastRefreshAt"]);
  const settings = { ...DEFAULTS, ...saved };
  document.querySelector(".version").textContent = chrome.runtime.getManifest().version;
  for (const key of ["autoAssign", "applyDateRange", "applyStatuses", "notify", "sound"]) {
    $(key).checked = Boolean(settings[key]);
  }
  $("refreshSeconds").value = Math.min(300, Math.max(5, Number(settings.refreshSeconds) || 30));
  $("perPage").value = settings.perPage || "50";
  $("maxAssignmentsPerCycle").value = String(settings.maxAssignmentsPerCycle ?? 5);
  $("assignees").value = (Array.isArray(settings.assignees) && settings.assignees.length ? settings.assignees : ["David Denis"]).join("\n");
  $("monitorToggle").textContent = settings.monitoringEnabled ? "Pausar monitoramento" : "Ativar monitoramento";
  $("monitorToggle").classList.toggle("stop", settings.monitoringEnabled);
  $("statusDot").classList.toggle("active", settings.monitoringEnabled);
  $("statusTitle").textContent = settings.monitoringEnabled ? "Monitoramento ativo" : "Monitoramento pausado";
  applyTheme(settings.theme);
  $("settingsSavedLabel").textContent = saved.settingsSavedAt
    ? `Último salvamento: ${new Date(saved.settingsSavedAt).toLocaleString("pt-BR")}`
    : "Ainda não há registro de salvamento nesta instalação.";

  const tab = await getActiveTab();
  const onTarget = Boolean(tab?.url?.startsWith("https://cw-engine-1.onrender.com/fluxo-de-trabalho/producao-de-cardapio"));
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
    maxAssignmentsPerCycle: Number.isFinite(maxAssignments) ? Math.max(0, Math.min(100, maxAssignments)) : 5,
    assignees: parseAssignees($("assignees").value)
  };
}

async function saveSettings(extra = {}, feedbackTarget = "feedback") {
  if (!ready || saving) throw new Error("Aguarde o carregamento ou salvamento atual.");
  saving = true;
  try {
  const formSettings = readForm();
  if (!formSettings.assignees.length) {
    showFeedback("Informe pelo menos um responsável. David Denis pode ser usado como padrão.", true, feedbackTarget);
    throw new Error("A lista de responsáveis está vazia.");
  }
  const settings = { ...formSettings, ...extra, settingsSavedAt: Date.now() };
  await chrome.storage.local.set(settings);
  await loadSettings();
  return settings;
  } finally { saving = false; }
}

$("saveButton").addEventListener("click", async () => {
  try {
    await saveSettings();
    showFeedback("Configurações salvas no armazenamento local do Chrome.");
  } catch (error) {
    showFeedback(error.message, true);
  }
});

$("saveAdvancedButton").addEventListener("click", async () => {
  try {
    await saveSettings({}, "advancedFeedback");
    showFeedback("Configurações avançadas salvas e persistidas.", false, "advancedFeedback");
  } catch (error) {
    showFeedback(error.message, true, "advancedFeedback");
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
    await saveSettings({ monitoringEnabled: next });
  } catch (error) {
    showFeedback(error.message, true);
    return;
  }
  showFeedback(next ? "Monitoramento ativado e salvo. Abra ou recarregue a fila do CW Engine se necessário." : "Monitoramento pausado e salvo.");
});

$("scanButton").addEventListener("click", async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return showFeedback("Nenhuma aba ativa encontrada.", true);
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "GHOST_SCAN_NOW" });
    showFeedback(response?.message || "Verificação solicitada.");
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
