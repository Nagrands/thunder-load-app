import { t, getLanguage } from "../i18n.js";
import { createButton } from "./controls.js";
import { getOperation } from "./store.js";

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  const unit = bytes >= 1024 ** 3 ? "GB" : "MB";
  const value = bytes / (unit === "GB" ? 1024 ** 3 : 1024 ** 2);
  return (
    value.toLocaleString(getLanguage(), { maximumFractionDigits: 1 }) +
    " " +
    unit
  );
}

export function bindDiagnostics({
  elements,
  section,
  state,
  on,
  refresh,
  checkUpdates,
  render,
}) {
  const panel = document.createElement("details");
  panel.className = "dependency-diagnostics";
  const title = document.createElement("summary");
  title.dataset.i18n = "tools.disk.title";
  title.textContent = t(title.dataset.i18n);
  const output = document.createElement("div");
  output.className = "dependency-diagnostics__results";
  output.setAttribute("role", "status");
  const check = createButton({
    id: "tools-diagnose",
    labelKey: "tools.disk.check",
    icon: "fa-solid fa-stethoscope",
  });
  const clean = createButton({
    id: "tools-clean-cache",
    labelKey: "tools.disk.clean",
    icon: "fa-solid fa-broom",
  });
  clean.hidden = true;
  const actions = document.createElement("div");
  actions.className = "dependency-toolbar";
  actions.append(check, clean, section.querySelector("#tools-report"));
  panel.append(title, output, actions);
  elements.panel.querySelector(".dependency-location").before(panel);
  let storage;
  let checking = false;
  let network = "";
  function show() {
    output.replaceChildren();
    function line(name, value, problem = false) {
      const row = document.createElement("div");
      const label = document.createElement("span");
      label.textContent = name;
      const result = document.createElement("strong");
      result.textContent = value;
      if (problem) result.className = "dependency-warning";
      row.append(label, result);
      output.append(row);
    }
    for (const tool of state.tools) {
      line(
        tool.displayName,
        tool.currentVersion || t("tools.version.unavailable"),
        !tool.installed || !tool.currentVersion,
      );
    }
    if (storage?.success) {
      line(
        t("tools.disk.platform"),
        ({ darwin: "macOS", win32: "Windows", linux: "Linux" }[
          storage.platform
        ] || storage.platform) +
          " · " +
          storage.arch,
      );
      line(
        t("tools.disk.access"),
        t(storage.writable ? "tools.disk.allowed" : "tools.disk.denied"),
        !storage.writable,
      );
      for (const field of ["installed", "backups", "temporary", "free"])
        line(t("tools.disk." + field), formatSize(storage[field]));
    } else if (storage)
      line(t("tools.disk.title"), t("tools.status.error"), true);
    if (network)
      line(t("tools.disk.network"), t(network), network !== "tools.summary.ok");
    clean.hidden = !(storage?.temporary > 0);
  }
  async function measure() {
    try {
      storage = await window.electron.tools.storage();
    } catch {
      storage = { success: false };
    }
    if (!state.disposed) show();
  }
  function updateButtons() {
    check.disabled = clean.disabled =
      checking ||
      !!getOperation() ||
      state.tools.some((tool) => tool.isChecking) ||
      !!state.checkPromise ||
      !!state.refreshPromise;
  }
  on(panel, "toggle", () => {
    if (panel.open) void measure();
  });
  on(window, "i18n:changed", show);
  on(window, "tools:operation", () => {
    updateButtons();
    if (panel.open && !getOperation()) void measure();
  });
  on(window, "tools:status", () => {
    if (panel.open && !checking) void measure();
  });
  on(check, "click", async () => {
    checking = true;
    updateButtons();
    try {
      await refresh({ force: true });
      if (!state.active || state.disposed) return;
      network = "tools.summary.offline";
      if (navigator.onLine) {
        await checkUpdates();
        network =
          !state.remoteOk || state.notice
            ? "tools.checkFailed"
            : "tools.summary.ok";
      }
      await measure();
    } finally {
      checking = false;
      updateButtons();
    }
  });
  on(clean, "click", async () => {
    checking = true;
    updateButtons();
    try {
      const result = await window.electron.tools.cleanCache();
      state.notice = t(
        result?.success
          ? "tools.disk.cleaned"
          : result?.code === "dependenciesBusy"
            ? "tools.inUse"
            : "tools.status.error",
      );
      await measure();
    } catch {
      state.notice = t("tools.status.error");
    } finally {
      checking = false;
      updateButtons();
      render();
    }
  });
  return {
    updateButtons,
    report: () => {
      show();
      return Array.from(output.children, (row) =>
        Array.from(row.children, (node) => node.textContent).join(" · "),
      ).join("\n");
    },
  };
}
