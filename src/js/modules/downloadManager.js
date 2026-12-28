// src/js/modules/downloadManager.js

import { historyContainer } from "./domElements.js";
import { renderBatchStatus } from "./features/queue/batchStatus.js";
import { state, updateButtonState } from "./state.js";
import { paintActivity } from "./features/queue/pulse.js";
import { notify, showLoading, showToast } from "./toast.js";
import { addNewEntryToHistory, getHistoryData } from "./history.js";
import {
  loadHistoryEntries,
  saveHistoryEntries,
} from "./features/history/repositoryClient.js";
import { isValidUrl, isSupportedUrl, normalizeUrlInput } from "./validation.js";
import {
  urlInput,
  downloadButton,
  enqueueButton,
  downloadCancelButton,
  buttonText,
  progressBarContainer,
  openLastVideoButton,
  queueStartButton,
  queuePauseButton,
  queueToggleButton,
  queueClearButton,
  queueRetryFailedButton,
} from "./domElements.js";
import { resolveDownloaderSelection } from "./downloaderSelectionCard.js";
import { buildQualityIntent } from "./downloadQualityOptions.js";
import { initTooltips } from "./tooltipInitializer.js";
import { showConfirmationDialog } from "./modals.js";
import { t } from "./i18n.js";
import { syncDownloadTabAccessibility } from "./downloadTabUi.js";
import { getCachedVideoInfo } from "./videoInfoCache.js";
import { getVideoInfo, getVideoPreview } from "./videoInfoBroker.js";
import {
  formatDownloadErrorToast,
  formatDownloadQueueReason,
  getDownloadErrorDetails,
} from "./downloadErrorUi.js";
import {
  ensureDownloadJobsState,
  findDownloadJob,
  getActiveDownloadJobs,
  getFailedDownloadJobs,
  getPendingDownloadJobs,
} from "./features/queue/store.js";
import { JOB_STATUS } from "./features/queue/model.js";
import {
  createQueueRepository,
  loadCompletedJobs,
  persistCompletedJobs,
} from "./features/queue/repository.js";
import { normalizeWebQualitySelection } from "./webQualitySelection.js";
import { applyUiState } from "./uiStateController.js";
import {
  createQueueController,
  getQueueCounts,
} from "./features/queue/controller.js";
import {
  createWebControlQueueSnapshot,
  normalizeWebControlQuality as adaptWebControlQuality,
} from "./features/queue/webControlAdapter.js";
import { createQueueWebControlController } from "./features/queue/webControlController.js";
import { createIncrementalQueueRenderer } from "./features/queue/renderer.js";
import { createQueueCardMarkup } from "./features/queue/cards.js";
import { createQueueActionMenu } from "./features/queue/actionMenu.js";
import { openSettings } from "./settingsModal.js";
import {
  getBatchReviewDraft,
  resetBatchReview,
} from "./features/batchReview/controller.js";
import {
  canonicalizeBatchUrl as normalizeUrl,
  extractBatchUrls as extractUrls,
} from "./features/batchReview/model.js";

const queueInfo = document.getElementById("download-queue-info");
const queueIndicator = document.getElementById("queue-start-indicator");
const queueList = document.getElementById("queue-list");
const cancelCountBadge = document.getElementById("download-cancel-count");
const jobSummary = document.getElementById("downloader-job-summary");
const jobSummaryTitle = document.getElementById("downloader-job-summary-title");
const jobSummaryMeta = document.getElementById("downloader-job-summary-meta");
const QUEUE_LOG_TAG = "[queue]";
const HISTORY_SAVE_ERROR_CODE = "HISTORY_SAVE_FAILED";
const BATCH_REVIEW_HANDLER_KEY = "__thunderLoadBatchReviewSubmitHandler";

let downloadedUrlCache = { ts: 0, map: new Map() };
let lastDownloadIntentWarmup = { url: "", ts: 0 };
const DOWNLOAD_INTENT_WARMUP_RETRY_MS = 30 * 1000;

function updateDownloaderTabLabel() {
  try {
    const tab = document.querySelector('.group-menu [data-menu="download"]');
    if (!tab) return;
    const label = tab.querySelector(".menu-text");
    const badge = tab.querySelector(".menu-badge");
    if (!label) return;
    const count = getActiveDownloadJobs(state).length;
    const base = t("tabs.download");
    label.textContent = base;
    if (badge) {
      if (count > 0) {
        badge.textContent = String(count);
        badge.classList.add("is-visible");
      } else {
        badge.textContent = "";
        badge.classList.remove("is-visible");
      }
    }
    tab.classList.toggle("is-busy", count > 0);
    const topBar = document.querySelector(".top-bar");
    if (topBar) {
      topBar.classList.toggle("has-download-activity", count > 0);
    }
    syncDownloadTabAccessibility(tab, { count });
  } catch (_e) {
    // no-op
  }
}

// === Queue helpers ===
const QUEUE_MAX = 200;
const PARALLEL_DOWNLOAD_LIMIT = 2;
const PROGRESS_RENDER_THROTTLE_MS = 220;
const QUEUE_MAX_LABEL_LEN = 64;
import { createMainClient } from "./features/queue/mainClient.js";
let remote;
let queueController = null;
let queueRepository = null;
let queueWebControlController = null;
let lastProgressRenderTs = 0;
const queueRenderer = queueList
  ? createIncrementalQueueRenderer(queueList)
  : null;
const queueActionMenu = queueInfo
  ? createQueueActionMenu({
      root: queueInfo,
      onAction: (action, context) => handleQueueMenuAction(action, context),
    })
  : null;
let queueItemIdCounter = 1;
const queueTitleRequestsInFlight = new Map();
const cancellingDownloadJobIds = new Set();
let downloadPoolLoadingToast = null;
let downloadPoolLoadingToastElement = null;
let downloadPoolToastDismissed = false;
let downloadPoolSessionActive = false;
function beginDownloadPoolSession() {
  downloadPoolSessionActive = true;
  downloadPoolToastDismissed = false;
}

function getDownloadPoolToastContent() {
  const activeItems = getActiveDownloadJobs(state);
  if (activeItems.length <= 1) {
    const current = activeItems[0];
    const rawStage = current?.stage || "prepare";
    // yt-dlp reports stream-specific phases, while toast translations use
    // the broader prepare/download/finalize stages.
    const stage = ["video", "audio", "subtitle"].includes(rawStage)
      ? "download"
      : ["prepare", "download", "finalize"].includes(rawStage)
        ? rawStage
        : "prepare";
    const progress = Math.round(
      Math.max(0, Math.min(100, Number(current?.progress) || 0)),
    );
    if (stage === "prepare" && progress === 0) {
      return {
        title: t("download.loading.title"),
        message: t("download.loading.message"),
      };
    }
    return {
      title: t(`download.loading.stage.${stage}.title`),
      message: t(`download.loading.stage.${stage}.message`, { progress }),
    };
  }

  const progressTotal = activeItems.reduce(
    (total, item) =>
      total + Math.max(0, Math.min(100, Number(item.progress) || 0)),
    0,
  );
  const stageCounts = activeItems.reduce(
    (counts, item) => {
      const stage =
        item.stage === "download" || item.stage === "finalize"
          ? item.stage
          : "prepare";
      counts[stage] += 1;
      return counts;
    },
    { prepare: 0, download: 0, finalize: 0 },
  );
  return {
    title: t("download.loading.parallel.title", {
      count: activeItems.length,
    }),
    message: t("download.loading.parallel.message", {
      progress: Math.round(progressTotal / activeItems.length),
      preparing: stageCounts.prepare,
      downloading: stageCounts.download,
      finalizing: stageCounts.finalize,
    }),
  };
}

function dismissDownloadPoolToast() {
  downloadPoolToastDismissed = true;
  downloadPoolLoadingToast = null;
  downloadPoolLoadingToastElement = null;
}

function attachDownloadPoolToastDismissHandlers(toastElement) {
  if (!toastElement) return;
  toastElement
    .querySelector(".toast-close")
    ?.addEventListener("click", dismissDownloadPoolToast);
  toastElement.addEventListener("keydown", (event) => {
    if (event.key === "Escape") dismissDownloadPoolToast();
  });
}

function openDownloadPoolToast() {
  if (typeof showLoading !== "function") return;
  const content = getDownloadPoolToastContent();
  const existingToasts = new Set(document.querySelectorAll(".toast-loading"));
  downloadPoolLoadingToast = showLoading(content.message, content.title);
  downloadPoolLoadingToastElement =
    Array.from(document.querySelectorAll(".toast-loading")).find(
      (toast) => !existingToasts.has(toast),
    ) || null;
  attachDownloadPoolToastDismissHandlers(downloadPoolLoadingToastElement);
}

function syncDownloadPoolToast() {
  const activeCount = getActiveDownloadJobs(state).length;
  if (activeCount === 0) {
    if (!downloadPoolSessionActive) return;
    downloadPoolLoadingToast?.close?.();
    downloadPoolLoadingToast = null;
    downloadPoolLoadingToastElement = null;
    downloadPoolToastDismissed = false;
    downloadPoolSessionActive = false;
    return;
  }

  if (!downloadPoolSessionActive) {
    beginDownloadPoolSession();
  }
  if (downloadPoolToastDismissed) return;
  if (
    downloadPoolLoadingToastElement &&
    (!downloadPoolLoadingToastElement.isConnected ||
      downloadPoolLoadingToastElement.classList.contains("hide"))
  ) {
    dismissDownloadPoolToast();
    return;
  }
  if (!downloadPoolLoadingToast) {
    openDownloadPoolToast();
    return;
  }
  const content = getDownloadPoolToastContent();
  downloadPoolLoadingToast.update?.(content.message, content.title);
}

const escapeQueueHtml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const makeQueueUrlLabel = (url) => {
  try {
    const parsed = new URL(url);
    const base = `${parsed.hostname}${parsed.pathname}`;
    return base.length > QUEUE_MAX_LABEL_LEN
      ? `${base.slice(0, QUEUE_MAX_LABEL_LEN - 1)}…`
      : base;
  } catch {
    const raw = String(url || "");
    return raw.length > QUEUE_MAX_LABEL_LEN
      ? `${raw.slice(0, QUEUE_MAX_LABEL_LEN - 1)}…`
      : raw;
  }
};

function getQueueReasonLabel(item) {
  if (item?.errorCode === "OUTPUT_NOT_SAVED") {
    return t("queue.reason.missingOutput");
  }
  if (item?.errorCode === HISTORY_SAVE_ERROR_CODE) {
    return t("queue.reason.historySaveFailed");
  }
  return formatDownloadQueueReason(
    item?.errorCode
      ? {
          errorCode: item.errorCode,
          message: item.reason || "",
          retryable: item.retryable,
        }
      : item?.reason || "",
  );
}

function getQueueRetryStateLabel(item) {
  return item?.retryable
    ? t("queue.retryState.retryable")
    : t("queue.retryState.needsAction");
}

const makeQueueTitle = (url) => {
  const cached = getCachedVideoInfo(url);
  const title = cached?.title ? String(cached.title) : "";
  return title.length > QUEUE_MAX_LABEL_LEN
    ? `${title.slice(0, QUEUE_MAX_LABEL_LEN - 1)}…`
    : title;
};

async function ensureQueueTitle(url, opts = {}) {
  const { jobId = "", signature = "", onResolved = null } = opts;
  const notifyResolved = (title, metadata = null) => {
    if (!title || typeof onResolved !== "function") return;
    try {
      onResolved(title, metadata);
    } catch {}
  };
  const cacheTitle = makeQueueTitle(url);
  if (cacheTitle) {
    notifyResolved(cacheTitle, getCachedVideoInfo(url));
    return cacheTitle;
  }
  const key = signature || `${normalizeUrl(url)}::title`;
  if (queueTitleRequestsInFlight.has(key)) {
    return queueTitleRequestsInFlight.get(key).then((title) => {
      notifyResolved(title, getCachedVideoInfo(url));
      return title;
    });
  }
  const invokeResult = getVideoPreview(url);
  if (!invokeResult || typeof invokeResult.then !== "function") {
    return "";
  }
  const request = invokeResult
    .then((info) => {
      if (!info?.success || !info?.title) return "";
      const title = String(info.title).trim();
      if (!title) return "";
      if (jobId) {
        const active = findActiveDownload(jobId);
        if (
          active &&
          (!active.title || (!active.thumbnail && info.thumbnail))
        ) {
          getQueueController().patch(
            jobId,
            {
              title: active.title || title,
              thumbnail: active.thumbnail || info.thumbnail || "",
            },
            { persist: false },
          );
        }
      }
      notifyResolved(title, info);
      return title;
    })
    .catch(() => "")
    .finally(() => {
      queueTitleRequestsInFlight.delete(key);
    });
  queueTitleRequestsInFlight.set(key, request);
  return request;
}

