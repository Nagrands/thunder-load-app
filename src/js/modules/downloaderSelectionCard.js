import { openDownloadQualityModal } from "./downloadQualityModal.js";
import {
  qualityCaption,
  buildCompactQualityOptions,
  buildDownloaderSelection,
  buildSubtitleQualityOptions,
  extractHeight,
} from "./downloadQualityOptions.js";
import {
  readProfileIntent,
  readProfileSubtitle,
  describeHeightChange,
  findDefaultVideo,
} from "./downloadProfile.js";
import { t } from "./i18n.js";
import { getVideoInfo } from "./videoInfoBroker.js";
import { getCachedVideoInfo, setCachedVideoInfo } from "./videoInfoCache.js";
import { normalizeUrlInput } from "./validation.js";
import { initCustomSelect } from "./customSelect.js";

const PREVIEW_EVENT = "downloader:preview-info";

const state = {
  preset: "",
  currentUrl: "",
  info: null,
  videoOptions: [],
  audioOptions: [],
  subtitleOptions: [],
  loadingRequest: 0,
  targetHeight: 0,
  preferredSubtitle: "",
};

const elements = {
  urlInput: document.getElementById("url"),
  card: document.getElementById("preview-card"),
  videoSelect: document.getElementById("downloader-video-quality"),
  audioSelect: document.getElementById("downloader-audio-quality"),
  subtitleSelect: document.getElementById("downloader-subtitle-quality"),
  summary: document.getElementById("downloader-output-summary"),
  status: document.getElementById("downloader-quality-status"),
  advanced: document.getElementById("downloader-advanced-formats"),
  download: document.getElementById("download-button"),
  enqueue: document.getElementById("enqueue-button"),
};
const qualitySelects = [];

function syncQualitySelects() {
  qualitySelects.forEach((instance) => instance?.sync());
}

function getSelected(options, select) {
  return (
    options.find((option) => option.id === select?.value) || options[0] || null
  );
}

function renderOptions(select, options, selectedId = "") {
  if (!select) return;
  select.innerHTML = "";
  options.forEach((option) => {
    const element = document.createElement("option");
    element.value = option.id;
    const caption = qualityCaption(option, t);
    element.textContent = caption.full;
    element.dataset.primary = caption.primary;
    element.dataset.secondary = caption.secondary;
    element.disabled = Boolean(option.disabled);
    select.appendChild(element);
  });
  if (selectedId && options.some((option) => option.id === selectedId)) {
    select.value = selectedId;
  }
  select.disabled = options.length === 0;
  syncQualitySelects();
}

function setActionAvailability(enabled) {
  [elements.download, elements.enqueue].forEach((button) => {
    if (!button) return;
    button.disabled = !enabled;
    button.setAttribute("aria-disabled", enabled ? "false" : "true");
  });
}

function getCurrentSelection() {
  const videoOption = getSelected(state.videoOptions, elements.videoSelect);
  const audioOption = getSelected(state.audioOptions, elements.audioSelect);
  const subtitleOption = getSelected(
    state.subtitleOptions,
    elements.subtitleSelect,
  );
  const selection = buildDownloaderSelection({
    videoOption,
    audioOption,
    subtitleOption,
    t,
  });
  if (
    selection &&
    Number(state.info?.playlistCount || state.info?.entries?.length || 0) > 1
  ) {
    selection.subtitlePayloads = [];
  }
  if (selection?.mediaPayload?.type === "pair") {
    if (state.preset === "mp4" || state.targetHeight) {
      selection.mediaPayload.outputContainer = "mp4";
    }
    const container = selection.mediaPayload.outputContainer || "mkv";
    selection.summary.text = selection.summary.text.replace(
      /^[^ •]+/,
      container.toUpperCase(),
    );
    selection.summary.container = container.toUpperCase();
  }
  return selection;
}

function getCurrentDownloaderSelection() {
  return getCurrentSelection();
}

