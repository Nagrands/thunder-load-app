function createToolViewState() {
  const state = {
    currentToolView: "launcher",
    toolsPlatformInfo: { isWindows: false, platform: "" },
    isWindowsPlatform: false,
  };

  const setPlatformInfo = (info = {}) => {
    state.toolsPlatformInfo = {
      isWindows: !!info?.isWindows,
      platform: String(info?.platform || ""),
    };
    state.isWindowsPlatform = !!state.toolsPlatformInfo.isWindows;
    return state.toolsPlatformInfo;
  };

  const isToolAvailable = (toolView) => {
    if (toolView === "media-inspector") return true;
    if (toolView === "media-converter") return true;
    if (toolView === "backup") return true;
    return (
      toolView === "launcher" ||
      toolView === "wg" ||
      toolView === "hash" ||
      toolView === "downloader-tools"
    );
  };

  const resolveInitialToolView = () => "launcher";

  const setCurrentToolView = (nextView) => {
    state.currentToolView = String(nextView || "launcher");
    return state.currentToolView;
  };

  const persistCurrentToolView = () => {};

  return {
    get currentToolView() {
      return state.currentToolView;
    },
    get isWindowsPlatform() {
      return state.isWindowsPlatform;
    },
    get toolsPlatformInfo() {
      return state.toolsPlatformInfo;
    },
    isToolAvailable,
    persistCurrentToolView,
    resolveInitialToolView,
    setCurrentToolView,
    setPlatformInfo,
  };
}

export { createToolViewState };
