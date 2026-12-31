import { bindMiniDrag } from "./livePreviewMini.js";
import { bindLiveFocus } from "./livePreviewFocus.js";
import {
  initialStream,
  bindQuality,
  clearTracks,
} from "./livePreviewQuality.js";
import { createLivePlayback } from "./livePreviewPlayback.js";
import { bindLiveControls } from "./livePreviewControls.js";
import {
  acquireBodyScrollLock,
  releaseBodyScrollLock,
} from "./scrollLockManager.js";

const PLAY_EVENT = "downloader:live-preview-open";
const RETRY_EVENT = "downloader:live-preview-retry";
const STATE_EVENT = "downloader:live-preview-state";

let panelEl = null;
let dialogEl = null;
let videoEl = null;
let sourceEl = null;
let audioEl = null;
let closeButtonEl = null;
let titleEl = null;
let metaEl = null;
let sourceBadgeEl = null;
let durationBadgeEl = null;
let hasInitialized = false;
let currentPageUrl = "";
let tracks = null;
let session = null;
let playback = null;
let lastFocusedElement = null;
const DOWNLOADER_LIVE_PREVIEW_SCROLL_LOCK_OWNER = "downloader-live-preview";
const DEFAULT_TITLE = "Live preview";
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "video[controls]",
  "audio[controls]",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function syncRefs() {
  panelEl = document.getElementById("preview-live-player");
  dialogEl =
    panelEl?.querySelector(".preview-live-player-modal__dialog") || null;
  videoEl = document.getElementById("preview-live-video");
  sourceEl = document.getElementById("preview-live-video-source");
  audioEl = document.getElementById("preview-live-audio");
  closeButtonEl = document.getElementById("preview-live-close");
  titleEl = document.getElementById("preview-live-title");
  metaEl = document.getElementById("preview-live-meta");
  sourceBadgeEl = document.getElementById("preview-live-source");
  durationBadgeEl = document.getElementById("preview-live-duration");
}

function emitState(isOpen) {
  window.dispatchEvent(
    new CustomEvent(STATE_EVENT, {
      detail: { isOpen: !!isOpen, pageUrl: currentPageUrl || "" },
    }),
  );
}

function endSession() {
  session?.abort();
  tracks?.abort();
  tracks = null;
  session = null;
  playback?.pause();
  playback = null;
  if (dialogEl && document.fullscreenElement === dialogEl)
    document.exitFullscreen().catch(() => {});
}

function resetPlayerState() {
  if (!videoEl || !sourceEl) return;
  endSession();
  videoEl.controls = false;
  videoEl.defaultMuted = false;
  videoEl.muted = false;
  if (audioEl) {
    audioEl.hidden = true;
    audioEl.classList.add("hidden");
    audioEl.removeAttribute("src");
    audioEl.removeAttribute("aria-label");
    audioEl.load();
  }
  videoEl.removeAttribute("poster");
  videoEl.removeAttribute("aria-label");
  sourceEl.removeAttribute("src");
  sourceEl.removeAttribute("type");
  videoEl.load();
}

function setTextBadge(element, value = "") {
  if (!element) return;
  const text = String(value || "").trim();
  element.textContent = text;
  element.classList.toggle("hidden", !text);
}

function syncPlayerMeta(preview = {}, options = {}) {
  const title = String(options?.title || preview?.title || "").trim();
  const source = String(options?.source || preview?.source || "").trim();
  const duration = String(options?.duration || preview?.duration || "").trim();
  const displayTitle = title || DEFAULT_TITLE;

  if (titleEl) {
    titleEl.textContent = displayTitle;
    titleEl.title = displayTitle;
  }
  panelEl?.setAttribute("aria-label", displayTitle);
  videoEl?.setAttribute("aria-label", displayTitle);
  setTextBadge(sourceBadgeEl, source);
  setTextBadge(durationBadgeEl, duration);
  metaEl?.classList.toggle("hidden", !(source || duration));
}

