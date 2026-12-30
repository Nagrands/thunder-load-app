import { t } from "../../i18n.js";
import { isSupportedUrl, isValidUrl } from "../../validation.js";
import {
  initialProfile,
  commonMedia,
  sharedSubtitles,
  createEditor,
  resolveItem,
} from "./profile.js";
import { getVideoInfo } from "../../videoInfoBroker.js";
import { createBatchMetadataLoader } from "./metadata.js";
import { createBatchPopup } from "./popup.js";
import {
  canonicalizeBatchUrl,
  extractBatchUrls,
  linkedPlaylist,
  reconcileSources,
  playlistRows,
  uniqueSelection,
  parseBatchText,
} from "./model.js";
import { renderEditor, renderBatchReviewItems } from "./view.js";

const PAGE_SIZE = 100;
const METADATA_DEBOUNCE_MS = 450;
const METADATA_RENDER_DEBOUNCE_MS = 50;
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
  const panel = document.getElementById("batch-review-panel");
  if (!panel) return null;
  const elements = {
    title: panel.querySelector('[data-ui="batch-review-title"]'),
    eyebrow: panel.querySelector('[data-ui="batch-review-eyebrow"]'),
    inputWrap: panel.querySelector('[data-ui="batch-review-input-wrap"]'),
    input: panel.querySelector('[data-ui="batch-review-input"]'),
    search: panel.querySelector('[data-ui="batch-review-search"]'),
    filters: [...panel.querySelectorAll('[data-action="batch-review-filter"]')],
    count: panel.querySelector('[data-ui="batch-review-count"]'),
    issues: panel.querySelector('[data-ui="batch-review-issues"]'),
    quality: panel.querySelector('[data-ui="batch-review-quality"]'),
    subtitles: panel.querySelector('[data-ui="batch-review-subtitles"]'),
    list: panel.querySelector('[data-ui="batch-review-list"]'),
    pagination: panel.querySelector('[data-ui="batch-review-pagination"]'),
    page: panel.querySelector('[data-ui="batch-review-page"]'),
    previous: panel.querySelector('[data-action="batch-review-prev"]'),
    next: panel.querySelector('[data-action="batch-review-next"]'),
    enqueue: panel.querySelector('[data-action="batch-review-enqueue"]'),
    enqueueLabel: panel.querySelector('[data-ui="batch-review-enqueue-label"]'),
    download: panel.querySelector('[data-action="batch-review-download"]'),
    downloadLabel: panel.querySelector(
      '[data-ui="batch-review-download-label"]',
    ),
  };
  const folded = new Set();
  const state = {
    mode: "batch",
    items: [],
    itemOverrides: new Map(),
    profile: null,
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
  const actionButton = (name) =>
    panel.querySelector('[data-action="' + name + '"]');
  const searchTools = panel.querySelector("#batch-search-tools");
  const sourceSummary = panel.querySelector('[data-ui="source-summary"]');
  const profileLabel = panel.querySelector('[data-ui="profile-label"]');
  const itemMenu = document.createElement("div");
  itemMenu.className = "batch-popup batch-review-item__editor";
  itemMenu.setAttribute("popover", "manual");
  itemMenu.setAttribute("role", "dialog");
  itemMenu.hidden = true;
  panel.append(itemMenu);
  let editorVersion = null;
  const popup = createBatchPopup((menu) => {
    if (menu === itemMenu) {
      state.editingItemId = "";
      editorVersion = null;
      itemMenu.replaceChildren();
    }
  });
  function syncEditor() {
    const item = state.items.find((i) => i.id === state.editingItemId);
    if (!item?.profileEditor) {
      if (popup.active() === itemMenu) popup.close();
      else popup.position();
      return;
    }
    const anchor = () =>
      elements.list.querySelector(
        '[data-action="batch-review-edit-quality"][data-item-id="' +
          item.id +
          '"]',
      );
    if (!anchor()) {
      popup.close();
      state.editingItemId = "";
      return;
    }
    const editor = item.profileEditor;
    const version = JSON.stringify([
      item.id,
      editor.status,
      editor.selected,
      editor.customized,
      editor.warning,
    ]);
    const opening = popup.active() !== itemMenu;
    const focusPart = itemMenu.contains(document.activeElement)
      ? document.activeElement.dataset.profilePart
      : null;
    if (version !== editorVersion) {
      renderEditor(itemMenu, item, t);
      itemMenu.setAttribute(
        "aria-label",
        t("batchReview.editor.open", { title: item.title }),
      );
      editorVersion = version;
    }
    popup.show(itemMenu, anchor);
    if (opening || focusPart || document.activeElement === document.body) {
      const target =
        focusPart &&
        itemMenu.querySelector('[data-profile-part="' + focusPart + '"]');
      (target || itemMenu.querySelector("select,button"))?.focus({
        preventScroll: true,
      });
    }
  }
  let editingExisting = false;
  function showSource(editing) {
    editingExisting = editing && state.items.length > 0;
    panel.classList.toggle("editing-source", editing);
    const surface = panel.querySelector(".batch-surface");
    if (surface) surface.inert = editingExisting;
    elements.inputWrap.hidden = !editing;
    if (actionButton("edit-links")) actionButton("edit-links").hidden = editing;
    if (actionButton("cancel-edit"))
      actionButton("cancel-edit").hidden = !editingExisting;
    if (editing) elements.input.focus();
  }
  function applySource() {
    if (elements.input.value !== state.sourceText)
      setBatchText(elements.input.value, { immediateMetadata: true });
    showSource(!state.items.length);
    if (state.items.length) actionButton("edit-links")?.focus();
  }
  function setSearch(open) {
    if (searchTools) searchTools.hidden = !open;
    actionButton("toggle-search")?.setAttribute("aria-expanded", String(open));
    if (open) {
      expandList(true);
      elements.search.focus();
    } else {
      state.query = elements.search.value = "";
      state.filter = "all";
      state.page = 0;
    }
  }
  const disclosure = panel.querySelector(".batch-disclosure");
  function expandList(expanded) {
    panel.classList.toggle("is-folded", !expanded);
    disclosure?.setAttribute("aria-expanded", String(expanded));
  }
  const toggleList = () => expandList(panel.classList.contains("is-folded"));
  disclosure?.addEventListener("click", toggleList);
  const fileInput = panel.querySelector('[data-ui="batch-file"]');
  const fileError = panel.querySelector('[data-ui="batch-file-error"]');
  async function importText() {
    const file = fileInput.files[0];
    if (!file) return;
    const revision = state.revision;
    fileInput.value = "";
    fileError.textContent = "";
    try {
      if (file.size > 2 * 1024 * 1024) throw new RangeError();
      const text = await file.text();
      if (!state.isOpen || revision !== state.revision) return;
      elements.input.value = [elements.input.value.trim(), text.trim()]
        .filter(Boolean)
        .join("\n");
      setBatchText(elements.input.value, { immediateMetadata: true });
      expandList(true);
      showSource(!state.items.length);
      if (state.items.length >= 2) disclosure.focus();
    } catch {
      if (state.isOpen && revision === state.revision)
        fileError.textContent = t("hero.fileError");
    }
  }
  fileInput?.addEventListener("change", importText);
  const host = panel.closest(".input-container");
  let metadataTimer = null;
  let renderTimer = null;
  let editorRequest;
  const metadataLoader = createBatchMetadataLoader({
    async getInfo(url, options) {
      return getVideoInfo(url, options);
    },
    onUpdate: applyMetadata,
  });

  function cancelMetadataTimer() {
    if (metadataTimer !== null) {
      window.clearTimeout(metadataTimer);
      metadataTimer = null;
    }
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

  function applyMetadata(url, info, reason) {
    const source = state.items.find(
      (i) => i.url === url && i.available && !i.groupId,
    );
    if (source && (info?.isPlaylist || info?.playlistItems?.length)) {
      const rows = playlistRows(
        info.playlistItems,
        source.id,
        info.title || source.url,
      );
      const checked = state.selected.delete(source.id);
      const resolved = new Map(
        state.items
          .filter((i) => i.available && !i.metadataPending)
          .map((i) => [i.url, i]),
      );
      if (!rows.length)
        rows.push({
          ...source,
          available: false,
          metadataPending: false,
          reviewStatus: "unavailable",
          title: info.title || url,
        });
      state.items.splice(state.items.indexOf(source), 1, ...rows);
      for (const row of rows) {
        row.sourceKey = source.url;
        const known = resolved.get(row.url);
        if (known && row.available) {
          row.profileEditor = known.profileEditor;
          row.metadataPending = false;
          row.metadataFailed = known.metadataFailed;
        }
        if (!row.available) state.unsupported.push(row);
        else if (checked && !row.metadataFailed) state.selected.add(row.id);
      }
      scheduleRender();
      return;
    }
    const title = String(info?.title || "").trim();
    const thumbnail = String(info?.thumbnail || "").trim();
    const duration = Math.max(0, Number(info?.duration) || 0);
    const uploader = String(info?.uploader || info?.channel || "").trim();

    let updated = false;
    state.items.forEach((item) => {
      if (item.url !== url) return;
      item.failureReason = reason;
      if (item.available) {
        if (info?.formats?.length && item.profileEditor?.status !== "ready") {
          item.profileEditor = createEditor(info);
          itemProfile(item);
        }
        recordCheck(
          item,
          !!info?.formats?.length || item.profileEditor?.status === "ready",
        );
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

  function itemProfile(item) {
    if (item.profileEditor?.status === "ready") {
      return resolveItem(
        item.profileEditor,
        getItemOverride(item) || {},
        state.profile,
      );
    }
    return {
      mediaPayload: commonMedia(state.profile),
      subtitlePayloads: sharedSubtitles(state.profile),
    };
  }

  async function loadItemQuality(item) {
    const revision = state.revision;
    const itemId = item.id;
    item.profileEditor = { status: "loading" };
    state.editingItemId = itemId;
    render();
    editorRequest?.abort();
    editorRequest = new AbortController();
    const { signal } = editorRequest;
    try {
      const info = await getVideoInfo(item.url, { signal });
      if (
        signal.aborted ||
        !state.isOpen ||
        revision !== state.revision ||
        state.editingItemId !== itemId
      ) {
        return;
      }
      if (info?.success && Array.isArray(info.formats) && info.formats.length) {
        item.profileEditor = createEditor(info);
        itemProfile(item);
      } else if (item.profileEditor?.status !== "ready") {
        item.profileEditor = { status: "error" };
      }
    } catch {
      if (
        signal.aborted ||
        !state.isOpen ||
        revision !== state.revision ||
        state.editingItemId !== itemId
      )
        return;
      if (item.profileEditor?.status !== "ready")
        item.profileEditor = { status: "error" };
    }
    recordCheck(item, item.profileEditor.status === "ready");
    render();
  }

  let metadataEnabled = false;
  function ensureBatchMetadata() {
    if (
      !state.isOpen ||
      (state.mode !== "batch" && !state.items.some((i) => i.metadataPending))
    )
      return;
    metadataLoader.ensure(
      state.items
        .filter((item) => item.available && item.metadataPending)
        .map((item) => item.url),
    );
  }

  function recordCheck(item, ready) {
    item.metadataPending = false;
    item.metadataFailed = !ready;
    if (!ready && item.choice !== true) {
      item.autoExcluded = state.selected.delete(item.id) || item.autoExcluded;
    } else if (ready && item.autoExcluded && item.choice !== false) {
      state.selected.add(item.id);
      item.autoExcluded = false;
    }
  }

  function retry(items) {
    for (const item of items) {
      if (!item.metadataFailed) continue;
      metadataLoader.retry(item.url);
      item.failureReason = null;
      item.metadataPending = true;
      item.metadataFailed = false;
      item.profileEditor = null;
    }
    metadataEnabled = true;
    render();
  }

  const filteredItems = () => {
    const query = state.query.trim().toLowerCase();
    return state.items.filter((item) => {
      const problem = !item.available || item.metadataFailed;
      if (state.filter === "available" && problem) return false;
      if (state.filter === "problems" && !problem) return false;
      if (!query) return true;
      return `${item.title} ${item.url} ${item.uploader}`
        .toLowerCase()
        .includes(query);
    });
  };

  function render({ resetScroll = false } = {}) {
    if (!state.isOpen) return;
    const active = document.activeElement;
    const restoreFocus = elements.list.contains(active);
    const previousScrollTop = elements.list.scrollTop;
    const visible = filteredItems();
    const groups = new Map();
    const grouped = state.items.some((i) => i.groupId);
    if (grouped) {
      for (const item of state.items) {
        const id = item.groupId || "links";
        if (!groups.has(id))
          groups.set(id, {
            id,
            title: item.groupTitle || t("batch.links"),
            items: [],
            collapsed: folded.has(id) && !state.query,
          });
        groups.get(id).items.push(item);
      }
    }
    const matches = new Set(visible);
    const filtered = grouped
      ? [...groups.values()].flatMap((group) => {
          const rows = group.items.filter((i) => matches.has(i));
          return group.collapsed ? rows.slice(0, 1) : rows;
        })
      : visible;
    const playlists = [...groups.values()].filter((g) => g.id !== "links");
    const single = groups.size === 1 && playlists.length === 1;
    if (single) {
      elements.title.textContent = playlists[0].title;
      playlists[0].title = t("batch.allVideos");
    } else syncHeading();
    if (sourceSummary) {
      const links = state.items.filter((i) => !i.groupId).length;
      sourceSummary.textContent =
        [
          links && t("batch.sourceLinks") + " · " + links,
          playlists.length && t("batch.sourceLists") + " · " + playlists.length,
        ]
          .filter(Boolean)
          .join("   /   ") || t("batch.add");
    }
    if (profileLabel)
      profileLabel.textContent = [
        elements.quality.selectedOptions[0]?.textContent,
        elements.subtitles.value &&
          "CC " + elements.subtitles.value.toUpperCase(),
      ]
        .filter(Boolean)
        .join(" · ");
    const chosen = uniqueSelection(state.items, state.selected);
    const chosenSet = new Set(chosen);
    const duplicates = new Set(
      state.items.filter((i) => state.selected.has(i.id) && !chosenSet.has(i)),
    );
    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    state.page = Math.min(state.page, pageCount - 1);
    const pageItems = filtered.slice(
      state.page * PAGE_SIZE,
      (state.page + 1) * PAGE_SIZE,
    );
    renderBatchReviewItems({
      container: elements.list,
      groups,
      items: pageItems.map((item) => ({
        ...item,
        duplicate: duplicates.has(item),
        selection:
          item.profileEditor?.status === "ready" ? item.profileEditor : null,
        profileOverride: Boolean(getItemOverride(item)),
        warning:
          state.editingItemId === item.id ? "" : item.profileEditor?.warning,
        profileEditor:
          state.editingItemId === item.id ? item.profileEditor : null,
      })),
      selected: state.selected,
      emptyKey: state.items.length
        ? "batchReview.noMatches"
        : state.mode === "playlist"
          ? "batch.emptyPlaylist"
          : "batchReview.empty",
      t,
    });
    if (restoreFocus) {
      const match = [...elements.list.querySelectorAll("[data-item-id]")].find(
        (node) =>
          node.tagName === active.tagName &&
          node.dataset.itemId === active.dataset.itemId &&
          node.dataset.profilePart === active.dataset.profilePart &&
          node.dataset.action === active.dataset.action,
      );
      match?.focus({ preventScroll: true });
    }
    elements.list.scrollTop = resetScroll ? 0 : previousScrollTop;
    syncEditor();
    if (metadataEnabled) ensureBatchMetadata();
    const failed = state.items.filter((i) => i.metadataFailed).length;
    const pending = state.items.filter((i) => i.metadataPending).length;
    const many = state.items.length > 1;
    panel.classList.toggle("single-link", !many);
    const retryAll = panel.querySelector('[data-action="retry-errors"]');
    if (retryAll) retryAll.hidden = !failed;
    const counter = panel.querySelector(".batch-progress");
    if (counter)
      counter.textContent = pending
        ? t("batch.progress", {
            done: state.items.length - pending,
            total: state.items.length,
          })
        : "";
    const selectedCount = chosen.length;
    const progress = panel.querySelector("progress");
    if (progress) {
      progress.max = state.items.length || 1;
      progress.value = state.items.length - pending;
      progress.hidden = !pending;
    }
    elements.count.textContent = t("batchReview.selected", {
      selected: selectedCount,
      total: state.items.filter((item) => item.available).length,
    });
    elements.issues.textContent = t("batchReview.issues", {
      duplicates: state.duplicates.length + duplicates.size,
      unsupported: state.unsupported.length,
    });
    if (failed)
      elements.issues.textContent = [
        state.duplicates.length || duplicates.size || state.unsupported.length
          ? elements.issues.textContent
          : "",
        t("batch.failures", { count: failed }),
      ]
        .filter(Boolean)
        .join(" · ");
    elements.issues
      .closest(".batch-review-chip")
      ?.classList.toggle(
        "is-empty",
        !failed &&
          !duplicates.size &&
          !state.duplicates.length &&
          !state.unsupported.length,
      );
    elements.filters.forEach((button) => {
      const active = (button.dataset.filter || "all") === state.filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const isPlaylist = state.mode === "playlist";
    elements.list.classList.toggle("batch-review-panel__list--grid", false);
    panel.classList.toggle("is-playlist", isPlaylist);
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
      elements.enqueueLabel.textContent = t("batch.queueShort");
    }
    if (elements.downloadLabel) {
      elements.downloadLabel.textContent = t("batchReview.downloadCount", {
        count: selectedCount,
      });
    }
  }

  function syncHeading() {
    elements.eyebrow.textContent = t(
      state.mode === "playlist"
        ? "batchReview.playlistEyebrow"
        : "batchReview.batchEyebrow",
    );
    elements.title.textContent = t(
      state.mode === "playlist" ? "batchReview.playlistTitle" : "batch.title",
    );
  }

  function setBatchText(text, { immediateMetadata = false } = {}) {
    state.revision += 1;
    state.editingItemId = "";
    popup.close();
    folded.clear();
    const parsed = parseBatchText(text, {
      isValidUrl(url) {
        if (!isValidUrl(url)) return false;
        const { hostname } = new URL(url);
        return hostname.includes(".") || hostname === "localhost";
      },
      isSupportedUrl,
    });
    const next = reconcileSources(parsed, state.items, state.selected);
    state.items = next.rows;
    state.selected = next.selected;
    state.sourceText = text;
    state.sourceUrl = "";
    state.mode = "batch";
    state.duplicates = parsed.duplicates;
    state.unsupported = next.rows.filter(
      (i) => !i.available && i.reviewStatus !== "duplicate",
    );
    setSearch(false);
    state.page = 0;
    editorRequest?.abort();
    metadataLoader.reset();
    cancelScheduledRender();
    cancelMetadataTimer();
    metadataEnabled = false;
    render({ resetScroll: true });
    if (!parsed.valid.length) return;
    if (immediateMetadata) {
      metadataEnabled = true;
      ensureBatchMetadata();
    } else {
      metadataTimer = window.setTimeout(() => {
        metadataTimer = null;
        metadataEnabled = true;
        ensureBatchMetadata();
      }, METADATA_DEBOUNCE_MS);
    }
  }

  function close(result = null) {
    if (!state.isOpen) return;
    popup.close();
    panel.inert = false;
    if (!result) committedDraft = null;
    state.isOpen = false;
    cancelMetadataTimer();
    cancelScheduledRender();
    editorRequest?.abort();
    metadataLoader.reset();
    panel.hidden = true;
    elements.list.replaceChildren();
    state.items = [];
    state.itemOverrides.clear();
    state.selected.clear();
    state.duplicates = [];
    state.unsupported = [];
    const destination = panel.querySelector(".download-destination");
    if (destination)
      host?.querySelector(".preview-submit")?.append(destination);
    host?.classList.remove("is-reviewing-batch");
    const resolve = state.resolver;
    state.resolver = null;
    resolve?.(result);
    if (
      panel.contains(document.activeElement) ||
      document.activeElement === document.body
    )
      state.previousFocus?.focus?.();
  }

  function submit(action) {
    if (panel.inert) return;
    const selectedItems = uniqueSelection(state.items, state.selected);
    const urls = selectedItems.map((item) => item.url);
    if (!urls.length) return;
    const itemProfiles = selectedItems.map((item) => ({
      url: item.url,
      ...itemProfile(item),
    }));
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
    if (window.electron?.mainQueue) {
      result.batchId = crypto.randomUUID();
      const selectedSet = new Set(selectedItems);
      result.rows = state.items
        .filter(
          (item) =>
            item.available &&
            (selectedSet.has(item) ||
              (item.autoExcluded &&
                item.metadataFailed &&
                item.choice !== false)),
        )
        .map((item) => ({
          url: item.url,
          title: item.title,
          ready:
            !item.metadataPending &&
            !item.metadataFailed &&
            item.profileEditor?.status === "ready",
          failed: !!item.metadataFailed,
          errorCode: item.failureReason,
          ...itemProfile(item),
        }));
      panel.inert = true;
      result.settle = (ok) => {
        panel.inert = false;
        if (!ok) committedDraft = null;
      };
    }
    // Keep the editable draft until the queue accepts it. A rejected
    // submission can be corrected without losing the user's overrides.
    if (state.resolver) {
      state.resolver(result);
      state.resolver = null;
    } else {
      window.dispatchEvent(
        new CustomEvent("downloader:batch-reviewed", { detail: result }),
      );
    }
  }

  function open({ mode, text = "", sourceUrl = "", items = [], title }) {
    folded.clear();
    if (state.isOpen) close(null);
    committedDraft = null;
    state.isOpen = true;
    state.mode = mode;
    setSearch(false);
    state.sourceUrl = sourceUrl;
    state.revision += 1;
    state.itemOverrides.clear();
    state.editingItemId = "";
    state.items = [];
    state.selected.clear();
    state.profile = initialProfile();
    elements.quality.value = state.profile.quality;
    elements.subtitles.value = state.profile.subtitles;
    state.query = "";
    state.page = 0;
    state.filter = "all";
    state.previousFocus = document.activeElement;
    if (fileError) fileError.textContent = "";
    elements.search.value = "";
    panel.classList.toggle("is-playlist", mode === "playlist");
    elements.inputWrap.hidden = mode !== "batch";
    syncHeading();
    if (mode === "batch") {
      elements.input.value = text;
      setBatchText(text, { immediateMetadata: true });
    } else {
      cancelMetadataTimer();
      cancelScheduledRender();
      metadataLoader.reset();
      state.sourceText = elements.input.value = sourceUrl;
      metadataEnabled = true;
      state.items = playlistRows(
        items,
        "playlist",
        title || t("batchReview.playlistTitle"),
      );
      state.items.forEach((item) => {
        item.sourceKey = canonicalizeBatchUrl(sourceUrl);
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
    const destination = host?.querySelector(".download-destination");
    if (destination)
      panel.querySelector(".batch-review-panel__footer")?.prepend(destination);
    host?.classList.add("is-reviewing-batch");
    expandList(true);
    panel.hidden = false;
    showSource(mode === "batch" && !text.trim());
    if (elements.inputWrap.hidden) actionButton("edit-links")?.focus();
    return new Promise((resolve) => {
      state.resolver = resolve;
    });
  }

  const onClick = (event) => {
    const actionElement = event.target.closest("[data-action]");
    const action = actionElement?.dataset.action;
    if (!action) return;
    if (action === "toggle-group") {
      const id = actionElement.dataset.itemId;
      if (folded.has(id)) folded.delete(id);
      else folded.add(id);
      state.page = 0;
      render();
      return;
    }
    if (action === "cancel-edit") {
      elements.input.value = state.sourceText;
      showSource(false);
      actionButton("edit-links")?.focus();
      return;
    }
    if (action === "apply-links") {
      applySource();
      return;
    }
    if (action === "toggle-search") {
      setSearch(searchTools.hidden);
      if (searchTools.hidden) render();
      return;
    }
    if (action === "profile" || action === "filters") {
      const menu = panel.querySelector('[data-menu="' + action + '"]');
      if (popup.active() === menu) popup.close(true);
      else {
        popup.show(menu, () => actionElement);
        menu.querySelector("button,select")?.focus({ preventScroll: true });
      }
      return;
    }
    if (action === "open-playlist") {
      const row = state.items.find(
        (i) => i.id === actionElement.dataset.itemId,
      );
      const url = linkedPlaylist(row?.rawUrl);
      if (!url) return;
      const lines = state.sourceText.replace(row.rawUrl, url);
      elements.input.value = lines;
      applySource();
      return;
    }
    if (action === "batch-review-cancel") close(null);
    if (action === "retry-errors") retry(state.items);
    if (action === "retry-link")
      retry(
        state.items.filter((item) => item.id === actionElement.dataset.itemId),
      );
    if (action === "remove-link") {
      const removed = state.items.find(
        (i) => i.id === actionElement.dataset.itemId,
      );
      if (removed && !removed.groupId) {
        elements.input.value = extractBatchUrls(state.sourceText)
          .filter((_, index) => index !== removed.index - 1)
          .join("\n");
        applySource();
        return;
      }
      if (state.items.some((i) => i.groupId)) {
        state.items = state.items.filter(
          (i) => i.id !== actionElement.dataset.itemId,
        );
        state.unsupported = state.unsupported.filter((i) =>
          state.items.includes(i),
        );
        state.duplicates = state.duplicates.filter((i) =>
          state.items.includes(i),
        );
        render();
        return;
      }
    }
    if (action === "edit-links") {
      expandList(true);
      elements.input.value = state.sourceText;
      showSource(true);
    }
    if (action === "import-links") fileInput?.click();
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
        if (item.profileEditor?.status === "ready") {
          editorRequest?.abort();
          state.editingItemId = item.id;
          itemProfile(item);
          render();
        } else void loadItemQuality(item);
      }
    }
    if (action === "batch-review-reset-quality") {
      const item = state.items.find(
        (entry) => entry.id === actionElement.dataset.itemId,
      );
      if (!item?.profileEditor || item.profileEditor.status !== "ready") return;
      state.itemOverrides.delete(item.url);
      itemProfile(item);
      render();
    }
    if (action === "batch-review-filter") {
      popup.close(true);
      state.filter = actionElement.dataset.filter || "all";
      state.page = 0;
      render({ resetScroll: true });
    }
    if (action === "batch-review-select-all") {
      for (const item of state.items) {
        if (item.available && !item.metadataFailed && item.choice === false)
          delete item.choice;
      }
      state.selected = new Set(
        state.items
          .filter(
            (item) =>
              item.available && (!item.metadataFailed || item.choice === true),
          )
          .map((item) => item.id),
      );
      render();
    }
    if (action === "batch-review-clear") {
      state.selected.clear();
      state.items.forEach((item) => {
        item.choice = false;
        item.autoExcluded = false;
      });
      render();
    }
    if (action === "batch-review-prev") {
      state.page -= 1;
      render({ resetScroll: true });
    }
    if (action === "batch-review-next") {
      state.page += 1;
      render({ resetScroll: true });
    }
  };
  const onChange = (event) => {
    if (event.target.dataset.action === "select-group") {
      for (const item of state.items) {
        if (
          (item.groupId || "links") !== event.target.dataset.itemId ||
          !item.available ||
          item.metadataFailed
        )
          continue;
        item.choice = event.target.checked;
        if (item.choice) state.selected.add(item.id);
        else state.selected.delete(item.id);
      }
      render();
      return;
    }
    if (
      event.target === elements.quality ||
      event.target === elements.subtitles
    ) {
      state.profile = {
        quality: elements.quality.value,
        subtitles: elements.subtitles.value,
      };
      state.items.forEach((item) => {
        if (item.profileEditor?.status === "ready") itemProfile(item);
      });
      render();
      return;
    }
    const select = event.target.closest("select[data-profile-part]");
    if (select) {
      const item = state.items.find(
        (entry) => entry.id === select.dataset.itemId,
      );
      const editor = item?.profileEditor;
      if (!item || !editor || editor.status !== "ready") return;
      const part = select.dataset.profilePart;
      const changes = { ...getItemOverride(item), [part]: select.value };
      if (
        part === "video" &&
        select.value !== "no-video" &&
        changes.audio?.startsWith("audio-mp3-")
      )
        delete changes.audio;
      state.itemOverrides.set(item.url, changes);
      itemProfile(item);
      render();
      return;
    }
    const id = event.target.dataset.itemId;
    if (!id) return;
    const item = state.items.find((i) => i.id === id);
    if (item) {
      item.choice = event.target.checked;
      item.autoExcluded = false;
    }
    if (event.target.checked) state.selected.add(id);
    else state.selected.delete(id);
    render();
  };
  const onKeydown = (event) => {
    if (
      event.target === elements.input &&
      event.key === "Enter" &&
      (event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault();
      applySource();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (popup.close(true)) return;
      if (!elements.inputWrap.hidden && state.items.length) {
        elements.input.value = state.sourceText;
        showSource(false);
        actionButton("edit-links")?.focus();
        return;
      }
      if (searchTools && !searchTools.hidden) {
        setSearch(false);
        render();
        actionButton("toggle-search")?.focus();
        return;
      }
      close(null);
      return;
    }
  };
  const onInput = (event) => {
    if (!editingExisting) setBatchText(elements.input.value);
    if (
      !editingExisting &&
      event.inputType === "insertFromPaste" &&
      !event.isComposing &&
      elements.input.value.trim()
    )
      applySource();
  };
  const onSearch = () => {
    state.query = elements.search.value;
    state.page = 0;
    render({ resetScroll: true });
  };
  const onLanguageChanged = () => {
    if (!state.isOpen) return;
    editorVersion = null;
    for (const item of state.items) {
      if (item.profileEditor?.status !== "ready") continue;
      item.profileEditor = createEditor(item.profileEditor.info);
      itemProfile(item);
    }
    syncHeading();
    render();
  };
  const scroll = () => {
    if (popup.active() === itemMenu) popup.close();
    if (metadataEnabled) ensureBatchMetadata();
  };
  elements.list.addEventListener("scroll", scroll, { passive: true });
  elements.input.addEventListener("input", onInput);
  elements.search.addEventListener("input", onSearch);
  panel.addEventListener("click", onClick);
  panel.addEventListener("change", onChange);
  panel.addEventListener("keydown", onKeydown);
  window.addEventListener("i18n:changed", onLanguageChanged);

  return {
    openBatch: ({ text = "" } = {}) => open({ mode: "batch", text }),
    openPlaylist: ({ sourceUrl = "", items = [], title } = {}) =>
      open({ mode: "playlist", sourceUrl, items, title }),
    getDraft: () => cloneDraft(committedDraft),
    cancel: () => close(null),
    reset: resetBatchReview,
    dispose() {
      close(null);
      itemMenu.remove();
      elements.list.removeEventListener("scroll", scroll);
      metadataLoader.dispose();
      disclosure?.removeEventListener("click", toggleList);
      fileInput?.removeEventListener("change", importText);
      elements.input.removeEventListener("input", onInput);
      elements.search.removeEventListener("input", onSearch);
      panel.removeEventListener("click", onClick);
      panel.removeEventListener("change", onChange);
      panel.removeEventListener("keydown", onKeydown);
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
