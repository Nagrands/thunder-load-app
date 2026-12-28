// Exercise the main queue against a deterministic local origin, including range recovery.
const http = require("node:http"),
  assert = require("node:assert/strict");
const { createMainQueue } = require("../src/js/app/download/mainQueue");
const { createPlanner } = require("../src/js/app/download/planner");
const { createDependencyAccess } = require("../src/js/app/dependencyAccess");
const content = Buffer.alloc(64 * 1024, 73);
let requests = 0,
  bytes = 0;
const server = http.createServer((req, res) => {
  requests++;
  const offset = Number(req.headers.range?.match(/bytes=(\d+)/)?.[1]) || 0;
  if (req.url === "/limit") {
    res.writeHead(429, { "Retry-After": "5" });
    return res.end();
  }
  if (req.url === "/busy") {
    res.writeHead(503);
    return res.end();
  }
  const start = req.url === "/no-range" ? 0 : offset;
  res.writeHead(start ? 206 : 200, {
    "Content-Length": content.length - start,
    ...(start
      ? {
          "Content-Range":
            "bytes " +
            start +
            "-" +
            (content.length - 1) +
            "/" +
            content.length,
        }
      : {}),
  });
  if (req.url === "/drop" && !start) {
    res.write(content.subarray(0, 4096));
    setTimeout(() => res.destroy(), 20);
    return;
  }
  bytes += content.length - start;
  res.end(content.subarray(start));
});
async function run() {
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(0, "127.0.0.1", ok),
  );
  const url = "http://127.0.0.1:" + server.address().port;
  for (const count of [1, 20, 100]) {
    requests = bytes = 0;
    const start = performance.now(),
      cpu = process.cpuUsage();
    const store = { get: () => null, set: (_, state) => JSON.stringify(state) };
    let first,
      done = 0;
    const q = createMainQueue({
      store,
      planner: createPlanner(store),
      dependencyAccess: createDependencyAccess(),
      engine: { createDownloadToken: () => ({}), stopDownload: async () => {} },
      send: () => {},
      pipeline: (job, t) =>
        t.slot("download", async () => {
          first ??= performance.now() - start;
          const response = await fetch(job.url);
          assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
          done++;
        }),
    });
    try {
      q.command({
        type: "init",
        jobs: Array.from({ length: count }, (_, i) => ({
          url: url + "/" + i,
          quality: "Source",
        })),
      });
      while (q.busy() && performance.now() - start < 30000)
        await new Promise((r) => setTimeout(r, 5));
      assert.equal(done, count);
      assert.equal(requests, count);
      console.log(
        JSON.stringify({
          os: process.platform,
          count,
          first,
          elapsed: performance.now() - start,
          requests,
          bytes,
          cpu: process.cpuUsage(cpu),
          maxRSS: process.resourceUsage().maxRSS,
        }),
      );
    } finally {
      await q.dispose();
    }
  }
  const error = await fetch(url + "/limit");
  assert.equal(error.status, 429);
  assert.equal(error.headers.get("Retry-After"), "5");
  assert.equal((await fetch(url + "/busy")).status, 503);
  const broken = await fetch(url + "/drop");
  const parts = [];
  await assert.rejects(async () => {
    for await (const data of broken.body) parts.push(data);
  });
  const offset = Buffer.concat(parts).length;
  assert.ok(offset > 0);
  for (const endpoint of ["/drop", "/no-range"]) {
    const res = await fetch(url + endpoint, {
      headers: { Range: "bytes=" + offset + "-" },
    });
    const data = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(
      res.status === 206 ? Buffer.concat([...parts, data]) : data,
      content,
    );
  }
}
run().finally(() => {
  server.close();
  server.closeAllConnections();
});
