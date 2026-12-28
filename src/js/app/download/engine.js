/**
 * @file engine.js
 * @description
 * Utility script for managing external tools (yt-dlp, ffmpeg) and handling
 * video/audio downloads in the Thunder application.
 *
 * Responsibilities:
 *  - Detects and installs required dependencies (yt-dlp, ffmpeg, ffprobe)
 *  - Provides version checks for tools
 *  - Downloads binaries from remote URLs with redirect and cancellation support
 *  - Retrieves video information via yt-dlp (`-J` JSON mode)
 *  - Selects best matching formats for given quality (Audio Only, Source, FHD, HD, SD)
 *  - Manages download processes (video, audio, muxed) with progress tracking
 *  - Merges video/audio streams using ffmpeg when required
 *  - Supports cancellation and cleanup of active downloads and temporary files
 *  - Exposes functions for dependency installation, download control, and progress reporting
 *
 * Exports:
 *  - installYtDlp
 *  - installFfmpeg
 *  - getVideoInfo
 *  - getVideoPreview
 *  - downloadMedia
 *  - stopDownload
 *  - selectFormatsByQuality
 *  - ensureAllDependencies
 *  - createDownloadToken
 */

// src/js/app/download/engine.js

const fs = require("fs");
const path = require("path");
const treeKill = require("tree-kill");
const log = require("electron-log");
const { processSupervisor } = require("../processSupervisor");
const { createMetadataQueue } = require("./metadataQueue");
const { parseDownloadProgress, parseProgress } = require("./progress");
const { selectFormatsByQuality } = require("./formatSelector");

function spawn(command, args, options) {
  const tool = String(command || "")
    .toLowerCase()
    .includes("ffmpeg")
    ? "FFmpeg"
    : "yt-dlp";
  return processSupervisor.spawn(command, args, options, {
    owner: "Downloader",
    tool,
  });
}

const {
  getEffectiveToolsDir,
  getDefaultToolsDir,
  ensureToolsDir,
  resolveToolPath,
} = require("../toolsPaths");
const {
  getRuntimeFfprobePath,
  resolveRuntimeBinaryPath,
  resolveRuntimeBinaryCandidates,
  resolveRuntimeBinaryDetails,
  prepareBinaryForExecution,
  resolveRuntimeFfmpegDir: resolveRuntimeFfmpegDirHelper,
} = require("../runtimeTools");

