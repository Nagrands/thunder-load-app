const path = require("path");
const log = require("electron-log");

const { CHANNELS } = require("../../ipc/channels");
const { normalizeCookies } = require("./preferences");

function registerDownloadIpcHandlers({ ipcMain, runtime }) {
  const queue = runtime.queue;
  const managed = () => queue?.initialized;
  if (queue) ipcMain.handle("queue-command", (_, cmd) => queue.command(cmd));
  ipcMain.handle(CHANNELS.DOWNLOAD_PARTIAL, (_, id) => {
    if (typeof id !== "string" || !id.trim() || id.length > 256) return false;
    return runtime.hasPartial(id);
  });
  const metadataOptions = (options) => ({
    background: options?.background === true,
    forceRefresh: options?.forceRefresh === true,
    requestId:
      typeof options?.requestId === "string" ? options.requestId : undefined,
  });
  ipcMain.handle(CHANNELS.GET_VIDEO_PREVIEW, (_event, url, options) =>
    runtime.getVideoPreview(url, metadataOptions(options)),
  );
  ipcMain.handle(CHANNELS.GET_VIDEO_INFO, (_event, url, options) =>
    runtime.getVideoInfo(url, metadataOptions(options)),
  );
  ipcMain.handle(CHANNELS.CANCEL_VIDEO_INFO_REQUEST, (_event, payload) =>
    runtime.cancelVideoInfo(payload),
  );
  ipcMain.handle(
    CHANNELS.DOWNLOAD_VIDEO,
    (event, url, quality, requestedJobId = null) =>
      managed()
        ? queue.command({
            type: "add",
            jobs: [{ url, quality, jobId: requestedJobId }],
          })
        : runtime.start({ event, url, quality, jobId: requestedJobId }),
  );
  ipcMain.handle(CHANNELS.CANCEL_DOWNLOAD_JOB, (_event, payload) =>
    managed()
      ? (queue.command({ type: "cancel", id: payload?.jobId }),
        { success: true, cancelled: true })
      : runtime.cancel(payload?.jobId),
  );
  ipcMain.handle(CHANNELS.STOP_DOWNLOAD, () =>
    managed()
      ? (queue.command({ type: "cancelAll" }),
        { success: true, cancelled: true })
      : runtime.cancelAll(),
  );
}

function isValidCookiesFilePath(filePath, isValidFilePath) {
  return (
    typeof filePath === "string" &&
    path.isAbsolute(filePath) &&
    isValidFilePath(filePath)
  );
}

function registerDownloadPreferencesIpcHandlers(options) {
  const { dialog, ipcMain, isValidFilePath, mainWindow, preferences, runtime } =
    options;
  ipcMain.handle(CHANNELS.SELECT_DOWNLOAD_FOLDER, async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths?.length) return { success: false };
    return preferences.setPath(result.filePaths[0]);
  });
  ipcMain.handle(CHANNELS.SET_DOWNLOAD_PATH, async (_event, nextPath) => {
    const result = await preferences.setPath(nextPath);
    return result.success
      ? { success: true }
      : { success: false, error: result.error };
  });
  ipcMain.handle(CHANNELS.GET_DOWNLOAD_PATH, () => preferences.getPath());
  ipcMain.handle(CHANNELS.SET_DOWNLOAD_PARALLEL_LIMIT, (_event, value) => ({
    success: true,
    limit: runtime.queue
      ? runtime.queue.command({
          type: "limits",
          value: { ...runtime.queue.view().limits, download: value },
        }).limits.download
      : runtime.setParallelLimit(value),
  }));
  ipcMain.handle(
    CHANNELS.GET_DOWNLOAD_PARALLEL_LIMIT,
    () => runtime.queue?.view().limits.download ?? runtime.getParallelLimit(),
  );
  ipcMain.handle(CHANNELS.GET_YTDLP_COOKIES_SETTINGS, () =>
    preferences.getCookies(),
  );
  ipcMain.handle(CHANNELS.SET_YTDLP_COOKIES_SETTINGS, (_event, value) => {
    const settings = normalizeCookies(value);
    if (
      settings.mode === "file" &&
      settings.filePath &&
      !isValidCookiesFilePath(settings.filePath, isValidFilePath)
    ) {
      return {
        success: false,
        error: "Invalid cookies file path",
        settings: preferences.getCookies(),
      };
    }
    preferences.setCookies(settings);
    return { success: true, settings };
  });
  ipcMain.handle(CHANNELS.SELECT_YTDLP_COOKIES_FILE, async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ["openFile"],
        filters: [
          { name: "Cookies", extensions: ["txt"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { success: false, canceled: true };
      }
      const filePath = result.filePaths[0];
      if (!isValidCookiesFilePath(filePath, isValidFilePath)) {
        return { success: false, error: "Invalid cookies file path" };
      }
      return { success: true, filePath };
    } catch (error) {
      log.error("select-ytdlp-cookies-file error:", error);
      return { success: false, error: error.message || String(error) };
    }
  });
}

module.exports = {
  registerDownloadIpcHandlers,
  registerDownloadPreferencesIpcHandlers,
};
