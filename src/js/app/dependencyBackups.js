const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");

async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

// Only accept siblings of the current managed executables, never renderer paths.
function previousCopy(store, id, targets) {
  const saved = store?.get?.(`tools.previous.${id}`);
  if (!saved?.version || saved.files?.length !== targets.length) return null;
  for (const [index, target] of targets.entries()) {
    const file = saved.files[index]?.path;
    if (
      typeof file !== "string" ||
      !file.startsWith(target + ".backup-") ||
      !/^\d+-\d+$/.test(file.slice(target.length + 8)) ||
      path.dirname(file) !== path.dirname(target)
    )
      return null;
    try {
      if (!fs.lstatSync(file).isFile()) return null;
    } catch {
      return null;
    }
  }
  return saved;
}

async function restoreCopy(saved, targets) {
  for (const [index, target] of targets.entries()) {
    const file = saved.files[index];
    await fs.promises.copyFile(file.path, target, fs.constants.COPYFILE_EXCL);
    if ((await checksum(target)) !== file.hash)
      throw new Error("Backup checksum mismatch");
  }
}

async function saveCopy(store, id, version, backups, previous) {
  const files = [];
  for (const { backupPath } of backups) {
    files.push({ path: backupPath, hash: await checksum(backupPath) });
  }
  store.set(`tools.previous.${id}`, { version, files });
  for (const file of previous?.files || []) {
    await fs.promises.unlink(file.path).catch(() => {});
  }
}

module.exports = { previousCopy, restoreCopy, saveCopy };
