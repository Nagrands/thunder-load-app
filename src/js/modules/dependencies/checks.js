import { autoKey, BACKGROUND_KEY } from "./updateScheduler.js";
import { t, applyI18n } from "../i18n.js";
import { initTooltips } from "../tooltipInitializer.js";
import { getOperation, readVersions } from "./store.js";
import { normalizeUpdatesPayload, hasUpdate } from "./model.js";
import { saveSnapshot } from "./state.js";
// Do not let an old network response replace a newer local inventory.
function applyUpdate(tool, update) {
  if (!update || (!update.latest && !update.skipUpdates)) return false;
  if (update.current && tool.currentVersion !== update.current) return false;
  tool.skipUpdates = update.skipUpdates;
  tool.latestVersion = update.latest;
  tool.updateAvailable =
    tool.installed &&
    !tool.skipUpdates &&
    hasUpdate(tool.id, tool.currentVersion, tool.latestVersion);
  if (tool.installed && tool.currentVersion) {
    tool.status = tool.updateAvailable ? "update_available" : "installed";
  }
  tool.lastCheckedAt = Date.now();
  return true;
}

export function createChecks({
  state,
  elements,
  section,
  on,
  render,
  announce,
  updateCounter,
  setLocationError,
  applyVersions,
}) {
  const refreshLocation = async () => {
    const result = await window.electron?.tools?.getLocation?.();
    if (!result || result.success !== true || typeof result.path !== "string") {
      state.location = "";
      setLocationError(t("tools.location.unavailableDescription"));
      return;
    }
    state.location = result.path;
    state.defaultLocation =
      typeof result.defaultPath === "string" ? result.defaultPath : "";
    state.isDefaultLocation = result.isDefault === true;
    setLocationError("");
  };

  const refreshPlatform = async () => {
    const info =
      typeof window.electron?.getPlatformInfo === "function"
        ? await window.electron.getPlatformInfo().catch(() => null)
        : null;
    state.platform = String(info?.platform || "");
    const key =
      state.platform === "darwin"
        ? "tools.location.reveal.darwin"
        : state.platform === "win32"
          ? "tools.location.reveal.win32"
          : "tools.location.reveal.linux";
    const label = elements.locationReveal.querySelector("span");
    if (label) {
      label.dataset.i18n = key;
      label.textContent = t(key);
    }
    elements.locationReveal.dataset.i18nTitle = key;
    elements.locationReveal.dataset.i18nAria = key;
    elements.locationReveal.title = t(key);
    elements.locationReveal.setAttribute("aria-label", t(key));
  };

  const refresh = async ({ force = false } = {}) => {
    if (state.disposed || getOperation()) return;
    if (state.refreshPromise) return state.refreshPromise;
    if (!force && Date.now() - state.lastRefreshedAt < 1200) return;
    const requestId = ++state.requestId;
    state.tools.forEach((tool) => {
      tool.isChecking = true;
    });
    state.forcedOverallState = "checking";
    render();
    state.refreshPromise = (async () => {
      try {
        const [versions] = await Promise.all([
          readVersions({ force }),
          refreshLocation(),
          refreshPlatform(),
        ]);
        if (state.disposed || !state.active || requestId !== state.requestId) {
          return;
        }
        if (!applyVersions(versions)) {
          throw new Error("Invalid versions response");
        }
        state.forcedOverallState = null;
        state.lastRefreshedAt = Date.now();
      } catch (error) {
        if (requestId !== state.requestId || state.disposed) return;
        state.tools.forEach((tool) => {
          tool.status = "error";
          tool.error = error?.message || "refresh-failed";
          tool.lastCheckedAt = Date.now();
        });
        state.forcedOverallState = "error";
      } finally {
        state.tools.forEach((tool) => {
          tool.isChecking = false;
        });
        state.refreshPromise = null;
        if (requestId === state.requestId && !state.disposed && state.active) {
          applyI18n(section);
          render();
          initTooltips();
        }
      }
    })();
    return state.refreshPromise;
  };

  const checkUpdates = async (toolId = null) => {
    if (
      getOperation() ||
      state.checkPromise ||
      !navigator.onLine ||
      state.disposed
    )
      return;
    state.notice = "";
    const selected = state.tools.filter(
      (tool) => !tool.skipUpdates && (!toolId || tool.id === toolId),
    );
    selected.forEach((tool) => {
      tool.isChecking = true;
    });
    state.forcedOverallState = "checking";
    render();
    const requestId = ++state.requestId;
    state.checkPromise = (async () => {
      try {
        const payload = await window.electron?.tools?.checkUpdates?.({
          noCache: true,
          forceFetch: true,
          ...(toolId ? { toolId } : {}),
        });
        const updates = normalizeUpdatesPayload(payload);
        state.remoteOk =
          !!updates &&
          !updates.error &&
          Object.values(updates).some(
            (item) => item.latest && !item.skipUpdates,
          );
        if (!updates || updates.error) {
          throw new Error(updates?.error || "Invalid updates response");
        }
        if (state.disposed || !state.active || requestId !== state.requestId) {
          return;
        }
        for (const tool of selected) {
          if (!applyUpdate(tool, updates[tool.id]))
            state.notice = t("tools.checkFailed");
        }
        if (!toolId && !state.notice && state.remoteOk) {
          try {
            localStorage.setItem("toolsLastRemoteCheck", String(Date.now()));
          } catch {}
        }
        state.forcedOverallState = null;
        saveSnapshot(state.tools);
        updateCounter();
        announce(
          state.notice ||
            (state.tools.some((tool) => tool.updateAvailable)
              ? t("tools.status.updatesFound")
              : t("tools.status.upToDate")),
        );
      } catch {
        if (state.disposed || requestId !== state.requestId) return;
        state.notice = t("tools.checkFailed");
        state.forcedOverallState = null;
        announce(state.notice);
      } finally {
        selected.forEach((tool) => {
          tool.isChecking = false;
        });
        state.checkPromise = null;
        if (!state.disposed && state.active) render();
      }
    })();
    return state.checkPromise;
  };

  const auto = section.querySelector("#tools-auto-check");
  const background = section.querySelector("#tools-background");
  on(background, "change", () => {
    try {
      localStorage.setItem(BACKGROUND_KEY, background.checked ? "1" : "0");
      auto.disabled = background.checked;
      window.dispatchEvent(new CustomEvent("tools:schedule"));
    } catch {
      background.checked = !background.checked;
    }
    render();
  });
  on(elements.list, "change", (event) => {
    const input = event.target.closest("[data-auto-for]");
    if (!input) return;
    try {
      localStorage.setItem(
        autoKey(input.dataset.autoFor),
        input.checked ? "1" : "0",
      );
    } catch {
      input.checked = !input.checked;
    }
  });
  on(window, "tools:updates", (event) => {
    for (const tool of state.tools) {
      if (!tool.skipUpdates) applyUpdate(tool, event.detail?.[tool.id]);
    }
    saveSnapshot(state.tools);
    updateCounter();
    render();
  });
  function checkIfDue() {
    if (
      auto.disabled ||
      !auto.checked ||
      !state.active ||
      state.disposed ||
      state.refreshPromise
    )
      return;
    let last = 0;
    try {
      last = Number(localStorage.getItem("toolsLastRemoteCheck")) || 0;
    } catch {}
    if (Date.now() - last >= 86400000) void checkUpdates();
  }
  on(auto, "change", () => {
    try {
      localStorage.setItem("toolsAutoCheck", auto.checked ? "1" : "0");
    } catch {}
    checkIfDue();
  });

  return { refresh, checkUpdates, checkIfDue };
}
