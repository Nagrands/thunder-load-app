// Exercise production markup and Sass in Chromium without starting Thunder's
// main process, IPC, updater, or downloads.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const profile = process.env.THUNDER_TEST_PROFILE;
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.disableHardwareAcceleration();

async function mount() {
  const { default: render } =
    await import("./js/modules/views/downloaderView.js");
  document.documentElement.dataset.theme = "dark";
  const main = document.querySelector("#main-view");
  const view = document.createElement("div");
  view.id = "downloader-view";
  view.className = "view-wrapper tab-view tab-show downloader-view";
  for (const child of [...main.children]) {
    if (
      !child.matches(
        "#nav-visibility-sentinel,.modal-overlay,.settings-modal,.whats-modal,#context-menu",
      )
    )
      view.append(child);
  }
  main.prepend(view);
  render(view);
  document.body.classList.add("ready");
  document.querySelector("#app-preloader").remove();
  document.querySelector("#pulse-queue").hidden = false;
  document.querySelector("#pulse-queue").setAttribute("aria-expanded", "true");
  document.querySelector("#download-queue-info").classList.remove("hidden");
  const { createQueueCardMarkup } =
    await import("./js/modules/features/queue/cards.js");
  const card = createQueueCardMarkup({
    group: "pending",
    id: "demo",
    title: "Thunder — очень длинное имя видеозаписи ".repeat(5),
    source: "Video",
    kindQuality: "1080p",
    pendingLabel: "В очереди",
    startLabel: "Запустить",
    menuLabel: "Меню",
  });
  document.querySelector("#queue-list").innerHTML =
    `<ul class="queue-items">${card}</ul>`;
  document.querySelector("#history-empty").hidden = true;
  document.querySelector("#history").innerHTML =
    '<div class="history-row"><div class="history-row__main"><span class="history-row__name">Thunder-demo.mp4</span></div></div>';
  document
    .querySelector("#history-container")
    .setAttribute("aria-hidden", "true");
  for (const pane of document.querySelectorAll("#settings-modal .tab-pane")) {
    pane.hidden = pane.id !== "other-settings";
    pane.classList.toggle("active", !pane.hidden);
  }
  for (const tab of document.querySelectorAll("#settings-modal .tab-link")) {
    const active = tab.dataset.tab === "other-settings";
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  window.electron = {
    invoke: async (channel) => {
      if (channel === "get-version") return "test";
      if (channel === "backup:getPrograms")
        return { success: true, programs: [] };
      if (channel === "backup:getLastTimes") return { success: true, map: {} };
      throw new Error("Unexpected IPC: " + channel);
    },
  };
  const { default: renderTools } =
    await import("./js/modules/views/toolsView.js");
  const tools = document.createElement("div");
  tools.id = "tools-view-wrapper";
  tools.className = "view-wrapper tab-view tab-show";
  tools.append(renderTools());
  main.append(tools);
  window.lucide.createIcons();
  await document.fonts.ready;
}

async function measure(mode, screen) {
  const get = (selector) => document.querySelector(selector);
  document.documentElement.dataset.mode = mode;
  get("#main-view").scrollTop = 0;
  const settings = screen === "settings";
  const history = screen.startsWith("history");
  get("#pulse-queue").setAttribute("aria-expanded", String(!history));
  get("#open-history").setAttribute("aria-expanded", String(history));
  get("#history-container").setAttribute("aria-hidden", String(!history));
  get("#history-container").classList.toggle("is-open", history);
  get("#history").className =
    screen === "history-compact"
      ? "history-list density-compact"
      : "history-list density-comfort";
  const pages = {
    launcher: ["#tools-open-downloader-tools", "#tools-open-media-converter"],
    backup: ["#bk-add", "#bk-filter"],
    hash: [".hash-drop-zone"],
    "media-inspector": ["#media-inspector-pick-file"],
    "media-converter": ["#converter-pick-file"],
  };
  const tools = Object.hasOwn(pages, screen);
  get("#tools-view-wrapper").style.display = tools ? "" : "none";
  get("#downloader-view").classList.toggle("hidden", tools);
  get("#downloader-view").style.display = tools ? "none" : "";
  if (tools)
    window.dispatchEvent(
      new CustomEvent("tools:navigate", { detail: { toolView: screen } }),
    );
  const batch = screen === "batch";
  get("#batch-review-panel").hidden = !batch;
  get("#batch-review-panel")
    .closest(".input-container")
    .classList.toggle("is-reviewing-batch", batch);
  get("#batch-review-title").textContent = "Проверка ссылок";
  pages.batch = [".batch-disclosure", ".batch-review-panel__close"];
  const live = screen === "live";
  get("#preview-live-player").classList.toggle("hidden", !live);
  get("#preview-live-player").classList.toggle("is-open", live);
  get("#preview-live-player").setAttribute("aria-hidden", String(!live));
  pages.live = ["#preview-live-close"];
  const quality = screen === "quality";
  const modal = get("#download-quality-modal");
  modal.classList.toggle("is-open", quality);
  modal.setAttribute("aria-hidden", String(!quality));
  modal.style.display = quality ? "flex" : "none";
  pages.quality = [
    ".quality-modal-close",
    "#download-quality-cancel",
    "#download-quality-primary",
  ];

  const dialog = get("#settings-modal");
  dialog.style.display = settings ? "flex" : "none";
  dialog.classList.toggle("is-visible", settings);
  dialog.setAttribute("aria-hidden", String(!settings));
  const controls =
    pages[screen] ??
    (settings
      ? [
          "#settings-search-input",
          "#export-config-button",
          "#import-config-button",
          "#open-config-folder-button",
        ]
      : history
        ? [".history-row"]
        : [
            "#sidebar-open-settings",
            "#bar-update",
            "#url",
            "#queue-start-button",
            "#queue-pause-button",
            ".queue-card__action",
          ]);
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(animation.effect.getTiming().iterations))
      animation.finish();
  }
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  await document.fonts.ready;
  // Tall tool panels may legitimately place actions below the fold.
  if (tools)
    get(controls[0]).scrollIntoView({ block: "nearest", behavior: "instant" });
  if (screen === "queue" || settings) {
    const target = get(
      settings ? "#export-config-button" : "#queue-start-button",
    );
    target.focus({ preventScroll: true, focusVisible: true });
    if (
      document.activeElement !== target ||
      getComputedStyle(target).outlineStyle === "none"
    )
      throw new Error(
        "Missing focus indicator on " +
          target.id +
          " active=" +
          document.activeElement.id +
          " visible=" +
          target.matches(":focus-visible"),
      );
    target.blur();
  }
  if (history) {
    const panel = get("#history-container");
    const toolbar = get(".downloads-toolbar");
    const row = get(".history-row");
    const oldHeight = row.parentElement.style.minHeight;
    row.parentElement.style.minHeight = "1500px";
    if (
      panel.scrollHeight <= panel.clientHeight ||
      Math.abs(
        panel.getBoundingClientRect().right -
          toolbar.getBoundingClientRect().right,
      ) > 1
    )
      throw new Error("History scrollbar shifts the panel edge");
    row.parentElement.style.minHeight = oldHeight;
  }
  for (const selector of [
    ".quality-modal-close",
    ".close-settings",
    "#preview-live-close",
    ".batch-review-panel__close",
  ]) {
    const button = get(selector);
    if (!button.offsetWidth) continue;
    const icon = button.querySelector("svg");
    if (
      button.offsetWidth !== 32 ||
      button.offsetHeight !== 32 ||
      getComputedStyle(icon).width !== "16px" ||
      getComputedStyle(icon).height !== "16px"
    )
      throw new Error("Inconsistent close button: " + selector);
  }
  const boxes = [];
  for (const selector of controls) {
    const el = get(selector);
    const { x, y, width, height } = el.getBoundingClientRect();
    const parent = (
      getComputedStyle(el).position === "absolute"
        ? (el.offsetParent ?? el.parentElement)
        : el.parentElement
    ).getBoundingClientRect();
    const overflow = Math.max(
      el.scrollWidth - el.clientWidth,
      el.scrollHeight - el.clientHeight,
      parent.left - x,
      x + width - parent.right,
    );
    boxes.push({ selector, x, y, width, height, overflow });
  }
  return {
    boxes,
    viewport: [innerWidth, innerHeight],
    background: getComputedStyle(document.body).backgroundColor,
  };
}

