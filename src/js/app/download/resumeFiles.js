const fs = require("fs"),
  path = require("path"),
  log = require("electron-log");
const crypto = require("crypto");
function createResumeFiles() {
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

  return {
    buildResumeKey,
    writeResumeState,
    clearResumeState,
    hasResumeArtifacts,
  };
}
module.exports = { createResumeFiles };
