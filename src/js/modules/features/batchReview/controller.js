import { t } from "../../i18n.js";
import {
  closeRegisteredModal,
  openRegisteredModal,
  registerModal,
} from "../../modalManager.js";
import {
  acquireBodyScrollLock,
  releaseBodyScrollLock,
} from "../../scrollLockManager.js";
import { isSupportedUrl, isValidUrl } from "../../validation.js";
import {
  buildCompactPayload,
  buildCompactQualityOptions,
  buildQualityIntent,
  buildSubtitleQualityOptions,
} from "../../downloadQualityOptions.js";
import { getCurrentDownloaderSelection } from "../../downloaderSelectionCard.js";
import { getVideoInfo } from "../../videoInfoBroker.js";
import { createBatchMetadataLoader } from "./metadata.js";
import { normalizePlaylistItems, parseBatchText } from "./model.js";
import { renderBatchReviewItems } from "./view.js";

const PAGE_SIZE = 100;
const METADATA_DEBOUNCE_MS = 450;
const METADATA_RENDER_DEBOUNCE_MS = 50;
const SCROLL_LOCK_OWNER = "batch-review-modal";
let runtime = null;
let committedDraft = null;

function cloneDraft(draft) {
  if (!draft) return null;
  return {
    mode: draft.mode,
    sourceUrl: draft.sourceUrl || "",
    sourceText: draft.sourceText || "",
    urls: [...(draft.urls || [])],
    items: (draft.items || []).map((item) => ({
      url: item.url,
      mediaPayload: item.mediaPayload || null,
      subtitlePayloads: [...(item.subtitlePayloads || [])],
    })),
    action: draft.action || "",
    confirmed: Boolean(draft.confirmed),
    revision: draft.revision || 0,
  };
}

