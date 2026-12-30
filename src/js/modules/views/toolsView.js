// src/js/modules/views/toolsView.js

import { initTooltips } from "../tooltipInitializer.js";
import { applyI18n, t } from "../i18n.js";
import { consumeRequestedToolsView } from "../toolsNavigation.js";
import {
  deactivateToolsInfo,
  destroyToolsInfo,
  refreshToolsInfoState,
  renderToolsInfo,
} from "../toolsInfo.js";
import renderBackup from "./backupView.js";
import {
  initMediaConverterSection,
  renderMediaConverterSection,
} from "./tools/mediaConverterSection.js";
import { initMediaInspectorSection } from "./tools/mediaInspectorSection.js";
import {
  initHashCheckSection,
  renderHashCheckSection,
} from "./tools/hashCheckSection.js";
import { createCleanupRegistry } from "./tools/cleanupRegistry.js";
import { createToolsEntranceAnimation } from "./tools/toolsEntranceAnimation.js";
import { createToolViewState } from "./tools/toolViewState.js";

export default function renderToolsView() {
  const getEl = (id, root = document) => root.querySelector(`#${id}`);
  const container = document.createElement("div");
  container.className = "tools-center";

  const view = document.createElement("div");
  view.id = "tools-view";
  view.className = "tools-root";

  const cleanup = createCleanupRegistry();
  const toolState = createToolViewState();
  const toolNavigationItems = [
    ["launcher", "fa-grip", "tools.sidebar.all"],
    ["downloader-tools", "fa-download", "tools.nav.current.downloaderTools"],
    ["hash", "fa-fingerprint", "tools.nav.current.hash"],
    ["media-converter", "fa-right-left", "tools.nav.current.mediaConverter"],
    ["media-inspector", "fa-film", "tools.nav.current.mediaInspector"],
    ["backup", "fa-box-archive", "tools.nav.current.backup"],
  ];
  const renderToolNavigation = (className) => {
    return toolNavigationItems
      .map(
        ([tool, icon, labelKey]) =>
          `<button type="button" class="${className}" data-tool-nav="${tool}" data-i18n-title="${labelKey}" title="${t(labelKey)}" aria-label="${t(labelKey)}"><i class="fa-solid ${icon}" aria-hidden="true"></i><span data-i18n="${labelKey}">${t(labelKey)}</span></button>`,
      )
      .join("");
  };
  const disposeView = () => {
    destroyToolsInfo();
    cleanup.dispose();
  };

  view.innerHTML = `
  <header
        id="tools-launcher-header"
        class="tools-shell-header"
        data-ui="tools-entrance-header"
      >
        <h1 data-i18n="tabs.tools">${t("tabs.tools")}</h1>
      </header>
    <div class="tools-shell" data-ui="tools-entrance-root">
      <aside class="tools-sidebar" aria-label="${t("tools.sidebar.aria")}">
        <div class="tools-sidebar__brand">
          <span class="tools-sidebar__brand-icon" aria-hidden="true">
            <i class="fa-solid fa-screwdriver-wrench"></i>
          </span>
          <div>
            <strong data-i18n="tools.title">${t("tools.title")}</strong>
          </div>
          <button
            id="tools-sidebar-toggle"
            type="button"
            class="tools-sidebar__toggle"
            aria-expanded="false"
            aria-controls="tools-sidebar-navigation"
            data-i18n-title="tools.sidebar.toggle"
            data-i18n-aria="tools.sidebar.toggle"
            title="${t("tools.sidebar.toggle")}"
            aria-label="${t("tools.sidebar.toggle")}"
          >
            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
          </button>
        </div>
        <nav id="tools-sidebar-navigation" class="tools-sidebar__navigation" aria-label="${t("tools.sidebar.aria")}">
          ${renderToolNavigation("tools-sidebar__item")}
        </nav>
      </aside>

      <main class="tools-workspace">

      <div
        id="tools-launcher-section-header"
        class="tools-launcher-section-header"
        data-ui="tools-entrance-header"
      >
        <h2 class="tools-launcher-section-title" data-i18n="tools.launcher.availableTitle">${t("tools.launcher.availableTitle")}</h2>
        <span id="tools-launcher-tools-count" class="tools-launcher-tools-count" data-i18n="tools.launcher.totalLabel">${t("tools.launcher.totalLabel")}</span>
      </div>

      <section id="tools-launcher" class="tools-launcher" aria-label="${t("tools.launcher.title")}">
        <div class="tools-launcher-inner">
          <div class="tools-launcher-grid">
            <button id="tools-open-downloader-tools" type="button" class="tools-launcher-button" data-ui="tools-launcher-card">
              <span class="tools-launcher-button__icon"><i class="fa-solid fa-download" aria-hidden="true"></i></span>
              <i class="tools-launcher-button__arrow fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
              <span class="tools-launcher-button__title" data-i18n="tools.launcher.open.downloaderTools">${t("tools.launcher.open.downloaderTools")}</span>
              <small class="tools-launcher-button__desc" data-i18n="tools.launcher.desc.downloaderTools">${t("tools.launcher.desc.downloaderTools")}</small>
            </button>
            <button id="tools-open-media-converter" type="button" class="tools-launcher-button" data-ui="tools-launcher-card">
              <span class="tools-launcher-button__icon"><i class="fa-solid fa-right-left" aria-hidden="true"></i></span>
              <i class="tools-launcher-button__arrow fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
              <span class="tools-launcher-button__title" data-i18n="tools.launcher.open.mediaConverter">${t("tools.launcher.open.mediaConverter")}</span>
              <small class="tools-launcher-button__desc" data-i18n="tools.launcher.desc.mediaConverter">${t("tools.launcher.desc.mediaConverter")}</small>
            </button>
            <button id="tools-open-hash" type="button" class="tools-launcher-button" data-ui="tools-launcher-card">
              <span class="tools-launcher-button__icon"><i class="fa-solid fa-fingerprint" aria-hidden="true"></i></span>
              <i class="tools-launcher-button__arrow fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
              <span class="tools-launcher-button__title" data-i18n="tools.launcher.open.hash">Hash Check</span>
              <small class="tools-launcher-button__desc" data-i18n="tools.launcher.desc.hash">${t("tools.launcher.desc.hash")}</small>
            </button>
            <button id="tools-open-backup" type="button" class="tools-launcher-button" data-ui="tools-launcher-card">
              <span class="tools-launcher-button__icon"><i class="fa-solid fa-box-archive" aria-hidden="true"></i></span>
              <i class="tools-launcher-button__arrow fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
              <span class="tools-launcher-button__title" data-i18n="tools.launcher.open.backup">Backup</span>
              <small class="tools-launcher-button__desc" data-i18n="tools.launcher.desc.backup">${t("tools.launcher.desc.backup")}</small>
            </button>
            <button id="tools-open-media-inspector" type="button" class="tools-launcher-button" data-ui="tools-launcher-card">
              <span class="tools-launcher-button__icon"><i class="fa-solid fa-film" aria-hidden="true"></i></span>
              <i class="tools-launcher-button__arrow fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
              <span class="tools-launcher-button__title" data-i18n="tools.launcher.open.mediaInspector">Media Inspector</span>
              <small class="tools-launcher-button__desc" data-i18n="tools.launcher.desc.mediaInspector">${t("tools.launcher.desc.mediaInspector")}</small>
            </button>
          </div>

          <div
            id="tools-launcher-unavailable-section"
            class="tools-launcher-unavailable-section"
          >
            <h3
              class="tools-launcher-unavailable-title"
              data-i18n="tools.launcher.unavailableTitle"
            >
              ${t("tools.launcher.unavailableTitle")}
            </h3>
            <div class="tools-launcher-unavailable-grid"></div>
          </div>
        </div>
      </section>

      <section id="tools-views" class="tools-views">

        ${renderHashCheckSection()}

        <section class="tools-view hidden" data-tool-view="downloader-tools" aria-label="${t("tools.nav.current.downloaderTools")}">
          <article class="tools-card tools-detail-card tools-downloader-dependencies">
            <section id="tools-info" class="tools-downloader-dependencies__info">
              <p class="muted" data-i18n="tools.loading">
                ${t("tools.loading")}
              </p>
            </section>
          </article>
        </section>

        <section class="tools-view hidden" data-tool-view="media-inspector" aria-label="${t("tools.nav.current.mediaInspector")}"></section>

        ${renderMediaConverterSection(t)}

        <section
          class="tools-view hidden"
          data-tool-view="backup"
          aria-label="${t("tools.nav.current.backup")}"
        ></section>
      </section>
      </main>
    </div>
  `;

  container.appendChild(view);
  applyI18n(view);
  const entranceAnimation = createToolsEntranceAnimation(view);
  cleanup.addCleanup(entranceAnimation.cancel);
  entranceAnimation.prepare();

  const isToolAvailable = (toolView, info = toolState.toolsPlatformInfo) =>
    toolState.isToolAvailable(toolView, info);

  const updateLauncherToolsCount = () => {
    const countEl = getEl("tools-launcher-tools-count", view);
    if (!countEl) return;
    const availableToolViews = [
      "hash",
      "downloader-tools",
      "media-inspector",
      "media-converter",
      "backup",
    ];
    const availableCount = availableToolViews.filter((toolView) =>
      isToolAvailable(toolView),
    ).length;
    const label = t("tools.launcher.totalLabel");
    countEl.textContent = `${label}: ${availableCount}`;
  };

  const ensureBackupToolView = () => {
    const backupSection = view.querySelector(
      '.tools-view[data-tool-view="backup"]',
    );
    if (!backupSection || backupSection.childNodes.length > 0) return;
    backupSection.appendChild(renderBackup());
  };

  let pendingDownloaderToolsRefresh = false;

  const ensureDownloaderToolsInfo = async ({ force = false } = {}) => {
    try {
      const section = view.querySelector("#tools-info");
      if (!section) return;
      if (section.__toolsInfoCtx) {
        await refreshToolsInfoState({ force });
        return;
      }
      await renderToolsInfo({ force });
    } catch (error) {
      console.error("[toolsView] renderToolsInfo failed:", error);
    }
  };

  const setToolView = (
    nextView,
    { persist = true, focusLauncher = false, fromCard = false } = {},
  ) => {
    const shell = view.querySelector(".tools-shell");
    const launcher = getEl("tools-launcher", view);
    const launcherSectionHeader = getEl("tools-launcher-section-header", view);
    const launcherHeader = getEl("tools-launcher-header", view);
    const sidebarNavigation = getEl("tools-sidebar-navigation", view);
    const sidebarToggle = getEl("tools-sidebar-toggle", view);
    const requested = String(nextView || "launcher");
    const targetView = isToolAvailable(requested) ? requested : "launcher";
    toolState.setCurrentToolView(targetView);

    const showLauncher = targetView === "launcher";
    shell?.classList.toggle("is-launcher", showLauncher);
    launcher?.classList.toggle("hidden", !showLauncher);
    launcherSectionHeader?.classList.toggle("hidden", !showLauncher);
    launcherHeader?.classList.toggle("hidden", !showLauncher);
    updateLauncherToolsCount();

    view.querySelectorAll(".tools-view[data-tool-view]").forEach((section) => {
      const sectionView = section.getAttribute("data-tool-view");
      const active = sectionView === targetView;
      section.classList.toggle("hidden", !active);
      section.classList.toggle("is-active", active);
    });

    if (fromCard && !showLauncher) {
      const activeView = view.querySelector(
        `.tools-view[data-tool-view="${targetView}"]`,
      );
      const lowEffects =
        document.body?.classList.contains("low-effects") ||
        document.documentElement?.classList.contains("low-effects");
      let reduceMotion = lowEffects;
      try {
        reduceMotion ||= window.matchMedia?.(
          "(prefers-reduced-motion: reduce)",
        )?.matches;
      } catch {}
      if (!reduceMotion && typeof activeView?.animate === "function") {
        const animation = activeView.animate(
          [
            { opacity: 0, transform: "translateY(14px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          {
            duration: 300,
            easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
          },
        );
        animation.onfinish = () => animation.cancel();
      }
    }

    [...view.querySelectorAll("[data-tool-nav]")].forEach((button) => {
      const toolView = button.dataset.toolNav;
      const available = toolView === "launcher" || isToolAvailable(toolView);
      button.classList.toggle("hidden", !available);
      button.classList.toggle("is-active", toolView === targetView);
      if (toolView === targetView) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    });

    sidebarNavigation?.classList.remove("is-open");
    sidebarToggle?.setAttribute("aria-expanded", "false");

    if (persist && targetView !== "launcher") {
      toolState.persistCurrentToolView(targetView);
    }

    try {
      window.dispatchEvent(
        new CustomEvent("tools:view-changed", {
          detail: { toolView: targetView },
        }),
      );
    } catch {}

    if (targetView === "downloader-tools") {
      const forceToolsRefresh = pendingDownloaderToolsRefresh;
      pendingDownloaderToolsRefresh = false;
      ensureDownloaderToolsInfo({ force: forceToolsRefresh });
    } else {
      deactivateToolsInfo();
    }

    if (showLauncher && focusLauncher) {
      const firstLauncherBtn = view.querySelector(
        ".tools-launcher-button:not(.hidden):not(:disabled)",
      );
      firstLauncherBtn?.focus();
    }
  };

  const selectToolView = (nextView) => {
    if (!isToolAvailable(nextView)) return;
    if (nextView === "backup") ensureBackupToolView();
    setToolView(nextView, {
      persist: nextView !== "launcher",
      focusLauncher: nextView === "launcher",
    });
  };

  // =============================================
  // ИНИЦИАЛИЗАЦИЯ ПОЛЕЙ И КОНФИГУРАЦИИ
  // =============================================

  const setupEventHandlers = () => {
    const launcherAvailableGrid = view.querySelector(".tools-launcher-grid");
    const launcherUnavailableSection = getEl(
      "tools-launcher-unavailable-section",
      view,
    );
    const launcherUnavailableGrid = view.querySelector(
      ".tools-launcher-unavailable-grid",
    );
    const openHashBtn = getEl("tools-open-hash", view);
    const openDownloaderToolsBtn = getEl("tools-open-downloader-tools", view);
    const openMediaInspectorBtn = getEl("tools-open-media-inspector", view);
    const openMediaConverterBtn = getEl("tools-open-media-converter", view);
    const openBackupBtn = getEl("tools-open-backup", view);
    const sidebarToggle = getEl("tools-sidebar-toggle", view);
    const sidebarNavigation = getEl("tools-sidebar-navigation", view);

    const syncToolAvailability = () => {
      if (
        !openBackupBtn ||
        !launcherAvailableGrid ||
        !launcherUnavailableGrid ||
        !launcherUnavailableSection
      ) {
        return;
      }

      if (openBackupBtn.parentElement !== launcherAvailableGrid) {
        launcherAvailableGrid.appendChild(openBackupBtn);
      }
      openBackupBtn.disabled = false;
      openBackupBtn.removeAttribute("aria-disabled");
      openBackupBtn.classList.remove("is-unavailable");
      openBackupBtn.classList.toggle("hidden", !isToolAvailable("backup"));
      launcherUnavailableSection.classList.toggle(
        "hidden",
        launcherUnavailableGrid.children.length === 0,
      );
      [...view.querySelectorAll("[data-tool-nav]")].forEach((button) => {
        const toolView = button.dataset.toolNav;
        button.classList.toggle(
          "hidden",
          toolView !== "launcher" && !isToolAvailable(toolView),
        );
      });
      updateLauncherToolsCount();
    };

    openHashBtn?.addEventListener("click", () =>
      setToolView("hash", { fromCard: true }),
    );
    openDownloaderToolsBtn?.addEventListener("click", () =>
      setToolView("downloader-tools", { fromCard: true }),
    );
    openMediaInspectorBtn?.addEventListener("click", () =>
      setToolView("media-inspector", { fromCard: true }),
    );
    openMediaConverterBtn?.addEventListener("click", () =>
      setToolView("media-converter", { fromCard: true }),
    );
    openBackupBtn?.addEventListener("click", () => {
      ensureBackupToolView();
      setToolView("backup", { fromCard: true });
    });
    view.querySelectorAll("[data-tool-nav]").forEach((button) => {
      button.addEventListener("click", () => {
        selectToolView(button.dataset.toolNav);
      });
    });

    setToolView(toolState.currentToolView, { persist: false });
    sidebarToggle?.addEventListener("click", () => {
      const open = sidebarToggle.getAttribute("aria-expanded") !== "true";
      sidebarToggle.setAttribute("aria-expanded", String(open));
      sidebarNavigation?.classList.toggle("is-open", open);
    });

    cleanup.onWindowEvent("backup:toggleDisabled", () => {
      syncToolAvailability();
      if (!isToolAvailable(toolState.currentToolView)) {
        setToolView("launcher", { persist: false, focusLauncher: true });
      }
    });

    view.addEventListener("keydown", (e) => {
      const target = e.target;
      const targetEl = target instanceof Element ? target : null;
      const isEditableTarget = !!targetEl?.closest(
        "input, textarea, select, [contenteditable=''], [contenteditable='true']",
      );
      const key = String(e.key || "");
      const code = String(e.code || "");
      const isEscapePressed =
        key === "Escape" || key === "Esc" || code === "Escape";
      const dependenciesSection = view.querySelector(
        '[data-tool-view="downloader-tools"]',
      );
      const dependenciesViewActive =
        !!dependenciesSection &&
        !dependenciesSection.classList.contains("hidden");

      if (
        isEscapePressed &&
        toolState.currentToolView !== "launcher" &&
        !dependenciesViewActive
      ) {
        if (
          e.defaultPrevented ||
          targetEl?.closest(
            "[data-tool-menu-trigger], [data-tool-menu], [role='menuitem']",
          ) ||
          view.querySelector("[data-tool-menu]:not([hidden])")
        ) {
          return;
        }
        e.preventDefault();
        setToolView("launcher", { persist: false, focusLauncher: true });
        return;
      }

      if (!isEditableTarget && toolState.currentToolView === "launcher") {
        const isArrowKey =
          e.key === "ArrowLeft" ||
          e.key === "ArrowRight" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown";
        if (isArrowKey) {
          const launcherButtons = Array.from(
            view.querySelectorAll(".tools-launcher-button"),
          ).filter(
            (btn) =>
              !btn.disabled &&
              !btn.classList.contains("hidden") &&
              btn.closest(".tools-launcher"),
          );

          if (launcherButtons.length) {
            const focusedLauncherBtn = targetEl?.closest(
              ".tools-launcher-button",
            );
            const activeButton =
              launcherButtons.find((btn) => btn === document.activeElement) ||
              focusedLauncherBtn;
            const currentIndex = launcherButtons.findIndex(
              (btn) => btn === activeButton,
            );
            const fallbackIndex = 0;
            const safeIndex = currentIndex >= 0 ? currentIndex : fallbackIndex;
            const moveBackward = e.key === "ArrowLeft" || e.key === "ArrowUp";
            const step = moveBackward ? -1 : 1;
            const nextIndex =
              (safeIndex + step + launcherButtons.length) %
              launcherButtons.length;
            launcherButtons[nextIndex]?.focus();
            e.preventDefault();
            return;
          }
        }
      }
    });

    initHashCheckSection({ view, cleanup });

    initMediaInspectorSection({
      view,
      getEl,
      t,
      registerCleanup: cleanup.addCleanup,
    });
    initMediaConverterSection({
      view,
      getEl,
      t,
      registerCleanup: cleanup.addCleanup,
    });

    syncToolAvailability();
  };

  const initialize = async () => {
    try {
      toolState.setPlatformInfo(
        (await window.electron.getPlatformInfo?.().catch(() => null)) || {
          isWindows: false,
          platform: "",
        },
      );
      const requestedToolView =
        consumeRequestedToolsView() || toolState.resolveInitialToolView();
      if (requestedToolView === "backup") {
        ensureBackupToolView();
      }
      setToolView(requestedToolView, { persist: false });

      setupEventHandlers();
      entranceAnimation.play();
      cleanup.onWindowEvent("tools:navigate", (event) => {
        const requestedTool = String(event?.detail?.toolView || "").trim();
        if (!requestedTool) return;
        if (requestedTool === "backup") {
          ensureBackupToolView();
        }
        setToolView(requestedTool, { persist: false });
      });
      cleanup.onWindowEvent("tools:refresh-info", (event) => {
        if (toolState.currentToolView !== "downloader-tools") {
          pendingDownloaderToolsRefresh = true;
          return;
        }
        ensureDownloaderToolsInfo({ force: event?.detail?.force !== false });
      });

      queueMicrotask(() => {
        initTooltips();
      });
    } catch (error) {
      entranceAnimation.cancel();
      console.error("Ошибка инициализации инструментов:", error);
    }
  };

  const disconnectObserver = new MutationObserver(() => {
    if (!container.isConnected) {
      disposeView();
      disconnectObserver.disconnect();
    }
  });
  if (document.body) {
    disconnectObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
    cleanup.addCleanup(() => disconnectObserver.disconnect());
  }

  container.addEventListener("tools:view-hidden", disposeView, { once: true });

  // Запускаем инициализацию
  initialize();

  return container;
}