function warmupDownloadIntentInfo() {
  if (
    downloadButton?.disabled ||
    downloadButton?.classList?.contains("disabled")
  ) {
    return;
  }
  const candidate = normalizeUrlInput(urlInput?.value || "").trim();
  if (!candidate || !isValidUrl(candidate) || !isSupportedUrl(candidate))
    return;
  const url = normalizeUrl(candidate);
  const cached = getCachedVideoInfo(url);
  if (
    cached?.success &&
    Array.isArray(cached.formats) &&
    cached.formats.length
  ) {
    return;
  }
  const now = Date.now();
  if (
    lastDownloadIntentWarmup.url === url &&
    now - lastDownloadIntentWarmup.ts < DOWNLOAD_INTENT_WARMUP_RETRY_MS
  ) {
    return;
  }
  lastDownloadIntentWarmup = { url, ts: now };
  void getVideoInfo(url).catch(() => {});
}

function shouldWarmQueueFormats(quality) {
  if (!quality || typeof quality !== "object") return false;
  return Boolean(
    quality.formatId ||
    quality.videoFormatId ||
    quality.audioFormatId ||
    quality.video?.format_id ||
    quality.audio?.format_id,
  );
}

function ensureQueueFormatsReady(url, quality) {
  if (!url || !shouldWarmQueueFormats(quality)) return;
  void getVideoInfo(url).catch(() => {
    // download-video will surface the same source error in the normal flow.
  });
}

const QUEUE_COLORS = {
  cardBg: "rgba(255,255,255,0.04)",
  cardBorder: "rgba(255,255,255,0.07)",
  start: "#4a9eff",
  pause: "rgba(255,255,255,0.22)",
  clear: "rgba(255,105,105,0.78)",
  status: {
    downloading: {
      bg: "rgba(74,158,255,0.18)",
      border: "rgba(74,158,255,0.35)",
      color: "#8fc1ff",
      icon: "loader-circle",
    },
    pending: {
      bg: "rgba(255,255,255,0.08)",
      border: "rgba(255,255,255,0.15)",
      color: "rgba(255,255,255,0.78)",
      icon: "clock-3",
    },
    paused: {
      bg: "rgba(245,196,66,0.15)",
      border: "rgba(245,196,66,0.35)",
      color: "#f5c442",
      icon: "pause",
    },
    done: {
      bg: "rgba(81,203,132,0.16)",
      border: "rgba(81,203,132,0.35)",
      color: "#88e3a3",
      icon: "check-circle-2",
    },
    error: {
      bg: "rgba(255,99,99,0.14)",
      border: "rgba(255,99,99,0.34)",
      color: "#ff8d8d",
      icon: "alert-circle",
    },
  },
};

function applyLucideIcons() {
  try {
    const api = window?.lucide;
    if (!api?.createIcons || !api?.icons) return;
    api.createIcons({ icons: api.icons });
  } catch {}
}

function nextQueueItemId() {
  const id = `q-${Date.now()}-${queueItemIdCounter++}`;
  return id;
}

function detectSource(url) {
  const raw = String(url || "").toLowerCase();
  if (raw.includes("youtube.com") || raw.includes("youtu.be")) {
    return {
      label: "YouTube",
      color: "#ff4f58",
      bg: "rgba(255,79,88,0.16)",
    };
  }
  if (raw.includes("vimeo.com")) {
    return { label: "Vimeo", color: "#59d2ff", bg: "rgba(89,210,255,0.16)" };
  }
  if (raw.includes("coub.com")) {
    return { label: "Coub", color: "#59d2ff", bg: "rgba(89,210,255,0.16)" };
  }
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return {
      label: host.split(".")[0]?.slice(0, 1).toUpperCase() || "S",
      color: "#a6c0ff",
      bg: "rgba(166,192,255,0.16)",
    };
  } catch {
    return { label: "S", color: "#a6c0ff", bg: "rgba(166,192,255,0.16)" };
  }
}

const resumableJobs = new Set();
const savedCards = new Map();
const SAVED_CARD_DURATION_MS = 10_000;

function showSavedCard(job, filePath, title) {
  const { jobId } = job;
  const card = { ...job, title, filePath, status: JOB_STATUS.done };
  savedCards.set(jobId, card);
  setTimeout(() => {
    if (savedCards.get(jobId) !== card) return;
    savedCards.delete(jobId);
    updateQueueDisplay();
  }, SAVED_CARD_DURATION_MS);
}

function normalizeQueueItem(item) {
  const url = String(item?.url || "").trim();
  const quality = item?.quality;
  const signature = item?.signature || getQueueSignature(url, quality);
  const identity = item?.jobId || item?.id || signature || nextQueueItemId();
  const title = String(item?.title || makeQueueTitle(url) || "");
  const downloadType =
    item?.type === "audio" || resolveDownloadKind(quality) === "audio"
      ? "audio"
      : "video";
  const status = item?.status || "pending";
  return {
    id: item?.id || identity,
    jobId: item?.jobId || item?.id || signature,
    title,
    url,
    quality,
    type: downloadType,
    status,
    progress: Number(item?.progress) || 0,
    size: item?.size ? String(item.size) : "",
    thumbnail: item?.thumbnail ? String(item.thumbnail) : "",
    filePath: item?.filePath ? String(item.filePath) : "",
    stage: item?.stage ? String(item.stage) : "",
    signature,
    waiting: item?.waiting,
    reason: item?.reason ? String(item.reason) : "",
    errorMessage: item?.errorMessage ? String(item.errorMessage) : "",
    errorCode: item?.errorCode ? String(item.errorCode) : "",
    retryAfterMinutes: Number(item?.retryAfterMinutes) || 0,
    downloadedBytes: normalizeQueueMetric(item?.downloadedBytes),
    totalBytes: normalizeQueueMetric(item?.totalBytes),
    totalBytesApproximate: Boolean(item?.totalBytesApproximate),
    speedBytesPerSec: normalizeQueueMetric(item?.speedBytesPerSec),
    etaSeconds: normalizeQueueMetric(item?.etaSeconds),
    retryable:
      typeof item?.retryable === "boolean" ? item.retryable : undefined,
    failedAt: Number(item?.failedAt) || 0,
    createdAt: Number(item?.createdAt) || 0,
  };
}

function normalizeQueueMetric(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : null;
}

const getQueueItemIdentity = (item = {}) =>
  String(item.jobId || item.id || item.signature || "").trim();

const findPendingQueueIndex = (identity) =>
  getPendingDownloadJobs(state).findIndex(
    (item) => getQueueItemIdentity(item) === identity,
  );

const findQueueRow = (identity) =>
  Array.from(
    queueList?.querySelectorAll(".queue-card[data-job-id]") || [],
  ).find((row) => row.dataset.jobId === identity) || null;

