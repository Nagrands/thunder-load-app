// src/js/app/toolsVersions.js

const { processSupervisor } = require("./processSupervisor");
const spawn = (command, args, options) =>
  processSupervisor.spawn(command, args, options, {
    owner: "Tools",
    tool: String(command || "")
      .toLowerCase()
      .includes("yt-dlp")
      ? "yt-dlp"
      : String(command || "")
            .toLowerCase()
            .includes("ff")
        ? "FFmpeg"
        : "process",
  });
const fs = require("fs");
const {
  prepareBinaryForExecution,
  resolveRuntimeBinaryDetails,
  getSourceMode,
} = require("./runtimeTools");
const YTDLP_VERSION_TIMEOUT_MS = 30_000;

/**
 * Run a binary with args and return its first line of stdout (or null).
 */
function runVersion(cmd, args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let output = "";
    let stderr = "";
    let resolved = false;
    let timer = null;
    let proc = null;
    const done = (value) => {
      if (resolved) return;
      resolved = true;
      resolve(value);
    };

    try {
      timer = setTimeout(() => {
        try {
          proc?.kill("SIGKILL");
        } catch {}
        done(null);
      }, timeoutMs);

      proc = spawn(cmd, args, {
        env: { ...process.env },
        windowsHide: true,
      });
    } catch {
      if (timer) clearTimeout(timer);
      return done(null);
    }

    proc.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    proc.on("error", () => {
      if (timer) clearTimeout(timer);
      done(null);
    });
    proc.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) {
        const line = `${output}\n${stderr}`
          .split("\n")
          .map((entry) => entry.trim())
          .find(Boolean);
        done(line || null);
      } else {
        done(null);
      }
    });
  });
}

/**
 * Get fast availability of yt-dlp, ffmpeg, ffprobe and deno without spawning binaries.
 * @param {any} store optional store/getter to resolve custom dir
 */
function getToolsAvailability(store) {
  const buildStatus = (name) => {
    const details = resolveRuntimeBinaryDetails(name, store);
    const exists = !!details.path && fs.existsSync(details.path);
    const status = {
      ok: exists && details.executable,
      path: details.path,
      source: details.source,
      sourceMode: getSourceMode(name,store),
    };
    if (!exists) {
      status.error = "missing";
    } else if (details.blockedReason) {
      status.error = details.blockedReason;
    } else if (!details.executable) {
      status.error = "not-executable";
    }
    return status;
  };

  return {
    ytDlp: buildStatus("yt-dlp"),
    ffmpeg: buildStatus("ffmpeg"),
    deno: buildStatus("deno"),
    ffprobe: buildStatus("ffprobe"),
  };
}

/**
 * Get current versions of yt-dlp, ffmpeg, ffprobe and deno from effective tools directory.
 * @param {any} store optional store/getter to resolve custom dir
 */
async function getToolsVersions(store) {
  const tools = getToolsAvailability(store);
  await Promise.all(
    Object.entries(tools).map(async ([id, tool]) => {
      if (!tool.ok) return;
      try {
        await prepareBinaryForExecution(tool.path);
        const version = await runVersion(
          tool.path,
          [id === "ffmpeg" || id === "ffprobe" ? "-version" : "--version"],
          id === "ytDlp" ? YTDLP_VERSION_TIMEOUT_MS : undefined,
        );
        if (!version) throw new Error("launch-failed");
        tool.version = version;
        try {
          tool.size = fs.statSync(tool.path).size;
        } catch {}
      } catch {
        tool.ok = false;
        tool.error = "launch-failed";
      }
    }),
  );
  return tools;
}

module.exports = { getToolsAvailability, getToolsVersions };
