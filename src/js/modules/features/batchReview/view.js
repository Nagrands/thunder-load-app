import { qualityCaption } from "../../downloadQualityOptions.js";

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
    option.textContent = qualityCaption(entry, t).full;
    option.disabled = Boolean(entry.disabled);
    select.appendChild(option);
  });
  if (options.some((entry) => entry.id === selected)) select.value = selected;
  field.append(caption, select);
  return field;
}

function renderEditor(row, item, t) {
  const editor = item.profileEditor;
  if (!editor) return;
  const panel = document.createElement("div");
  panel.className = "batch-review-item__editor";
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
  row.appendChild(panel);
}

function renderBatchReviewItems({ container, items, selected, emptyKey, t }) {
  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "batch-review-panel__empty";
    empty.textContent = t(emptyKey);
    container.appendChild(empty);
    return;
  }
  items.forEach((item) => {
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
    const status = item.metadataPending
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
    if (status) {
      const badge = document.createElement("span");
      badge.className = `batch-review-item__badge batch-review-item__badge--${badgeKind}`;
      badge.textContent = status;
      metaLine.appendChild(badge);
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
    if (item.metadataFailed || !item.available) {
      settings.disabled = false;
      settings.dataset.action = item.available ? "retry-link" : "remove-link";
      settings.textContent = t(item.available ? "batch.retry" : "batch.remove");
      settings.setAttribute("aria-label", settings.textContent);
      settings.removeAttribute("aria-expanded");
    }
    main.append(checkbox, thumb, copy, settings);
    row.appendChild(main);
    if (item.profileEditor) renderEditor(row, item, t);
    row.classList.toggle("is-loading", Boolean(item.metadataPending));
    if (item.metadataPending) row.setAttribute("aria-busy", "true");
    container.appendChild(row);
  });
}

export { renderBatchReviewItems };