function formatEtaEstimate(createdAt, progress) {
  const pct = Number(progress);
  const started = Number(createdAt);
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) return "";
  if (!Number.isFinite(started) || started <= 0) return "";
  const elapsed = Math.max(1, (Date.now() - started) / 1000);
  const rate = pct / elapsed;
  if (!Number.isFinite(rate) || rate <= 0) return "";
  const remaining = Math.max(0, (100 - pct) / rate);
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = Math.floor(remaining % 60);
  const time =
    hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${minutes}:${String(seconds).padStart(2, "0")}`;
  return t("queue.meta.eta", { time });
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const power = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const amount = bytes / 1024 ** power;
  return `${amount >= 100 || power === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[power]}`;
}

function formatQueueMetrics(item = {}) {
  const parts = [];
  const downloaded = formatBytes(item.downloadedBytes);
  const total = formatBytes(item.totalBytes);
  if (downloaded && total) {
    parts.push(
      `${downloaded} / ${item.totalBytesApproximate ? "≈ " : ""}${total}`,
    );
  } else if (downloaded) {
    parts.push(downloaded);
  }
  const speed = formatBytes(item.speedBytesPerSec);
  if (speed) parts.push(`${speed}/s`);
  const eta = Number(item.etaSeconds);
  if (Number.isFinite(eta) && eta >= 0) {
    const minutes = Math.floor(eta / 60);
    const seconds = Math.floor(eta % 60);
    parts.push(
      t("queue.meta.eta", {
        time: `${minutes}:${String(seconds).padStart(2, "0")}`,
      }),
    );
  }
  return parts.join(" · ");
}

function syncDownloadState() {
  const activeCount = getActiveDownloadJobs(state).length;
  const failedCount = getFailedDownloadJobs(state).length;
  const maxActive =
    Number(state.maxParallelDownloads) || PARALLEL_DOWNLOAD_LIMIT;
  state.isDownloading = activeCount > 0;
  if (activeCount > 0 && buttonText) {
    buttonText.textContent = t("download.pool.status", {
      active: activeCount,
      max: maxActive,
    });
  }
  if (downloadCancelButton) {
    const title = t("actions.cancelDownloadAll", { count: activeCount });
    downloadCancelButton.setAttribute("title", title);
    downloadCancelButton.setAttribute("aria-label", title);
    downloadCancelButton.setAttribute("data-bs-original-title", title);
  }
  if (cancelCountBadge) {
    cancelCountBadge.textContent = String(activeCount);
    cancelCountBadge.classList.toggle("hidden", activeCount <= 0);
  }
  updateButtonState();
  updateQueueDisplay();
  try {
    window.dispatchEvent(
      new CustomEvent("download:state", {
        detail: {
          isDownloading: state.isDownloading,
          activeCount,
          failedCount,
          paused: Boolean(state.suppressAutoPump),
        },
      }),
    );
  } catch {}
  updateDownloaderTabLabel();
}

function updateDownloadJobSummary() {
  if (!jobSummary || !jobSummaryTitle || !jobSummaryMeta) return;
  const activeItems = getActiveDownloadJobs(state);
  const activeCount = activeItems.length;
  const current = activeItems[0];
  const latestFailed = getFailedDownloadJobs(state)[0];
  if (!current) {
    if (!latestFailed) {
      jobSummary.classList.add("hidden");
      jobSummaryTitle.textContent = t("downloader.jobSummary.idle");
      jobSummaryMeta.textContent = t("downloader.jobSummary.idleMeta");
      applyUiState(jobSummary, { kind: "empty" });
      const badge = document.getElementById("downloader-job-summary-badge");
      if (badge) badge.textContent = t("downloader.jobSummary.badge");
      return;
    }
    const failedTitle =
      String(latestFailed.title || "").trim() ||
      makeQueueTitle(latestFailed.url) ||
      makeQueueUrlLabel(latestFailed.url);
    const badge = document.getElementById("downloader-job-summary-badge");
    if (badge) badge.textContent = t("downloader.jobSummary.badgeError");
    jobSummary.classList.remove("hidden");
    jobSummaryTitle.textContent =
      failedTitle || t("downloader.jobSummary.idle");
    jobSummaryMeta.textContent = [
      getQueueReasonLabel(latestFailed),
      getQueueRetryStateLabel(latestFailed),
    ].join(" · ");
    applyUiState(jobSummary, {
      kind: "error",
      operationId: latestFailed.jobId || latestFailed.id,
    });
    return;
  }
  const title =
    String(current.title || "").trim() ||
    makeQueueTitle(current.url) ||
    makeQueueUrlLabel(current.url);
  const stageKey = current.stage
    ? `queue.stage.${String(current.stage).trim().toLowerCase()}`
    : "";
  const metaParts = [];
  if (stageKey) {
    metaParts.push(t(stageKey));
  }
  if (Number.isFinite(Number(current.progress))) {
    metaParts.push(
      `${Math.max(0, Math.min(100, Number(current.progress))).toFixed(0)}%`,
    );
  }
  const etaLabel = formatEtaEstimate(current.createdAt, current.progress);
  if (etaLabel) {
    metaParts.push(etaLabel);
  }
  metaParts.push(t("queue.pill.active", { count: activeCount }));
  const badge = document.getElementById("downloader-job-summary-badge");
  if (badge) badge.textContent = t("downloader.jobSummary.badge");
  jobSummary.classList.remove("hidden");
  jobSummaryTitle.textContent = title || t("downloader.jobSummary.idle");
  jobSummaryMeta.textContent = metaParts.join(" · ");
  applyUiState(jobSummary, {
    kind: "loading",
    operationId: current.jobId || current.id,
  });
}

function findActiveDownload(jobId) {
  return (
    getActiveDownloadJobs(state).find((item) => item.jobId === jobId) || null
  );
}

function addActiveDownload(entry) {
  getQueueController().startRunning({
    ...entry,
    status: JOB_STATUS.running,
    stage: entry?.stage || "prepare",
  });
  syncDownloadState();
  syncDownloadPoolToast();
}

function getCurrentDownloadSignatures() {
  return new Set(
    getActiveDownloadJobs(state)
      .map((item) => item.signature)
      .filter(Boolean),
  );
}

function getFailedSignatures() {
  return new Set(
    getFailedDownloadJobs(state).map((item) =>
      getQueueSignature(item.url, item.quality),
    ),
  );
}

function getRetryableFailedJobs() {
  return getFailedDownloadJobs(state).filter(
    (item) => item.retryable !== false,
  );
}

function removeFailedBySignature(signature) {
  if (!signature) return;
  const failed = getFailedDownloadJobs(state).find(
    (item) => getQueueSignature(item.url, item.quality) === signature,
  );
  if (failed) {
    getQueueController().remove(failed.jobId || failed.id || failed.signature);
  }
}

function persistQueue() {
  getQueueController().persist();
  const count = getPendingDownloadJobs(state).length;
  if (count) console.log(QUEUE_LOG_TAG, "persist", { count });
}

function showQueueRemovalUndo(removedJobs, messageKey, options = {}) {
  const snapshot = (removedJobs || []).map((job) => ({ ...job }));
  if (!snapshot.length) return;
  const pausedBeforeRemoval = Boolean(options.pausedBeforeRemoval);
  showToast(t(messageKey), "info", 8000, null, () => {
    getQueueController().restore(snapshot, {
      paused: options.restorePauseState ? pausedBeforeRemoval : undefined,
    });
    showToast(t("queue.undo.restored"), "success");
  });
}

function loadQueueFromStorage() {
  getQueueController();
  const restored = queueRepository
    .hydrate()
    .jobs.filter((job) =>
      [JOB_STATUS.pending, JOB_STATUS.paused].includes(job.status),
    );
  console.log(QUEUE_LOG_TAG, "restore", {
    restored: restored.length,
  });
  return restored;
}

function summarizeEnqueueResult(res) {
  const parts = [];
  if (res.added) parts.push(t("queue.summary.added", { count: res.added }));
  if (res.duplicates)
    parts.push(t("queue.summary.duplicates", { count: res.duplicates }));
  if (res.activeDup)
    parts.push(t("queue.summary.activeDup", { count: res.activeDup }));
  if (res.invalid)
    parts.push(t("queue.summary.invalid", { count: res.invalid }));
  if (res.capped) parts.push(t("queue.summary.capped", { count: res.capped }));
  if (res.alreadyDownloaded) {
    parts.push(
      t("queue.summary.alreadyDownloaded", { count: res.alreadyDownloaded }),
    );
  }
  const summary = parts.join(", ");
  return summary || t("queue.summary.fallback");
}

function resolveDownloadKind(payloadOrEntry) {
  const explicitKind = payloadOrEntry?.downloadKind;
  if (
    explicitKind === "audio" ||
    explicitKind === "video" ||
    explicitKind === "subtitle"
  ) {
    return explicitKind;
  }
  const payloadType =
    payloadOrEntry?.type || payloadOrEntry?.payload?.type || "";
  if (payloadType === "subtitle-only") return "subtitle";
  if (payloadType === "audio-only") return "audio";
  const qualityLike =
    payloadOrEntry?.quality || payloadOrEntry?.label || payloadOrEntry || "";
  const value = String(qualityLike).toLowerCase();
  if (/(audio|mp3|m4a|aac|opus|ogg|flac|wav)/i.test(value)) {
    return "audio";
  }
  if (/(subtitle|caption|субтитр)/i.test(value)) return "subtitle";
  return "video";
}

function getQueueQualityLabel(quality) {
  if (!quality) return t("quality.custom");
  if (typeof quality === "string") return quality;
  if (typeof quality?.label === "string" && quality.label.trim()) {
    return quality.label.trim();
  }
  if (typeof quality?.quality === "string" && quality.quality.trim()) {
    return quality.quality.trim();
  }
  if (quality?.type === "subtitle-only") return t("quality.label.subtitles");
  if (quality?.type === "audio-only") return t("quality.audioOnly");
  return t("quality.custom");
}

function getQueueSignature(url, quality) {
  const normalizedUrl = normalizeUrl(url);
  const kind = resolveDownloadKind(quality);
  // Labels are presentation only: two per-item format choices can share a
  // label while pointing to different source format IDs or subtitle tracks.
  // Keep string presets label-based for compatibility, but identify object
  // payloads by their actual selection.
  const selection =
    quality && typeof quality === "object"
      ? JSON.stringify(quality)
      : getQueueQualityLabel(quality).trim().toLowerCase();
  return `${normalizedUrl}::${kind}::${selection}`;
}

function buildDownloadedUrlMap(entries = []) {
  const map = new Map();
  for (const entry of entries) {
    if (
      entry?.downloadStatus === "failed" ||
      entry?.status === "failed" ||
      entry?.status === "error" ||
      entry?.error === true ||
      (entry?.error && typeof entry.error === "object")
    ) {
      continue;
    }
    const raw = entry?.sourceUrl || entry?.url || "";
    if (!raw) continue;
    const normalized = normalizeUrl(raw);
    if (!normalized) continue;
    if (!map.has(normalized)) map.set(normalized, new Set());
    map.get(normalized).add(resolveDownloadKind(entry));
  }
  return map;
}

function getUnresolvedFailedHistoryEntryId(url, downloadKind) {
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) return "";
  const historyEntries = getHistoryData();
  const entries = Array.isArray(historyEntries) ? historyEntries : [];
  const resolvedFailureIds = new Set(
    entries
      .filter((entry) => entry?.retryOfHistoryId)
      .map((entry) => String(entry.retryOfHistoryId)),
  );
  const timestampOf = (entry) => {
    const value = entry?.timestamp || entry?.createdAt || entry?.dateTime || "";
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  };
  return (
    entries
      .filter((entry) => {
        const failed =
          entry?.downloadStatus === "failed" ||
          entry?.status === "failed" ||
          entry?.status === "error" ||
          entry?.error === true ||
          (entry?.error && typeof entry.error === "object");
        const entryId = String(entry?.id || "");
        return (
          failed &&
          entryId &&
          !resolvedFailureIds.has(entryId) &&
          normalizeUrl(entry?.sourceUrl || entry?.url || "") ===
            normalizedUrl &&
          resolveDownloadKind(entry) === downloadKind
        );
      })
      .sort((left, right) => timestampOf(right) - timestampOf(left))[0]?.id ||
    ""
  );
}

async function filterHistoryEntriesWithExistingFiles(entries = []) {
  const filePaths = Array.from(
    new Set(entries.map((entry) => entry?.filePath).filter(Boolean)),
  );
  if (!filePaths.length) return entries;
  try {
    const result = await window.electron.invoke(
      "history:inspect-files",
      filePaths,
    );
    if (result?.success === false) {
      throw new Error(result.error || "History file inspection failed");
    }
    const availability = new Map(
      (result?.files || []).map((item) => [item.filePath, item.exists]),
    );
    return entries.filter(
      (entry) => !entry?.filePath || availability.get(entry.filePath) !== false,
    );
  } catch (error) {
    console.warn("Failed to inspect history files:", error);
    return entries;
  }
}

function getDownloadedUrlMapSync() {
  try {
    const entries = getHistoryData();
    return buildDownloadedUrlMap(Array.isArray(entries) ? entries : []);
  } catch {
    return new Map();
  }
}

async function getDownloadedUrlMap() {
  const now = Date.now();

  let entries = [];
  try {
    const local = getHistoryData();
    if (Array.isArray(local) && local.length > 0) {
      entries = local;
    } else {
      entries = await loadHistoryEntries();
    }
  } catch (error) {
    console.warn("Failed to load history for duplicate detection:", error);
    entries = [];
  }
  const existingFileEntries =
    await filterHistoryEntriesWithExistingFiles(entries);
  downloadedUrlCache = {
    ts: now,
    map: buildDownloadedUrlMap(existingFileEntries),
  };
  return downloadedUrlCache.map;
}

function isAlreadyDownloaded(url, downloadedMap, requestedPayload) {
  const normalized = normalizeUrl(url);
  if (!normalized) return false;
  const kinds = downloadedMap.get(normalized);
  if (!kinds || !kinds.size) return false;
  return kinds.has(resolveDownloadKind(requestedPayload));
}

async function resolveQueueMetadata(url) {
  const cached = getCachedVideoInfo(url);
  if (cached?.title) return cached;
  try {
    const metadata = await getVideoPreview(url, { background: true });
    return metadata?.success ? metadata : null;
  } catch {
    return null;
  }
}

function getQueueController() {
  if (queueController) return queueController;
  queueRepository = createQueueRepository({
    storage: window.localStorage,
    maxJobs: QUEUE_MAX,
    validateJob: (job) =>
      isValidUrl(job?.url) &&
      isSupportedUrl(job?.url) &&
      job?.quality !== undefined,
    getSignature: (job) => getQueueSignature(job.url, job.quality),
  });
  if (window.electron?.mainQueue)
    remote = createMainClient({
      state,
      preview: resolveQueueMetadata,
      refresh: () => {
        for (const id of cancellingDownloadJobIds)
          if (!findDownloadJob(state, id)) cancellingDownloadJobIds.delete(id);
        const active = getActiveDownloadJobs(state).length > 0;
        downloadButton?.classList.toggle("loading", active);
        if (active && progressBarContainer) {
          progressBarContainer.style.opacity = 1;
          progressBarContainer.classList.add("is-active");
        }
        if (!active) {
          resetProgressIndicator();
          if (buttonText) buttonText.textContent = t("actions.download");
        }
        syncDownloadState();
        syncDownloadPoolToast();
      },
    });
  queueController = createQueueController({
    remote,
    state,
    repository: queueRepository,
    maxJobs: QUEUE_MAX,
    normalizeItem: (item) =>
      normalizeQueueItem(
        remote ? { ...item, jobId: "job-" + crypto.randomUUID() } : item,
      ),
    validateUrl: (url) => isValidUrl(url) && isSupportedUrl(url),
    getSignature: (job) => getQueueSignature(job.url, job.quality),
    isAlreadyDownloaded,
    resolveMetadata: resolveQueueMetadata,
    startJob: (job) =>
      initiateDownload(job.url, job.quality, {
        fromQueue: true,
        jobId: job.jobId?.startsWith("job-") ? job.jobId : undefined,
        initialTitle: job.title || "",
      }),
    onChange: (_snapshot, reason) => {
      if (reason !== "progress" && !(remote && reason === "enqueue"))
        updateQueueDisplay();
    },
    onStarted: (_job, reason) => {
      if (reason !== "silent") showQueueStartIndicator();
    },
  });
  return queueController;
}

function markAsDownloaded(url, downloadKind) {
  const normalized = normalizeUrl(url);
  if (!normalized) return;
  const kind = resolveDownloadKind({ downloadKind });
  if (!downloadedUrlCache.map.has(normalized)) {
    downloadedUrlCache.map.set(normalized, new Set());
  }
  downloadedUrlCache.map.get(normalized).add(kind);
  downloadedUrlCache.ts = Date.now();
}

function enqueueMany(urls, quality, options = {}) {
  const result = getQueueController().enqueueMany(urls, quality, {
    ...options,
    downloadedMap: options.downloadedMap || getDownloadedUrlMapSync(),
  });
  console.log(QUEUE_LOG_TAG, "enqueueMany", {
    ...result,
  });
  return result;
}

const getQueueStatusMeta = (status, progress) => {
  const statusMap = {
    downloading: {
      label: t("queue.status.downloading"),
      icon: "loader-circle",
    },
    pending: { label: t("queue.status.pending"), icon: "clock-3" },
    paused: { label: t("queue.status.paused"), icon: "pause" },
    error: { label: t("queue.status.error"), icon: "alert-circle" },
  };
  const theme = QUEUE_COLORS.status[status] || QUEUE_COLORS.status.pending;
  return {
    label:
      status === "downloading"
        ? `${statusMap[status].label} ${Math.max(0, Math.min(100, Number(progress) || 0)).toFixed(0)}%`
        : statusMap[status].label,
    icon: statusMap[status]?.icon || "clock-3",
    style: `background:${theme.bg};border:1px solid ${theme.border};color:${theme.color};`,
  };
};

const getQueueProgressRenderData = (item) => {
  const stageChipLabel =
    item.status === "downloading" && item.stage
      ? t(`queue.stage.${item.stage}`)
      : "";
  const eta =
    item.status === "downloading"
      ? formatEtaEstimate(item.createdAt, item.progress)
      : "";
  return {
    progress: item.progress,
    progressLabel: getQueueStatusMeta(item.status, item.progress).label,
    stageLabel: stageChipLabel ? ` · ${stageChipLabel}` : "",
    stageChipLabel,
    etaLabel: eta ? ` · ${eta}` : "",
    metricsLabel: formatQueueMetrics(item),
  };
};

function updateQueueDisplay() {
  ensureDownloadJobsState(state);
  const activeItems = getActiveDownloadJobs(state).map((item) =>
    normalizeQueueItem({
      id: item.jobId,
      title: item.title || makeQueueTitle(item.url),
      url: item.url,
      quality: item.quality,
      type: resolveDownloadKind(item.quality),
      status: "downloading",
      progress: Number(item.progress) || 0,
      size: item.size || "",
      thumbnail: item.thumbnail || "",
      filePath: item.filePath || "",
      stage: item.stage || "prepare",
      downloadedBytes: item.downloadedBytes,
      totalBytes: item.totalBytes,
      totalBytesApproximate: item.totalBytesApproximate,
      speedBytesPerSec: item.speedBytesPerSec,
      etaSeconds: item.etaSeconds,
      createdAt: item.createdAt || 0,
    }),
  );
  paintActivity(activeItems, formatBytes);
  const pendingItems = getPendingDownloadJobs(state).map((item) =>
    normalizeQueueItem({
      ...item,
      status:
        item.status === JOB_STATUS.paused || state.suppressAutoPump
          ? "paused"
          : "pending",
    }),
  );
  const errorItems = getFailedDownloadJobs(state).map((item) =>
    normalizeQueueItem({ ...item, status: "error" }),
  );
  const counts = getQueueCounts(state);
  const activeCount = counts.active;
  const pendingCount = counts.pending;
  const totalVisible =
    activeCount + pendingCount + errorItems.length + savedCards.size;
  const batches = state.batches || [];
  renderBatchStatus(batches, remote);
  const checking = batches.reduce((n, b) => n + b.checking, 0);
  const issues = batches.reduce(
    (n, b) => n + b.errors.length,
    errorItems.length,
  );
  const hasQueueItems = totalVisible > 0 || batches.length > 0;
  const queueButton = document.getElementById("pulse-queue");
  if (queueButton) {
    if (!hasQueueItems) {
      if (
        queueButton === document.activeElement ||
        queueInfo?.contains(document.activeElement)
      ) {
        document.getElementById("open-history")?.focus({ preventScroll: true });
      }
      queueButton.setAttribute("aria-expanded", "false");
    }
    queueButton.hidden = !hasQueueItems;
  }
  const activeJobIds = new Set(
    activeItems.map((item) => item.jobId || item.id).filter(Boolean),
  );
  for (const jobId of cancellingDownloadJobIds) {
    if (!activeJobIds.has(jobId)) cancellingDownloadJobIds.delete(jobId);
  }

  const summary = document.getElementById("queue-summary");
  if (summary) {
    const activity =
      activeCount || pendingCount
        ? t("hero.jobs", { active: activeCount, waiting: pendingCount })
        : "";
    summary.textContent = [
      totalVisible,
      activity,
      checking ? t("batch.checking", { count: checking }) : "",
      issues ? "⚠ " + issues : "",
    ]
      .filter((part) => part !== "")
      .join(" · ");
    summary.classList.toggle("has-errors", issues > 0);
  }
  const totalCounter = document.getElementById("queue-total-count");
  if (totalCounter) totalCounter.textContent = `(${totalVisible})`;

  if (queueInfo) {
    queueInfo.classList.remove("hidden");
    if (queueStartButton) {
      queueStartButton.disabled = pendingCount <= 0;
      queueStartButton.classList.toggle("hidden", pendingCount <= 0);
    }
    if (queuePauseButton) {
      queuePauseButton.disabled = activeCount <= 0 && pendingCount <= 0;
      queuePauseButton.classList.toggle(
        "hidden",
        activeCount <= 0 && pendingCount <= 0,
      );
      queuePauseButton.classList.toggle("is-active", state.suppressAutoPump);
      const pauseKey = state.suppressAutoPump
        ? "queue.resume.title"
        : "queue.pause.title";
      const pauseShortKey = state.suppressAutoPump
        ? "queue.resume.short"
        : "queue.pause.short";
      const pauseLabel = t(pauseKey);
      const pauseShortLabel = t(pauseShortKey);
      const pauseIcon = queuePauseButton.querySelector("[data-lucide]");
      const pauseText = queuePauseButton.querySelector("[data-i18n]");
      if (pauseIcon) {
        pauseIcon.setAttribute(
          "data-lucide",
          state.suppressAutoPump ? "play" : "pause",
        );
      }
      if (pauseText) {
        pauseText.textContent = pauseShortLabel;
        pauseText.setAttribute("data-i18n", pauseShortKey);
      }
      queuePauseButton.setAttribute("title", pauseLabel);
      queuePauseButton.setAttribute("aria-label", pauseLabel);
      queuePauseButton.setAttribute(
        "aria-pressed",
        String(Boolean(state.suppressAutoPump)),
      );
      queuePauseButton.setAttribute("data-bs-original-title", pauseLabel);
      queuePauseButton.setAttribute("data-i18n-title", pauseKey);
      queuePauseButton.setAttribute("data-i18n-aria", pauseKey);
    }
    if (queueClearButton) {
      const clearableCount = pendingCount + errorItems.length;
      queueClearButton.disabled = clearableCount <= 0;
      queueClearButton.classList.toggle("hidden", clearableCount <= 0);
    }
    if (queueRetryFailedButton) {
      const retryableFailedCount = getRetryableFailedJobs().length;
      queueRetryFailedButton.classList.toggle(
        "hidden",
        retryableFailedCount <= 0,
      );
      queueRetryFailedButton.disabled = retryableFailedCount <= 0;
    }
  }

  if (queueList) {
    queueList.classList.toggle("hidden", Boolean(state.queueCollapsed));
  }
  if (queueToggleButton) {
    queueToggleButton.classList.toggle(
      "is-collapsed",
      Boolean(state.queueCollapsed),
    );
    const key = state.queueCollapsed
      ? "queue.toggle.expand.title"
      : "queue.toggle.collapse.title";
    const label = t(key);
    queueToggleButton.setAttribute("title", label);
    queueToggleButton.setAttribute("aria-label", label);
    queueToggleButton.setAttribute(
      "aria-expanded",
      String(!state.queueCollapsed),
    );
    queueToggleButton.setAttribute("data-bs-original-title", label);
    queueToggleButton.setAttribute("data-i18n-title", key);
    queueToggleButton.setAttribute("data-i18n-aria", key);
  }
  updateDownloadJobSummary();

  const rowMarkup = (item, _displayIndex, group, pendingIndex = -1) => {
    const fullUrl = String(item.url || "");
    const cachedTitle = makeQueueTitle(fullUrl);
    const titleLabel = String(
      item.title || cachedTitle || t("queue.title.loading"),
    );
    const stageLabel =
      item.status === "downloading" && item.stage
        ? t(`queue.stage.${item.stage}`)
        : "";
    const interrupted = item.errorCode === "INTERRUPTED";
    const reasonLabel = interrupted
      ? t("queue.interrupted")
      : item.status === "error"
        ? getQueueReasonLabel(item)
        : "";
    const qualityLabel = getQueueQualityLabel(item.quality);
    const kindLabel =
      item.type === "audio"
        ? t("queue.kind.audio")
        : item.type === "subtitle"
          ? t("queue.kind.subtitle")
          : "";
    const source = detectSource(fullUrl);
    const hasFilePath = Boolean(item.filePath);
    const isHistoryRecovery =
      item.errorCode === HISTORY_SAVE_ERROR_CODE && hasFilePath;
    const itemIdentity = getQueueItemIdentity(item);
    const isAuth = ["AUTH_REQUIRED", "CAPTCHA_REQUIRED"].includes(
      item.errorCode,
    );
    const isUnavailable = [
      "NOT_FOUND",
      "PRIVATE_CONTENT",
      "UNAVAILABLE",
      "GEO_BLOCKED",
    ].includes(item.errorCode);
    const secondaryAction = isHistoryRecovery
      ? { id: "reveal-recovery", label: t("queue.item.reveal.title") }
      : isAuth
        ? { id: "configure-cookies", label: t("queue.action.configureCookies") }
        : isUnavailable
          ? { id: "open-source", label: t("queue.action.openSource") }
          : null;
    return createQueueCardMarkup({
      group,
      id: itemIdentity,
      pendingIndex,
      title: titleLabel,
      thumbnail: item.thumbnail,
      source: source.label,
      sourceShort: source.label.slice(0, 1),
      kindQuality: [kindLabel, qualityLabel].filter(Boolean).join(" · "),
      progress: Math.max(0, Math.min(100, Number(item.progress) || 0)),
      progressLabel: `${Math.round(Number(item.progress) || 0)}%`,
      progressAria: t("queue.progress.aria", { title: titleLabel }),
      stageLabel,
      metricsLabel: formatQueueMetrics(item),
      cancelling: cancellingDownloadJobIds.has(item.jobId),
      pauseLabel: remote ? t("queue.pause.short") : "",
      cancelLabel: t("queue.item.cancel.title"),
      dragLabel: t("queue.item.drag.title"),
      startLabel: t("queue.item.start.title"),
      menuLabel: t("queue.menu.open"),
      pausedLabel: item.waiting
        ? t("queue.wait." + item.waiting)
        : item.status === "paused"
          ? t("queue.status.paused")
          : "",
      pendingLabel: t("queue.status.pending"),
      reasonLabel,
      detailsLabel: t("queue.error.details"),
      errorMessage: interrupted
        ? ""
        : item.errorMessage || item.reason || reasonLabel,
      retryable: item.retryable || isHistoryRecovery,
      retryLabel: interrupted
        ? t(resumableJobs.has(item.jobId) ? "queue.continue" : "queue.restart")
        : isHistoryRecovery
          ? t("queue.item.archiveRetry.title")
          : t(
              item.retryable
                ? "queue.action.retry"
                : "queue.retryState.needsAction",
            ),
      retryDelay: item.retryAfterMinutes
        ? t("queue.retryAfter", { minutes: item.retryAfterMinutes })
        : "",
      secondaryAction,
      historyRecovery: isHistoryRecovery,
      openLabel: t("queue.item.open.title"),
      revealLabel: t("queue.item.reveal.title"),
      removeLabel: t("queue.item.remove.title"),
    });
  };

  if (queueList && queueRenderer) {
    queueList.setAttribute("role", "list");
    queueList.setAttribute("aria-live", "off");
    if (!hasQueueItems) {
      const emptyMarkup = `
        <div class="queue-empty">
          <span class="queue-empty-icon" aria-hidden="true"><i data-lucide="inbox"></i></span>
          <p class="queue-empty-title">${escapeQueueHtml(t("queue.empty.title"))}</p>
          <p class="queue-empty-hint">${escapeQueueHtml(t("queue.empty.hint"))}</p>
        </div>
      `;
      queueRenderer.render({ rows: [], emptyMarkup });
    } else {
      const groupedRows = {
        active: activeItems.map((item) => ({
          item,
          group: "active",
        })),
        saved: Array.from(savedCards.values(), (item) => ({
          item,
          group: "saved",
        })),
        pending: pendingItems.map((item, pendingIndex) => ({
          item,
          group: "pending",
          pendingIndex,
        })),
        error: errorItems.map((item) => ({
          item,
          group: "error",
        })),
      };
      const visibleGroups = ["active", "saved", "pending", "error"];
      const visibleRows = visibleGroups.flatMap(
        (group) => groupedRows[group] || [],
      );
      const sectionLabels = {
        active: t("queue.section.active"),
        saved: t("queue.section.saved"),
        pending: t("queue.section.next"),
        error: t("queue.section.attention"),
      };
      const sectionCounts = {
        active: activeItems.length,
        saved: savedCards.size,
        pending: pendingItems.length,
        error: errorItems.length,
      };
      const rows = visibleRows.map((row, displayIndex) => {
        const id = getQueueItemIdentity(row.item);
        const progressData =
          row.group === "active" ? getQueueProgressRenderData(row.item) : {};
        return {
          id,
          markup: rowMarkup(
            row.item,
            displayIndex,
            row.group,
            row.pendingIndex ?? -1,
          ),
          structureKey: JSON.stringify({
            id,
            displayIndex,
            group: row.group,
            pendingIndex: row.pendingIndex ?? -1,
            status: row.item.status,
            title: row.item.title,
            url: row.item.url,
            size: row.item.size,
            quality: row.item.quality,
            type: row.item.type,
            reason: row.item.reason,
            resumable: resumableJobs.has(row.item.jobId),
            retryable: row.item.retryable,
            filePath: row.item.filePath,
            thumbnail: row.item.thumbnail,
            errorMessage: row.item.errorMessage,
            retryAfterMinutes: row.item.retryAfterMinutes,
            cancelling: cancellingDownloadJobIds.has(row.item.jobId),
            locale: t("queue.status.pending"),
          }),
          section: row.group,
          sectionLabel: sectionLabels[row.group],
          sectionCount: sectionCounts[row.group],
          ...progressData,
        };
      });
      const filteredEmptyMarkup = `
          <div class="queue-empty">
            <span class="queue-empty-icon" aria-hidden="true"><i data-lucide="list-filter"></i></span>
            <p class="queue-empty-title">${escapeQueueHtml(t("queue.empty.title"))}</p>
            <p class="queue-empty-hint">${escapeQueueHtml(t("queue.empty.hint"))}</p>
          </div>
        `;
      queueRenderer.render({ rows, emptyMarkup: filteredEmptyMarkup });
    }
  }
  applyLucideIcons();
  updateDownloaderTabLabel();
}

let progressResetTimer = null;
let queueDragState = null;

function movePendingQueueItem(fromIndex, toIndex) {
  const pendingJobs = [...getPendingDownloadJobs(state)];
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= pendingJobs.length ||
    toIndex >= pendingJobs.length ||
    fromIndex === toIndex
  ) {
    return false;
  }
  const item = pendingJobs[fromIndex];
  const moved = getQueueController().move(
    item.jobId || item.id || item.signature,
    toIndex,
  );
  if (!moved) return false;
  console.log(QUEUE_LOG_TAG, "move-item", { from: fromIndex, to: toIndex });
  return true;
}

function handleQueueMenuAction(action, context = {}) {
  const jobId = String(context.jobId || "").trim();
  const fromIndex = findPendingQueueIndex(jobId);
  if (fromIndex < 0) return;
  if (action === "move-top" || action === "download-next") {
    getQueueController().move(jobId, "top");
    if (action === "download-next") {
      getQueueController().startOne(jobId);
    }
    return;
  }
  if (action === "move-bottom") {
    getQueueController().move(jobId, "bottom");
    return;
  }
  if (action === "remove") {
    const removed = getQueueController().remove(jobId);
    if (removed) showQueueRemovalUndo([removed], "queue.item.removed");
  }
}

const clearProgressResetTimer = () => {
  if (progressResetTimer) {
    clearTimeout(progressResetTimer);
    progressResetTimer = null;
  }
};

const resetProgressIndicator = () => {
  if (!progressBarContainer) return;
  progressBarContainer.style.opacity = 0;
  progressBarContainer.classList.remove("is-active", "is-complete");
  progressBarContainer.setAttribute("aria-valuenow", "0");
  progressBarContainer.style.setProperty("--progress-ratio", "0");
};

function resetDownloadUiState(options = {}) {
  const {
    suppressAutoPump = state.suppressAutoPump,
    resetActiveDownloads = true,
  } = options;
  clearProgressResetTimer();
  getQueueController().setPaused(Boolean(suppressAutoPump));
  if (resetActiveDownloads) {
    getActiveDownloadJobs(state).forEach((job) =>
      getQueueController().finish(job.jobId, { status: JOB_STATUS.cancelled }),
    );
  }
  state.isDownloading = false;
  if (downloadButton) {
    downloadButton.classList.remove("disabled", "loading");
  }
  if (buttonText) {
    buttonText.textContent = t("actions.download");
  }
  if (downloadCancelButton) {
    downloadCancelButton.disabled = true;
    downloadCancelButton.setAttribute("title", t("actions.cancelDownload"));
    downloadCancelButton.setAttribute(
      "aria-label",
      t("actions.cancelDownload"),
    );
    downloadCancelButton.setAttribute(
      "data-bs-original-title",
      t("actions.cancelDownload"),
    );
  }
  if (urlInput) {
    urlInput.disabled = false;
  }
  if (cancelCountBadge) {
    cancelCountBadge.textContent = "0";
    cancelCountBadge.classList.add("hidden");
  }
  resetProgressIndicator();
  syncDownloadState();
  syncDownloadPoolToast();
}

const clearUrlInputAfterSubmit = () => {
  resetBatchReview("submitted");
  if (!urlInput) return;
  urlInput.value = "";
  try {
    urlInput.dispatchEvent(new Event("input", { bubbles: true }));
  } catch {}
  try {
    urlInput.focus();
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent("download:url-submitted"));
  } catch {}
};

async function openCompletedDownload(task) {
  try {
    const result = await window.electron.invoke(
      "open-last-video",
      task.filePath,
    );
    if (!result?.success) throw new Error(result?.error || "Open failed");
  } catch (error) {
    console.error("Error opening completed download:", error);
    showToast(t("queue.item.open.error"), "error");
  }
}

async function revealCompletedDownload(task) {
  try {
    await window.electron.invoke("open-download-folder", task.filePath);
  } catch (error) {
    console.error("Error revealing completed download:", error);
    showToast(t("queue.item.reveal.error"), "error");
  }
}

function buildHistoryEntryFromQueueJob(task) {
  const timestamp =
    Number(task?.completedAt) ||
    Number(task?.updatedAt) ||
    Number(task?.createdAt) ||
    Date.now();
  return {
    id:
      task?.historyEntryId || task?.jobId || task?.id || `history-${timestamp}`,
    fileName:
      task?.title || makeQueueTitle(task?.url) || makeQueueUrlLabel(task?.url),
    filePath: task?.filePath || "",
    quality: getQueueQualityLabel(task?.quality),
    downloadKind: resolveDownloadKind(task),
    retryOfHistoryId: getUnresolvedFailedHistoryEntryId(
      task?.url,
      resolveDownloadKind(task),
    ),
    sourceUrl: task?.url || "",
    dateTime: new Date(timestamp).toLocaleString("ru-RU", { hour12: false }),
    downloadStatus: "done",
  };
}

function createHistoryRecoveryJob(task) {
  return normalizeQueueItem({
    ...task,
    status: JOB_STATUS.failed,
    progress: 100,
    stage: "finalize",
    reason: t("queue.reason.historySaveFailed"),
    errorCode: HISTORY_SAVE_ERROR_CODE,
    retryable: false,
    failedAt: Date.now(),
  });
}

async function archiveRecoveredDownload(task) {
  if (!task?.filePath) return false;
  const saved = await addNewEntryToHistory(
    buildHistoryEntryFromQueueJob(task),
    {
      replaceExistingFilePath: false,
    },
  );
  if (!saved) return false;
  getQueueController().remove(task.jobId || task.id || task.signature);
  persistCompletedJobs(
    loadCompletedJobs().filter(
      (legacyJob) =>
        legacyJob.filePath !== task.filePath &&
        (legacyJob.jobId || legacyJob.id) !== (task.jobId || task.id),
    ),
  );
  markAsDownloaded(task.url, resolveDownloadKind(task));
  showToast(t("queue.item.archiveRetry.success"), "success");
  return true;
}

async function migrateLegacyCompletedJobs() {
  const legacyJobs = loadCompletedJobs();
  if (!legacyJobs.length) return;
  try {
    const historyEntries = await loadHistoryEntries();
    const knownPaths = new Set(
      historyEntries
        .map((entry) => String(entry?.filePath || ""))
        .filter(Boolean),
    );
    const additions = legacyJobs
      .filter((job) => job.filePath && !knownPaths.has(String(job.filePath)))
      .map(buildHistoryEntryFromQueueJob);
    if (additions.length) {
      await saveHistoryEntries([...additions, ...historyEntries]);
    }
    persistCompletedJobs([]);
    additions.forEach((entry) =>
      markAsDownloaded(entry.sourceUrl, entry.downloadKind),
    );
  } catch (error) {
    console.error("Failed to migrate completed queue jobs:", error);
    legacyJobs.forEach((job) => {
      const identity = job.jobId || job.id || job.signature;
      if (!findDownloadJob(state, identity)) {
        getQueueController().restore([createHistoryRecoveryJob(job)]);
      }
    });
    showToast(t("queue.migration.historyFailed"), "error");
  }
}

const downloadVideo = async (url, quality, options = {}) => {
  const { jobId } = options;
  console.log("Инициирование загрузки по URL:", url, "с качеством:", quality, {
    jobId,
  });
  const requestedDownloadKind = resolveDownloadKind(quality);
  let historyRecorded = false;
  try {
    const response = await window.electron.invoke(
      "download-video",
      url,
      quality,
      jobId,
    );

    if (response?.cancelled) {
      console.log("Загрузка отменена.", { jobId });
      return { cancelled: true };
    }

    if (response?.success === false || response?.errorCode) {
      if (response?.code === "dependenciesBusy") {
        const message = t("tools.maintenance");
        showToast(message, "warning");
        return {
          error: true,
          message,
          errorCode: "DEPENDENCIES_BUSY",
          retryable: true,
        };
      }
      if (response?.subtitleFallbackQuality) {
        const fallbackSource =
          response.subtitleFallbackQuality.subtitleSource === "automatic"
            ? t("quality.subtitle.sourceAutomatic")
            : t("quality.subtitle.sourceManual");
        const useFallback = await showConfirmationDialog({
          title: t("download.subtitleFallback.title"),
          subtitle: t("download.subtitleFallback.subtitle"),
          message: t("download.subtitleFallback.message", {
            lang: response.subtitleFallbackQuality.subtitleLang,
            source: fallbackSource,
          }),
          confirmText: t("download.subtitleFallback.confirm"),
          cancelText: t("download.subtitleFallback.cancel"),
        });
        if (useFallback) {
          return downloadVideo(url, response.subtitleFallbackQuality, options);
        }
      }
      const errorDetails = getDownloadErrorDetails(
        response?.errorCode
          ? {
              message: `${response.errorCode}: ${response?.message || ""}`,
              errorCode: response.errorCode,
              retryable: response.retryable,
            }
          : response,
      );
      showToast(formatDownloadErrorToast(response), "error");
      return {
        error: true,
        message: response?.message || errorDetails.message || "",
        errorCode: response?.errorCode || errorDetails.code || "UNKNOWN",
        retryable:
          typeof response?.retryable === "boolean"
            ? response.retryable
            : errorDetails.retryable,
        retryAfterMinutes:
          Number(response?.retryAfterMinutes) ||
          Number(errorDetails.retryAfterMinutes) ||
          0,
      };
    }

    const {
      fileName,
      filePath,
      quality: selectedQuality,
      actualQuality,
      sourceUrl,
      thumbnail: resolvedThumbnail = "",
      cancelled,
    } = response || {};

    if (cancelled) {
      console.log("Загрузка отменена.", { jobId });
      return { cancelled: true };
    }

    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("ERR_OUTPUT_NOT_SAVED");
    }

    console.log("Файл загружен:", {
      fileName,
      filePath,
      selectedQuality,
      actualQuality,
      sourceUrl,
      jobId,
    });

    const currentDateTime = new Date().toLocaleString("ru-RU", {
      hour12: false,
    });
    const entryId = Date.now();
    try {
      let thumbnail = resolvedThumbnail;
      let thumbnailCacheFile = "";
      if (thumbnail) {
        try {
          const cacheResult = await window.electron.invoke(
            "cache-history-preview",
            {
              url: thumbnail,
              entryId,
              fileName,
            },
          );
          if (cacheResult?.success && cacheResult.filePath) {
            thumbnailCacheFile = cacheResult.filePath;
          }
        } catch (err) {
          console.warn("Failed to cache preview thumbnail:", err);
        }
      }

      const newLogEntry = {
        id: entryId,
        fileName,
        filePath,
        quality: actualQuality,
        downloadKind: requestedDownloadKind,
        retryOfHistoryId: getUnresolvedFailedHistoryEntryId(
          sourceUrl || url,
          requestedDownloadKind,
        ),
        dateTime: currentDateTime,
        thumbnail,
        thumbnailCacheFile,
        sourceUrl,
      };

      historyRecorded =
        (await addNewEntryToHistory(newLogEntry, {
          replaceExistingFilePath: false,
        })) !== false;
      if (historyRecorded) {
        markAsDownloaded(sourceUrl || url, requestedDownloadKind);
      }

      if (historyContainer) historyContainer.scrollTop = 0;
    } catch (postProcessError) {
      console.warn(
        "Post-download history bookkeeping failed, but file is already saved:",
        postProcessError,
      );
    }

    try {
      window.localStorage.setItem("lastDownloadedFile", filePath);
      if (openLastVideoButton) openLastVideoButton.disabled = false;
    } catch (error) {
      console.warn("Failed to remember the last saved file:", error);
    }
    return { ok: true, filePath, historyRecorded };
  } catch (error) {
    if (error.message?.includes("ERR_OUTPUT_NOT_SAVED")) {
      const message = t("queue.reason.missingOutput");
      showToast(message, "error");
      return {
        error: true,
        message,
        errorCode: "OUTPUT_NOT_SAVED",
        retryable: true,
      };
    }
    if (error.message === "Download cancelled") {
      showToast(t("download.cancelled"), "warning");
      return { cancelled: true };
    } else if (
      error.message === "Пул загрузок заполнен" ||
      error.message === "Parallel download limit reached"
    ) {
      showToast(t("download.pool.full"), "warning");
      return { poolFull: true };
    } else {
      console.error("Ошибка при загрузке видео:", error);
      const errorDetails = getDownloadErrorDetails(error);
      showToast(formatDownloadErrorToast(error), "error");
      return {
        error: true,
        message: errorDetails.message,
        errorCode: errorDetails.code,
        retryable: errorDetails.retryable,
        retryAfterMinutes: Number(errorDetails.retryAfterMinutes) || 0,
      };
    }
  }
};

function showQueueStartIndicator() {
  if (!queueIndicator) return;
  queueIndicator.classList.add("show");
  queueIndicator.classList.remove("hidden");
  setTimeout(() => {
    queueIndicator.classList.remove("show");
    queueIndicator.classList.add("hidden");
  }, 1500);
}

function pumpDownloadPool(reason = "auto") {
  const activeCount = getActiveDownloadJobs(state).length;
  const started = getQueueController().pump(reason);
  if (started > 0) {
    console.log(QUEUE_LOG_TAG, "pump", {
      reason,
      started,
      activeCountBefore: activeCount,
    });
  }
}

function startPendingQueueItem(identity) {
  const started = getQueueController().startOne(identity);
  if (started) console.log(QUEUE_LOG_TAG, "manual-start-one", { identity });
  return started;
}

const initiateDownload = async (url, quality, options = {}) => {
  if (remote) {
    enqueueMany([url], quality, options);
    return;
  }
  const { fromQueue = false, initialTitle = "" } = options;
  const signature = getQueueSignature(url, quality);
  removeFailedBySignature(signature);
  if (getCurrentDownloadSignatures().has(signature)) {
    return null;
  }

  const maxActive =
    Number(state.maxParallelDownloads) || PARALLEL_DOWNLOAD_LIMIT;
  if (getActiveDownloadJobs(state).length >= maxActive) {
    if (!fromQueue) {
      enqueueMany([url], quality, { downloadedMap: getDownloadedUrlMapSync() });
      showToast(t("download.url.queued"), "info");
    }
    return null;
  }

  if (fromQueue) {
    ensureQueueFormatsReady(url, quality);
  }

  clearProgressResetTimer();
  downloadButton.classList.add("loading");
  if (progressBarContainer) {
    progressBarContainer.style.opacity = 1;
    progressBarContainer.classList.remove("is-complete");
    progressBarContainer.classList.add("is-active");
  }

  const jobId =
    options.jobId ||
    `job-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  addActiveDownload(
    normalizeQueueItem({
      id: jobId,
      jobId,
      url,
      title: initialTitle || makeQueueTitle(url),
      thumbnail: getCachedVideoInfo(url)?.thumbnail || "",
      quality,
      status: "downloading",
      progress: 0,
      signature,
    }),
  );
  // Если заголовка пока нет в кэше, подтянем его в фоне и перерисуем строку.
  void ensureQueueTitle(url, { jobId, signature });

  let result = null;
  try {
    result = await downloadVideo(url, quality, { jobId });
  } finally {
    const activeEntry = findActiveDownload(jobId);
    const resolvedTitle = String(
      activeEntry?.title || makeQueueTitle(url) || "",
    );
    if (result?.error) {
      const failedSignatures = getFailedSignatures();
      if (!failedSignatures.has(signature)) {
        const errorDetails = {
          code: result.errorCode || "UNKNOWN",
          retryable:
            typeof result.retryable === "boolean" ? result.retryable : true,
          message: result.message || "",
          retryAfterMinutes: Number(result.retryAfterMinutes) || 0,
        };
        await addNewEntryToHistory({
          id: `${jobId}-failed`,
          fileName:
            resolvedTitle || makeQueueTitle(url) || makeQueueUrlLabel(url),
          filePath: "",
          quality: getQueueQualityLabel(quality),
          downloadKind: resolveDownloadKind(quality),
          sourceUrl: url,
          dateTime: new Date().toLocaleString("ru-RU", { hour12: false }),
          downloadStatus: "failed",
          errorCode: errorDetails.code,
          errorMessage: errorDetails.message,
          retryable: errorDetails.retryable,
        });
        getQueueController().finish(jobId, {
          id: jobId,
          jobId,
          title: resolvedTitle,
          thumbnail: activeEntry?.thumbnail || "",
          url,
          quality,
          status: JOB_STATUS.failed,
          stage: "",
          progress: 0,
          size: "",
          signature,
          reason: result.message || "",
          errorMessage: result.message || "",
          errorCode: errorDetails.code,
          retryable: errorDetails.retryable,
          retryAfterMinutes: errorDetails.retryAfterMinutes,
          failedAt: Date.now(),
        });
      }
    } else if (result?.ok && !result.historyRecorded) {
      getQueueController().finish(
        jobId,
        createHistoryRecoveryJob({
          id: jobId,
          jobId,
          title: resolvedTitle,
          url,
          quality,
          filePath: result.filePath || "",
          signature,
          createdAt: activeEntry?.createdAt,
        }),
      );
    } else {
      if (
        activeEntry &&
        result?.ok &&
        result.historyRecorded &&
        result.filePath
      ) {
        showSavedCard(activeEntry, result.filePath, resolvedTitle);
      }
      getQueueController().finish(jobId, {
        status: result?.cancelled ? JOB_STATUS.cancelled : JOB_STATUS.done,
      });
    }

    if (
      activeEntry &&
      result?.ok &&
      result.historyRecorded &&
      result.filePath
    ) {
      notify({
        id: "saved-" + jobId,
        type: "success",
        duration: 5500,
        title: t("download.complete.title"),
        message: resolvedTitle || result.filePath,
        actions: [
          {
            id: "open",
            label: t("pulse.open"),
            onClick: () => openCompletedDownload(result),
          },
          {
            id: "folder",
            label: t("pulse.folder"),
            onClick: () => revealCompletedDownload(result),
          },
        ],
      });
    }
    syncDownloadState();

    if (getActiveDownloadJobs(state).length === 0) {
      buttonText.textContent = t("actions.download");
      downloadButton.title = t("actions.download");
      initTooltips();
      downloadButton.classList.remove("disabled");
      downloadButton.classList.remove("loading");
      clearProgressResetTimer();
      const shouldDelayProgressReset =
        progressBarContainer?.classList.contains("is-complete");
      if (shouldDelayProgressReset) {
        progressResetTimer = setTimeout(() => {
          resetProgressIndicator();
          progressResetTimer = null;
        }, 900);
      } else {
        resetProgressIndicator();
      }
    }

    syncDownloadPoolToast();
  }
};

