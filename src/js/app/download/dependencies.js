const fs = require("fs"),
  path = require("path"),
  log = require("electron-log");
const { execFileSync } = require("child_process");
const https = require("https");
const unzipper = require("unzipper");
const { createScratch } = require("../dependencyStorage");
function createDependencies({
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
}) {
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

  return { installYtDlp, installDeno, installFfmpeg, runProcess };
}
module.exports = { createDependencies };
