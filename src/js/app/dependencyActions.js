const { previousCopy, restoreCopy, saveCopy } = require("./dependencyBackups");
const { isNewer } = require("./dependencyVersions");
const { randomBytes } = require("crypto");
const fs = require("fs");
const path = require("path");

const { getEffectiveToolsDir, getExecName } = require("./toolsPaths");

const DEPENDENCY_IDS = Object.freeze(["ytDlp", "ffmpeg", "deno"]);
const DEPENDENCY_ACTIONS = Object.freeze([
  "install",
  "update",
  "reinstall",
  "rollback",
]);

const TOOL_NAMES = Object.freeze({
  ytDlp: "yt-dlp",
  ffmpeg: "ffmpeg",
  deno: "deno",
});

function normalizeDependencyActionPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const id = String(payload.id || "");
  const action = String(payload.action || "");
  if (!DEPENDENCY_IDS.includes(id) || !DEPENDENCY_ACTIONS.includes(action)) {
    return null;
  }
  return { id, action };
}

function getDependencyPaths(id, store) {
  const toolsDir = getEffectiveToolsDir(store);
  const executable = path.join(toolsDir, getExecName(TOOL_NAMES[id]));
  if (id !== "ffmpeg") return [executable];
  return [
    executable,
    path.join(
      toolsDir,
      process.platform === "win32" ? "ffprobe.exe" : "ffprobe",
    ),
  ];
}