async function submitBatchUrls(
  urls,
  options = {},
  context = {},
  itemProfiles = [],
) {
  const inputAtSubmit = urlInput?.value;
  const validUrls = (Array.isArray(urls) ? urls : [])
    .map(normalizeUrl)
    .filter((url) => isValidUrl(url) && isSupportedUrl(url));
  if (!validUrls.length) {
    showToast(t("download.url.invalid"), "warning");
    return null;
  }
  const resolved =
    itemProfiles?.length === validUrls.length &&
    itemProfiles.every((item) => item.mediaPayload);
  const payload = resolved
    ? itemProfiles[0].mediaPayload
    : (await resolveDownloaderSelection(validUrls[0]))?.mediaPayload;
  if (!payload) {
    showToast(t("quality.quick.batchMediaRequired"), "warning");
    return null;
  }
  const downloadedMap = context.downloadedMap || (await getDownloadedUrlMap());
  const sharedProfile = buildQualityIntent(payload);
  const profileByUrl = new Map(
    (Array.isArray(itemProfiles) ? itemProfiles : []).map((item) => [
      normalizeUrl(item.url),
      item,
    ]),
  );
  const maxActive =
    Number(state.maxParallelDownloads) || PARALLEL_DOWNLOAD_LIMIT;
  const controller = getQueueController();
  const result = {
    added: 0,
    duplicates: 0,
    activeDup: 0,
    invalid: 0,
    capped: 0,
    alreadyDownloaded: 0,
  };
  const addedJobs = [];
  const existingJobs = controller.getSnapshot().jobs;
  const existingSignatures = new Set(
    existingJobs.map((job) => getQueueSignature(job.url, job.quality)),
  );
  let pendingCount = getPendingDownloadJobs(state).length;
  for (const url of validUrls) {
    const item = profileByUrl.get(url);
    const mediaQuality = item?.mediaPayload || sharedProfile;
    if (!mediaQuality) {
      result.invalid += 1;
      continue;
    }
    const requestedQualities = [
      mediaQuality,
      ...(Array.isArray(item?.subtitlePayloads) ? item.subtitlePayloads : []),
    ];
    const freshQualities = [];
    for (const quality of requestedQualities) {
      if (isAlreadyDownloaded(url, downloadedMap, quality)) {
        result.alreadyDownloaded += 1;
        continue;
      }
      const signature = getQueueSignature(url, quality);
      if (existingSignatures.has(signature)) {
        const duplicate = existingJobs.find(
          (job) => getQueueSignature(job.url, job.quality) === signature,
        );
        if (duplicate?.status === JOB_STATUS.running) result.activeDup += 1;
        else result.duplicates += 1;
        continue;
      }
      existingSignatures.add(signature);
      freshQualities.push(quality);
    }
    if (!freshQualities.length) continue;
    if (pendingCount + freshQualities.length > QUEUE_MAX) {
      result.capped += freshQualities.length;
      freshQualities.forEach((quality) =>
        existingSignatures.delete(getQueueSignature(url, quality)),
      );
      continue;
    }
    for (const quality of freshQualities) {
      const next = enqueueMany([url], quality, {
        ...options,
        downloadedMap,
      });
      Object.keys(result).forEach((key) => {
        result[key] += Number(next[key]) || 0;
      });
      if (next.added) {
        addedJobs.push({ url, quality });
        pendingCount += 1;
      }
    }
  }
  if (
    !remote &&
    !options.enqueueOnly &&
    !controller.getSnapshot().paused &&
    addedJobs.length > 0
  ) {
    const availableSlots = Math.max(
      0,
      maxActive - getActiveDownloadJobs(state).length,
    );
    const addedSignatures = new Set(
      addedJobs.map(({ url, quality }) => getQueueSignature(url, quality)),
    );
    const jobsBySignature = new Map(
      controller
        .getSnapshot()
        .jobs.filter((job) =>
          addedSignatures.has(getQueueSignature(job.url, job.quality)),
        )
        .map((job) => [getQueueSignature(job.url, job.quality), job]),
    );
    addedJobs
      .map(({ url, quality }) =>
        jobsBySignature.get(getQueueSignature(url, quality)),
      )
      .filter(Boolean)
      .slice(0, availableSlots)
      .forEach((job) => {
        const identity = job?.jobId || job?.id || job?.signature;
        if (identity) controller.startOne(identity);
      });
  }
  if (result.added === 0 && result.alreadyDownloaded > 0) {
    showToast(t("download.url.downloaded"), "info");
  } else {
    showToast(
      t("queue.summary.toast", { summary: summarizeEnqueueResult(result) }),
      "info",
    );
  }
  if (result.added > 0 && urlInput?.value === inputAtSubmit)
    clearUrlInputAfterSubmit();
  return result;
}

