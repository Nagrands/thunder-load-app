import { t, getLanguage } from "../i18n.js";
import { createIcon } from "./controls.js";
import { getOperation, readHistory } from "./store.js";
import { renderSourceControls } from "./sourceControls.js";
import { TOOL_DEFINITIONS } from "./model.js";
function getOverallState(tools, forcedState = null) {
  if (forcedState) return forcedState;
  if (tools.some((tool) => tool.isChecking || tool.isUpdating)) {
    return "checking";
  }
  if (
    tools.slice(0, 2).every((tool) => tool.installed) &&
    tools.slice(2).some((tool) => !tool.installed)
  )
    return "limited";
  if (tools.some((tool) => tool.status === "error")) return "error";
  if (tools.some((tool) => tool.status === "missing")) return "missing";
  if (tools.some((tool) => tool.status === "unknown_version")) return "error";
  if (tools.some((tool) => tool.status === "update_available")) {
    return "updates_available";
  }
  if (tools.every((tool) => tool.status === "installed")) return "ready";
  return "not_checked";
}

const OVERALL_COPY = Object.freeze({
  not_checked: {
    title: "tools.summary.notCheckedTitle",
    description: "tools.summary.notCheckedDescription",
    badge: "tools.summary.notChecked",
    icon: "fa-solid fa-circle-minus",
  },
  checking: {
    title: "tools.summary.checkingTitle",
    description: "tools.summary.checkingDescription",
    badge: "tools.summary.checking",
    icon: "fa-solid fa-circle-notch fa-spin",
  },
  ready: {
    title: "tools.summary.readyText",
    description: "tools.summary.readyDescription",
    badge: "tools.summary.ok",
    icon: "fa-solid fa-circle-check",
  },
  updates_available: {
    title: "tools.summary.updatesTitle",
    description: "tools.summary.updatesDescription",
    badge: "tools.summary.update",
    icon: "fa-solid fa-circle-arrow-up",
  },
  missing: {
    title: "tools.summary.missingTitle",
    description: "tools.summary.missingDescription",
    badge: "tools.summary.missing",
    icon: "fa-solid fa-circle-exclamation",
  },
  error: {
    title: "tools.summary.errorTitle",
    description: "tools.summary.errorDescription",
    badge: "tools.summary.error",
    icon: "fa-solid fa-triangle-exclamation",
  },
  limited: {
    title: "tools.limited",
    description: "tools.limitedDescription",
    badge: "tools.summary.missing",
    icon: "fa-solid fa-circle-exclamation",
  },
});

