import { t } from "../i18n.js";
import {
  TOOL_DEFINITIONS,
  formatVersion,
  hasUpdate,
  normalizeUpdatesPayload,
} from "./model.js";
import {
  batchErrorKey,
  getOperation,
  readVersions,
  runBatch,
} from "./store.js";

const DAY = 86400000;
export const BACKGROUND_KEY = "toolsBackgroundChecks";
export const autoKey = (id) => "toolsAutoUpdate." + id;

export function enabled(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function eligibleUpdates(raw, updates) {
  return TOOL_DEFINITIONS.filter(({ id }) => {
    const tool = raw[id];
    const update = updates[id];
    if (
      id === "ffprobe" ||
      !tool?.ok ||
      tool.skipUpdates ||
      tool.sourceMode === "system" ||
      !update ||
      update.skipUpdates
    )
      return false;
    const current = formatVersion(id, tool.version);
    return current === update.current && hasUpdate(id, current, update.latest);
  });
}

export function startUpdateScheduler() {
  let stopped = false;
  let running = false;
  let timer;
  function schedule(delay) {
    clearTimeout(timer);
    if (!stopped && enabled(BACKGROUND_KEY)) timer = setTimeout(run, delay);
  }
  async function run() {
    if (stopped || running || !enabled(BACKGROUND_KEY)) return;
    if (!navigator.onLine || getOperation()) return schedule(60000);
    running = true;
    let delay = 3600000;
    try {
      const elapsed =
        Date.now() -
        (Number(localStorage.getItem("toolsLastRemoteCheck")) || 0);
      if (elapsed >= 0 && elapsed < DAY) {
        delay = DAY - elapsed;
        return;
      }
      const updates = normalizeUpdatesPayload(
        await window.electron.tools.checkUpdates({}),
      );
      if (
        !updates ||
        updates.error ||
        stopped ||
        !enabled(BACKGROUND_KEY) ||
        getOperation()
      )
        return;
      const raw = await readVersions();
      if (stopped || !enabled(BACKGROUND_KEY) || getOperation()) return;
      const available = eligibleUpdates(raw, updates);
      if (
        !Object.values(updates).some((item) => item.latest && !item.skipUpdates)
      )
        return;
      const targets = available.filter(
        ({ id }) => raw[id].source === "preferred" && enabled(autoKey(id)),
      );
      const manual = available.filter((item) => !targets.includes(item));
      const notify = (key, items, tone) =>
        window.electron.invoke(
          "toast",
          t(key, { items: items.map((item) => item.displayName).join(", ") }),
          tone,
        );
      if (targets.length) {
        const result = await runBatch(
          targets.map((item) => item.id),
          "update",
          {
            allow: (id) =>
              !stopped &&
              navigator.onLine &&
              enabled(BACKGROUND_KEY) &&
              enabled(autoKey(id)),
          },
        );
        if (stopped || !enabled(BACKGROUND_KEY)) return;
        if (result.busy) {
          delay = 300000;
          return;
        }
        const errorKey = batchErrorKey(result);
        if (errorKey) {
          await notify(errorKey, targets, "warning");
        } else {
          const changed = targets.filter(({ id }) =>
            hasUpdate(
              id,
              updates[id].current,
              formatVersion(id, result.raw[id]?.version),
            ),
          );
          if (changed.length)
            await notify("tools.backgroundDone", changed, "success");
        }
      }
      window.dispatchEvent(
        new CustomEvent("tools:updates", { detail: updates }),
      );
      if (manual.length)
        await notify("tools.summary.availableFor", manual, "info");
      localStorage.setItem("toolsLastRemoteCheck", String(Date.now()));
      delay = DAY;
    } catch (error) {
      console.warn("[dependencies] background check failed", error);
    } finally {
      running = false;
      schedule(delay);
    }
  }
  const restart = () => schedule(1500);
  window.addEventListener("tools:schedule", restart);
  window.addEventListener("online", restart);
  restart();
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener("tools:schedule", restart);
    window.removeEventListener("online", restart);
  };
}
