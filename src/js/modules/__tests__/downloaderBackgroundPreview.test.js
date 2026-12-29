/** @jest-environment jsdom */

describe("downloaderBackgroundPreview", () => {
  let moduleApi;
  let playMock;
  let pauseMock;
  let loadMock;

  const buildDom = () => {
    document.body.innerHTML = `
      <div
        id="downloader-background-preview"
        class="downloader-background-preview"
        aria-hidden="true"
      >
        <video
          id="downloader-background-video-a"
          class="downloader-background-preview__video"
        >
          <source id="downloader-background-video-source-a" />
        </video>
        <video
          id="downloader-background-video-b"
          class="downloader-background-preview__video"
        >
          <source id="downloader-background-video-source-b" />
        </video>
      </div>
    `;
  };

  const loadModule = () => {
    jest.isolateModules(() => {
      moduleApi = require("../downloaderBackgroundPreview.js");
    });
  };

  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    buildDom();

    playMock = jest.fn().mockResolvedValue(undefined);
    pauseMock = jest.fn();
    loadMock = jest.fn();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.hasFocus = jest.fn(() => true);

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
    Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
      configurable: true,
      get() {
        return 0;
      },
    });

    loadModule();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("fades in the background video after media becomes ready", async () => {
    const {
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    const layer = document.getElementById("downloader-background-preview");
    const video = document.getElementById("downloader-background-video-a");

    expect(video.classList.contains("is-loading")).toBe(true);
    expect(layer.classList.contains("is-active")).toBe(false);

    video.dispatchEvent(new Event("loadeddata"));
    jest.advanceTimersByTime(50);
    await Promise.resolve();

    expect(video.classList.contains("is-ready")).toBe(true);
    expect(video.classList.contains("is-loading")).toBe(false);
    expect(video.classList.contains("is-visible")).toBe(true);
    expect(layer.classList.contains("is-active")).toBe(true);
  });

  test("pauses when document becomes hidden and resumes on focus", async () => {
    const {
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(pauseMock).toHaveBeenCalled();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.hasFocus = jest.fn(() => true);
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();

    expect(playMock).toHaveBeenCalled();
  });

  test("pauses background preview while live preview is open and resumes after close", async () => {
    const {
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-state", {
        detail: { isOpen: true },
      }),
    );
    expect(pauseMock).toHaveBeenCalled();

    const playCallsBeforeResume = playMock.mock.calls.length;
    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-state", {
        detail: { isOpen: false },
      }),
    );
    await Promise.resolve();

    expect(playMock.mock.calls.length).toBeGreaterThan(playCallsBeforeResume);
  });

  test("crossfades to the second buffer when source changes", async () => {
    const {
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo-a.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo-a" },
    );

    const videoA = document.getElementById("downloader-background-video-a");
    const videoB = document.getElementById("downloader-background-video-b");

    videoA.dispatchEvent(new Event("loadeddata"));
    jest.advanceTimersByTime(50);
    await Promise.resolve();
    expect(videoA.classList.contains("is-visible")).toBe(true);

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo-b.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo-b" },
    );

    expect(videoB.classList.contains("is-loading")).toBe(true);
    expect(videoA.classList.contains("is-visible")).toBe(true);

    videoB.dispatchEvent(new Event("loadeddata"));
    jest.advanceTimersByTime(50);
    await Promise.resolve();

    expect(videoB.classList.contains("is-visible")).toBe(true);
    expect(videoA.classList.contains("is-visible")).toBe(false);
  });

  test("preserves playback position when recovering the same page with a new source", async () => {
    const {
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo-a.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    const videoA = document.getElementById("downloader-background-video-a");
    const videoB = document.getElementById("downloader-background-video-b");

    videoA.dispatchEvent(new Event("loadeddata"));
    jest.advanceTimersByTime(50);
    await Promise.resolve();

    Object.defineProperty(videoA, "currentTime", {
      configurable: true,
      writable: true,
      value: 27.5,
    });
    Object.defineProperty(videoB, "currentTime", {
      configurable: true,
      writable: true,
      value: 0,
    });

    await applyDownloaderBackgroundPreview(
      {
        src: "https://cdn.example.com/demo-a-refreshed.mp4",
        mime: "video/mp4",
      },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    videoB.dispatchEvent(new Event("loadeddata"));
    jest.advanceTimersByTime(50);
    await Promise.resolve();

    expect(videoB.currentTime).toBe(27.5);
  });

  test("dispatches a single recovery event on playback error", async () => {
    const {
      RECOVERY_EVENT,
      initDownloaderBackgroundPreview,
      applyDownloaderBackgroundPreview,
    } = moduleApi;
    initDownloaderBackgroundPreview();

    const recoverListener = jest.fn();
    window.addEventListener(RECOVERY_EVENT, recoverListener);

    await applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo.mp4", mime: "video/mp4" },
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );

    const video = document.getElementById("downloader-background-video-a");
    video.dispatchEvent(new Event("error"));
    video.dispatchEvent(new Event("error"));

    expect(recoverListener).toHaveBeenCalledTimes(1);
    expect(recoverListener.mock.calls[0][0].detail.url).toBe(
      "https://www.youtube.com/watch?v=demo",
    );
  });

  test("restores only the current preview on re-enable", async () => {
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.id = "settings-youtube-background-preview";
    document.body.append(toggle);
    moduleApi.initDownloaderBackgroundPreview();
    moduleApi.initDownloaderBackgroundPreviewSetting();
    const source = document.getElementById(
      "downloader-background-video-source-a",
    );
    const src = "https://cdn.example.com/demo.mp4";
    await moduleApi.applyDownloaderBackgroundPreview({ src });
    toggle.click();
    expect(source.hasAttribute("src")).toBe(false);
    toggle.click();
    expect(source.src).toBe(src);
    toggle.click();
    moduleApi.clearDownloaderBackgroundPreview();
    toggle.click();
    expect(source.hasAttribute("src")).toBe(false);
  });

  test("uses a fallback on source error and limits refreshes per page", async () => {
    moduleApi.initDownloaderBackgroundPreview();
    const source = document.getElementById(
      "downloader-background-video-source-a",
    );
    const options = { pageUrl: "https://youtu.be/demo" };
    const fallback = {
      src: "https://cdn.example.com/demo.webm",
      mime: "video/webm",
    };
    const recover = jest.fn();
    window.addEventListener(moduleApi.RECOVERY_EVENT, recover);
    await moduleApi.applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/demo.mp4", fallback },
      options,
    );
    source.dispatchEvent(new Event("error"));
    expect(source.src).toBe(fallback.src);
    expect(recover).not.toHaveBeenCalled();
    source.dispatchEvent(new Event("error"));
    await moduleApi.applyDownloaderBackgroundPreview(
      { src: "https://cdn.example.com/refreshed.mp4" },
      options,
    );
    source.dispatchEvent(new Event("error"));
    expect(recover).toHaveBeenCalledTimes(1);
    window.removeEventListener(moduleApi.RECOVERY_EVENT, recover);
  });
});