function formatCheckedAt(value) {
  if (!value) return t("tools.summary.neverChecked");
  try {
    return new Intl.DateTimeFormat(getLanguage() === "en" ? "en" : "ru", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return t("tools.summary.neverChecked");
  }
}

function toolStatusKey(tool) {
  if (tool.isUpdating) return "tools.toolStatus.updating";
  if (tool.isChecking) return "tools.toolStatus.checking";
  return {
    installed: "tools.toolStatus.installed",
    update_available: "tools.toolStatus.updateAvailable",
    missing: "tools.toolStatus.missing",
    error: "tools.toolStatus.error",
    unknown_version: "tools.toolStatus.unknownVersion",
    not_checked: "tools.toolStatus.notChecked",
  }[tool.status];
}

export function createView({
  elements,
  section,
  state,
  renderProgress,
  rebuildMenu,
}) {
  const batchTargets = (action) =>
    state.tools.filter((tool) => {
      if (tool.sourceMode === "system") return false;
      if (action === "install") return tool.status === "missing";
      if (action === "repair")
        return (
          ["unknown_version", "error"].includes(tool.status) &&
          tool.error !== "invalid-response"
        );
      return tool.installed && tool.updateAvailable && !tool.skipUpdates;
    });

  const render = () => {
    if (state.disposed) return;
    renderProgress();
    state.updateDiagnostics?.();
    const history = section.querySelector(".dependency-history");
    const entries = readHistory();
    history.hidden = !entries.length;
    history.querySelector("ol").replaceChildren(
      ...entries.map((entry) => {
        const li = document.createElement("li");
        const name = TOOL_DEFINITIONS.find(
          (tool) => tool.id === entry.id,
        )?.displayName;
        li.textContent = [
          formatCheckedAt(entry.at),
          name,
          t("tools.menu." + entry.action),
          entry.version,
          t("tools.history." + entry.status),
        ]
          .filter(Boolean)
          .join(" · ");
        return li;
      }),
    );
    const operation = getOperation();
    const busy =
      state.settingSource ||
      !!operation ||
      state.tools.some((tool) => tool.isUpdating || tool.isChecking);
    const notice = section.querySelector("#tools-notice");
    notice.textContent = operation
      ? t("tools.progress", operation)
      : [!navigator.onLine && t("tools.status.noNetwork"), state.notice]
          .filter(Boolean)
          .join(" · ");
    notice.hidden = !notice.textContent;
    for (const action of ["install", "repair", "update"]) {
      const button = section.querySelector("#tools-batch-" + action);
      button.hidden = batchTargets(action).length === 0;
      button.disabled = busy || !navigator.onLine;
    }
    elements.locationChoose.disabled = busy;
    elements.reinstallAll.disabled =
      busy ||
      !navigator.onLine ||
      state.tools.every((tool) => tool.sourceMode === "system");
    const overall = getOverallState(state.tools, state.forcedOverallState);
    const copy = OVERALL_COPY[overall] || OVERALL_COPY.error;
    elements.panel.dataset.summaryState = overall;
    elements.summaryTitle.textContent = t(copy.title);
    elements.summaryDescription.textContent =
      (["limited", "missing", "error", "updates_available"].includes(overall)
        ? t(
            overall === "updates_available"
              ? "tools.summary.availableFor"
              : "tools.summary.attention",
            {
              items: state.tools
                .filter((tool) =>
                  overall === "updates_available"
                    ? tool.updateAvailable
                    : !tool.installed ||
                      !tool.currentVersion ||
                      tool.status === "error",
                )
                .map((tool) => tool.displayName)
                .join(", "),
            },
          )
        : t(copy.description)) +
      " · " +
      t("tools.count", {
        count: state.tools.filter((tool) => tool.installed).length,
        total: state.tools.length,
      });
    elements.summaryBadge.textContent = t(copy.badge);
    elements.summaryBadge.dataset.status = overall;
    elements.summaryIcon.dataset.status = overall;
    elements.summaryIcon.replaceChildren(createIcon(copy.icon));
    const lastCheckedAt = Math.max(
      0,
      ...state.tools.map((tool) => Number(tool.lastCheckedAt) || 0),
    );
    elements.lastChecked.textContent = formatCheckedAt(lastCheckedAt);

    state.tools.forEach((tool) => {
      const row = elements.list.querySelector(`[data-tool="${tool.id}"]`);
      if (!row) return;
      row.dataset.status = tool.isUpdating ? "updating" : tool.status;
      const version = row.querySelector(".dependency-row__version");
      version.textContent = tool.currentVersion
        ? t("tools.version.current", { version: tool.currentVersion })
        : t("tools.version.unavailable");
      if (tool.updateAvailable && tool.latestVersion)
        version.textContent += " → " + tool.latestVersion;
      const primary = row.querySelector(".dependency-row__primary");
      const action =
        tool.status === "missing"
          ? "install"
          : ["error", "unknown_version"].includes(tool.status)
            ? "repair"
            : tool.updateAvailable
              ? "update"
              : "check";
      primary.dataset.toolAction = action;
      primary.textContent = t(
        action === "repair" ? "tools.repair" : "tools.menu." + action,
      );
      renderSourceControls(row, tool, busy);
      primary.hidden =
        tool.sourceMode === "system" ||
        (action === "check" && (tool.id === "ffprobe" || tool.skipUpdates));
      primary.disabled =
        busy || !navigator.onLine || tool.error === "invalid-response";
      const info = row.querySelector(".dependency-row__details div");
      info.textContent = [
        tool.executablePath,
        tool.source && t("tools.source." + tool.source),
        tool.size && (tool.size / 1048576).toFixed(1) + " MB",
        formatCheckedAt(tool.lastCheckedAt),
      ]
        .filter(Boolean)
        .join(" · ");
      const status = row.querySelector(".dependency-row__status");
      const statusKey = toolStatusKey(tool);
      status.textContent = t(statusKey || "tools.toolStatus.error");
      status.dataset.status = tool.isUpdating ? "updating" : tool.status;
      const error = row.querySelector(".dependency-row__error");
      const reason = [
        "launch-failed",
        "not-executable",
        "python-backed-yt-dlp",
      ].includes(tool.error)
        ? "tools.reason." + tool.error
        : "tools.toolStatus.errorHint";
      error.textContent =
        tool.error && tool.error !== "missing" ? t(reason) : "";
      error.hidden = !error.textContent;
      const menu = row.querySelector(`[data-tool-menu="${tool.id}"]`);
      rebuildMenu(tool, menu);
      row.querySelector("[data-tool-menu-trigger]").disabled = busy;
    });

    const pathAvailable = !!state.location;
    elements.locationPath.textContent =
      state.location || t("tools.location.unavailable");
    elements.locationPath.title = state.location || "";
    elements.locationOpen.disabled = !pathAvailable;
    elements.locationReveal.disabled = !pathAvailable;
    elements.locationCopy.disabled = !pathAvailable;
    elements.locationReset.disabled =
      busy || !pathAvailable || state.isDefaultLocation;
    elements.checkButton.disabled = busy || !navigator.onLine;
    elements.checkButton.classList.toggle(
      "is-loading",
      !!state.checkPromise || state.tools.some((tool) => tool.isChecking),
    );
  };

  const updateCounter = () => {
    const card = document.getElementById("tools-open-downloader-tools");
    if (!card) return;
    const count = state.tools.filter(
      (tool) => tool.installed && tool.updateAvailable && !tool.skipUpdates,
    ).length;
    let badge = card.querySelector(".dependency-update-count");
    if (!count) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "dependency-update-count";
      card.append(badge);
    }
    badge.textContent = t("tools.summary.update") + " · " + count;
  };

  return { render, batchTargets, updateCounter };
}
