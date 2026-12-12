const https = require("https");
const { DEPENDENCY_IDS } = require("./dependencyActions");
const { versionLabel, isNewer } = require("./dependencyVersions");

function fetchText(url, accept = "text/plain, text/html,*/*;q=0.8") {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { "User-Agent": "Thunder", Accept: accept } },
      (res) => {
        if (res.statusCode >= 400) {
          res.resume?.();
          reject(new Error("HTTP " + res.statusCode));
          return;
        }
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("Response aborted")));
        res.on("end", () => resolve(data));
      },
    );
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(new Error("Request timeout")));
  });
}

async function fetchJson(url) {
  return JSON.parse(await fetchText(url, "application/vnd.github+json"));
}

async function resolveLatestFfmpegViaGyan(ts) {
  // Try lightweight .ver endpoints first, then fall back to parsing the builds page
  const addTs = (u) =>
    ts ? u + (u.includes("?") ? "&" : "?") + "t=" + Date.now() : u;
  const candidates = [
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.7z.ver",
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.ver",
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-full.7z.ver",
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-full-shared.7z.ver",
  ];
  const rx = /(\d+\.\d+(?:\.\d+)?)/; // 7.1 or 7.1.1
  for (const url of candidates) {
    try {
      const txt = await fetchText(addTs(url));
      const m = String(txt || "").match(rx);
      if (m && m[1]) return m[1];
    } catch (_) {}
  }
  try {
    const html = await fetchText(addTs("https://www.gyan.dev/ffmpeg/builds/"));
    const m = String(html || "").match(
      /latest\s+release\s+version\s*:\s*([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i,
    );
    if (m && m[1]) return m[1];
  } catch (_) {}
  return null;
}

async function ytRelease(ts) {
  const base = "https://api.github.com/repos/yt-dlp/yt-dlp";
  const list = "?per_page=1" + ts.replace("?", "&");
  const sources = [
    async () => (await fetchJson(base + "/releases/latest" + ts))?.tag_name,
    async () => (await fetchJson(base + "/releases" + list))?.[0]?.tag_name,
    async () => (await fetchJson(base + "/tags" + list))?.[0]?.name,
    async () =>
      (await fetchJson("https://pypi.org/pypi/yt-dlp/json" + ts))?.info
        ?.version,
  ];
  for (const get of sources) {
    const value = await get().catch(() => null);
    if (value) return value;
  }
  return null;
}

async function ffmpegRelease(ts) {
  let latest;
  if (process.platform === "win32") {
    latest = await resolveLatestFfmpegViaGyan(ts);
    if (!latest) {
      const release = await fetchJson(
        "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest" + ts,
      );
      latest = release?.tag_name?.match(/n(\d+\.\d+(?:\.\d+)?)/i)?.[1];
    }
  } else {
    latest = (
      await fetchJson("https://ffbinaries.com/api/v1/version/latest" + ts)
    )?.version;
  }
  const major = Number.parseInt(latest, 10);
  return major >= 4 && major < 50 ? latest : null;
}

const sources = {
  ytDlp: ytRelease,
  ffmpeg: ffmpegRelease,
  deno: async (ts) =>
    (
      await fetchJson(
        "https://api.github.com/repos/denoland/deno/releases/latest" + ts,
      )
    )?.tag_name,
};

function createUpdateChecker({ readLocal }) {
  const pending = new Map();
  function latestFor(id, force) {
    if (pending.has(id)) return pending.get(id);
    const ts = force ? "?t=" + Date.now() : "";
    const request = sources[id](ts)
      .then((value) => versionLabel(id, value))
      .catch(() => null)
      .finally(() => pending.delete(id));
    pending.set(id, request);
    return request;
  }

  return async function checkUpdates(options) {
    const id = options?.toolId;
    if (id !== undefined && !DEPENDENCY_IDS.includes(id))
      return { error: "Invalid toolId" };
    const ids = id ? [id] : DEPENDENCY_IDS;
    const force = options?.forceFetch === true || options?.noCache === true;
    try {
      const tools = await readLocal(ids);
      if (tools?.code === "dependenciesBusy") return tools;
      const entries = await Promise.all(
        ids.map(async (key) => {
          const tool = tools[key];
          const current = tool?.ok ? versionLabel(key, tool.version) : null;
          const skipUpdates =
            tool?.sourceMode === "system" ||
            (key === "ffmpeg" && process.platform === "darwin");
          const latest = skipUpdates ? null : await latestFor(key, force);
          return [
            key,
            {
              current,
              latest,
              skipUpdates,
              unknownLatest: !skipUpdates && !latest,
              canUpdate: isNewer(key, current, latest),
            },
          ];
        }),
      );
      return Object.fromEntries(entries);
    } catch (error) {
      return { error: error.message };
    }
  };
}
module.exports = { createUpdateChecker, fetchJson };
