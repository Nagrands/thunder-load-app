// src/js/app/uiSettingsIpcHandlers.js

const { CHANNELS } = require("../ipc/channels");

function registerUiSettingsIpcHandlers({ ipcMain, mainWindow, store }) {
  ipcMain.on(CHANNELS.WINDOW_MINIMIZE, () => mainWindow?.minimize?.());
  ipcMain.on(CHANNELS.WINDOW_CLOSE, () => mainWindow?.close?.());

  // Chromium suspends silent video (including the picture of a split
  // stream) when a window is occluded, even during native fullscreen.
  const contents = mainWindow?.webContents;
  let playing = false;
  function setPlaying(active) {
    if (active === playing || !contents || contents.isDestroyed()) return;
    playing = active;
    contents.setBackgroundThrottling(!active);
  }
  ipcMain.on(CHANNELS.LIVE_PREVIEW_PLAYING, (event, active) => {
    if (event.sender !== contents || typeof active !== "boolean") return;
    setPlaying(active);
  });
  contents?.on?.("render-process-gone", () => setPlaying(false));
  contents?.on?.("did-start-navigation", ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument) setPlaying(false);
  });

  ipcMain.handle(CHANNELS.GET_DEFAULT_TAB, () =>
    store.get("defaultTab", "download"),
  );

  ipcMain.handle(CHANNELS.SET_DEFAULT_TAB, (_, tabId) =>
    store.set("defaultTab", tabId),
  );

  ipcMain.handle(CHANNELS.GET_PLATFORM_INFO, () => {
    return {
      isMac: process.platform === "darwin",
      isWindows: process.platform === "win32",
    };
  });

  ipcMain.handle(CHANNELS.GET_THEME, () => {
    return store.get("theme", "system");
  });

  ipcMain.handle(CHANNELS.SET_THEME, (event, theme) => {
    store.set("theme", theme);
    return { success: true };
  });

  ipcMain.handle(
    CHANNELS.TOAST,
    (event, message, type = "success", options = {}) => {
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send("toast", message, type, options);
      }
    },
  );

  ipcMain.handle(CHANNELS.GET_FONT_SIZE, () => {
    return store.get("fontSize", "16px");
  });

  ipcMain.handle(CHANNELS.SET_FONT_SIZE, (event, fontSize) => {
    store.set("fontSize", fontSize);
    return { success: true };
  });
}

module.exports = {
  registerUiSettingsIpcHandlers,
};
