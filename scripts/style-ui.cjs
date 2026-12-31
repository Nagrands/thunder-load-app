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