function readToolVersion(versions, id) {
  const value = versions?.[id]?.version;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isVerifiedTarget(versions, id, targetPath) {
  const installed = versions?.[id];
  if (
    !installed?.ok ||
    typeof installed.path !== "string" ||
    !readToolVersion(versions, id)
  ) {
    return false;
  }
  return path.resolve(installed.path) === path.resolve(targetPath);
}

function createDependencyActions({
  store,
  installYtDlp,
  installFfmpeg,
  installDeno,
  getToolsVersions,
  log = console,
  createDownloadToken,
  stopDownload,
  onProgress,
  verifyAsset,
}) {
  const installers = {
    ytDlp: installYtDlp,
    ffmpeg: installFfmpeg,
    deno: installDeno,
  };
  const inFlight = new Map();
  const tokens = new Map();

  const runInstaller = async (id, targetPaths, token) => {
    if (id === "ytDlp") {
      const targetPath = targetPaths[0];
      const temporaryPath = `${targetPath}.install-${Date.now()}`;
      try {
        await installYtDlp({ targetPath: temporaryPath, token });
        await fs.promises.rename(temporaryPath, targetPath);
      } finally {
        await fs.promises.unlink(temporaryPath).catch(() => {});
      }
      return;
    }
    await installers[id](token);
  };

  const execute = async ({ id, action }) => {
    const token = createDownloadToken?.();
    if (token) {
      tokens.set(id, token);
      token.verifyAsset = verifyAsset;
      token.onToolProgress = (data) => onProgress?.({ id, ...data });
    }
    const targetPaths = getDependencyPaths(id, store);
    const existingPaths = targetPaths.filter((targetPath) =>
      fs.existsSync(targetPath),
    );

    const verified = (versions) =>
      isVerifiedTarget(versions, id, targetPaths[0]) &&
      (id !== "ffmpeg" ||
        isVerifiedTarget(versions, "ffprobe", targetPaths[1]));

    const ids = id === "ffmpeg" ? ["ffmpeg", "ffprobe"] : [id];
    const before =
      action === "update" ||
      (existingPaths.length && (store?.set || action === "install"))
        ? await getToolsVersions(store, ids)
        : null;
    if (action === "install" && before) {
      const versions = before;
      if (
        versions[id]?.ok &&
        readToolVersion(versions, id) &&
        (id !== "ffmpeg" ||
          (versions.ffprobe?.ok && readToolVersion(versions, "ffprobe")))
      ) {
        return {
          success: true,
          toolId: id,
          version: readToolVersion(versions, id),
        };
      }
    }

    const previous = previousCopy(store, id, targetPaths);
    if (action === "rollback" && !previous)
      return { success: false, toolId: id, error: "No previous version" };
    const keep =
      store?.set &&
      before &&
      verified(before) &&
      existingPaths.every((file) => fs.lstatSync(file).isFile());
    const backups = [];
    const backupId = randomBytes(16).toString("hex");
    try {
      for (const targetPath of existingPaths) {
        const backupPath = `${targetPath}.backup-${backupId}-${backups.length}`;
        await fs.promises.rename(targetPath, backupPath);
        backups.push({ targetPath, backupPath });
      }

      if (token?.cancelled) throw new Error("Cancelled");
      if (action === "rollback") {
        token?.onToolProgress({ phase: "rollback" });
        await restoreCopy(previous, targetPaths);
      } else await runInstaller(id, targetPaths, token);
      if (token?.cancelled) throw new Error("Cancelled");
      token?.onToolProgress({ phase: "verify" });
      const versions = await getToolsVersions(store, ids);
      if (token?.cancelled) throw new Error("Cancelled");
      if (
        !verified(versions) ||
        (action === "rollback" &&
          readToolVersion(versions, id) !== previous.version)
      ) {
        throw new Error(`${TOOL_NAMES[id]} version verification failed`);
      }

      if (
        action === "update" &&
        before?.[id]?.ok &&
        !isNewer(id, readToolVersion(before, id), readToolVersion(versions, id))
      ) {
        throw Object.assign(new Error("No newer version installed"), {
          code: "notNewer",
        });
      }
      if (
        keep &&
        (action === "rollback" ||
          readToolVersion(before, id) !== readToolVersion(versions, id))
      ) {
        await saveCopy(
          store,
          id,
          readToolVersion(before, id),
          backups,
          previous,
        );
      } else
        await Promise.all(
          backups.map(({ backupPath }) =>
            fs.promises.unlink(backupPath).catch(() => {}),
          ),
        );
      return {
        success: true,
        toolId: id,
        version: readToolVersion(versions, id),
      };
    } catch (error) {
      token?.onToolProgress({ phase: "rollback" });
      await Promise.all(
        targetPaths
          .filter(
            (targetPath) =>
              !existingPaths.includes(targetPath) ||
              backups.some((entry) => entry.targetPath === targetPath),
          )
          .map((targetPath) => fs.promises.unlink(targetPath).catch(() => {})),
      );
      let restoreFailed = false;
      for (const { targetPath, backupPath } of backups.reverse()) {
        try {
          await fs.promises.rename(backupPath, targetPath);
        } catch (restoreError) {
          restoreFailed = true;
          log.error?.(
            "[dependencyActions] restore failed",
            backupPath,
            restoreError,
          );
        }
      }
      log.error?.(`[dependencyActions] ${action} ${id} failed`);
      return {
        success: false,
        toolId: id,
        cancelled: !restoreFailed && !!token?.cancelled,
        code: restoreFailed ? "restoreFailed" : error.code,
        error: error?.message || String(error),
      };
    }
  };

  const run = async (payload) => {
    const normalized = normalizeDependencyActionPayload(payload);
    if (!normalized) {
      return { success: false, error: "Invalid dependency action payload" };
    }
    if (
      normalized.id === "ffmpeg" &&
      normalized.action === "update" &&
      process.platform === "darwin"
    ) {
      return {
        success: false,
        toolId: "ffmpeg",
        error: "ffmpeg update is unavailable on macOS; use reinstall",
      };
    }
    const key = normalized.id;
    if (store?.get?.("tools.sources." + key) === "system") {
      return {
        success: false,
        toolId: key,
        error: "System components are managed externally",
      };
    }
    if (inFlight.has(key)) return inFlight.get(key);
    const operation = execute(normalized)
      .catch((error) => ({ success: false, toolId: key, error: error.message }))
      .finally(() => {
        inFlight.delete(key);
        tokens.delete(key);
      });
    inFlight.set(key, operation);
    return operation;
  };

  async function cancel(id) {
    const token = tokens.get(id);
    if (!token || !stopDownload) return { success: false };
    await stopDownload(token);
    return { success: true };
  }
  function previousVersion(id) {
    if (!DEPENDENCY_IDS.includes(id)) return null;
    return (
      previousCopy(store, id, getDependencyPaths(id, store))?.version || null
    );
  }
  return { run, cancel, previousVersion, busy: () => inFlight.size > 0 };
}

module.exports = {
  DEPENDENCY_ACTIONS,
  DEPENDENCY_IDS,
  createDependencyActions,
  getDependencyPaths,
  normalizeDependencyActionPayload,
};
