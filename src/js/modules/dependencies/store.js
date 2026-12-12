import { summarizeToolsState } from "./model.js";

const historyKey = "toolsDependencyHistory";
export function readHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem(historyKey) || "[]");
    return Array.isArray(entries)
      ? entries
          .filter((entry) => entry?.id && Number.isFinite(entry.at))
          .slice(0, 20)
      : [];
  } catch {
    return [];
  }
}

function record(id, action, result) {
  const entry = {
    id,
    action,
    at: Date.now(),
    version: result?.version,
    status: result?.cancelled
      ? "cancelled"
      : result?.success === true
        ? "success"
        : "failed",
  };
  try {
    localStorage.setItem(
      historyKey,
      JSON.stringify([entry, ...readHistory()].slice(0, 20)),
    );
  } catch {}
}

let pending;
let latest;
let operation;

export const getOperation = () => operation;

export function readVersions({ force = false } = {}) {
  if (pending && !force) return pending;
  const request = Promise.resolve(window.electron.tools.getVersions())
    .then((raw) => {
      if (latest !== request) return latest;
      if (!raw?.ytDlp || !raw?.ffmpeg || !raw?.deno)
        throw new Error("Invalid versions response");
      const summary = summarizeToolsState(raw);
      window.dispatchEvent(
        new CustomEvent("tools:status", { detail: { raw, summary } }),
      );
      return raw;
    })
    .finally(() => {
      if (pending === request) pending = null;
    });
  latest = pending = request;
  return request;
}

function setOperation(next) {
  operation = next;
  window.dispatchEvent(new CustomEvent("tools:operation", { detail: next }));
}

// ffprobe ships with FFmpeg. Never schedule two replacements of the same bundle.
export async function runBatch(ids, action) {
  if (operation) throw new Error("Dependency operation in progress");
  const targets = [
    ...new Set(ids.map((id) => (id === "ffprobe" ? "ffmpeg" : id))),
  ];
  const failed = [];
  let cancelled = false;
  const unsubscribe = window.electron.tools.onDependencyProgress?.(
    (progress) => {
      if (operation?.id !== progress.id) return;
      operation = { ...operation, progress };
      window.dispatchEvent(new CustomEvent("tools:progress"));
    },
  );
  try {
    for (const [index, id] of targets.entries()) {
      setOperation({ id, action, index: index + 1, total: targets.length });
      try {
        const result = await window.electron.tools.runDependencyAction({
          id,
          action,
        });
        record(id, action, result);
        if (result?.cancelled) {
          cancelled = true;
          break;
        }
        if (result?.success !== true) failed.push(id);
      } catch {
        record(id, action);
        failed.push(id);
      }
    }
    const raw = await readVersions({ force: true });
    return { raw, failed, cancelled };
  } finally {
    unsubscribe?.();
    setOperation(null);
  }
}
