const { createMetadataQueue } = require("../download/metadataQueue");

function fixture() {
  const starts = [];
  const stop = jest.fn((worker) => {
    worker.cancelled = true;
  });
  const queue = createMetadataQueue({
    createToken: () => ({}),
    stop,
    run: ({ key, preview }) =>
      new Promise((resolve, reject) =>
        starts.push({ key, preview, resolve, reject }),
      ),
  });
  const request = (key, options = {}) =>
    queue.request({ key, background: true, ...options });
  return {
    queue,
    starts,
    request,
    stop,
    keys: () => starts.map((job) => job.key),
  };
}

test("promotes a shared request without a second extraction and keeps other work FIFO", async () => {
  const { request, keys, starts } = fixture();
  const batch = Array.from({ length: 20 }, (_, i) => request(i));
  const chosen = request(19, { background: false });
  expect(keys()).toEqual([0, 1]);
  starts[0].resolve();
  await batch[0];
  expect(keys()).toEqual([0, 1, 19]);
  starts[2].resolve("formats");
  expect(await chosen).toBe("formats");
  expect(await batch[19]).toBe("formats");
  expect(keys()).toEqual([0, 1, 19, 2]);
});

test("reduces capacity without preemption and restores it only after the last transfer", async () => {
  const { queue, request, keys, starts } = fixture();
  const a = request("a"),
    b = request("b");
  let finish, fail;
  const first = queue.transfer(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const second = queue.transfer(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  request("c");
  request("d");
  starts[0].resolve();
  await a;
  expect(keys()).toEqual(["a", "b"]);
  starts[1].resolve();
  await b;
  expect(keys()).toEqual(["a", "b", "c"]);
  finish();
  await first;
  expect(keys()).toHaveLength(3);
  fail(Error("failed"));
  await expect(second).rejects.toThrow("failed");
  expect(keys()).toEqual(["a", "b", "c", "d"]);
});

test("upgrades a queued preview but waits for a running preview even on failure", async () => {
  const { request, starts, keys } = fixture();
  const first = request("a", { preview: true });
  const formats = request("a", { background: false });
  const b = request("b");
  request("c", { preview: true });
  request("c");
  expect(keys()).toEqual(["a", "b"]);
  starts[1].resolve();
  await b;
  expect(starts[2]).toMatchObject({ key: "c", preview: false });
  starts[0].reject(Error("preview failed"));
  await expect(first).rejects.toThrow("preview failed");
  expect(starts[3]).toMatchObject({ key: "a", preview: false });
  starts[3].resolve("ok");
  expect(await formats).toBe("ok");
});

test("closing the batch preserves a download subscriber and drops unused queued work", async () => {
  const { queue, request, starts, keys, stop } = fixture();
  const token = {};
  const batch = request("a", { token });
  const download = request("a", { token: {}, background: false });
  request("b");
  const unused = request("c", { token });
  const results = Promise.allSettled([batch, unused]);
  queue.cancel(token);
  expect((await results).map((x) => x.status)).toEqual([
    "rejected",
    "rejected",
  ]);
  expect(stop).not.toHaveBeenCalled();
  starts[0].resolve("ok");
  expect(await download).toBe("ok");
  expect(keys()).toEqual(["a", "b"]);
});

test("stopping the last subscriber holds the slot until close and allows reopening", async () => {
  const { queue, request, starts, keys, stop } = fixture();
  const token = {};
  const pending = request("a", { token });
  request("b");
  queue.cancel(token);
  const next = request("a");
  expect(stop).toHaveBeenCalledTimes(1);
  expect(keys()).toEqual(["a", "b"]);
  starts[0].reject(Error("cancelled"));
  await expect(pending).rejects.toThrow("cancelled");
  expect(keys()).toEqual(["a", "b", "a"]);
  starts[2].resolve("fresh");
  expect(await next).toBe("fresh");
});

test("a forced subtitle refresh does not reuse an older extraction", async () => {
  const { request, starts, keys } = fixture();
  const first = request("a");
  const fresh = request("a", { forceRefresh: true });
  expect(keys()).toEqual(["a"]);
  starts[0].resolve("old");
  await first;
  starts[1].resolve("new");
  expect(await fresh).toBe("new");
});

test("dropping a waiting quality request retains just the preview", async () => {
  const { queue, request, starts } = fixture();
  const a = request("a");
  request("b");
  request("c", { preview: true });
  const token = {};
  const full = request("c", { token, background: false });
  queue.cancel(token);
  await expect(full).rejects.toThrow("Download cancelled");
  starts[0].resolve();
  await a;
  expect(starts[2]).toMatchObject({ key: "c", preview: true });
});

test("background subscribers share two delayed retries on transient failure", async () => {
  jest.useFakeTimers();
  try {
    const { request, starts } = fixture();
    const a = request("a");
    starts[0].reject(new Error("connection reset"));
    await jest.advanceTimersByTimeAsync(500);
    const b = request("a");
    starts[1].reject(new Error("HTTP Error 503"));
    await jest.advanceTimersByTimeAsync(1000);
    starts[2].resolve("ready");
    expect(await Promise.all([a, b])).toEqual(["ready", "ready"]);
    expect(starts).toHaveLength(3);
  } finally {
    jest.useRealTimers();
  }
});
