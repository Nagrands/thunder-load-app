// The renderer sends intents only. Full versioned snapshots also recover missed events.
export function createMainClient({ state, refresh, preview }) {
  let revision = -1,
    batch = [],
    scheduled = false;
  const previews = new Map();
  function apply(snapshot) {
    if (!snapshot || snapshot.revision <= revision) return;
    revision = snapshot.revision;
    state.suppressAutoPump = state.queuePaused = snapshot.paused;
    state.maxParallelDownloads = snapshot.current.download;
    state.batches = snapshot.batches || [];
    state.downloadJobs = snapshot.jobs.map((j) => ({
      ...j,
      ...previews.get(j.url),
      ...(j.title ? { title: j.title } : {}),
    }));
    refresh();
    if (!snapshot.paused)
      for (const job of state.downloadJobs
        .filter((j) => j.status === "pending" && !j.waiting)
        .slice(0, 3)) {
        if (previews.has(job.url)) continue;
        if (previews.size >= 200) previews.delete(previews.keys().next().value);
        previews.set(job.url, {});
        void preview(job.url).then((info) => {
          if (!info) return;
          const patch = {
            title: info.title || job.title,
            thumbnail: info.thumbnail || "",
          };
          previews.set(job.url, patch);
          for (const j of state.downloadJobs)
            if (j.url === job.url && j.status === "pending")
              Object.assign(j, patch);
          refresh();
        });
      }
  }
  function dispatch(cmd) {
    return window.electron
      .invoke("queue-command", cmd)
      .then(apply)
      .catch((error) => console.error("Queue command", error));
  }
  function flush() {
    scheduled = false;
    if (batch.length) void dispatch({ type: "add", jobs: batch.splice(0) });
  }
  function command(cmd) {
    if (cmd.type === "add") {
      batch.push(...cmd.jobs);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
      return;
    }
    flush();
    if (cmd.type === "batch-add")
      return window.electron
        .invoke("queue-command", cmd)
        .catch(async (error) => {
          const snapshot = await window.electron.invoke("queue-command", {
            type: "snapshot",
          });
          if (!snapshot?.batches?.some((b) => b.id === cmd.batchId))
            throw error;
          return snapshot;
        })
        .then((snapshot) => {
          if (!snapshot?.batches) throw Error("Missing batch confirmation");
          apply(snapshot);
        });
    void dispatch(cmd);
  }
  window.electron.on("queue-state", apply);
  return command;
}
