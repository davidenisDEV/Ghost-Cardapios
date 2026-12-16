/* Shared settings for the read-only demand monitor. No assignment settings. */
(() => {
  const DEFAULTS = Object.freeze({
    monitoringEnabled: false,
    applyDateRange: true,
    applyStatuses: true,
    notify: true,
    sound: false,
    refreshSeconds: 30,
    perPage: "50",
    theme: "light"
  });
  function installationChanges(current) {
    const missing = {};
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (current[key] === undefined) missing[key] = value;
    }
    // Explicitly disable old versions' toggle even if previously stored as true.
    // The new monitor never reads it or executes any assignment.
    if (current.autoAssign !== false) missing.autoAssign = false;
    return missing;
  }
  globalThis.GhostDemandConfig = { DEFAULTS, installationChanges };
})();