const handleDownloadButtonClick = async (options = {}) => {
  const reviewed = getBatchReviewDraft();
  if (reviewed?.confirmed && reviewed.urls.length > 0) {
    await submitBatchUrls(
      reviewed.urls,
      {
        ...options,
        enqueueOnly: Boolean(options.enqueueOnly),
      },
      {},
      reviewed.items,
    );
    return;
  }
  const raw = urlInput.value.trim();
  const maxActive =
    Number(state.maxParallelDownloads) || PARALLEL_DOWNLOAD_LIMIT;

  // Извлекаем URL из произвольного текста
  const validUrls = extractUrls(raw).filter(
    (u) => isValidUrl(u) && isSupportedUrl(u),
  );
  if (validUrls.length === 0) {
    showToast(t("download.url.invalid"), "warning");
    return;
  }
  const downloadedMap = await getDownloadedUrlMap();
  if (urlInput.value.trim() !== raw) return;

  const resolveSelectionForUrl = async (url) => {
    const selection = await resolveDownloaderSelection(url);
    if (!selection) {
      showToast(t("quality.quick.invalidSelection"), "warning");
      return null;
    }
    return selection;
  };

  // Если несколько: стартуем первый/добавляем остальные в очередь
  if (validUrls.length > 1) {
    await submitBatchUrls(validUrls, options, { downloadedMap });
    return;
  }

  // Один URL
  const url = validUrls[0];
  const selection = await resolveSelectionForUrl(url);
  if (!selection || urlInput.value.trim() !== raw) return;
  const payloads = [
    selection.mediaPayload,
    ...(selection.subtitlePayloads || []),
  ].filter(Boolean);
  const availablePayloads = payloads.filter(
    (payload) => !isAlreadyDownloaded(url, downloadedMap, payload),
  );
  if (!availablePayloads.length) {
    showToast(t("download.url.downloaded"), "info");
    return;
  }
  const payload = availablePayloads[0];
  const companionPayloads = availablePayloads.slice(1);
  const isPoolFull = getActiveDownloadJobs(state).length >= maxActive;
  if (
    isPoolFull ||
    options.enqueueOnly ||
    getQueueController().getSnapshot().paused
  ) {
    const result = availablePayloads.reduce(
      (summary, quality) => {
        const next = enqueueMany([url], quality, { ...options, downloadedMap });
        Object.keys(summary).forEach((key) => {
          summary[key] += Number(next[key]) || 0;
        });
        return summary;
      },
      {
        added: 0,
        duplicates: 0,
        activeDup: 0,
        invalid: 0,
        capped: 0,
        alreadyDownloaded: 0,
      },
    );
    showToast(
      t("queue.summary.toast", { summary: summarizeEnqueueResult(result) }),
      "info",
    );
    if (result.added > 0) clearUrlInputAfterSubmit();
  } else {
    if (getCurrentDownloadSignatures().has(getQueueSignature(url, payload))) {
      showToast(t("download.url.active"), "warning");
      return;
    }
    void initiateDownload(url, payload, { fromQueue: false });
    companionPayloads.forEach((quality) => {
      enqueueMany([url], quality, { ...options, downloadedMap });
    });
    pumpDownloadPool("auto");
    clearUrlInputAfterSubmit();
  }
};

