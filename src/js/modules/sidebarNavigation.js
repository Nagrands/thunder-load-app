import { initTooltips } from "./tooltipInitializer.js";
import { getLanguage, t } from "./i18n.js";
import { getHistoryData } from "./state.js";

const dom = {
  root: null,
  version: null,
  toolsAction: null,
  toolsStatus: null,
  sidebarNavHost: null,
  groupMenu: null,
  historySection: null,
  historyList: null,
  historyCount: null,
  downloadsHistoryCount: null,
};

const state = {
  isInitialized: false,
  activeTabId: "download",
  focusedHistoryId: "",
};

function setSoftVisibility(element, visible) {
  if (!element) return;
  element.hidden = false;
  element.classList.toggle("is-hidden", !visible);
  element.setAttribute("aria-hidden", visible ? "false" : "true");
}

function bindDom() {
  dom.root = document.getElementById("app-sidebar");
  dom.version = document.getElementById("sidebar-app-version");
  dom.toolsAction = document.getElementById("dl-tools-action");
  dom.toolsStatus = document.getElementById("sidebar-tools-status");
  dom.sidebarNavHost = document.getElementById("sidebar-tab-nav");
  dom.groupMenu = document.querySelector(".group-menu");
  dom.historySection = document.getElementById("app-sidebar-history");
  dom.historyList = document.getElementById("app-sidebar-history-list");
  dom.historyCount = document.getElementById("app-sidebar-history-count");
  dom.downloadsHistoryCount = document.getElementById(
    "downloads-history-count",
  );

  return !!(
    dom.root &&
    dom.version &&
    dom.toolsAction &&
    dom.toolsStatus &&
    dom.sidebarNavHost &&
    dom.groupMenu
  );
}

function createRecentThumbnail(entry) {
  const thumb = document.createElement("span");
  thumb.className = "app-sidebar-history__thumb";
  thumb.setAttribute("aria-hidden", "true");
  const showIcon = () => {
    const format = entry.quality || entry.resolution || entry.format || "";
    const icon = document.createElement("i");
    const kind =
      entry.downloadKind === "subtitle" || /^subtitle\s*:/i.test(format)
        ? "closed-captioning"
        : /audio/i.test(format) ||
            /\.(mp3|m4a|flac|wav|opus|ogg)$/i.test(entry.fileName)
          ? "music"
          : "film";
    icon.className = `fa-solid fa-${kind}`;
    thumb.replaceChildren(icon);
  };
  if (entry.thumbnail) {
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("error", showIcon, { once: true });
    image.src = entry.thumbnail;
    thumb.append(image);
  } else {
    showIcon();
  }
  return thumb;
}

