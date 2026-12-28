const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { runPipeline, cleanup } = require("./pipeline");
const { classifyDownloadError } = require("../notifications");
const log = require("electron-log");
const key = "mainDownloadQueue";
function retryDelay(error, attempt) {
  const message =
    String(error.message || error) + " " + (error.diagnosticOutput || "");
  const meta = classifyDownloadError(error);
  if (
    attempt >= 5 ||
    /private|copyright|unsupported url|HTTP Error 40[134]|captcha/i.test(
      message,
    )
  )
    return null;
  if (
    !/timeout|timed out|ECONN|EAI_AGAIN|ENOTFOUND|network|connection|HTTP (?:Error )?5\d\d|429|rate.limit|temporar|reset by peer|remote end closed/i.test(
      message + " " + meta.code,
    )
  )
    return null;
  const after = message.match(/retry-after:\s*([^\r\n]+)/i)?.[1];
  const wait = Number(after) * 1000 || Date.parse(after) - Date.now() || 0;
  return Math.max(
    [5000, 15000, 30000, 60000, 120000][attempt],
    wait,
    (meta.retryAfterMinutes || 0) * 60000,
  );
}
function createMainQueue(ctx) {
  const {
    store,
    engine,
    planner,
    dependencyAccess,
    send,
    online = () => true,
    pipeline = runPipeline,
  } = ctx;
  const active = new Map(),
    running = new Set();
  const state = store.get(key) || {
    jobs: [],
    paused: false,
    revision: 0,
    imported: false,
  };
  let stopped = false,
    repairing = null;
  let previousTray = "";
  const batches = require("./batches").createBatches({
    state,
    ctx,
    add,
    stop,
    commit,
    pump,
    online,
  });
  const view = () => ({
    batches: batches.view(),
    revision: state.revision,
    paused: state.paused,
    limits: planner.caps,
    current: planner.current,
    jobs: state.jobs
      .filter((j) => !j.cancelled)
      .map((j) => {
        const {
          fallback,
          jobId,
          url,
          title,
          quality,
          thumbnail,
          signature,
          progress,
          stage,
          errorCode,
          errorMessage,
          retryable,
          createdAt,
          metrics,
          waiting,
        } = j;
        return {
          fallback,
          jobId,
          id: jobId,
          url,
          title,
          quality,
          thumbnail,
          signature,
          progress,
          stage,
          errorCode,
          errorMessage,
          retryable,
          createdAt,
          ...metrics,
          waiting,
          status: j.failed
            ? "failed"
            : j.paused || (state.paused && !j.running)
              ? "paused"
              : j.running
                ? "running"
                : "pending",
        };
      }),
  });
  function commit() {
    batches.prune();
    state.revision++;
    store.set(key, state);
    send("queue-state", view());
    const tray = [active.size, state.jobs.length, state.paused].join(":");
    if (previousTray !== tray) {
      previousTray = tray;
      ctx.refresh?.();
    }
  }
  function add(item, legacy = false) {
    if (
      !item ||
      typeof item.url !== "string" ||
      !/^https?:\/\//i.test(item.url) ||
      !item.quality
    )
      return;
    const id = String(item.jobId || item.id || randomUUID());
    if (
      state.jobs.some(
        (j) =>
          j.jobId === id || (j.signature && j.signature === item.signature),
      )
    )
      return;
    const failed = item.status === "failed" && item.errorCode !== "INTERRUPTED";
    const job = {
      deferred: !!item.deferred && !legacy,
      jobId: id,
      url: item.url,
      quality: item.quality,
      signature: item.signature,
      title: item.title,
      thumbnail: item.thumbnail,
      historyId: randomUUID(),
      createdAt: item.createdAt || Date.now(),
      failed,
      errorCode: failed ? item.errorCode : "",
      errorMessage: failed ? item.errorMessage : "",
      retryable: item.retryable,
      interrupted: legacy && item.errorCode === "INTERRUPTED",
    };
    if (legacy) {
      const old = ctx.recovery?.lookup(id);
      if (
        old &&
        old.url === job.url &&
        JSON.stringify(old.quality) === JSON.stringify(job.quality)
      ) {
        job.root = old.downloadPath;
        if (old.target && old.formats) {
          job.formats = old.formats;
          job.title = old.title;
          job.legacyTarget = old.target;
        }
      }
    }
    state.jobs.push(job);
    return job;
  }
  function discard(job) {
    batches.finished(job);
    try {
      cleanup(job);
      if (ctx.recovery?.lookup(job.jobId)) ctx.recovery.save(job.jobId, null);
    } catch (e) {
      log.warn("Queue cleanup", e.message);
      return;
    }
    state.jobs = state.jobs.filter((x) => x !== job);
  }
  function stop(job, cancel) {
    if (cancel) job.cancelled = true;
    const token = active.get(job.jobId);
    if (token && (cancel || token.phase !== "ffmpeg")) {
      void engine.stopDownload(token).catch((e) => log.warn(e.message));
      planner.pump();
    }
    if (!token && cancel) discard(job);
  }
  function command(cmd = {}) {
    const job = state.jobs.find((j) => j.jobId === cmd.id);
    if (cmd.type?.startsWith("batch-")) {
      batches.command(cmd);
      if (cmd.type !== "batch-add") commit();
      queueMicrotask(pump);
      return view();
    }
    switch (cmd.type) {
      case "startAll":
        state.paused = false;
        for (const b of state.batches) b.deferred = false;
        for (const j of state.jobs) j.deferred = false;
        break;
      case "snapshot":
        return view();
      case "init":
        if (state.imported) return view();
        state.paused = !!cmd.paused;
        for (const item of cmd.jobs || []) add(item, true);
        state.imported = true;
        break;
      case "add":
        for (const item of cmd.jobs || []) add(item);
        break;
      case "pause":
        state.paused = !!cmd.value;

        if (state.paused) for (const j of state.jobs) stop(j, false);
        break;
      case "hold":
        if (job) {
          job.paused = true;
          stop(job, false);
        }
        break;
      case "fallback":
        if (job?.failed && job.fallback) {
          job.quality = job.fallback;
          job.fallback = null;
          job.failed = false;
          job.signature = null;
          job.errorMessage = "";
          job.errorCode = "";
        }
        break;
      case "resume":
        if (job && !job.running) {
          Object.assign(job, {
            deferred: false,
            paused: false,
            failed: false,
            waiting: "",
            attempt: 0,
            next: 0,
            errorCode: "",
            errorMessage: "",
          });
          state.jobs.splice(state.jobs.indexOf(job), 1);
          state.jobs.unshift(job);
        }
        break;
      case "cancel":
        if (job) stop(job, true);
        break;
      case "cancelAll":
        for (const j of [...state.jobs]) if (j.running) stop(j, true);
        break;
      case "order": {
        const ranks = new Map(cmd.ids.map((id, i) => [id, i]));
        state.jobs.sort(
          (a, b) =>
            (ranks.get(a.jobId) ?? Infinity) - (ranks.get(b.jobId) ?? Infinity),
        );
        break;
      }
      case "limits":
        planner.configure(cmd.value);
        break;
      default:
        throw Error("Unknown queue command");
    }
    commit();
    queueMicrotask(pump);
    return view();
  }
  async function repair() {
    if (!repairing)
      repairing = dependencyAccess.change(ctx.repair).finally(() => {
        repairing = null;
      });
    return repairing;
  }
  async function launch(job) {
    const token = engine.createDownloadToken();
    active.set(job.jobId, token);
    Object.assign(job, {
      running: true,
      waiting: "",
      stage: "prepare",
      next: 0,
    });
    commit();
    const save = (patch) => {
      Object.assign(job, patch);
      if (patch.title || patch.result || patch.merging !== undefined) commit();
      else store.set(key, state);
    };
    token.slot = (kind, work) =>
      planner.slot(kind, token, () => {
        if (state.paused || job.paused) throw Error("Paused");
        return work();
      });
    function progress(data) {
      const {
        phase,
        progress,
        downloadedBytes,
        speedBytesPerSec,
        totalBytes,
        etaSeconds,
      } = data;
      Object.assign(job, {
        stage: phase === "merge" ? "finalize" : phase,
        progress,
        metrics: { downloadedBytes, speedBytesPerSec, totalBytes, etaSeconds },
      });
      send("download-progress", { ...data, jobId: job.jobId });
    }
    try {
      const result = await dependencyAccess.use(() =>
        pipeline(job, token, { ...ctx, progress, save }),
      );
      if (result?.code === "dependenciesBusy") throw Error("dependenciesBusy");
      job.cancelled = true;
      ctx.notify?.(result);
    } catch (error) {
      if (!job.cancelled) {
        job.interrupted = true;
        const msg = String(error.message);
        if (token.diskFull || /ENOSPC|DISK_FULL|no space left/i.test(msg)) {
          job.paused = true;
          job.waiting = "space";
        } else if (token.cancelled || msg === "Paused") job.waiting = "";
        else if (msg === "WAIT_PROBE") {
          job.waiting = "probe";
          const result = job.repairAttempted
            ? null
            : await repair().catch(() => null);
          if (result?.code !== "dependenciesBusy") job.repairAttempted = true;
          job.next =
            Date.now() +
            (result?.success
              ? 0
              : result?.code === "dependenciesBusy"
                ? 3000
                : 60000);
        } else if (msg === "dependenciesBusy") {
          job.next = Date.now() + 1500;
        } else if (!online() && !job.result && !job.merging) {
          job.waiting = "offline";
        } else {
          const delay = retryDelay(error, job.attempt || 0);
          if (delay !== null) {
            job.attempt = (job.attempt || 0) + 1;
            job.waiting = "retry";
            job.next = Date.now() + delay;
          } else {
            const meta = classifyDownloadError(error);
            Object.assign(job, {
              failed: true,
              errorMessage: meta.code === "UNKNOWN" ? msg : meta.message,
              errorCode: meta.code,
              retryable:
                !!job.fallback || meta.code === "UNKNOWN" || meta.retryable,
            });
            ctx.error?.(error);
          }
        }
      }
    } finally {
      active.delete(job.jobId);
      planner.release(job.jobId);
      job.running = false;
      if (job.cancelled) discard(job);
      commit();
      queueMicrotask(pump);
    }
  }
  function pump() {
    if (stopped || state.paused || !state.imported) return;
    batches.advance();
    const connected = online();
    let changed = false;
    for (const job of state.jobs) {
      if (
        active.size >=
        planner.current.download +
          Math.min(
            planner.current.ffmpeg,
            [...active.values()].filter((token) => token.phase === "ffmpeg")
              .length,
          )
      )
        break;
      if (
        job.deferred ||
        job.running ||
        job.paused ||
        job.failed ||
        job.cancelled ||
        job.next > Date.now()
      )
        continue;
      if (!connected && !job.result && !(job.video && job.audio)) {
        if (job.waiting !== "offline") {
          job.waiting = "offline";
          changed = true;
        }
        continue;
      }
      const task = launch(job)
        .catch((e) => log.error("Queue launch", e))
        .finally(() => running.delete(task));
      running.add(task);
    }
    if (changed) commit();
  }
  function tick() {
    if (!state.jobs.length && !state.batches.length) return;
    let speed = 0;
    for (const job of state.jobs) {
      const token = active.get(job.jobId);
      if (!token || !job.work || token.phase !== "download") continue;
      speed += job.metrics?.speedBytesPerSec || 0;
      try {
        const s = fs.statfsSync(job.work);
        if (s.bavail * s.bsize < 64 * 1024 ** 2) {
          token.diskFull = true;
          stop(job, false);
        }
      } catch {}
    }
    const previous = planner.current.download;
    planner.sample(speed);
    if (previous !== planner.current.download) commit();
    pump();
  }
  for (const job of [...state.jobs]) {
    if (job.cancelled) discard(job);
    else if (job.running) {
      job.running = false;
      job.interrupted = true;
    }
  }
  const timer = setInterval(tick, 2000);
  timer.unref?.();
  queueMicrotask(pump);
  return {
    get initialized() {
      return state.imported;
    },
    command,
    view,
    tick,
    busy: () =>
      state.batches.some((b) =>
        b.rows.some((r) => r.status === "checking" || r.status === "ready"),
      ) || state.jobs.some((j) => !j.failed && !j.cancelled),
    async dispose() {
      stopped = true;
      batches.dispose();
      clearInterval(timer);
      await engine.stopDownload([...active.values()]);
      planner.pump();
      await Promise.allSettled([...running]);
    },
  };
}
module.exports = { createMainQueue, retryDelay };