async function resolveQueueClearTarget() {
  return showConfirmationDialog({
    title: t("queue.clear.confirm.title"),
    subtitle: t("queue.clear.confirm.subtitle"),
    message: t("queue.clear.confirm.message"),
    confirmText: t("queue.clear.confirm.confirm"),
    cancelText: t("queue.clear.confirm.cancel"),
    tone: "danger",
    choices: [
      {
        value: "pending",
        label: t("queue.clear.choice.pending"),
        description: t("queue.clear.choice.pending.description"),
      },
      {
        value: "error",
        label: t("queue.clear.choice.error"),
        description: t("queue.clear.choice.error.description"),
      },
      {
        value: "all",
        label: t("queue.clear.choice.all"),
        description: t("queue.clear.choice.all.description"),
      },
    ],
    defaultChoice: "all",
  });
}

function clearQueueJobs(target) {
  const removedJobs = getQueueController().clear(target);
  if (!removedJobs.length) return false;
  const pausedBeforeRemoval = Boolean(state.suppressAutoPump);
  if (target === "all" || target === "pending") {
    getQueueController().setPaused(false);
  }
  showQueueRemovalUndo(removedJobs, "queue.cleared", {
    restorePauseState: target === "all" || target === "pending",
    pausedBeforeRemoval,
  });
  return true;
}

