function versionLabel(id, raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim().split("\n")[0];
  if (id === "deno") value = value.replace(/^deno\s+/i, "");
  if (id === "ffmpeg" || id === "ffprobe")
    value = value.replace(/^ff(?:mpeg|probe) version\s+/i, "");
  return value.split(/\s+/)[0].replace(/^v/i, "") || null;
}

function parts(id, raw) {
  const label = versionLabel(id, raw);
  if (!label) return null;
  const pattern =
    id === "ytDlp"
      ? /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:\.\d+)?$/
      : /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/;
  const match = label.match(pattern);
  return match && match.slice(1).map((part) => Number(part || 0));
}

function isNewer(id, current, candidate) {
  const from = parts(id, current);
  const to = parts(id, candidate);
  if (!from || !to) return false;
  const index = from.findIndex((part, i) => part !== to[i]);
  return index >= 0 && to[index] > from[index];
}

module.exports = { versionLabel, isNewer };
