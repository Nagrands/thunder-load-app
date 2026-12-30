import { formatDownloadQueueReason } from "../../downloadErrorUi.js";
import { t } from "../../i18n.js";

export function renderBatchStatus(batches, send) {
  const panel = document.getElementById("queue-batches");
  if (!panel) return;
  const stamp = JSON.stringify([
    document.documentElement.lang,
    t("batch.name"),
    batches,
  ]);
  if (panel._stamp === stamp) return;
  panel._stamp = stamp;
  const focused = panel.contains(document.activeElement)
    ? document.activeElement.dataset.key
    : null;
  panel.replaceChildren();
  batches.forEach((batch, index) => {
    const card = document.createElement("section");
    const title = document.createElement("strong");
    title.textContent = t("batch.name") + " " + (index + 1);
    const progress = document.createElement("progress");
    progress.max = batch.total;
    progress.value = batch.total - batch.checking;
    progress.setAttribute("aria-label", t("batch.name"));
    const counts = document.createElement("span");
    counts.textContent =
      t("batch.summary", batch) +
      (batch.waiting
        ? " · " + t("batch.waiting", { count: batch.waiting })
        : "");
    card.append(title, progress, counts);
    function control(target, action, rowId) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.key = [batch.id, action, rowId].join(":");
      button.textContent = t("batch." + action);
      button.onclick = () =>
        send({ type: "batch-" + action, batchId: batch.id, rowId });
      target.append(button);
    }
    if (batch.deferred) control(card, "start");
    if (batch.checking) control(card, "stop");
    if (batch.errors.length > 1) control(card, "retry");
    control(card, "cancel");
    for (const error of batch.errors) {
      const row = document.createElement("div");
      const label = document.createElement("span");
      label.textContent = "⚠ " + error.title;
      if (error.errorCode)
        label.textContent += " · " + formatDownloadQueueReason(error);
      label.title = label.textContent;
      row.append(label);
      control(row, "retry", error.id);
      control(row, "force", error.id);
      control(row, "cancel", error.id);
      card.append(row);
    }
    panel.append(card);
  });
  if (focused)
    (
      [...panel.querySelectorAll("button")].find(
        (btn) => btn.dataset.key === focused,
      ) || document.getElementById("pulse-queue")
    )?.focus({ preventScroll: true });
}
