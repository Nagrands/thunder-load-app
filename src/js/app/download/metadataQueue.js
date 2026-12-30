// One worker token per process. Callers own subscriptions, never the process.
function createMetadataQueue({ createToken, stop, run, limit }) {
  const waiting = [];
  const running = new Map();
  let transfers = 0;

  function pump() {
    while (running.size < (limit?.() ?? (transfers ? 1 : 2))) {
      const ready = (job) => !running.has(job.key);
      const job =
        waiting.find((j) => ready(j) && j.clients.some((c) => !c.background)) ||
        waiting.find(ready);
      if (!job) return;
      waiting.splice(waiting.indexOf(job), 1);
      job.preview = job.clients.every((client) => client.preview);
      running.set(job.key, job);
      void execute(job);
    }
  }

  async function execute(job) {
    try {
      let result;
      for (let attempt = 0; ; attempt++) {
        try {
          result = await run(job);
          break;
        } catch (error) {
          const message = String(
            error?.diagnosticOutput || error?.message || "",
          );
          if (
            attempt >= 2 ||
            job.worker.cancelled ||
            !job.clients.every((c) => c.background) ||
            !/timed? ?out|ECONNRESET|connection (reset|aborted)|temporary failure|temporarily unavailable|HTTP Error 50[0234]|network is unreachable/i.test(
              message,
            )
          )
            throw error;
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, 500 * 2 ** attempt);
            job.cancelDelay = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          delete job.cancelDelay;
          if (job.worker.cancelled) throw error;
        }
      }
      if (job.worker.cancelled) throw new Error("Download cancelled");
      for (const client of job.clients) client.resolve(result);
    } catch (error) {
      for (const client of job.clients) client.reject(error);
    } finally {
      running.delete(job.key);
      pump();
    }
  }

  function request({
    key,
    url,
    token,
    preview = false,
    background = false,
    forceRefresh = false,
  }) {
    if (token?.cancelled)
      return Promise.reject(new Error("Download cancelled"));
    let job = running.get(key);
    // A running preview cannot supply formats. A forced refresh must also
    // wait for any older extraction for this URL to finish.
    if (
      !job ||
      job.worker.cancelled ||
      forceRefresh ||
      (job.preview && !preview)
    ) {
      job = waiting.find((j) => j.key === key);
      if (!job) {
        job = { key, url, worker: createToken(), clients: [] };
        waiting.push(job);
      }
    }
    return new Promise((resolve, reject) => {
      job.clients.push({ token, background, preview, resolve, reject });
      pump();
    });
  }

  function cancel(token) {
    for (const job of [...waiting, ...running.values()]) {
      if (job.worker.cancelled) continue;
      const removed = job.clients.filter((c) => c.token === token);
      if (!removed.length) continue;
      job.clients = job.clients.filter((c) => c.token !== token);
      if (!job.clients.length) {
        if (running.get(job.key) === job) {
          // Keep the slot occupied and the dependency read lock held until close.
          job.clients = removed;
          void stop(job.worker);
          job.cancelDelay?.();
          continue;
        }
        waiting.splice(waiting.indexOf(job), 1);
      }
      for (const client of removed)
        client.reject(new Error("Download cancelled"));
    }
  }

  async function transfer(work) {
    transfers++;
    try {
      return await work();
    } finally {
      transfers--;
      pump();
    }
  }

  return { request, cancel, transfer };
}

module.exports = { createMetadataQueue };
