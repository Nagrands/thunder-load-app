const { getPlaylistMetadata } = require("./metadataResponse");
const {
  classifyDownloadError,
} = require("../../shared/downloadErrorClassifier.shared.js");
const { randomUUID } = require("node:crypto");

// Only compact, durable intent belongs here. Metadata requests are disposable.
function createBatches({ state, ctx, add, stop, commit, pump, online }) {
  state.batches ??= [];
  state.receipts ??= [];
  const checks = new Map();
  let disposed = false;
  function detach(row) {
    const token = checks.get(row.id);
    checks.delete(row.id);
    if (token) void ctx.engine.stopDownload(token).catch(() => {});
  }
  function accept(cmd) {
    if (
      typeof cmd.batchId !== "string" ||
      !cmd.batchId ||
      !Array.isArray(cmd.rows) ||
      !cmd.rows.length
    )
      throw Error("Invalid batch");
    if (
      state.receipts.includes(cmd.batchId) ||
      state.batches.some((b) => b.id === cmd.batchId)
    )
      return;
    const signatures = new Set(
      state.batches.flatMap((b) =>
        b.rows.flatMap((r) => r.parts.map((p) => p.signature)),
      ),
    );
    const rows = cmd.rows
      .map((item) => {
        if (
          typeof item.url !== "string" ||
          !/^https?:\/\//i.test(item.url) ||
          !new URL(item.url).hostname ||
          !Array.isArray(item.parts) ||
          !item.parts.length
        )
          throw Error("Invalid row");
        const parts = [];
        for (const { quality, signature } of item.parts) {
          if (!quality || typeof signature !== "string" || !signature)
            throw Error("Invalid format");
          if (
            signatures.has(signature) ||
            state.jobs.some((j) => j.signature === signature)
          )
            continue;
          signatures.add(signature);
          parts.push({ quality, signature, jobId: randomUUID() });
        }
        return {
          id: randomUUID(),
          url: item.url,
          title: item.title,
          errorCode:
            typeof item.errorCode === "string" ? item.errorCode : undefined,
          parts,
          status: item.failed ? "error" : item.ready ? "ready" : "checking",
        };
      })
      .filter((row) => row.parts.length);
    if (!rows.length) throw Error("Duplicate batch");
    state.batches.push({
      id: cmd.batchId,
      root: ctx.getDownloadPath(),
      deferred: !!cmd.deferred,
      rows,
    });
    state.receipts = [...state.receipts.slice(-99), cmd.batchId];
    try {
      commit();
    } catch (error) {
      state.batches.pop();
      state.receipts.pop();
      throw error;
    }
  }
  function command(cmd) {
    if (cmd.type === "batch-add") {
      accept(cmd);
      return;
    }
    const batch = state.batches.find((b) => b.id === cmd.batchId);
    if (!batch) return;
    const action = cmd.type;
    if (action === "batch-start") {
      batch.deferred = false;
      for (const j of state.jobs)
        if (j.batchId === batch.id) j.deferred = false;
    }
    for (const row of batch.rows) {
      if (cmd.rowId && cmd.rowId !== row.id) continue;
      if (
        action === "batch-cancel" ||
        (action === "batch-stop" && row.status === "checking")
      ) {
        detach(row);
        row.status = "cancelled";
        for (const part of row.parts) {
          const job = state.jobs.find((j) => j.jobId === part.jobId);
          if (job) stop(job, true);
        }
      } else if (row.status === "error") {
        if (action === "batch-retry") row.status = "checking";
        if (action === "batch-force" && cmd.rowId) row.status = "ready";
      }
    }
  }
  async function check(row, batch) {
    const token = ctx.engine.createDownloadToken();
    checks.set(row.id, token);
    let info;
    try {
      info = await ctx.dependencyAccess.use(() =>
        ctx.engine.getVideoInfo(row.url, token, { background: true }),
      );
    } catch (error) {
      row.errorCode = classifyDownloadError(error).code;
      info = null;
    }
    if (disposed || checks.get(row.id) !== token) return;
    checks.delete(row.id);
    if (!online() || info?.code === "dependenciesBusy") return;
    // A user may submit a mixed paste before extraction identifies its playlists.
    if (Array.isArray(info?.entries) && !row.parent) {
      const seen = new Set(batch.rows.map((r) => r.url));
      const children = [];
      for (const entry of getPlaylistMetadata(info).playlistItems) {
        if (!entry.available || seen.has(entry.url)) continue;
        seen.add(entry.url);
        children.push({
          id: randomUUID(),
          parent: row.id,
          url: entry.url,
          title: entry.title,
          status: "checking",
          parts: row.parts.map((part) => ({
            ...part,
            jobId: randomUUID(),
            signature:
              entry.url +
              (part.signature.includes("::")
                ? part.signature.slice(part.signature.indexOf("::"))
                : "::" + part.signature),
          })),
        });
      }
      if (children.length)
        batch.rows.splice(batch.rows.indexOf(row), 1, ...children);
      else row.status = "error";
    } else row.status = info?.formats?.length ? "ready" : "error";
    if (info?.title) row.title = info.title;
    commit();
    queueMicrotask(pump);
  }
  function advance() {
    if (disposed || !state.batches.length) return;
    let changed = false;
    let pending = state.jobs.filter(
      (j) => !j.running && !j.failed && !j.cancelled,
    ).length;
    const signatures = new Set(state.jobs.map((j) => j.signature));
    for (const batch of state.batches) {
      for (const row of batch.rows) {
        if (
          row.status === "checking" &&
          checks.size < 2 &&
          !checks.has(row.id) &&
          online()
        )
          void check(row, batch);
        if (row.status !== "ready") continue;
        const fresh = row.parts.filter((p) => !signatures.has(p.signature));
        if (pending + fresh.length > 200) continue;
        for (const part of fresh) {
          const job = add({
            ...part,
            url: row.url,
            title: row.title,
            deferred: batch.deferred,
          });
          job.root = batch.root;
          job.batchId = batch.id;
          job.batchRow = row.id;
          signatures.add(part.signature);
          pending++;
        }
        row.status = fresh.length ? "submitted" : "skipped";
        changed = true;
      }
    }
    if (changed) commit();
  }
  function finished(job) {
    if (!job.batchId) return;
    const batch = state.batches.find((b) => b.id === job.batchId);
    const row = batch?.rows.find((r) => r.id === job.batchRow);
    if (
      row?.status === "submitted" &&
      !state.jobs.some(
        (j) => j !== job && j.batchRow === row.id && !j.cancelled,
      )
    )
      row.status = "finished";
  }
  function prune() {
    state.batches = state.batches.filter((b) =>
      b.rows.some((r) =>
        ["checking", "ready", "error", "submitted"].includes(r.status),
      ),
    );
  }
  const view = () =>
    state.batches.map(({ id, deferred, rows }) => ({
      id,
      deferred,
      total: rows.length,
      checking: rows.filter((r) => r.status === "checking").length,
      waiting: rows.filter((r) => r.status === "ready").length,
      added: rows.filter((r) => ["submitted", "finished"].includes(r.status))
        .length,
      errors: rows
        .filter((r) => r.status === "error")
        .map((r) => ({
          id: r.id,
          title: r.title || r.url,
          errorCode: r.errorCode,
        })),
    }));
  function dispose() {
    disposed = true;
    for (const b of state.batches) for (const r of b.rows) detach(r);
  }
  return { advance, command, finished, prune, view, dispose };
}
module.exports = { createBatches };
