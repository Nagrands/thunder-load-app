/** @jest-environment jsdom */

describe("downloaderLivePreview", () => {
  let api;
  let playMock;
  let pauseMock;
  let loadMock;

  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    const html = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "../../../index.html"),
      "utf8",
    );
    document.body.innerHTML =
      '<button id="preview-open-live"></button>' +
      html.match(/<div id="preview-live-player"[\s\S]*?\n<\/div>/)[0];
    playMock = jest.fn(function () {
      Object.defineProperty(this, "paused", {
        configurable: true,
        value: false,
      });
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    pauseMock = jest.fn(function () {
      if (this.paused) return;
      Object.defineProperty(this, "paused", {
        configurable: true,
        value: true,
      });
      this.dispatchEvent(new Event("pause"));
    });
    loadMock = jest.fn();
    document.hasFocus = jest.fn(() => true);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });

    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: playMock,
    });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", {
      configurable: true,
      value: pauseMock,
    });
    Object.defineProperty(HTMLMediaElement.prototype, "load", {
      configurable: true,
      value: loadMock,
    });

    jest.isolateModules(() => {
      api = require("../downloaderLivePreview.js");
    });
  });

  afterEach(() => {
    api.hideDownloaderLivePreview();
    jest.useRealTimers();
  });

  test("opens player and starts playback with sound from explicit event", async () => {
    api.initDownloaderLivePreview();

    window.dispatchEvent(
      new CustomEvent(api.PLAY_EVENT, {
        detail: {
          preview: {
            src: "https://cdn.example.com/live.mp4",
            mime: "video/mp4",
            poster: "https://cdn.example.com/poster.jpg",
          },
          options: {
            title: "Demo live title",
            source: "YouTube",
            duration: "3:03",
          },
        },
      }),
    );
    await Promise.resolve();

    const panel = document.getElementById("preview-live-player");
    const video = document.getElementById("preview-live-video");
    const source = document.getElementById("preview-live-video-source");

    expect(panel.classList.contains("hidden")).toBe(false);
    expect(panel.classList.contains("is-open")).toBe(true);
    expect(panel.getAttribute("aria-hidden")).toBe("false");
    expect(document.body.classList.contains("modal-scroll-lock")).toBe(true);
    expect(source.getAttribute("src")).toBe("https://cdn.example.com/live.mp4");
    expect(source.getAttribute("type")).toBe("video/mp4");
    expect(video.getAttribute("poster")).toBe(
      "https://cdn.example.com/poster.jpg",
    );
    expect(document.getElementById("preview-live-title").textContent).toBe(
      "Demo live title",
    );
    expect(document.getElementById("preview-live-source").textContent).toBe(
      "YouTube",
    );
    expect(document.getElementById("preview-live-duration").textContent).toBe(
      "3:03",
    );
    expect(video.getAttribute("aria-label")).toBe("Demo live title");
    expect(video.muted).toBe(false);
    expect(video.defaultMuted).toBe(false);
    expect(video.hasAttribute("muted")).toBe(false);
    expect(video.volume).toBe(1);
    expect(playMock).toHaveBeenCalled();
  });

  test("hides and clears player on close", async () => {
    api.initDownloaderLivePreview();
    await api.openDownloaderLivePreview({
      src: "https://cdn.example.com/live.mp4",
      mime: "video/mp4",
    });

    document.getElementById("preview-live-close").click();

    const panel = document.getElementById("preview-live-player");
    const source = document.getElementById("preview-live-video-source");

    expect(panel.classList.contains("hidden")).toBe(true);
    expect(document.body.classList.contains("modal-scroll-lock")).toBe(false);
    expect(source.getAttribute("src")).toBeNull();
    expect(pauseMock).toHaveBeenCalled();
  });

  test("keeps native audio controls hidden for split streams", async () => {
    api.initDownloaderLivePreview();
    await api.openDownloaderLivePreview({
      src: "https://cdn.example.com/video.mp4",
      mime: "video/mp4",
      audioSrc: "https://cdn.example.com/audio.m4a",
      audioMime: "audio/mp4",
    });

    const video = document.getElementById("preview-live-video");
    const audio = document.getElementById("preview-live-audio");
    expect(video.controls).toBe(false);
    expect(video.muted).toBe(true);
    expect(audio.hidden).toBe(true);
    expect(audio.controls).toBe(false);
    expect(audio.getAttribute("src")).toBe("https://cdn.example.com/audio.m4a");
    expect(audio.volume).toBe(1);
    expect(playMock).toHaveBeenCalledTimes(2);
  });

  test("closes modal on Escape and returns focus to opener", async () => {
    api.initDownloaderLivePreview();
    const opener = document.getElementById("preview-open-live");
    const openerFocusSpy = jest.spyOn(opener, "focus");
    opener.focus();

    await api.openDownloaderLivePreview({
      src: "https://cdn.example.com/live.mp4",
      mime: "video/mp4",
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    const panel = document.getElementById("preview-live-player");
    expect(panel.classList.contains("is-open")).toBe(false);
    expect(openerFocusSpy).toHaveBeenCalled();
  });

  test("keeps keyboard tab focus inside the modal", async () => {
    api.initDownloaderLivePreview();
    await api.openDownloaderLivePreview({
      src: "https://cdn.example.com/live.mp4",
      mime: "video/mp4",
    });

    const closeButton = document.getElementById("preview-live-close");
    const closeFocusSpy = jest.spyOn(closeButton, "focus");
    document.getElementById("preview-live-fullscreen").focus();

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );

    expect(closeFocusSpy).toHaveBeenCalled();
  });

  test("closes modal when backdrop is clicked", async () => {
    api.initDownloaderLivePreview();

    await api.openDownloaderLivePreview({
      src: "https://cdn.example.com/live.mp4",
      mime: "video/mp4",
    });

    document
      .getElementById("preview-live-player")
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    const panel = document.getElementById("preview-live-player");
    expect(panel.classList.contains("is-open")).toBe(false);
    expect(panel.classList.contains("hidden")).toBe(true);
  });

  test("background playback is the default even when hidden", async () => {
    jest.useFakeTimers();
    await open();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(600);
    expect(el("video").paused).toBe(false);
  });

  test("auto-pause ignores fullscreen blur and only resumes its own pauses", async () => {
    jest.useFakeTimers();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<input type="checkbox" id="settings-live-autopause">',
    );
    await open(true);
    require("../livePreviewFocus.js").initLivePauseSetting();
    document.getElementById("settings-live-autopause").click();
    const focus = (value) => {
      document.hasFocus.mockReturnValue(value);
      window.dispatchEvent(new Event(value ? "focus" : "blur"));
    };
    focus(false);
    document.dispatchEvent(new Event("fullscreenchange"));
    focus(true);
    jest.advanceTimersByTime(500);
    expect(el("audio").paused).toBe(false);
    focus(false);
    jest.advanceTimersByTime(500);
    expect(el("audio").paused).toBe(true);
    focus(true);
    jest.advanceTimersByTime(500);
    expect(el("audio").paused).toBe(false);
    key(" ");
    focus(false);
    jest.advanceTimersByTime(500);
    focus(true);
    jest.advanceTimersByTime(500);
    expect(el("audio").paused).toBe(true);
  });

  test("requests one refresh on simultaneous playback errors", async () => {
    api.initDownloaderLivePreview();
    const retryListener = jest.fn();
    window.addEventListener(api.RETRY_EVENT, retryListener);

    await api.openDownloaderLivePreview(
      {
        src: "https://cdn.example.com/live.mp4",
        mime: "video/mp4",
      },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    const video = document.getElementById("preview-live-video");
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      writable: true,
      value: 31.25,
    });
    video.dispatchEvent(new Event("error"));
    video.dispatchEvent(new Event("error"));

    expect(retryListener).toHaveBeenCalledTimes(1);
    expect(retryListener.mock.calls[0][0].detail.url).toBe(
      "https://www.youtube.com/watch?v=demo",
    );
    expect(retryListener.mock.calls[0][0].detail.resumeTime).toBe(31.25);
  });

  test("restores playback position when reopened for the same page", async () => {
    api.initDownloaderLivePreview();
    const video = document.getElementById("preview-live-video");
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      writable: true,
      value: 0,
    });

    await api.openDownloaderLivePreview(
      {
        src: "https://cdn.example.com/live.mp4",
        mime: "video/mp4",
      },
      {
        pageUrl: "https://www.youtube.com/watch?v=demo",
        resumeTime: 44.5,
      },
    );

    expect(video.currentTime).toBe(44.5);
  });
  const el = (id) => document.getElementById("preview-live-" + id);
  const key = (key, target = document) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  const open = async (split = false, options = {}) => {
    api.initDownloaderLivePreview();
    await api.openDownloaderLivePreview(
      { src: "video.mp4", audioSrc: split ? "audio.m4a" : null },
      options,
    );
    for (const media of [el("video"), el("audio")]) {
      Object.defineProperty(media, "duration", {
        configurable: true,
        value: 199,
      });
      media.dispatchEvent(new Event("durationchange"));
    }
  };

  test.each([false, true])(
    "seeks, pauses and changes speed (split=%s)",
    async (split) => {
      await open(split);
      el("speed").value = "1.5";
      el("speed").dispatchEvent(new Event("change"));
      key("5");
      key("ArrowRight");
      key(" ");
      for (const media of split ? [el("audio"), el("video")] : [el("video")]) {
        expect(media.playbackRate).toBe(1.5);
        expect(media.currentTime).toBe(109.5);
        expect(media.paused).toBe(true);
      }
      el("back").click();
      expect(el("video").currentTime).toBe(99.5);
      key("0");
      key("ArrowLeft");
      expect(el("video").currentTime).toBe(0);
      el("toggle").click();
      expect(el("video").paused).toBe(false);
    },
  );

  test("persists mute and volume but resets speed on a new clip", async () => {
    await open(true);
    el("volume").value = "40";
    el("volume").dispatchEvent(new Event("input"));
    el("video").dispatchEvent(
      new WheelEvent("wheel", { deltaY: 5, bubbles: true }),
    );
    expect(el("audio").volume).toBeCloseTo(0.35);
    key("m");
    expect(el("video").muted).toBe(true);
    expect(el("audio").muted).toBe(true);
    el("speed").value = "2";
    el("speed").dispatchEvent(new Event("change"));
    api.hideDownloaderLivePreview();
    await open();
    expect(el("video").muted).toBe(true);
    expect(el("video").playbackRate).toBe(1);
    key("m");
    expect(el("video").volume).toBeCloseTo(0.35);
    expect(el("video").muted).toBe(false);
    key("ArrowUp");
    expect(el("video").volume).toBeCloseTo(0.4);
  });

  test("hides after 2.5 seconds and stays visible for hover, dragging, pause and keyboard focus", async () => {
    jest.useFakeTimers();
    await open();
    const dialog = document.querySelector(".preview-live-player-modal__dialog");
    const idle = () => dialog.classList.contains("is-idle");
    jest.advanceTimersByTime(2499);
    expect(idle()).toBe(false);
    jest.advanceTimersByTime(1);
    expect(idle()).toBe(true);
    const bar = document.querySelector(".live-controls");
    bar.dispatchEvent(new Event("pointerenter"));
    jest.advanceTimersByTime(3000);
    expect(idle()).toBe(false);
    el("seek").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    bar.dispatchEvent(new Event("pointerleave"));
    jest.advanceTimersByTime(3000);
    expect(idle()).toBe(false);
    window.dispatchEvent(new Event("pointerup"));
    jest.advanceTimersByTime(2500);
    expect(idle()).toBe(true);
    key(" ");
    jest.advanceTimersByTime(3000);
    expect(idle()).toBe(false);
    key(" ");
    key("Tab");
    jest.advanceTimersByTime(3000);
    expect(idle()).toBe(false);
  });

  test("double click enters fullscreen without pausing, Escape exits before closing", async () => {
    jest.useFakeTimers();
    await open();
    const dialog = document.querySelector(".preview-live-player-modal__dialog");
    dialog.requestFullscreen = jest.fn(async () => {
      document.fullscreenElement = dialog;
    });
    document.exitFullscreen = jest.fn(async () => {
      document.fullscreenElement = null;
    });
    const video = el("video");
    video.click();
    video.click();
    video.dispatchEvent(new MouseEvent("dblclick"));
    jest.advanceTimersByTime(500);
    expect(video.paused).toBe(false);
    expect(dialog.requestFullscreen).toHaveBeenCalledTimes(1);
    key("Escape");
    expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(el("player").classList.contains("is-open")).toBe(true);
    video.click();
    jest.advanceTimersByTime(350);
    expect(video.paused).toBe(true);
    video.click();
    key("Escape");
    jest.advanceTimersByTime(350);
    expect(el("player").classList.contains("hidden")).toBe(true);
    expect(video.paused).toBe(true);
    expect(key("f")).toBe(true);
  });

  const variants = [
    { src: "low.mp4", height: 360, fps: 30 },
    { src: "middle.mp4", height: 720, fps: 60, audioSrc: "sound.m4a" },
    { src: "high.mp4", height: 1080, fps: 30 },
  ];
  async function openVariants(index = 0) {
    api.initDownloaderLivePreview();
    await api.openDownloaderLivePreview(
      { ...variants[index], qualities: variants },
      { pageUrl: "demo" },
    );
  }
  function select(value) {
    el("quality").value = value;
    el("quality").dispatchEvent(new Event("change"));
  }
  function ready(media) {
    Object.defineProperty(media, "readyState", {
      configurable: true,
      value: 4,
    });
    media.dispatchEvent(new Event("canplay"));
  }
  function staged(tag) {
    return loadMock.mock.contexts
      .filter((m) => m.localName === tag && !m.isConnected)
      .at(-1);
  }
  test("keeps the most recent seek, speed, mute and pause during a split handoff", async () => {
    await openVariants();
    const previous = el("video");
    select("720p60");
    const next = staged("video");
    const audio = staged("audio");
    expect(next.muted).toBe(true);
    expect(audio.muted).toBe(true);
    ready(next);
    expect(previous.paused).toBe(false);
    previous.currentTime = 165;
    key("m");
    key(" ");
    el("speed").value = "1.5";
    el("speed").dispatchEvent(new Event("change"));
    ready(audio);
    await Promise.resolve();
    expect(el("video")).toBe(next);
    expect(el("audio")).toBe(audio);
    expect(audio.currentTime).toBe(165);
    expect(next.currentTime).toBe(165);
    expect(audio.paused).toBe(true);
    expect(audio.muted).toBe(true);
    expect(audio.playbackRate).toBe(1.5);
    api.hideDownloaderLivePreview();
    await openVariants();
    expect(el("quality").value).toBe("720p60");
  });
  test("waits for the new seek target when it is outside the prepared buffer", async () => {
    await openVariants();
    select("1080p30");
    const previous = el("video");
    const next = staged("video");
    previous.currentTime = 47;
    Object.defineProperties(next, {
      buffered: { value: { length: 1, start: () => 0, end: () => 3 } },
      duration: { value: 90 },
    });
    ready(next);
    await Promise.resolve();
    expect(el("video")).toBe(previous);
    expect(next.currentTime).toBe(47);
    next.dispatchEvent(new Event("seeked"));
    await Promise.resolve();
    expect(el("video")).toBe(next);
  });

  test("retains a working stream if a manual choice fails, including a failed refresh", async () => {
    await openVariants();
    const previous = el("video");
    window.addEventListener(
      api.RETRY_EVENT,
      (event) => event.detail.complete(null),
      { once: true },
    );
    select("1080p30");
    staged("video").dispatchEvent(new Event("error"));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(el("video")).toBe(previous);
    expect(previous.paused).toBe(false);
    expect(document.querySelector(".live-error").hidden).toBe(true);
    expect(el("quality").value).toBe("auto");
  });

  test("cancels previous preparations on selection and on close", async () => {
    await openVariants();
    select("720p60");
    const old = staged("video");
    select("1080p30");
    const current = staged("video");
    expect(old.querySelector("source").hasAttribute("src")).toBe(false);
    ready(old);
    ready(current);
    await Promise.resolve();
    expect(el("video")).toBe(current);
    select("360p30");
    const cancelled = staged("video");
    api.hideDownloaderLivePreview();
    ready(cancelled);
    await Promise.resolve();
    expect(el("player").classList.contains("hidden")).toBe(true);
    expect(cancelled.paused).toBe(true);
  });
  test("refreshes once and falls back without changing saved quality", async () => {
    localStorage.setItem(
      "thunder.livePreview.quality",
      JSON.stringify({ height: 1080, fps: 30 }),
    );
    await openVariants(2);
    const retry = jest.fn((event) => event.detail.complete(null));
    window.addEventListener(api.RETRY_EVENT, retry);
    el("video").currentTime = 37;
    el("video").dispatchEvent(new Event("error"));
    await Promise.resolve();
    ready(staged("video"));
    ready(staged("audio"));
    await Promise.resolve();
    expect(el("quality").value).toBe("720p60");
    expect(el("audio").currentTime).toBe(37);
    el("audio").dispatchEvent(new Event("error"));
    staged("video").dispatchEvent(new Event("error"));
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(el("player").classList.contains("is-open")).toBe(true);
    expect(document.querySelector(".live-error").hidden).toBe(false);
    expect(
      JSON.parse(localStorage.getItem("thunder.livePreview.quality")).height,
    ).toBe(1080);
    el("retry").click();
    expect(retry).toHaveBeenCalledTimes(2);
    window.removeEventListener(api.RETRY_EVENT, retry);
  });
  test("prefers resolution over FPS, then lower resolution or nearest higher", () => {
    const { qualityOrder } = require("../livePreviewQuality.js");
    expect(qualityOrder(variants, { height: 1080, fps: 60 })[0].height).toBe(
      1080,
    );
    expect(qualityOrder(variants, { height: 900, fps: 60 })[0].height).toBe(
      720,
    );
    expect(qualityOrder(variants, { height: 240, fps: 60 })[0].height).toBe(
      360,
    );
  });

  test("corrects drift after metadata arrives without restarting an active seek", async () => {
    await open(true);
    const video = el("video"),
      audio = el("audio");
    for (const media of [video, audio])
      Object.defineProperty(media, "readyState", { value: 4 });
    video.currentTime = 20;
    audio.currentTime = 20.33;
    Object.defineProperty(video, "seeking", { writable: true, value: true });
    audio.dispatchEvent(new Event("timeupdate"));
    expect(video.currentTime).toBe(20);
    video.seeking = false;
    audio.dispatchEvent(new Event("timeupdate"));
    expect(video.currentTime).toBe(20.33);
    expect(video.paused).toBe(false);
    expect(audio.paused).toBe(false);
  });
});