function initDownloadButton() {
  downloadButton.addEventListener("pointerenter", warmupDownloadIntentInfo);
  downloadButton.addEventListener("focus", warmupDownloadIntentInfo);

  downloadButton.addEventListener("click", async () => {
    const opts = {
      enqueueOnly: downloadButton.dataset.enqueueOnly === "1",
    };
    delete downloadButton.dataset.enqueueOnly;
    await handleDownloadButtonClick(opts);
  });

  if (enqueueButton) {
    enqueueButton.addEventListener("click", async () => {
      console.log(QUEUE_LOG_TAG, "enqueue-button-click");
      await handleDownloadButtonClick({ enqueueOnly: true });
    });
  }

  if (queueClearButton) {
    queueClearButton.addEventListener("click", async () => {
      const target = await resolveQueueClearTarget();
      if (!target) return;
      if (clearQueueJobs(target)) {
        console.log(QUEUE_LOG_TAG, "clear", { target });
      }
    });
  }

  if (queuePauseButton) {
    queuePauseButton.addEventListener("click", () => {
      const activeCount = getActiveDownloadJobs(state).length;
      const pendingCount = getPendingDownloadJobs(state).length;
      if (activeCount <= 0 && pendingCount <= 0) return;
      const isResuming = state.suppressAutoPump;
      getQueueController().setPaused(!isResuming);
      if (isResuming) {
        showToast(t("queue.resume.toast"), "info");
        return;
      }
      showToast(
        t(activeCount > 0 ? "queue.pause.afterActive" : "queue.pause.toast"),
        "info",
      );
    });
  }

  if (queueToggleButton) {
    queueToggleButton.addEventListener("click", () => {
      getQueueController().setCollapsed(!state.queueCollapsed);
    });
  }

  if (queueList && !queueList.dataset.bound) {
    queueList.addEventListener(
      "error",
      (event) => {
        const image = event.target.closest?.("[data-queue-thumbnail]");
        if (!image) return;
        const fallback = document.createElement("span");
        fallback.className = "queue-card__thumbnail-fallback";
        fallback.setAttribute("aria-hidden", "true");
        fallback.textContent = "S";
        image.replaceWith(fallback);
      },
      true,
    );
    const clearQueueDragMarkers = () => {
      queueList.classList.remove("is-dragging");
      queueList
        .querySelectorAll(".queue-card.is-dragging, .queue-card.is-drag-over")
        .forEach((item) =>
          item.classList.remove("is-dragging", "is-drag-over"),
        );
    };

    queueList.addEventListener("dragstart", (e) => {
      const handle = e.target.closest("[data-queue-drag-handle]");
      if (!handle || !queueList.contains(handle)) return;
      const jobId = String(handle.dataset.jobId || "").trim();
      if (!jobId || findPendingQueueIndex(jobId) < 0) return;
      queueDragState = { jobId };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", jobId);
      }
      handle.closest(".queue-card")?.classList.add("is-dragging");
      queueList.classList.add("is-dragging");
    });

    queueList.addEventListener("dragover", (e) => {
      if (!queueDragState) return;
      const row = e.target.closest(".queue-card[data-queue-pending-index]");
      if (!row || !queueList.contains(row)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      queueList
        .querySelectorAll(".queue-card.is-drag-over")
        .forEach((item) => item.classList.remove("is-drag-over"));
      row.classList.add("is-drag-over");
    });

    queueList.addEventListener("dragleave", (e) => {
      const row = e.target.closest(".queue-card[data-queue-pending-index]");
      if (!row || row.contains(e.relatedTarget)) return;
      row.classList.remove("is-drag-over");
    });

    queueList.addEventListener("drop", (e) => {
      if (!queueDragState) return;
      const row = e.target.closest(".queue-card[data-queue-pending-index]");
      if (!row || !queueList.contains(row)) {
        clearQueueDragMarkers();
        queueDragState = null;
        return;
      }
      e.preventDefault();
      const fromIndex = findPendingQueueIndex(queueDragState.jobId);
      const targetJobId = String(row.dataset.jobId || "").trim();
      const targetIndex = findPendingQueueIndex(targetJobId);
      if (fromIndex < 0 || targetIndex < 0) {
        clearQueueDragMarkers();
        queueDragState = null;
        return;
      }
      const rect = row.getBoundingClientRect();
      const dropAfter = e.clientY > rect.top + rect.height / 2;
      let toIndex = targetIndex + (dropAfter ? 1 : 0);
      if (fromIndex < toIndex) toIndex -= 1;
      const lastIndex = getPendingDownloadJobs(state).length - 1;
      toIndex = Math.max(0, Math.min(lastIndex, toIndex));
      clearQueueDragMarkers();
      queueDragState = null;
      if (movePendingQueueItem(fromIndex, toIndex)) {
        showToast(t("queue.item.reordered"), "info");
      }
    });

    queueList.addEventListener("dragend", () => {
      clearQueueDragMarkers();
      queueDragState = null;
    });

    queueList.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const handle = e.target.closest("[data-queue-drag-handle]");
      const row = e.target.closest(".queue-card[data-queue-pending-index]");
      if (!row || !queueList.contains(row)) return;
      const isRowShortcut = e.target === row && e.altKey;
      const isHandleShortcut =
        Boolean(handle) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (!isHandleShortcut && !isRowShortcut) return;

      const jobId = String(row.dataset.jobId || "").trim();
      const fromIndex = findPendingQueueIndex(jobId);
      const direction = e.key === "ArrowUp" ? -1 : 1;
      const toIndex = fromIndex + direction;
      const pendingCount = getPendingDownloadJobs(state).length;
      e.preventDefault();
      if (
        !Number.isInteger(fromIndex) ||
        toIndex < 0 ||
        toIndex >= pendingCount
      ) {
        return;
      }

      if (!movePendingQueueItem(fromIndex, toIndex)) return;
      const movedRow = findQueueRow(jobId);
      const focusTarget = isHandleShortcut
        ? movedRow?.querySelector("[data-queue-drag-handle]")
        : movedRow;
      focusTarget?.focus();
      showToast(
        t(direction < 0 ? "queue.item.movedUp" : "queue.item.movedDown"),
        "info",
      );
    });

    queueList.addEventListener("click", async (e) => {
      const actionButton = e.target.closest("[data-queue-action]");
      const action = actionButton?.dataset.queueAction;
      const actionJobId = String(actionButton?.dataset.jobId || "").trim();
      if (action === "open-saved" || action === "reveal-saved") {
        const card = savedCards.get(actionJobId);
        if (!card) return;
        if (action === "open-saved") void openCompletedDownload(card);
        else void revealCompletedDownload(card);
        return;
      }
      if (action === "menu") {
        const index = findPendingQueueIndex(actionJobId);
        const total = getPendingDownloadJobs(state).length;
        const task = findDownloadJob(state, actionJobId);
        const title =
          String(task?.title || "").trim() ||
          makeQueueTitle(task?.url) ||
          makeQueueUrlLabel(task?.url);
        queueActionMenu?.open(
          {
            jobId: actionJobId,
            title,
            isFirst: index === 0,
            isLast: index === total - 1,
          },
          actionButton,
          {
            x: actionButton.getBoundingClientRect().right,
            y: actionButton.getBoundingClientRect().bottom,
          },
        );
        applyLucideIcons();
        return;
      }
      if (action === "configure-cookies") {
        openSettings();
        requestAnimationFrame(() =>
          document
            .getElementById("settings-ytdlp-cookies-mode-trigger")
            ?.focus(),
        );
        return;
      }
      if (action === "open-source") {
        const task = findDownloadJob(state, actionJobId);
        if (task?.url)
          void window.electron.invoke("open-external-link", task.url);
        return;
      }
      if (action === "reveal-recovery") {
        const task = findDownloadJob(state, actionJobId);
        if (task) void revealCompletedDownload(task);
        return;
      }
      if (action === "hold" && remote) {
        remote({ type: "hold", id: actionJobId });
        return;
      }
      const cancelJobButton = e.target.closest("[data-queue-cancel-job]");
      if (cancelJobButton) {
        const jobId = String(cancelJobButton.dataset.jobId || "").trim();
        if (!jobId || cancellingDownloadJobIds.has(jobId)) return;
        cancellingDownloadJobIds.add(jobId);
        updateQueueDisplay();
        void window.electron
          .invoke("cancel-download-job", { jobId })
          .then((result) => {
            if (!result?.success) {
              throw new Error(result?.error || "Cancel failed");
            }
            if (result.cancelled) {
              showToast(t("queue.item.cancelled"), "info");
              return;
            }
            cancellingDownloadJobIds.delete(jobId);
            updateQueueDisplay();
          })
          .catch((error) => {
            console.error("Error cancelling queue download:", error);
            cancellingDownloadJobIds.delete(jobId);
            updateQueueDisplay();
            showToast(t("queue.item.cancel.failed"), "error");
          });
        return;
      }

      const recoveryActionButton = e.target.closest(
        "[data-queue-open-recovery], [data-queue-reveal-recovery]",
      );
      if (recoveryActionButton) {
        const jobId = String(recoveryActionButton.dataset.jobId || "").trim();
        const task = findDownloadJob(state, jobId);
        if (
          task?.status !== JOB_STATUS.failed ||
          task.errorCode !== HISTORY_SAVE_ERROR_CODE ||
          !task.filePath
        )
          return;
        if (recoveryActionButton.hasAttribute("data-queue-open-recovery")) {
          void openCompletedDownload(task);
        } else {
          void revealCompletedDownload(task);
        }
        return;
      }

      const retryFailedBtn = e.target.closest("[data-queue-retry-failed]");
      if (retryFailedBtn) {
        const jobId = String(retryFailedBtn.dataset.jobId || "").trim();
        const task = findDownloadJob(state, jobId);
        if (task?.status !== JOB_STATUS.failed) return;
        if (remote && task.fallback) {
          const source = t(
            task.fallback.subtitleSource === "automatic"
              ? "quality.subtitle.sourceAutomatic"
              : "quality.subtitle.sourceManual",
          );
          if (
            await showConfirmationDialog({
              title: t("download.subtitleFallback.title"),
              subtitle: t("download.subtitleFallback.subtitle"),
              message: t("download.subtitleFallback.message", {
                lang: task.fallback.subtitleLang,
                source,
              }),
              confirmText: t("download.subtitleFallback.confirm"),
              cancelText: t("download.subtitleFallback.cancel"),
            })
          )
            remote({ type: "fallback", id: jobId });
          return;
        }
        if (task.errorCode === HISTORY_SAVE_ERROR_CODE) {
          void archiveRecoveredDownload(task);
          return;
        }
        if (task.retryable === false) {
          showToast(t("queue.item.retry.disabled"), "warning");
          return;
        }
        const signature = getQueueSignature(task.url, task.quality);
        if (getCurrentDownloadSignatures().has(signature)) {
          showToast(t("download.url.active"), "warning");
          return;
        }
        if (getQueueController().retry(jobId)) startPendingQueueItem(jobId);
        showToast(t("queue.item.retrying"), "info");
        return;
      }

      const startJobButton = e.target.closest("[data-queue-start-job]");
      if (startJobButton) {
        const jobId = String(startJobButton.dataset.jobId || "").trim();
        if (!remote) getQueueController().setPaused(true);
        startPendingQueueItem(jobId);
        return;
      }

      const moveBtn = e.target.closest("[data-queue-move]");
      if (moveBtn) {
        const jobId = String(moveBtn.dataset.jobId || "").trim();
        const idx = findPendingQueueIndex(jobId);
        const direction = moveBtn.dataset.queueMove;
        if (idx < 0) return;
        if (direction === "up" && idx > 0) {
          if (movePendingQueueItem(idx, idx - 1)) {
            showToast(t("queue.item.movedUp"), "info");
          }
        } else if (
          direction === "down" &&
          idx >= 0 &&
          idx < getPendingDownloadJobs(state).length - 1
        ) {
          if (movePendingQueueItem(idx, idx + 1)) {
            showToast(t("queue.item.movedDown"), "info");
          }
        }
        return;
      }

      const btn = e.target.closest("[data-queue-remove]");
      const failedRemoveBtn = e.target.closest("[data-queue-remove-failed]");
      if (failedRemoveBtn) {
        const jobId = String(failedRemoveBtn.dataset.jobId || "").trim();
        const task = findDownloadJob(state, jobId);
        if (task?.status !== JOB_STATUS.failed) return;
        getQueueController().remove(jobId);
        showQueueRemovalUndo([task], "queue.item.removed");
        return;
      }
      if (!btn) return;
      const jobId = String(btn.dataset.jobId || "").trim();
      const removed = findDownloadJob(state, jobId);
      if (
        removed?.status !== JOB_STATUS.pending &&
        removed?.status !== JOB_STATUS.paused
      )
        return;
      getQueueController().remove(jobId);
      console.log(QUEUE_LOG_TAG, "remove-item", {
        jobId,
        url: removed?.url || "",
      });
      showQueueRemovalUndo([removed], "queue.item.removed");
    });
    queueList.dataset.bound = "1";
  }

  if (queueStartButton) {
    queueStartButton.addEventListener("click", () => {
      const pendingCount = getPendingDownloadJobs(state).length;
      if (pendingCount === 0) return;
      if (remote) {
        remote({ type: "startAll" });
        return;
      }
      getQueueController().setPaused(false);
      console.log(QUEUE_LOG_TAG, "manual-start-all");
      pumpDownloadPool("manual");
    });
  }

  if (queueRetryFailedButton) {
    queueRetryFailedButton.addEventListener("click", () => {
      const added = getQueueController().retryAll();
      if (!added) return;
      pumpDownloadPool("manual");
      showToast(t("queue.retryFailed.toast", { count: added }), "info");
    });
  }

  getQueueController().hydrate({
    preserveJobs: ensureDownloadJobsState(state).length > 0,
  });
  resumableJobs.clear();
  for (const job of getFailedDownloadJobs(state)) {
    if (job.errorCode !== "INTERRUPTED") continue;
    void Promise.resolve(window.electron.invoke("download-partial", job.jobId))
      .then((found) => {
        if (found === true) {
          resumableJobs.add(job.jobId);
          updateQueueDisplay();
        }
      })
      .catch(() => {});
  }
  void migrateLegacyCompletedJobs();
  ensureDownloadJobsState(state);
  if (
    getActiveDownloadJobs(state).length === 0 &&
    getPendingDownloadJobs(state).length > 0
  ) {
    console.log(QUEUE_LOG_TAG, "restore-wait", {
      count: getPendingDownloadJobs(state).length,
    });
  }
  updateQueueDisplay();

  if (window[BATCH_REVIEW_HANDLER_KEY]) {
    window.removeEventListener(
      "downloader:batch-reviewed",
      window[BATCH_REVIEW_HANDLER_KEY],
    );
  }
  window[BATCH_REVIEW_HANDLER_KEY] = async (event) => {
    const draft = event.detail;
    if (draft?.batchId) {
      getQueueController();
      try {
        const downloaded = await getDownloadedUrlMap();
        const rows = draft.rows
          .map(
            ({
              url,
              title,
              ready,
              failed,
              mediaPayload,
              subtitlePayloads,
            }) => ({
              url,
              title,
              ready,
              failed,
              parts: [mediaPayload, ...subtitlePayloads]
                .filter((q) => q && !isAlreadyDownloaded(url, downloaded, q))
                .map((quality) => ({
                  quality,
                  signature: getQueueSignature(url, quality),
                })),
            }),
          )
          .filter((r) => r.parts.length);
        if (!rows.length) {
          showToast(t("download.url.downloaded"), "info");
          draft.settle(false);
          return;
        }
        await remote({
          type: "batch-add",
          batchId: draft.batchId,
          deferred: draft.action === "enqueue",
          rows,
        });
        draft.settle(true);
        clearUrlInputAfterSubmit();
      } catch (error) {
        draft.settle(false);
        showToast(
          t(
            String(error).includes("Duplicate batch")
              ? "batch.duplicate"
              : "batch.reject",
          ),
          "warning",
        );
      }
      return;
    }
    const urls = Array.isArray(event.detail?.urls) ? event.detail.urls : [];
    void submitBatchUrls(
      urls,
      {
        enqueueOnly: event.detail?.action === "enqueue",
      },
      {},
      event.detail?.items || [],
    );
  };
  window.addEventListener(
    "downloader:batch-reviewed",
    window[BATCH_REVIEW_HANDLER_KEY],
  );

  window.addEventListener("i18n:changed", () => {
    updateQueueDisplay();
    syncDownloadPoolToast();
  });

  window.addEventListener("download:parallel-limit-changed", (event) => {
    const nextLimit = Math.max(
      1,
      Math.min(2, Number(event?.detail?.limit) || PARALLEL_DOWNLOAD_LIMIT),
    );
    getQueueController().setParallelLimit(nextLimit);
    syncDownloadState();
  });

  window.addEventListener("download:progress-item", (event) => {
    const jobId = event?.detail?.jobId;
    const progress = Number(event?.detail?.progress);
    const phase = String(event?.detail?.phase || "")
      .trim()
      .toLowerCase();
    if (!jobId || !Number.isFinite(progress)) return;
    const current = findActiveDownload(jobId);
    if (!current) return;
    let stage = current.stage || "prepare";
    if (phase === "prepare" || phase === "verify") stage = phase;
    if (["download", "video", "audio", "subtitle"].includes(phase)) {
      stage = phase;
    }
    if (phase === "merge" || phase === "finalize") stage = "finalize";
    const metrics = {
      progress: Math.max(0, Math.min(100, progress)),
      stage,
      totalBytesApproximate: Boolean(event?.detail?.totalBytesApproximate),
    };
    ["downloadedBytes", "totalBytes", "speedBytesPerSec", "etaSeconds"].forEach(
      (key) => {
        const value = Number(event?.detail?.[key]);
        metrics[key] = Number.isFinite(value) && value >= 0 ? value : null;
      },
    );
    const active = getQueueController().updateProgress(jobId, metrics);
    if (!active) return;
    syncDownloadPoolToast();
    const now = Date.now();
    if (now - lastProgressRenderTs < PROGRESS_RENDER_THROTTLE_MS) return;
    lastProgressRenderTs = now;
    paintActivity(getActiveDownloadJobs(state), formatBytes);
    const item = normalizeQueueItem({
      ...active,
      status: "downloading",
      stage: active.stage || "prepare",
    });
    if (
      !queueRenderer?.updateProgress(jobId, getQueueProgressRenderData(item))
    ) {
      updateQueueDisplay();
    }
  });
}

