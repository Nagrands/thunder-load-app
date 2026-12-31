// src/js/modules/urlInputHandler.js

import { urlInput } from "./domElements.js";
import { initTooltips } from "./tooltipInitializer.js";
import { isValidUrl, isSupportedUrl, normalizeUrlInput } from "./validation.js";
import { setCachedVideoInfo } from "./videoInfoCache.js";
import {
  cancelVideoPreviewRequest,
  getVideoInfo,
  getVideoPreview,
} from "./videoInfoBroker.js";
import { updateButtonState } from "./state.js";
import { isDownloaderAvailable } from "./downloaderAvailability.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";
import {
  RECOVERY_EVENT,
  applyDownloaderBackgroundPreview,
  clearDownloaderBackgroundPreview,
} from "./downloaderBackgroundPreview.js";
import {
  PLAY_EVENT as LIVE_PREVIEW_PLAY_EVENT,
  RETRY_EVENT as LIVE_PREVIEW_RETRY_EVENT,
  STATE_EVENT as LIVE_PREVIEW_STATE_EVENT,
  hideDownloaderLivePreview,
} from "./downloaderLivePreview.js";
import { liveAutoplayEnabled } from "./livePreviewFocus.js";
import { PREVIEW_EVENT } from "./downloaderSelectionCard.js";
import {
  openBatchReview,
  openPlaylistReview,
  resetBatchReview,
} from "./features/batchReview/controller.js";
import { extractBatchUrls } from "./features/batchReview/model.js";

const clearButton = document.getElementById("clear-url");
const pasteButton = document.getElementById("paste-url");
const selectFolderButton = document.getElementById("select-folder");
const sourceLinkButton = document.getElementById("url-source-link");
const openBatchButton = document.getElementById("open-batch-review");
const previewSpinner = document.getElementById("url-preview-spinner");
const helperTextEl = document.getElementById("url-helper-text");
const helperStatusEl = helperTextEl?.closest(".url-input-statusline");
const BACKGROUND_RECOVERY_HANDLER_KEY =
  "__thunderLoadDownloaderBackgroundRecoveryHandler";
const LIVE_PREVIEW_RETRY_HANDLER_KEY =
  "__thunderLoadDownloaderLivePreviewRetryHandler";
const LIVE_PREVIEW_STATE_HANDLER_KEY =
  "__thunderLoadDownloaderLivePreviewStateHandler";
const FULL_INFO_WARMUP_DELAY_MS = 900;