function focusDialog() {
  const target = dialogEl || closeButtonEl;
  try {
    target?.focus?.();
  } catch {}
}

function handleFocusTrap(event) {
  if (event.key !== "Tab" || !panelEl?.classList.contains("is-open")) return;
  if (!dialogEl) return;

  const focusable = Array.from(
    dialogEl.querySelectorAll(FOCUSABLE_SELECTOR),
  ).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    return (
      !element.closest("[hidden]") &&
      element.getAttribute("aria-hidden") !== "true"
    );
  });

  if (!focusable.length) {
    event.preventDefault();
    focusDialog();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialogEl)) {
    event.preventDefault();
    last.focus();
    return;
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function isMini() {
  return panelEl?.classList.contains("is-mini");
}

function setMini(mini) {
  panelEl.classList.toggle("is-mini", mini);
  panelEl.setAttribute("aria-modal", String(!mini));
  dialogEl.dispatchEvent(new Event("live-mode-change"));
  document.getElementById("preview-live-restore").hidden = !mini;
  document.getElementById("preview-live-mini").hidden = mini;
  syncBodyScrollLock();
  if (!mini) focusDialog();
}

function syncBodyScrollLock() {
  if (!isMini() && panelEl?.classList.contains("is-open")) {
    acquireBodyScrollLock(DOWNLOADER_LIVE_PREVIEW_SCROLL_LOCK_OWNER);
    return;
  }
  releaseBodyScrollLock(DOWNLOADER_LIVE_PREVIEW_SCROLL_LOCK_OWNER);
}

function restoreFocus() {
  if (
    lastFocusedElement &&
    typeof lastFocusedElement.focus === "function" &&
    lastFocusedElement.isConnected
  ) {
    try {
      lastFocusedElement.focus();
    } catch {}
  }
  lastFocusedElement = null;
}

function hideDownloaderLivePreview(options = {}) {
  syncRefs();
  if (options.preserveMini && (isMini() || !session)) return;
  panelEl?.classList.add("hidden");
  panelEl?.classList.remove("is-open", "is-mini");
  panelEl?.setAttribute("aria-hidden", "true");
  syncBodyScrollLock();
  currentPageUrl = "";

  resetPlayerState();
  syncPlayerMeta();
  emitState(false);
  if (options?.restoreFocus === true) {
    restoreFocus();
  } else {
    lastFocusedElement = null;
  }
}

async function openDownloaderLivePreview(preview = null, options = {}) {
  syncRefs();
  if (!panelEl || !dialogEl || !videoEl || !sourceEl || !preview?.src) {
    hideDownloaderLivePreview();
    return false;
  }

  if (options.mini) {
    lastFocusedElement = null;
  } else if (!panelEl.classList.contains("is-open") || isMini()) {
    lastFocusedElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }
  resetPlayerState();
  session = new AbortController();
  currentPageUrl = options.pageUrl?.trim() || "";

  if (preview.poster) {
    videoEl.setAttribute("poster", preview.poster);
  }
  syncPlayerMeta(preview, options);
  const signal = session.signal;
  bindMiniDrag(panelEl, dialogEl, signal);
  const active = initialStream(preview);
  sourceEl.src = active.src;
  if (active.mime) sourceEl.type = active.mime;
  if (active.audioSrc) {
    audioEl.src = active.audioSrc;
    audioEl.load();
  }
  videoEl.load();

  const manualAction = bindLiveFocus(() => playback, signal);
  const quality = bindQuality({
    dialog: dialogEl,
    preview,
    active,
    signal,
    position: () => playback.clock.currentTime,
    refresh: (request) => refreshStream(request, playback.clock),
    replace(pair, stream) {
      // Read state at handoff rather than when the user selected a quality.
      const clock = playback.clock;
      const resume = !playback.paused && !clock.ended;
      const state = {
        resumeTime: clock.currentTime,
        resumeRate: clock.playbackRate,
        muted: clock.muted,
      };
      tracks.abort();
      clearTracks(videoEl, audioEl);
      pair.video.id = videoEl.id;
      pair.video.setAttribute(
        "aria-label",
        videoEl.getAttribute("aria-label") || DEFAULT_TITLE,
      );
      pair.source.id = sourceEl.id;
      pair.audio.id = audioEl.id;
      videoEl.replaceWith(pair.video);
      audioEl.replaceWith(pair.audio);
      syncRefs();
      attach(stream, state);
      if (resume) void playback.play();
    },
  });

  function attach(stream, state) {
    tracks = new AbortController();
    playback = createLivePlayback(
      videoEl,
      stream.audioSrc ? audioEl : null,
      state,
      tracks.signal,
      () => void quality.recover(),
    );
    bindLiveControls(dialogEl, videoEl, playback, tracks.signal, manualAction);
  }
  attach(active, options);
  const started = playback.play();

  panelEl.classList.remove("hidden");
  panelEl.classList.add("is-open");
  panelEl.setAttribute("aria-hidden", "false");
  setMini(!!options.mini);
  emitState(true);

  await started;
  return true;
}

function refreshStream(signal, clock) {
  if (!currentPageUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => complete(null), 15000);
    function complete(preview) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      resolve(preview);
    }
    const cancel = () => complete(null);
    signal.addEventListener("abort", cancel, { once: true });
    window.dispatchEvent(
      new CustomEvent(RETRY_EVENT, {
        detail: {
          url: currentPageUrl,
          resumeTime: clock.currentTime,
          resumeRate: clock.playbackRate,
          complete,
          signal,
        },
      }),
    );
  });
}