function verify(label, boxes, [width, height]) {
  const heights = {
    "#settings-search-input": 42,
    "#export-config-button": 38,
    "#import-config-button": 38,
    "#open-config-folder-button": 38,
    "#queue-start-button": 32,
    "#queue-pause-button": 32,
    ".queue-card__action": 32,
    ".history-row": label.endsWith("compact") ? 36 : 48,
  };
  for (const [index, b] of boxes.entries()) {
    const detail = label + " " + JSON.stringify(b);
    assert(
      b.width > 0 &&
        b.height > 0 &&
        b.x >= -1 &&
        b.y >= -1 &&
        b.x + b.width <= width + 1 &&
        b.y + b.height <= height + 1,
      "Outside viewport or hidden: " + detail,
    );
    assert(b.overflow <= 1, "Clipped: " + detail);
    if (b.selector === "#url") assert(b.height >= 48, detail);
    else if (b.selector in heights)
      assert.equal(b.height, heights[b.selector], detail);
    else assert(b.height >= 24, detail);
    for (const a of boxes.slice(0, index)) {
      assert(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
        "Overlap: " + a.selector + " " + detail,
      );
    }
  }
}

async function checkLightContrast() {
  const get = (selector) => document.querySelector(selector);
  const { setHistoryData } = await import("./js/modules/state.js");
  const { initSidebarNavigation } =
    await import("./js/modules/sidebarNavigation.js");
  localStorage.setItem("appSidebarHistoryCount", "6");
  setHistoryData(
    Array.from({ length: 6 }, (_, index) => ({
      id: String(index),
      fileName: "Thunder — длинное название видеозаписи ".repeat(2),
      timestamp: new Date().toISOString(),
      isMissing: index === 1,
      status: index === 2 ? "failed" : "completed",
      thumbnail: index === 0 ? "../assets/img/thumbnail-unavailable.png" : "",
    })),
  );
  initSidebarNavigation();
  get("#app-sidebar-history-count").textContent = "6";
  get("#app-sidebar-history").showPopover();
  get("#download-quality-loading").classList.add("hidden");
  get("#download-quality-options").innerHTML = ["active", ""]
    .map(
      (state, index) =>
        `<div class="quality-option ${state}"><div class="quality-option-content">
      <div class="quality-option-head"><span class="quality-option-title">${index ? "1280x720" : "1920x1080"}</span></div>
      <div class="quality-option-desc">Видео + лучший доступный звук</div>
      <div class="quality-option-meta">MP4 · 102 MB</div></div></div>`,
    )
    .join("");
  get("#download-quality-primary").disabled = false;
  get("#download-quality-name").textContent = "Thunder demo";
  get("#download-quality-uploader").textContent = "Thunder";
  await new Promise((resolve) => setTimeout(resolve, 350));
  const recent = get("#app-sidebar-history");
  if (
    recent.querySelectorAll("button.app-sidebar-history__item").length !== 6 ||
    recent.scrollWidth > recent.clientWidth ||
    recent.scrollHeight > recent.clientHeight ||
    !recent.querySelector("img").naturalWidth
  )
    throw new Error("Recent history layout");
  // Chromium returns color-mix() in color(srgb ...) syntax. Composite the
  // computed layers on a canvas to account for that syntax and alpha values.
  const ctx = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  const paint = (color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  window.checkTextContrast = (
    selector,
    pseudo = null,
    frame,
    minimum = 4.5,
    property = "color",
  ) => {
    const element = get(selector);
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      if (frame && node.id === "downloader-view") break;
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    let bg = paint(frame ?? "white");
    for (const layer of layers) bg = paint(layer);
    const style = getComputedStyle(element, pseudo);
    ctx.globalAlpha = Number(style.opacity);
    const fg = paint(style[property]);
    ctx.globalAlpha = 1;
    const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    if (ratio < minimum) throw new Error(selector + " contrast " + ratio);
  };
  for (const accent of ["blue", "pink", "amber", "teal", "purple"]) {
    document.documentElement.dataset.accent = accent;
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const selector of [
      ".quality-modal-header h3",
      ".quality-option-meta",
      ".quality-option-desc",
      ".quality-option-title",
      "#download-quality-name",
      ".quality-hint",
      ".app-sidebar-history__title",
      ".app-sidebar-history__time",
      ".app-sidebar-history__status-label.is-completed",
      ".app-sidebar-history__status-label.is-missing",
      ".app-sidebar-history__status-label.is-failed",
      "#download-quality-primary",
      "#recent-all",
    ]) {
      window.checkTextContrast(selector);
    }
  }
}