function syncCompatibility() {
  const video = getSelected(state.videoOptions, elements.videoSelect);
  const subtitle = getSelected(state.subtitleOptions, elements.subtitleSelect);
  state.audioOptions.forEach((option) => {
    if (option.kind === "included") {
      option.disabled = video?.source !== "muxed";
      option.meta = option.disabled ? "" : video.meta;
    }
    if (option.kind === "audio") {
      option.disabled =
        video?.source === "muxed" ||
        (option.source === "mp3" && video?.kind !== "none");
    }
    if (option.id === "no-audio") {
      option.disabled =
        video?.source !== "video-only" &&
        !(video?.kind === "none" && subtitle?.kind === "subtitle");
    }
  });
  const selectedAudioId = elements.audioSelect?.value || "";
  renderOptions(elements.audioSelect, state.audioOptions, selectedAudioId);
  const selectedAudio = getSelected(state.audioOptions, elements.audioSelect);
  if (selectedAudio?.disabled && elements.audioSelect) {
    const fallback = state.audioOptions.find((option) => !option.disabled);
    if (fallback) elements.audioSelect.value = fallback.id;
  }
  syncQualitySelects();
}

function syncSelectionUi() {
  for (const button of document.querySelectorAll("[data-preset]")) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.preset === state.preset),
    );
  }
  syncCompatibility();
  const subtitle = getSelected(state.subtitleOptions, elements.subtitleSelect);
  const subtitleOnly =
    subtitle?.kind === "subtitle" && !getCurrentSelection()?.mediaPayload;
  [elements.videoSelect, elements.audioSelect].forEach((select) => {
    if (!select) return;
    select.disabled = subtitleOnly || select.options.length === 0;
    const field = select.closest(".downloader-quality-field");
    field?.classList.toggle("is-disabled", subtitleOnly);
    if (field) field.setAttribute("aria-disabled", String(subtitleOnly));
  });
  syncQualitySelects();
  const selection = getCurrentSelection();
  if (elements.summary) {
    const height = extractHeight(
      getSelected(state.videoOptions, elements.videoSelect)?.fmt,
    );
    elements.summary.textContent = selection
      ? [
          height && height + "p",
          selection.summary.text,
          selection.subtitlePayloads.length && subtitle.title,
        ]
          .filter(Boolean)
          .join(" • ")
      : t("quality.quick.invalidSelection");
  }
  if (elements.status) {
    const playlistCount = Number(
      state.info?.playlistCount || state.info?.entries?.length || 0,
    );
    elements.status.textContent =
      playlistCount > 1 && subtitle?.kind === "subtitle"
        ? t("quality.quick.subtitleSingleOnly")
        : profileNotice();
  }
  setActionAvailability(Boolean(selection));
}

function profileNotice() {
  const video = getSelected(state.videoOptions, elements.videoSelect);
  const audio = getSelected(state.audioOptions, elements.audioSelect);
  const alerts = [
    describeHeightChange(state.targetHeight, extractHeight(video?.fmt), t),
    state.preferredSubtitle &&
      elements.subtitleSelect?.value === "subtitle-off" &&
      t("quality.profile.noSubtitle", {
        lang: state.preferredSubtitle.toUpperCase(),
      }),
    audio?.source === "mp3" &&
      audio?.fmt?.vcodec !== "none" &&
      t("quality.profile.extract"),
    video?.source === "video-only" &&
      !state.audioOptions.some((o) => o.source === "audio-only") &&
      t("quality.profile.silent"),
  ];
  return alerts.filter(Boolean).join(" ");
}

function selectDefaults() {
  const intent = readProfileIntent();
  state.targetHeight = intent.targetHeight;
  state.preferredSubtitle = readProfileSubtitle();
  const audioOnly = intent.profileMode === "audio-only";
  const hasAudio = state.audioOptions.some(
    (option) => option.source === "audio-only",
  );
  const muxed = state.videoOptions.filter(
    (option) => option.source === "muxed",
  );
  const candidates = !hasAudio && muxed.length ? muxed : state.videoOptions;
  const video =
    audioOnly && state.audioOptions.some((option) => option.kind === "audio")
      ? state.videoOptions.find((option) => option.kind === "none")
      : findDefaultVideo(candidates, intent.targetHeight);
  const audio =
    state.audioOptions.find(
      (option) =>
        option.source ===
        (audioOnly && intent.audioOutput === "mp3" ? "mp3" : "audio-only"),
    ) ||
    state.audioOptions.find((option) => option.kind === "audio") ||
    state.audioOptions[0];
  const subtitle =
    state.subtitleOptions.find(
      (option) => option.payload?.subtitleLang === state.preferredSubtitle,
    ) || state.subtitleOptions[0];
  if (elements.videoSelect && video) elements.videoSelect.value = video.id;
  if (elements.audioSelect && audio) elements.audioSelect.value = audio.id;
  if (elements.subtitleSelect && subtitle)
    elements.subtitleSelect.value = subtitle.id;
  syncSelectionUi();
}