function createDownloadEngine({ store = null, planner } = {}) {
  function getStore() {
    return store;
  }

  function getToolsDir() {
    return getEffectiveToolsDir(getStore());
  }

  const YTDLP_COOKIES_STORE_KEY = "ytDlp.cookies";
  const YTDLP_COOKIES_DEFAULT = Object.freeze({
    mode: "off",
    browser: "chrome",
    filePath: "",
  });
  const YTDLP_COOKIES_MODES = new Set(["off", "browser", "file"]);
  const YTDLP_COOKIES_BROWSERS = new Set([
    "chrome",
    "firefox",
    "safari",
    "edge",
    "brave",
    "chromium",
    "vivaldi",
    "opera",
  ]);

  function normalizeYtDlpCookiesSettings(value) {
    const raw = value && typeof value === "object" ? value : {};
    const mode = YTDLP_COOKIES_MODES.has(raw.mode)
      ? raw.mode
      : YTDLP_COOKIES_DEFAULT.mode;
    const browser = YTDLP_COOKIES_BROWSERS.has(raw.browser)
      ? raw.browser
      : YTDLP_COOKIES_DEFAULT.browser;
    const filePath =
      typeof raw.filePath === "string" && !raw.filePath.includes("\u0000")
        ? raw.filePath.trim()
        : "";
    return { mode, browser, filePath };
  }

  function getYtDlpCookiesSettings() {
    try {
      return normalizeYtDlpCookiesSettings(
        getStore()?.get?.(YTDLP_COOKIES_STORE_KEY, YTDLP_COOKIES_DEFAULT),
      );
    } catch {
      return { ...YTDLP_COOKIES_DEFAULT };
    }
  }

  function isUsableCookiesFile(filePath) {
    if (
      typeof filePath !== "string" ||
      !filePath.trim() ||
      filePath.includes("\u0000") ||
      !path.isAbsolute(filePath)
    ) {
      return false;
    }
    try {
      return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  function buildYtDlpCookiesArgs(
    settings = getYtDlpCookiesSettings(),
    { url = "" } = {},
  ) {
    const normalized = normalizeYtDlpCookiesSettings(settings);
    if (url && !isYouTubeUrl(url)) {
      return [];
    }
    if (normalized.mode === "browser") {
      return ["--cookies-from-browser", normalized.browser];
    }
    if (normalized.mode === "file") {
      if (!isUsableCookiesFile(normalized.filePath)) {
        log.warn("[download] yt-dlp cookies file is not usable; skipping", {
          filePath: normalized.filePath,
        });
        return [];
      }
      return ["--cookies", normalized.filePath];
    }
    return [];
  }

  function getYtDlpPath() {
    return resolveToolPath("yt-dlp", getToolsDir());
  }
  function getFfmpegPath() {
    return resolveToolPath("ffmpeg", getToolsDir());
  }
  function getLocalFfprobePath() {
    return path.join(
      getToolsDir(),
      process.platform === "win32" ? "ffprobe.exe" : "ffprobe",
    );
  }
  function getFfprobePath() {
    return getRuntimeFfprobePath(getStore());
  }
  function getDenoPath() {
    return resolveToolPath("deno", getToolsDir());
  }

  function resolveRuntimeToolPath(tool) {
    return resolveRuntimeBinaryPath(tool, getStore());
  }

  function resolveRuntimeToolDetails(tool) {
    return resolveRuntimeBinaryDetails(tool, getStore());
  }

  function resolveRuntimeToolCandidates(tool) {
    return resolveRuntimeBinaryCandidates(tool, getStore());
  }

  function resolveRuntimeFfmpegDir() {
    return resolveRuntimeFfmpegDirHelper(getStore());
  }

  function ensureDenoCacheDir() {
    const cacheDir = path.join(getToolsDir(), "deno-cache");
    if (!fs.existsSync(cacheDir)) {
      fs.mkdirSync(cacheDir, { recursive: true });
    }
    return cacheDir;
  }

  function appendToolsDirToPath(currentPath = "") {
    const toolsDir = getToolsDir();
    const parts = currentPath.split(path.delimiter).filter(Boolean);
    if (!parts.includes(toolsDir)) {
      parts.unshift(toolsDir);
    }
    return parts.join(path.delimiter);
  }

  function getYtDlpEnvironment() {
    const env = { ...process.env };
    env.PATH = appendToolsDirToPath(env.PATH || "");
    const runtimeFfmpegDir = resolveRuntimeFfmpegDir();
    if (runtimeFfmpegDir && runtimeFfmpegDir !== getToolsDir()) {
      const parts = (env.PATH || "").split(path.delimiter).filter(Boolean);
      if (!parts.includes(runtimeFfmpegDir)) {
        parts.unshift(runtimeFfmpegDir);
        env.PATH = parts.join(path.delimiter);
      }
    }
    const denoPath = resolveRuntimeToolPath("deno");
    if (fs.existsSync(denoPath)) {
      const denoDir = path.dirname(denoPath);
      env.PATH = [
        denoDir,
        ...env.PATH.split(path.delimiter).filter((dir) => dir !== denoDir),
      ].join(path.delimiter);
      try {
        env.DENO_DIR = ensureDenoCacheDir();
      } catch (err) {
        log.warn("Failed to prepare DENO_DIR:", err.message);
      }
    }
    return env;
  }

  function getYtDlpSpawnOptions() {
    return {
      env: getYtDlpEnvironment(),
      windowsHide: true,
    };
  }

  function getYtDlpSpawnOptionsForBinary(binaryPath) {
    const options = getYtDlpSpawnOptions();
    const dir = path.dirname(String(binaryPath || ""));
    if (!dir) return options;
    const currentPath = String(options.env?.PATH || "");
    const parts = currentPath.split(path.delimiter).filter(Boolean);
    if (!parts.includes(dir)) {
      parts.unshift(dir);
      options.env.PATH = parts.join(path.delimiter);
    }
    return options;
  }

  // Предустановленные профили качества
  const QUALITY_AUDIO_ONLY = "Audio Only";
  const SUBTITLE_OUTPUT_EXT = "srt";
  const SAFE_SUBTITLE_LANG_RE = /^[a-z0-9._-]{1,24}$/i;
  const SUBTITLE_ARTIFACT_EXTS = new Set([
    "srt",
    "vtt",
    "ttml",
    "dfxp",
    "ass",
    "json3",
    "srv1",
    "srv2",
    "srv3",
  ]);

  function isAudioOnlyQuality(quality, videoFormat, audioFormat) {
    if (quality === QUALITY_AUDIO_ONLY) return true;
    if (quality?.type === "audio-only" || quality?.downloadKind === "audio") {
      return true;
    }
    return videoFormat === null && !!audioFormat;
  }

  function isSubtitleOnlyQuality(quality) {
    return (
      quality?.type === "subtitle-only" || quality?.downloadKind === "subtitle"
    );
  }

  function normalizeSubtitleDownloadOptions(quality = {}) {
    if (!isSubtitleOnlyQuality(quality)) return null;
    const rawLang = String(quality.subtitleLang || "").trim();
    const subtitleLang = SAFE_SUBTITLE_LANG_RE.test(rawLang) ? rawLang : "en";
    const rawSource = String(quality.subtitleSource || "")
      .trim()
      .toLowerCase();
    const subtitleSource = rawSource === "automatic" ? "automatic" : "manual";
    return {
      lang: subtitleLang,
      source: subtitleSource,
      format: SUBTITLE_OUTPUT_EXT,
    };
  }

  function buildSubtitleDownloadArgs(options = {}) {
    const normalized = normalizeSubtitleDownloadOptions({
      type: "subtitle-only",
      subtitleLang: options.lang,
      subtitleSource: options.source,
    });
    const writeArg =
      normalized.source === "automatic" ? "--write-auto-subs" : "--write-subs";
    return [
      "--skip-download",
      writeArg,
      "--sub-langs",
      normalized.lang,
      "--sub-format",
      "srt/vtt/best",
      "--convert-subs",
      SUBTITLE_OUTPUT_EXT,
      "--no-playlist",
    ];
  }

  function getSubtitleArtifactEntries(downloadPath, tempPrefix, lang) {
    try {
      const requestedLang = String(lang || "").toLowerCase();
      return fs
        .readdirSync(downloadPath)
        .filter((entry) => {
          if (!entry.startsWith(tempPrefix)) return false;
          const ext = path.extname(entry).slice(1).toLowerCase();
          return SUBTITLE_ARTIFACT_EXTS.has(ext);
        })
        .sort((a, b) => {
          const aHasLang = a.toLowerCase().includes(`.${requestedLang}.`);
          const bHasLang = b.toLowerCase().includes(`.${requestedLang}.`);
          if (aHasLang !== bHasLang) return aHasLang ? -1 : 1;
          const aIsSrt = a.toLowerCase().endsWith(`.${SUBTITLE_OUTPUT_EXT}`);
          const bIsSrt = b.toLowerCase().endsWith(`.${SUBTITLE_OUTPUT_EXT}`);
          if (aIsSrt !== bIsSrt) return aIsSrt ? -1 : 1;
          const aStat = fs.statSync(path.join(downloadPath, a));
          const bStat = fs.statSync(path.join(downloadPath, b));
          return bStat.mtimeMs - aStat.mtimeMs;
        });
    } catch {
      return [];
    }
  }

  function findSubtitleOutputPath(downloadPath, tempPrefix, lang) {
    const matched = getSubtitleArtifactEntries(
      downloadPath,
      tempPrefix,
      lang,
    )[0];
    return matched ? path.join(downloadPath, matched) : null;
  }

  // Флаги и состояние процессов (переведено на токены)
  function createDownloadToken() {
    return {
      id: `dl-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      cancelled: false,
      cancelReason: null,
      abortControllers: new Map(),
      activeProcesses: {
        getVideoInfo: null,
        videoDownload: null,
        audioDownload: null,
        merge: null,
      },
      currentDownloadPath: null,
    };
  }

  const globalAbortControllers = new Map();
  const videoInfoCache = new Map(); // url -> { timestamp, data }
  const VIDEO_INFO_CACHE_TTL = 10 * 60 * 1000; // 10 минут
  const VIDEO_INFO_LIVE_CACHE_TTL = 60 * 1000; // 1 минута
  const VIDEO_INFO_CACHE_MAX = 50;
  const videoPreviewCache = new Map(); // url -> { timestamp, data }
  const VIDEO_PREVIEW_PERSISTENT_CACHE_TTL = 24 * 60 * 60 * 1000;
  const VIDEO_PREVIEW_PERSISTENT_CACHE_MAX = 100;
  const VIDEO_PREVIEW_PERSISTENT_CACHE_FILE =
    "video-preview-metadata-cache.json";
  const YOUTUBE_RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
  const YTDLP_NETWORK_RETRY_MAX_ATTEMPTS = planner ? 1 : 3;
  const YTDLP_NETWORK_RETRY_DELAY_MS = 1500;
  const YTDLP_DOWNLOAD_RETRY_MAX_ATTEMPTS = 3;
  const YTDLP_DOWNLOAD_RETRY_DELAY_MS = 2000;
  const YTDLP_ERROR_PREFIX = "ERR_YTDLP_";
  let youtubeRateLimitUntilTs = 0;

  const TOOL_DOWNLOAD_OPTIONS = {
    maxRetries: 4,
    requestTimeout: 30000,
    idleTimeout: 20000,
    backoffBase: 800,
    backoffFactor: 2,
  };

  const getAbortStore = (token) =>
    token?.abortControllers instanceof Map
      ? token.abortControllers
      : globalAbortControllers;

  const getProcessStore = (token) =>
    token?.activeProcesses || {
      getVideoInfo: null,
      videoDownload: null,
      audioDownload: null,
      merge: null,
    };

  const isCancelled = (token) => !!token?.cancelled;
  const cancelToken = (token, reason = "Download cancelled") => {
    if (!token) return;
    token.cancelled = true;
    token.cancelReason = reason;
  };

  const { installYtDlp, installDeno, installFfmpeg, runProcess } =
    require("./dependencies").createDependencies({
      getYtDlpEnvironment,
      isCancelled,
      spawn,
      getAbortStore,
      resolveRuntimeToolDetails,
      getYtDlpPath,
      prepareBinaryForExecution,
      getYtDlpSpawnOptionsForBinary,
      ensureToolsDir,
      TOOL_DOWNLOAD_OPTIONS,
      classifyYtDlpErrorMessage,
      getDenoPath,
      getToolsDir,
      ensureDenoCacheDir,
      getFfmpegPath,
      getLocalFfprobePath,
      getFfprobePath,
    });
  /**
   * Получает информацию о видео с помощью yt-dlp.
   */
  function normalizeCacheKey(url) {
    try {
      const u = new URL(url);
      u.hash = "";
      // оставляем базовый путь и query без лишнего мусора (например, t=...)
      u.searchParams.delete("t");
      u.searchParams.delete("time_continue");
      // Для youtube-плейлистов оставляем только идентификатор самого ролика.
      if (isYouTubeSingleVideoUrl(url)) {
        u.searchParams.delete("list");
        u.searchParams.delete("index");
        u.searchParams.delete("start_radio");
        u.searchParams.delete("pp");
        u.searchParams.delete("feature");
        u.searchParams.delete("si");
      }
      return u.toString();
    } catch {
      return String(url || "").trim();
    }
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isYouTubeUrl(url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host.includes("youtube.com") || host.includes("youtu.be");
    } catch {
      return false;
    }
  }

  function isYouTubeSingleVideoUrl(url) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      if (host.includes("youtu.be")) {
        return parsed.pathname.replace(/^\/+/, "").length > 0;
      }
      if (!host.includes("youtube.com")) return false;
      if (parsed.pathname === "/watch" && parsed.searchParams.get("v")) {
        return true;
      }
      return /^\/(?:shorts|live|embed)\//i.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function isExplicitYouTubePlaylistUrl(url) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      if (!host.includes("youtube.com")) return false;
      return (
        parsed.pathname === "/playlist" && !!parsed.searchParams.get("list")
      );
    } catch {
      return false;
    }
  }

  function buildYtDlpVideoInfoArgs(url, ffmpegDir = resolveRuntimeFfmpegDir()) {
    const args = [
      "-J",
      url,
      "--ffmpeg-location",
      ffmpegDir,
      "--no-warnings",
      "--ignore-config",
    ];
    if (planner) args.push("--retries", "0", "--extractor-retries", "0");
    args.push(...buildYtDlpCookiesArgs(undefined, { url }));
    if (isYouTubeSingleVideoUrl(url)) {
      args.push("--no-playlist");
    }
    return args;
  }

  function buildYtDlpVideoPreviewArgs(
    url,
    ffmpegDir = resolveRuntimeFfmpegDir(),
  ) {
    const args = [
      "-J",
      url,
      "--ffmpeg-location",
      ffmpegDir,
      "--skip-download",
      "--no-check-formats",
      "--no-warnings",
      "--ignore-config",
    ];
    args.push(...buildYtDlpCookiesArgs(undefined, { url }));
    if (isYouTubeSingleVideoUrl(url)) {
      args.push("--no-playlist");
    } else if (isExplicitYouTubePlaylistUrl(url)) {
      args.push("--flat-playlist");
    }
    return args;
  }

  const {
    getVideoInfoCacheTtl,
    getPersistentPreviewCachePath,
    getPersistentPreviewMetadata,
    setPersistentPreviewMetadata,
    stripPreviewOnlyInfo,
  } = require("./metadataCache").createMetadataCache({
    VIDEO_INFO_LIVE_CACHE_TTL,
    VIDEO_INFO_CACHE_TTL,
    VIDEO_PREVIEW_PERSISTENT_CACHE_FILE,
    resolveRuntimeToolPath,
    VIDEO_PREVIEW_PERSISTENT_CACHE_TTL,
    VIDEO_PREVIEW_PERSISTENT_CACHE_MAX,
  });
  function isYoutubeRateLimitError(stderrOutput = "") {
    return /rate-limited by YouTube|This content isn't available, try again later|HTTP Error 429: Too Many Requests|Too Many Requests/i.test(
      String(stderrOutput || ""),
    );
  }

  function isYtDlpTransientNetworkError(stderrOutput = "") {
    return /Read timed out|timed out|Unable to download API page|TransportError|Connection reset by peer|Temporary failure in name resolution|Network is unreachable|TLS handshake timeout|Connection timed out|HTTP Error 5\d\d(?::|\b)/i.test(
      String(stderrOutput || ""),
    );
  }

  function classifyYtDlpErrorMessage(message = "") {
    const normalized = String(message || "").trim();
    if (!normalized) return null;
    if (/Unsupported URL/i.test(normalized)) {
      return {
        code: `${YTDLP_ERROR_PREFIX}UNSUPPORTED_URL`,
        detail: "Этот URL не поддерживается yt-dlp или приложением.",
      };
    }
    if (
      /HTTP Error 429: Too Many Requests|Too Many Requests/i.test(normalized)
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}RATE_LIMIT`,
        detail: "Источник временно ограничил запросы. Повторите попытку позже.",
      };
    }
    if (
      /HTTP Error 404: Not Found|404: Not Found|Requested content is not available/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}NOT_FOUND`,
        detail:
          "Источник вернул 404 или контент больше недоступен по этому URL.",
      };
    }
    if (isYtDlpTransientNetworkError(normalized)) {
      return {
        code: `${YTDLP_ERROR_PREFIX}NETWORK_TIMEOUT`,
        detail: normalized,
      };
    }
    if (
      /ENOSPC|No space left on device|disk full|not enough space/i.test(
        normalized,
      )
    ) {
      return {
        code: "ERR_DOWNLOAD_DISK_FULL",
        detail: "Недостаточно свободного места в папке загрузки.",
      };
    }
    if (
      /EACCES|EPERM|permission denied|access denied|operation not permitted/i.test(
        normalized,
      )
    ) {
      return {
        code: "ERR_DOWNLOAD_PERMISSION_DENIED",
        detail: "Нет доступа к папке загрузки или целевому файлу.",
      };
    }
    if (
      /Sign in to confirm you.?re not a bot|captcha|verify you are human|human verification/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}CAPTCHA_REQUIRED`,
        detail:
          "Источник запросил проверку или подтверждение входа. Обновите cookies и повторите попытку.",
      };
    }
    if (
      /This video is private|Private video|members-only|Join this channel|channel members only/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}PRIVATE_CONTENT`,
        detail:
          "Видео доступно только владельцу, подписчикам или участникам канала.",
      };
    }
    if (
      /Sign in to confirm your age|Use --cookies-from-browser|cookies\.txt|login required|authentication required|Failed to parse JSON/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}AUTH_REQUIRED`,
        detail:
          "This video requires authorization. Add browser cookies and try again.",
      };
    }
    if (
      /The uploader has not made this video available in your country|not available in your country|blocked in your country|geo.?restricted|country restriction/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}GEO_BLOCKED`,
        detail: "This video is unavailable in your region.",
      };
    }
    if (
      /This video is unavailable|Video unavailable|Requested content is not available|has been removed|has been deleted/i.test(
        normalized,
      )
    ) {
      return {
        code: `${YTDLP_ERROR_PREFIX}UNAVAILABLE`,
        detail: "This video is unavailable or was removed.",
      };
    }
    return null;
  }

  function classifyYtDlpSpawnError(error, binaryPath = "") {
    const rawMessage = String(error?.message || error || "").trim();
    const detail = rawMessage || "Не удалось запустить yt-dlp.";
    const pathSuffix = binaryPath ? ` (${binaryPath})` : "";
    return {
      code: `${YTDLP_ERROR_PREFIX}EXEC_FAILED`,
      detail: `Не удалось запустить yt-dlp${pathSuffix}. ${detail}`.trim(),
    };
  }

  // Concurrent cold requests share the same --version probe, not the
  // cancellation token of whichever consumer happened to arrive first.
  let binaryProbe;
  function resolveUsableYtDlpBinary() {
    if (!binaryProbe) {
      binaryProbe = probeYtDlpBinary().finally(() => {
        binaryProbe = null;
      });
    }
    return binaryProbe;
  }

  async function probeYtDlpBinary() {
    const candidates = resolveRuntimeToolCandidates("yt-dlp");
    let lastError = null;

    for (const candidate of candidates) {
      const candidatePath = String(candidate?.path || "");
      if (!candidatePath || !fs.existsSync(candidatePath)) {
        continue;
      }
      if (!candidate.executable) {
        log.warn("[download] yt-dlp candidate skipped", {
          candidatePath,
          source: candidate.source,
          blockedReason: candidate.blockedReason || "not-executable",
        });
        continue;
      }
      try {
        await prepareBinaryForExecution(candidatePath);
        await require("./probes").probe("ytDlp", candidatePath, () =>
          runProcess(candidatePath, ["--version"], {
            env: getYtDlpSpawnOptionsForBinary(candidatePath).env,
          }),
        );
        return {
          path: candidatePath,
          source: candidate.source,
        };
      } catch (error) {
        const classified = classifyYtDlpSpawnError(error, candidatePath);
        lastError = new Error(`${classified.code}: ${classified.detail}`);
        log.warn("[download] yt-dlp preflight failed", {
          candidatePath,
          source: candidate.source,
          error: error?.message || String(error),
        });
      }
    }

    if (lastError) throw lastError;
    const details = resolveRuntimeToolDetails("yt-dlp");
    throw new Error(
      `${YTDLP_ERROR_PREFIX}EXEC_FAILED: Не найден рабочий бинарник yt-dlp (${details.path || "unknown path"}).`,
    );
  }

  function makeYtDlpExitError(code, stderrOutput = "") {
    const reason = String(stderrOutput || "").trim();
    const lastLine = reason.split("\n").filter(Boolean).slice(-1)[0] || "";
    const suffix = lastLine ? `: ${lastLine}` : "";
    const error = new Error(`yt-dlp exited with code ${code}${suffix}`);
    error.exitCode = code;
    error.diagnosticOutput = getDiagnosticTail(reason, 4000);
    const classified = classifyYtDlpErrorMessage(reason || lastLine);
    if (classified) {
      error.message = `${classified.code}: ${classified.detail}`;
    }
    return error;
  }

  function getDiagnosticTail(value, maxLength = 1000) {
    const lines = String(value || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const tail = lines.slice(-8).join("\n");
    return tail.length > maxLength ? tail.slice(-maxLength) : tail;
  }

  function shouldRetryYtDlpDownload(
    url,
    error,
    attempt,
    { retryTransientNetwork = false } = {},
  ) {
    return (
      (isYouTubeUrl(url) || retryTransientNetwork) &&
      !isCancelError(error) &&
      String(error?.message || "").startsWith("ERR_YTDLP_NETWORK_TIMEOUT:") &&
      attempt < YTDLP_DOWNLOAD_RETRY_MAX_ATTEMPTS
    );
  }

  async function runYtDlpVideoInfo(url, token, cacheKey) {
    const processStore = getProcessStore(token);
    let lastError = null;
    for (
      let attempt = 1;
      attempt <= YTDLP_NETWORK_RETRY_MAX_ATTEMPTS;
      attempt += 1
    ) {
      try {
        return await new Promise((resolve, reject) => {
          const ffmpegDir = resolveRuntimeFfmpegDir();
          resolveUsableYtDlpBinary()
            .then((runtimeInfo) => {
              if (isCancelled(token)) throw new Error("Download cancelled");
              const ytDlpPath = runtimeInfo.path;
              log.info("[download] getVideoInfo runtime tools", {
                preferredToolsDir: getToolsDir(),
                resolvedRuntimePath: ytDlpPath,
                resolutionSource: runtimeInfo.source,
                preflightResult: "ok",
                ffmpegDir,
                attempt,
              });
              processStore.getVideoInfo = spawn(
                ytDlpPath,
                buildYtDlpVideoInfoArgs(url, ffmpegDir),
                getYtDlpSpawnOptionsForBinary(ytDlpPath),
              );
              let output = "";
              let stderrOutput = "";
              processStore.getVideoInfo.stdout.on("data", (data) => {
                if (isCancelled(token)) {
                  processStore.getVideoInfo?.kill("SIGTERM");
                  return;
                }
                if (output.length > 32 * 1024 * 1024) {
                  processStore.getVideoInfo?.kill("SIGTERM");
                  return;
                }
                output += data.toString();
              });
              processStore.getVideoInfo.stderr.on("data", (data) => {
                const text = data?.toString?.() || "";
                stderrOutput = (stderrOutput + text).slice(-65536);
                log.debug(`[yt-dlp] ${text}`);
              });
              processStore.getVideoInfo.on("close", (code) => {
                processStore.getVideoInfo = null;
                if (isCancelled(token)) {
                  log.info("getVideoInfo operation cancelled.");
                  return reject(new Error("Download cancelled"));
                }
                if (code !== 0) {
                  if (
                    isYoutubeRateLimitError(stderrOutput) &&
                    isYouTubeUrl(url)
                  ) {
                    youtubeRateLimitUntilTs =
                      Date.now() + YOUTUBE_RATE_LIMIT_COOLDOWN_MS;
                    log.warn(
                      `[download] YouTube rate-limit detected; enabling getVideoInfo cooldown for ${Math.ceil(YOUTUBE_RATE_LIMIT_COOLDOWN_MS / 60000)} minutes.`,
                    );
                  }
                  return reject(makeYtDlpExitError(code, stderrOutput));
                }
                try {
                  const info = JSON.parse(output);
                  if (videoInfoCache.size >= VIDEO_INFO_CACHE_MAX) {
                    const oldestKey = [...videoInfoCache.entries()].sort(
                      (a, b) => a[1].timestamp - b[1].timestamp,
                    )[0]?.[0];
                    if (oldestKey) videoInfoCache.delete(oldestKey);
                  }
                  videoInfoCache.set(cacheKey, {
                    timestamp: Date.now(),
                    data: info,
                  });
                  resolve(info);
                } catch (err) {
                  log.error(`Error parsing video information: ${err.message}`);
                  reject(err);
                }
              });
              processStore.getVideoInfo.on("error", (err) => {
                processStore.getVideoInfo = null;
                const classified = classifyYtDlpSpawnError(err, ytDlpPath);
                reject(new Error(`${classified.code}: ${classified.detail}`));
              });
            })
            .catch(reject);
        });
      } catch (error) {
        lastError = error;
        if (
          isCancelled(token) ||
          !isYouTubeUrl(url) ||
          !String(error?.message || "").startsWith(
            "ERR_YTDLP_NETWORK_TIMEOUT:",
          ) ||
          attempt >= YTDLP_NETWORK_RETRY_MAX_ATTEMPTS
        ) {
          throw error;
        }
        const retryDelay = YTDLP_NETWORK_RETRY_DELAY_MS * attempt;
        log.warn(
          `[download] getVideoInfo transient network error for ${cacheKey}; retry ${attempt}/${YTDLP_NETWORK_RETRY_MAX_ATTEMPTS} in ${retryDelay}ms.`,
        );
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, retryDelay);
          token.cancelRetry = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        delete token.cancelRetry;
        if (isCancelled(token)) throw new Error("Download cancelled");
        checkYoutubeRateLimitCooldown(url);
      }
    }
    throw lastError || new Error("Failed to fetch video information");
  }

  async function runYtDlpVideoPreview(url, token, cacheKey) {
    const processStore = getProcessStore(token);
    return new Promise((resolve, reject) => {
      const ffmpegDir = resolveRuntimeFfmpegDir();
      resolveUsableYtDlpBinary()
        .then((runtimeInfo) => {
          if (isCancelled(token)) throw new Error("Download cancelled");
          const ytDlpPath = runtimeInfo.path;
          log.info("[download] getVideoPreview runtime tools", {
            preferredToolsDir: getToolsDir(),
            resolvedRuntimePath: ytDlpPath,
            resolutionSource: runtimeInfo.source,
            preflightResult: "ok",
            ffmpegDir,
          });
          processStore.getVideoInfo = spawn(
            ytDlpPath,
            buildYtDlpVideoPreviewArgs(url, ffmpegDir),
            getYtDlpSpawnOptionsForBinary(ytDlpPath),
          );
          let output = "";
          let stderrOutput = "";
          processStore.getVideoInfo.stdout.on("data", (data) => {
            if (isCancelled(token)) {
              processStore.getVideoInfo?.kill("SIGTERM");
              return;
            }
            if (output.length > 32 * 1024 * 1024) {
              processStore.getVideoInfo?.kill("SIGTERM");
              return;
            }
            output += data.toString();
          });
          processStore.getVideoInfo.stderr.on("data", (data) => {
            const text = data?.toString?.() || "";
            stderrOutput = (stderrOutput + text).slice(-65536);
            log.debug(`[yt-dlp] ${text}`);
          });
          processStore.getVideoInfo.on("close", (code) => {
            processStore.getVideoInfo = null;
            if (isCancelled(token)) {
              log.info("getVideoPreview operation cancelled.");
              return reject(new Error("Download cancelled"));
            }
            if (code !== 0) {
              return reject(makeYtDlpExitError(code, stderrOutput));
            }
            try {
              const preview = stripPreviewOnlyInfo(JSON.parse(output));
              if (videoPreviewCache.size >= VIDEO_INFO_CACHE_MAX) {
                const oldestKey = [...videoPreviewCache.entries()].sort(
                  (a, b) => a[1].timestamp - b[1].timestamp,
                )[0]?.[0];
                if (oldestKey) videoPreviewCache.delete(oldestKey);
              }
              videoPreviewCache.set(cacheKey, {
                timestamp: Date.now(),
                data: preview,
              });
              setPersistentPreviewMetadata(cacheKey, preview);
              resolve(preview);
            } catch (err) {
              log.error(`Error parsing video preview: ${err.message}`);
              reject(err);
            }
          });
          processStore.getVideoInfo.on("error", (err) => {
            processStore.getVideoInfo = null;
            const classified = classifyYtDlpSpawnError(err, ytDlpPath);
            reject(new Error(`${classified.code}: ${classified.detail}`));
          });
        })
        .catch(reject);
    });
  }

  const metadataQueue = createMetadataQueue({
    limit: planner ? () => planner.current.metadata : null,
    createToken: createDownloadToken,
    stop(worker) {
      cancelToken(worker);
      worker.cancelRetry?.();
      const child = worker.activeProcesses.getVideoInfo;
      if (child)
        void processSupervisor
          .terminate(child, { reason: "metadata-unused" })
          .catch((error) => log.warn("Failed to stop metadata process", error));
    },
    run({ url, key, worker, preview }) {
      checkYoutubeRateLimitCooldown(url);
      // An older request may have populated the cache while a forced
      // refresh was waiting. Do not serve that result during the refresh.
      if (!preview) videoInfoCache.delete(key);
      return preview
        ? runYtDlpVideoPreview(url, worker, key)
        : runYtDlpVideoInfo(url, worker, key);
    },
  });

  function checkYoutubeRateLimitCooldown(url) {
    if (!isYouTubeUrl(url)) return;
    const now = Date.now();
    if (youtubeRateLimitUntilTs > now) {
      const waitMinutes = Math.max(
        1,
        Math.ceil((youtubeRateLimitUntilTs - now) / 60000),
      );
      throw new Error(
        `YouTube temporarily rate-limited requests. Try again in about ${waitMinutes} minute(s).`,
      );
    }
  }

  function getVideoInfo(
    url,
    token = null,
    { forceRefresh = false, background = false } = {},
  ) {
    log.info(`Getting video information for URL: ${url}`);
    const key = normalizeCacheKey(url);
    try {
      checkYoutubeRateLimitCooldown(url);
    } catch (err) {
      return Promise.reject(err);
    }
    if (forceRefresh) {
      videoInfoCache.delete(key);
    } else if (videoInfoCache.has(key)) {
      const cached = videoInfoCache.get(key);
      if (Date.now() - cached.timestamp < getVideoInfoCacheTtl(cached.data)) {
        log.info(`[download] Using cached video info for ${key}`);
        return Promise.resolve(cached.data);
      }
      videoInfoCache.delete(key);
    }
    return metadataQueue.request({ key, url, token, background, forceRefresh });
  }

  function getVideoPreview(url, token = null, { background = false } = {}) {
    log.info(`Getting video preview for URL: ${url}`);
    const key = normalizeCacheKey(url);
    try {
      checkYoutubeRateLimitCooldown(url);
    } catch (err) {
      return Promise.reject(err);
    }
    const full = videoInfoCache.get(key);
    if (full && Date.now() - full.timestamp < getVideoInfoCacheTtl(full.data)) {
      return Promise.resolve(stripPreviewOnlyInfo(full.data));
    }
    if (videoPreviewCache.has(key)) {
      const cached = videoPreviewCache.get(key);
      if (Date.now() - cached.timestamp < getVideoInfoCacheTtl(cached.data)) {
        log.info(`[download] Using cached video preview for ${key}`);
        return Promise.resolve(cached.data);
      }
      videoPreviewCache.delete(key);
    }
    const persistentPreview = getPersistentPreviewMetadata(key);
    if (persistentPreview) {
      log.info(`[download] Using persistent video preview for ${key}`);
      videoPreviewCache.set(key, {
        timestamp: Date.now(),
        data: persistentPreview,
      });
      return Promise.resolve(persistentPreview);
    }
    return metadataQueue
      .request({ key, url, token, background, preview: true })
      .then((info) =>
        info?.formats || info?.entries?.some((entry) => entry?.formats)
          ? stripPreviewOnlyInfo(info)
          : info,
      );
  }

  /**
   * Унифицированная функция для скачивания с отслеживанием прогресса.
   */
  function spawnDownloadProcess(
    format,
    outputPath,
    url,
    progressCallback,
    options = {},
  ) {
    const {
      extraArgs = [],
      processKey = "videoDownload",
      token = null,
      retryable = true,
      retryTransientNetwork = false,
      diagnosticContext = null,
    } = options;
    const processStore = getProcessStore(token);
    const runOnce = (attempt) =>
      new Promise((resolve, reject) => {
        const ffmpegDir = resolveRuntimeFfmpegDir();
        resolveUsableYtDlpBinary()
          .then((runtimeInfo) => {
            if (isCancelled(token)) throw new Error("Download cancelled");
            const ytDlpPath = runtimeInfo.path;
            log.info("[download] spawnDownloadProcess runtime tools", {
              preferredToolsDir: getToolsDir(),
              resolvedRuntimePath: ytDlpPath,
              resolutionSource: runtimeInfo.source,
              preflightResult: "ok",
              ffmpegDir,
            });
            const args = [];
            if (format) {
              args.push("-f", format);
            }
            args.push(
              "-o",
              outputPath,
              url,
              "--ffmpeg-location",
              ffmpegDir,
              "--continue",
              "--part",
              "--newline",
              "--progress-template",
              "download:THUNDER_PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
              "--ignore-errors",
              "--no-warnings",
            );
            args.push(...buildYtDlpCookiesArgs(undefined, { url }));
            if (token?.slot)
              args.push(
                "--ignore-config",
                "--no-playlist",
                "--abort-on-error",
                "--abort-on-unavailable-fragments",
                "--retries",
                "0",
                "--fragment-retries",
                "0",
                "--extractor-retries",
                "0",
              );
            if (extraArgs.length) {
              args.push(...extraArgs);
            }
            const proc = spawn(
              ytDlpPath,
              args,
              getYtDlpSpawnOptionsForBinary(ytDlpPath),
            );
            processStore[processKey] = proc;
            let stderrOutput = "";
            const lines = require("./progress").lineBuffer((line) => {
              const progress = parseDownloadProgress(line);
              if (progress && !isCancelled(token))
                progressCallback(progress.progress, progress);
            });
            proc.stdout.on("data", (data) => {
              if (isCancelled(token)) proc.kill("SIGTERM");
              else lines.write(data);
            });
            proc.on("close", lines.end);
            proc.stderr.on("data", (data) => {
              const text = data?.toString?.() || "";
              stderrOutput = (stderrOutput + text).slice(-65536);
              log.debug(`[yt-dlp] ${text}`);
            });
            proc.on("close", (code) => {
              processStore[processKey] = null;
              if (isCancelled(token)) {
                return reject(
                  new Error(token.cancelReason || "Download cancelled"),
                );
              }
              if (code !== 0) {
                const subtitleTrackUnavailable =
                  diagnosticContext?.mode === "subtitle-only" &&
                  /no subtitles|subtitle.{0,30}(?:not available|unavailable)|requested format.{0,30}not available/i.test(
                    stderrOutput,
                  );
                const error = subtitleTrackUnavailable
                  ? new Error(
                      `ERR_SUBTITLE_TRACK_UNAVAILABLE: ${getDiagnosticTail(stderrOutput)}`,
                    )
                  : makeYtDlpExitError(code, stderrOutput);
                error.exitCode = code;
                error.diagnosticOutput = getDiagnosticTail(stderrOutput, 4000);
                if (diagnosticContext) {
                  log.error("[download] yt-dlp operation failed", {
                    ...diagnosticContext,
                    attempt,
                    exitCode: code,
                    stderr: error.diagnosticOutput,
                  });
                }
                return reject(error);
              }
              resolve({ code, stderr: getDiagnosticTail(stderrOutput, 4000) });
            });
            proc.on("error", (err) => {
              processStore[processKey] = null;
              const classified = classifyYtDlpSpawnError(err, ytDlpPath);
              reject(new Error(`${classified.code}: ${classified.detail}`));
            });
          })
          .catch(reject);
      });

    const runWithRetries = async () => {
      let lastError = null;
      for (
        let attempt = 1;
        attempt <= YTDLP_DOWNLOAD_RETRY_MAX_ATTEMPTS;
        attempt += 1
      ) {
        try {
          await runOnce(attempt);
          return;
        } catch (error) {
          lastError = error;
          if (
            !retryable ||
            !shouldRetryYtDlpDownload(url, error, attempt, {
              retryTransientNetwork,
            })
          ) {
            throw error;
          }
          const delay = YTDLP_DOWNLOAD_RETRY_DELAY_MS * attempt;
          log.warn("[download] Retrying transient yt-dlp error", {
            ...diagnosticContext,
            attempt,
            maxAttempts: YTDLP_DOWNLOAD_RETRY_MAX_ATTEMPTS,
            delayMs: delay,
            error: error?.message || String(error),
          });
          await sleep(delay);
        }
      }
      throw lastError || new Error("yt-dlp download failed");
    };

    return token?.slot
      ? token.slot("download", () => runOnce(1))
      : runWithRetries();
  }

  function convertAudioToMp3(inputPath, outputPath, options = {}) {
    const { token = null, processKey = "audioDownload" } = options;
    const processStore = getProcessStore(token);
    return new Promise((resolve, reject) => {
      if (isCancelled(token)) {
        return reject(new Error(token.cancelReason || "Download cancelled"));
      }
      const ffmpegPath = resolveRuntimeToolPath("ffmpeg");
      const args = [
        "-y",
        "-i",
        inputPath,
        "-vn",
        "-codec:a",
        "libmp3lame",
        "-q:a",
        "0",
        outputPath,
      ];
      log.info("[download] Spawning ffmpeg for mp3 conversion", {
        inputPath,
        outputPath,
        ffmpegPath,
      });
      const proc = spawn(
        ffmpegPath,
        args,
        getYtDlpSpawnOptionsForBinary(ffmpegPath),
      );
      processStore[processKey] = proc;
      let stderrOutput = "";
      proc.stderr.on("data", (data) => {
        const text = data?.toString?.() || "";
        stderrOutput = (stderrOutput + text).slice(-65536);
        log.debug(`[ffmpeg] ${text}`);
      });
      proc.on("close", (code) => {
        processStore[processKey] = null;
        if (isCancelled(token)) {
          return reject(new Error(token.cancelReason || "Download cancelled"));
        }
        if (code !== 0) {
          const detail = stderrOutput.trim().split("\n").filter(Boolean).pop();
          return reject(
            new Error(
              `ffmpeg mp3 conversion exited with code ${code}${detail ? `: ${detail}` : ""}`,
            ),
          );
        }
        resolve();
      });
      proc.on("error", (err) => {
        processStore[processKey] = null;
        reject(err);
      });
    });
  }

  function convertSubtitleToSrt(inputPath, outputPath, options = {}) {
    const {
      token = null,
      processKey = "videoDownload",
      diagnosticContext = null,
    } = options;
    const processStore = getProcessStore(token);
    return new Promise((resolve, reject) => {
      if (isCancelled(token)) {
        return reject(new Error(token.cancelReason || "Download cancelled"));
      }
      const ffmpegPath = resolveRuntimeToolPath("ffmpeg");
      const args = ["-y", "-i", inputPath, outputPath];
      log.info("[download] Spawning ffmpeg for subtitle conversion", {
        inputPath,
        outputPath,
        ffmpegPath,
      });
      const proc = spawn(
        ffmpegPath,
        args,
        getYtDlpSpawnOptionsForBinary(ffmpegPath),
      );
      processStore[processKey] = proc;
      let stderrOutput = "";
      proc.stderr.on("data", (data) => {
        const text = data?.toString?.() || "";
        stderrOutput = (stderrOutput + text).slice(-65536);
        log.debug(`[ffmpeg] ${text}`);
      });
      proc.on("close", (code) => {
        processStore[processKey] = null;
        if (isCancelled(token)) {
          return reject(new Error(token.cancelReason || "Download cancelled"));
        }
        if (code !== 0) {
          const detail = stderrOutput.trim().split("\n").filter(Boolean).pop();
          const error = new Error(
            `ERR_SUBTITLE_CONVERSION_FAILED: ${detail || `ffmpeg exited with code ${code}`}`,
          );
          error.exitCode = code;
          if (diagnosticContext) {
            log.error("[download] ffmpeg subtitle conversion failed", {
              ...diagnosticContext,
              exitCode: code,
              stderr: getDiagnosticTail(stderrOutput, 4000),
            });
          }
          return reject(error);
        }
        resolve();
      });
      proc.on("error", (err) => {
        processStore[processKey] = null;
        if (diagnosticContext) {
          log.error("[download] ffmpeg subtitle conversion could not start", {
            ...diagnosticContext,
            error: err?.message || String(err),
          });
        }
        reject(
          new Error(
            `ERR_SUBTITLE_CONVERSION_FAILED: ${err?.message || String(err)}`,
          ),
        );
      });
    });
  }

  const isCancelError = (err) =>
    err && typeof err.message === "string"
      ? err.message.includes("Download cancelled")
      : false;

  function requireSavedFile(filePath) {
    const file = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!file?.isFile() || !file.size) {
      throw new Error(
        "ERR_OUTPUT_NOT_SAVED: Download output is missing or empty",
      );
    }
  }

  function safeMoveFile(src, dest) {
    requireSavedFile(src);
    const resolvedDest = resolveAvailableOutputPath(dest);
    fs.renameSync(src, resolvedDest);
    requireSavedFile(resolvedDest);
    return resolvedDest;
  }

  function resolveAvailableOutputPath(targetPath) {
    if (!fs.existsSync(targetPath)) return targetPath;
    const parsed = path.parse(targetPath);
    let index = 1;
    let candidate = targetPath;
    while (fs.existsSync(candidate)) {
      candidate = path.join(
        parsed.dir,
        `${parsed.name} (${index})${parsed.ext}`,
      );
      index += 1;
    }
    return candidate;
  }

  function emitDownloadProgress(event, progress, options = {}) {
    const {
      jobId = null,
      phase = "download",
      downloadedBytes = null,
      totalBytes = null,
      totalBytesApproximate = false,
      speedBytesPerSec = null,
      etaSeconds = null,
    } = options;
    const normalized = Math.max(0, Math.min(100, Number(progress) || 0));
    try {
      if (jobId) {
        event.sender.send("download-progress", {
          jobId,
          progress: normalized,
          phase,
          downloadedBytes,
          totalBytes,
          totalBytesApproximate,
          speedBytesPerSec,
          etaSeconds,
        });
      } else {
        event.sender.send("download-progress", normalized);
      }
    } catch (err) {
      log.warn("Failed to send progress update:", err.message);
    }
  }

  const {
    buildResumeKey,
    writeResumeState,
    clearResumeState,
    hasResumeArtifacts,
  } = require("./resumeFiles").createResumeFiles();
  function createOverallProgressTracker(segmentCount, event, options = {}) {
    const { jobId = null } = options;
    const totalSegments = Math.max(1, segmentCount || 1);
    let segmentIndex = 0;
    let lastRaw = 0;
    let lastLogged = 0;
    return (rawPercent, metrics = {}) => {
      let percent = Number(rawPercent);
      if (!Number.isFinite(percent)) percent = 0;
      percent = Math.max(0, Math.min(100, percent));
      if (percent + 1 < lastRaw && segmentIndex < totalSegments - 1) {
        segmentIndex += 1;
      }
      lastRaw = percent;
      const overall = ((segmentIndex + percent / 100) / totalSegments) * 100;
      if (overall - lastLogged >= 5 || overall >= 100) {
        log.info(`Overall progress: ${overall.toFixed(2)}%`);
        lastLogged = overall;
      }
      emitDownloadProgress(event, overall, {
        ...metrics,
        jobId,
        phase: options.phase || "download",
      });
    };
  }

  /**
   * Основная функция для скачивания медиа (аудио или видео+аудио).
   */
  async function downloadMedia({
    onResumeTarget,
    event,
    downloadPath,
    url,
    videoFormat,
    audioFormat,
    outputFilename,
    quality,
    resolution,
    fps,
    audioExt,
    videoExt,
    token = null,
    jobId = null,
  }) {
    try {
      token = token || createDownloadToken();
      const processStore = getProcessStore(token);
      const sanitizedFilename = outputFilename.replace(/[\\/:*?"<>|]/g, "");
      const subtitleOptions = normalizeSubtitleDownloadOptions(quality);
      const resumeKey = buildResumeKey([
        url,
        quality,
        videoFormat,
        audioFormat,
        resolution,
        fps,
        audioExt,
        videoExt,
        subtitleOptions
          ? `${subtitleOptions.lang}:${subtitleOptions.source}:${subtitleOptions.format}`
          : "",
        sanitizedFilename,
      ]);
      const resumePrefix = `${sanitizedFilename}__${resumeKey}`;

      // дефолт расширений (если вызывающий код ещё не передаёт videoExt/audioExt)
      audioExt = audioExt || "m4a";
      videoExt = videoExt || "mp4";
      if (!fs.existsSync(downloadPath))
        fs.mkdirSync(downloadPath, { recursive: true });
      token.currentDownloadPath = downloadPath;
      log.info("[download] Starting new job", {
        url,
        downloadPath,
        sanitizedFilename,
        quality,
        resolution,
        fps,
        audioFormat,
        videoFormat,
        audioExt: audioExt || "m4a",
        videoExt: videoExt || "mp4",
      });

      // Подготовим пути к инструментам один раз для всей функции
      const ytDlpPath = resolveRuntimeToolPath("yt-dlp");
      const ffmpegDir = resolveRuntimeFfmpegDir();
      const denoPath = resolveRuntimeToolPath("deno");
      log.info("[download] Tools being used", {
        ytDlpPath,
        ffmpegDir,
        denoPath: fs.existsSync(denoPath) ? denoPath : "deno not found",
        envPath: getYtDlpEnvironment().PATH,
      });

      if (isSubtitleOnlyQuality(quality)) {
        const tempPrefix = `subs_${resumePrefix}`;
        const tempOutputTemplate = path.join(
          downloadPath,
          `${tempPrefix}.%(ext)s`,
        );
        let finalSubtitlePath = path.join(
          downloadPath,
          `${sanitizedFilename}.${subtitleOptions.lang}.${SUBTITLE_OUTPUT_EXT}`,
        );
        const updateProgress = (progress, metrics = {}) => {
          emitDownloadProgress(event, progress, {
            ...metrics,
            jobId,
            phase: "subtitle",
          });
        };
        log.info("[download] Spawning yt-dlp for subtitle-only download", {
          outputTemplate: tempOutputTemplate,
          finalOutput: finalSubtitlePath,
          lang: subtitleOptions.lang,
          source: subtitleOptions.source,
          url,
        });
        onResumeTarget?.(tempOutputTemplate);
        writeResumeState(downloadPath, resumeKey, {
          mode: "subtitle-only",
          url,
          quality,
          targetPath: finalSubtitlePath,
          tempPath: tempOutputTemplate,
        });
        const subtitleDiagnostics = {
          mode: "subtitle-only",
          stage: "subtitle-download",
          language: subtitleOptions.lang,
          source: subtitleOptions.source,
          url,
        };
        let subtitleProcessResult = null;
        const runSubtitleDownload = async () => {
          emitDownloadProgress(event, 5, {
            jobId,
            phase: "download",
          });
          subtitleProcessResult = await spawnDownloadProcess(
            null,
            tempOutputTemplate,
            url,
            updateProgress,
            {
              extraArgs: buildSubtitleDownloadArgs({
                ...subtitleOptions,
              }),
              processKey: "videoDownload",
              token,
              retryable: true,
              retryTransientNetwork: true,
              diagnosticContext: subtitleDiagnostics,
            },
          );
          return findSubtitleOutputPath(
            downloadPath,
            tempPrefix,
            subtitleOptions.lang,
          );
        };
        const producedPath = await runSubtitleDownload();
        if (!producedPath) {
          log.warn("[download] Subtitle artifact not found", {
            ...subtitleDiagnostics,
            lang: subtitleOptions.lang,
            source: subtitleOptions.source,
            stderr: subtitleProcessResult?.stderr || "",
            artifacts: getSubtitleArtifactEntries(
              downloadPath,
              tempPrefix,
              subtitleOptions.lang,
            ),
          });
        }
        if (!producedPath || !fs.existsSync(producedPath)) {
          const artifacts = getSubtitleArtifactEntries(
            downloadPath,
            tempPrefix,
            subtitleOptions.lang,
          );
          log.error(
            "[download] Subtitle download completed without an artifact",
            {
              ...subtitleDiagnostics,
              stage: "artifact-check",
              artifacts,
              stderr: subtitleProcessResult?.stderr || "",
            },
          );
          throw new Error(
            `ERR_SUBTITLE_NOT_SAVED: Субтитры ${subtitleOptions.lang} (${subtitleOptions.source}) не были сохранены${artifacts.length ? `: найдено ${artifacts.join(", ")}` : ""}`,
          );
        }
        if (
          path.extname(producedPath).toLowerCase() === `.${SUBTITLE_OUTPUT_EXT}`
        ) {
          finalSubtitlePath = safeMoveFile(producedPath, finalSubtitlePath);
        } else {
          finalSubtitlePath = resolveAvailableOutputPath(finalSubtitlePath);
          await (
            token.slot ? (work) => token.slot("ffmpeg", work) : (work) => work()
          )(() =>
            convertSubtitleToSrt(producedPath, finalSubtitlePath, {
              token,
              processKey: "videoDownload",
              diagnosticContext: {
                ...subtitleDiagnostics,
                stage: "subtitle-conversion",
                inputPath: producedPath,
                outputPath: finalSubtitlePath,
              },
            }),
          );
          requireSavedFile(finalSubtitlePath);
          try {
            await fs.promises.unlink(producedPath);
          } catch {}
        }
        clearResumeState(downloadPath, resumeKey);
        emitDownloadProgress(event, 100, { jobId, phase: "download" });
        log.info(`[download] Subtitle saved as ${finalSubtitlePath}`);
        return finalSubtitlePath;
      }

      // Audio Only режим
      if (isAudioOnlyQuality(quality, videoFormat, audioFormat)) {
        if (token.slot && !audioFormat && videoFormat) audioExt = "mp3";
        if (!token.slot && url.includes("twitch.tv")) {
          // Для Twitch: извлекаем аудио и конвертируем в mp3
          const audioOutput = resolveAvailableOutputPath(
            path.join(downloadPath, `${sanitizedFilename}.mp3`),
          );
          let lastLogged = 0;
          const updateProgress = (progress, metrics = {}) => {
            if (progress - lastLogged >= 5 || progress >= 100) {
              log.info(`Audio progress: ${progress.toFixed(2)}%`);
              lastLogged = progress;
            }
            emitDownloadProgress(event, progress, {
              ...metrics,
              jobId,
              phase: "audio",
            });
          };
          log.info("[download] Spawning yt-dlp for Twitch audio", {
            output: audioOutput,
            format: "mp3",
            url,
          });
          processStore.audioDownload = spawn(
            ytDlpPath,
            [
              "-o",
              audioOutput,
              url,
              "--ffmpeg-location",
              ffmpegDir,
              "--extract-audio",
              "--audio-format",
              "mp3",
              "--newline",
              "--ignore-errors",
              "--no-warnings",
            ],
            getYtDlpSpawnOptions(),
          );
          processStore.audioDownload.stdout.on("data", (data) => {
            if (isCancelled(token)) {
              processStore.audioDownload?.kill("SIGTERM");
              return;
            }
            data
              .toString()
              .split("\n")
              .forEach((line) => {
                const p = parseProgress(line);
                if (p !== null) updateProgress(p);
              });
          });
          await new Promise((resolve, reject) => {
            processStore.audioDownload.on("close", (code) => {
              processStore.audioDownload = null;
              if (isCancelled(token)) {
                return reject(
                  new Error(token.cancelReason || "Download cancelled"),
                );
              }
              if (code !== 0) {
                return reject(
                  new Error(`yt-dlp audio exited with code ${code}`),
                );
              }
              resolve();
            });
          });
          requireSavedFile(audioOutput);
          log.info(`Audio downloaded: ${audioOutput}`);
          emitDownloadProgress(event, 100, { jobId, phase: "download" });
          return audioOutput;
        } else {
          // Для не-Twitch источников: используем формат аудио, как возвращён из selectFormatsByQuality
          const audioExtension = url.includes("twitch.tv")
            ? "mp3"
            : String(audioExt || "m4a").toLowerCase(); // audioExt, полученный из selectFormatsByQuality
          const shouldExtractMp3 = audioExtension === "mp3";
          const finalAudioPath = path.join(
            downloadPath,
            `${sanitizedFilename}.${audioExtension}`,
          );
          const tempAudioPath = shouldExtractMp3
            ? path.join(downloadPath, `audio_${resumePrefix}.mp3`)
            : path.join(
                downloadPath,
                `audio_${resumePrefix}.${audioExtension}`,
              );
          const tempSourceAudioPath = path.join(
            downloadPath,
            `audio_${resumePrefix}.source`,
          );
          const tempAudioOutput = shouldExtractMp3
            ? tempSourceAudioPath
            : tempAudioPath;
          let lastLogged = 0;
          const updateProgress = (progress, metrics = {}) => {
            if (progress - lastLogged >= 5 || progress >= 100) {
              log.info(`Audio progress: ${progress.toFixed(2)}%`);
              lastLogged = progress;
            }
            emitDownloadProgress(event, progress, {
              ...metrics,
              jobId,
              phase: "audio",
            });
          };
          log.info("[download] Spawning yt-dlp for audio-only download", {
            output: shouldExtractMp3 ? tempAudioOutput : tempAudioPath,
            audioFormat,
            audioExtension,
            convertToMp3: shouldExtractMp3,
            url,
            resume: hasResumeArtifacts(tempAudioPath, downloadPath, resumeKey),
          });
          onResumeTarget?.(tempAudioOutput);
          writeResumeState(downloadPath, resumeKey, {
            mode: "audio-only",
            url,
            quality,
            targetPath: finalAudioPath,
            tempPath: tempAudioPath,
          });
          try {
            await spawnDownloadProcess(
              String(audioFormat || videoFormat || "bestaudio/best"),
              tempAudioOutput,
              url,
              updateProgress,
              {
                extraArgs: shouldExtractMp3 ? ["--no-playlist"] : [],
                processKey: "audioDownload",
                token,
              },
            );
            if (shouldExtractMp3) {
              emitDownloadProgress(event, 99, { jobId, phase: "finalize" });
              await (
                token.slot
                  ? (work) => token.slot("ffmpeg", work)
                  : (work) => work()
              )(() =>
                convertAudioToMp3(tempSourceAudioPath, tempAudioPath, {
                  token,
                  processKey: "audioDownload",
                }),
              );
            }
          } catch (err) {
            if (fs.existsSync(tempAudioPath)) {
              try {
                await fs.promises.unlink(tempAudioPath);
              } catch {}
            }
            if (
              !token.slot &&
              shouldExtractMp3 &&
              fs.existsSync(tempSourceAudioPath)
            ) {
              try {
                await fs.promises.unlink(tempSourceAudioPath);
              } catch {}
            }
            throw err;
          }
          const resolvedAudioPath = safeMoveFile(tempAudioPath, finalAudioPath);
          if (
            !token.slot &&
            shouldExtractMp3 &&
            fs.existsSync(tempSourceAudioPath)
          ) {
            try {
              await fs.promises.unlink(tempSourceAudioPath);
            } catch {}
          }
          clearResumeState(downloadPath, resumeKey);
          log.info(`Audio downloaded: ${resolvedAudioPath}`);
          emitDownloadProgress(event, 100, { jobId, phase: "download" });
          return resolvedAudioPath;
        }
      }

      const hasFormat = (fmt) => {
        if (typeof fmt === "string") return fmt.trim().length > 0;
        return fmt !== null && fmt !== undefined;
      };
      const combinedAvailable =
        hasFormat(videoFormat) && hasFormat(audioFormat);
      log.info("[download] Combined pipeline check", {
        videoFormat,
        audioFormat,
        combinedAvailable,
      });

      const progressTracker = createOverallProgressTracker(
        combinedAvailable ? 2 : 1,
        event,
        { jobId, phase: "video" },
      );

      if (combinedAvailable) {
        const mergedExt = quality?.outputContainer === "mp4" ? "mp4" : "mkv";
        const finalMergedOutput = path.join(
          downloadPath,
          `${sanitizedFilename}.${mergedExt}`,
        );
        const tempMergedOutput = path.join(
          downloadPath,
          `combined_${resumePrefix}.${mergedExt}`,
        );
        if (token.slot) {
          await require("./transfer").separateTracks({
            token,
            downloadPath,
            videoFormat,
            audioFormat,
            videoExt,
            audioExt,
            url,
            output: tempMergedOutput,
            download: spawnDownloadProcess,
            ffmpeg: resolveRuntimeToolPath("ffmpeg"),
            emit: (phase, value, metrics) =>
              emitDownloadProgress(event, value, { ...metrics, jobId, phase }),
          });
        } else {
          log.info("[download] Spawning yt-dlp for combined download", {
            format: `${videoFormat}+${audioFormat}`,
            tempOutput: tempMergedOutput,
            finalOutput: finalMergedOutput,
            url,
            resume: hasResumeArtifacts(
              tempMergedOutput,
              downloadPath,
              resumeKey,
            ),
          });
          try {
            onResumeTarget?.(tempMergedOutput);
            writeResumeState(downloadPath, resumeKey, {
              mode: "combined",
              url,
              quality,
              targetPath: finalMergedOutput,
              tempPath: tempMergedOutput,
            });
            const combinedFormat = `${String(videoFormat)}+${String(audioFormat)}`;
            await spawnDownloadProcess(
              combinedFormat,
              tempMergedOutput,
              url,
              progressTracker,
              {
                extraArgs: [
                  "--no-playlist",
                  "--merge-output-format",
                  mergedExt,
                ],
                processKey: "videoDownload",
                token,
              },
            );
          } catch (err) {
            if (fs.existsSync(tempMergedOutput)) {
              try {
                await fs.promises.unlink(tempMergedOutput);
              } catch {}
            }
            throw err;
          }
        }
        const resolvedMergedOutput = safeMoveFile(
          tempMergedOutput,
          finalMergedOutput,
        );
        clearResumeState(downloadPath, resumeKey);
        emitDownloadProgress(event, 100, { jobId, phase: "download" });
        log.info(`[download] Combined stream saved as ${resolvedMergedOutput}`);
        return resolvedMergedOutput;
      }

      const directFormat = videoFormat || audioFormat;
      if (!directFormat) {
        throw new Error("Не удалось подобрать формат загрузки");
      }
      const finalExt = videoFormat ? videoExt : audioExt || "mp4";
      const finalOutput = path.join(
        downloadPath,
        `${sanitizedFilename}.${finalExt}`,
      );
      const tempOutput = path.join(
        downloadPath,
        `direct_${resumePrefix}.${finalExt}`,
      );
      log.info("[download] Spawning yt-dlp for direct stream download", {
        format: directFormat,
        tempOutput,
        finalOutput,
        url,
        resume: hasResumeArtifacts(tempOutput, downloadPath, resumeKey),
      });
      try {
        onResumeTarget?.(tempOutput);
        writeResumeState(downloadPath, resumeKey, {
          mode: "direct",
          url,
          quality,
          targetPath: finalOutput,
          tempPath: tempOutput,
        });
        await spawnDownloadProcess(
          String(directFormat),
          tempOutput,
          url,
          progressTracker,
          {
            extraArgs: ["--no-playlist"],
            processKey: "videoDownload",
            token,
          },
        );
      } catch (err) {
        if (fs.existsSync(tempOutput)) {
          try {
            await fs.promises.unlink(tempOutput);
          } catch {}
        }
        throw err;
      }
      const resolvedOutput = safeMoveFile(tempOutput, finalOutput);
      clearResumeState(downloadPath, resumeKey);
      emitDownloadProgress(event, 100, { jobId, phase: "download" });
      log.info(`[download] Direct stream saved as ${resolvedOutput}`);
      return resolvedOutput;
    } catch (error) {
      if (token?.slot && error.diagnosticOutput) throw error;
      const classified = classifyYtDlpErrorMessage(error?.message || error);
      if (classified) {
        throw new Error(`${classified.code}: ${classified.detail}`);
      }
      if (!isCancelError(error)) {
        log.error("Error in downloadMedia:", error);
      }
      throw error;
    }
  }

  /**
   * Останавливает все активные процессы и выполняет очистку.
   */
  async function stopDownload(tokenOrTokens = null) {
    const tokens = Array.isArray(tokenOrTokens)
      ? tokenOrTokens.filter(Boolean)
      : tokenOrTokens
        ? [tokenOrTokens]
        : [];
    if (tokens.length === 0) {
      log.info("No active download token to cancel.");
      return 0;
    }

    for (const token of tokens) {
      cancelToken(token);
      metadataQueue.cancel(token);
      const controllerStore = getAbortStore(token);
      for (const controller of controllerStore.values()) {
        controller.abort();
      }
      controllerStore.clear();

      const processes = [
        { proc: token.activeProcesses?.getVideoInfo, name: "getVideoInfo" },
        { proc: token.activeProcesses?.videoDownload, name: "video download" },
        { proc: token.activeProcesses?.audioDownload, name: "audio download" },
        { proc: token.activeProcesses?.merge, name: "merge" },
      ];
      const killPromises = processes.map(({ proc, name }) => {
        return new Promise((resolve) => {
          if (proc && !proc.killed) {
            log.info(`Stopping ${name} process...`);
            treeKill(proc.pid, "SIGTERM", (err) => {
              if (err) {
                log.error(`Error stopping ${name} process:`, err);
                treeKill(proc.pid, "SIGKILL", (err2) => {
                  if (err2) {
                    log.error(`Failed to forcibly stop ${name}:`, err2);
                  } else {
                    log.info(`${name} process forcibly stopped.`);
                  }
                  resolve();
                });
              } else {
                log.info(`${name} process stopped.`);
                resolve();
              }
            });
          } else {
            resolve();
          }
        });
      });
      await Promise.all(killPromises);
      if (token.activeProcesses) {
        token.activeProcesses.getVideoInfo = null;
        token.activeProcesses.videoDownload = null;
        token.activeProcesses.audioDownload = null;
        token.activeProcesses.merge = null;
      }

      // Не удаляем .part/.ytdl, чтобы yt-dlp мог продолжить загрузку при следующем запуске.
      token.currentDownloadPath = null;
    }

    log.info("Download cancelled.", { count: tokens.length });
    return tokens.length;
  }

  log.info("[download.js] tool paths initialized", {
    toolsDir: getToolsDir(),
    usesDefaultToolsDir: getToolsDir() === getDefaultToolsDir(),
    runtimeYtDlp: resolveRuntimeToolDetails("yt-dlp"),
  });

  const api = {
    installYtDlp,
    installFfmpeg,
    installDeno,
    createDownloadToken,
    getVideoInfo,
    getVideoPreview,
    downloadMedia: (options) =>
      metadataQueue.transfer(() => downloadMedia(options)),
    stopDownload,
    selectFormatsByQuality,
    ensureAllDependencies,
    classifyYtDlpErrorMessage,
    makeYtDlpExitError,
    buildYtDlpVideoInfoArgs,
    buildYtDlpVideoPreviewArgs,
    buildYtDlpCookiesArgs,
    normalizeYtDlpCookiesSettings,
    buildSubtitleDownloadArgs,
    isYtDlpTransientNetworkError,
    shouldRetryYtDlpDownload,
    findSubtitleOutputPath,
    normalizeSubtitleDownloadOptions,
    getVideoInfoCacheTtl,
    getPersistentPreviewCachePath,
    getPersistentPreviewMetadata,
    setPersistentPreviewMetadata,
    resolveUsableYtDlpBinary,
    resolveAvailableOutputPath,
    safeMoveFile,
    resetYtDlpBinaryCache: () => {
      require("./probes").invalidate("ytDlp");
    },
  };

  /**
   * Устанавливает все необходимые зависимости (yt-dlp и ffmpeg).
   */
  async function ensureAllDependencies() {
    const token = createDownloadToken();
    try {
      await installDeno(token);
      await installYtDlp(token);
      await installFfmpeg(token);
    } catch (error) {
      await stopDownload(token);
      throw error;
    }
  }

  return api;
}

module.exports = { createDownloadEngine };
