const fs = require("node:fs");
const probes = new Map();
function identity(file) {
  const s = fs.statSync(file);
  return [file, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join("|");
}
function invalidate(id) {
  probes.delete(id);
}
function cached(id, file) {
  try {
    const entry = probes.get(id);
    if (entry?.identity === identity(file)) return entry.promise;
  } catch {}
  return null;
}
function probe(id, file, work) {
  const existing = cached(id, file);
  if (existing) return existing;
  let key;
  try {
    key = identity(file);
  } catch {
    return work();
  }
  const entry = { identity: key };
  entry.promise = Promise.resolve()
    .then(work)
    .then((value) => {
      if (!value) throw Error("launch-failed");
      return value;
    })
    .catch((error) => {
      if (probes.get(id) === entry) invalidate(id);
      throw error;
    });
  probes.set(id, entry);
  return entry.promise;
}
module.exports = { cached, probe, invalidate };
