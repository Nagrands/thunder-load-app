const fs = require("fs");
const path = require("path");
const { getDefaultToolsDir, getEffectiveToolsDir } = require("./toolsPaths");
const { previousCopy } = require("./dependencyBackups");
const { DEPENDENCY_IDS, getDependencyPaths } = require("./dependencyActions");

const DAY = 86400000;

async function scratchRoot() {
  const root = path.join(getDefaultToolsDir(), ".install-cache");
  await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await fs.promises.lstat(root)).isDirectory())
    throw new Error("Invalid installer cache");
  return root;
}

async function createScratch() {
  return fs.promises.mkdtemp(path.join(await scratchRoot(), "job-"));
}

async function treeSize(file) {
  const stat = await fs.promises.lstat(file);
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  let bytes = 0;
  for (const item of await fs.promises.readdir(file))
    bytes += await treeSize(path.join(file, item));
  return bytes;
}

// Do not scan the system temp folder or follow symlinks. Live tasks also
// hold the runtime's dependency guard for the entire installation.
async function expiredScratch(clean = false) {
  const root = await scratchRoot();
  let bytes = 0;
  for (const name of await fs.promises.readdir(root)) {
    if (!/^job-[a-zA-Z0-9]{6}$/.test(name)) continue;
    const dir = path.join(root, name);
    const stat = await fs.promises.lstat(dir);
    if (!stat.isDirectory() || Date.now() - stat.mtimeMs < DAY) continue;
    bytes += await treeSize(dir);
    if (clean) await fs.promises.rm(dir, { recursive: true, force: true });
  }
  return bytes;
}

async function freeSpace(dir) {
  const stat = await fs.promises.statfs(dir);
  return stat.bavail * stat.bsize;
}

async function measureStorage(store) {
  const dir = getEffectiveToolsDir(store);
  let writable = false;
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.access(dir, fs.constants.W_OK);
    writable = true;
  } catch {}
  let installed = 0,
    backups = 0;
  for (const id of DEPENDENCY_IDS) {
    const targets = getDependencyPaths(id, store);
    for (const file of targets) {
      const stat = await fs.promises.lstat(file).catch(() => null);
      if (stat?.isFile()) installed += stat.size;
    }
    const previous = previousCopy(store, id, targets);
    for (const file of previous?.files || [])
      backups += (await fs.promises.lstat(file.path)).size;
  }
  return {
    success: true,
    installed,
    backups,
    writable,
    platform: process.platform,
    arch: process.arch,
    free: await freeSpace(dir).catch(() => null),
    temporary: await expiredScratch().catch(() => null),
  };
}

module.exports = { createScratch, expiredScratch, measureStorage };
