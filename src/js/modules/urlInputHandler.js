// src/js/modules/urlInputHandler.js

import { urlInput } from "./domElements.js";
import { initTooltips } from "./tooltipInitializer.js";
import { isValidUrl, isSupportedUrl, normalizeUrlInput } from "./validation.js";
import { setCachedVideoInfo } from "./videoInfoCache.js";
import {
  cancelVideoInfoRequest,
  cancelVideoPreviewRequest,
  getVideoInfo,
  getVideoPreview,
} from "./videoInfoBroker.js";
import { updateButtonState } from "./state.js";
import { isDownloaderAvailable } from "./downloaderAvailability.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";
import { formatDownloadErrorToast } from "./downloadErrorUi.js";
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
const urlErrorEl = document.getElementById("url-inline-error");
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
      urlInput.dispatchEvent(new Event("force-preview"));
    }
    window.dispatchEvent(
      new CustomEvent("downloader:batch-reviewed", { detail: result }),
    );
  };

  const openBatchFromText = async (text, source = "manual") => {
    const result = await openBatchReview({ text, source });
    applyReviewResult(result, { updateInput: true });
  };

  let previewTimer = null;
  let lastPreviewUrl = "";
  let hasInteracted = false;
  let previewRequestId = 0;
  let dragDepth = 0;
  let backgroundRecoveryInFlight = false;
  let livePreviewButton = null;
  let currentLivePreview = null;
  let currentLivePreviewNeedsAudioResolve = false;
  let livePreviewOpen = false;
  let fullInfoWarmupTimer = null;
  let fullInfoWarmupUrl = "";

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
    } else if (
      (!urlErrorEl || urlErrorEl.classList.contains("hidden")) &&
      helperStatusEl?.dataset.state === "checking"
    ) {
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

  const showInlineError = (
    messageKey = "input.url.error.invalidOrUnsupported",
  ) => {
    wrapperEl?.classList.add("is-invalid");
    wrapperEl?.classList.remove("is-valid");
    setStateClass("is-invalid", true);
    setStateClass("is-valid", false);
    setHelperText("input.url.helper.invalid", {}, "error");
    if (!urlErrorEl) return;
    urlErrorEl.textContent = t(messageKey);
    urlErrorEl.classList.remove("hidden");
  };

  const showInlineErrorText = (message) => {
    wrapperEl?.classList.add("is-invalid");
    wrapperEl?.classList.remove("is-valid");
    setStateClass("is-invalid", true);
    setStateClass("is-valid", false);
    setHelperText("input.url.helper.unsupported", {}, "error");
    if (!urlErrorEl) return;
    urlErrorEl.textContent = String(message || "");
    urlErrorEl.classList.remove("hidden");
  };

  const hideInlineError = () => {
    wrapperEl?.classList.remove("is-invalid");
    setStateClass("is-invalid", false);
    if (!urlErrorEl) return;
    urlErrorEl.textContent = "";
    urlErrorEl.classList.add("hidden");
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
    if (showError && !validation.isValid) {
      if (!validation.hasValue) {
        if (errorOnEmpty) {
          showInlineError("input.url.error.empty");
        } else {
          hideInlineError();
        }
      } else if (!isValidUrl(validation.normalized)) {
        showInlineError("input.url.error.invalid");
      } else if (!isSupportedUrl(validation.normalized)) {
        showInlineError("input.url.error.unsupported");
      } else {
        showInlineError();
      }
    } else if (!showError || validation.isValid || !hasInteracted) {
      hideInlineError();
    }
    if (!showError || validation.isValid || !hasInteracted) {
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
      sourceEl.classList.toggle("hidden", !host);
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

  const dispatchLivePreview = (preview) => {
    window.dispatchEvent(
      new CustomEvent(LIVE_PREVIEW_PLAY_EVENT, {
        detail: {
          preview,
          options: buildLivePreviewOptions(preview, {
            pageUrl: urlInput.value.trim(),
          }),
        },
      }),
    );
  };

  const openCurrentLivePreview = async () => {
    if (!currentLivePreview?.src) return;
    let preview = currentLivePreview;

    if (currentLivePreviewNeedsAudioResolve) {
      const requestedUrl = normalizeUrlInput(urlInput.value).trim();
      if (!requestedUrl) return;
      livePreviewButton.disabled = true;
      livePreviewButton.setAttribute("aria-busy", "true");
      try {
        const fullInfo = await getVideoInfo(requestedUrl);
        if (normalizeUrlInput(urlInput.value).trim() !== requestedUrl) return;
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
        currentLivePreviewNeedsAudioResolve = false;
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
    if (!currentLivePreview?.src) {
      livePreviewButton.classList.add("hidden");
      livePreviewButton.classList.remove("is-active");
      livePreviewButton.setAttribute("aria-pressed", "false");
      livePreviewButton.onclick = null;
      return;
    }

    livePreviewButton.classList.remove("hidden");
    if (livePreviewOpen) {
      livePreviewButton.innerHTML =
        '<span class="preview-live-play__icon"><i class="fa-solid fa-circle-xmark" aria-hidden="true"></i></span>';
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
      '<span class="preview-live-play__icon"><i class="fa-solid fa-play" aria-hidden="true"></i></span>' +
      `<span class="preview-live-play__label">${t("input.url.preview.buttonLabel")}</span>`;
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
    const previewDurationOverlayEl = document.getElementById(
      "preview-duration-overlay",
    );
    const img = document.getElementById("preview-thumb");
    let playlistMetaEl = document.getElementById("preview-playlist-meta");
    let previewActionsEl = document.getElementById("preview-actions");
    let currentOnlyBtn = document.getElementById("preview-current-only");
    let chooseItemsBtn = document.getElementById("preview-choose-items");
    if (!card || !previewTitleEl || !img) return;
    livePreviewButton = document.getElementById("preview-open-live");
    if (!data || !data.success) {
      currentLivePreview = null;
      currentLivePreviewNeedsAudioResolve = false;
      livePreviewOpen = false;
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
      hideDownloaderLivePreview();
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
    hideInlineError();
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
    if (previewDurationOverlayEl) {
      previewDurationOverlayEl.textContent = durationLabel;
      previewDurationOverlayEl.classList.toggle("hidden", !durationLabel);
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
    const playablePreview = data.livePreview || data.backgroundPreview;
    currentLivePreviewNeedsAudioResolve = Boolean(
      !data.livePreview && data.backgroundPreview?.src,
    );
    currentLivePreview = playablePreview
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

    const count = Number(data.playlistCount || data.entries?.length || 0) || 0;
    const playlistDuration = Number(data.playlistDuration || 0) || 0;
    if (!playlistMetaEl) {
      playlistMetaEl = document.createElement("div");
      playlistMetaEl.id = "preview-playlist-meta";
      playlistMetaEl.className = "preview-playlist-meta hidden";
      const badgeAnchor =
        previewDurationEl || document.getElementById("preview-source");
      badgeAnchor?.insertAdjacentElement("afterend", playlistMetaEl);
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
      livePreviewOpen = false;
      hideDownloaderLivePreview();
    }
    syncLivePreviewButton();
    if (count > 1) {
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
        currentLivePreview = null;
        currentLivePreviewNeedsAudioResolve = false;
        livePreviewOpen = false;
        card.style.display = "none";
        card.hidden = true;
        card.classList.remove("visible");
        card.classList.remove("pos-top");
        setStateClass("has-preview", false);
        clearDownloaderBackgroundPreview();
        hideDownloaderLivePreview();
      });
    }

    let wrap = img?.closest(".preview-thumb-wrap");
    if (!wrap && img) {
      wrap = document.createElement("div");
      wrap.className = "preview-thumb-wrap";
      img.parentNode.insertBefore(wrap, img);
      wrap.appendChild(img);
    }

    let saveBtn = wrap ? wrap.querySelector(".preview-save") : null;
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
        const useSrc = src || btn.dataset.src || data.thumbnail;
        if (!src) return;
        try {
          const resp = await fetch(useSrc, { cache: "no-cache" });
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          const safe = sanitizeFilename(
            title || previewTitleEl.textContent || "preview",
          );
          const ext = pickExt(blob, useSrc);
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
    if (wrap && img && img.style.display !== "none" && data.thumbnail) {
      if (!saveBtn) {
        saveBtn = document.createElement("button");
        saveBtn.className = "preview-save";
        saveBtn.innerHTML =
          '<i class="fa-solid fa-download" aria-hidden="true"></i>';
        wrap.appendChild(saveBtn);
      }
      saveBtn.dataset.src = data.thumbnail;
      const ttl = (data.title || "").trim();
      saveBtn.title = ttl
        ? t("input.url.preview.saveWithTitle", { title: ttl })
        : t("input.url.preview.save");
      ensureSaveHandler(saveBtn, data.thumbnail, ttl);
    } else if (saveBtn) {
      saveBtn.remove();
    }
  };

  const syncBackgroundPreview = async (data) => {
    const pageUrl =
      data?.webpage_url || data?.original_url || lastPreviewUrl || "";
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
    fullInfoWarmupUrl = "";
  };

  const cancelFullInfoWarmup = (nextUrl = "") => {
    const warmupUrl = normalizeUrlInput(fullInfoWarmupUrl).trim();
    const normalizedNext = normalizeUrlInput(nextUrl).trim();
    if (!warmupUrl || warmupUrl === normalizedNext) {
      clearFullInfoWarmup();
      return;
    }
    clearFullInfoWarmup();
    const qualityModal = document.getElementById("download-quality-modal");
    if (qualityModal?.classList.contains("is-open")) return;
    void cancelVideoInfoRequest(warmupUrl, { previewOnly: false });
  };

  const shouldWarmupFullInfo = (data) =>
    Boolean(
      data?.success &&
      (data.title || data.name) &&
      (data.thumbnail ||
        (Array.isArray(data.thumbnails) && data.thumbnails.length)) &&
      (!Array.isArray(data.formats) || data.formats.length === 0) &&
      (!Array.isArray(data.entries) || data.entries.length <= 1),
    );

  const scheduleFullInfoWarmup = (url, data, requestId = previewRequestId) => {
    clearFullInfoWarmup();
    if (!shouldWarmupFullInfo(data)) return;
    const normalizedUrl = normalizeUrlInput(url).trim();
    if (!normalizedUrl) return;
    fullInfoWarmupUrl = normalizedUrl;
    fullInfoWarmupTimer = setTimeout(async () => {
      fullInfoWarmupTimer = null;
      try {
        const info = await getVideoInfo(normalizedUrl);
        if (fullInfoWarmupUrl === normalizedUrl) {
          fullInfoWarmupUrl = "";
        }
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
        if (fullInfoWarmupUrl === normalizedUrl) {
          fullInfoWarmupUrl = "";
        }
      }
    }, FULL_INFO_WARMUP_DELAY_MS);
  };

  const refreshBackgroundPreview = async () => {
    const url = normalizeUrlInput(urlInput.value).trim();
    if (!url || backgroundRecoveryInFlight) return;

    backgroundRecoveryInFlight = true;
    try {
      const data = await fetchPreviewInfo(url, { force: true });
      if (!data?.success) {
        clearDownloaderBackgroundPreview();
        hideDownloaderLivePreview();
        livePreviewOpen = false;
        syncLivePreviewButton();
        return;
      }
      await syncBackgroundPreview(data);
    } catch {
      clearDownloaderBackgroundPreview();
      hideDownloaderLivePreview();
      livePreviewOpen = false;
      syncLivePreviewButton();
    } finally {
      backgroundRecoveryInFlight = false;
    }
  };

  const refreshLivePreview = async (requestedUrl = "", resumeTime = null) => {
    const url = normalizeUrlInput(urlInput.value).trim();
    if (!url || (requestedUrl && requestedUrl !== url)) return;

    try {
      let data = await fetchPreviewInfo(url, { force: true });
      if (
        data?.success &&
        !data.livePreview?.src &&
        data.backgroundPreview?.src
      ) {
        const fullInfo = await getVideoInfo(url);
        if (fullInfo?.success) data = fullInfo;
      }
      const playablePreview = data?.livePreview;
      if (!data?.success || !playablePreview?.src) {
        currentLivePreview = null;
        currentLivePreviewNeedsAudioResolve = false;
        livePreviewOpen = false;
        hideDownloaderLivePreview();
        syncLivePreviewButton();
        return;
      }

      currentLivePreview = {
        ...playablePreview,
        pageUrl: data?.webpage_url || data?.original_url || url,
        title: data.title || "",
        source: detectPreviewHost(data),
        duration: data.duration ? durationToStr(data.duration) : "",
      };
      currentLivePreviewNeedsAudioResolve = false;
      livePreviewOpen = true;
      syncLivePreviewButton();
      window.dispatchEvent(
        new CustomEvent(LIVE_PREVIEW_PLAY_EVENT, {
          detail: {
            preview: currentLivePreview,
            options: buildLivePreviewOptions(currentLivePreview, {
              resumeTime,
            }),
          },
        }),
      );
    } catch {
      currentLivePreview = null;
      currentLivePreviewNeedsAudioResolve = false;
      livePreviewOpen = false;
      hideDownloaderLivePreview();
      syncLivePreviewButton();
    }
  };

  const maybeFetchPreview = async () => {
    const url = urlInput.value.trim();
    if (!isValidUrl(url) || !isSupportedUrl(url)) {
      cancelFullInfoWarmup(url);
      setPreviewLoading(false);
      renderPreview(null);
      return;
    }
    if (url === lastPreviewUrl) {
      setPreviewLoading(false);
      return; // не повторяем
    }
    lastPreviewUrl = url;
    const currentRequest = ++previewRequestId;
    setPreviewLoading(true);
    hideDownloaderLivePreview();
    livePreviewOpen = false;
    syncLivePreviewButton();
    try {
      const data = await fetchPreviewInfo(url, { force: true });
      if (currentRequest !== previewRequestId) return;
      const fetchError = !data?.success ? formatDownloadErrorToast(data) : "";
      if (fetchError) {
        showInlineErrorText(fetchError);
        renderPreview(null);
        clearFullInfoWarmup();
        return;
      }
      renderPreview(data);
      await syncBackgroundPreview(data);
      scheduleFullInfoWarmup(url, data, currentRequest);
    } catch {
      if (currentRequest !== previewRequestId) return;
      renderPreview(null);
      clearFullInfoWarmup();
    } finally {
      if (currentRequest !== previewRequestId) return;
      setPreviewLoading(false);
    }
  };

  // Внешний триггер принудительного показа предпросмотра (например, из истории → Повторить)
  urlInput.addEventListener("force-preview", async () => {
    if (!isDownloaderAvailable()) {
      setPreviewLoading(false);
      renderPreview(null);
      updateButtonState();
      return;
    }
    if (previewTimer) clearTimeout(previewTimer);
    // Сбрасываем URL-сентинел, но broker может переиспользовать свежий preview-cache.
    const forcedUrl = urlInput.value.trim();
    cancelStalePreviewRequest(forcedUrl);
    lastPreviewUrl = "";
    // вызываем немедленно без debounce
    const url = forcedUrl;
    if (!isValidUrl(url) || !isSupportedUrl(url)) {
      cancelFullInfoWarmup(url);
      setPreviewLoading(false);
      renderPreview(null);
      return;
    }
    lastPreviewUrl = url;
    setPreviewLoading(true);
    hideDownloaderLivePreview();
    livePreviewOpen = false;
    syncLivePreviewButton();
    try {
      const data = await fetchPreviewInfo(url);
      const fetchError = !data?.success ? formatDownloadErrorToast(data) : "";
      if (fetchError) {
        showInlineErrorText(fetchError);
        renderPreview(null);
        clearFullInfoWarmup();
        return;
      }
      renderPreview(data);
      await syncBackgroundPreview(data);
      scheduleFullInfoWarmup(url, data);
    } catch {
      renderPreview(null);
      clearFullInfoWarmup();
    } finally {
      setPreviewLoading(false);
    }
  });

  urlInput.addEventListener("input", (event) => {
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
      hasInteracted = false;
      if (previewTimer) clearTimeout(previewTimer);
      cancelStalePreviewRequest("");
      cancelFullInfoWarmup("");
      lastPreviewUrl = "";
      livePreviewOpen = false;
      setPreviewLoading(false);
      renderPreview(null);
      syncShellState("");
      setHelperText("input.url.helper");
      return;
    }
    cancelStalePreviewRequest(val);
    cancelFullInfoWarmup(val);
    if (previewTimer) clearTimeout(previewTimer);
    setPreviewLoading(true);
    if (isPasteInput) {
      previewTimer = null;
      maybeFetchPreview();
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
    hasInteracted = true;
    syncUrlUiState({ showError: true, errorOnEmpty: false });
    toggleButtons();
  });

  // Старт загрузки по Enter (без модификаторов)
  urlInput.addEventListener("keydown", (e) => {
    const qualityModal = document.getElementById("download-quality-modal");
    if (qualityModal?.classList.contains("is-open")) return;

    if (e.key === "Escape") {
      e.preventDefault();
      hasInteracted = false;
      urlInput.value = "";
      lastPreviewUrl = "";
      cancelFullInfoWarmup("");
      livePreviewOpen = false;
      setPreviewLoading(false);
      renderPreview(null);
      hideInlineError();
      toggleButtons();
      updateButtonState();
      syncShellState("");
      setHelperText("input.url.helper");
      return;
    }

    if (e.key !== "Enter") return;
    normalizeInputValue();
    hasInteracted = true;
    const validation = syncUrlUiState({ showError: true, errorOnEmpty: true });
    if (!validation.isValid) {
      e.preventDefault();
      lastPreviewUrl = "";
      cancelFullInfoWarmup("");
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
    hasInteracted = false;
    toggleButtons();
    // Немедленно скрываем превью
    lastPreviewUrl = "";
    cancelFullInfoWarmup("");
    livePreviewOpen = false;
    setPreviewLoading(false);
    renderPreview(null);
    hideInlineError();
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
    hasInteracted = false;
    urlInput.value = normalizeUrlInput(text.trim());
    toggleButtons();
    hideInlineError();
    urlInput.dispatchEvent(new Event("input", { bubbles: true })); // запускаем реакцию
    urlInput.dispatchEvent(new Event("force-preview"));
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
      hasInteracted = true;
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
    const resumeTime = Number(event?.detail?.resumeTime);
    await refreshLivePreview(
      requestedUrl,
      Number.isFinite(resumeTime) ? resumeTime : null,
    );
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
    livePreviewOpen = !!event?.detail?.isOpen;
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
          hasInteracted = false;
          urlInput.value = normalizeUrlInput(text);
          hideInlineError();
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
