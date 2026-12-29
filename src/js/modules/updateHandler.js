/**
 * @file updateHandler.js
 * @description
 * Manages application update notifications and progress UI for Thunder.
 * Handles communication with the Electron main process via contextBridge.
 */

import { showInfo } from "./toast.js";
import { t } from "./i18n.js";
import { createUpdateFlyoverView } from "./updateFlyoverView.js";

const { electron } = window;

const UP_TO_DATE_HIDE_DELAY_MS = 1800;

let updateFlyover = null;
let updateInfo = { current: null, next: null };
let stage = "idle";
let background = false;
let percent = 0;
let upToDateHideTimer = null;
let installFailed = false;

function clearUpToDateTimer() {
  if (upToDateHideTimer) {
    clearTimeout(upToDateHideTimer);
    upToDateHideTimer = null;
  }
}

function formatProgress(progress) {
  let percent = progress;
  let bytesPerSecond = 0;
  let transferred = 0;
  let total = 0;

  if (typeof progress === "object" && progress) {
    percent = progress.percent;
    bytesPerSecond = Number(progress.bytesPerSecond || 0);
    transferred = Number(progress.transferred || 0);
    total = Number(progress.total || 0);
  }

  const normalizedPercent = Math.max(0, Math.min(100, Number(percent) || 0));
  const parts = [`${Math.round(normalizedPercent)}%`];

  if (total > 0)
    parts.push(
      [transferred, total].map((n) => (n / 1048576).toFixed(1)).join(" / ") +
        " MB",
    );
  if (bytesPerSecond > 0) {
    const units = ["B/s", "KB/s", "MB/s", "GB/s"];
    let unitIndex = 0;
    let value = bytesPerSecond;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    parts.push(
      `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIndex]}`,
    );
  }

  if (
    bytesPerSecond > 0 &&
    total > 0 &&
    transferred >= 0 &&
    total > transferred
  ) {
    const eta = Math.max(0, Math.round((total - transferred) / bytesPerSecond));
    const mm = String(Math.floor(eta / 60)).padStart(2, "0");
    const ss = String(eta % 60).padStart(2, "0");
    parts.push(`~${mm}:${ss}`);
  }

  return {
    percent: normalizedPercent,
    label: parts.join(" • "),
  };
}

function classifyErrorType(rawError, forcedType = "") {
  if (forcedType) return forcedType;

  const text = String(rawError || "").toLowerCase();
  if (
    /restart|quitandinstall|quit and install|install|cannot quit|перезапуск|установ/i.test(
      text,
    )
  ) {
    return "install";
  }
  if (
    /network|offline|timeout|timed out|socket|econn|enotfound|fetch|dns|сеть|соединен|таймаут/i.test(
      text,
    )
  ) {
    return "network";
  }
  return "download";
}

function getErrorCopy(type, rawError) {
  const suffix =
    type === "install"
      ? "install"
      : type === "network"
        ? "network"
        : "download";

  const fallbackKey = `update.flyover.error.${suffix}.body`;
  const rawMessage = String(rawError || "").trim();
  const fallbackMessage = t(fallbackKey);

  return {
    title: t(`update.flyover.error.${suffix}.title`),
    message:
      rawMessage && rawMessage !== fallbackMessage
        ? `${fallbackMessage} ${rawMessage}`
        : fallbackMessage,
    canRetry: suffix !== "install",
  };
}

function ensureFlyover() {
  if (!updateFlyover) {
    updateFlyover = createUpdateFlyoverView({
      onStart: startDownload,
      onRetry: startDownload,
      onRestart: async () => {
        try {
          const result = await electron.invoke("restart-app");
          if (result?.success === false) throw new Error(result.error);
          updateFlyover.setReadyBadgeVisible(false);
        } catch (error) {
          showErrorPanel(error.message, "install");
        }
      },
      onClose: () => {
        background = true;
        syncBadge();
      },
      onReadyBadgeClick: () => {
        background = false;
        if (installFailed) stage = "done";
        display(stage);
      },
    });
    updateFlyover.ensure();
  }
  return updateFlyover;
}

function syncBadge() {
  const visible =
    installFailed ||
    stage === "done" ||
    (background && ["progress", "error", "available"].includes(stage));
  updateFlyover.setReadyBadgeVisible(
    visible,
    installFailed ? "done" : stage,
    percent,
  );
}

function display(next) {
  clearUpToDateTimer();
  const view = ensureFlyover();
  stage = next;
  if (!background && !view.isOpen()) view.open();
  view.switchState(stage);
  view.setVersions(updateInfo);
  syncBadge();
}

async function startDownload() {
  if (stage === "progress") return;
  installFailed = false;
  showProgressPanel(0);
  try {
    const result = await electron.invoke("download-update");
    if (result?.success === false) throw new Error(result.error);
  } catch (error) {
    showErrorPanel(error.message, "download");
  }
}

function showAvailable() {
  if (["progress", "done"].includes(stage)) return;
  background = false;
  installFailed = false;
  display("available");
}

function showCheckingPanel() {
  if (["progress", "done"].includes(stage)) return;
  background = false;
  display("checking");
}

function showUpToDatePanel() {
  display("up-to-date");
  upToDateHideTimer = window.setTimeout(() => {
    if (stage === "up-to-date") updateFlyover.close();
    upToDateHideTimer = null;
  }, UP_TO_DATE_HIDE_DELAY_MS);
}

function showProgressPanel(progress) {
  if (stage === "done") return;
  const formatted = formatProgress(progress);
  percent = Math.round(formatted.percent);
  if (stage !== "progress") display("progress");
  else syncBadge();
  updateFlyover.setProgressValue(formatted.percent);
  updateFlyover.setProgressLabel(formatted.label);
}

function showDownloadedPanel() {
  if (stage === "done") return;
  display("done");
  if (background)
    showInfo(t("update.flyover.done.body"), t("update.flyover.done.title"));
}

function showErrorPanel(error, forcedType = "") {
  installFailed = forcedType === "install";
  display("error");
  updateFlyover.setError(
    getErrorCopy(classifyErrorType(error, forcedType), error),
  );
}

function handleUpdateMessage(message) {
  const text = String(message || "");
  if (/провер|checking/i.test(text)) {
    showCheckingPanel();
    return;
  }
  if (/не найдено|not available|no updates/i.test(text)) {
    if (updateFlyover?.getElement()?.dataset.state === "checking") {
      showUpToDatePanel();
    }
  }
}

function initUpdateHandler() {
  electron.on("update-available", () => {
    showAvailable();
  });
  electron.on("update-available-info", (payload) => {
    try {
      updateInfo = {
        current: payload?.current || null,
        next: payload?.next || null,
      };
      if (updateFlyover?.isOpen()) {
        updateFlyover.setVersions(updateInfo);
      }
    } catch {}
  });
  electron.on("update-message", (message) => {
    handleUpdateMessage(message);
  });
  electron.on("update-progress", (progress) => {
    showProgressPanel(progress);
  });
  electron.on("update-error", (error) => {
    showErrorPanel(error);
  });
  electron.on("update-downloaded", () => {
    showDownloadedPanel();
  });
}

function updateProgressBar(progress) {
  showProgressPanel(progress ?? 0);
}

export { initUpdateHandler, updateProgressBar };
