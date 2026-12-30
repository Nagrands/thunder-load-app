import { t } from "../../i18n.js";
import { updateDownloadTabProgress } from "../../downloadTabUi.js";

export function aggregateProgress(jobs) {
  if (!jobs.length || jobs.some((job) => !(job.totalBytes > 0))) return null;
  let bytes = 0;
  let total = 0;
  for (const job of jobs) {
    const size = Number(job.totalBytes);
    total += size;
    const loaded = job.downloadedBytes ?? (size * (job.progress || 0)) / 100;
    bytes += Math.min(size, Math.max(0, loaded));
  }
  return Math.round((100 * bytes) / total);
}

export function paintActivity(jobs, formatBytes) {
  const meter = document.getElementById("pulse-progress");
  if (!meter) return;
  const count = jobs.length;
  const value = aggregateProgress(jobs);
  const tab = document.getElementById("app-tab-download");
  tab?.classList.toggle("indeterminate", count > 0 && value === null);
  updateDownloadTabProgress(value, { active: count > 0 });
  meter.hidden = !count;
  if (!count) return;
  const [label, progress, details] = meter.children;
  label.textContent =
    count === 1
      ? jobs[0].title || jobs[0].url
      : t("pulse.active") + " · " + count;
  if (value === null) progress.removeAttribute("value");
  else progress.value = value;
  const speed = jobs.reduce(
    (sum, item) => sum + (Number(item.speedBytesPerSec) || 0),
    0,
  );
  details.textContent = [
    value === null
      ? count === 1
        ? t("queue.stage." + (jobs[0].stage || "prepare"))
        : t("pulse.active") + " · " + count
      : value + "%",
    speed ? formatBytes(speed) + t("pulse.second") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
