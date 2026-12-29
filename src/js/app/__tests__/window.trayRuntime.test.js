const fs = require("fs");
const { EventEmitter } = require("events");

const createNativeImageMock = () => {
  const image = {
    isEmpty: jest.fn(() => false),
    setTemplateImage: jest.fn(),
  };
  return image;
};

jest.mock("electron", () => {
  class MockBrowserWindow {
    constructor() {
      this._events = {};
      this.webContents = { send: jest.fn(), openDevTools: jest.fn() };
      this.isVisible = jest.fn(() => false);
      this.isMinimized = jest.fn(() => true);
      this.show = jest.fn();
      this.hide = jest.fn();
      this.focus = jest.fn();
      this.restore = jest.fn();
      this.minimize = jest.fn();
      this.close = jest.fn();
      this.getSize = jest.fn(() => [1280, 740]);
      this.getMinimumSize = jest.fn(() => [800, 500]);
      this.setSize = jest.fn();
      this.setIcon = jest.fn();
      this.setAppDetails = jest.fn();
      this.loadFile = jest.fn(() => Promise.resolve());
      this.setMenuBarVisibility = jest.fn();
      this.once = jest.fn((event, cb) => {
        this._events[event] = cb;
      });
      this.on = jest.fn((event, cb) => {
        this._events[event] = cb;
      });
    }
  }

  const Tray = jest.fn(() => {
    const handlers = {};
    return {
      handlers,
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
      setToolTip: jest.fn(),
      setContextMenu: jest.fn(),
      popUpContextMenu: jest.fn(),
      setImage: jest.fn(),
      destroy: jest.fn(),
    };
  });

  return {
    BrowserWindow: jest.fn(() => new MockBrowserWindow()),
    clipboard: { readText: jest.fn(() => "") },
    Tray,
    Menu: {
      buildFromTemplate: jest.fn((template) => ({
        template,
        getMenuItemById: jest.fn((id) => {
          const viewMenu = template.find((item) => item.label === "Вид");
          return viewMenu?.submenu?.find((item) => item.id === id) || null;
        }),
      })),
      setApplicationMenu: jest.fn(),
    },
    dialog: { showMessageBoxSync: jest.fn(() => 0) },
    shell: { openPath: jest.fn(() => Promise.resolve("")) },
    ipcMain: { on: jest.fn(), handle: jest.fn() },
    nativeImage: { createFromPath: jest.fn(() => createNativeImageMock()) },
  };
});

jest.mock("electron-window-state", () =>
  jest.fn(() => ({
    x: 0,
    y: 0,
    width: 1280,
    height: 740,
    manage: jest.fn(),
  })),
);

jest.mock("../notifications.js", () => ({
  showTrayNotification: jest.fn(),
}));

const { createWindow, resetWindowStateForTests } = require("../window.js");
const { Tray, ipcMain, nativeImage } = require("electron");

function createStore(values = {}) {
  return {
    get: jest.fn((key, fallback) =>
      Object.prototype.hasOwnProperty.call(values, key)
        ? values[key]
        : fallback,
    ),
    set: jest.fn(),
  };
}

