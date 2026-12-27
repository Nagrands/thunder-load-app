const getCache = () => {
  if (!window.__videoInfoCache) {
    window.__videoInfoCache = new Map();
  }
  return window.__videoInfoCache;
};

const normalize = (value) => {
  try {
    const url = new URL(String(value).trim());
    return url.toString();
  } catch {
    return String(value || "").trim();
  }
};

function setCachedVideoInfo(url, info) {
  if (!info || !url) return;
  const cache = getCache();
  const key = normalize(url);
  const payload = {
    ...info,
    success: info.success !== false,
    title: info.title || info.name || "",
    url: info.webpage_url || info.original_url || url,
  };
  cache.delete(key);
  cache.set(key, {
    payload,
    expires: Date.now() + (info.is_live ? 60000 : 600000),
  });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
}

function getCachedVideoInfo(url) {
  if (!url) return null;
  const cache = getCache();
  const key = normalize(url);
  const entry = cache.get(key);
  if (entry?.expires > Date.now()) return entry.payload;
  cache.delete(key);
  return null;
}

export { getCachedVideoInfo, setCachedVideoInfo };