async function checkVideoContrast(mode) {
  const get = (selector) => document.querySelector(selector);
  document.documentElement.dataset.mode = mode;
  get("#pulse-queue").setAttribute("aria-expanded", "false");
  get("#download-queue-info").classList.add("hidden");
  get("#queue-summary").classList.add("has-errors");
  get("#queue-summary").textContent = "39 · Ожидают 31 · ⚠ 8";
  const layer = get("#downloader-background-preview");
  const card = get("#preview-card");
  get("#url").value = "https://youtu.be/example?list=demo";
  const { setDownloadActionsEnabled } =
    await import("./js/modules/downloadActionState.js");
  setDownloadActionsEnabled(true);
  for (const selector of [
    ".input-container",
    ".url-input-wrapper",
    "#downloader-view",
  ])
    get(selector).classList.add("has-preview");
  get("#preview-open-live").classList.remove("hidden");
  const video = layer.querySelector("video");
  if (!video.srcObject) {
    // Animate an offline test pattern through the actual background video layer.
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 270;
    const ctx = canvas.getContext("2d");
    const draw = (time) => {
      const x = Math.sin(time / 500) * 160;
      const gradient = ctx.createLinearGradient(x, 0, x + 480, 270);
      gradient.addColorStop(0, "white");
      gradient.addColorStop(0.35, "#4e94b4");
      gradient.addColorStop(0.6, "#100d29");
      gradient.addColorStop(0.8, "#d94c58");
      gradient.addColorStop(1, "black");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 480, 270);
      if (video.srcObject) requestAnimationFrame(draw);
    };
    video.srcObject = canvas.captureStream(24);
    video.classList.add("is-visible");
    draw(0);
    get("#preview-thumb").src = canvas.toDataURL();
    get("#preview-thumb").hidden = false;
    await video.play();
  }
  const start = video.currentTime;
  card.hidden = false;
  card.classList.add("visible");
  get("#preview-title").textContent = "Thunder — Synthwave / Industrial Mix";
  get("#preview-source").classList.remove("hidden");
  get("#preview-source").textContent = "YouTube · Music";
  get("#downloader-output-summary").textContent = "1080p · MP4 · H.264 + AAC";
  get("#downloader-quality-status").textContent =
    "2160p недоступно. Выбрано 1080p.";
  get("#preview-actions").innerHTML =
    '<button class="preview-action-button">Открыть плейлист</button>';
  get(".preview-save").classList.remove("hidden");
  get("#downloader-profile-name").textContent = "MP4 · 2160p";
  get("#open-last-video").disabled = false;
  get("#download-destination-path").textContent = "Music";
  layer.classList.add("is-active");
  get(".preview-submit summary").focus({ focusVisible: true });
  await new Promise((resolve) => setTimeout(resolve, 450));
  if (
    !get(".preview-submit summary").matches(":focus-visible") ||
    getComputedStyle(get(".preview-submit summary")).outlineStyle === "none"
  )
    throw new Error("Missing profile focus indicator");
  if (video.currentTime <= start) throw new Error("Background video stalled");
  // Hidden Electron windows may start the theme transition on a late frame.
  // Measure the final colors even when the canvas is busy decoding video.
  for (const animation of get("#downloader-view").getAnimations({ subtree: true })) {
    if (animation instanceof CSSTransition) animation.finish();
  }
  // Test solid extremes directly under each surface, even without the video tint.
  for (const frame of ["black", "white"]) {
    for (const selector of [
      "#preview-title",
      "#preview-source",
      "#downloader-output-summary",
      "#downloader-quality-status",
      ".preview-action-button",
      "#pulse-format",
      "#downloader-profile-name",
      "#open-last-video",
      "#download-destination-path",
      "#queue-summary",
    ]) {
      window.checkTextContrast(selector, null, frame);
    }
    for (const selector of [
      ".preview-close",
      ".preview-save",
      ".preview-submit summary svg",
      "#open-last-video svg",
      "#select-folder svg",
    ]) {
      window.checkTextContrast(selector, null, frame, 3);
    }
    window.checkTextContrast(
      ".preview-submit summary",
      null,
      frame,
      3,
      "outlineColor",
    );
  }
  if (card.scrollWidth > card.clientWidth + 1)
    throw new Error("Preview overflow");
}

