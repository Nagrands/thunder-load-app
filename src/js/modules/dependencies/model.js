import { t } from "../i18n.js";

export const TOOL_DEFINITIONS = Object.freeze([
  {
    id: "ytDlp",
    displayName: "yt-dlp",
    iconClass: "fa-solid fa-download",
    site: "https://github.com/yt-dlp/yt-dlp",
  },
  {
    id: "ffmpeg",
    displayName: "ffmpeg",
    iconClass: "fa-solid fa-film",
    site: "https://ffmpeg.org",
  },
  {
    id: "deno",
    displayName: "Deno",
    iconClass: "fa-solid fa-code",
    site: "https://deno.com",
  },
  {
    id: "ffprobe",
    displayName: "ffprobe",
    iconClass: "fa-solid fa-magnifying-glass",
    site: "https://ffmpeg.org/ffprobe.html",
  },
]);

function firstLine(value = "") {
  return String(value || "")
    .split("\n")[0]
    .trim();
}

function formatDenoVersion(value = "") {
  return firstLine(value)
    .replace(/^deno\s+/i, "")
    .replace(/^v/i, "")
    .trim()
    .split(/\s+/)[0];
}

export function formatVersion(id, value = "") {
  const line = firstLine(value);
  if (id === "ytDlp") return line.replace(/^v/i, "");
  if (id === "ffmpeg" || id === "ffprobe") {
    return (
      line.replace(/^ff(?:mpeg|probe) version\s*/i, "").split(/\s+/)[0] || ""
    );
  }
  return formatDenoVersion(line);
}

function normVer(value = "") {
  return String(value || "")
    .trim()
    .replace(/^v/i, "")
    .toLowerCase();
}

function parseYtDlpVer(value) {
  const match = normVer(value).match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  if (!match) return null;
  return match.slice(1).map((entry) => Number.parseInt(entry, 10));
}

function parseSemver(value) {
  const match = normVer(value)
    .split("-")[0]
    .split("+")[0]
    .match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  return match.slice(1).map((entry) => Number.parseInt(entry || "0", 10));
}

function compareParts(latest, current) {
  if (!latest || !current) return null;
  for (let index = 0; index < 3; index += 1) {
    if (latest[index] > current[index]) return 1;
    if (latest[index] < current[index]) return -1;
  }
  return 0;
}

export function hasUpdate(id, current, latest) {
  if (!current || !latest) return false;
  const parser = id === "ytDlp" ? parseYtDlpVer : parseSemver;
  return compareParts(parser(latest), parser(current)) === 1;
}

export function normalizeVersionsPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const normalized = {};
  for (const { id } of TOOL_DEFINITIONS) {
    const raw = payload[id];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      normalized[id] = {
        ok: false,
        path: "",
        version: "",
        error: "invalid-response",
      };
      continue;
    }
    normalized[id] = {
      size: raw.size,
      source: raw.source,
      sourceMode: raw.sourceMode || "auto",
      previousVersion: raw.previousVersion || null,
      ok: raw.ok === true,
      path: typeof raw.path === "string" ? raw.path : "",
      version: typeof raw.version === "string" ? raw.version : "",
      error: typeof raw.error === "string" ? raw.error : "",
      skipUpdates: raw.skipUpdates === true,
    };
  }
  return normalized;
}

export function normalizeUpdatesPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  if (typeof payload.error === "string" && payload.error) {
    return { error: payload.error };
  }
  const normalized = {};
  for (const { id } of TOOL_DEFINITIONS) {
    const raw = payload[id];
    normalized[id] = {
      current:
        raw && typeof raw.current === "string"
          ? formatVersion(id, raw.current)
          : null,
      latest:
        raw && typeof raw.latest === "string"
          ? formatVersion(id, raw.latest)
          : null,
      canUpdate: raw?.canUpdate === true,
      skipUpdates: raw?.skipUpdates === true,
    };
  }
  return normalized;
}

export function summarizeToolsState(payload) {
  const normalized = normalizeVersionsPayload(payload) || {};
  const details = TOOL_DEFINITIONS.filter(
    ({ id }) => id !== "ffprobe" || payload?.ffprobe,
  ).map(({ id, displayName }) => {
    const raw = normalized[id] || {};
    const version = raw.ok ? formatVersion(id, raw.version) || null : null;
    return {
      id: id === "ytDlp" ? "yt" : id === "ffmpeg" ? "ff" : id,
      toolId: id,
      label: displayName,
      ok: raw.ok && !!raw.path,
      version,
      system: raw.sourceMode === "system",
      skip: raw.skipUpdates && raw.sourceMode !== "system",
    };
  });
  const missing = details.filter((item) => !item.ok).map((item) => item.label);
  return {
    state:
      !details[0].ok || !details[1].ok
        ? "error"
        : missing.length
          ? "limited"
          : "ok",
    hasAll: missing.length === 0,
    missing,
    text: missing.length
      ? t("tools.summary.missingList", { items: missing.join(", ") })
      : t("tools.summary.ok"),
    versions: {
      yt: details[0].version,
      ff: details[1].version,
      deno: details[2].version,
    },
    details,
  };
}

export function resolvePendingToolUpdates(currentVersions, updatesPayload) {
  const versions = normalizeVersionsPayload(currentVersions) || {};
  const updates = normalizeUpdatesPayload(updatesPayload) || {};
  return {
    yt:
      updates.ytDlp?.canUpdate === true ||
      hasUpdate(
        "ytDlp",
        formatVersion("ytDlp", versions.ytDlp?.version),
        updates.ytDlp?.latest,
      ),
    ff:
      updates.ffmpeg?.skipUpdates !== true &&
      (updates.ffmpeg?.canUpdate === true ||
        hasUpdate(
          "ffmpeg",
          formatVersion("ffmpeg", versions.ffmpeg?.version),
          updates.ffmpeg?.latest,
        )),
    deno:
      updates.deno?.canUpdate === true ||
      hasUpdate(
        "deno",
        formatVersion("deno", versions.deno?.version),
        updates.deno?.latest,
      ),
  };
}

export async function installAllTools(options = {}) {
  if (!window.electron?.tools?.installAll) {
    throw new Error(t("tools.error.installUnavailable"));
  }
  return window.electron.tools.installAll(options);
}
