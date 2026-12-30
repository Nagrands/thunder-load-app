import { getVideoPreview } from "../../videoInfoBroker.js";

const DEFAULT_CONCURRENCY = 2;

function createBatchMetadataLoader({
  getInfo = getVideoPreview,
  onUpdate,
  concurrency = DEFAULT_CONCURRENCY,
} = {}) {
  const limit = Math.max(1, Number(concurrency) || DEFAULT_CONCURRENCY);
  let generation = 0;
  let controller = new AbortController();
  let active = 0;
  let queue = [];
  let requested = new Set();
  let disposed = false;

  function reset() {
    generation += 1;
    controller.abort();
    controller = new AbortController();
    active = 0;
    queue = [];
    requested = new Set();
  }

  function pump() {
    if (disposed || globalThis.navigator?.onLine === false) return;
    while (active < limit && queue.length) {
      const url = queue.shift();
      void load(url, generation);
    }
  }

  async function load(url, token) {
    active += 1;
    let info = null;
    try {
      info = await getInfo(url, {
        signal: controller.signal,
        background: true,
      });
    } catch {
      info = null;
    } finally {
      if (token === generation) active -= 1;
    }
    if (!disposed && token === generation) {
      const reason = !info?.success && info?.errorCode;
      if (reason) onUpdate?.(url, null, reason);
      else onUpdate?.(url, info?.success ? info : null);
    }
    pump();
  }

  function ensure(urls = []) {
    if (disposed) return;
    urls.forEach((url) => {
      const value = String(url || "").trim();
      if (!value || requested.has(value)) return;
      requested.add(value);
      queue.push(value);
    });
    pump();
  }

  globalThis.addEventListener?.("online", pump);
  function dispose() {
    globalThis.removeEventListener?.("online", pump);
    if (disposed) return;
    disposed = true;
    reset();
  }

  function retry(url) {
    requested.delete(url);
  }
  return { dispose, ensure, reset, retry };
}

export { createBatchMetadataLoader };