async function checkMiniPlayer(web) {
  // A local canvas provides continuous video without a service or network.
  await web.executeJavaScript(`(async () => {
    const api = await import("./js/modules/downloaderLivePreview.js");
    api.initDownloaderLivePreview();
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const video = document.querySelector("#preview-live-video");
    video.srcObject = canvas.captureStream(24);
    const paint = () => {
      if (!video.srcObject) return;
      canvas.getContext("2d").fillRect(0,0,640,360);
      requestAnimationFrame(paint);
    };
    paint();
    const input = document.querySelector("#url");
    input.focus();
    await api.openDownloaderLivePreview({src:"about:blank"}, {mini:true, muted:true});
    if (video.paused || !video.muted || document.activeElement !== input)
      throw new Error("Mini-player should play muted without taking focus");
  })()`);
  const box = () =>
    web.executeJavaScript(
      `document.querySelector(".preview-live-player-modal__dialog").getBoundingClientRect().toJSON()`,
    );
  const mouse = (type, x, y, buttons) =>
    web.debugger.sendCommand("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      buttons,
      button: "left",
      clickCount: 1,
    });
  const wait = () => new Promise((resolve) => setTimeout(resolve, 320));
  await wait();
  for (const [x, y] of [
    [176, 106],
    [1004, 106],
    [176, 694],
    [1004, 694],
  ]) {
    const start = await box();
    await mouse("mouseMoved", start.x + 160, start.y + 90, 0);
    await mouse("mousePressed", start.x + 160, start.y + 90, 1);
    await mouse("mouseMoved", x, y, 1);
    await mouse("mouseReleased", x, y, 0);
    await wait();
    const end = await box();
    assert(
      Math.abs(end.x + 160 - x) < 2 && Math.abs(end.y + 90 - y) < 2,
      "Mini-player corner: " + JSON.stringify(end),
    );
    await web.executeJavaScript(`(() => {
      const get = id=> document.getElementById("preview-live-"+id);
      if (get("video").paused || !get("restore").offsetWidth || get("quality").offsetWidth ||
          getComputedStyle(document.querySelector(".live-controls")).opacity !== "1")
        throw new Error("Dragging interrupted playback or hid mini controls");
    })()`);
  }
  await web.executeJavaScript(`(() => {
    const settings = document.querySelector("#settings-modal");
    settings.style.display = "flex";
    settings.classList.add("is-visible");
    document.querySelector("#downloader-view").style.display = "none";
    document.querySelector("#tools-view-wrapper").style.display = "";
  })()`);
  await mouse("mouseMoved", 400, 300, 0);
  await wait();
  await web.executeJavaScript(`(() => {
    const get = id=>document.getElementById("preview-live-"+id);
    if (getComputedStyle(document.querySelector(".live-controls")).opacity !== "0")
      throw new Error("Mini controls did not fade out");
    const settings = document.querySelector("#settings-modal");
    if (document.elementFromPoint(1004,694) !== get("video"))
      throw new Error("Mini-player hidden behind settings");
    get("restore").click();
    if (document.elementFromPoint(590,400) !== get("video"))
      throw new Error("Expanded player hidden behind settings");
    settings.style.display = "none";
    settings.classList.remove("is-visible");
    document.querySelector("#downloader-view").style.display = "";
    document.querySelector("#tools-view-wrapper").style.display = "none";
    get("mini").click();
    if (get("video").paused || !get("player").classList.contains("is-mini"))
      throw new Error("Mini-player round trip reset video");
    get("close").click();
    get("video").srcObject.getTracks().forEach(track=>track.stop());
    get("video").srcObject=null;
  })()`);
}

