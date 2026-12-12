import { bindDiagnostics } from "./dependencies/diagnostics.js";
import { applyI18n, t } from "./i18n.js";
import { initTooltips } from "./tooltipInitializer.js";
import { renderSkeleton } from "./dependencies/layout.js";
import {
  initialTools,
  createVersionState,
  SNAPSHOT_KEY,
} from "./dependencies/state.js";
import { bindMenu } from "./dependencies/menu.js";
import { bindProgress } from "./dependencies/progress.js";
import { createView } from "./dependencies/view.js";
import { createChecks } from "./dependencies/checks.js";
import { bindActions } from "./dependencies/actions.js";
import { getOperation } from "./dependencies/store.js";
export {
  summarizeToolsState,
  resolvePendingToolUpdates,
  installAllTools,
} from "./dependencies/model.js";
const TOOLS_REFRESH_STALE_MS = 20_000;
const ADVANCED_SESSION_KEY = "toolsDependenciesAdvancedOpen";
const contexts = new Set();

function createContext(section) {
  const elements = renderSkeleton(section);
  const tools = initialTools();
  const state = {
    tools,
    location: "",
    defaultLocation: "",
    platform: "",
    isDefaultLocation: true,
    notice: "",
    forcedOverallState: null,
    refreshPromise: null,
    checkPromise: null,
    requestId: 0,
    lastRefreshedAt: 0,
    active: true,
    disposed: false,
    cooldowns: new Map(),
    openMenuId: null,
    menuTrigger: null,
  };
  const cleanups = [];
  const on = (target, type, listener, options) => {
    target?.addEventListener(type, listener, options);
    cleanups.push(() => target?.removeEventListener(type, listener, options));
  };

  const announce = (message) => {
    if (!state.active || !elements.live) return;
    elements.live.textContent = "";
    const schedule =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : (callback) => window.setTimeout(callback, 0);
    schedule(() => {
      if (state.active && elements.live) elements.live.textContent = message;
    });
  };

  const setLocationError = (message = "") => {
    elements.locationError.textContent = message;
    elements.locationError.hidden = !message;
  };

  const scope = {
    cleanups,
    state,
    elements,
    section,
    on,
    announce,
    setLocationError,
  };
  const { closeMenu, rebuildMenu } = bindMenu(scope);
  const { renderProgress } = bindProgress(scope);
  const { render, batchTargets, updateCounter } = createView({
    ...scope,
    rebuildMenu,
    renderProgress,
  });
  const { applyVersions } = createVersionState({ state, updateCounter });
  const { refresh, checkUpdates, checkIfDue } = createChecks({
    ...scope,
    render,
    updateCounter,
    applyVersions,
  });
  const diagnostics = bindDiagnostics({
    ...scope,
    refresh,
    checkUpdates,
    render,
  });
  state.updateDiagnostics = diagnostics.updateButtons;
  const { executeBatch } = bindActions({
    ...scope,
    render,
    refresh,
    checkUpdates,
    closeMenu,
  });
  on(window, "tools:operation", () => {
    const active = getOperation()?.id;
    state.tools.forEach((tool) => {
      tool.isUpdating =
        tool.id === active || (active === "ffmpeg" && tool.id === "ffprobe");
    });
    render();
  });
  on(window, "tools:status", (event) => {
    if (state.refreshPromise || !event.detail?.raw) return;
    state.lastRefreshedAt = Date.now();
    applyVersions(event.detail.raw);
    state.forcedOverallState = null;
    render();
  });
  for (const action of ["install", "repair", "update"]) {
    on(section.querySelector("#tools-batch-" + action), "click", () =>
      executeBatch(batchTargets(action), action),
    );
  }

  const setAdvancedOpen = (open) => {
    elements.advancedToggle.setAttribute("aria-expanded", String(open));
    elements.advancedPanel.hidden = !open;
    if ("inert" in elements.advancedPanel) {
      elements.advancedPanel.inert = !open;
    }
    try {
      sessionStorage.setItem(ADVANCED_SESSION_KEY, open ? "1" : "0");
    } catch {}
  };

  on(section.querySelector("#tools-report"), "click", async () => {
    try {
      const report = state.tools
        .map((tool) =>
          [
            tool.displayName,
            tool.currentVersion,
            tool.status,
            tool.source,
            tool.error,
            tool.executablePath,
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n");
      await navigator.clipboard.writeText(report + "\n" + diagnostics.report());
      state.notice = t("tools.reportCopied");
    } catch {
      state.notice = t("tools.copyFailed");
    }
    render();
  });
  on(elements.checkButton, "click", () => checkUpdates());
  on(elements.advancedToggle, "click", () => {
    setAdvancedOpen(
      elements.advancedToggle.getAttribute("aria-expanded") !== "true",
    );
  });
  on(window, "online", () => {
    state.forcedOverallState = null;
    render();
  });
  on(window, "offline", () => {
    closeMenu();
    render();
  });
  on(window, "i18n:changed", () => {
    applyI18n(section);
    render();
  });

  const ctx = {
    state,
    checkIfDue,
    refresh,
    activate() {
      state.active = true;
      render();
    },
    deactivate() {
      state.active = false;
      state.forcedOverallState = null;
      state.requestId += 1;
      closeMenu();
    },
    destroy() {
      if (state.disposed) return;
      state.disposed = true;
      state.active = false;
      state.forcedOverallState = null;
      state.requestId += 1;
      closeMenu();
      cleanups
        .splice(0)
        .reverse()
        .forEach((cleanup) => cleanup());
      contexts.delete(ctx);
      delete section.__toolsInfoCtx;
    },
  };
  contexts.add(ctx);
  section.__toolsInfoCtx = ctx;

  let advancedOpen = false;
  try {
    advancedOpen = sessionStorage.getItem(ADVANCED_SESSION_KEY) === "1";
  } catch {}
  setAdvancedOpen(advancedOpen);
  render();
  applyI18n(section);
  initTooltips();
  return ctx;
}

export async function refreshToolsInfoState(options = {}) {
  const section = document.getElementById("tools-info");
  if (!section) return;
  const context = section.__toolsInfoCtx || createContext(section);
  context.activate();
  await context.refresh(options);
  context.checkIfDue();
}

export async function renderToolsInfo(options = {}) {
  return refreshToolsInfoState(options);
}

export function isToolsInfoStale(maxAgeMs = TOOLS_REFRESH_STALE_MS) {
  const section = document.getElementById("tools-info");
  const timestamp = section?.__toolsInfoCtx?.state?.lastRefreshedAt || 0;
  return Date.now() - timestamp > maxAgeMs;
}

export function deactivateToolsInfo() {
  document.getElementById("tools-info")?.__toolsInfoCtx?.deactivate();
}

export function destroyToolsInfo() {
  document.getElementById("tools-info")?.__toolsInfoCtx?.destroy();
}

export function __resetToolsInfoForTests() {
  Array.from(contexts).forEach((context) => context.destroy());
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
    sessionStorage.removeItem(ADVANCED_SESSION_KEY);
  } catch {}
}