function normalizeWebControlQuality(value) {
  return adaptWebControlQuality(value, normalizeWebQualitySelection);
}

function getWebControlSnapshot(options = {}) {
  ensureDownloadJobsState(state);
  return createWebControlQueueSnapshot(state, {
    undoClearAvailable: Boolean(options.undoClearAvailable),
  });
}

async function handleWebControlDownloaderAction(action, payload = {}) {
  if (!queueWebControlController) {
    queueWebControlController = createQueueWebControlController({
      controller: getQueueController(),
      extractUrls,
      validateUrl: (url) => isValidUrl(url) && isSupportedUrl(url),
      normalizeQuality: normalizeWebControlQuality,
      getDownloadedMap: getDownloadedUrlMap,
      getSnapshot: getWebControlSnapshot,
      startDownload: initiateDownload,
      cancelActive: (jobId) =>
        window.electron.invoke("cancel-download-job", { jobId }),
      retryHistoryRecovery: archiveRecoveredDownload,
      isHistoryRecovery: (job) =>
        job?.errorCode === HISTORY_SAVE_ERROR_CODE && Boolean(job.filePath),
      openRecovery: async (job, reveal) => {
        if (
          job?.status !== JOB_STATUS.failed ||
          job.errorCode !== HISTORY_SAVE_ERROR_CODE ||
          !job.filePath
        ) {
          return;
        }
        if (reveal) await revealCompletedDownload(job);
        else await openCompletedDownload(job);
      },
    });
  }
  return queueWebControlController.handle(action, payload);
}

export {
  downloadVideo,
  initiateDownload,
  handleDownloadButtonClick,
  submitBatchUrls,
  initDownloadButton,
  updateQueueDisplay,
  resetDownloadUiState,
  loadQueueFromStorage,
  persistQueue,
  getWebControlSnapshot,
  handleWebControlDownloaderAction,
  buildDownloadedUrlMap as _buildDownloadedUrlMap,
  getUnresolvedFailedHistoryEntryId as _getUnresolvedFailedHistoryEntryId,
  resolveDownloadKind as _resolveDownloadKind,
  getQueueSignature as _getQueueSignature,
};