async function run() {
  const win = new BrowserWindow({
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: {
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const web = win.webContents;
  web.session.webRequest.onBeforeRequest((request, done) =>
    done({
      cancel:
        request.url.endsWith("/js/renderer.js") || /^https?:/.test(request.url),
    }),
  );
  await win.loadFile(path.resolve("src/index.html"));
  web.debugger.attach();
  await web.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {
    enabled: true,
  });
  await web.executeJavaScript(`(${mount})()`);

  await web.executeJavaScript(`(async () => {
    const { setDownloadActionsEnabled } = await import("./js/modules/downloadActionState.js");
    const more = document.getElementById("download-more");
    const menu = document.getElementById("download-menu");
    if (!more.disabled) throw new Error("Download menu enabled before validation");
    setDownloadActionsEnabled(true);
    more.click();
    if (!menu.matches(":popover-open")) throw new Error("Download menu did not open");
    setDownloadActionsEnabled(false);
    more.click();
    if (menu.matches(":popover-open")) throw new Error("Disabled download menu opened");
  })()`);

  win.setContentSize(1180, 800);
  await checkMiniPlayer(web);
  let checked = 0;
  const failures = [];
  for (const [width, height] of [
    [1180, 800],
    [1179, 720],
    [960, 620],
    [840, 600],
    [720, 540],
  ]) {
    win.setContentSize(width, height);
    let dark;
    for (const mode of ["dark", "light"])
      for (const screen of [
        "queue",
        "settings",
        "history-compact",
        "history-comfort",
        "batch",
        "live",
        "quality",
        "launcher",
        "backup",
        "hash",
        "media-converter",
        "media-inspector",
      ]) {
        const { boxes, viewport, background } = await web.executeJavaScript(
          `(${measure})("${mode}","${screen}")`,
        );
        const label = [width, mode, screen].join("-");
        if (process.env.STYLE_SHOTS)
          fs.writeFileSync(
            path.join(process.env.STYLE_SHOTS, label + ".png"),
            (await web.capturePage()).toPNG(),
          );
        assert.deepEqual(viewport, [width, height], label);
        if (mode === "dark") dark = background;
        else assert.notEqual(background, dark, label);
        try {
          verify(label, boxes, viewport);
        } catch (error) {
          failures.push(error.message);
        }
        checked++;
      }
  }
  win.setContentSize(1180, 800);
  const capture = async (label) => {
    if (process.env.STYLE_SHOTS)
      fs.writeFileSync(
        path.join(process.env.STYLE_SHOTS, label + ".png"),
        (await web.capturePage()).toPNG(),
      );
  };
  await web.executeJavaScript(`(${measure})("light","quality")`);
  await web.executeJavaScript(`(${checkLightContrast})()`);
  await capture("recent");
  await web.executeJavaScript('document.documentElement.dataset.mode = "dark"');
  await new Promise((resolve) => setTimeout(resolve, 350));
  await capture("recent-dark");
  await web.executeJavaScript(
    'document.querySelector("#app-sidebar-history").hidePopover()',
  );
  await web.executeJavaScript(
    'document.documentElement.dataset.mode = "light"',
  );
  await new Promise((resolve) => setTimeout(resolve, 350));
  await capture("formats");
  await web.executeJavaScript(`(${measure})("light","queue")`);
  for (const width of [1180, 720]) {
    win.setContentSize(width, 800);
    for (const mode of ["dark", "light"]) {
      await web.executeJavaScript(`(${checkVideoContrast})("${mode}")`);
      const point = await web.executeJavaScript(`(() => {
        const {x, y, width, height} = document.querySelector(".preview-close").getBoundingClientRect();
        return {x: x + width / 2, y: y + height / 2};
      })()`);
      await web.debugger.sendCommand("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        ...point,
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      await web.executeJavaScript(`for (const frame of ["black", "white"])
        window.checkTextContrast(".preview-close:hover", null, frame, 3);`);
      await capture(`video-${width}-${mode}`);
    }
  }
  await web.executeJavaScript(`(() => {
    const layer = document.querySelector("#downloader-background-preview");
    const video = layer.querySelector("video");
    video.srcObject.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    layer.classList.remove("is-active");
    if (getComputedStyle(document.querySelector("#preview-card")).backdropFilter !== "none")
      throw new Error("Preview glass still active without video");
  })()`);
  win.setContentSize(1180, 800);
  await web.executeJavaScript(`(${measure})("light","hash")`);
  await web.executeJavaScript(`document.querySelector("#hash-algorithm-toggle").scrollIntoView({block:"center", behavior:"instant"});
    document.querySelector("#hash-algorithm-toggle").click();`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await web.executeJavaScript(`window.checkTextContrast('.hash-algorithm-option[aria-selected="true"]');
    window.checkTextContrast('.hash-algorithm-option[aria-selected="false"]');`);
  await capture("hash-options");
  await web.executeJavaScript(`(${measure})("light","backup")`);
  await web.executeJavaScript('document.querySelector("#bk-add").click()');
  await new Promise((resolve) => setTimeout(resolve, 450));
  await capture("profile");
  await web.executeJavaScript(`window.checkTextContrast("#f-src", "::placeholder");
    window.checkTextContrast(".bk-modal .btn-secondary");
    window.checkTextContrast("#bk-save");`);
  if (failures.length) throw new Error(failures.join("\n"));
  console.log(checked, "Electron layout checks passed");
  win.destroy();
}
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