function updatePresets() {
  const video = findDefaultVideo(state.videoOptions, 0);
  const mp4 = state.videoOptions.find(
    (option) => option.fmt?.ext === "mp4" && Number(option.fmt.height) === 1080,
  );
  const audio = state.audioOptions.find(
    (option) => option.source === "audio-only",
  );
  const m4a = state.audioOptions.find((option) => option.fmt?.ext === "m4a");
  for (const button of document.querySelectorAll("[data-preset]")) {
    const preset = button.dataset.preset;
    const target =
      preset === "audio"
        ? state.videoOptions.find((option) => option.kind === "none")
        : preset === "mp4"
          ? mp4
          : video;
    const track = preset === "mp4" ? m4a || audio : audio;
    button.setAttribute("aria-pressed", "false");
    button.disabled =
      !target || (preset === "audio" ? !track : target.kind !== "video");
    button.onclick = () => {
      if (!target) return;
      state.targetHeight = 0;
      state.preferredSubtitle = "";
      state.preset = preset;
      elements.videoSelect.value = target.id;
      elements.audioSelect.value = track?.id || "no-audio";
      elements.subtitleSelect.selectedIndex = 0;
      syncSelectionUi();
    };
  }
}

function populateChoices(info) {
  const groups = buildCompactQualityOptions(info, t, { includeMuxed: true });
  state.videoOptions = groups.videoOptions;
  state.audioOptions = groups.audioOptions;
  state.subtitleOptions = buildSubtitleQualityOptions(info, t);
  renderOptions(
    elements.videoSelect,
    state.videoOptions,
    elements.videoSelect.value,
  );
  renderOptions(
    elements.audioSelect,
    state.audioOptions,
    elements.audioSelect.value,
  );
  renderOptions(
    elements.subtitleSelect,
    state.subtitleOptions,
    elements.subtitleSelect.value,
  );
}

function renderQualityControls(info, url = "") {
  state.preset = "";
  if (!info?.success || !Array.isArray(info.formats) || !info.formats.length) {
    state.info = null;
    state.currentUrl = "";
    state.videoOptions = [];
    state.audioOptions = [];
    state.subtitleOptions = [];
    updatePresets();
    renderOptions(elements.videoSelect, []);
    renderOptions(elements.audioSelect, []);
    renderOptions(elements.subtitleSelect, []);
    if (elements.summary) {
      elements.summary.textContent = t("quality.quick.summaryWaiting");
    }
    if (elements.status) elements.status.textContent = "";
    if (elements.advanced) elements.advanced.disabled = true;
    setActionAvailability(false);
    return;
  }
  state.info = info;
  state.currentUrl = normalizeUrlInput(
    url || info.webpage_url || info.original_url || "",
  ).trim();
  populateChoices(info);
  if (elements.advanced) elements.advanced.disabled = false;
  selectDefaults();
  updatePresets();
}

function renderQualityState(key, url = "") {
  renderQualityControls(null);
  state.currentUrl = normalizeUrlInput(url).trim();
  if (elements.status) elements.status.textContent = t(key);
}

async function ensureSelectionReady(url) {
  const normalized = normalizeUrlInput(url).trim();
  if (!normalized) return false;
  if (state.info && state.currentUrl === normalized) return true;
  const cached = getCachedVideoInfo(normalized);
  if (
    cached?.success &&
    Array.isArray(cached.formats) &&
    cached.formats.length
  ) {
    renderQualityControls(cached, normalized);
    return true;
  }
  const requestId = ++state.loadingRequest;
  if (elements.status) elements.status.textContent = t("quality.quick.loading");
  try {
    const info = await getVideoInfo(normalized);
    if (requestId !== state.loadingRequest) return false;
    if (
      !info?.success ||
      !Array.isArray(info.formats) ||
      !info.formats.length
    ) {
      if (elements.status)
        elements.status.textContent = t("quality.quick.error");
      return false;
    }
    setCachedVideoInfo(normalized, info);
    renderQualityControls(info, normalized);
    return true;
  } catch {
    if (requestId === state.loadingRequest && elements.status) {
      elements.status.textContent = t("quality.quick.error");
    }
    return false;
  }
}

async function resolveDownloaderSelection(url) {
  const ready = await ensureSelectionReady(url);
  return ready ? getCurrentSelection() : null;
}

