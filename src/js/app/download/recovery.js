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
