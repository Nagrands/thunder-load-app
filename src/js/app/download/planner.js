const os = require("node:os");
const fs = require("node:fs");
const maxima = { metadata: 8, download: 6, ffmpeg: 4 };
function limits(input = {}) {
  return Object.fromEntries(
    Object.entries(maxima).map(([k, max]) => [
      k,
      Math.min(max, Math.max(0, Math.floor(+input?.[k] || 0))),
    ]),
  );
}
function targets({ cpu, free, cores, speed, processing }, caps) {
  const busy = cpu > 0.85 || free < 0.12;
  const base = {
    metadata: busy ? 1 : processing ? 2 : 4,
    download:
      free < 0.12 || (speed > 0 && speed < 300000)
        ? 1
        : busy || processing
          ? 2
          : 4,
    ffmpeg: busy || cores < 8 ? 1 : 2,
  };
  return Object.fromEntries(
    Object.entries(base).map(([key, v]) => [
      key,
      Math.min(caps[key] || Infinity, v),
    ]),
  );
}
function ticks() {
  return os
    .cpus()
    .reduce(
      ([idle, total], c) => [
        idle + c.times.idle,
        total + Object.values(c.times).reduce((a, b) => a + b, 0),
      ],
      [0, 0],
    );
}
function createPlanner(store) {
  let caps = limits(store.get("schedulerLimits")),
    previous = ticks(),
    current = { metadata: 2, download: 2, ffmpeg: 1 };
  const active = { download: 0, ffmpeg: 0 },
    waiting = [],
    reservations = new Map();
  for (const k of Object.keys(current))
    current[k] = Math.min(current[k], caps[k] || Infinity);
  function sample(speed = 0) {
    const now = ticks();
    const goal = targets(
      {
        speed,
        processing: active.ffmpeg,
        cores: os.availableParallelism(),
        free: os.freemem() / os.totalmem(),
        cpu: 1 - (now[0] - previous[0]) / Math.max(1, now[1] - previous[1]),
      },
      caps,
    );
    previous = now;
    for (const k of Object.keys(current))
      current[k] = Math.min(
        caps[k] || Infinity,
        current[k] + Math.sign(goal[k] - current[k]),
      );
    pump();
  }
  function pump() {
    for (const w of [...waiting]) {
      if (!w.token.cancelled && active[w.kind] >= current[w.kind]) continue;
      waiting.splice(waiting.indexOf(w), 1);
      if (w.token.cancelled) {
        w.reject(Error("Download cancelled"));
        continue;
      }
      active[w.kind]++;
      w.token.phase = w.kind;
      Promise.resolve()
        .then(() => {
          if (w.token.cancelled) throw Error("Download cancelled");
          return w.work();
        })
        .finally(() => {
          active[w.kind]--;
          w.token.phase = null;
          pump();
        })
        .then(w.resolve, w.reject);
    }
  }
  function reserve(id, dir, info, formats, existing = 0) {
    const stat = fs.statSync(dir),
      space = fs.statfsSync(dir);
    let needed = 0;
    for (const key of [formats.videoFormat, formats.audioFormat].filter(
      Boolean,
    )) {
      const f = info.formats?.find((x) => String(x.format_id) === String(key));
      needed +=
        Number(
          f?.filesize || f?.filesize_approx || f?.tbr * info.duration * 125,
        ) || 0;
    }
    const factor =
      (formats.audioFormat && formats.videoFormat) || formats.audioExt === "mp3"
        ? 2
        : 1;
    let bytes = Math.max(0, needed * factor - existing);
    for (const [other, r] of reservations)
      if (other !== id && r.dev === stat.dev) bytes += r.bytes;
    if (space.bavail * space.bsize < bytes + 64 * 1024 ** 2)
      throw Error("ENOSPC");
    reservations.set(id, {
      dev: stat.dev,
      bytes: Math.max(0, needed * factor - existing),
    });
  }
  return {
    sample,
    current,
    get caps() {
      return caps;
    },
    configure(value) {
      caps = limits(value);
      store.set("schedulerLimits", caps);
      sample();
    },
    reserve,
    release: (id) => reservations.delete(id),
    pump,
    slot: (kind, token, work) =>
      new Promise((resolve, reject) => {
        waiting.push({ kind, token, work, resolve, reject });
        pump();
      }),
  };
}
module.exports = { createPlanner, targets, limits };