function createBatchReviewController() {
  const modal = document.getElementById("batch-review-modal");
  if (!modal) return null;
  const elements = {
    title: modal.querySelector('[data-ui="batch-review-title"]'),
    eyebrow: modal.querySelector('[data-ui="batch-review-eyebrow"]'),
    inputWrap: modal.querySelector('[data-ui="batch-review-input-wrap"]'),
    input: modal.querySelector('[data-ui="batch-review-input"]'),
    search: modal.querySelector('[data-ui="batch-review-search"]'),
    filters: [...modal.querySelectorAll('[data-action="batch-review-filter"]')],
    count: modal.querySelector('[data-ui="batch-review-count"]'),
    issues: modal.querySelector('[data-ui="batch-review-issues"]'),
    quality: modal.querySelector('[data-ui="batch-review-quality"]'),
    list: modal.querySelector('[data-ui="batch-review-list"]'),
    pagination: modal.querySelector('[data-ui="batch-review-pagination"]'),
    page: modal.querySelector('[data-ui="batch-review-page"]'),
    previous: modal.querySelector('[data-action="batch-review-prev"]'),
    next: modal.querySelector('[data-action="batch-review-next"]'),
    enqueue: modal.querySelector('[data-action="batch-review-enqueue"]'),
    enqueueLabel: modal.querySelector('[data-ui="batch-review-enqueue-label"]'),
    download: modal.querySelector('[data-action="batch-review-download"]'),
    downloadLabel: modal.querySelector(
      '[data-ui="batch-review-download-label"]',
    ),
  };
  const state = {
    mode: "batch",
    items: [],
    itemOverrides: new Map(),
    sharedSelection: null,
    editingItemId: "",
    duplicates: [],
    unsupported: [],
    selected: new Set(),
    page: 0,
    query: "",
    filter: "all",
    sourceText: "",
    sourceUrl: "",
    revision: 0,
    resolver: null,
    previousFocus: null,
    isOpen: false,
  };
  const unregister = registerModal(modal);
  let metadataTimer = null;
  let metadataDebounceActive = false;
  let renderTimer = null;
  const metadataLoader = createBatchMetadataLoader({ onUpdate: applyMetadata });

  function cancelMetadataTimer() {
    if (metadataTimer !== null) {
      window.clearTimeout(metadataTimer);
      metadataTimer = null;
    }
    metadataDebounceActive = false;
  }

  function cancelScheduledRender() {
    if (renderTimer !== null) {
      window.clearTimeout(renderTimer);
      renderTimer = null;
    }
  }

  function scheduleRender() {
    if (renderTimer !== null) return;
    renderTimer = window.setTimeout(() => {
      renderTimer = null;
      render();
    }, METADATA_RENDER_DEBOUNCE_MS);
  }

  function applyMetadata(url, info) {
    const title = String(info?.title || "").trim();
    const thumbnail = String(info?.thumbnail || "").trim();
    const duration = Math.max(0, Number(info?.duration) || 0);
    const uploader = String(info?.uploader || info?.channel || "").trim();
    const hasPreview = Boolean(title || thumbnail);
    let updated = false;
    state.items.forEach((item) => {
      if (item.url !== url) return;
      if (item.available) {
        item.metadataPending = false;
        item.metadataFailed = !info || !hasPreview;
      }
      if (info) {
        if (title) item.title = title;
        if (thumbnail) item.thumbnail = thumbnail;
        if (duration) item.duration = duration;
        if (uploader) item.uploader = uploader;
      }
      updated = true;
    });
    if (updated) scheduleRender();
  }

  function getItemOverride(item) {
    return state.itemOverrides.get(item.url) || null;
  }

  function findDefaultVideo(options, targetHeight) {
    const videos = options.filter((option) => option.kind === "video");
    if (!videos.length) return options.find((option) => option.kind === "none");
    if (!targetHeight) {
      return [...videos].sort(
        (a, b) => Number(b.fmt?.height || 0) - Number(a.fmt?.height || 0),
      )[0];
    }
    const lower = videos
      .filter((option) => Number(option.fmt?.height || 0) <= targetHeight)
      .sort((a, b) => Number(b.fmt?.height || 0) - Number(a.fmt?.height || 0));
    if (lower.length) return lower[0];
    return [...videos].sort(
      (a, b) => Number(a.fmt?.height || 0) - Number(b.fmt?.height || 0),
    )[0];
  }

  function buildEditorData(info, item) {
    const groups = buildCompactQualityOptions(info, t);
    const subtitleOptions = buildSubtitleQualityOptions(info, t);
    const sharedPayload = state.sharedSelection?.mediaPayload;
    const intent = buildQualityIntent(sharedPayload);
    let video = null;
    let audio = null;
    if (intent?.profileMode === "audio-only") {
      video = groups.videoOptions.find((option) => option.kind === "none");
      audio =
        (intent.audioOutput === "mp3" &&
          groups.audioOptions.find((option) => option.source === "mp3")) ||
        groups.audioOptions.find((option) => option.kind === "audio");
    } else {
      video = findDefaultVideo(groups.videoOptions, intent?.targetHeight || 0);
      if (intent?.profileMode === "video-only") {
        audio = groups.audioOptions.find((option) => option.kind === "none");
      } else if (video?.source === "muxed") {
        audio = groups.audioOptions.find(
          (option) => option.kind === "included",
        );
      } else {
        audio =
          (intent?.audioOutput === "mp3" &&
            groups.audioOptions.find((option) => option.source === "mp3")) ||
          groups.audioOptions.find(
            (option) => option.kind === "audio" && option.source !== "mp3",
          );
      }
    }
    video ||= groups.videoOptions.find((option) => option.kind === "video");
    audio ||= groups.audioOptions.find(
      (option) => option.kind === "audio" && option.source !== "mp3",
    );
    const subtitle = subtitleOptions[0];
    const editor = {
      status: "ready",
      videoOptions: groups.videoOptions.map((option) => ({
        id: option.id,
        kind: option.kind,
        source: option.source,
        title: option.title,
        meta: option.meta,
        disabled: Boolean(option.disabled),
      })),
      audioOptions: groups.audioOptions.map((option) => ({
        id: option.id,
        kind: option.kind,
        source: option.source,
        title: option.title,
        meta: option.meta,
        disabled: Boolean(option.disabled),
      })),
      subtitleOptions: subtitleOptions.map((option) => ({
        id: option.id,
        kind: option.kind,
        title: option.title,
        meta: option.meta,
      })),
      defaults: {
        videoId: video?.id || "",
        audioId: audio?.id || "",
        subtitleId: subtitle?.id || "",
      },
      selected: {
        videoId: video?.id || "",
        audioId: audio?.id || "",
        subtitleId: subtitle?.id || "",
      },
      customized: false,
      mediaChanged: false,
      subtitleChanged: false,
      rawOptions: {
        video: groups.videoOptions,
        audio: groups.audioOptions,
        subtitles: subtitleOptions,
      },
      url: item.url,
    };
    syncEditorCompatibility(editor);
    return editor;
  }

  function syncEditorCompatibility(editor) {
    if (!editor || editor.status !== "ready") return;
    const video = editor.rawOptions.video.find(
      (option) => option.id === editor.selected.videoId,
    );
    const included = editor.rawOptions.audio.find(
      (option) => option.kind === "included",
    );
    const firstAudio = editor.rawOptions.audio.find(
      (option) => option.kind === "audio" && option.source !== "mp3",
    );
    const noAudio = editor.rawOptions.audio.find(
      (option) => option.kind === "none",
    );
    editor.rawOptions.audio.forEach((option) => {
      option.disabled =
        (video?.source === "muxed" && option.kind !== "included") ||
        (video?.source !== "muxed" && option.kind === "included") ||
        (video?.kind === "none" && option.kind === "none");
    });
    if (video?.source === "muxed" && included) {
      editor.selected.audioId = included.id;
    } else if (video?.kind === "none" && noAudio) {
      editor.selected.audioId = firstAudio?.id || noAudio.id;
    } else if (
      video?.source !== "muxed" &&
      editor.rawOptions.audio.find(
        (option) => option.id === editor.selected.audioId,
      )?.kind === "included"
    ) {
      editor.selected.audioId =
        noAudio?.id || firstAudio?.id || editor.selected.audioId;
    }
    editor.audioOptions = editor.rawOptions.audio.map((option) => ({
      id: option.id,
      kind: option.kind,
      source: option.source,
      title: option.title,
      meta: option.meta,
      disabled: Boolean(option.disabled),
    }));
  }

  async function loadItemQuality(item) {
    const revision = state.revision;
    const itemId = item.id;
    item.profileEditor = { status: "loading" };
    state.editingItemId = itemId;
    render();
    try {
      const info = await getVideoInfo(item.url);
      if (
        !state.isOpen ||
        revision !== state.revision ||
        state.editingItemId !== itemId
      ) {
        return;
      }
      if (
        !info?.success ||
        !Array.isArray(info.formats) ||
        !info.formats.length
      ) {
        item.profileEditor = { status: "error" };
      } else {
        item.profileEditor = buildEditorData(info, item);
        const override = getItemOverride(item);
        if (override) {
          const editor = item.profileEditor;
          const payload = override.mediaPayload;
          if (payload) {
            // A combined video/audio selection is serialized as `pair`, while
            // the editor exposes its video and audio tracks as separate
            // options. Match by source format IDs rather than payload type.
            const video = payload.videoFormatId
              ? editor.rawOptions.video.find(
                  (option) =>
                    option.payload?.videoFormatId === payload.videoFormatId,
                )
              : editor.rawOptions.video.find(
                  (option) => option.kind === "none",
                );
            const audio = payload.audioFormatId
              ? editor.rawOptions.audio.find(
                  (option) =>
                    option.payload?.audioFormatId === payload.audioFormatId,
                )
              : editor.rawOptions.audio.find((option) =>
                  payload.type === "muxed"
                    ? option.kind === "included"
                    : option.kind === "none",
                );
            if (video) editor.selected.videoId = video.id;
            if (audio) editor.selected.audioId = audio.id;
            // If source format IDs disappeared, keep the stored override as
            // is until the user actually changes a media control. This avoids
            // replacing it with editor defaults just by changing subtitles.
            editor.mediaChanged = Boolean(video && audio);
          }
          if (override.subtitlePayloads?.length) {
            const subtitle = editor.rawOptions.subtitles.find(
              (option) =>
                option.payload?.subtitleLang ===
                  override.subtitlePayloads[0]?.subtitleLang &&
                option.payload?.subtitleSource ===
                  override.subtitlePayloads[0]?.subtitleSource,
            );
            if (subtitle) editor.selected.subtitleId = subtitle.id;
            editor.subtitleChanged = true;
          }
          editor.customized = true;
          syncEditorCompatibility(editor);
        }
      }
    } catch {
      if (
        state.isOpen &&
        revision === state.revision &&
        state.editingItemId === itemId
      ) {
        item.profileEditor = { status: "error" };
      }
    }
    render();
  }

  function syncItemOverride(item) {
    const editor = item.profileEditor;
    if (!editor || editor.status !== "ready") return;
    const video = editor.rawOptions.video.find(
      (option) => option.id === editor.selected.videoId,
    );
    const audio = editor.rawOptions.audio.find(
      (option) => option.id === editor.selected.audioId,
    );
    const subtitle = editor.rawOptions.subtitles.find(
      (option) => option.id === editor.selected.subtitleId,
    );
    const existing = getItemOverride(item);
    const mediaPayload = editor.mediaChanged
      ? buildCompactPayload({ videoOption: video, audioOption: audio, t })
      : existing?.mediaPayload || null;
    const subtitlePayloads = editor.subtitleChanged
      ? subtitle?.payload
        ? [subtitle.payload]
        : []
      : [...(existing?.subtitlePayloads || [])];
    editor.customized = Boolean(mediaPayload || subtitlePayloads.length);
    if (editor.customized) {
      state.itemOverrides.set(item.url, {
        mediaPayload,
        subtitlePayloads,
      });
    } else {
      state.itemOverrides.delete(item.url);
    }
  }

  function ensureVisibleMetadata(pageItems) {
    if (!state.isOpen || state.mode !== "batch") return;
    const urls = pageItems
      .filter((item) => item.available && item.metadataPending)
      .map((item) => item.url);
    if (urls.length) metadataLoader.ensure(urls);
  }

  const filteredItems = () => {
    const query = state.query.trim().toLowerCase();
    return state.items.filter((item) => {
      if (state.filter === "available" && !item.available) return false;
      if (state.filter === "problems" && item.available) return false;
      if (!query) return true;
      return `${item.title} ${item.url} ${item.uploader}`
        .toLowerCase()
        .includes(query);
    });
  };

  function render({ ensureMetadata = true, resetScroll = false } = {}) {
    const previousScrollTop = elements.list.scrollTop;
    const filtered = filteredItems();
    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    state.page = Math.min(state.page, pageCount - 1);
    const pageItems = filtered.slice(
      state.page * PAGE_SIZE,
      (state.page + 1) * PAGE_SIZE,
    );
    renderBatchReviewItems({
      container: elements.list,
      items: pageItems.map((item) => ({
        ...item,
        profileOverride: Boolean(getItemOverride(item)),
        profileEditor:
          state.editingItemId === item.id ? item.profileEditor : null,
      })),
      selected: state.selected,
      emptyKey: state.items.length
        ? "batchReview.noMatches"
        : "batchReview.empty",
      t,
    });
    elements.list.scrollTop = resetScroll ? 0 : previousScrollTop;
    const selectedCount = state.selected.size;
    elements.count.textContent = t("batchReview.selected", {
      selected: selectedCount,
      total: state.items.filter((item) => item.available).length,
    });
    elements.issues.textContent = t("batchReview.issues", {
      duplicates: state.duplicates.length,
      unsupported: state.unsupported.length,
    });
    const quality = document.getElementById(
      "downloader-output-summary",
    )?.textContent;
    elements.quality.textContent = quality
      ? t("batchReview.sharedQuality", { quality })
      : "";
    elements.quality
      .closest(".batch-review-chip")
      ?.classList.toggle("is-empty", !quality);
    elements.filters.forEach((button) => {
      const active = (button.dataset.filter || "all") === state.filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const isPlaylist = state.mode === "playlist";
    elements.list.classList.toggle(
      "batch-review-modal__list--grid",
      isPlaylist,
    );
    modal.classList.toggle("is-playlist", isPlaylist);
    elements.pagination.hidden = pageCount <= 1;
    elements.page.textContent = t("batchReview.page", {
      page: state.page + 1,
      pages: pageCount,
    });
    elements.previous.disabled = state.page === 0;
    elements.next.disabled = state.page >= pageCount - 1;
    elements.enqueue.disabled = selectedCount === 0;
    elements.download.disabled = selectedCount === 0;
    if (elements.enqueueLabel) {
      elements.enqueueLabel.textContent = t("batchReview.enqueueCount", {
        count: selectedCount,
      });
    }
    if (elements.downloadLabel) {
      elements.downloadLabel.textContent = t("batchReview.downloadCount", {
        count: selectedCount,
      });
    }
    if (ensureMetadata && !metadataDebounceActive) {
      ensureVisibleMetadata(pageItems);
    }
  }

  function syncHeading() {
    elements.eyebrow.textContent = t(
      state.mode === "playlist"
        ? "batchReview.playlistEyebrow"
        : "batchReview.batchEyebrow",
    );
    elements.title.textContent = t(
      state.mode === "playlist"
        ? "batchReview.playlistTitle"
        : "batchReview.batchTitle",
    );
  }

  function setBatchText(text, { immediateMetadata = false } = {}) {
    const parsed = parseBatchText(text, { isValidUrl, isSupportedUrl });
    parsed.valid.forEach((item) => {
      item.metadataPending = true;
      item.metadataFailed = false;
    });
    const previousUrls = new Set(
      state.items
        .filter((item) => state.selected.has(item.id))
        .map((item) => item.url),
    );
    state.sourceText = String(text || "");
    state.items = [
      ...parsed.valid,
      ...parsed.duplicates,
      ...parsed.unsupported,
    ].sort((left, right) => left.index - right.index);
    state.items.forEach((item) => {
      item.profileEditor = null;
      item.profileOverride = Boolean(getItemOverride(item));
    });
    state.duplicates = parsed.duplicates;
    state.unsupported = parsed.unsupported;
    state.selected = new Set(
      state.items
        .filter(
          (item) =>
            item.available &&
            (!previousUrls.size || previousUrls.has(item.url)),
        )
        .map((item) => item.id),
    );
    state.page = 0;
    metadataLoader.reset();
    cancelScheduledRender();
    cancelMetadataTimer();
    if (immediateMetadata || !parsed.valid.length) {
      render({ resetScroll: true });
      return;
    }
    metadataDebounceActive = true;
    metadataTimer = window.setTimeout(() => {
      metadataTimer = null;
      metadataDebounceActive = false;
      render();
    }, METADATA_DEBOUNCE_MS);
    render({ ensureMetadata: false, resetScroll: true });
  }

  function close(result = null) {
    state.isOpen = false;
    cancelMetadataTimer();
    cancelScheduledRender();
    metadataLoader.reset();
    closeRegisteredModal(modal);
    releaseBodyScrollLock(SCROLL_LOCK_OWNER);
    const resolve = state.resolver;
    state.resolver = null;
    resolve?.(result);
    state.previousFocus?.focus?.();
  }

  function submit(action) {
    const selectedItems = state.items.filter(
      (item) => item.available && state.selected.has(item.id),
    );
    const urls = selectedItems.map((item) => item.url);
    if (!urls.length) return;
    const itemProfiles = selectedItems.map((item) => {
      const override = getItemOverride(item);
      return {
        url: item.url,
        mediaPayload: override?.mediaPayload || null,
        subtitlePayloads: [...(override?.subtitlePayloads || [])],
      };
    });
    committedDraft = {
      mode: state.mode,
      sourceUrl: state.sourceUrl,
      sourceText: state.sourceText,
      urls,
      items: itemProfiles,
      action,
      confirmed: true,
      revision: state.revision,
    };
    const result = { mode: state.mode, urls, items: itemProfiles, action };
    close(result);
  }

  function open({ mode, text = "", sourceUrl = "", items = [] }) {
    if (state.resolver) close(null);
    state.isOpen = true;
    state.mode = mode;
    state.sourceUrl = sourceUrl;
    state.revision += 1;
    state.itemOverrides.clear();
    state.editingItemId = "";
    state.sharedSelection = getCurrentDownloaderSelection();
    state.query = "";
    state.page = 0;
    state.filter = "all";
    state.previousFocus = document.activeElement;
    elements.search.value = "";
    elements.inputWrap.hidden = mode !== "batch";
    syncHeading();
    if (mode === "batch") {
      elements.input.value = text;
      setBatchText(text, { immediateMetadata: true });
    } else {
      cancelMetadataTimer();
      cancelScheduledRender();
      metadataLoader.reset();
      state.sourceText = "";
      state.items = normalizePlaylistItems(items);
      state.items.forEach((item) => {
        item.profileEditor = null;
        item.profileOverride = false;
      });
      state.duplicates = [];
      state.unsupported = state.items.filter((item) => !item.available);
      state.selected = new Set(
        state.items.filter((item) => item.available).map((item) => item.id),
      );
      render({ resetScroll: true });
    }
    openRegisteredModal(modal);
    acquireBodyScrollLock(SCROLL_LOCK_OWNER);
    window.setTimeout(
      () => (mode === "batch" ? elements.input : elements.search).focus(),
      0,
    );
    return new Promise((resolve) => {
      state.resolver = resolve;
    });
  }

  const onClick = (event) => {
    const actionElement = event.target.closest("[data-action]");
    const action = actionElement?.dataset.action;
    if (!action) return;
    if (action === "batch-review-cancel") close(null);
    if (action === "batch-review-download") submit("download");
    if (action === "batch-review-enqueue") submit("enqueue");
    if (
      action === "batch-review-edit-quality" ||
      action === "batch-review-retry-quality"
    ) {
      const item = state.items.find(
        (entry) => entry.id === actionElement.dataset.itemId,
      );
      if (!item || !item.available) return;
      if (
        action === "batch-review-edit-quality" &&
        state.editingItemId === item.id &&
        item.profileEditor?.status === "ready"
      ) {
        state.editingItemId = "";
        render();
      } else {
        void loadItemQuality(item);
      }
    }
    if (action === "batch-review-reset-quality") {
      const item = state.items.find(
        (entry) => entry.id === actionElement.dataset.itemId,
      );
      if (!item?.profileEditor || item.profileEditor.status !== "ready") return;
      state.itemOverrides.delete(item.url);
      item.profileEditor.customized = false;
      item.profileEditor.mediaChanged = false;
      item.profileEditor.subtitleChanged = false;
      item.profileEditor.selected = { ...item.profileEditor.defaults };
      render();
    }
    if (action === "batch-review-filter") {
      state.filter = actionElement.dataset.filter || "all";
      state.page = 0;
      metadataLoader.reset();
      render({ resetScroll: true });
    }
    if (action === "batch-review-select-all") {
      state.selected = new Set(
        state.items.filter((item) => item.available).map((item) => item.id),
      );
      render();
    }
    if (action === "batch-review-clear") {
      state.selected.clear();
      render();
    }
    if (action === "batch-review-prev") {
      state.page -= 1;
      metadataLoader.reset();
      render({ resetScroll: true });
    }
    if (action === "batch-review-next") {
      state.page += 1;
      metadataLoader.reset();
      render({ resetScroll: true });
    }
  };
  const onChange = (event) => {
    const select = event.target.closest("select[data-profile-part]");
    if (select) {
      const item = state.items.find(
        (entry) => entry.id === select.dataset.itemId,
      );
      const editor = item?.profileEditor;
      if (!item || !editor || editor.status !== "ready") return;
      const part = select.dataset.profilePart;
      const selectedKey = part === "subtitles" ? "subtitleId" : `${part}Id`;
      editor.selected[selectedKey] = select.value;
      if (part === "subtitles") editor.subtitleChanged = true;
      else {
        editor.mediaChanged = true;
        syncEditorCompatibility(editor);
      }
      syncItemOverride(item);
      render();
      return;
    }
    const id = event.target.dataset.itemId;
    if (!id) return;
    if (event.target.checked) state.selected.add(id);
    else state.selected.delete(id);
    render();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(null);
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [
      ...modal.querySelectorAll(
        "button:not([disabled]), input:not([disabled]), textarea:not([disabled])",
      ),
    ].filter((element) => !element.closest("[hidden]"));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const onInput = () => setBatchText(elements.input.value);
  const onSearch = () => {
    state.query = elements.search.value;
    state.page = 0;
    metadataLoader.reset();
    render({ resetScroll: true });
  };
  const onOverlayClick = (event) => {
    if (event.target === modal) close(null);
  };
  const onLanguageChanged = () => {
    syncHeading();
    render();
  };
  elements.input.addEventListener("input", onInput);
  elements.search.addEventListener("input", onSearch);
  modal.addEventListener("click", onClick);
  modal.addEventListener("change", onChange);
  modal.addEventListener("keydown", onKeydown);
  modal.addEventListener("click", onOverlayClick);
  window.addEventListener("i18n:changed", onLanguageChanged);

  return {
    openBatch: ({ text = "" } = {}) => open({ mode: "batch", text }),
    openPlaylist: ({ sourceUrl = "", items = [] } = {}) =>
      open({ mode: "playlist", sourceUrl, items }),
    getDraft: () => cloneDraft(committedDraft),
    cancel: () => close(null),
    reset: resetBatchReview,
    dispose() {
      close(null);
      metadataLoader.dispose();
      unregister();
      elements.input.removeEventListener("input", onInput);
      elements.search.removeEventListener("input", onSearch);
      modal.removeEventListener("click", onClick);
      modal.removeEventListener("change", onChange);
      modal.removeEventListener("keydown", onKeydown);
      modal.removeEventListener("click", onOverlayClick);
      window.removeEventListener("i18n:changed", onLanguageChanged);
    },
  };
}

function initBatchReviewController() {
  runtime?.dispose?.();
  runtime = createBatchReviewController();
  return runtime;
}

const openBatchReview = (options) =>
  runtime?.openBatch(options) || Promise.resolve(null);
const openPlaylistReview = (options) =>
  runtime?.openPlaylist(options) || Promise.resolve(null);
const getBatchReviewDraft = () => cloneDraft(committedDraft);
function resetBatchReview(reason = "reset") {
  committedDraft = null;
  runtime?.cancel?.();
  window.dispatchEvent(
    new CustomEvent("downloader:batch-reset", { detail: { reason } }),
  );
}

export {
  getBatchReviewDraft,
  initBatchReviewController,
  openBatchReview,
  openPlaylistReview,
  resetBatchReview,
};