function findOptionByPayload(options, payload) {
  return options.find((option) => {
    const candidate = option.payload || {};
    return (
      candidate.type === payload?.type &&
      candidate.videoFormatId === (payload?.videoFormatId || null) &&
      candidate.audioFormatId === (payload?.audioFormatId || null) &&
      (!payload.audioExt || candidate.audioExt === payload.audioExt)
    );
  });
}

function applyAdvancedSelection(payload) {
  if (!payload) return;
  state.preset = "";
  state.targetHeight = 0;
  state.preferredSubtitle = "";
  if (payload.type === "subtitle-only") {
    elements.videoSelect.value = "no-video";
    elements.audioSelect.value = "no-audio";
    const option = state.subtitleOptions.find(
      (entry) =>
        entry.payload?.subtitleLang === payload.subtitleLang &&
        entry.payload?.subtitleSource === payload.subtitleSource,
    );
    if (option && elements.subtitleSelect)
      elements.subtitleSelect.value = option.id;
    syncSelectionUi();
    return;
  }
  const video =
    findOptionByPayload(state.videoOptions, payload) ||
    state.videoOptions.find(
      (option) => option.fmt?.format_id === payload.videoFormatId,
    );
  const audio = findOptionByPayload(state.audioOptions, payload);
  if (payload.type === "audio-only") {
    const noVideo = state.videoOptions.find((option) => option.kind === "none");
    if (noVideo && elements.videoSelect)
      elements.videoSelect.value = noVideo.id;
    if (audio && elements.audioSelect) elements.audioSelect.value = audio.id;
  } else {
    if (video && elements.videoSelect) elements.videoSelect.value = video.id;
    if (payload.audioFormatId && elements.audioSelect) {
      const matchingAudio = state.audioOptions.find(
        (option) => option.fmt?.format_id === payload.audioFormatId,
      );
      if (matchingAudio) elements.audioSelect.value = matchingAudio.id;
    }
  }
  syncSelectionUi();
}

function resetDownloaderSelection() {
  state.loadingRequest += 1;
  renderQualityControls(null);
}

function initDownloaderSelectionCard() {
  if (
    !elements.videoSelect ||
    !elements.audioSelect ||
    !elements.subtitleSelect
  ) {
    return;
  }
  [elements.videoSelect, elements.audioSelect, elements.subtitleSelect].forEach(
    (select) =>
      select.addEventListener("change", () => {
        state.preset = "";
        if (select === elements.videoSelect) state.targetHeight = 0;
        if (select === elements.subtitleSelect) state.preferredSubtitle = "";
        syncSelectionUi();
      }),
  );
  [elements.videoSelect, elements.audioSelect, elements.subtitleSelect].forEach(
    (select, index) => {
      const root = document.querySelector(
        `[data-quality-select="${["video", "audio", "subtitle"][index]}"]`,
      );
      qualitySelects.push(
        initCustomSelect(root, select, {
          trigger: root?.querySelector(".settings-cookies-select__trigger"),
          label: root?.querySelector("[data-quality-label]"),
          menu: root?.querySelector('[role="listbox"]'),
        }),
      );
    },
  );
  elements.advanced?.addEventListener("click", async () => {
    if (!state.currentUrl || !state.info) return;
    const payload = await openDownloadQualityModal(state.currentUrl, {
      confirmationMode: "apply",
      cachedInfo: state.info,
    });
    applyAdvancedSelection(payload);
  });
  window.addEventListener("i18n:changed", () => {
    if (!state.info || !elements.card?.isConnected) return;
    populateChoices(state.info);
    updatePresets();
    syncSelectionUi();
  });
  window.addEventListener(PREVIEW_EVENT, (event) => {
    const info = event?.detail?.info || null;
    const url = event?.detail?.url || "";
    const inputUrl = normalizeUrlInput(elements.urlInput?.value || "").trim();
    const responseUrl = normalizeUrlInput(url).trim();
    if (inputUrl && responseUrl && inputUrl !== responseUrl) return;
    if (event?.detail?.error) {
      renderQualityState("quality.quick.error", responseUrl);
      return;
    }
    if (!info) {
      resetDownloaderSelection();
      return;
    }
    if (!Array.isArray(info.formats) || !info.formats.length) {
      renderQualityState("quality.quick.loading", responseUrl);
      return;
    }
    renderQualityControls(info, url);
  });
  resetDownloaderSelection();
}

export {
  PREVIEW_EVENT,
  applyAdvancedSelection,
  ensureSelectionReady,
  getCurrentDownloaderSelection,
  initDownloaderSelectionCard,
  resetDownloaderSelection,
  resolveDownloaderSelection,
};
