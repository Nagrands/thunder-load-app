import { linkedPlaylist } from "./model.js";
import { qualityCaption } from "../../downloadQualityOptions.js";
import { formatDownloadQueueReason } from "../../downloadErrorUi.js";

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0);
  if (!seconds) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = Math.floor(seconds % 60);
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

function createSelect({ label, kind, options = [], selected = "", t }) {
  const field = document.createElement("label");
  field.className = "batch-review-item__field";
  const caption = document.createElement("span");
  caption.textContent = t(`batchReview.editor.${kind}`);
  const select = document.createElement("select");
  select.dataset.profilePart = kind;
  select.setAttribute("aria-label", caption.textContent);
  if (label) select.dataset.itemId = label;
  options.forEach((entry) => {
    const option = document.createElement("option");
    option.value = entry.id || "";
    const caption = qualityCaption(entry, t);
    option.textContent = caption.full;
    option.dataset.caption = caption.primary || caption.full;
    option.disabled = Boolean(entry.disabled);
    select.appendChild(option);
  });
  if (options.some((entry) => entry.id === selected)) select.value = selected;
  const display = document.createElement("span");
  display.className = "batch-format";
  display.textContent = select.selectedOptions[0]?.dataset.caption || "";
  display.setAttribute("aria-hidden", "true");
  field.append(caption, display, select);
  return field;
}

export function renderEditor(panel, item, t) {
  const editor = item.profileEditor;
  if (!editor) return;
  panel.replaceChildren();
  panel.dataset.itemEditor = item.id;

  if (editor.status === "loading") {
    const status = document.createElement("p");
    status.className = "batch-review-item__editor-status";
    status.setAttribute("role", "status");
    status.textContent = t("batchReview.editor.loading");
    panel.appendChild(status);
  } else if (editor.status === "error") {
    const status = document.createElement("p");
    status.className = "batch-review-item__editor-status is-error";
    status.setAttribute("role", "status");
    status.textContent = t("batchReview.editor.error");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.dataset.action = "batch-review-retry-quality";
    retry.dataset.itemId = item.id;
    retry.textContent = t("batchReview.editor.retry");
    panel.append(status, retry);
  } else if (editor.status === "ready") {
    const controls = document.createElement("div");
    controls.className = "batch-review-item__editor-controls";
    controls.append(
      createSelect({
        label: item.id,
        kind: "video",
        options: editor.videoOptions,
        selected: editor.selected.videoId,
        t,
      }),
      createSelect({
        label: item.id,
        kind: "audio",
        options: editor.audioOptions,
        selected: editor.selected.audioId,
        t,
      }),
      createSelect({
        label: item.id,
        kind: "subtitles",
        options: editor.subtitleOptions,
        selected: editor.selected.subtitleId,
        t,
      }),
    );
    panel.appendChild(controls);
    if (editor.warning) {
      const warning = document.createElement("small");
      warning.setAttribute("role", "status");
      warning.textContent = editor.warning;
      panel.append(warning);
    }

    const actions = document.createElement("div");
    actions.className = "batch-review-item__editor-actions";
    const status = document.createElement("span");
    status.className = "batch-review-item__editor-status";
    status.textContent = editor.customized
      ? t("batchReview.editor.custom")
      : t("batchReview.editor.inherited");
    actions.appendChild(status);
    if (editor.customized) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.dataset.action = "batch-review-reset-quality";
      reset.dataset.itemId = item.id;
      reset.textContent = t("batchReview.editor.reset");
      actions.appendChild(reset);
    }
    panel.appendChild(actions);
  }
}

