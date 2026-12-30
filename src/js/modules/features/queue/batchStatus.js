import { formatDownloadQueueReason } from "../../downloadErrorUi.js";
import { t } from "../../i18n.js";
import { openQueueOverflow } from "./actionMenu.js";

function summary(batches) {
  const sum = (key) => batches.reduce((n, b) => n + b[key], 0);
  const errors = batches.reduce((n, b) => n + b.errors.length, 0);
  const checking = sum("checking"),
    waiting = sum("waiting");
  return [
    t("batch.summary", { added: sum("added"), total: sum("total") }),
    checking && t("batch.checking", { count: checking }),
    waiting && t("batch.waiting", { count: waiting }),
    errors && "⚠ " + errors,
  ]
    .filter(Boolean)
    .join(" · ");
}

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
  const expanded = new Set(
    [...panel.querySelectorAll('[aria-expanded="true"]')].map(
      (el) => el.dataset.key,
    ),
  );
  panel.replaceChildren();
  function button(parent, key, label, click) {
    const el = document.createElement("button");
    el.type = "button";
    el.dataset.key = key;
    el.textContent = label;
    el.onclick = click;
    parent.append(el);
    return el;
  }
  function toggle(parent, key, label, content) {
    const el = button(parent, key, label, () => {
      setOpen(content.hidden);
      // The pinned summary may be opened from the bottom of the queue.
      if (!content.hidden && parent.parentElement === panel) {
        const deck = panel.closest(".pulse-deck");
        if (deck) deck.scrollTop = 0;
      }
    });
    el.title = label;
    function setOpen(open) {
      content.hidden = !open;
      el.setAttribute("aria-expanded", String(open));
    }
    setOpen(expanded.has(key));
  }
  function menu(parent, batch, actions, rowId) {
    const key = JSON.stringify([batch.id, rowId]);
    const run = (action) =>
      send({ type: "batch-" + action, batchId: batch.id, rowId });
    if (rowId != null)
      button(parent, key + "retry", t("batch.retry"), () => run("retry"));
    const more = button(parent, key, "⋯", () =>
      openQueueOverflow(
        more,
        actions.map((id) => ({
          id,
          labelKey: "batch." + id,
          danger: id === "cancel",
          run: () => run(id),
        })),
      ),
    );
    more.setAttribute("aria-label", t("queue.menu.open"));
    more.setAttribute("aria-haspopup", "menu");
  }
  let list = panel;
  if (batches.length > 1) {
    const head = document.createElement("section");
    list = document.createElement("div");
    toggle(
      head,
      "all",
      t("batch.group", { count: batches.length }) + " · " + summary(batches),
      list,
    );
    panel.append(head, list);
  }
  batches.forEach((batch, index) => {
    const head = document.createElement("section"),
      rows = document.createElement("div");
    const label =
      t("batch.name") + " " + (index + 1) + " · " + summary([batch]);
    if (batch.errors.length) toggle(head, "batch:" + batch.id, label, rows);
    else {
      const text = document.createElement("span");
      text.textContent = label;
      head.append(text);
    }
    const actions = [];
    if (batch.deferred) actions.push("start");
    if (batch.checking) actions.push("stop");
    if (batch.errors.length > 1) actions.push("retry");
    menu(head, batch, [...actions, "cancel"]);
    list.append(head, rows);
    for (const error of batch.errors) {
      const row = document.createElement("section"),
        title = document.createElement("span");
      title.textContent =
        "⚠ " +
        error.title +
        (error.errorCode ? " · " + formatDownloadQueueReason(error) : "");
      title.title = title.textContent;
      row.append(title);
      menu(row, batch, ["force", "cancel"], error.id);
      rows.append(row);
    }
  });
  if (focused)
    (
      [...panel.querySelectorAll("button")].find(
        (el) => el.dataset.key === focused && !el.closest("[hidden]"),
      ) ||
      panel.querySelector("button") ||
      document.getElementById("pulse-queue")
    )?.focus({ preventScroll: true });
}
