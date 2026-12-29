import { getCachedVideoInfo, setCachedVideoInfo } from "./videoInfoCache.js";

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const LIVE_TTL_MS = 60 * 1000;

const getState = () => {
  if (!window.__videoInfoBrokerState) {
    window.__videoInfoBrokerState = {
      previewCache: new Map(),
      previewInFlight: new Map(),
      infoInFlight: new Map(),
    };
  }
  return window.__videoInfoBrokerState;
};

const normalize = (value) => {
  try {
    const url = new URL(String(value || "").trim());
    return url.toString();
  } catch {
    return String(value || "").trim();
  }
};

const getInvoke = () =>
  window?.electron?.ipcRenderer?.invoke || window?.electron?.invoke || null;

const getTtl = (info) =>
  info?.is_live || info?.live_status ? LIVE_TTL_MS : DEFAULT_TTL_MS;

const isFresh = (entry) =>
  Boolean(entry && Date.now() - entry.createdAt < entry.ttl);

const hasFormats = (info) =>
  Array.isArray(info?.formats) && info.formats.length > 0;

const toPreviewInfo = (info) => {
  if (!info) return info;
  return {
    ...info,
    formats: [],
    entries: Array.isArray(info.entries)
      ? info.entries.map((entry) => ({
          ...entry,
          formats: [],
        }))
      : info.entries,
  };
};

const storePreview = (key, info) => {
  if (!key || !info?.success) return;
  const state = getState();
  state.previewCache.delete(key);
  state.previewCache.set(key, {
    info: toPreviewInfo(info),
    createdAt: Date.now(),
    ttl: getTtl(info),
  });
  if (state.previewCache.size > 100)
    state.previewCache.delete(state.previewCache.keys().next().value);
};

// Cancellable consumers subscribe separately so the engine can promote shared
// work and release it only when the last consumer leaves.
let nextRequestId = 0;
function requestMetadata(
  url,
  previewOnly,
  { force = false, signal, background = false } = {},
) {
  const key = normalize(url);
  if (!key || signal?.aborted) return Promise.resolve(null);
  const state = getState();
  const requests = previewOnly ? state.previewInFlight : state.infoInFlight;
  if (!force) {
    const cached = getCachedVideoInfo(key);
    if (cached?.success && (previewOnly || hasFormats(cached))) {
      return Promise.resolve(previewOnly ? toPreviewInfo(cached) : cached);
    }
    const preview = state.previewCache.get(key);
    if (previewOnly && isFresh(preview)) return Promise.resolve(preview.info);
    if (!signal && !background) {
      if (previewOnly && state.infoInFlight.has(key))
        return state.infoInFlight.get(key).then(toPreviewInfo);
      if (requests.has(key)) return requests.get(key);
    }
  }
  const invoke = getInvoke();
  if (typeof invoke !== "function") return Promise.resolve(null);
  const channel = previewOnly ? "get-video-preview" : "get-video-info";
  const requestId = signal ? String(++nextRequestId) : undefined;
  const cancel = () => {
    void invoke("cancel-video-info-request", {
      url: key,
      previewOnly,
      requestId,
    }).catch(() => {});
  };
  const shared = !signal && !background;
  const refresh = force && !previewOnly;
  const result =
    shared && !refresh
      ? invoke(channel, key)
      : invoke(channel, key, {
          background,
          requestId,
          ...(refresh ? { forceRefresh: true } : {}),
        });
  signal?.addEventListener("abort", cancel, { once: true });
  const request = Promise.resolve(result);
  request
    .then((info) => {
      if (signal?.aborted) return null;
      if (info?.success) {
        if (!previewOnly) setCachedVideoInfo(key, info);
        storePreview(key, info);
      }
    })
    .catch(() => {})
    .finally(() => {
      signal?.removeEventListener("abort", cancel);
      if (requests.get(key) === request) requests.delete(key);
    });
  if (shared) requests.set(key, request);
  return request;
}

function getVideoPreview(url, options) {
  return requestMetadata(url, true, options);
}

function getVideoInfo(url, options) {
  return requestMetadata(url, false, options);
}

function clearVideoInfoBrokerCache(url = "") {
  const state = getState();
  if (!url) {
    state.previewCache.clear();
    state.previewInFlight.clear();
    state.infoInFlight.clear();
    return;
  }
  const key = normalize(url);
  state.previewCache.delete(key);
  state.previewInFlight.delete(key);
  state.infoInFlight.delete(key);
}

function cancelVideoInfoRequest(url, { previewOnly = false } = {}) {
  const key = normalize(url);
  if (!key) return Promise.resolve(null);
  const state = getState();
  if (previewOnly) {
    state.previewInFlight.delete(key);
  } else {
    state.infoInFlight.delete(key);
  }
  const invoke = getInvoke();
  if (typeof invoke !== "function") {
    return Promise.resolve(null);
  }
  return Promise.resolve(
    invoke("cancel-video-info-request", { url: key, previewOnly }),
  ).catch(() => null);
}

function cancelVideoPreviewRequest(url) {
  return cancelVideoInfoRequest(url, { previewOnly: true });
}

export {
  cancelVideoInfoRequest,
  cancelVideoPreviewRequest,
  clearVideoInfoBrokerCache,
  getVideoInfo,
  getVideoPreview,
};
