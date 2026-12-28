const fs = require("node:fs");
const { processSupervisor } = require("../processSupervisor");
const { lineBuffer } = require("./progress");
function execute(binary, args, token, onLine) {
  return new Promise((resolve, reject) => {
    if (token.cancelled) throw Error("Download cancelled");
    const proc = processSupervisor.spawn(
      binary,
      ["-v", "error", ...args],
      { windowsHide: true },
      { owner: "Download", tool: "FFmpeg" },
    );
    token.activeProcesses.merge = proc;
    let error = "",
      output = "";
    const lines = lineBuffer(onLine || (() => {}));
    proc.stdout.on("data", (chunk) => {
      lines.write(chunk);
      output = (output + chunk).slice(-262144);
    });
    proc.stderr.on("data", (chunk) => {
      error = (error + chunk).slice(-16384);
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      lines.end();
      token.activeProcesses.merge = null;
      if (token.cancelled) reject(Error("Download cancelled"));
      else if (code !== 0) reject(Error(error || "Media processing failed"));
      else resolve(output);
    });
  });
}
function merge(binary, video, audio, out, token, progress) {
  return execute(
    binary,
    [
      "-nostdin",
      "-y",
      "-i",
      video,
      "-i",
      audio,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c",
      "copy",
      "-progress",
      "pipe:1",
      out,
    ],
    token,
    (line) => {
      if (line.startsWith("out_time_us=") && token.duration)
        progress(Math.min(99, Number(line.slice(12)) / 10000 / token.duration));
    },
  );
}
async function verify(
  file,
  tools,
  token,
  { subtitle, audio, videoOnly, duration, deep },
) {
  const size = fs.statSync(file).size;
  if (!size) throw Error("Empty download");
  if (subtitle) {
    const fd = fs.openSync(file, "r"),
      buf = Buffer.alloc(65536);
    try {
      fs.readSync(fd, buf);
      if (
        !/WEBVTT|-->|\[Script Info\]|<tt\b|<transcript|<timedtext|"events"/i.test(
          buf.toString(),
        )
      )
        throw Error("Invalid subtitles");
    } finally {
      fs.closeSync(fd);
    }
    return size;
  }
  if (!tools.ffprobe?.ok) throw Error("WAIT_PROBE");
  const output = await execute(
    tools.ffprobe.path,
    [
      "-show_entries",
      "format=format_name,duration:stream=codec_type,codec_name",
      "-of",
      "json",
      file,
    ],
    token,
  );
  const { streams = [], format } = JSON.parse(output);
  const has = (kind) =>
    streams.some(
      (s) =>
        s.codec_type === kind && s.codec_name && s.codec_name !== "unknown",
    );
  if (
    !format?.format_name ||
    (!videoOnly && !has("audio")) ||
    (!audio && !has("video"))
  )
    throw Error("Missing media stream or container");
  const mismatch =
    duration > 0 &&
    Math.abs(Number(format.duration) - duration) > Math.max(3, duration * 0.03);
  if (deep || mismatch || !Number(format.duration))
    await execute(
      tools.ffmpeg.path,
      [
        "-nostdin",
        "-xerror",
        "-i",
        file,
        "-map",
        "0:a?",
        "-map",
        "0:v?",
        "-f",
        "null",
        "-",
      ],
      token,
    );
  if (mismatch) throw Error("Unexpected media duration");
  return size;
}
module.exports = { verify, merge };