function handleEscapeClose(event) {
  if (!panelEl?.isConnected || !panelEl.classList.contains("is-open")) return;
  if (isMini()) return;
  if (event.key === "Tab") {
    handleFocusTrap(event);
    return;
  }
  if (event.key !== "Escape" || event.repeat) return;
  if (document.fullscreenElement === dialogEl) {
    event.preventDefault();
    document.exitFullscreen().catch(() => {});
    return;
  }
  event.preventDefault();
  hideDownloaderLivePreview({ restoreFocus: true });
}

function handleOverlayPointerDown(event) {
  if (!panelEl?.isConnected || !panelEl.classList.contains("is-open")) return;
  if (isMini() || event.target !== panelEl) return;
  hideDownloaderLivePreview({ restoreFocus: true });
}

function initDownloaderLivePreview() {
  syncRefs();
  if (!panelEl || !videoEl || hasInitialized) return;
  hasInitialized = true;

  document
    .getElementById("preview-live-mini")
    .addEventListener("click", async () => {
      const current = session;
      if (document.fullscreenElement === dialogEl) {
        try {
          await document.exitFullscreen();
        } catch {
          return;
        }
      }
      if (!current || current !== session) return;
      setMini(true);
      restoreFocus();
    });
  document
    .getElementById("preview-live-restore")
    .addEventListener("click", () => {
      if (!isMini()) return;
      if (!dialogEl.contains(document.activeElement))
        lastFocusedElement = document.activeElement;
      setMini(false);
    });

  closeButtonEl?.addEventListener("click", () => {
    hideDownloaderLivePreview({ restoreFocus: true });
  });

  document.addEventListener("keydown", handleEscapeClose, true);

  panelEl.addEventListener("mousedown", handleOverlayPointerDown);

  window.addEventListener(PLAY_EVENT, async (event) => {
    if (!panelEl?.isConnected) return;
    await openDownloaderLivePreview(
      event?.detail?.preview || null,
      event?.detail?.options || {},
    );
  });
}

export {
  PLAY_EVENT,
  RETRY_EVENT,
  STATE_EVENT,
  hideDownloaderLivePreview,
  initDownloaderLivePreview,
  openDownloaderLivePreview,
};
