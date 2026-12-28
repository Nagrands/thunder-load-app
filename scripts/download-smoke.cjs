// Local, synthetic media only. Run with ffmpeg, ffprobe and yt-dlp on PATH.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http");
const { execFileSync, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const assert = require("node:assert/strict");
const { merge, verify } = require("../src/js/app/download/postProcessing");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "th-media-"));
const video = path.join(root, "v.mp4"),
  audio = path.join(root, "a.m4a"),
  out = path.join(root, "out.mp4");
const server = http.createServer((req, res) => {
  const file =
    req.url === "/out.mp4" ? out : req.url === "/a.m4a" ? audio : video;
  res.setHeader("content-type", file === audio ? "audio/mp4" : "video/mp4");
  res.setHeader("content-length", fs.statSync(file).size);
  fs.createReadStream(file).pipe(res);
});
async function run() {
  for (const [input, file, codec] of [
    ["color=size=160x90:rate=10", video, "mpeg4"],
    ["anullsrc", audio, "aac"],
  ])
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      input,
      "-t",
      "2",
      "-c",
      codec,
      file,
    ]);
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const url = "http://127.0.0.1:" + server.address().port;
  const tracks = [];
  for (const file of [video, audio]) {
    const dest = path.join(root, "download-" + path.basename(file));
    await promisify(execFile)("yt-dlp", [
      "--ignore-config",
      "--no-playlist",
      "-o",
      dest,
      url + "/" + path.basename(file),
    ]);
    tracks.push(dest);
  }
  const token = { activeProcesses: {}, duration: 2 };
  const tools = {
    ffmpeg: { path: "ffmpeg" },
    ffprobe: { path: "ffprobe", ok: true },
  };
  await merge("ffmpeg", ...tracks, out, token, () => {});
  assert.ok(await verify(out, tools, token, { duration: 2, deep: true }));
  await assert.rejects(verify(video, tools, token, {}));
  await verify(audio, tools, token, { audio: true });
  await verify(video, tools, token, { videoOnly: true, deep: true });
  // Use the CI executables on PATH in place of Electron's managed tool directory.
  const electron = require.resolve("electron");
  require.cache[electron] = {
    loaded: true,
    exports: { app: { getPath: () => root } },
  };
  const runtime = require("../src/js/app/runtimeTools");
  const locate = (name) =>
    runtime.resolveBinaryFromPath(runtime.getBinaryName(name));
  const details = (name) => ({
    path: locate(name),
    executable: !!locate(name),
    source: "test",
  });
  Object.assign(runtime, {
    resolveRuntimeBinaryDetails: details,
    resolveRuntimeBinaryCandidates: (name) => [details(name)],
    resolveRuntimeBinaryPath: (name) => locate(name) || "",
    resolveRuntimeFfmpegDir: () => path.dirname(locate("ffmpeg")),
  });
  const { createDownloadRuntime } = require("../src/js/app/download/runtime");
  const history =
    require("../src/js/app/historyRepository").createHistoryRepository({
      historyFilePath: path.join(root, "history.json"),
    });
  const values = {};
  const store = {
    get: (k, fallback) => values[k] ?? fallback,
    set: (k, v) => {
      values[k] = JSON.parse(JSON.stringify(v));
    },
  };
  const dl = createDownloadRuntime({
    store,
    getDownloadPath: () => path.join(root, "downloads"),
  });
  try {
    const queue = dl.enableQueue({ history, online: () => true });
    queue.command({
      type: "init",
      jobs: [{ jobId: "local", url: url + "/out.mp4", quality: "Source" }],
    });
    const deadline = Date.now() + 60000;
    while (queue.busy() && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(queue.view().jobs, []);
    const { entries } = await history.read();
    assert.equal(entries.length, 1);
    assert.equal(fs.statSync(entries[0].filePath).size, fs.statSync(out).size);
  } finally {
    await dl.dispose();
  }
  const runtimeOptions = {
    store,
    getDownloadPath: () => path.join(root, "restored"),
  };
  const seed = createDownloadRuntime(runtimeOptions);
  const batch = {
    type: "batch-add",
    batchId: "restart-test",
    rows: [
      {
        url: url + "/out.mp4",
        parts: [{ quality: "Source", signature: "batch-smoke" }],
      },
    ],
  };
  try {
    const queue = seed.enableQueue({ history, online: () => false });
    assert.equal(queue.command(batch).batches[0].checking, 1);
  } finally {
    await seed.dispose();
  }
  const restored = createDownloadRuntime(runtimeOptions);
  try {
    const queue = restored.enableQueue({ history, online: () => true });
    const deadline = Date.now() + 60000;
    while (queue.busy() && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(queue.view().jobs, []);
    assert.deepEqual(queue.view().batches, []);
    assert.deepEqual(queue.command(batch).batches, []);
    const { entries } = await history.read();
    assert.equal(entries.length, 2);
    assert.ok(
      entries.some(
        (entry) =>
          entry.filePath.startsWith(runtimeOptions.getDownloadPath()) &&
          fs.statSync(entry.filePath).size === fs.statSync(out).size,
      ),
    );
  } finally {
    await restored.dispose();
  }
  console.log("Media smoke passed");
}
run().finally(() => {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});
