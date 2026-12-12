import { t } from "../i18n.js";
import { getOperation } from "./store.js";
export function bindProgress({ elements, on, cleanups }) {
  let retryTimer;
  cleanups.push(() => clearTimeout(retryTimer));
  const renderProgress = () => {
    clearTimeout(retryTimer);
    const op = getOperation();
    for (const row of elements.list.querySelectorAll(".dependency-row")) {
      const area = row.querySelector(".dependency-row__progress");
      area.hidden = row.dataset.tool !== op?.id;
      if (area.hidden) continue;
      const {
        phase = "prepare",
        bytesWritten,
        contentLength,
        speed,
      } = op.progress || {};
      const bar = area.querySelector("progress");
      if (contentLength) {
        bar.max = contentLength;
        bar.value = bytesWritten;
      } else bar.removeAttribute("value");
      const mb = (value) => (value / 1048576).toFixed(1);
      const size = contentLength ? " / " + mb(contentLength) : "";
      area.querySelector("span").textContent =
        phase === "download"
          ? mb(bytesWritten) + size + " MB · " + mb(speed) + " MB/s"
          : t("tools.phase." + phase);
      if (phase === "retry") {
        const seconds = Math.max(
          0,
          Math.ceil((op.progress.at + op.progress.delay - Date.now()) / 1000),
        );
        area.querySelector("span").textContent = t("tools.phase.retry", {
          seconds,
          attempt: op.progress.attempt,
        });
        if (seconds) retryTimer = setTimeout(renderProgress, 500);
      }
      area.querySelector("button").hidden = !["download", "retry"].includes(
        phase,
      );
    }
  };
  on(window, "tools:progress", renderProgress);
  on(elements.list, "click", async (event) => {
    const button = event.target.closest(".dependency-cancel");
    if (button && getOperation()) {
      button.disabled = true;
      try {
        await window.electron.tools.cancelDependency(getOperation().id);
      } catch (error) {
        console.warn("[dependencies] cancellation failed", error);
      } finally {
        button.disabled = false;
      }
    }
  });

  return { renderProgress };
}
