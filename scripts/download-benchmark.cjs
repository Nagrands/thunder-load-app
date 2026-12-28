// Isolated probes use Node's version output so the same fixture works on CI.
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "th-probes-"));
const fake = (name, exports) => {
  const id = require.resolve("../src/js/app/" + name);
  require.cache[id] = { id, loaded: true, exports };
};
let probes = 0;
fake("processSupervisor", {
  processSupervisor: {
    spawn: () => {
      probes++;
      return spawn(process.execPath, ["--version"]);
    },
  },
});
fake("runtimeTools", {
  getSourceMode: () => "fixture",
  prepareBinaryForExecution: async () => {},
  resolveRuntimeBinaryDetails: (name) => ({
    path: path.join(root, name),
    executable: true,
  }),
});
const { getToolsVersions } = require("../src/js/app/toolsVersions");
async function run() {
  for (const count of [1, 20, 100]) {
    for (const name of ["yt-dlp", "ffmpeg", "ffprobe", "deno"])
      fs.appendFileSync(path.join(root, name), "1");
    probes = 0;
    const start = performance.now(),
      cpu = process.cpuUsage();
    for (let n = 0; n < count; n++) await getToolsVersions();
    console.log(
      JSON.stringify({
        count,
        probes,
        ms: performance.now() - start,
        cpu: process.cpuUsage(cpu),
        rss: process.resourceUsage().maxRSS,
      }),
    );
    if (process.argv.includes("--check") && probes !== 4)
      throw Error("Repeated version probes");
  }
}
run().finally(() => fs.rmSync(root, { recursive: true, force: true }));
