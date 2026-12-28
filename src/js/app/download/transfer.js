const fs = require("node:fs");
const path = require("node:path");
const { merge } = require("./postProcessing");
async function separateTracks({
  token,
  downloadPath,
  videoFormat,
  audioFormat,
  videoExt,
  audioExt,
  url,
  output,
  download,
  ffmpeg,
  emit,
}) {
  const tracks = [];
  for (const [kind, id, ext] of [
    ["video", videoFormat, videoExt],
    ["audio", audioFormat, audioExt],
  ]) {
    const file = path.join(
      downloadPath,
      ".track-" + kind + "." + (/^[a-z0-9]+$/i.test(ext) ? ext : "bin"),
    );
    tracks.push(file);
    const saved = token.checkpoint[kind];
    if (
      saved &&
      saved.id === id &&
      saved.size > 0 &&
      fs.statSync(file, { throwIfNoEntry: false })?.size === saved.size
    )
      continue;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    token.save({ target: file });
    emit(kind, 0);
    await download(
      String(id),
      file,
      url,
      (value, metrics) => emit(kind, value, metrics),
      { token, processKey: kind + "Download", extraArgs: ["--no-playlist"] },
    );
    const size = fs.statSync(file).size;
    if (!size) throw Error("Empty " + kind);
    token.save({ [kind]: { size, id } });
  }
  await token.slot("ffmpeg", async () => {
    token.save({ merging: true });
    emit("merge", 0);
    await merge(ffmpeg, ...tracks, output, token, (p) => emit("merge", p));
    token.save({ merging: false });
    emit("merge", 100);
  });
}
module.exports = { separateTracks };
