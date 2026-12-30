const URL_PATTERN = /(https?:\/\/[^\s'"<>]+)/gi;

function canonicalizeBatchUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    const trackingParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "si",
      "spm",
      "fbclid",
      "gclid",
      "yclid",
      "mc_cid",
      "mc_eid",
      "feature",
    ];
    trackingParams.forEach((key) => url.searchParams.delete(key));
    if (url.pathname !== "/" && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.replace(/\/+$/, "");
    }
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be") {
      const videoId = url.pathname.replace(/^\/+/, "");
      if (videoId) {
        url.hostname = "www.youtube.com";
        url.pathname = "/watch";
        url.searchParams.set("v", videoId);
      }
    }
    if (!/^t=/.test(url.hash.slice(1))) url.hash = "";
    url.username = "";
    url.password = "";
    if (/(^|\.)youtube\.com$/.test(url.hostname) && url.searchParams.has("v")) {
      url.hostname = "www.youtube.com";
      for (const param of [
        "list",
        "index",
        "start_radio",
        "pp",
        "t",
        "time_continue",
      ])
        url.searchParams.delete(param);
      url.hash = "";
    }
    return url.toString();
  } catch {
    return String(value || "").trim();
  }
}

function extractBatchUrls(text) {
  const source = String(text || "");
  const matches = source.match(URL_PATTERN) || [];
  if (matches.length)
    return matches.map((value) => value.replace(/[,;]+$/, ""));
  return source
    .split(/[\s,;]+/)
    .map((value) => value.trim())
    .filter((value) => /^https?:\/\//i.test(value));
}

function parseBatchText(
  text,
  { isValidUrl = () => true, isSupportedUrl = () => true } = {},
) {
  const seen = new Set();
  const result = { valid: [], duplicates: [], unsupported: [] };
  extractBatchUrls(text).forEach((rawUrl, index) => {
    const url = canonicalizeBatchUrl(rawUrl);
    const item = { id: `batch-${index}`, index: index + 1, rawUrl, url };
    if (!isValidUrl(url) || !isSupportedUrl(url)) {
      result.unsupported.push({
        ...item,
        available: false,
        title: rawUrl,
        reviewStatus: "unsupported",
      });
      return;
    }
    if (seen.has(url)) {
      result.duplicates.push({
        ...item,
        available: false,
        title: rawUrl,
        reviewStatus: "duplicate",
      });
      return;
    }
    seen.add(url);
    result.valid.push({
      ...item,
      available: true,
      title: url,
      reviewStatus: "valid",
    });
  });
  return result;
}

function normalizePlaylistItems(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const url = canonicalizeBatchUrl(item?.url || "");
      if (!url && item?.available !== false) return null;
      return {
        mediaKey: item?.mediaKey || "",
        reason: item?.reason || "",
        id: String(item?.id || `playlist-${index}`),
        index: Number(item?.index) || index + 1,
        url,
        title: String(item?.title || url),
        duration: Math.max(0, Number(item?.duration) || 0),
        thumbnail: String(item?.thumbnail || ""),
        uploader: String(item?.uploader || ""),
        available: item?.available !== false,
        reviewStatus: item?.available === false ? "unavailable" : "valid",
      };
    })
    .filter(Boolean);
}

export {
  canonicalizeBatchUrl,
  extractBatchUrls,
  normalizePlaylistItems,
  parseBatchText,
};

// Keep positions independent, even when two playlists share the same video.
export function playlistRows(items, groupId, groupTitle) {
  return normalizePlaylistItems(items).map((item, i) => ({
    ...item,
    groupId,
    groupTitle,
    id: groupId + "-" + i,
    metadataPending: item.available,
  }));
}

export function uniqueSelection(items, selected) {
  const urls = new Set(),
    keys = new Set();
  return items.filter((item) => {
    if (!item.available || !selected.has(item.id)) return false;
    const duplicate =
      urls.has(item.url) || Boolean(item.mediaKey && keys.has(item.mediaKey));
    urls.add(item.url);
    if (item.mediaKey) keys.add(item.mediaKey);
    return !duplicate;
  });
}

export function linkedPlaylist(rawUrl) {
  if (!rawUrl || !URL.canParse(rawUrl)) return "";
  const url = new URL(rawUrl);
  const list = url.searchParams.get("list");
  if (
    !list ||
    !/(^|\.)(youtube\.com|youtu\.be)$/i.test(url.hostname) ||
    url.pathname === "/playlist"
  )
    return "";
  return "https://www.youtube.com/playlist?list=" + encodeURIComponent(list);
}

// Reconcile sources before flattening. A video URL alone cannot identify
// which playlist occurrence the user unchecked.
export function reconcileSources(parsed, items, selected) {
  const sources = new Map();
  for (const row of items) {
    if (row.groupId && !row.sourceKey) continue;
    if (!row.groupId && !row.available) continue;
    const key = row.sourceKey || row.url;
    if (!sources.has(key)) sources.set(key, []);
    sources.get(key).push(row);
  }
  const next = new Set();
  const rows = [...parsed.valid, ...parsed.duplicates, ...parsed.unsupported]
    .sort((a, b) => a.index - b.index)
    .flatMap((source) => {
      if (!source.available) return [source];
      const existing = sources.get(source.url);
      if (!existing) {
        next.add(source.id);
        return [{ ...source, metadataPending: true }];
      }
      return existing.map((old, index) => {
        const row = old.groupId
          ? { ...old, groupId: source.id, id: source.id + "-" + index }
          : {
              ...old,
              rawUrl: source.rawUrl,
              index: source.index,
              id: source.id,
            };
        if (selected.has(old.id)) next.add(row.id);
        if (row.profileEditor?.status === "loading") {
          row.profileEditor = null;
          row.metadataPending = true;
        }
        return row;
      });
    });
  return { rows, selected: next };
}
