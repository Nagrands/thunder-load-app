describe("bootstrapRenderer", () => {
  let mocks;

  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = `
      <div id="app-preloader"></div>
      <div id="main-view"></div>
      <input id="url" />
      <button id="download-button" type="button"></button>
      <button id="download-cancel" type="button"></button>
    `;
    window.bootstrap = {};
    window.electron = {
      getPlatformInfo: jest.fn().mockResolvedValue({
        isMac: false,
        isWindows: true,
      }),
    };
    mocks = {
      initHistory: jest.fn(),
      initHistoryState: jest.fn().mockResolvedValue(undefined),
      initIconUpdater: jest.fn(),
      initHotkeys: jest.fn(),
      initNetworkListeners: jest.fn(),
      initContextMenu: jest.fn(),
      initWhatsNewModal: jest.fn(),
      initSettings: jest.fn(),
      initUrlInputHandler: jest.fn(),
      initDownloaderBackgroundPreview: jest.fn(),
      initDownloaderLivePreview: jest.fn(),
      initSort: jest.fn(),
      initHistoryFilter: jest.fn(),
      initHistoryActions: jest.fn(),
      initDownloadActions: jest.fn(),
      initSidebarNavigation: jest.fn(),
      initDownloadCancel: jest.fn(),
      initDownloadCompleteHandler: jest.fn(),
      initExternalLinksHandler: jest.fn(),
      initTooltips: jest.fn(),
      initModalHandlers: jest.fn(),
      initElectronEvents: jest.fn(),
      initDownloadProgress: jest.fn(),
      initClipboardHandler: jest.fn(),
      initInterfaceHandlers: jest.fn(),
      initSettingsModal: jest.fn(),
      initUpdateHandler: jest.fn(),
      initTopBarThemeToggle: jest.fn(),
      initTopBarResponsive: jest.fn(),
      initWindowControls: jest.fn(() => jest.fn()),
      initFirstRunModal: jest.fn(),
      initializeTheme: jest.fn().mockResolvedValue(undefined),
      initializeFontSize: jest.fn().mockResolvedValue(undefined),
      initLowEffectsFromStore: jest.fn(),
      initPageBackgroundMode: jest.fn(),
      initScrollLockRepair: jest.fn(),
      initI18n: jest.fn(),
      t: jest.fn(() => "Thunder"),
      registerTabs: jest.fn().mockResolvedValue({
        tabs: { setTabLabel: jest.fn() },
      }),
      registerI18nListeners: jest.fn(),
      registerStatusMessageListener: jest.fn(),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
    delete window.requestIdleCallback;
  });

  test("marks body ready after critical init and defers non-critical modules", async () => {
    localStorage.setItem("developerToolsUnlocked", "true");
    localStorage.setItem("developerDisableDownloaderTab", "true");
    let idleCallback = null;
    window.requestIdleCallback = jest.fn((cb) => {
      idleCallback = cb;
      return 1;
    });
    mocks.initHistoryState.mockReturnValue(new Promise(() => {}));

    let startRenderer;
    jest.isolateModules(() => {
      jest.doMock("../history.js", () => ({
        initHistory: mocks.initHistory,
        initHistoryState: mocks.initHistoryState,
      }));
      jest.doMock("../iconUpdater.js", () => ({
        initIconUpdater: mocks.initIconUpdater,
      }));
      jest.doMock("../hotkeys.js", () => ({ initHotkeys: mocks.initHotkeys }));
      jest.doMock("../network.js", () => ({
        initNetworkListeners: mocks.initNetworkListeners,
      }));
      jest.doMock("../contextMenu.js", () => ({
        initContextMenu: mocks.initContextMenu,
      }));
      jest.doMock("../whatsNewModal.js", () => ({
        initWhatsNewModal: mocks.initWhatsNewModal,
      }));
      jest.doMock("../settings.js", () => ({
        initSettings: mocks.initSettings,
      }));
      jest.doMock("../urlInputHandler.js", () => ({
        initUrlInputHandler: mocks.initUrlInputHandler,
      }));
      jest.doMock("../downloaderBackgroundPreview.js", () => ({
        initDownloaderBackgroundPreview: mocks.initDownloaderBackgroundPreview,
      }));
      jest.doMock("../downloaderLivePreview.js", () => ({
        initDownloaderLivePreview: mocks.initDownloaderLivePreview,
      }));
      jest.doMock("../sort.js", () => ({ initSort: mocks.initSort }));
      jest.doMock("../historyFilter.js", () => ({
        initHistoryFilter: mocks.initHistoryFilter,
      }));
      jest.doMock("../features/history/actions.js", () => ({
        initHistoryActions: mocks.initHistoryActions,
      }));
      jest.doMock("../downloadActions.js", () => ({
        initDownloadActions: mocks.initDownloadActions,
      }));
      jest.doMock("../sidebarNavigation.js", () => ({
        initSidebarNavigation: mocks.initSidebarNavigation,
      }));
      jest.doMock("../downloadCancel.js", () => ({
        initDownloadCancel: mocks.initDownloadCancel,
      }));
      jest.doMock("../downloadCompleteHandler.js", () => ({
        initDownloadCompleteHandler: mocks.initDownloadCompleteHandler,
      }));
      jest.doMock("../externalLinks.js", () => ({
        initExternalLinksHandler: mocks.initExternalLinksHandler,
      }));
      jest.doMock("../tooltipInitializer.js", () => ({
        initTooltips: mocks.initTooltips,
      }));
      jest.doMock("../modalHandlers.js", () => ({
        initModalHandlers: mocks.initModalHandlers,
      }));
      jest.doMock("../electronEvents.js", () => ({
        initElectronEvents: mocks.initElectronEvents,
      }));
      jest.doMock("../downloadProgress.js", () => ({
        initDownloadProgress: mocks.initDownloadProgress,
      }));
      jest.doMock("../clipboardHandler.js", () => ({
        initClipboardHandler: mocks.initClipboardHandler,
      }));
      jest.doMock("../interfaceHandlers.js", () => ({
        initInterfaceHandlers: mocks.initInterfaceHandlers,
      }));
      jest.doMock("../settingsModal.js", () => ({
        initSettingsModal: mocks.initSettingsModal,
      }));
      jest.doMock("../updateHandler.js", () => ({
        initUpdateHandler: mocks.initUpdateHandler,
      }));
      jest.doMock("../topBarThemeToggle.js", () => ({
        initTopBarThemeToggle: mocks.initTopBarThemeToggle,
      }));
      jest.doMock("../topBarResponsive.js", () => ({
        initTopBarResponsive: mocks.initTopBarResponsive,
      }));
      jest.doMock("../windowControls.js", () => ({
        initWindowControls: mocks.initWindowControls,
      }));
      jest.doMock("../firstRunModal.js", () => ({
        initFirstRunModal: mocks.initFirstRunModal,
      }));
      jest.doMock("../themeManager.js", () => ({
        initializeTheme: mocks.initializeTheme,
      }));
      jest.doMock("../fontSizeManager.js", () => ({
        initializeFontSize: mocks.initializeFontSize,
      }));
      jest.doMock("../effectsMode.js", () => ({
        initLowEffectsFromStore: mocks.initLowEffectsFromStore,
      }));
      jest.doMock("../pageBackgroundMode.js", () => ({
        initPageBackgroundMode: mocks.initPageBackgroundMode,
      }));
      jest.doMock("../scrollLockRepair.js", () => ({
        initScrollLockRepair: mocks.initScrollLockRepair,
      }));
      jest.doMock("../i18n.js", () => ({
        initI18n: mocks.initI18n,
        t: mocks.t,
      }));
      jest.doMock("../app/registerTabs.js", () => ({
        registerTabs: mocks.registerTabs,
      }));
      jest.doMock("../app/registerGlobalListeners.js", () => ({
        registerI18nListeners: mocks.registerI18nListeners,
        registerStatusMessageListener: mocks.registerStatusMessageListener,
      }));

      ({ startRenderer } = require("../app/bootstrapRenderer.js"));
    });

    const preloader = document.getElementById("app-preloader");
    [
      "wgUnlockDisabled",
      "toolsWgAdvancedOpen",
      "wg-log-v2",
      "wg-log",
      "wg-last-send-time",
      "backupDisabled",
      "toolsRememberLastView",
      "toolsLastView",
      "bk_view_mode",
      "bk_log_visible",
    ].forEach((key) => localStorage.setItem(key, "true"));
    await startRenderer();

    expect(localStorage.getItem("developerToolsUnlocked")).toBeNull();
    expect(localStorage.getItem("developerDisableDownloaderTab")).toBeNull();
    expect(localStorage.getItem("migration.toolsSettingsRemoved.v1")).toBe("1");
    [
      "wgUnlockDisabled",
      "toolsWgAdvancedOpen",
      "wg-log-v2",
      "wg-log",
      "wg-last-send-time",
      "backupDisabled",
      "toolsRememberLastView",
      "toolsLastView",
      "bk_view_mode",
      "bk_log_visible",
    ].forEach((key) => expect(localStorage.getItem(key)).toBeNull());
    expect(mocks.initI18n).toHaveBeenCalled();
    expect(mocks.initializeTheme).toHaveBeenCalled();
    expect(mocks.initializeFontSize).toHaveBeenCalled();
    expect(mocks.initPageBackgroundMode).toHaveBeenCalled();
    expect(mocks.initScrollLockRepair).toHaveBeenCalled();
    expect(mocks.registerTabs).toHaveBeenCalledWith(
      document.getElementById("main-view"),
    );
    expect(mocks.initDownloaderBackgroundPreview).not.toHaveBeenCalled();
    expect(mocks.initDownloaderLivePreview).not.toHaveBeenCalled();
    expect(mocks.initUrlInputHandler).toHaveBeenCalled();
    expect(mocks.initHistory).toHaveBeenCalled();
    expect(mocks.initHistoryState).not.toHaveBeenCalled();
    expect(mocks.initTopBarResponsive).toHaveBeenCalled();
    expect(mocks.initWindowControls).toHaveBeenCalled();
    expect(mocks.initFirstRunModal).toHaveBeenCalled();
    expect(mocks.registerStatusMessageListener).toHaveBeenCalled();
    expect(document.body.classList.contains("is-windows")).toBe(true);
    expect(document.body.classList.contains("is-mac")).toBe(false);
    expect(document.body.classList.contains("ready")).toBe(true);
    expect(preloader.isConnected).toBe(false);

    expect(mocks.initSettings).not.toHaveBeenCalled();
    expect(mocks.initTooltips).not.toHaveBeenCalled();
    expect(window.requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(typeof idleCallback).toBe("function");

    idleCallback();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.initHistoryState).toHaveBeenCalled();
    expect(mocks.initSettings).toHaveBeenCalled();
    expect(mocks.initSidebarNavigation).toHaveBeenCalled();
    expect(mocks.initTooltips).toHaveBeenCalled();
    expect(mocks.initUpdateHandler).toHaveBeenCalled();
  });
});
