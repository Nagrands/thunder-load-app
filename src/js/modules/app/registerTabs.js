import TabSystem from "../tabSystem.js";
import renderDownloaderView from "../views/downloaderView.js";
import { initDownloaderBackgroundPreview } from "../downloaderBackgroundPreview.js";
import { initDownloaderLivePreview } from "../downloaderLivePreview.js";
import { getDefaultTab } from "../features/settings/defaultTabStore.js";
import { applyI18n, t } from "../i18n.js";
import { requestToolsView } from "../toolsNavigation.js";

const GLOBAL_SELECTOR = [
  "#nav-visibility-sentinel",
  ".modal-overlay",
  ".settings-modal",
  ".whats-modal",
  "#context-menu",
].join(",");

function createWrappers(mainView) {
  const downloaderWrapper = document.createElement("div");
  downloaderWrapper.id = "downloader-view";
  downloaderWrapper.className = "view-wrapper tab-view downloader-view";

  const toolsWrapper = document.createElement("div");
  toolsWrapper.id = "tools-view-wrapper";
  toolsWrapper.className = "view-wrapper tab-view";
  toolsWrapper.style.display = "none";

  Array.from(mainView.children).forEach((child) => {
    if (!child.matches(GLOBAL_SELECTOR)) {
      downloaderWrapper.appendChild(child);
    }
  });

  mainView.prepend(downloaderWrapper);
  mainView.appendChild(toolsWrapper);
  return { downloaderWrapper, toolsWrapper };
}

function disposeToolsWrapperContent(toolsWrapper) {
  toolsRenderVersion += 1;
  const toolsView = toolsWrapper?.firstElementChild;
  if (!toolsView) return;
  try {
    toolsView.dispatchEvent(
      new CustomEvent("tools:view-hidden", { bubbles: true }),
    );
  } catch {}
  toolsWrapper.replaceChildren();
}

let downloaderToolsStatusModulePromise = null;
let toolsViewModulePromise = null;
let toolsRenderVersion = 0;
let lazyModuleLoaders = {
  loadDownloaderToolsStatusModule: () => import("../downloaderToolsStatus.js"),
  loadToolsViewModule: () => import("../views/toolsView.js"),
};

function loadDownloaderToolsStatusModule() {
  if (!downloaderToolsStatusModulePromise) {
    downloaderToolsStatusModulePromise =
      lazyModuleLoaders.loadDownloaderToolsStatusModule();
  }
  return downloaderToolsStatusModulePromise;
}

function loadToolsViewModule() {
  if (!toolsViewModulePromise) {
    toolsViewModulePromise = lazyModuleLoaders.loadToolsViewModule();
  }
  return toolsViewModulePromise;
}

function initializeDownloaderToolsStatus() {
  loadDownloaderToolsStatusModule()
    .then(({ initDownloaderToolsStatus }) => {
      initDownloaderToolsStatus();
    })
    .catch((error) => {
      console.error(
        "[Startup] Downloader tools status lazy init failed:",
        error,
      );
    });
}

async function renderToolsTab(toolsWrapper) {
  try {
    const renderVersion = ++toolsRenderVersion;
    const shouldAppend = !toolsWrapper.hasChildNodes();
    if (!toolsWrapper.hasChildNodes()) {
      const { default: renderToolsView } = await loadToolsViewModule();
      if (
        !toolsWrapper.isConnected ||
        !shouldAppend ||
        renderVersion !== toolsRenderVersion
      ) {
        return;
      }
      if (toolsWrapper.hasChildNodes()) {
        applyI18n(toolsWrapper);
        return;
      }
      toolsWrapper.appendChild(renderToolsView());
    }
    applyI18n(toolsWrapper);
  } catch (error) {
    console.error("[Startup] Tools view lazy render failed:", error);
  }
}

async function ensureInitialTabReady(tabId, wrappers) {
  if (tabId === "tools") {
    await renderToolsTab(wrappers.toolsWrapper);
    return;
  }
}

export async function registerTabs(mainView) {
  const wrappers = createWrappers(mainView);
  const openHistoryBtn = document.getElementById("open-history");
  const showHistory = (flag) => {
    if (openHistoryBtn) openHistoryBtn.style.display = flag ? "" : "none";
  };

  showHistory(false);

  const tabs = new TabSystem(".group-menu", "#main-view");
  tabs.addTab(
    "download",
    t("tabs.download"),
    "fa-solid fa-download",
    () => {
      renderDownloaderView(wrappers.downloaderWrapper);
      initDownloaderBackgroundPreview();
      initDownloaderLivePreview();
      initializeDownloaderToolsStatus();
      applyI18n(wrappers.downloaderWrapper);
      return wrappers.downloaderWrapper;
    },
    { onShow: () => showHistory(true), onHide: () => showHistory(false) },
  );

  tabs.addTab(
    "tools",
    t("tabs.tools"),
    "fa-solid fa-screwdriver-wrench",
    () => {
      void renderToolsTab(wrappers.toolsWrapper);
      return wrappers.toolsWrapper;
    },
    {
      onShow: () => showHistory(false),
      onHide: () => {
        disposeToolsWrapperContent(wrappers.toolsWrapper);
      },
    },
  );

  const defaultTab = await getDefaultTab();
  const requestedToolView = defaultTab === "backup" ? "backup" : "";
  const resolvedDefaultTab =
    defaultTab === "backup"
      ? "tools"
      : ["download", "tools"].includes(defaultTab)
        ? defaultTab
        : "download";
  const tabToActivate = resolvedDefaultTab;

  if (requestedToolView) {
    requestToolsView(requestedToolView);
  }
  await ensureInitialTabReady(tabToActivate, wrappers);
  showHistory(tabToActivate === "download");
  tabs.activateTab(tabToActivate);

  return {
    tabs,
    wrappers,
    dispose() {},
  };
}

export function __test_setLazyModuleLoaders(loaders = {}) {
  downloaderToolsStatusModulePromise = null;
  toolsViewModulePromise = null;
  toolsRenderVersion = 0;
  lazyModuleLoaders = {
    ...lazyModuleLoaders,
    ...loaders,
  };
}
