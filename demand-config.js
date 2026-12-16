/* Shared profile and settings for all Ghost Cardápios demand contexts. */
(() => {
  const DEFAULTS = Object.freeze({
    monitoringEnabled: false,
    autoAssign: true,
    applyDateRange: true,
    applyStatuses: true,
    notify: true,
    sound: false,
    refreshSeconds: 30,
    perPage: "50",
    // Legacy storage key retained for compatibility: this is a per-person active limit.
    maxAssignmentsPerCycle: 2,
    assignees: [],
    assignmentMode: "personal",
    profileName: "",
    theme: "light"
  });
  const cleanName = value => String(value || "").replace(/\s+/g, " ").trim();
  const normalizeName = value => cleanName(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function uniqueNames(raw) {
    const names = new Map();
    for (const value of Array.isArray(raw) ? raw : []) {
      const name = cleanName(value);
      if (name && !names.has(normalizeName(name))) names.set(normalizeName(name), name);
    }
    return [...names.values()].slice(0, 20);
  }
  function recipients(settings) {
    const profile = cleanName(settings.profileName);
    if (!profile) return [];
    return settings.assignmentMode === "team" ? uniqueNames(settings.assignees) : [profile];
  }
  function assignmentError(settings) {
    if (!cleanName(settings.profileName)) return "Informe seu nome de responsável no CW Engine (aba Demandas).";
    if (!["personal", "team"].includes(settings.assignmentMode)) return "Selecione um modo de atribuição válido.";
    if (!recipients(settings).length) return "Informe os responsáveis na aba Avançado.";
    return "";
  }
  function useSelfButton(settings, recipient) {
    const profile = normalizeName(settings.profileName);
    return Boolean(profile && profile === normalizeName(recipient));
  }
  function installationChanges(current) {
    const missing = {};
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (current[key] === undefined) missing[key] = value;
    }
    if (current.assignmentMode === undefined && uniqueNames(current.assignees).length > 1) {
      missing.assignmentMode = "team";
    }
    // A legacy recipient list does not prove which account is logged in.
    const merged = {...DEFAULTS, ...current, ...missing};
    if (merged.monitoringEnabled && merged.autoAssign && assignmentError(merged)) missing.monitoringEnabled = false;
    return missing;
  }
  globalThis.GhostDemandConfig = { DEFAULTS, cleanName, normalizeName, uniqueNames, recipients, assignmentError, useSelfButton, installationChanges };
})();