function renderBatchReviewItems({
  container,
  items,
  selected,
  emptyKey,
  t,
  groups = new Map(),
}) {
  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "batch-review-panel__empty";
    empty.textContent = t(emptyKey);
    container.appendChild(empty);
    return;
  }
  const shown = new Set();
  items.forEach((item) => {
    const group = groups.get(item.groupId || "links");
    if (group && !shown.has(group.id)) {
      shown.add(group.id);
      const head = document.createElement("div");
      head.className = "batch-group";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.dataset.action = "select-group";
      check.dataset.itemId = group.id;
      check.setAttribute("aria-label", group.title);
      const available = group.items.filter(
        (i) => i.available && !i.metadataFailed,
      );
      const n = available.filter((i) => selected.has(i.id)).length;
      check.disabled = !available.length;
      check.checked = n > 0 && n === available.length;
      check.indeterminate = n > 0 && !check.checked;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.dataset.action = "toggle-group";
      toggle.dataset.itemId = group.id;
      toggle.setAttribute("aria-expanded", String(!group.collapsed));
      const arrow = document.createElement("i");
      arrow.dataset.lucide = group.collapsed ? "chevron-right" : "chevron-down";
      toggle.append(arrow, group.title);
      const count = document.createElement("small");
      count.textContent = n + " / " + group.items.length;
      head.append(check, toggle, count);
      container.append(head);
    }
    if (group?.collapsed) return;
    const row = document.createElement("div");
    row.className = "batch-review-item";
    row.setAttribute("role", "listitem");
    row.classList.toggle("is-unavailable", !item.available);
    row.classList.toggle("is-selected", selected.has(item.id));

    const main = document.createElement("div");
    main.className = "batch-review-item__main";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selected.has(item.id);
    checkbox.disabled = !item.available;
    checkbox.dataset.itemId = item.id;
    checkbox.setAttribute(
      "aria-label",
      t("batchReview.selectItem", {
        title: item.title || item.url,
      }),
    );

    const thumb = document.createElement("span");
    thumb.className = "batch-review-item__thumb";
    const fallback = document.createElement("i");
    fallback.className =
      item.metadataPending && !item.thumbnail
        ? "fa-solid fa-circle-notch fa-spin"
        : "fa-solid fa-film";
    fallback.setAttribute("aria-hidden", "true");
    thumb.appendChild(fallback);
    if (item.thumbnail) {
      const image = document.createElement("img");
      image.src = item.thumbnail;
      image.alt = "";
      image.loading = "lazy";
      image.addEventListener("error", () => image.remove());
      thumb.appendChild(image);
    }

    const copy = document.createElement("span");
    copy.className = "batch-review-item__copy";
    const title = document.createElement("strong");
    title.textContent = item.title || item.url;
    const meta = document.createElement("small");
    const status = item.duplicate
      ? t("batchReview.status.duplicate")
      : item.reason
        ? t("batchReview.status." + item.reason)
        : item.metadataPending
          ? t("batchReview.status.loading")
          : item.metadataFailed
            ? t("batchReview.status.metadataFailed")
            : item.reviewStatus && item.reviewStatus !== "valid"
              ? t(`batchReview.status.${item.reviewStatus}`)
              : "";
    const badgeKind = item.metadataPending
      ? "loading"
      : item.metadataFailed
        ? "metadata-failed"
        : item.reviewStatus;
    meta.textContent = [
      `#${item.index}`,
      item.uploader,
      formatDuration(item.duration),
    ]
      .filter(Boolean)
      .join(" · ");
    const metaLine = document.createElement("span");
    metaLine.className = "batch-review-item__meta";
    metaLine.appendChild(meta);
    if (item.warning) {
      const warning = document.createElement("span");
      warning.className = "batch-review-item__warning";
      warning.textContent = item.warning;
      metaLine.appendChild(warning);
    }
    if (item.available && !item.groupId && linkedPlaylist(item.rawUrl)) {
      const link = document.createElement("button");
      link.type = "button";
      link.dataset.action = "open-playlist";
      link.dataset.itemId = item.id;
      link.textContent = t("batch.openPlaylist");
      metaLine.append(link);
    }
    const indicator = document.createElement("span");
    indicator.className = "batch-indicator";
    if (status || item.available) {
      const badge = document.createElement("span");
      badge.className = `batch-review-item__badge batch-review-item__badge--${badgeKind}`;
      if (item.duplicate) badge.className = "batch-review-item__badge";
      if (!status || (item.metadataPending && !item.duplicate)) {
        badge.className = "batch-state";
        badge.classList.toggle("checking", !!item.metadataPending);
        badge.textContent = item.metadataPending ? "" : "✓";
        badge.setAttribute("role", "img");
        badge.setAttribute("aria-label", status || t("batch.ready"));
      } else badge.textContent = status;
      if (item.failureReason) {
        badge.textContent = formatDownloadQueueReason({
          errorCode: item.failureReason,
        });
        badge.title = badge.textContent;
      }
      indicator.append(badge);
    }
    copy.append(title, metaLine);

    const settings = document.createElement("button");
    settings.type = "button";
    settings.className = "batch-review-item__settings";
    settings.dataset.action = "batch-review-edit-quality";
    settings.dataset.itemId = item.id;
    settings.disabled = !item.available;
    settings.setAttribute("aria-expanded", String(Boolean(item.profileEditor)));
    settings.setAttribute(
      "aria-label",
      t("batchReview.editor.open", { title: item.title || item.url }),
    );
    settings.textContent = item.profileOverride
      ? "✎ " + t("batchReview.editor.custom")
      : t("batchReview.editor.shared");

    const editor = item.selection;
    if (editor) {
      const video = editor.videoOptions.find(
        (o) => o.id === editor.selected.videoId,
      );
      const audio = editor.audioOptions.find(
        (o) => o.id === editor.selected.audioId,
      );
      const option = video?.kind === "video" ? video : audio;
      if (option)
        settings.textContent =
          (item.profileOverride ? "✎ " : "") +
          qualityCaption(option, t).primary;
    }
    settings.setAttribute("aria-haspopup", "dialog");
    if (!item.profileOverride) {
      settings.title = settings.textContent;
      const dots = document.createElement("i");
      dots.dataset.lucide = "ellipsis";
      settings.replaceChildren(dots);
    }
    if (item.metadataFailed || !item.available) {
      settings.disabled = false;
      settings.dataset.action = item.available ? "retry-link" : "remove-link";
      settings.textContent = t(item.available ? "batch.retry" : "batch.remove");
      settings.setAttribute("aria-label", settings.textContent);
      settings.removeAttribute("aria-expanded");
    }
    main.append(checkbox, thumb, copy, indicator, settings);
    row.appendChild(main);

    row.classList.toggle("is-loading", Boolean(item.metadataPending));
    if (item.metadataPending) row.setAttribute("aria-busy", "true");
    container.appendChild(row);
  });
  const api = window.lucide;
  if (api?.createIcons) api.createIcons({ icons: api.icons, root: container });
}

export { renderBatchReviewItems };
