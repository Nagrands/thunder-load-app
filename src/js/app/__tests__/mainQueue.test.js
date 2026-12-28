const { setImmediate } = require("node:timers");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createMainQueue, retryDelay } = require("../download/mainQueue");
const { createPlanner, targets } = require("../download/planner");
const { createDependencyAccess } = require("../dependencyAccess");
const { lineBuffer } = require("../download/progress");
const { createHistoryRepository } = require("../historyRepository");
const { probe } = require("../download/probes");
const { separateTracks } = require("../download/transfer");
jest.mock("../download/postProcessing", () => ({
  merge: jest.fn(),
  verify: jest.fn(),
}));
jest.mock("../toolsVersions", () => ({
  getToolsVersions: async () => ({ ytDlp: { ok: true }, ffmpeg: { ok: true } }),
}));
jest.mock("electron-log", () => ({ error: jest.fn(), warn: jest.fn() }));
const { merge, verify } = require("../download/postProcessing");
const turn = () => new Promise((resolve) => setImmediate(resolve));
const jobs = (n) =>
  Array.from({ length: n }, (_, i) => ({
    jobId: "id" + i,
    url: "https://example.com/" + i,
    quality: "Source",
  }));
let root, queue;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "th-queue-"));
});
afterEach(async () => {
  await queue?.dispose();
  fs.rmSync(root, { recursive: true, force: true });
});
function fixture(extra = {}) {
  const data = {};
  const store = {
    get: (k) => data[k],
    set: (k, v) => {
      data[k] = JSON.parse(JSON.stringify(v));
    },
  };
  const engine = {
    createDownloadToken: () => ({}),
    stopDownload: async (tokens) => {
      for (const t of [tokens].flat()) {
        t.cancelled = true;
        t.abort?.();
      }
    },
  };
  const planner = createPlanner(store);
  const ctx = {
    store,
    engine,
    planner,
    dependencyAccess: createDependencyAccess(),
    send: jest.fn(),
    getDownloadPath: () => root,
    history: createHistoryRepository({
      historyFilePath: path.join(root, "history.json"),
    }),
    ...extra,
  };
  queue = createMainQueue(ctx);
  return ctx;
}
test.each([1, 20, 100])(
  "processes %i jobs once with a bounded pool",
  async (count) => {
    const done = new Set();
    let peak = 0,
      running = 0;
    const start = performance.now(),
      cpu = process.cpuUsage();
    let first;
    fixture({
      pipeline: async (job, t) =>
        t.slot("download", async () => {
          first ??= performance.now() - start;
          peak = Math.max(peak, ++running);
          await turn();
          running--;
          done.add(job.jobId);
        }),
    });
    const init = { type: "init", jobs: jobs(count) };
    queue.command(init);
    queue.command(init);
    for (let i = 0; i < 200 && queue.busy(); i++) await turn();
    expect(done.size).toBe(count);
    expect(peak).toBeLessThanOrEqual(2);
    expect(queue.view().jobs).toHaveLength(0);
    console.info(
      JSON.stringify({
        count,
        first,
        elapsed: performance.now() - start,
        cpu: process.cpuUsage(cpu),
        maxRSS: process.resourceUsage().maxRSS,
      }),
    );
  },
);
test("offline does not consume retries, global resume preserves individual hold", async () => {
  let online = false;
  const pipeline = jest.fn();
  fixture({ online: () => online, pipeline });
  queue.command({ type: "init", jobs: jobs(2) });
  await turn();
  expect(queue.view().jobs[0].waiting).toBe("offline");
  queue.command({ type: "hold", id: "id0" });
  queue.command({ type: "pause", value: true });
  online = true;
  queue.tick();
  expect(pipeline).not.toHaveBeenCalled();
  queue.command({ type: "pause", value: false });
  await turn();
  expect(pipeline).toHaveBeenCalledTimes(1);
  expect(queue.view().jobs[0].status).toBe("paused");
});
test("cancellation stops before cleanup and never deletes adjacent files", async () => {
  fixture({
    pipeline: (job, t, { save }) =>
      new Promise((resolve, reject) => {
        save({ root, work: fs.mkdtempSync(path.join(root, ".thunder-")) });
        t.abort = () => reject(Error("Download cancelled"));
      }),
  });
  const other = path.join(root, "foreign.part");
  fs.writeFileSync(other, "data");
  queue.command({ type: "init", jobs: jobs(1) });
  await turn();
  queue.command({ type: "cancel", id: "id0" });
  await turn();
  expect(fs.readdirSync(root)).toEqual(["foreign.part"]);
});
test("restart during merge never downloads the completed tracks again", async () => {
  const token = {
    checkpoint: {},
    slot: (_, fn) => fn(),
    save: (patch) => Object.assign(token.checkpoint, patch),
  };
  const download = jest.fn(async (id, file) => fs.writeFileSync(file, id));
  const run = () =>
    separateTracks({
      downloadPath: root,
      token,
      videoFormat: "v",
      audioFormat: "a",
      download,
      emit: () => {},
    });
  merge.mockRejectedValueOnce(Error("interrupted"));
  await expect(run()).rejects.toThrow("interrupted");
  await run();
  expect(download).toHaveBeenCalledTimes(2);
  expect(merge).toHaveBeenCalledTimes(2);
});
test("repair verification resumes without transferring and commits history once", async () => {
  const repair = jest.fn(async () => ({ success: true }));
  const ctx = fixture({ repair });
  ctx.engine.getVideoInfo = async () => ({ title: "fixture", formats: [] });
  ctx.engine.selectFormatsByQuality = () => ({ videoFormat: "v" });
  ctx.engine.downloadMedia = jest.fn(async ({ downloadPath }) => {
    const result = path.join(downloadPath, "fixture.mp4");
    fs.writeFileSync(result, "media");
    return result;
  });
  verify.mockRejectedValueOnce(Error("WAIT_PROBE")).mockResolvedValue(5);
  queue.command({ type: "init", jobs: jobs(1) });
  for (let i = 0; i < 200 && queue.busy(); i++)
    await new Promise((r) => setTimeout(r, 2));
  expect(repair).toHaveBeenCalledTimes(1);
  expect(ctx.engine.downloadMedia).toHaveBeenCalledTimes(1);
  const { entries } = await ctx.history.read();
  expect(entries).toHaveLength(1);
  expect(fs.existsSync(entries[0].filePath)).toBe(true);
  await ctx.history.appendOnce(entries[0]);
  expect((await ctx.history.read()).entries).toHaveLength(1);
});
test("resume pending jobs after shutdown without duplicating migration", async () => {
  const ctx = fixture({
    pipeline: (j, t) =>
      new Promise((resolve, reject) => {
        t.abort = () => reject(Error("cancelled"));
      }),
  });
  queue.command({ type: "init", jobs: jobs(2) });
  await turn();
  queue.command({ type: "hold", id: "id1" });
  await queue.dispose();
  await turn();
  const pipeline = jest.fn();
  queue = createMainQueue({ ...ctx, pipeline });
  queue.command({ type: "init", jobs: jobs(2) });
  await turn();
  expect(pipeline).toHaveBeenCalledTimes(1);
  expect(queue.view().jobs[0].jobId).toBe("id1");
});
test("transient backoff honors Retry-After with a bounded budget", () => {
  expect(retryDelay(Error("HTTP Error 429 Retry-After: 30"), 0)).toBe(30000);
  expect(retryDelay(Error("HTTP Error 503"), 1)).toBe(15000);
  expect(retryDelay(Error("HTTP Error 503"), 5)).toBeNull();
  expect(retryDelay(Error("HTTP Error 404"), 0)).toBeNull();
});
test("bounds partial lines and preserves UTF-8 across chunks", () => {
  const rows = [],
    lines = lineBuffer((v) => rows.push(v), 16);
  for (const byte of Buffer.from("привет\r\n123\n" + "X".repeat(100)))
    lines.write([byte]);
  lines.end();
  expect(rows).toEqual(["привет", "123", "X".repeat(16)]);
});
test("coalesces version checks and detects changed binaries", async () => {
  const file = path.join(root, "tool"),
    work = jest.fn(async () => 1);
  fs.writeFileSync(file, "v");
  await Promise.all([probe("test", file, work), probe("test", file, work)]);
  fs.appendFileSync(file, "2");
  await probe("test", file, work);
  expect(work).toHaveBeenCalledTimes(2);
});
test("respects manual ceilings, CPU, low memory and network pressure", () => {
  const sample = { cpu: 0.2, free: 0.5, cores: 10, speed: 5e6 };
  expect(targets(sample, { download: 2 }).download).toBe(2);
  expect(targets({ ...sample, free: 0.05 }, {}).download).toBe(1);
  expect(targets({ ...sample, cpu: 0.99 }, {}).ffmpeg).toBe(1);
  expect(targets({ ...sample, speed: 3000 }, {}).download).toBe(1);
});
test("recovers legacy combined parts into a private work folder", async () => {
  const work = fs.mkdtempSync(path.join(root, ".thunder-"));
  const stem = "combined_title__0123456789ab";
  const original = path.join(root, stem + ".fv.mp4");
  fs.writeFileSync(original, "video");
  fs.writeFileSync(path.join(root, stem + ".fa.m4a.part"), "audio");
  const job = {
    root,
    work,
    legacyTarget: path.join(root, stem + ".mkv"),
    formats: {
      videoFormat: "v",
      audioFormat: "a",
      videoExt: "mp4",
      audioExt: "m4a",
    },
  };
  await require("../download/recovery").importLegacyParts(job);
  expect(job.video).toEqual({ id: "v", size: 5 });
  expect(
    fs.readFileSync(path.join(work, ".track-audio.m4a.part"), "utf8"),
  ).toBe("audio");
  expect(fs.existsSync(original)).toBe(true);
});
test("restored caps apply before starting any jobs", () => {
  const planner = createPlanner({
    get: () => ({ metadata: 1, download: 1, ffmpeg: 1 }),
  });
  expect(planner.current).toEqual({ metadata: 1, download: 1, ffmpeg: 1 });
  expect(() =>
    planner.reserve(
      "1",
      root,
      { formats: [{ format_id: "v", filesize: Number.MAX_SAFE_INTEGER }] },
      { videoFormat: "v" },
    ),
  ).toThrow("ENOSPC");
});

