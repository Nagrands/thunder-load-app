const fs = require("fs"),
  path = require("path"),
  log = require("electron-log");
const os = require("os");
const { app } = require("electron");
function createMetadataCache({
  VIDEO_INFO_LIVE_CACHE_TTL,
  VIDEO_INFO_CACHE_TTL,
  VIDEO_PREVIEW_PERSISTENT_CACHE_FILE,
  resolveRuntimeToolPath,
  VIDEO_PREVIEW_PERSISTENT_CACHE_TTL,
  VIDEO_PREVIEW_PERSISTENT_CACHE_MAX,
}) {
  function getVideoInfoCacheTtl(data) {
    return data?.is_live ? VIDEO_INFO_LIVE_CACHE_TTL : VIDEO_INFO_CACHE_TTL;
  }

  function getPersistentPreviewCachePath() {
    const baseDir =
      typeof app?.getPath === "function"
        ? app.getPath("userData")
        : os.tmpdir();
    return path.join(baseDir, VIDEO_PREVIEW_PERSISTENT_CACHE_FILE);
  }

  function getYtDlpCacheSignature() {
    try {
      const ytDlpPath = resolveRuntimeToolPath("yt-dlp");
      const stats = fs.existsSync(ytDlpPath) ? fs.statSync(ytDlpPath) : null;
      return stats
        ? `${ytDlpPath}:${stats.mtimeMs}:${stats.size}`
        : `${ytDlpPath}:missing`;
    } catch {
      return "unknown";
    }
  }

  function readPersistentPreviewCache() {
    try {
      const cachePath = getPersistentPreviewCachePath();
      if (!fs.existsSync(cachePath)) return { entries: {} };
      const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      return parsed && typeof parsed === "object" && parsed.entries
        ? parsed
        : { entries: {} };
    } catch (error) {
      log.warn("[download] Failed to read preview metadata cache:", error);
      return { entries: {} };
    }
  }

  function writePersistentPreviewCache(cache) {
    try {
      const cachePath = getPersistentPreviewCachePath();
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), "utf8");
    } catch (error) {
      log.warn("[download] Failed to write preview metadata cache:", error);
    }
  }

  function pickPreviewThumbnails(thumbnails) {
    if (!Array.isArray(thumbnails)) return [];
    return thumbnails
      .filter((item) => item?.url)
      .slice(0, 6)
      .map((item) => ({
        url: item.url,
        width: Number(item.width) || null,
        height: Number(item.height) || null,
      }));
  }

  function pickPreviewFormats(formats) {
    if (!Array.isArray(formats)) return [];
    return formats
      .filter((format) => format?.url)
      .map((format) => ({
        url: format.url,
        ext: format.ext || "",
        protocol: format.protocol || "",
        vcodec: format.vcodec || "",
        acodec: format.acodec || "",
        width: Number(format.width) || null,
        height: Number(format.height) || null,
        fps: Number(format.fps) || null,
        tbr: Number(format.tbr) || null,
        vbr: Number(format.vbr) || null,
        abr: Number(format.abr) || null,
        filesize_approx: Number(format.filesize_approx) || null,
        format_id: format.format_id || "",
        format_note: format.format_note || "",
        resolution: format.resolution || "",
        video_ext: format.video_ext || "",
        container: format.container || "",
        mime_type: format.mime_type || "",
        manifest_url: format.manifest_url || "",
        fragment_base_url: format.fragment_base_url || "",
      }));
  }

  function toPersistentPreviewMetadata(info) {
    if (!info?.title || info?.is_live || info?.live_status) return null;
    const playlistCount =
      Number(info.playlistCount) ||
      (Array.isArray(info.entries) ? info.entries.length : 0) ||
      0;
    const playlistDuration = Number(info.playlistDuration) || 0;
    return {
      success: true,
      title: info.title || info.name || "",
      thumbnail: info.thumbnail || "",
      thumbnails: pickPreviewThumbnails(info.thumbnails),
      duration: Number(info.duration) || 0,
      playlistCount,
      playlistDuration,
      webpage_url: info.webpage_url || "",
      original_url: info.original_url || "",
      channel: info.channel || "",
      uploader: info.uploader || "",
    };
  }

  function getPersistentPreviewMetadata(cacheKey) {
    const cache = readPersistentPreviewCache();
    const entry = cache.entries?.[cacheKey];
    if (!entry) return null;
    const signature = getYtDlpCacheSignature();
    const isExpired =
      Date.now() - Number(entry.timestamp || 0) >
      VIDEO_PREVIEW_PERSISTENT_CACHE_TTL;
    if (entry.ytDlpSignature !== signature || isExpired) {
      delete cache.entries[cacheKey];
      writePersistentPreviewCache(cache);
      return null;
    }
    return entry.data || null;
  }

  function setPersistentPreviewMetadata(cacheKey, info) {
    const data = toPersistentPreviewMetadata(info);
    if (!data) return;
    const cache = readPersistentPreviewCache();
    const entries = cache.entries || {};
    entries[cacheKey] = {
      timestamp: Date.now(),
      ytDlpSignature: getYtDlpCacheSignature(),
      data,
    };
    const keys = Object.keys(entries).sort(
      (a, b) =>
        Number(entries[a]?.timestamp || 0) - Number(entries[b]?.timestamp || 0),
    );
    while (keys.length > VIDEO_PREVIEW_PERSISTENT_CACHE_MAX) {
      const oldest = keys.shift();
      if (oldest) delete entries[oldest];
    }
    writePersistentPreviewCache({ version: 1, entries });
  }

  function stripPreviewOnlyInfo(info) {
    if (!info || typeof info !== "object") return info;
    const clone = { ...info };
    clone.previewFormats = pickPreviewFormats(info.formats);
    delete clone.formats;
    if (Array.isArray(clone.entries)) {
      clone.entries = clone.entries.map((entry) => {
        if (!entry || typeof entry !== "object") return entry;
        const entryClone = { ...entry };
        entryClone.previewFormats = pickPreviewFormats(entry.formats);
        delete entryClone.formats;
        return entryClone;
      });
    }
    return clone;
  }

  return {
    getVideoInfoCacheTtl,
    getPersistentPreviewCachePath,
    getPersistentPreviewMetadata,
    setPersistentPreviewMetadata,
    stripPreviewOnlyInfo,
  };
}
module.exports = { createMetadataCache };
