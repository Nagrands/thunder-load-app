// src/js/app/toolsVersionsIpcHandlers.js

const log = require("electron-log");
const { CHANNELS } = require("../ipc/channels");
const { getToolsAvailability, getToolsVersions } = require("./toolsVersions");

function markDarwinFfmpegSkipUpdates(tools) {
  if (process.platform === "darwin" && tools?.ffmpeg) {
    tools.ffmpeg.skipUpdates = true;
  }
  return tools;
}

function registerToolsVersionsIpcHandlers({
  ipcMain,
  store,
  dependencyActions,
}) {
  ipcMain.handle(CHANNELS.TOOLS_GETVERSIONS, async () => {
    try {
      const tools = markDarwinFfmpegSkipUpdates(await getToolsVersions(store));

      if (dependencyActions) {
        for (const [id, tool] of Object.entries(tools)) {
          if (tool.sourceMode === "system") tool.skipUpdates = true;
          else tool.previousVersion = dependencyActions.previousVersion(id);
        }
      }
      log.info("Загрузчик → Проверка версий инструментов завершена", {
        ytDlpOk: tools?.ytDlp?.ok === true,
        ffmpegOk: tools?.ffmpeg?.ok === true,
        ffmpegVersion: tools?.ffmpeg?.version || null,
      });

      return tools;
    } catch (error) {
      log.error("Error in TOOLS_GETVERSIONS:", error);
      return {
        ffprobe: { ok: false, error: error.message },
        ytDlp: { ok: false, error: error.message },
        ffmpeg: { ok: false, error: error.message },
        deno: { ok: false, error: error.message },
      };
    }
  });

  ipcMain.handle(CHANNELS.TOOLS_GET_AVAILABILITY, async () => {
    try {
      return markDarwinFfmpegSkipUpdates(getToolsAvailability(store));
    } catch (error) {
      log.error("Error in TOOLS_GET_AVAILABILITY:", error);
      return {
        ffprobe: { ok: false, error: error.message },
        ytDlp: { ok: false, error: error.message },
        ffmpeg: { ok: false, error: error.message },
        deno: { ok: false, error: error.message },
      };
    }
  });
}

module.exports = {
  registerToolsVersionsIpcHandlers,
  __test: {
    markDarwinFfmpegSkipUpdates,
  },
};
