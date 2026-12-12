import {
  TOOL_DEFINITIONS,
  normalizeVersionsPayload,
  formatVersion,
} from "./model.js";
export const SNAPSHOT_KEY = "toolsDependenciesSnapshotV2";
const TOOL_IDS = new Set(TOOL_DEFINITIONS.map(({ id }) => id));
function createToolState(definition, saved = null) {
  const savedStatus = [
    "installed",
    "update_available",
    "missing",
    "unknown_version",
  ].includes(saved?.status)
    ? saved.status
    : "not_checked";
  return {
    id: definition.id,
    displayName: definition.displayName,
    installed: saved?.installed === true,
    currentVersion:
      typeof saved?.currentVersion === "string" ? saved.currentVersion : null,
    latestVersion:
      typeof saved?.latestVersion === "string" ? saved.latestVersion : null,
    updateAvailable: saved?.updateAvailable === true,
    status: savedStatus,
    executablePath: null,
    lastCheckedAt:
      Number.isFinite(Number(saved?.lastCheckedAt)) &&
      Number(saved.lastCheckedAt) > 0
        ? Number(saved.lastCheckedAt)
        : null,
    error: null,
    isChecking: false,
    isUpdating: false,
    skipUpdates: false,
  };
}

function readSnapshot() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || "null");
    if (!parsed || !Array.isArray(parsed.tools)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSnapshot(tools) {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify({
        tools: tools.map((tool) => ({
          id: tool.id,
          installed: tool.installed,
          currentVersion: tool.currentVersion,
          latestVersion: tool.latestVersion,
          updateAvailable: tool.updateAvailable,
          status: tool.status,
          lastCheckedAt: tool.lastCheckedAt,
        })),
      }),
    );
  } catch {}
}

export function initialTools() {
  const snapshot = readSnapshot();
  const savedById = new Map(
    (snapshot?.tools || [])
      .filter((tool) => TOOL_IDS.has(tool?.id))
      .map((tool) => [tool.id, tool]),
  );
  const tools = TOOL_DEFINITIONS.map((definition) =>
    createToolState(definition, savedById.get(definition.id)),
  );
  return tools;
}
export function createVersionState({ state, updateCounter }) {
  const applyVersions = (payload, checkedAt = Date.now()) => {
    const normalized = normalizeVersionsPayload(payload);
    if (!normalized) return false;
    state.tools.forEach((tool) => {
      const raw = normalized[tool.id];
      tool.source = raw.source;
      tool.sourceMode = raw.sourceMode;
      tool.previousVersion = raw.previousVersion;
      tool.size = raw.size;
      const previousVersion = tool.currentVersion;
      tool.installed = raw.ok && !!raw.path;
      tool.currentVersion = tool.installed
        ? formatVersion(tool.id, raw.version) || null
        : null;
      if (
        !tool.installed ||
        raw.skipUpdates ||
        tool.currentVersion !== previousVersion
      ) {
        tool.latestVersion = null;
        tool.updateAvailable = false;
      }
      tool.executablePath = raw.path || null;
      tool.lastCheckedAt = checkedAt;
      tool.error = raw.error || null;
      tool.skipUpdates = raw.skipUpdates || tool.id === "ffprobe";
      tool.status = !tool.installed
        ? raw.error && raw.error !== "missing"
          ? "error"
          : "missing"
        : tool.currentVersion
          ? tool.updateAvailable
            ? "update_available"
            : "installed"
          : "unknown_version";
    });
    saveSnapshot(state.tools);
    updateCounter();
    return true;
  };

  return { applyVersions };
}
