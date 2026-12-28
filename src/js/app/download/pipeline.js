const fs = require("node:fs");
const path = require("node:path");
const { verify } = require("./postProcessing");
const { getToolsVersions } = require("../toolsVersions");
const { isValidUrl, normalizeUrl } = require("../utils");

function cleanup(job) {
  // Never remove a path supplied by the UI. Workspaces are private mkdtemp directories.
  if (
    job.work &&
    job.root &&
    path.dirname(job.work) === job.root &&
    /^\.thunder-[a-zA-Z0-9]{6}$/.test(path.basename(job.work))
  ) {
    fs.rmSync(job.work, { force: true, recursive: true });
  }
}
function publish(job, save) {
  const source = job.result;
  const { name, ext } = path.parse(source);
  for (let i = 0; ; i++) {
    const dest = path.join(job.root, name + (i ? " (" + i + ")" : "") + ext);
    if (fs.existsSync(dest)) continue;
    save({ publishing: dest });
    fs.renameSync(source, dest);
    save({ published: dest });
    return dest;
  }
}
async function runPipeline(job, token, ctx) {
  const {
    store,
    engine,
    planner,
    getDownloadPath,
    history,
    save,
    send,
    progress,
  } = ctx;
  const url = normalizeUrl(job.url);
  if (!isValidUrl(url) || !/^https?:\/\//i.test(url))
    throw Error("Invalid URL");
  const quality = job.quality;
  const subtitle =
    quality?.type === "subtitle-only" || quality?.downloadKind === "subtitle";
  const tools = await getToolsVersions(
    store,
    job.result ? ["ffprobe", "ffmpeg"] : undefined,
  );
  const check = () => {
    if (token.cancelled) throw Error("Download cancelled");
  };
  check();

  token.save = save;
  token.checkpoint = job;
  if (!job.work) {
    const root = path.resolve(job.root || getDownloadPath());
    fs.mkdirSync(root, { recursive: true });
    save({ root, work: fs.mkdtempSync(path.join(root, ".thunder-")) });
  }
  if (job.legacyTarget) {
    await require("./recovery").importLegacyParts(job);
    save({ legacyTarget: null });
  }
  if (!job.result) {
    if (!tools.ytDlp.ok || !tools.ffmpeg.ok)
      throw Error("Missing yt-dlp / FFmpeg");
    if (!job.formats) {
      const info = await engine.getVideoInfo(url, token, {
        forceRefresh: subtitle,
      });
      check();
      if (subtitle) {
        const source =
          quality.subtitleSource === "automatic"
            ? "automatic_captions"
            : "subtitles";
        const alt = source === "subtitles" ? "automatic_captions" : "subtitles";
        if (!info[source]?.[quality.subtitleLang]) {
          if (info[alt]?.[quality.subtitleLang])
            save({
              fallback: {
                ...quality,
                subtitleSource: source === "subtitles" ? "automatic" : "manual",
              },
            });
          throw Error(
            "ERR_SUBTITLE_TRACK_UNAVAILABLE: " + quality.subtitleLang,
          );
        }
      }
      const formats = engine.selectFormatsByQuality(info.formats, quality);

      const selected = info.formats
        ?.filter((f) =>
          [formats.videoFormat, formats.audioFormat].includes(f.format_id),
        )
        .map(({ format_id, filesize, filesize_approx, tbr }) => ({
          format_id,
          filesize,
          filesize_approx,
          tbr,
        }));
      const title =
        String(info.title || "Media")
          .replace(/[\\/:*?"<>|]/g, "")
          .slice(0, 150) || "Media";
      save({
        title,
        thumbnail: info.thumbnail || "",
        formats,
        duration: Number(info.duration) || 0,
        selected,
      });
    }
    const { formats, duration } = job;
    if (
      [formats.audioExt, formats.videoExt].some(
        (ext) => ext && !/^[a-z0-9]{1,12}$/i.test(ext),
      )
    )
      throw Error("Invalid media extension");
    const existing = fs
      .readdirSync(job.work, { withFileTypes: true })
      .filter((x) => x.isFile())
      .reduce(
        (sum, x) =>
          sum +
          (fs.statSync(path.join(job.work, x.name), { throwIfNoEntry: false })
            ?.size || 0),
        0,
      );
    planner.reserve(
      job.jobId,
      job.work,
      { formats: job.selected, duration },
      formats,
      existing,
    );
    token.duration = duration;
    const event = { sender: { send: (_, metrics) => progress(metrics) } };
    const result = await engine.downloadMedia({
      ...formats,
      token,
      event,
      downloadPath: job.work,
      url,
      quality,
      outputFilename: job.title,
      jobId: job.jobId,
      onResumeTarget: (target) => save({ target }),
    });
    if (path.dirname(result) !== job.work) throw Error("Invalid staging path");
    save({ result });
  }
  check();
  if (
    !job.published &&
    job.publishing &&
    !fs.existsSync(job.result) &&
    fs.existsSync(job.publishing)
  )
    save({ published: job.publishing });
  const audio =
    !subtitle &&
    (!job.formats.videoFormat ||
      quality === "Audio Only" ||
      quality?.downloadKind === "audio" ||
      quality?.type === "audio-only");
  if (!job.verified) {
    progress({ phase: "verify", progress: 0 });
    const size = await token.slot("ffmpeg", () =>
      verify(job.published || job.result, tools, token, {
        subtitle,
        audio,
        videoOnly:
          quality?.type === "video-only" ||
          quality?.profileMode === "video-only",
        duration: job.duration,
        deep: job.interrupted || job.merging,
      }),
    );
    check();
    save({ verified: true, sizeBytes: size });
  }
  const filePath = job.published || publish(job, save);
  if (fs.statSync(filePath).size !== job.sizeBytes)
    throw Error("File changed after verification");
  const entry = {
    id: job.historyId,
    fileName: job.title,
    filePath,
    quality: subtitle
      ? "subtitle: " + quality.subtitleLang
      : [job.formats.resolution, job.formats.fps && job.formats.fps + "fps"]
          .filter(Boolean)
          .join(" "),
    downloadKind: subtitle ? "subtitle" : audio ? "audio" : "video",
    createdAt: Date.now(),
    thumbnail: job.thumbnail,
    sourceUrl: url,
    sizeBytes: job.sizeBytes,
    duration: job.duration,
  };
  if (entry.thumbnail && ctx.cachePreview && ctx.online?.() !== false) {
    const cached = await ctx.cachePreview({
      url: entry.thumbnail,
      fileName: entry.fileName,
      entryId: entry.id,
    });
    if (cached?.success) entry.thumbnailCacheFile = cached.filePath;
  }
  const { revision, count } = await history.appendOnce(entry);
  send("history-updated", { revision, count });
  return entry;
}
module.exports = { runPipeline, cleanup };
