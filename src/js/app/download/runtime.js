const log = require("electron-log");

const {
  classifyDownloadError,
  formatMissingDownloadToolsMessage,
} = require("../notifications");
const { createDependencyAccess } = require("../dependencyAccess");
const { getToolsVersions } = require("../toolsVersions");
const { isValidUrl, normalizeUrl } = require("../utils");
const { createDownloadEngine } = require("./engine");
const { formatVideoInfoResponse } = require("./metadataResponse");

function hasValidHttpHost(url) {
  try {
    const parsed = new URL(url);
    const supportedProtocol = ["http:", "https:"].includes(parsed.protocol);
    const supportedHost =
      parsed.hostname.includes(".") ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1";
    return supportedProtocol && supportedHost;
  } catch {
    return false;
  }
}

function normalizeParallelLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.max(1, Math.min(2, Math.trunc(number)));
}

function createDownloadRuntime(options = {}) {
  const dependencyAccess = createDependencyAccess();
  let queue;
  const planner = require("./planner").createPlanner(options.store);
  const {
    store,
    getDownloadPath,
    getMainWindow = () => null,
    notifyDownloadError = () => {},
    sendDownloadCompletionNotification = () => {},
    engine = createDownloadEngine({ store, planner }),
  } = options;
  const recovery = require("./recovery").createRecovery(store);
  const activeDownloads = new Map();
  const activeMetadata = new Map();
  let disposed = false;

  const metadataKey = (url, previewOnly, requestId) =>
    JSON.stringify([
      url,
      previewOnly,
      typeof requestId === "string" ? requestId : "",
    ]);
  const getParallelLimit = () =>
    normalizeParallelLimit(store.get("downloadParallelLimit", 1));
  const setParallelLimit = (value) => {
    const limit = normalizeParallelLimit(value);
    store.set("downloadParallelLimit", limit);
    return limit;
  };

  async function requestMetadata(
    url,
    {
      previewOnly = false,
      background = false,
      forceRefresh = false,
      requestId,
    } = {},
  ) {
    if (disposed)
      return { success: false, error: "Download runtime is disposed" };
    const normalizedUrl = normalizeUrl(url);
    if (!normalizedUrl) return { success: false, error: "Invalid URL" };
    if (!hasValidHttpHost(normalizedUrl)) {
      return {
        success: false,
        error: "Invalid URL: host is incomplete. Example: https://example.com",
      };
    }
    const key = metadataKey(normalizedUrl, previewOnly, requestId);
    const token = activeMetadata.get(key) || engine.createDownloadToken();
    activeMetadata.set(key, token);
    try {
      const info = previewOnly
        ? await engine.getVideoPreview(normalizedUrl, token, { background })
        : await engine.getVideoInfo(normalizedUrl, token, {
            background,
            ...(forceRefresh ? { forceRefresh: true } : {}),
          });
      return formatVideoInfoResponse(info, normalizedUrl, {
        includeFormats: !previewOnly,
      });
    } catch (error) {
      const rawMessage = error?.message || String(error);
      const classified = classifyDownloadError(rawMessage);
      if (classified.code) {
        return {
          success: false,
          errorCode: classified.code,
          retryable: classified.retryable,
          retryAfterMinutes: classified.retryAfterMinutes ?? null,
          message: classified.message,
          error: classified.message,
        };
      }
      return { success: false, error: rawMessage };
    } finally {
      if (activeMetadata.get(key) === token) activeMetadata.delete(key);
    }
  }

  async function cancelVideoInfo(payload) {
    const rawUrl = typeof payload === "string" ? payload : payload?.url || "";
    const normalizedUrl = normalizeUrl(rawUrl);
    if (!normalizedUrl) return { success: false, error: "Invalid URL" };
    const previewOnly =
      typeof payload === "object" ? payload?.previewOnly !== false : true;
    const key = metadataKey(normalizedUrl, previewOnly, payload?.requestId);
    const token = activeMetadata.get(key);
    if (!token) return { success: true, cancelled: false };
    activeMetadata.delete(key);
    await engine.stopDownload([token]);
    return { success: true, cancelled: true };
  }

  async function runDownload(event, normalizedUrl, quality, token, jobId) {
    const previous = recovery.lookup(jobId);
    const saved =
      previous?.url === normalizedUrl &&
      JSON.stringify(previous.quality) === JSON.stringify(quality)
        ? previous
        : null;
    const downloadPath = saved?.downloadPath || getDownloadPath();
    const record = { url: normalizedUrl, quality, downloadPath };
    if (!saved) recovery.save(jobId, record);
    const tools = await getToolsVersions(store);
    const hasYtDlp = tools?.ytDlp?.ok;
    const hasFfmpeg = tools?.ffmpeg?.ok;
    if (!hasYtDlp || !hasFfmpeg) {
      getMainWindow()?.webContents?.send?.(
        "toast",
        formatMissingDownloadToolsMessage({ hasYtDlp, hasFfmpeg }),
        "warning",
      );
      throw new Error("Отсутствуют необходимые инструменты (yt-dlp/ffmpeg)");
    }
    const isSubtitle =
      quality?.type === "subtitle-only" || quality?.downloadKind === "subtitle";
    // The user may have picked a track from cached metadata. Refresh it before
    // starting the job so a removed/changed track fails clearly before yt-dlp
    // starts writing a temporary file.
    const info = await engine.getVideoInfo(normalizedUrl, token, {
      forceRefresh: isSubtitle,
    });
    if (token.cancelled)
      throw new Error(token.cancelReason || "Download cancelled");
    if (isSubtitle) {
      const source =
        quality.subtitleSource === "automatic"
          ? "automatic_captions"
          : "subtitles";
      const language = String(quality.subtitleLang || "").trim();
      const tracks = info?.[source];
      if (
        !language ||
        !tracks ||
        typeof tracks !== "object" ||
        !Object.prototype.hasOwnProperty.call(tracks, language)
      ) {
        const alternateSource =
          source === "subtitles" ? "automatic_captions" : "subtitles";
        const error = new Error(
          `ERR_SUBTITLE_TRACK_UNAVAILABLE: Выбранная дорожка «${language || "?"}» (${quality.subtitleSource === "automatic" ? "автоматические" : "ручные"}) больше недоступна.`,
        );
        error.subtitleTrackUnavailable = true;
        if (
          language &&
          info?.[alternateSource] &&
          Object.prototype.hasOwnProperty.call(info[alternateSource], language)
        ) {
          error.subtitleFallbackQuality = {
            ...quality,
            subtitleSource: source === "subtitles" ? "automatic" : "manual",
          };
        }
        throw error;
      }
    }
    const title =
      saved?.title ?? String(info.title || "").replace(/[\\/:*?"<>|]/g, "");
    const formats =
      saved?.formats || engine.selectFormatsByQuality(info.formats, quality);
    const actualQuality = isSubtitle
      ? `subtitle: ${quality.subtitleLang || "unknown"}`
      : formats.videoFormat === null
        ? `audio: ${formats.resolution}`
        : formats.resolution !== "unknown"
          ? `${formats.resolution} ${formats.fps ? `${formats.fps}fps` : ""}`
          : "unknown";
    const filePath = await engine.downloadMedia({
      event,
      downloadPath,
      onResumeTarget: (target) =>
        recovery.save(jobId, { ...record, title, formats, target }),
      url: normalizedUrl,
      videoFormat: formats.videoFormat,
      audioFormat: formats.audioFormat,
      outputFilename: title,
      quality,
      resolution: formats.resolution,
      fps: formats.fps,
      audioExt: formats.audioExt,
      videoExt: formats.videoExt,
      token,
      jobId,
    });
    recovery.save(jobId, null);
    const mainWindow = getMainWindow();
    if (mainWindow?.webContents && !mainWindow.webContents.isDestroyed?.()) {
      sendDownloadCompletionNotification(title, filePath, store, mainWindow);
    }
    log.info(`[Download Complete] ${title}`);
    return {
      fileName: title,
      filePath,
      quality,
      actualQuality,
      resolution: formats.resolution,
      fps: formats.fps,
      sourceUrl: normalizedUrl,
      thumbnail: info.thumbnail || "",
      title: info.title || "",
      duration: Number(info.duration) || 0,
    };
  }

  async function start({ event, url, quality, jobId: requestedJobId = null }) {
    if (disposed) throw new Error("Download runtime is disposed");
    if (activeDownloads.size >= getParallelLimit()) {
      throw new Error("Parallel download limit reached");
    }
    const normalizedUrl = normalizeUrl(url);
    if (!isValidUrl(normalizedUrl) || !hasValidHttpHost(normalizedUrl)) {
      throw new Error(
        "Invalid URL: host is incomplete. Example: https://example.com",
      );
    }
    const jobId =
      requestedJobId ||
      `job-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const token = engine.createDownloadToken();
    activeDownloads.set(jobId, { token, url: normalizedUrl, quality });
    try {
      const result = await runDownload(
        event,
        normalizedUrl,
        quality,
        token,
        jobId,
      );
      return { success: true, ...result, sourceUrl: normalizedUrl, jobId };
    } catch (error) {
      if (error.message === "Download cancelled")
        return { cancelled: true, jobId };
      if (error.subtitleTrackUnavailable) {
        return {
          success: false,
          jobId,
          sourceUrl: normalizedUrl,
          errorCode: "SUBTITLE_TRACK_UNAVAILABLE",
          message: error.message,
          retryable: false,
          subtitleFallbackQuality: error.subtitleFallbackQuality || null,
        };
      }
      const classified = classifyDownloadError(error);
      if (classified.code !== "UNKNOWN") {
        notifyDownloadError(error);
        return {
          success: false,
          jobId,
          sourceUrl: normalizedUrl,
          message: classified.message,
          errorCode: classified.code,
          retryable: classified.retryable,
          retryAfterMinutes: classified.retryAfterMinutes ?? null,
        };
      }
      notifyDownloadError(error);
      throw error;
    } finally {
      activeDownloads.delete(jobId);
    }
  }

  async function cancel(jobId) {
    if (typeof jobId !== "string" || !jobId.trim()) {
      return {
        success: false,
        errorCode: "INVALID_JOB_ID",
        error: "jobId must be a non-empty string",
      };
    }
    const entry = activeDownloads.get(jobId);
    if (!entry?.token)
      return { success: true, jobId, cancelled: false, reason: "not-active" };
    try {
      const count = await engine.stopDownload(entry.token);
      return { success: true, jobId, cancelled: Number(count) > 0 };
    } catch (error) {
      return {
        success: false,
        jobId,
        errorCode: "CANCEL_FAILED",
        error: error.message,
      };
    }
  }

  async function cancelAll() {
    try {
      const tokens = [...activeDownloads.values()]
        .map((entry) => entry.token)
        .filter(Boolean);
      const cancelled = await engine.stopDownload(tokens);
      return { success: true, cancelled };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    await queue?.dispose();
    const tokens = [
      ...[...activeDownloads.values()].map((entry) => entry.token),
      ...activeMetadata.values(),
    ].filter(Boolean);
    activeDownloads.clear();
    activeMetadata.clear();
    if (tokens.length) await engine.stopDownload(tokens);
  }

  return Object.freeze({
    hasPartial: recovery.hasPartial,
    enableQueue({ history, repair, online, cachePreview }) {
      if (queue) return queue;
      const send = (channel, data) => {
        const wc = getMainWindow()?.webContents;
        if (wc && !wc.isDestroyed?.()) wc.send(channel, data);
      };
      queue = require("./mainQueue").createMainQueue({
        cachePreview,
        store,
        engine,
        planner,
        history,
        dependencyAccess,
        recovery,
        getDownloadPath,
        send,
        repair,
        online,
        refresh: () =>
          require("electron").app?.emit?.("thunder-load:tray-refresh"),
        error: notifyDownloadError,
        notify: (entry) =>
          sendDownloadCompletionNotification(
            entry.fileName,
            entry.filePath,
            store,
            getMainWindow(),
          ),
      });
      return queue;
    },
    get queue() {
      return queue;
    },
    cancel,
    cancelAll,
    cancelVideoInfo,
    dispose,
    engine,
    dependencyAccess,
    getActiveCount: () =>
      activeDownloads.size +
      (queue?.view().jobs.filter((j) => j.status === "running").length || 0),
    getParallelLimit,
    getVideoInfo: (url, options) =>
      dependencyAccess.use(() =>
        requestMetadata(url, { ...options, previewOnly: false }),
      ),
    getVideoPreview: (url, options) =>
      dependencyAccess.use(() =>
        requestMetadata(url, { ...options, previewOnly: true }),
      ),
    isBusy: () => activeDownloads.size > 0 || !!queue?.busy(),
    setParallelLimit,
    start: (params) => dependencyAccess.use(() => start(params)),
  });
}

module.exports = { createDownloadRuntime, normalizeParallelLimit };
