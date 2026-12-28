const fs = require("node:fs/promises");
const path = require("node:path");

// Keep paths in the main process. A renderer can only request a known job.
function createRecovery(store) {
  const read = () => {
    const records = store.get("downloadRecovery", []);
    return Array.isArray(records) ? records : [];
  };
  function save(jobId, record) {
    const records = read().filter((item) => item.jobId !== jobId);
    if (record) records.unshift({ ...record, jobId });
    store.set("downloadRecovery", records.slice(0, 202));
  }
  function lookup(jobId) {
    return read().find((item) => item.jobId === jobId);
  }
  async function hasPartial(jobId) {
    const record = lookup(jobId);
    if (!record?.target) return false;
    const { target, formats = {} } = record;
    const candidates = [target + ".part"];
    const { dir, name } = path.parse(target);
    if (formats.videoFormat && formats.audioFormat) {
      for (const [id, ext] of [
        [formats.videoFormat, formats.videoExt],
        [formats.audioFormat, formats.audioExt],
      ]) {
        if (id && ext && !/[\\/]/.test(id + ext))
          candidates.push(
            path.join(dir, name + ".f" + id + "." + ext + ".part"),
          );
      }
    }
    for (const file of candidates) {
      try {
        const stat = await fs.lstat(file);
        if (stat.isFile() && stat.size > 0) return true;
      } catch {
        /* Missing or inaccessible stream. */
      }
    }
    return false;
  }
  return { lookup, save, hasPartial };
}
module.exports = { createRecovery };

// Keep legacy originals intact until the new workspace is populated. Never follow links.
async function importLegacyParts(job) {
  const { root, work, legacyTarget, formats } = job;
  if (
    path.dirname(legacyTarget) !== root ||
    !/^((combined|direct|audio)_).+__[a-f0-9]{12}\.[a-z0-9]+$/i.test(
      path.basename(legacyTarget),
    )
  )
    return;
  const { name } = path.parse(legacyTarget);
  const copy = async (from, to) => {
    try {
      const stat = await fs.lstat(from);
      if (!stat.isFile() || stat.size === 0) return;
      await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
      return stat.size;
    } catch (e) {
      if (!["ENOENT", "EEXIST"].includes(e.code)) throw e;
    }
  };
  if (formats.videoFormat && formats.audioFormat) {
    for (const kind of ["video", "audio"]) {
      const id = formats[kind + "Format"],
        ext = formats[kind + "Ext"];
      if (!/^[a-z0-9_-]+$/i.test(id) || !/^[a-z0-9]+$/i.test(ext)) continue;
      const src = path.join(root, name + ".f" + id + "." + ext),
        dest = path.join(work, ".track-" + kind + "." + ext);
      const size = await copy(src, dest);
      if (size) job[kind] = { id, size };
      else await copy(src + ".part", dest + ".part");
    }
  } else {
    const dest = path.join(work, path.basename(legacyTarget));
    for (const suffix of [".part", ".ytdl"])
      await copy(legacyTarget + suffix, dest + suffix);
  }
}
module.exports.importLegacyParts = importLegacyParts;
