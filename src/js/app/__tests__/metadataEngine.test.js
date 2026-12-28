const { EventEmitter } = require("node:events");
const { setImmediate } = require("node:timers");
jest.mock("electron", () => ({ app: { getPath: () => __dirname } }));
jest.mock("electron-log", () => ({
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));
jest.mock("../runtimeTools", () => ({
  resolveRuntimeBinaryDetails: () => ({}),
  resolveRuntimeBinaryCandidates: () => [
    { path: process.execPath, executable: true },
  ],
  resolveRuntimeFfmpegDir: () => __dirname,
  resolveRuntimeBinaryPath: () => "",
  prepareBinaryForExecution: async () => {},
}));
jest.mock("../processSupervisor", () => ({
  processSupervisor: { spawn: jest.fn(), terminate: jest.fn() },
}));
const { processSupervisor } = require("../processSupervisor");
const { createDownloadEngine } = require("../download/engine");
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const children = [];
  processSupervisor.spawn.mockReset().mockImplementation((cmd, args) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      args,
    });
    if (args[0] === "--version")
      setImmediate(() => {
        child.stdout.emit("data", "2026.01.01\n");
        child.emit("close", 0);
      });
    else children.push(child);
    return child;
  });
  processSupervisor.terminate.mockReset().mockResolvedValue(true);
  const engine = createDownloadEngine();
  function finish(i) {
    children[i].stdout.emit(
      "data",
      JSON.stringify({ title: "test", formats: [{ format_id: "1" }] }),
    );
    children[i].emit("close", 0);
  }
  return { children, engine, finish };
}

test("shares cold probe, keeps distinct playlist IDs and merges a preview with full metadata", async () => {
  const { engine, children, finish } = setup();
  const url = "https://www.youtube.com/playlist?list=A";
  const a = engine.getVideoInfo(url);
  const b = engine.getVideoInfo(url.replace("=A", "=B"));
  const preview = engine.getVideoPreview(url);
  await tick();
  await tick();
  expect(children).toHaveLength(2);
  expect(processSupervisor.spawn).toHaveBeenCalledTimes(3);
  finish(0);
  finish(1);
  expect((await a).formats).toHaveLength(1);
  expect((await b).formats).toHaveLength(1);
  expect((await preview).formats).toBeUndefined();
  expect((await engine.getVideoPreview(url)).formats).toBeUndefined();
  expect(children).toHaveLength(2);
});

test("cancel only terminates the child when no caller still needs it", async () => {
  const { engine, children } = setup();
  const first = engine.createDownloadToken(),
    last = engine.createDownloadToken();
  const a = engine.getVideoInfo("https://example.com/v", first, {
    background: true,
  });
  const b = engine.getVideoInfo("https://example.com/v#time", last);
  await tick();
  await tick();
  expect(children).toHaveLength(1);
  const result = Promise.allSettled([a, b]);
  await engine.stopDownload(first);
  expect(processSupervisor.terminate).not.toHaveBeenCalled();
  await engine.stopDownload(last);
  expect(processSupervisor.terminate).toHaveBeenCalledWith(children[0], {
    reason: "metadata-unused",
  });
  children[0].emit("close", null);
  expect((await result).map((x) => x.reason.message)).toEqual([
    "Download cancelled",
    "Download cancelled",
  ]);
});