function initUrlInputHandler() {
  if (!urlInput || !clearButton || !pasteButton || !selectFolderButton) return;

  const inputContainer = document.querySelector(".input-container");
  const wrapperEl = document.querySelector(".url-input-wrapper");
  const downloaderViewEl = document.querySelector(".downloader-view");

  const setStateClass = (className, enabled) => {
    wrapperEl?.classList.toggle(className, enabled);
    inputContainer?.classList.toggle(className, enabled);
    if (className === "has-preview") {
      downloaderViewEl?.classList.toggle(className, enabled);
    }
  };

  const getIdleHelperKey = () => {
    const currentOnlyBtn = document.getElementById("preview-current-only");
    const isPlaylistPreviewVisible =
      currentOnlyBtn && currentOnlyBtn.style.display !== "none";
    if (isPlaylistPreviewVisible) return "input.url.helper.playlistChoice";
    const validation = getValidationState();
    return validation.isValid ? "input.url.helper.valid" : "input.url.helper";
  };

  const getServiceLabel = (value = urlInput.value) => {
    try {
      const normalized = normalizeUrlInput(value);
      return new URL(normalized).hostname.replace(/^www\./i, "");
    } catch {
      return "";
    }
  };

  const setHelperText = (
    messageKey = "input.url.helper",
    vars = {},
    state = "idle",
  ) => {
    if (!helperTextEl) return;
    helperTextEl.textContent = t(messageKey, vars);
    helperStatusEl?.setAttribute("data-state", state);
  };

  const syncShellState = (value = urlInput.value) => {
    const normalized = normalizeUrlInput(value).trim();
    const isEmpty = normalized === "";
    setStateClass("is-empty", isEmpty);
    setStateClass("has-value", !isEmpty);
    if (sourceLinkButton) {
      sourceLinkButton.disabled = !(
        normalized &&
        isValidUrl(normalized) &&
        isSupportedUrl(normalized)
      );
    }
  };

  const toggleButtons = () => {
    const isEmpty = urlInput.value.trim() === "";
    clearButton.classList.toggle("hidden", isEmpty);
    pasteButton.classList.toggle("hidden", !isEmpty);

    if (selectFolderButton) {
      selectFolderButton.classList.remove("hidden"); // папка должна быть всегда видна (если не загрузка)
    }
  };

  const applyReviewResult = (result, { updateInput = false } = {}) => {
    if (!result?.urls?.length) return;
    if (updateInput) {
      urlInput.value = result.urls[0];
      toggleButtons();
      syncShellState();
    }
    window.dispatchEvent(
      new CustomEvent("downloader:batch-reviewed", { detail: result }),
    );
  };

  const openBatchFromText = async (text, source = "manual") => {
    autoplayRequest = 0;
    const result = await openBatchReview({ text, source });
    applyReviewResult(result, { updateInput: true });
  };

  let typingTimer;
  let previewTimer = null;
  let lastPreviewUrl = "";
  let previewRequestId = 0;
  let dragDepth = 0;
  let backgroundRecoveryInFlight = null;
  let livePreviewButton = null;
  let currentLivePreview = null;
  let needsPreviewStream = false;
  let activePreviewUrl = "";
  let autoplayRequest = 0;
  let fullInfoWarmupTimer = null;
  let fullInfoWarmupController;

  const setPreviewLoading = (isLoading) => {
    wrapperEl?.classList.toggle("is-preview-loading", isLoading);
    setStateClass("is-preview-loading", isLoading);
    if (isLoading) setStateClass("has-preview", false);
    if (previewSpinner) {
      previewSpinner.classList.toggle("hidden", !isLoading);
      previewSpinner.setAttribute("aria-hidden", isLoading ? "false" : "true");
    }
    if (isLoading) {
      setHelperText(
        "input.url.helper.checking",
        { service: getServiceLabel() },
        "checking",
      );
    } else if (helperStatusEl?.dataset.state === "checking") {
      setHelperText(getIdleHelperKey());
    }
  };

  const getValidationState = (value = urlInput.value) => {
    const normalized = normalizeUrlInput(value);
    const hasValue = normalized.trim() !== "";
    const isValid =
      hasValue && isValidUrl(normalized) && isSupportedUrl(normalized);
    return { normalized, hasValue, isValid };
  };

  const showUrlError = (helperKey) => {
    wrapperEl?.classList.add("is-invalid");
    wrapperEl?.classList.remove("is-valid");
    setStateClass("is-invalid", true);
    setStateClass("is-valid", false);
    setHelperText(helperKey, {}, "error");
  };

  const clearUrlError = () => {
    wrapperEl?.classList.remove("is-invalid");
    setStateClass("is-invalid", false);
  };

  const normalizeInputValue = () => {
    const before = urlInput.value;
    const normalized = normalizeUrlInput(before);
    if (before !== normalized) {
      urlInput.value = normalized;
      return true;
    }
    return false;
  };

  const syncUrlUiState = ({ showError = false, errorOnEmpty = false } = {}) => {
    const validation = getValidationState();
    wrapperEl?.classList.toggle(
      "is-valid",
      validation.hasValue && validation.isValid,
    );
    setStateClass("is-valid", validation.hasValue && validation.isValid);
    syncShellState(validation.normalized);
    if (
      showError &&
      !validation.isValid &&
      (validation.hasValue || errorOnEmpty)
    ) {
      showUrlError("input.url.helper.invalid");
    } else {
      clearUrlError();
      setHelperText(getIdleHelperKey());
    }
    updateButtonState();
    return validation;
  };

  const durationToStr = (sec) => {
    const s = Math.max(0, Number(sec) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = Math.floor(s % 60);
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
      : `${m}:${String(r).padStart(2, "0")}`;
  };

  const detectPreviewHost = (data = {}) => {
    const rawUrl =
      data.webpage_url || data.original_url || lastPreviewUrl || "";
    try {
      const host = new URL(rawUrl).hostname.replace(/^www\./, "");
      if (/youtu\.be|youtube\.com/i.test(host)) return "YouTube";
      if (/vimeo\.com/i.test(host)) return "Vimeo";
      if (/soundcloud\.com/i.test(host)) return "SoundCloud";
      return host || "";
    } catch {
      return "";
    }
  };

  const getFormatExt = (format = {}) =>
    String(format.ext || format.container || "")
      .trim()
      .toUpperCase();

  const getBestVideoFormat = (formats = []) =>
    formats
      .filter((format) => Number(format.height || 0) > 0)
      .sort(
        (a, b) =>
          Number(b.height || 0) - Number(a.height || 0) ||
          Number(b.fps || 0) - Number(a.fps || 0),
      )[0] || null;

  const getBestAudioFormat = (formats = []) =>
    formats
      .filter((format) => Number(format.abr || format.tbr || 0) > 0)
      .sort(
        (a, b) => Number(b.abr || b.tbr || 0) - Number(a.abr || a.tbr || 0),
      )[0] || null;

  const updatePreviewDetails = (data = {}) => {
    const card = document.getElementById("preview-card");
    const sourceEl = document.getElementById("preview-source");
    const qualityEl = document.getElementById("preview-quality");
    const readyEl = document.getElementById("preview-ready");
    const detailsEl = document.getElementById("preview-details");
    if (!card) return;

    const formats = Array.isArray(data.formats) ? data.formats : [];
    const video = getBestVideoFormat(formats);
    const audio = getBestAudioFormat(formats);
    const host = detectPreviewHost(data);

    if (sourceEl) {
      const sourceIcon =
        host === "YouTube" ? "fa-brands fa-youtube" : "fa-solid fa-globe";
      sourceEl.innerHTML = host
        ? `<i class="${sourceIcon}" aria-hidden="true"></i><span>${host}</span>`
        : "";
      const author = data.uploader || data.channel;
      if (author)
        sourceEl.append(document.createTextNode((host ? " · " : "") + author));
      sourceEl.classList.toggle("hidden", !host && !author);
      sourceEl.classList.toggle("preview-chip--youtube", host === "YouTube");
    }

    if (qualityEl) {
      const qualityParts = [];
      if (video?.height) {
        qualityParts.push(video.height >= 2160 ? "4K" : `${video.height}p`);
      }
      if (video?.fps) qualityParts.push(`${Math.round(Number(video.fps))}fps`);
      qualityEl.innerHTML = qualityParts.length
        ? `<i class="fa-regular fa-image" aria-hidden="true"></i><span>${qualityParts.join("  ")}</span>`
        : "";
      qualityEl.classList.toggle("hidden", !qualityParts.length);
    }

    readyEl?.classList.toggle("hidden", !(data.title || data.thumbnail));

    if (detailsEl) {
      const detailParts = [];
      if (video) {
        const videoFormat = [getFormatExt(video), video.vcodec]
          .filter(Boolean)
          .join(" ");
        if (videoFormat) {
          detailParts.push(`${t("input.url.preview.format")}: ${videoFormat}`);
        }
      }
      if (audio) {
        const audioFormat = [
          getFormatExt(audio),
          audio.abr ? `${Math.round(Number(audio.abr))} kbps` : "",
        ]
          .filter(Boolean)
          .join(" ");
        if (audioFormat) {
          detailParts.push(`${t("input.url.preview.audio")}: ${audioFormat}`);
        }
      }
      if (data.filesize || data.filesize_approx) {
        const sizeMb = (
          Number(data.filesize || data.filesize_approx) /
          1024 /
          1024
        ).toFixed(0);
        if (Number(sizeMb) > 0) {
          detailParts.push(`${t("input.url.preview.size")}: ~${sizeMb} MB`);
        }
      }
      detailsEl.textContent = detailParts.join("  •  ");
      detailsEl.classList.toggle("hidden", !detailParts.length);
    }
  };

  const buildLivePreviewOptions = (
    preview = currentLivePreview,
    fallback = {},
  ) => ({
    pageUrl: preview?.pageUrl || fallback.pageUrl || lastPreviewUrl || "",
    title: preview?.title || fallback.title || "",
    source: preview?.source || fallback.source || "",
    duration: preview?.duration || fallback.duration || "",
    ...(Number.isFinite(Number(fallback.resumeTime))
      ? { resumeTime: Number(fallback.resumeTime) }
      : {}),
  });

  const dispatchLivePreview = (preview, mini = false) => {
    window.dispatchEvent(
      new CustomEvent(LIVE_PREVIEW_PLAY_EVENT, {
        detail: {
          preview,
          options: {
            ...buildLivePreviewOptions(preview, {
              pageUrl: urlInput.value.trim(),
            }),
            ...(mini ? { mini: true, muted: true } : {}),
          },
        },
      }),
    );
  };

  const openCurrentLivePreview = async () => {
    if (!currentLivePreview) return;
    autoplayRequest = 0;
    let preview = currentLivePreview;

    if (needsPreviewStream) {
      const requestedUrl = normalizeUrlInput(urlInput.value).trim();
      if (!requestedUrl) return;
      livePreviewButton.disabled = true;
      livePreviewButton.setAttribute("aria-busy", "true");
      try {
        const fullInfo = await getVideoInfo(requestedUrl);
        if (
          preview !== currentLivePreview ||
          normalizeUrlInput(urlInput.value).trim() !== requestedUrl
        )
          return;
        if (!fullInfo?.success || !fullInfo.livePreview?.src) {
          showToast(t("input.url.preview.audioUnavailable"), "warning");
          return;
        }

        preview = {
          ...fullInfo.livePreview,
          pageUrl:
            fullInfo.webpage_url || fullInfo.original_url || requestedUrl,
          title: fullInfo.title || currentLivePreview.title || "",
          source: detectPreviewHost(fullInfo),
          duration: fullInfo.duration
            ? durationToStr(fullInfo.duration)
            : currentLivePreview.duration || "",
        };
        currentLivePreview = preview;
        needsPreviewStream = false;
      } catch {
        showToast(t("input.url.preview.audioUnavailable"), "warning");
        return;
      } finally {
        livePreviewButton.disabled = false;
        livePreviewButton.removeAttribute("aria-busy");
      }
    }

    dispatchLivePreview(preview);
  };

  const syncLivePreviewButton = () => {
    if (!livePreviewButton) {
      livePreviewButton = document.getElementById("preview-open-live");
    }
    if (!livePreviewButton) return;
    if (!currentLivePreview) {
      livePreviewButton.classList.add("hidden");
      livePreviewButton.classList.remove("is-active");
      livePreviewButton.setAttribute("aria-pressed", "false");
      livePreviewButton.onclick = null;
      return;
    }

    livePreviewButton.classList.remove("hidden");
    if (activePreviewUrl && activePreviewUrl === currentLivePreview.pageUrl) {
      livePreviewButton.innerHTML =
        '<i class="fa-solid fa-circle-xmark" aria-hidden="true"></i>';
      livePreviewButton.classList.add("is-active");
      livePreviewButton.setAttribute("aria-pressed", "true");
      livePreviewButton.setAttribute(
        "aria-label",
        t("input.url.preview.closeLiveTitle"),
      );
      livePreviewButton.setAttribute(
        "title",
        t("input.url.preview.closeLiveTitle"),
      );
      livePreviewButton.onclick = () => {
        hideDownloaderLivePreview();
      };
      return;
    }

    livePreviewButton.innerHTML =
      '<i class="fa-solid fa-play" aria-hidden="true"></i>';
    livePreviewButton.classList.remove("is-active");
    livePreviewButton.setAttribute("aria-pressed", "false");
    livePreviewButton.setAttribute(
      "aria-label",
      t("input.url.preview.openLiveTitle"),
    );
    livePreviewButton.setAttribute(
      "title",
      t("input.url.preview.openLiveTitle"),
    );
    livePreviewButton.onclick = () => void openCurrentLivePreview();
  };

  const renderPreview = (data) => {
    const card = document.getElementById("preview-card");
    const previewTitleEl = document.getElementById("preview-title");
    const previewDurationEl = document.getElementById("preview-duration");
    const img = document.getElementById("preview-thumb");
    let playlistMetaEl = document.getElementById("preview-playlist-meta");
    let previewActionsEl = document.getElementById("preview-actions");
    let currentOnlyBtn = document.getElementById("preview-current-only");
    let chooseItemsBtn = document.getElementById("preview-choose-items");
    if (!card || !previewTitleEl || !img) return;
    livePreviewButton = document.getElementById("preview-open-live");
    if (!data || !data.success) {
      autoplayRequest = 0;
      currentLivePreview = null;
      needsPreviewStream = false;
      card.style.display = "none";
      card.hidden = true;
      card.classList.remove("visible");
      card.classList.remove("pos-top");
      setStateClass("has-preview", false);
      if (chooseItemsBtn) chooseItemsBtn.style.display = "none";
      if (livePreviewButton) {
        livePreviewButton.classList.add("hidden");
        livePreviewButton.classList.remove("is-active");
        livePreviewButton.onclick = null;
      }
      clearDownloaderBackgroundPreview();
      hideDownloaderLivePreview({ preserveMini: true });
      window.dispatchEvent(
        new CustomEvent(PREVIEW_EVENT, {
          detail: { info: null, url: urlInput.value.trim() },
        }),
      );
      return;
    }
    const previewUrl = lastPreviewUrl || data.webpage_url || data.original_url;
    try {
      setCachedVideoInfo(previewUrl || urlInput.value.trim(), data);
    } catch (_) {}
    window.dispatchEvent(
      new CustomEvent(PREVIEW_EVENT, {
        detail: { info: data, url: previewUrl || urlInput.value.trim() },
      }),
    );
    clearUrlError();
    previewTitleEl.textContent = data.title || "";
    const thumbnailSrc = String(
      data.thumbnail ||
        data.livePreview?.poster ||
        data.backgroundPreview?.poster ||
        "",
    ).trim();
    const durationLabel = data.duration ? durationToStr(data.duration) : "";
    if (previewDurationEl) {
      previewDurationEl.textContent = durationLabel;
      previewDurationEl.classList.toggle("hidden", !durationLabel);
    }
    previewTitleEl.setAttribute("title", data.title || "");
    if (thumbnailSrc) {
      img.src = thumbnailSrc;
      img.style.display = "";
      img.hidden = false;
    } else {
      img.removeAttribute("src");
      img.style.display = "none";
      img.hidden = true;
    }
    const hasPreviewContent = Boolean(data.title || thumbnailSrc);
    card.style.display = hasPreviewContent ? "" : "none";
    card.hidden = !hasPreviewContent;
    card.classList.toggle("visible", hasPreviewContent);
    setStateClass("has-preview", hasPreviewContent);
    updatePreviewDetails({ ...data, thumbnail: thumbnailSrc });
    const count = Number(data.playlistCount || data.entries?.length || 0) || 0;
    const playablePreview = data.livePreview?.src
      ? data.livePreview
      : data.backgroundPreview;
    // A lightweight lookup can return just a poster. Resolve the stream on play.
    const canPreview =
      playablePreview?.src || (hasPreviewContent && count <= 1);
    needsPreviewStream = Boolean(canPreview && !data.livePreview?.src);
    currentLivePreview = canPreview
      ? {
          ...playablePreview,
          pageUrl:
            data?.webpage_url || data?.original_url || lastPreviewUrl || "",
          title: data.title || "",
          source: detectPreviewHost(data),
          duration: durationLabel,
        }
      : null;

    try {
      const container = document.querySelector(".input-container");
      const wrap = document.querySelector(".url-input-wrapper");
      if (container && wrap) {
        requestAnimationFrame(() => {
          const vH = window.innerHeight;
          const wRect = wrap.getBoundingClientRect();
          const cardH = card.offsetHeight || 110;
          const margin = 24;
          const spaceBelow = vH - wRect.bottom;
          const placeTop = spaceBelow < cardH + margin; // если снизу места меньше высоты карточки
          card.classList.toggle("pos-top", placeTop);
        });
      }
    } catch (_) {}

    const playlistDuration = Number(data.playlistDuration || 0) || 0;
    if (!playlistMetaEl) {
      playlistMetaEl = document.createElement("div");
      playlistMetaEl.id = "preview-playlist-meta";
      playlistMetaEl.className = "preview-playlist-meta hidden";
      card.querySelector(".preview-badges")?.append(playlistMetaEl);
    }
    if (!previewActionsEl) {
      previewActionsEl = document.createElement("div");
      previewActionsEl.id = "preview-actions";
      previewActionsEl.className = "preview-card__actions preview-actions";
      card.appendChild(previewActionsEl);
    } else {
      previewActionsEl.classList.add(
        "preview-card__actions",
        "preview-actions",
      );
    }
    if (!currentLivePreview?.src) {
      hideDownloaderLivePreview({ preserveMini: true });
    }
    syncLivePreviewButton();
    const original = new URL(urlInput.value, "https://invalid.local");
    const listId =
      /(^|\.)(youtube\.com|youtu\.be)$/i.test(original.hostname) &&
      original.searchParams.get("list");
    if (listId && original.pathname !== "/playlist") {
      if (!chooseItemsBtn) {
        chooseItemsBtn = document.createElement("button");
        chooseItemsBtn.type = "button";
        chooseItemsBtn.id = "preview-choose-items";
        chooseItemsBtn.className = "preview-action-button";
        previewActionsEl?.append(chooseItemsBtn);
      }
      chooseItemsBtn.style.display = "";
      chooseItemsBtn.textContent = t("batch.openPlaylist");
      chooseItemsBtn.onclick = () =>
        openBatchFromText(
          "https://www.youtube.com/playlist?list=" + encodeURIComponent(listId),
        );
      if (currentOnlyBtn) currentOnlyBtn.style.display = "none";
      playlistMetaEl.classList.add("hidden");
    } else if (count > 1) {
      const playlistEntries = Array.isArray(data.entries) ? data.entries : [];
      setHelperText("input.url.helper.playlistChoice");
      playlistMetaEl.innerHTML = `
        <span class="preview-playlist-chip">${t("input.url.preview.playlistCount", { count })}</span>
        ${
          playlistDuration > 0
            ? `<span class="preview-playlist-chip">${t(
                "input.url.preview.playlistDuration",
                {
                  duration: durationToStr(playlistDuration),
                },
              )}</span>`
            : ""
        }
      `;
      playlistMetaEl.classList.remove("hidden");
      if (!currentOnlyBtn) {
        currentOnlyBtn = document.createElement("button");
        currentOnlyBtn.id = "preview-current-only";
        currentOnlyBtn.className =
          "preview-action-button preview-action-button--secondary";
        currentOnlyBtn.innerHTML = `<i class="fa-solid fa-circle-play"></i> ${t("input.url.preview.currentOnly")}`;
        currentOnlyBtn.setAttribute("data-bs-toggle", "tooltip");
        currentOnlyBtn.setAttribute("data-bs-placement", "top");
        currentOnlyBtn.setAttribute(
          "title",
          t("input.url.preview.currentOnlyTitle"),
        );
        previewActionsEl?.appendChild(currentOnlyBtn);
        try {
          initTooltips();
        } catch (_) {}
      } else {
        currentOnlyBtn.innerHTML = `<i class="fa-solid fa-circle-play"></i> ${t("input.url.preview.currentOnly")}`;
        currentOnlyBtn.style.display = "";
      }
      if (playlistEntries.length && !chooseItemsBtn) {
        chooseItemsBtn = document.createElement("button");
        chooseItemsBtn.id = "preview-choose-items";
        chooseItemsBtn.className = "preview-action-button";
        chooseItemsBtn.innerHTML = `<i class="fa-solid fa-list-check"></i> ${t("batchReview.chooseItems", { count: playlistEntries.length })}`;
        chooseItemsBtn.setAttribute("data-bs-toggle", "tooltip");
        chooseItemsBtn.setAttribute("data-bs-placement", "top");
        chooseItemsBtn.setAttribute("title", t("batchReview.chooseItemsTitle"));
        previewActionsEl?.appendChild(chooseItemsBtn);
        try {
          initTooltips();
        } catch (_) {}
      } else if (playlistEntries.length && chooseItemsBtn) {
        chooseItemsBtn.innerHTML = `<i class="fa-solid fa-list-check"></i> ${t("batchReview.chooseItems", { count: playlistEntries.length })}`;
        chooseItemsBtn.style.display = "";
        try {
          initTooltips();
        } catch (_) {}
      } else if (chooseItemsBtn) {
        chooseItemsBtn.style.display = "none";
      }
      if (chooseItemsBtn && playlistEntries.length) {
        chooseItemsBtn.onclick = async () => {
          const items = Array.isArray(data.playlistItems)
            ? data.playlistItems
            : playlistEntries.map((url, index) => ({
                id: `playlist-${index}`,
                index: index + 1,
                url,
                title: url,
                available: true,
              }));
          const result = await openPlaylistReview({
            sourceUrl: data.webpage_url || urlInput.value,
            items,
          });
          applyReviewResult(result);
        };
      }
      currentOnlyBtn.onclick = () => {
        resetBatchReview("playlist-current");
        document.getElementById("download-button")?.click();
      };
    } else if (chooseItemsBtn) {
      chooseItemsBtn.style.display = "none";
      if (currentOnlyBtn) currentOnlyBtn.style.display = "none";
      playlistMetaEl?.classList.add("hidden");
      if (playlistMetaEl) playlistMetaEl.innerHTML = "";
      setHelperText(
        "input.url.helper.recognized",
        { service: detectPreviewHost(data) || getServiceLabel() },
        "recognized",
      );
    } else {
      setHelperText(
        "input.url.helper.recognized",
        { service: detectPreviewHost(data) || getServiceLabel() },
        "recognized",
      );
    }

    let closeBtn = card.querySelector(".preview-close");
    if (!closeBtn) {
      closeBtn = document.createElement("button");
      closeBtn.className = "preview-close";
      closeBtn.setAttribute("type", "button");
      closeBtn.setAttribute("aria-label", t("input.url.preview.close"));
      closeBtn.innerHTML =
        '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      const controls = card.querySelector(".preview-card__controls");
      if (controls) {
        controls.appendChild(closeBtn);
      } else {
        card.appendChild(closeBtn);
      }
    }
    if (closeBtn && !closeBtn.dataset.bound) {
      closeBtn.dataset.bound = "1";
      closeBtn.addEventListener("click", () => {
        autoplayRequest = 0;
        clearFullInfoWarmup();
        currentLivePreview = null;
        needsPreviewStream = false;
        card.style.display = "none";
        card.hidden = true;
        card.classList.remove("visible");
        card.classList.remove("pos-top");
        setStateClass("has-preview", false);
        clearDownloaderBackgroundPreview();
        hideDownloaderLivePreview({ preserveMini: true });
      });
    }

    const saveBtn = card.querySelector(".preview-save");
    const sanitizeFilename = (s) => {
      try {
        const base = String(s || "")
          .replace(/[\\/:*?"<>|]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        return base.length ? base.slice(0, 80) : "preview";
      } catch {
        return "preview";
      }
    };
    const pickExt = (blob, src) => {
      const byType = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
      }[blob?.type || ""];
      if (byType) return byType;
      try {
        const u = new URL(src);
        const m = (u.pathname.match(/\.([a-z0-9]+)$/i) || [])[1];
        if (m) return m.toLowerCase();
      } catch {}
      return "jpg";
    };
    const ensureSaveHandler = (btn, src, title) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        try {
          const resp = await fetch(src, { cache: "no-cache" });
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          const safe = sanitizeFilename(
            title || previewTitleEl.textContent || "preview",
          );
          const ext = pickExt(blob, src);
          a.download = `${safe}.${ext}`;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => {
            URL.revokeObjectURL(url);
            a.remove();
          }, 0);
        } catch (err) {
          console.error("Save preview failed", err);
        }
      };
    };
    if (saveBtn) {
      saveBtn.classList.toggle("hidden", !thumbnailSrc);
      if (thumbnailSrc) {
        ensureSaveHandler(saveBtn, thumbnailSrc, data.title?.trim());
      } else {
        saveBtn.onclick = null;
      }
    }
  };

  const syncBackgroundPreview = async (data) => {
    const pageUrl =
      lastPreviewUrl || data?.webpage_url || data?.original_url || "";
    if (data?.success && data?.backgroundPreview?.src) {
      await applyDownloaderBackgroundPreview(data.backgroundPreview, {
        pageUrl,
      });
      return;
    }
    clearDownloaderBackgroundPreview();
  };

  const fetchPreviewInfo = async (url, options = {}) => {
    return getVideoPreview(url, options);
  };

  const cancelStalePreviewRequest = (nextUrl = "") => {
    const previousUrl = normalizeUrlInput(lastPreviewUrl).trim();
    const normalizedNext = normalizeUrlInput(nextUrl).trim();
    if (!previousUrl || previousUrl === normalizedNext) return;
    void cancelVideoPreviewRequest(previousUrl);
  };

  const clearFullInfoWarmup = () => {
    if (fullInfoWarmupTimer) {
      clearTimeout(fullInfoWarmupTimer);
      fullInfoWarmupTimer = null;
    }
    fullInfoWarmupController?.abort();
    fullInfoWarmupController = null;
  };

  const shouldWarmupFullInfo = (data) =>
    Boolean(
      data?.success &&
      (((data.title || data.name) &&
        (data.thumbnail ||
          (Array.isArray(data.thumbnails) && data.thumbnails.length))) ||
        (detectPreviewHost(data) === "YouTube" &&
          !data.backgroundPreview?.src &&
          !data.playlistCount)) &&
      (!Array.isArray(data.formats) || data.formats.length === 0) &&
      (!Array.isArray(data.entries) || data.entries.length <= 1),
    );

  function autoplay(data, requestId) {
    if (
      autoplayRequest !== requestId ||
      !liveAutoplayEnabled() ||
      !data.livePreview?.src ||
      !currentLivePreview ||
      data.isPlaylist ||
      data.playlistItems?.length ||
      data.playlistCount > 1 ||
      data.entries?.length > 1
    )
      return;
    autoplayRequest = 0;
    dispatchLivePreview(currentLivePreview, true);
  }

  const scheduleFullInfoWarmup = (url, data, requestId = previewRequestId) => {
    clearFullInfoWarmup();
    const resolveForPlayback =
      autoplayRequest === requestId &&
      needsPreviewStream &&
      detectPreviewHost(data) === "YouTube" &&
      !data.is_live;
    if (!resolveForPlayback && !shouldWarmupFullInfo(data)) return;
    const normalizedUrl = normalizeUrlInput(url).trim();
    if (!normalizedUrl) return;
    const controller = new AbortController();
    fullInfoWarmupController = controller;
    const fetchFullInfo = async () => {
      fullInfoWarmupTimer = null;
      try {
        const info = await getVideoInfo(normalizedUrl, {
          background: !resolveForPlayback,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const currentUrl = normalizeUrlInput(urlInput.value).trim();
        if (requestId !== previewRequestId || currentUrl !== normalizedUrl) {
          return;
        }
        if (!info?.success) {
          window.dispatchEvent(
            new CustomEvent(PREVIEW_EVENT, {
              detail: { info: null, url: normalizedUrl, error: true },
            }),
          );
          return;
        }
        renderPreview(info);
        autoplay(info, requestId);
        await syncBackgroundPreview(info);
      } catch (_) {
        const currentUrl = normalizeUrlInput(urlInput.value).trim();
        if (requestId === previewRequestId && currentUrl === normalizedUrl) {
          window.dispatchEvent(
            new CustomEvent(PREVIEW_EVENT, {
              detail: { info: null, url: normalizedUrl, error: true },
            }),
          );
        }
      } finally {
        if (fullInfoWarmupController === controller)
          fullInfoWarmupController = null;
      }
    };
    if (resolveForPlayback) void fetchFullInfo();
    else
      fullInfoWarmupTimer = setTimeout(
        fetchFullInfo,
        FULL_INFO_WARMUP_DELAY_MS,
      );
  };

  const refreshBackgroundPreview = async () => {
    const url = normalizeUrlInput(urlInput.value).trim();
    const requestId = previewRequestId;
    if (!url || backgroundRecoveryInFlight === requestId) return;
    backgroundRecoveryInFlight = requestId;
    const isCurrent = () =>
      requestId === previewRequestId &&
      normalizeUrlInput(urlInput.value).trim() === url &&
      !document.getElementById("preview-card")?.hidden;
    try {
      // Persistent previews have no stream URLs. Refresh full metadata once.
      const data = await getVideoInfo(url, { force: true, background: true });
      if (isCurrent() && data?.success && data.backgroundPreview?.src)
        await syncBackgroundPreview(data);
    } catch {
      // Background playback must not interrupt the foreground player.
    } finally {
      if (backgroundRecoveryInFlight === requestId)
        backgroundRecoveryInFlight = null;
    }
  };

  const refreshLivePreview = async (requestedUrl, signal) => {
    // A mini-player can outlive the card and the input that opened it.
    const input = normalizeUrlInput(urlInput.value).trim();
    const url = requestedUrl || input;
    if (
      !url ||
      (url !== activePreviewUrl &&
        url !== input &&
        url !== currentLivePreview?.pageUrl)
    )
      return null;
    const stale = () => signal?.aborted;
    try {
      let data = await fetchPreviewInfo(url, { force: true });
      if (stale()) return null;
      if (!data?.livePreview?.src)
        data = await getVideoInfo(url, { force: true });
      if (stale() || !data?.success || !data.livePreview?.src) return null;
      const refreshed = {
        ...data.livePreview,
        pageUrl: data.webpage_url || data.original_url || url,
        title: data.title || "",
        source: detectPreviewHost(data),
        duration: data.duration ? durationToStr(data.duration) : "",
      };
      if (currentLivePreview?.pageUrl === url) {
        currentLivePreview = refreshed;
        needsPreviewStream = false;
      }
      return refreshed;
    } catch {
      return null;
    }
  };

  const maybeFetchPreview = async (force = true, pasted = false) => {
    const url = urlInput.value.trim();
    if (!isValidUrl(url) || !isSupportedUrl(url)) {
      clearFullInfoWarmup();
      setPreviewLoading(false);
      renderPreview(null);
      return;
    }
    if (!pasted && url === lastPreviewUrl) {
      setPreviewLoading(false);
      return; // не повторяем
    }
    lastPreviewUrl = url;
    const currentRequest = ++previewRequestId;
    setPreviewLoading(true);
    hideDownloaderLivePreview({ preserveMini: true });
    autoplayRequest = pasted && liveAutoplayEnabled() ? currentRequest : 0;
    syncLivePreviewButton();
    try {
      const data = await fetchPreviewInfo(url, { force });
      if (currentRequest !== previewRequestId || urlInput.value.trim() !== url)
        return;
      if (!data?.success) {
        showUrlError("input.url.helper.unsupported");
        renderPreview(null);
        clearFullInfoWarmup();
        return;
      }
      if (data.isPlaylist || data.playlistItems?.length) {
        clearFullInfoWarmup();
        renderPreview(null);
        void openPlaylistReview({
          sourceUrl: url,
          title: data.title,
          items: data.playlistItems || [],
        }).then((result) => applyReviewResult(result));
        return;
      }
      renderPreview(data);
      autoplay(data, currentRequest);
      await syncBackgroundPreview(data);
      if (currentRequest === previewRequestId)
        scheduleFullInfoWarmup(url, data, currentRequest);
    } catch {
      if (currentRequest !== previewRequestId || urlInput.value.trim() !== url)
        return;
      renderPreview(null);
      clearFullInfoWarmup();
    } finally {
      if (currentRequest !== previewRequestId || urlInput.value.trim() !== url)
        return;
      setPreviewLoading(false);
    }
  };

  urlInput.addEventListener("force-preview", async (event) => {
    if (!isDownloaderAvailable()) {
      setPreviewLoading(false);
      renderPreview(null);
      updateButtonState();
      return;
    }
    clearTimeout(previewTimer);
    cancelStalePreviewRequest(urlInput.value);
    lastPreviewUrl = "";
    await maybeFetchPreview(false, event.detail?.pasted === true);
  });

  urlInput.addEventListener("input", (event) => {
    clearTimeout(typingTimer);
    urlInput.classList.add("is-typing");
    typingTimer = setTimeout(() => urlInput.classList.remove("is-typing"), 800);
    if (event.isTrusted) resetBatchReview("input-change");
    if (!isDownloaderAvailable()) {
      setPreviewLoading(false);
      renderPreview(null);
      updateButtonState();
      return;
    }
    const isPasteInput = event?.inputType === "insertFromPaste";
    if (isPasteInput) {
      normalizeInputValue();
    }
    toggleButtons();
    const val = urlInput.value.trim();
    syncUrlUiState({ showError: false });
    // Если поле пустое — моментально скрываем превью без ожидания debounce
    if (val === "") {
      if (previewTimer) clearTimeout(previewTimer);
      cancelStalePreviewRequest("");
      clearFullInfoWarmup();
      lastPreviewUrl = "";
      setPreviewLoading(false);
      renderPreview(null);
      syncShellState("");
      setHelperText("input.url.helper");
      return;
    }
    if (lastPreviewUrl && lastPreviewUrl !== val) {
      previewRequestId++;
      cancelStalePreviewRequest(val);
      lastPreviewUrl = "";
      renderPreview(null);
    }
    clearFullInfoWarmup();
    if (previewTimer) clearTimeout(previewTimer);
    setPreviewLoading(true);
    if (isPasteInput) {
      previewTimer = null;
      maybeFetchPreview(true, true);
      return;
    }
    previewTimer = setTimeout(() => {
      previewTimer = null;
      maybeFetchPreview();
    }, 500);
  });
  urlInput.addEventListener("focus", () => {
    toggleButtons();
    syncShellState();
    try {
      if (urlInput.value && urlInput.value.length > 0) urlInput.select();
    } catch (_) {}
  });
  urlInput.addEventListener("blur", () => {
    normalizeInputValue();
    syncUrlUiState({ showError: true, errorOnEmpty: false });
    toggleButtons();
  });

  // Старт загрузки по Enter (без модификаторов)
  urlInput.addEventListener("keydown", (e) => {
    const qualityModal = document.getElementById("download-quality-modal");
    if (qualityModal?.classList.contains("is-open")) return;

    if (e.key === "Escape") {
      e.preventDefault();
      urlInput.value = "";
      lastPreviewUrl = "";
      clearFullInfoWarmup();
      setPreviewLoading(false);
      renderPreview(null);
      clearUrlError();
      toggleButtons();
      updateButtonState();
      syncShellState("");
      setHelperText("input.url.helper");
      return;
    }

    if (e.key !== "Enter") return;
    normalizeInputValue();
    const validation = syncUrlUiState({ showError: true, errorOnEmpty: true });
    if (!validation.isValid) {
      e.preventDefault();
      lastPreviewUrl = "";
      clearFullInfoWarmup();
      renderPreview(null);
      return;
    }

    const btn = document.getElementById("download-button");
    if (!btn || btn.disabled) return;
    // Shift+Enter → только в очередь
    if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      btn.dataset.enqueueOnly = "1";
      btn.click();
      return;
    }

    // Любые прочие модификаторы не имеют отдельнего действия
    if (e.altKey || e.ctrlKey || e.metaKey) {
      return;
    }

    // Обычный Enter → как прежде
    e.preventDefault();
    btn.click();
  });

  clearButton.addEventListener("click", () => {
    resetBatchReview("clear");
    urlInput.value = "";
    toggleButtons();
    // Немедленно скрываем превью
    lastPreviewUrl = "";
    clearFullInfoWarmup();
    setPreviewLoading(false);
    renderPreview(null);
    clearUrlError();
    updateButtonState();
    syncShellState("");
    setHelperText("input.url.helper");
    urlInput.focus();
  });

  pasteButton.addEventListener("click", async () => {
    if (!isDownloaderAvailable()) return;
    const text = (await navigator.clipboard.readText()) || "";
    if (extractBatchUrls(text).length > 1) {
      await openBatchFromText(text, "clipboard");
      return;
    }
    urlInput.value = normalizeUrlInput(text.trim());
    toggleButtons();
    clearUrlError();
    urlInput.dispatchEvent(new Event("input", { bubbles: true })); // запускаем реакцию
    urlInput.dispatchEvent(
      new CustomEvent("force-preview", { detail: { pasted: true } }),
    );
    urlInput.focus();
  });

  openBatchButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    void openBatchFromText(urlInput.value, "button");
  });

  urlInput.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") || "";
    if (extractBatchUrls(text).length <= 1) return;
    event.preventDefault();
    void openBatchFromText(text, "paste");
  });

  sourceLinkButton?.addEventListener("click", async () => {
    const normalized = normalizeUrlInput(urlInput.value).trim();
    if (!normalized || !isValidUrl(normalized) || !isSupportedUrl(normalized)) {
      syncUrlUiState({ showError: true, errorOnEmpty: true });
      return;
    }
    try {
      await window.electron?.invoke?.("open-external-link", normalized);
    } catch (error) {
      console.error("Failed to open source link from URL input:", error);
    }
  });

  if (window[BACKGROUND_RECOVERY_HANDLER_KEY]) {
    window.removeEventListener(
      RECOVERY_EVENT,
      window[BACKGROUND_RECOVERY_HANDLER_KEY],
    );
  }
  window[BACKGROUND_RECOVERY_HANDLER_KEY] = async (event) => {
    const requestedUrl = normalizeUrlInput(event?.detail?.url || "").trim();
    const currentInputUrl = normalizeUrlInput(urlInput.value).trim();
    if (!requestedUrl || requestedUrl !== currentInputUrl) return;
    await refreshBackgroundPreview();
  };
  window.addEventListener(
    RECOVERY_EVENT,
    window[BACKGROUND_RECOVERY_HANDLER_KEY],
  );

  if (window[LIVE_PREVIEW_RETRY_HANDLER_KEY]) {
    window.removeEventListener(
      LIVE_PREVIEW_RETRY_EVENT,
      window[LIVE_PREVIEW_RETRY_HANDLER_KEY],
    );
  }
  window[LIVE_PREVIEW_RETRY_HANDLER_KEY] = async (event) => {
    const requestedUrl = String(event?.detail?.url || "").trim();
    const { complete, signal } = event.detail;
    const refreshed = await refreshLivePreview(requestedUrl, signal);
    complete?.(refreshed);
  };
  window.addEventListener(
    LIVE_PREVIEW_RETRY_EVENT,
    window[LIVE_PREVIEW_RETRY_HANDLER_KEY],
  );

  if (window[LIVE_PREVIEW_STATE_HANDLER_KEY]) {
    window.removeEventListener(
      LIVE_PREVIEW_STATE_EVENT,
      window[LIVE_PREVIEW_STATE_HANDLER_KEY],
    );
  }
  window[LIVE_PREVIEW_STATE_HANDLER_KEY] = (event) => {
    activePreviewUrl = event.detail?.isOpen
      ? event.detail.pageUrl || currentLivePreview?.pageUrl || ""
      : "";
    autoplayRequest = 0;
    syncLivePreviewButton();
  };
  window.addEventListener(
    LIVE_PREVIEW_STATE_EVENT,
    window[LIVE_PREVIEW_STATE_HANDLER_KEY],
  );

  // Drag & Drop ссылок в область ввода URL
  const wrapper = document.querySelector(".url-input-wrapper");
  if (wrapper) {
    const prevent = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    ["dragenter", "dragover", "dragleave", "drop"].forEach((ev) =>
      wrapper.addEventListener(ev, prevent),
    );
    wrapper.addEventListener("dragenter", () => {
      dragDepth += 1;
      wrapper.classList.add("drag-over");
      setStateClass("drag-over", true);
      setHelperText("input.url.helper.drag");
    });
    wrapper.addEventListener("dragover", () => {
      wrapper.classList.add("drag-over");
      setStateClass("drag-over", true);
    });
    wrapper.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        wrapper.classList.remove("drag-over");
        setStateClass("drag-over", false);
        syncUrlUiState({ showError: false });
      }
    });
    wrapper.addEventListener("drop", () => {
      dragDepth = 0;
      wrapper.classList.remove("drag-over");
      setStateClass("drag-over", false);
    });
    wrapper.addEventListener("drop", (e) => {
      if (!isDownloaderAvailable()) return;
      try {
        const text = (
          e.dataTransfer.getData("text/uri-list") ||
          e.dataTransfer.getData("text") ||
          ""
        ).trim();
        if (extractBatchUrls(text).length > 1) {
          void openBatchFromText(text, "drop");
        } else if (text) {
          urlInput.value = normalizeUrlInput(text);
          clearUrlError();
          urlInput.dispatchEvent(new Event("input", { bubbles: true }));
          urlInput.dispatchEvent(new Event("force-preview"));
          urlInput.focus();
        }
      } catch (_) {}
    });
  }

  toggleButtons();
  setPreviewLoading(false);
  syncShellState();
  setHelperText("input.url.helper");
  syncUrlUiState({ showError: false });

  window.addEventListener("download:url-submitted", () => {
    try {
      urlInput.focus();
    } catch {}
  });
}

function hideUrlActionButtons() {
  pasteButton?.classList.add("hidden");
  selectFolderButton?.classList.add("hidden");
}

function showUrlActionButtons() {
  pasteButton?.classList.remove("hidden");
  selectFolderButton?.classList.remove("hidden");
}

export { initUrlInputHandler, hideUrlActionButtons, showUrlActionButtons };