test("pause lets an active merge finish and delays verification until resume", async () => {
  let finish,
    merged = false;
  const ctx = fixture();
  ctx.engine.getVideoInfo = async () => ({ title: "merge", formats: [] });
  ctx.engine.selectFormatsByQuality = () => ({
    videoFormat: "v",
    audioFormat: "a",
  });
  ctx.engine.downloadMedia = jest.fn(({ downloadPath, token }) =>
    token.slot("ffmpeg", async () => {
      await new Promise((resolve) => {
        finish = resolve;
      });
      merged = true;
      const file = path.join(downloadPath, "merge.mp4");
      fs.writeFileSync(file, "media");
      return file;
    }),
  );
  verify.mockClear().mockResolvedValue(5);
  queue.command({ type: "init", jobs: jobs(1) });
  await turn();
  queue.command({ type: "pause", value: true });
  finish();
  await turn();
  expect(merged).toBe(true);
  expect(verify).not.toHaveBeenCalled();
  expect(queue.view().jobs[0].status).toBe("paused");
  queue.command({ type: "pause", value: false });
  for (let i = 0; i < 200 && queue.busy(); i++)
    await new Promise((r) => setTimeout(r, 2));
  expect(ctx.engine.downloadMedia).toHaveBeenCalledTimes(1);
  expect(verify).toHaveBeenCalledTimes(1);
  expect(queue.view().jobs).toHaveLength(0);
});
test("history failure leaves published media intact and retries only the write", async () => {
  const ctx = fixture();
  const write = jest
    .spyOn(ctx.history, "appendOnce")
    .mockRejectedValueOnce(Error("history unavailable"));
  ctx.engine.getVideoInfo = async () => ({ title: "ready", formats: [] });
  ctx.engine.selectFormatsByQuality = () => ({ videoFormat: "v" });
  ctx.engine.downloadMedia = jest.fn(async ({ downloadPath }) => {
    const file = path.join(downloadPath, "ready.mp4");
    fs.writeFileSync(file, "media");
    return file;
  });
  verify.mockClear().mockResolvedValue(5);
  queue.command({ type: "init", jobs: jobs(1) });
  await turn();
  expect(queue.view().jobs[0].status).toBe("failed");
  expect(fs.readFileSync(path.join(root, "ready.mp4"), "utf8")).toBe("media");
  queue.command({ type: "resume", id: "id0" });
  for (let i = 0; i < 200 && queue.busy(); i++)
    await new Promise((r) => setTimeout(r, 2));
  expect(write).toHaveBeenCalledTimes(2);
  expect(verify).toHaveBeenCalledTimes(1);
  expect(ctx.engine.downloadMedia).toHaveBeenCalledTimes(1);
  expect((await ctx.history.read()).entries).toHaveLength(1);
});