function renderRecentHistory() {
  if (!dom.historySection || !dom.historyList) return;
  let displayLimit = 3;
  try {
    const savedCount = localStorage.getItem("appSidebarHistoryCount");
    if (["0", "3", "6"].includes(savedCount)) {
      displayLimit = Number(savedCount);
    }
  } catch {}
  const entries = (Array.isArray(getHistoryData()) ? getHistoryData() : [])
    .map((entry, index) => ({ entry, index, date: getHistoryDate(entry) }))
    .sort((a, b) => {
      if (a.date === null && b.date === null) return a.index - b.index;
      if (a.date === null) return 1;
      if (b.date === null) return -1;
      return b.date - a.date;
    })
    .slice(0, displayLimit);
  dom.historySection.hidden = displayLimit === 0;
  const recent = document.getElementById("recent-files");
  if (recent) recent.hidden = dom.historySection.hidden;
  syncTotalHistoryCount();
  dom.historyList.replaceChildren();
  entries.forEach(({ entry, date }) => {
    const historyId = String(entry?.id ?? "");
    const status =
      entry?.isMissing || entry?.status === "missing"
        ? "missing"
        : entry?.error ||
            entry?.status === "failed" ||
            entry?.downloadStatus === "failed"
          ? "failed"
          : "completed";
    const listItem = document.createElement("article");
    listItem.setAttribute("role", "listitem");
    const item = document.createElement("button");
    item.type = "button";
    item.className = "app-sidebar-history__item";
    item.classList.toggle(
      "is-current",
      Boolean(historyId) && historyId === state.focusedHistoryId,
    );
    item.dataset.historyId = historyId;
    item.addEventListener("click", () => {
      if (!historyId) return;
      dom.historySection.hidePopover?.();
      document.getElementById("app-tab-download")?.click();
      state.focusedHistoryId = historyId;
      dom.historyList
        .querySelectorAll(".app-sidebar-history__item.is-current")
        .forEach((current) => current.classList.remove("is-current"));
      item.classList.add("is-current");
      window.dispatchEvent(
        new CustomEvent("history:focus-entry-requested", {
          detail: { id: historyId },
        }),
      );
    });
    const content = document.createElement("span");
    content.className = "app-sidebar-history__content";
    const title = document.createElement("span");
    title.className = "app-sidebar-history__title";
    title.textContent =
      entry?.fileName ||
      entry?.title ||
      entry?.sourceUrl ||
      t("history.file.untitled");
    title.title = title.textContent;
    const meta = document.createElement("span");
    meta.className = "app-sidebar-history__meta";
    const statusText = document.createElement("span");
    statusText.className = `app-sidebar-history__status-label is-${status}`;
    statusText.textContent = t(`sidebar.history.${status}`);
    const time = document.createElement("time");
    time.className = "app-sidebar-history__time";
    time.textContent = date
      ? date.toLocaleString(getLanguage() === "ru" ? "ru-RU" : "en-US", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : t("sidebar.history.unknownTime");
    if (date) time.dateTime = date.toISOString();
    meta.append(statusText, time);
    content.append(title, meta);
    item.append(createRecentThumbnail(entry), content);
    listItem.appendChild(item);
    dom.historyList.appendChild(listItem);
  });
}

function syncTotalHistoryCount(count = null) {
  if (!dom.historyCount) return;
  const total =
    count ?? Number(dom.downloadsHistoryCount?.textContent?.trim() || 0);
  dom.historyCount.textContent = String(Math.max(0, Number(total) || 0));
}

function getHistoryDate(entry = {}) {
  const raw =
    entry.timestamp || entry.createdAt || entry.dateText || entry.dateTime;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function syncToolsVisibility() {
  if (!dom.toolsStatus || !dom.toolsAction) return;
  const shouldShow = state.activeTabId === "download";
  dom.toolsStatus.classList.toggle("is-context-hidden", !shouldShow);
  dom.toolsStatus.setAttribute("aria-hidden", shouldShow ? "false" : "true");
  dom.toolsAction.classList.toggle("is-context-hidden", !shouldShow);
  dom.toolsAction.setAttribute("aria-hidden", shouldShow ? "false" : "true");
}

async function refreshVersion() {
  try {
    const version = await window.electron?.invoke?.("get-version");
    const label = version ? `v${version}` : "v?";
    dom.version.textContent = label;
    dom.version.setAttribute("title", label);
    dom.version.setAttribute("data-bs-original-title", label);
  } catch (error) {
    console.warn("[sidebarNavigation] Failed to resolve app version:", error);
    dom.version.textContent = "v?";
  }
}

function handleTabsActivated(event) {
  state.activeTabId = String(event?.detail?.id || "").trim() || "download";
  syncToolsVisibility();
}

function handleI18nChanged() {
  syncToolsVisibility();
  renderRecentHistory();
  try {
    initTooltips();
  } catch {}
}

function initSidebarNavigation() {
  if (!bindDom()) return;

  if (!state.isInitialized) {
    window.addEventListener("tabs:activated", handleTabsActivated);
    window.addEventListener("i18n:changed", handleI18nChanged);
    window.addEventListener("history:data-changed", renderRecentHistory);
    window.addEventListener("history:total-count-changed", (event) => {
      syncTotalHistoryCount(event?.detail?.count);
    });
    window.addEventListener(
      "app-sidebar:history-count-changed",
      renderRecentHistory,
    );
    state.isInitialized = true;
  }

  dom.groupMenu.setAttribute("role", "tablist");
  dom.groupMenu.setAttribute("aria-label", t("topbar.nav"));
  state.activeTabId =
    document.querySelector(".group-menu .menu-item.active")?.dataset?.menu ||
    "download";
  setSoftVisibility(dom.sidebarNavHost, true);
  syncToolsVisibility();
  renderRecentHistory();
  void refreshVersion();

  try {
    initTooltips();
  } catch {}
}

export { initSidebarNavigation };
