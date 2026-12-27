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

const { execFileSync } = require("child_process");
const https = require("https");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const unzipper = require("unzipper");
const treeKill = require("tree-kill");
const log = require("electron-log");
const { app } = require("electron");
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

const { createScratch } = require("../dependencyStorage");

function createDownloadEngine({ store = null } = {}) {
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
  const YTDLP_NETWORK_RETRY_MAX_ATTEMPTS = 3;
  const YTDLP_NETWORK_RETRY_DELAY_MS = 1500;
  const YTDLP_DOWNLOAD_RETRY_MAX_ATTEMPTS = 3;
  const YTDLP_DOWNLOAD_RETRY_DELAY_MS = 2000;
  const YTDLP_ERROR_PREFIX = "ERR_YTDLP_";
  let youtubeRateLimitUntilTs = 0;
  let cachedYtDlpBinary = null;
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

  function fetchJson(url, options = {}) {
    const { timeout = 10000 } = options;
    return new Promise((resolve, reject) => {
      const req = https.get(url, (res) => {
        const { statusCode } = res;
        if (statusCode !== 200) {
          res.resume();
          return reject(
            new Error(`Failed to fetch ${url}. Status code: ${statusCode}`),
          );
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          try {
            const data = JSON.parse(raw);
            resolve(data);
          } catch (err) {
            reject(
              new Error(`Failed to parse JSON from ${url}: ${err.message}`),
            );
          }
        });
      });
      req.on("error", reject);
      req.setTimeout(timeout, () => {
        req.destroy();
        reject(new Error(`Request to ${url} timed out after ${timeout}ms`));
      });
    });
  }

  /**
   * Запускает дочерний процесс и возвращает его вывод.
   */
  function runProcess(cmd, args, options = {}) {
    const { env = getYtDlpEnvironment(), token = null } = options;
    return new Promise((resolve, reject) => {
      if (isCancelled(token)) {
        return reject(new Error(token.cancelReason || "Download cancelled"));
      }
      const proc = spawn(cmd, args, { env, windowsHide: true });
      let output = "";
      proc.stdout.on("data", (data) => {
        if (isCancelled(token)) {
          proc.kill("SIGTERM");
          return;
        }
        output += data.toString();
      });
      proc.stderr.on("data", (data) => log.debug(data.toString()));
      proc.on("close", (code) => {
        if (isCancelled(token)) {
          return reject(new Error(token.cancelReason || "Download cancelled"));
        }
        if (code === 0) resolve(output.trim());
        else reject(new Error(`Process ${cmd} exited with code ${code}`));
      });
      proc.on("error", reject);
    });
  }

  /**
   * Загружает файл по URL с таймаутами, ретраями и проверкой размера (если есть content-length).
   */
  function downloadFile(url, dest, redirects = 0, attempt = 1, options = {}) {
    const {
      maxRedirects = 10,
      maxRetries = 3,
      requestTimeout = 15000,
      idleTimeout = 10000,
      backoffBase = 500,
      backoffFactor = 2,
      token = null,
    } = options;

    return new Promise((resolve, reject) => {
      if (redirects > maxRedirects) {
        return reject(new Error("Too many redirects"));
      }

      if (token && isCancelled(token)) {
        return reject(new Error(token.cancelReason || "Download cancelled"));
      }

      const controller = new AbortController();
      const { signal } = controller;
      const controllerStore = getAbortStore(token);
      controllerStore.set(dest, controller);

      let bytesWritten = 0;
      let contentLength = null;
      let idleTimer = null;
      let settled = false;
      let request;

      const clearIdle = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };

      const resetIdle = () => {
        if (!idleTimeout) return;
        clearIdle();
        idleTimer = setTimeout(() => {
          request?.destroy(
            new Error(`Download stalled for ${idleTimeout}ms (no data)`),
          );
        }, idleTimeout);
      };

      const cleanup = (err) => {
        controllerStore.delete(dest);
        clearIdle();
        if (err) {
          try {
            fs.unlinkSync(dest);
          } catch (_) {}
        }
      };

      const scheduleRetry = (err) => {
        if (settled) return;
        cleanup(err);
        if (
          signal.aborted ||
          err?.name === "AbortError" ||
          isCancelled(token)
        ) {
          settled = true;
          return reject(
            isCancelled(token)
              ? new Error(token.cancelReason || "Download cancelled")
              : err,
          );
        }
        if (attempt >= maxRetries) {
          settled = true;
          return reject(err);
        }
        const delay = backoffBase * Math.pow(backoffFactor, attempt - 1);
        log.warn(
          `Retry ${attempt}/${maxRetries} for ${url}: ${err?.message || err}`,
        );
        settled = true;
        token?.onToolProgress?.({
          phase: "retry",
          attempt: attempt + 1,
          delay,
        });
        setTimeout(() => {
          downloadFile(url, dest, 0, attempt + 1, options)
            .then(resolve)
            .catch(reject);
        }, delay);
      };

      try {
        request = https.get(url, { signal }, (response) => {
          // redirect
          if (
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
          ) {
            const redirectUrl = new URL(
              response.headers.location,
              url,
            ).toString();
            cleanup();
            downloadFile(redirectUrl, dest, redirects + 1, attempt, options)
              .then(resolve)
              .catch(reject);
            return;
          }

          // non-success statuses: 5xx/429 — пробуем ретрай, остальное — ошибка
          if (response.statusCode !== 200) {
            const err = new Error(
              `Failed to download file. Status code: ${response.statusCode}`,
            );
            if (response.statusCode >= 500 || response.statusCode === 429) {
              return scheduleRetry(err);
            }
            cleanup(err);
            settled = true;
            return reject(err);
          }

          contentLength =
            Number(response.headers["content-length"] || 0) || null;
          if (contentLength && token?.onToolProgress) {
            let available = null;
            try {
              const stat = fs.statfsSync(path.dirname(dest));
              available = stat.bavail * stat.bsize;
            } catch {}
            if (available !== null && available < contentLength) {
              settled = true;
              cleanup();
              response.destroy();
              return reject(new Error("Insufficient disk space"));
            }
          }
          const fileStream = fs.createWriteStream(dest);

          const startedAt = Date.now();
          let lastProgress = 0;
          response.on("data", (chunk) => {
            bytesWritten += chunk.length;
            const now = Date.now();
            if (
              token?.onToolProgress &&
              (now - lastProgress >= 200 || bytesWritten === contentLength)
            ) {
              lastProgress = now;
              token.onToolProgress({
                phase: "download",
                bytesWritten,
                contentLength,
                speed: (bytesWritten * 1000) / Math.max(1, now - startedAt),
              });
            }
            resetIdle();
          });

          response.on("aborted", () => {
            const err = new Error("Download aborted by server");
            scheduleRetry(err);
          });

          response.pipe(fileStream);
          resetIdle();

          fileStream.on("finish", () => {
            fileStream.close(() => {
              clearIdle();
              cleanup();
              if (contentLength && bytesWritten !== contentLength) {
                const err = new Error(
                  `Downloaded size mismatch (${bytesWritten}/${contentLength})`,
                );
                return scheduleRetry(err);
              }
              if (!settled) {
                settled = true;
                token?.onToolProgress?.({ phase: "prepare" });
                resolve();
              }
            });
          });

          fileStream.on("error", (err) => {
            fileStream.destroy();
            scheduleRetry(err);
          });
        });
      } catch (err) {
        return scheduleRetry(err);
      }

      if (!request) {
        return scheduleRetry(new Error("Failed to start request"));
      }

      request.setTimeout(requestTimeout, () => {
        request.destroy(
          new Error(`Request timed out after ${requestTimeout}ms`),
        );
      });

      request.on("error", (err) => {
        scheduleRetry(err);
      });
    });
  }

  /**
   * Выбирает форматы в зависимости от желаемого качества.
   * Всегда возвращает videoExt и audioExt (если есть).
   */
  /**
   * Получает версию yt-dlp.
   */
  async function getYtDlpVersion(token = null) {
    const details = resolveRuntimeToolDetails("yt-dlp");
    const ytDlpPath = details.path || getYtDlpPath();
    try {
      if (!details.executable || !fs.existsSync(ytDlpPath)) {
        log.warn("yt-dlp binary is unavailable:", {
          path: ytDlpPath,
          blockedReason: details.blockedReason || "not-found",
        });
        return null;
      }
      await prepareBinaryForExecution(ytDlpPath);
      const version = await runProcess(ytDlpPath, ["--version"], {
        token,
        env: getYtDlpSpawnOptionsForBinary(ytDlpPath).env,
      });
      log.info("yt-dlp version detected:", version);
      return version;
    } catch (err) {
      log.error("Failed to run yt-dlp --version:", err.message);
      return null;
    }
  }

  /**
   * Устанавливает yt-dlp, если его нет.
   */
  async function installYtDlp(token = null) {
    const opts =
      token &&
      typeof token === "object" &&
      !Array.isArray(token) &&
      ("token" in token || "targetPath" in token)
        ? token
        : { token };
    const activeToken = opts.token || null;
    const targetPath = opts.targetPath || getYtDlpPath();
    try {
      const defaultTargetPath =
        path.resolve(targetPath) === path.resolve(getYtDlpPath());
      const version = defaultTargetPath
        ? await getYtDlpVersion(activeToken)
        : null;
      if (version && defaultTargetPath) {
        log.info(`yt-dlp version ${version} is already installed.`);
        return;
      }
      log.info("Downloading yt-dlp...");
      const ytDlpUrl =
        process.platform === "win32"
          ? "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
          : process.platform === "darwin"
            ? "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
            : "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";

      const MIN_EXPECTED_SIZE = 1_000_000; // минимальный размер 1 МБ

      const dir = path.dirname(targetPath);
      const ytDlpPath = targetPath;
      await ensureToolsDir(dir);
      await downloadFile(ytDlpUrl, ytDlpPath, 0, 1, {
        ...TOOL_DOWNLOAD_OPTIONS,
        token: activeToken,
      });
      await activeToken?.verifyAsset?.(ytDlpUrl, ytDlpPath);

      // Устанавливаем права доступа
      if (process.platform !== "win32") {
        try {
          fs.chmodSync(ytDlpPath, 0o755);
          log.info(`Set executable permissions for yt-dlp: ${ytDlpPath}`);

          if (process.platform === "darwin") {
            try {
              execFileSync("xattr", ["-d", "com.apple.quarantine", ytDlpPath]);
              log.info("Removed quarantine attribute from yt-dlp (macOS).");
            } catch (xattrErr) {
              log.warn(
                "Failed to remove quarantine attribute:",
                xattrErr.message,
              );
            }

            const stats = fs.statSync(ytDlpPath);
            const isExecutable = (stats.mode & 0o111) !== 0;
            log.info(`yt-dlp is executable: ${isExecutable}`);
            if (!isExecutable) {
              fs.chmodSync(ytDlpPath, 0o755);
              log.info("Used chmod +x to set executable permissions");
            }
          }
        } catch (chmodError) {
          log.error("Failed to set executable permissions:", chmodError);
        }
      }

      // Проверяем размер скачанного файла
      if (!fs.existsSync(ytDlpPath)) {
        throw new Error("yt-dlp file was not created after download");
      }

      const fileStats = fs.statSync(ytDlpPath);
      log.info(`yt-dlp file size: ${fileStats.size} bytes`);

      if (fileStats.size < MIN_EXPECTED_SIZE) {
        log.warn(
          `yt-dlp file size ${fileStats.size} is less than expected. Removing and retrying.`,
        );
        try {
          fs.unlinkSync(ytDlpPath);
        } catch (_) {}
        throw new Error("Downloaded yt-dlp binary seems invalid (too small).");
      }

      // Проверяем версию после установки
      await prepareBinaryForExecution(ytDlpPath);
      const newVersion = await runProcess(ytDlpPath, ["--version"], {
        token: activeToken,
        env: getYtDlpSpawnOptionsForBinary(ytDlpPath).env,
      });
      log.info(`yt-dlp version after install: ${newVersion}`);
      if (!newVersion) {
        throw new Error("yt-dlp installed but version check failed.");
      }

      log.info("yt-dlp downloaded successfully.");
    } catch (error) {
      const classified = classifyYtDlpErrorMessage(error?.message || error);
      if (classified) {
        throw new Error(`${classified.code}: ${classified.detail}`);
      }
      log.error("Error in installYtDlp:", error);
      throw error;
    }
  }

  function findFileRecursive(dir, target) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = findFileRecursive(fullPath, target);
        if (found) return found;
      } else if (entry.isFile() && entry.name === target) {
        return fullPath;
      }
    }
    return null;
  }

  async function getDenoVersion(token = null) {
    const denoPath = getDenoPath();
    if (!fs.existsSync(denoPath)) return null;
    try {
      const versionOutput = await runProcess(denoPath, ["--version"], {
        token,
      });
      const firstLine = versionOutput.split("\n")[0] || versionOutput;
      log.info("Deno version detected:", firstLine);
      return firstLine;
    } catch (err) {
      log.error("Failed to run deno --version:", err.message);
      return null;
    }
  }

  function getDenoDownloadInfo() {
    const arch = process.arch;
    const platform = process.platform;
    const baseUrl = "https://github.com/denoland/deno/releases/latest/download";
    const binaryName = platform === "win32" ? "deno.exe" : "deno";
    let fileName = null;

    if (platform === "win32") {
      if (arch === "x64" || arch === "amd64") {
        fileName = "deno-x86_64-pc-windows-msvc.zip";
      } else if (arch === "arm64") {
        fileName = "deno-aarch64-pc-windows-msvc.zip";
      }
    } else if (platform === "darwin") {
      if (arch === "arm64") {
        fileName = "deno-aarch64-apple-darwin.zip";
      } else if (arch === "x64") {
        fileName = "deno-x86_64-apple-darwin.zip";
      }
    } else if (platform === "linux") {
      if (arch === "x64") {
        fileName = "deno-x86_64-unknown-linux-gnu.zip";
      } else if (arch === "arm64") {
        fileName = "deno-aarch64-unknown-linux-gnu.zip";
      }
    }

    if (!fileName) {
      throw new Error(
        `Unsupported platform/architecture for Deno runtime (${platform}/${arch}).`,
      );
    }

    return {
      url: `${baseUrl}/${fileName}`,
      binaryName,
    };
  }

  async function installDeno(token = null) {
    let scratch;
    try {
      const version = await getDenoVersion(token);
      if (version) {
        log.info(`Deno ${version} is already installed.`);
        return;
      }

      const { url, binaryName } = getDenoDownloadInfo();
      log.info("Downloading Deno runtime from", url);
      scratch = await createScratch();
      const zipPath = path.join(scratch, "deno.zip");
      const extractPath = path.join(scratch, "bin");
      await fs.promises.mkdir(extractPath, { recursive: true });
      await downloadFile(url, zipPath, 0, 1, {
        ...TOOL_DOWNLOAD_OPTIONS,
        token,
      });

      await token?.verifyAsset?.(url, zipPath);
      await new Promise((resolve, reject) => {
        fs.createReadStream(zipPath)
          .pipe(unzipper.Extract({ path: extractPath }))
          .on("close", resolve)
          .on("error", reject);
      });

      const extractedBinary = findFileRecursive(extractPath, binaryName);
      if (!extractedBinary) {
        throw new Error("Deno binary not found after extraction.");
      }

      const targetDir = getToolsDir();
      await ensureToolsDir(targetDir);
      const targetPath = getDenoPath();
      fs.copyFileSync(extractedBinary, targetPath);
      if (process.platform !== "win32") {
        fs.chmodSync(targetPath, 0o755);
      }
      log.info("Deno runtime installed to", targetPath);
      ensureDenoCacheDir();

      const newVersion = await getDenoVersion();
      if (!newVersion) {
        throw new Error("Deno installed but version check failed.");
      }
    } catch (error) {
      log.error("Error in installDeno:", error);
      throw error;
    } finally {
      if (scratch)
        await fs.promises
          .rm(scratch, { recursive: true, force: true })
          .catch(() => {});
    }
  }

  /**
   * Получает версию ffmpeg.
   */
  async function getFfmpegVersion(token = null) {
    const ffmpegPath = getFfmpegPath();
    if (!fs.existsSync(ffmpegPath)) return null;
    return runProcess(ffmpegPath, ["-version"], { token });
  }

  /**
   * Устанавливает ffmpeg (для Windows и macOS).
   */
  async function installFfmpeg(token = null) {
    let scratch;
    try {
      const version = await getFfmpegVersion(token);
      const ffprobeTargetPath = getLocalFfprobePath();
      const hasLocalFfprobe = fs.existsSync(ffprobeTargetPath);
      if (version && hasLocalFfprobe) {
        log.info(
          `ffmpeg version ${version.split("\n")[0]} is already installed.`,
        );
        return;
      }
      if (version && !hasLocalFfprobe) {
        log.info(
          `ffmpeg version ${version.split("\n")[0]} is installed, but ffprobe is missing. Continuing installation...`,
        );
      } else {
        log.info("ffmpeg not found, starting installation...");
      }
      let ffmpegUrl, ffmpegZipPath, ffmpegExtractPath;
      if (process.platform === "win32") {
        ffmpegUrl =
          "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
        scratch = await createScratch();
        ffmpegZipPath = path.join(scratch, "ffmpeg.zip");
        ffmpegExtractPath = path.join(scratch, "bin");
        await downloadFile(ffmpegUrl, ffmpegZipPath, 0, 1, {
          ...TOOL_DOWNLOAD_OPTIONS,
          token,
        });
        log.info("ffmpeg downloaded successfully. Starting extraction...");
        await new Promise((resolve, reject) => {
          fs.createReadStream(ffmpegZipPath)
            .pipe(unzipper.Extract({ path: ffmpegExtractPath }))
            .on("close", resolve)
            .on("error", reject);
        });
        // Поиск бинарников после распаковки
        let foundBinPath = null;
        const subDirs = fs.readdirSync(ffmpegExtractPath);
        const ffmpegExecutable =
          process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
        const ffprobeExecutable =
          process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
        for (const dir of subDirs) {
          const potentialBin = path.join(ffmpegExtractPath, dir, "bin");
          if (
            fs.existsSync(path.join(potentialBin, ffmpegExecutable)) &&
            fs.existsSync(path.join(potentialBin, ffprobeExecutable))
          ) {
            foundBinPath = potentialBin;
            break;
          }
        }
        if (foundBinPath) {
          const dir = getToolsDir();
          const ffmpegPath = getFfmpegPath();
          const ffprobePath = getLocalFfprobePath();
          await ensureToolsDir(dir);
          fs.copyFileSync(
            path.join(foundBinPath, ffmpegExecutable),
            ffmpegPath,
          );
          const ffprobeSource = path.join(foundBinPath, ffprobeExecutable);
          if (fs.existsSync(ffprobeSource)) {
            fs.copyFileSync(ffprobeSource, ffprobePath);
          } else {
            log.warn("ffprobe not found in archive, skipping copy.");
          }
          if (process.platform !== "win32") {
            fs.chmodSync(ffmpegPath, 0o755);
            if (fs.existsSync(ffprobePath)) {
              fs.chmodSync(ffprobePath, 0o755);
            }
          }
          log.info("ffmpeg installed successfully.");
        } else {
          throw new Error("Failed to locate ffmpeg binaries after extraction.");
        }
        // На всякий случай, выставим права на бинарники ещё раз (даже если копировали вручную или ffmpeg уже был)
        if (process.platform !== "win32") {
          try {
            const ffmpegPath = getFfmpegPath();
            const ffprobePath = getFfprobePath();
            await fs.promises.chmod(ffmpegPath, 0o755);
            if (fs.existsSync(ffprobePath)) {
              await fs.promises.chmod(ffprobePath, 0o755);
            }
          } catch (_err) {
            log.error("chmod failed:", _err);
          }
        }
      } else if (process.platform === "darwin") {
        const dir = getToolsDir();
        const ffmpegPath = getFfmpegPath();
        const ffprobePath = getLocalFfprobePath();
        await ensureToolsDir(dir);
        const isArm64 = process.arch === "arm64";

        async function extractSingleBinary(
          zipPath,
          targetPath,
          binaryName,
          tmpDir,
        ) {
          const extractTo = path.join(tmpDir, binaryName);
          await fs.promises.mkdir(extractTo, { recursive: true });
          await new Promise((resolve, reject) => {
            fs.createReadStream(zipPath)
              .pipe(unzipper.Extract({ path: extractTo }))
              .on("close", resolve)
              .on("error", reject);
          });
          const extractedBinary = path.join(extractTo, binaryName);
          if (!fs.existsSync(extractedBinary)) {
            throw new Error(
              `Binary ${binaryName} not found in archive ${zipPath}`,
            );
          }
          fs.copyFileSync(extractedBinary, targetPath);
          fs.chmodSync(targetPath, 0o755);
        }

        const installFromZipUrls = async ({
          ffmpegZipUrl,
          ffprobeZipUrl,
          sourceLabel,
        }) => {
          const tmpDir = await createScratch();
          const ffmpegZipPath = path.join(tmpDir, "ffmpeg.zip");
          const ffprobeZipPath = path.join(tmpDir, "ffprobe.zip");
          await fs.promises.mkdir(tmpDir, { recursive: true });

          try {
            if (!version) {
              log.info(`[ffmpeg] Downloading ffmpeg from ${sourceLabel}…`);
              await downloadFile(ffmpegZipUrl, ffmpegZipPath, 0, 1, {
                ...TOOL_DOWNLOAD_OPTIONS,
                token,
              });
              await extractSingleBinary(
                ffmpegZipPath,
                ffmpegPath,
                "ffmpeg",
                tmpDir,
              );
              log.info(`[ffmpeg] ffmpeg installed from ${sourceLabel}`);
            }

            if (!hasLocalFfprobe) {
              log.info(`[ffmpeg] Downloading ffprobe from ${sourceLabel}…`);
              await downloadFile(ffprobeZipUrl, ffprobeZipPath, 0, 1, {
                ...TOOL_DOWNLOAD_OPTIONS,
                token,
              });
              await extractSingleBinary(
                ffprobeZipPath,
                ffprobePath,
                "ffprobe",
                tmpDir,
              );
              log.info(`[ffmpeg] ffprobe installed from ${sourceLabel}`);
            }
          } finally {
            try {
              await fs.promises.rm(tmpDir, { recursive: true, force: true });
            } catch {}
          }
        };

        if (isArm64) {
          try {
            await installFromZipUrls({
              ffmpegZipUrl: "https://www.osxexperts.net/ffmpeg80arm.zip",
              ffprobeZipUrl: "https://www.osxexperts.net/ffprobe80arm.zip",
              sourceLabel: "osxexperts.net",
            });
            return;
          } catch (err) {
            log.warn(
              `osxexperts installation failed (${err.message}). Falling back to previous strategy…`,
            );
          }
        }

        const downloadReleaseList = async () => {
          const endpoint =
            "https://evermeet.cx/ffmpeg/info/ffmpeg.json?t=" + Date.now();
          return fetchJson(endpoint, { timeout: 10000 });
        };

        const installFromEvermeet = async () => {
          const releases = await downloadReleaseList();
          if (!releases || !releases.length) {
            throw new Error("No releases returned from evermeet");
          }
          const archKey = process.arch === "arm64" ? "arm64" : "x86_64";
          const latest = releases[0];
          const version = latest?.version || "latest";
          const ffmpegUrl = `https://evermeet.cx/ffmpeg/ffmpeg-${archKey}-${version}.zip`;
          const ffprobeUrl = `https://evermeet.cx/ffmpeg/ffprobe-${archKey}-${version}.zip`;
          const tmpDir = await createScratch();
          const ffmpegZipPath = path.join(tmpDir, "ffmpeg.zip");
          const ffprobeZipPath = path.join(tmpDir, "ffprobe.zip");
          await fs.promises.mkdir(tmpDir, { recursive: true });

          try {
            if (!version) {
              log.info(
                `[ffmpeg] Downloading macOS build ${version} (${archKey}) from evermeet.cx…`,
              );
              await downloadFile(ffmpegUrl, ffmpegZipPath, 0, 1, {
                ...TOOL_DOWNLOAD_OPTIONS,
                token,
              });
              await extractSingleBinary(
                ffmpegZipPath,
                ffmpegPath,
                "ffmpeg",
                tmpDir,
              );
              log.info("[ffmpeg] ffmpeg installed from evermeet.cx");
            }
          } catch (err) {
            throw new Error(`Failed to install ffmpeg from evermeet: ${err}`);
          }

          try {
            if (!hasLocalFfprobe) {
              await downloadFile(ffprobeUrl, ffprobeZipPath, 0, 1, {
                ...TOOL_DOWNLOAD_OPTIONS,
                token,
              });
              await extractSingleBinary(
                ffprobeZipPath,
                ffprobePath,
                "ffprobe",
                tmpDir,
              );
              log.info("[ffmpeg] ffprobe installed from evermeet.cx");
            }
          } catch (err) {
            log.warn(
              `Failed to install ffprobe from evermeet (optional): ${err.message}`,
            );
          } finally {
            try {
              await fs.promises.rm(tmpDir, { recursive: true, force: true });
            } catch {}
          }
        };

        try {
          await installFromEvermeet();
          return;
        } catch (err) {
          log.warn(
            `evermeet installation failed (${err.message}). Falling back to GitHub binary…`,
          );
        }

        ffmpegUrl = isArm64
          ? "https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-darwin-arm64"
          : "https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-darwin-x64";

        if (!version) {
          try {
            await downloadFile(ffmpegUrl, ffmpegPath, 0, 1, {
              ...TOOL_DOWNLOAD_OPTIONS,
              token,
            });
            fs.chmodSync(ffmpegPath, 0o755);
            log.info(
              "ffmpeg binary downloaded and chmod applied (macOS fallback).",
            );
          } catch (_err) {
            log.warn(
              "Failed to download ffmpeg. Trying fallback from Homebrew...",
            );
            const brewPath = "/opt/homebrew/bin/ffmpeg";
            if (fs.existsSync(brewPath)) {
              fs.copyFileSync(brewPath, ffmpegPath);
              fs.chmodSync(ffmpegPath, 0o755);
              log.info("ffmpeg copied from Homebrew path.");
            } else {
              throw new Error(
                "Failed to download ffmpeg and no fallback found.",
              );
            }
          }
        }
        // Попытка скопировать ffprobe из Homebrew, если он там есть
        const ffprobeBrewPath = "/opt/homebrew/bin/ffprobe";
        if (!hasLocalFfprobe && fs.existsSync(ffprobeBrewPath)) {
          fs.copyFileSync(ffprobeBrewPath, ffprobePath);
          fs.chmodSync(ffprobePath, 0o755);
          log.info("ffprobe copied from Homebrew path.");
        } else if (!hasLocalFfprobe) {
          log.warn(
            "ffprobe не установлен автоматически. Установите его вручную или используйте 'brew install ffmpeg'.",
          );
        }
        return;
      } else if (process.platform === "linux") {
        throw new Error(
          "Please install ffmpeg via your package manager (apt, yum, etc.)",
        );
      } else {
        throw new Error("Unsupported platform for ffmpeg installation.");
      }
      // --- LOGGING FFPROBE STATE ---
      const ffprobePath = getLocalFfprobePath();
      if (fs.existsSync(ffprobePath)) {
        log.info("[ffprobe] successfully installed to:", ffprobePath);
      } else {
        log.warn("[ffprobe] not found after install.");
      }
      return;
    } catch (error) {
      const classified = classifyYtDlpErrorMessage(error?.message || error);
      if (classified) {
        throw new Error(`${classified.code}: ${classified.detail}`);
      }
      log.error("Error in installFfmpeg:", error);
      throw error;
    } finally {
      if (scratch)
        await fs.promises
          .rm(scratch, { recursive: true, force: true })
          .catch(() => {});
    }
  }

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

  function getVideoInfoCacheTtl(data) {
    return data?.is_live ? VIDEO_INFO_LIVE_CACHE_TTL : VIDEO_INFO_CACHE_TTL;
  }

  function getPersistentPreviewCachePath() {
    const baseDir =
      typeof app?.getPath === "function"
        ? app.getPath("userData")
        : os.tmpdir();
    return path.join(baseDir, VIDEO_PREVIEW_PERSISTENT_CACHE_FILE);
  }

  function getYtDlpCacheSignature() {
    try {
      const ytDlpPath = resolveRuntimeToolPath("yt-dlp");
      const stats = fs.existsSync(ytDlpPath) ? fs.statSync(ytDlpPath) : null;
      return stats
        ? `${ytDlpPath}:${stats.mtimeMs}:${stats.size}`
        : `${ytDlpPath}:missing`;
    } catch {
      return "unknown";
    }
  }

  function readPersistentPreviewCache() {
    try {
      const cachePath = getPersistentPreviewCachePath();
      if (!fs.existsSync(cachePath)) return { entries: {} };
      const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      return parsed && typeof parsed === "object" && parsed.entries
        ? parsed
        : { entries: {} };
    } catch (error) {
      log.warn("[download] Failed to read preview metadata cache:", error);
      return { entries: {} };
    }
  }

  function writePersistentPreviewCache(cache) {
    try {
      const cachePath = getPersistentPreviewCachePath();
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), "utf8");
    } catch (error) {
      log.warn("[download] Failed to write preview metadata cache:", error);
    }
  }

  function pickPreviewThumbnails(thumbnails) {
    if (!Array.isArray(thumbnails)) return [];
    return thumbnails
      .filter((item) => item?.url)
      .slice(0, 6)
      .map((item) => ({
        url: item.url,
        width: Number(item.width) || null,
        height: Number(item.height) || null,
      }));
  }

  function pickPreviewFormats(formats) {
    if (!Array.isArray(formats)) return [];
    return formats
      .filter((format) => format?.url)
      .map((format) => ({
        url: format.url,
        ext: format.ext || "",
        protocol: format.protocol || "",
        vcodec: format.vcodec || "",
        acodec: format.acodec || "",
        width: Number(format.width) || null,
        height: Number(format.height) || null,
        fps: Number(format.fps) || null,
        tbr: Number(format.tbr) || null,
        vbr: Number(format.vbr) || null,
        abr: Number(format.abr) || null,
        filesize_approx: Number(format.filesize_approx) || null,
        format_id: format.format_id || "",
        format_note: format.format_note || "",
        resolution: format.resolution || "",
        video_ext: format.video_ext || "",
        container: format.container || "",
        mime_type: format.mime_type || "",
        manifest_url: format.manifest_url || "",
        fragment_base_url: format.fragment_base_url || "",
      }));
  }

  function toPersistentPreviewMetadata(info) {
    if (!info?.title || info?.is_live || info?.live_status) return null;
    const playlistCount =
      Number(info.playlistCount) ||
      (Array.isArray(info.entries) ? info.entries.length : 0) ||
      0;
    const playlistDuration = Number(info.playlistDuration) || 0;
    return {
      success: true,
      title: info.title || info.name || "",
      thumbnail: info.thumbnail || "",
      thumbnails: pickPreviewThumbnails(info.thumbnails),
      duration: Number(info.duration) || 0,
      playlistCount,
      playlistDuration,
      webpage_url: info.webpage_url || "",
      original_url: info.original_url || "",
      channel: info.channel || "",
      uploader: info.uploader || "",
    };
  }

  function getPersistentPreviewMetadata(cacheKey) {
    const cache = readPersistentPreviewCache();
    const entry = cache.entries?.[cacheKey];
    if (!entry) return null;
    const signature = getYtDlpCacheSignature();
    const isExpired =
      Date.now() - Number(entry.timestamp || 0) >
      VIDEO_PREVIEW_PERSISTENT_CACHE_TTL;
    if (entry.ytDlpSignature !== signature || isExpired) {
      delete cache.entries[cacheKey];
      writePersistentPreviewCache(cache);
      return null;
    }
    return entry.data || null;
  }

  function setPersistentPreviewMetadata(cacheKey, info) {
    const data = toPersistentPreviewMetadata(info);
    if (!data) return;
    const cache = readPersistentPreviewCache();
    const entries = cache.entries || {};
    entries[cacheKey] = {
      timestamp: Date.now(),
      ytDlpSignature: getYtDlpCacheSignature(),
      data,
    };
    const keys = Object.keys(entries).sort(
      (a, b) =>
        Number(entries[a]?.timestamp || 0) - Number(entries[b]?.timestamp || 0),
    );
    while (keys.length > VIDEO_PREVIEW_PERSISTENT_CACHE_MAX) {
      const oldest = keys.shift();
      if (oldest) delete entries[oldest];
    }
    writePersistentPreviewCache({ version: 1, entries });
  }

  function stripPreviewOnlyInfo(info) {
    if (!info || typeof info !== "object") return info;
    const clone = { ...info };
    clone.previewFormats = pickPreviewFormats(info.formats);
    delete clone.formats;
    if (Array.isArray(clone.entries)) {
      clone.entries = clone.entries.map((entry) => {
        if (!entry || typeof entry !== "object") return entry;
        const entryClone = { ...entry };
        entryClone.previewFormats = pickPreviewFormats(entry.formats);
        delete entryClone.formats;
        return entryClone;
      });
    }
    return clone;
  }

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
    if (cachedYtDlpBinary?.path && fs.existsSync(cachedYtDlpBinary.path)) {
      try {
        const stats = fs.statSync(cachedYtDlpBinary.path);
        if (
          stats.mtimeMs === cachedYtDlpBinary.mtimeMs &&
          stats.size === cachedYtDlpBinary.size
        ) {
          return {
            path: cachedYtDlpBinary.path,
            source: cachedYtDlpBinary.source,
          };
        }
      } catch {
        cachedYtDlpBinary = null;
      }
    } else {
      cachedYtDlpBinary = null;
    }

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
        await runProcess(candidatePath, ["--version"], {
          env: getYtDlpSpawnOptionsForBinary(candidatePath).env,
        });
        const stats = fs.statSync(candidatePath);
        cachedYtDlpBinary = {
          path: candidatePath,
          source: candidate.source,
          mtimeMs: stats.mtimeMs,
          size: stats.size,
        };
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
                output += data.toString();
              });
              processStore.getVideoInfo.stderr.on("data", (data) => {
                const text = data?.toString?.() || "";
                stderrOutput += text;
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
            output += data.toString();
          });
          processStore.getVideoInfo.stderr.on("data", (data) => {
            const text = data?.toString?.() || "";
            stderrOutput += text;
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
            proc.stdout.on("data", (data) => {
              if (isCancelled(token)) {
                proc.kill("SIGTERM");
                return;
              }
              data
                .toString()
                .split("\n")
                .forEach((line) => {
                  const progress = parseDownloadProgress(line);
                  if (progress) progressCallback(progress.progress, progress);
                });
            });
            proc.stderr.on("data", (data) => {
              const text = data?.toString?.() || "";
              stderrOutput += text;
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

    return runWithRetries();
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
        stderrOutput += text;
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
        stderrOutput += text;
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

  function buildResumeKey(parts = []) {
    const payload = parts.map((v) => String(v || "")).join("|");
    return crypto.createHash("sha1").update(payload).digest("hex").slice(0, 12);
  }

  function getResumeStateDir(downloadPath) {
    const dir = path.join(downloadPath, ".thunderload-resume");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  function getResumeStatePath(downloadPath, key) {
    return path.join(getResumeStateDir(downloadPath), `${key}.json`);
  }

  function writeResumeState(downloadPath, key, payload = {}) {
    try {
      const filePath = getResumeStatePath(downloadPath, key);
      const data = {
        key,
        updatedAt: Date.now(),
        ...payload,
      };
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
      log.warn("Failed to write resume state:", err.message);
    }
  }

  function clearResumeState(downloadPath, key) {
    try {
      const filePath = getResumeStatePath(downloadPath, key);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (err) {
      log.warn("Failed to clear resume state:", err.message);
    }
  }

  function hasResumeArtifacts(tempPath, downloadPath, key) {
    try {
      const statePath = getResumeStatePath(downloadPath, key);
      return (
        fs.existsSync(statePath) ||
        fs.existsSync(`${tempPath}.part`) ||
        fs.existsSync(`${tempPath}.ytdl`)
      );
    } catch {
      return false;
    }
  }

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
          await convertSubtitleToSrt(producedPath, finalSubtitlePath, {
            token,
            processKey: "videoDownload",
            diagnosticContext: {
              ...subtitleDiagnostics,
              stage: "subtitle-conversion",
              inputPath: producedPath,
              outputPath: finalSubtitlePath,
            },
          });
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
        if (url.includes("twitch.tv")) {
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
          const audioExtension = String(audioExt || "m4a").toLowerCase(); // audioExt, полученный из selectFormatsByQuality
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
              String(audioFormat),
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
              await convertAudioToMp3(tempSourceAudioPath, tempAudioPath, {
                token,
                processKey: "audioDownload",
              });
            }
          } catch (err) {
            if (fs.existsSync(tempAudioPath)) {
              try {
                await fs.promises.unlink(tempAudioPath);
              } catch {}
            }
            if (shouldExtractMp3 && fs.existsSync(tempSourceAudioPath)) {
              try {
                await fs.promises.unlink(tempSourceAudioPath);
              } catch {}
            }
            throw err;
          }
          const resolvedAudioPath = safeMoveFile(tempAudioPath, finalAudioPath);
          if (shouldExtractMp3 && fs.existsSync(tempSourceAudioPath)) {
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
        log.info("[download] Spawning yt-dlp for combined download", {
          format: `${videoFormat}+${audioFormat}`,
          tempOutput: tempMergedOutput,
          finalOutput: finalMergedOutput,
          url,
          resume: hasResumeArtifacts(tempMergedOutput, downloadPath, resumeKey),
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
              extraArgs: ["--no-playlist", "--merge-output-format", mergedExt],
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
      cachedYtDlpBinary = null;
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