describe("tray runtime behavior", () => {
  let existsSyncSpy;
  let platformDescriptor;

  beforeEach(() => {
    require("electron").BrowserWindow.mockClear();
    Tray.mockClear();
    ipcMain.on.mockClear();
    nativeImage.createFromPath.mockClear();
    require("electron").dialog.showMessageBoxSync.mockClear();
    require("electron").Menu.buildFromTemplate.mockClear();
    require("electron").Menu.setApplicationMenu.mockClear();
    existsSyncSpy = jest.spyOn(fs, "existsSync").mockReturnValue(true);
    platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
    resetWindowStateForTests();
  });

  afterEach(() => {
    existsSyncSpy.mockRestore();
    if (platformDescriptor) {
      Object.defineProperty(process, "platform", platformDescriptor);
    }
  });

  function setPlatform(platform) {
    Object.defineProperty(process, "platform", {
      value: platform,
      configurable: true,
    });
  }

  test("opens detached DevTools on explicit --dev launch", () => {
    setPlatform("darwin");
    const app = Object.assign(new EventEmitter(), {
      getName: () => "Thunder",
      getVersion: () => "1.3.6",
      getAppPath: () => "/tmp/app",
      dock: { setIcon: jest.fn(), setMenu: jest.fn() },
    });
    const args = jest.replaceProperty(process, "argv", [
      ...process.argv,
      "--dev",
    ]);
    try {
      const win = createWindow(app, createStore({}), "/tmp");
      expect(win.webContents.openDevTools).toHaveBeenCalledWith({
        mode: "detach",
      });
      expect(
        require("electron").BrowserWindow.mock.calls[0][0].webPreferences
          .devTools,
      ).toBe(true);
    } finally {
      args.restore();
    }
  });

  test("handles click/double-click/right-click and refresh events on windows tray", async () => {
    setPlatform("win32");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = false;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    const store = createStore({ downloadPath: "/tmp/downloads" });

    const mainWindow = createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
      () => true,
    );
    expect(require("electron").BrowserWindow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        minWidth: 800,
        minHeight: 500,
        icon: expect.objectContaining({ isEmpty: expect.any(Function) }),
        webPreferences: expect.objectContaining({ devTools: false }),
      }),
    );

    expect(mainWindow.webContents.openDevTools).not.toHaveBeenCalled();
    const tray = Tray.mock.results[0].value;
    mainWindow.isVisible.mockReturnValue(false);
    tray.handlers.click();
    expect(mainWindow.restore).toHaveBeenCalledTimes(1);
    expect(mainWindow.show).toHaveBeenCalledTimes(1);
    expect(mainWindow.focus).toHaveBeenCalledTimes(1);

    mainWindow.isVisible.mockReturnValue(true);
    tray.handlers.click();
    expect(mainWindow.hide).toHaveBeenCalledTimes(1);

    tray.handlers["double-click"]();
    expect(mainWindow.show).toHaveBeenCalledTimes(2);
    expect(mainWindow.focus).toHaveBeenCalledTimes(2);

    await tray.handlers["right-click"]();
    expect(require("electron").BrowserWindow).toHaveBeenCalledTimes(2);
    expect(tray.setContextMenu).not.toHaveBeenCalled();
    expect(tray.popUpContextMenu).not.toHaveBeenCalled();

    expect(nativeImage.createFromPath).toHaveBeenCalledWith(
      expect.stringContaining("assets/icons/tray/tray.ico"),
    );
    expect(Tray).toHaveBeenCalledWith(
      expect.objectContaining({ isEmpty: expect.any(Function) }),
    );

    app.emit("thunder-load:tray-refresh");
    expect(tray.setContextMenu).not.toHaveBeenCalled();
  });

  test("sets the packaged Windows app icon on the main window", () => {
    setPlatform("win32");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.6.0";
    app.getAppPath = () => "/tmp/resources/app.asar";
    app.quit = jest.fn();
    app.isPackaged = true;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    createWindow(
      app,
      createStore({ downloadPath: "/tmp/downloads" }),
      "/tmp/downloads",
      () => "1.6.0",
      "",
      "",
      "",
      () => true,
    );

    expect(require("electron").BrowserWindow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        icon: expect.objectContaining({ isEmpty: expect.any(Function) }),
      }),
    );
    expect(
      require("electron").BrowserWindow.mock.results[0].value.setIcon,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ isEmpty: expect.any(Function) }),
    );
    expect(nativeImage.createFromPath).toHaveBeenCalledWith(
      expect.stringMatching(/[\\/]resources[\\/]app-icon\.ico$/),
    );
    expect(
      require("electron").BrowserWindow.mock.results[0].value.setAppDetails,
    ).toHaveBeenCalledWith({
      appId: require("../appIdentity.js").APP_USER_MODEL_ID,
      appIconPath: expect.stringMatching(/[\\/]resources[\\/]app-icon\.ico$/),
    });
  });

  test("creates a template tray image on macOS", () => {
    setPlatform("darwin");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = false;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    const store = createStore({ downloadPath: "/tmp/downloads" });

    createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
      () => true,
    );

    const tray = Tray.mock.results[0].value;
    const trayImageCallIndex = nativeImage.createFromPath.mock.calls.findIndex(
      ([iconPath]) =>
        String(iconPath).includes("assets/icons/tray/trayTemplate.png"),
    );
    const trayImage =
      nativeImage.createFromPath.mock.results[trayImageCallIndex].value;
    expect(nativeImage.createFromPath).toHaveBeenCalledWith(
      expect.stringContaining("assets/icons/tray/trayTemplate.png"),
    );
    expect(trayImage.setTemplateImage).toHaveBeenCalledWith(true);
    expect(Tray).toHaveBeenCalledWith(trayImage);

    const contextMenuCallsBeforeClick = tray.setContextMenu.mock.calls.length;
    tray.handlers.click();
    expect(tray.setContextMenu.mock.calls.length).toBe(
      contextMenuCallsBeforeClick + 1,
    );
    expect(tray.popUpContextMenu).toHaveBeenCalledTimes(1);

    expect(ipcMain.on).not.toHaveBeenCalledWith(
      "download-started",
      expect.any(Function),
    );
  });

  test("window close respects minimize-to-tray behavior on Windows", () => {
    setPlatform("win32");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = false;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    const store = createStore({
      downloadPath: "/tmp/downloads",
      minimizeInsteadOfClose: true,
      closeNotification: false,
    });

    const mainWindow = createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
    );

    const preventDefault = jest.fn();
    mainWindow._events.close({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mainWindow.hide).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
  });

  test("keeps one application tray and targets the recreated window", () => {
    setPlatform("win32");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = false;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };
    const store = createStore({ downloadPath: "/tmp/downloads" });

    const firstWindow = createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
      () => true,
    );
    const secondWindow = createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
      () => true,
    );

    expect(Tray).toHaveBeenCalledTimes(1);
    expect(app.listenerCount("thunder-load:tray-refresh")).toBe(1);

    const tray = Tray.mock.results[0].value;
    tray.handlers.click();

    expect(firstWindow.show).not.toHaveBeenCalled();
    expect(secondWindow.show).toHaveBeenCalledTimes(1);
  });

  test("hides window without interrupting an active download", () => {
    setPlatform("win32");
    const { dialog } = require("electron");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = false;
    app.isQuitting = false;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    const store = createStore({
      downloadPath: "/tmp/downloads",
      minimizeInsteadOfClose: false,
      closeNotification: false,
    });

    const mainWindow = createWindow(
      app,
      store,
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
      () => true,
      () => true,
    );

    const preventDefault = jest.fn();
    mainWindow._events.close({ preventDefault });

    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
    expect(mainWindow.hide).toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
  });

  test("allows the window to close without re-entering quit during shutdown", () => {
    setPlatform("darwin");
    const app = new EventEmitter();
    app.getName = () => "Thunder";
    app.getVersion = () => "1.3.6";
    app.getAppPath = () => "/tmp/app";
    app.quit = jest.fn();
    app.isPackaged = true;
    app.isQuitting = true;
    app.dock = { setIcon: jest.fn(), setMenu: jest.fn() };

    const mainWindow = createWindow(
      app,
      createStore({ minimizeInsteadOfClose: false }),
      "/tmp/downloads",
      () => "1.3.6",
      "",
      "",
      "",
    );
    const preventDefault = jest.fn();

    mainWindow._events.close({ preventDefault });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
  });
});
