/** @jest-environment jsdom */

const buildDom = () => {
  document.body.innerHTML = `
    <div class="downloader-view">
    <div class="input-container">
      <div class="url-entry-shell">
        <div class="url-input-wrapper">
          <div class="url-input-main">
            <div class="url-input-leading">
              <button id="url-source-link" class="url-input-leading__icon" type="button">
                <i id="icon-url-globe" class="fas fa-globe search-icon" aria-hidden="true"></i>
              </button>
              <span class="url-input-leading__label">URL</span>
            </div>
            <div class="url-input-field">
              <input id="url" type="text" />
              <span id="url-preview-spinner" class="url-preview-spinner hidden"></span>
            </div>
            <div class="button-grid">
              <button id="paste-url" class="paste-button hidden"></button>
              <button id="clear-url" class="clear-button hidden"></button>
              <button id="select-folder" class="folder-button"></button>
            </div>
          </div>
          <div class="url-input-service-row">
            <div class="url-input-statusline">
              <span class="url-input-statusline__dot"></span>
              <span id="url-helper-text" class="url-helper-text"></span>
            </div>
            <button id="open-batch-review" type="button"></button>
          <div class="url-input-shortcuts"></div>
          </div>
          <nav class="button-group downloader-action-row url-input-action-row">
            <button id="open-last-video" type="button"></button>
            <div class="download-quality-group downloader-action-row__primary">
              <button id="download-button" type="button"></button>
              <button id="download-cancel" type="button">
                <span id="download-cancel-count" class="cancel-count hidden">0</span>
              </button>
            </div>
            <button id="open-folder" type="button"></button>
          </nav>
        </div>
      </div>
      <div id="preview-card" class="preview-card" style="display:none;">
        <div class="preview-card__thumb preview-media">
          <div class="preview-thumb-wrap">
            <img id="preview-thumb" style="display:none;" />
            <button id="preview-open-live" class="preview-live-play hidden" type="button" aria-pressed="false">
              <i class="fa-solid fa-play" aria-hidden="true"></i>
            </button>
          </div>
          <small id="preview-duration" class="preview-chip preview-chip--duration hidden"></small>
        </div>
        <div class="preview-card__body preview-meta">
          <div class="preview-kicker"></div>
          <div id="preview-title"></div>
          <div class="preview-badges">
            <span id="preview-source" class="preview-chip preview-chip--source hidden"></span>
            <span id="preview-quality" class="preview-chip preview-chip--quality hidden"></span>
            <span id="preview-ready" class="preview-chip preview-chip--ready hidden"></span>
          </div>
          <div id="preview-details" class="preview-details hidden"></div>
        </div>
        <div id="preview-actions" class="preview-card__actions preview-actions"></div>
        <div class="preview-card__controls">
          <button class="preview-save hidden" type="button"></button>
          <button class="preview-close" type="button"></button>
        </div>
        <div id="preview-live-player" class="hidden">
          <button id="preview-live-close" type="button"></button>
          <video id="preview-live-video">
            <source id="preview-live-video-source" />
          </video>
        </div>
      </div>
    </div>
    </div>
    <div id="download-quality-modal" class="modal-overlay" aria-hidden="true"></div>
  `;
};

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const getState = () => ({
  input: document.getElementById("url"),
  wrapper: document.querySelector(".url-input-wrapper"),
  pasteBtn: document.getElementById("paste-url"),
  clearBtn: document.getElementById("clear-url"),
  previewCard: document.getElementById("preview-card"),
  spinner: document.getElementById("url-preview-spinner"),
  downloadBtn: document.getElementById("download-button"),
  helperText: document.getElementById("url-helper-text"),
  container: document.querySelector(".input-container"),
  sourceLink: document.getElementById("url-source-link"),
  actionRow: document.querySelector(".url-input-action-row"),
});

describe("urlInputHandler", () => {
  let updateButtonStateMock;
  let getVideoInfoMock;
  let applyDownloaderBackgroundPreviewMock;
  let clearDownloaderBackgroundPreviewMock;
  let hideDownloaderLivePreviewMock;
  let isDownloaderAvailableMock;
  let openBatchReviewMock;
  let openPlaylistReviewMock;
  let initUrlInputHandler;

  const loadModule = () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../videoInfoCache", () => ({
        getCachedVideoInfo: jest.fn(() => null),
        setCachedVideoInfo: jest.fn(),
      }));
      jest.doMock("../state", () => ({
        updateButtonState: updateButtonStateMock,
      }));
      jest.doMock("../downloaderBackgroundPreview.js", () => ({
        RECOVERY_EVENT: "downloader:background-preview-recover",
        applyDownloaderBackgroundPreview: applyDownloaderBackgroundPreviewMock,
        clearDownloaderBackgroundPreview: clearDownloaderBackgroundPreviewMock,
      }));
      jest.doMock("../downloaderLivePreview.js", () => ({
        PLAY_EVENT: "downloader:live-preview-open",
        RETRY_EVENT: "downloader:live-preview-retry",
        STATE_EVENT: "downloader:live-preview-state",
        hideDownloaderLivePreview: hideDownloaderLivePreviewMock,
      }));
      jest.doMock("../downloaderSelectionCard.js", () => ({
        PREVIEW_EVENT: "downloader:preview-info",
      }));
      jest.doMock("../features/batchReview/controller.js", () => ({
        openBatchReview: openBatchReviewMock,
        openPlaylistReview: openPlaylistReviewMock,
        resetBatchReview: jest.fn(),
      }));
      jest.doMock("../downloaderAvailability.js", () => ({
        isDownloaderAvailable: isDownloaderAvailableMock,
      }));
      jest.doMock("../i18n", () => ({
        t: (key, vars = {}) => {
          if (key === "input.url.helper") {
            return "Вставьте ссылку или перетащите её сюда";
          }
          if (key === "input.url.helper.loading") {
            return "Получаем превью и проверяем ссылку…";
          }
          if (key === "input.url.helper.checking") {
            return `Получаем превью и проверяем ссылку: ${vars.service}…`;
          }
          if (key === "input.url.helper.valid") {
            return "Ссылка распознана. Нажмите Enter и выберите режим в окне качества.";
          }
          if (key === "input.url.helper.playlistChoice") {
            return "Это плейлист. Можно скачать текущий ролик или добавить весь плейлист в очередь.";
          }
          if (key === "input.url.helper.drag") {
            return "Отпустите ссылку, чтобы вставить её в поле";
          }
          if (key === "input.url.error.invalidOrUnsupported") {
            return "Проверьте ссылку: нужен корректный URL поддерживаемого источника.";
          }
          if (key === "input.url.error.empty") {
            return "Вставьте ссылку, чтобы начать загрузку.";
          }
          if (key === "input.url.error.invalid") {
            return "Ссылка введена некорректно. Проверьте формат URL.";
          }
          if (key === "input.url.error.unsupported") {
            return "Этот источник пока не поддерживается.";
          }
          if (key === "download.error.authRequired") {
            return "Видео требует авторизации. Добавьте cookies браузера и повторите попытку.";
          }
          if (key === "download.error.geoBlocked") {
            return "Видео недоступно в вашем регионе.";
          }
          if (key === "download.error.unavailable") {
            return "Видео недоступно или было удалено.";
          }
          if (key === "download.error.networkTimeout") {
            return "Не удалось получить данные от источника. Проверьте подключение и повторите попытку.";
          }
          if (key === "download.error.youtubeRateLimit") {
            return "YouTube временно ограничил запросы. Повторите попытку позже.";
          }
          if (key === "download.error.youtubeRateLimitTimed") {
            return `YouTube временно ограничил запросы. Повторите примерно через ${vars.minutes} мин.`;
          }
          if (key === "input.url.preview.duration") {
            return `Длительность: ${vars.duration}`;
          }
          if (key === "input.url.preview.openLiveTitle") {
            return "Открыть встроенный preview-плеер со звуком";
          }
          if (key === "input.url.preview.closeLiveTitle") {
            return "Закрыть превью";
          }
          if (key === "input.url.preview.kicker") {
            return "Предпросмотр";
          }
          if (key === "batchReview.chooseItems") {
            return `Выбрать элементы (${vars.count})`;
          }
          if (key === "batchReview.chooseItemsTitle") {
            return "Выбрать отдельные элементы плейлиста";
          }
          if (key === "input.url.preview.currentOnly") {
            return "Текущий ролик";
          }
          if (key === "input.url.preview.currentOnlyTitle") {
            return "Скачать или добавить в очередь только текущий ролик по выбранному режиму";
          }
          if (key === "input.url.preview.playlistCount") {
            return `${vars.count} элементов`;
          }
          if (key === "input.url.preview.playlistDuration") {
            return `Всего: ${vars.duration}`;
          }
          if (key === "input.url.preview.close") {
            return "Закрыть предпросмотр";
          }
          return key;
        },
      }));
      ({ initUrlInputHandler } = require("../urlInputHandler"));
    });
  };

  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    delete window.__videoInfoCache;
    delete window.__videoInfoBrokerState;
    buildDom();
    updateButtonStateMock = jest.fn();
    getVideoInfoMock = jest.fn().mockResolvedValue({ success: true });
    applyDownloaderBackgroundPreviewMock = jest.fn().mockResolvedValue(true);
    clearDownloaderBackgroundPreviewMock = jest.fn();
    hideDownloaderLivePreviewMock = jest.fn();
    isDownloaderAvailableMock = jest.fn(() => true);
    openBatchReviewMock = jest.fn().mockResolvedValue(null);
    openPlaylistReviewMock = jest.fn().mockResolvedValue(null);
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: getVideoInfoMock },
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: jest.fn().mockResolvedValue("youtube.com/watch?v=test"),
      },
    });
    loadModule();
    initUrlInputHandler();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("shows the paste action in the initial empty state", () => {
    const { pasteBtn, clearBtn } = getState();

    expect(pasteBtn.classList.contains("hidden")).toBe(false);
    expect(clearBtn.classList.contains("hidden")).toBe(true);
  });

  test("does not show inline error while typing before blur/enter", () => {
    const { input, helperText, wrapper, actionRow } = getState();
    input.value = "http://";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(helperText.parentElement.dataset.state).not.toBe("error");
    expect(wrapper.classList.contains("is-invalid")).toBe(false);
    expect(actionRow.hidden).toBe(false);
  });

  test("does not paste from clipboard when downloader is unavailable", async () => {
    isDownloaderAvailableMock.mockReturnValue(false);
    updateButtonStateMock.mockClear();
    const { pasteBtn, input } = getState();

    pasteBtn.click();
    await flushPromises();

    expect(navigator.clipboard.readText).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(updateButtonStateMock).not.toHaveBeenCalled();
  });

  test("opens batch review when clipboard contains multiple URLs", async () => {
    const { pasteBtn, input } = getState();
    navigator.clipboard.readText.mockResolvedValueOnce(
      "https://example.com/a\nhttps://example.com/b",
    );

    pasteBtn.click();
    await flushPromises();

    expect(openBatchReviewMock).toHaveBeenCalledWith({
      text: "https://example.com/a\nhttps://example.com/b",
      source: "clipboard",
    });
    expect(input.value).toBe("");
  });

  test("opening batch review does not trigger the parent destination action", async () => {
    const batchButton = document.getElementById("open-batch-review");
    const parentClick = jest.fn();
    batchButton.parentElement.addEventListener("click", parentClick);

    batchButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    expect(openBatchReviewMock).toHaveBeenCalledWith({
      text: "",
      source: "button",
    });
    expect(parentClick).not.toHaveBeenCalled();
  });

  test("shows inline error on blur for invalid URL", () => {
    const { input, helperText, wrapper } = getState();
    input.value = "http://";
    input.dispatchEvent(new Event("blur", { bubbles: true }));

    expect(helperText.parentElement.dataset.state).toBe("error");
    expect(helperText.textContent).toBe("input.url.helper.invalid");
    expect(wrapper.classList.contains("is-invalid")).toBe(true);
  });

  test("shows error and does not trigger download on Enter with invalid URL", () => {
    const { input, helperText, downloadBtn } = getState();
    const clickSpy = jest.spyOn(downloadBtn, "click");
    downloadBtn.disabled = false;
    input.value = "http://";

    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );

    expect(clickSpy).not.toHaveBeenCalled();
    expect(helperText.parentElement.dataset.state).toBe("error");
  });

  test("Shift+Enter triggers queue-only mode", () => {
    const { input, downloadBtn } = getState();
    const clickSpy = jest.spyOn(downloadBtn, "click");
    downloadBtn.disabled = false;
    input.value = "https://example.com/video";

    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        bubbles: true,
      }),
    );

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(downloadBtn.dataset.enqueueOnly).toBe("1");
    expect(downloadBtn.dataset.forceAudioOnly).toBeUndefined();
  });

  test("Alt+Enter does not trigger a dedicated action", () => {
    const { input, downloadBtn } = getState();
    const clickSpy = jest.spyOn(downloadBtn, "click");
    downloadBtn.disabled = false;
    input.value = "https://example.com/video";

    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        altKey: true,
        bubbles: true,
      }),
    );

    expect(clickSpy).not.toHaveBeenCalled();
    expect(downloadBtn.dataset.forceAudioOnly).toBeUndefined();
    expect(downloadBtn.dataset.enqueueOnly).toBeUndefined();
  });

  test("hides error and invalid style when URL becomes valid", () => {
    const { input, helperText, wrapper } = getState();
    input.value = "http://";
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    expect(helperText.parentElement.dataset.state).toBe("error");

    input.value = "https://example.com/video";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(helperText.parentElement.dataset.state).not.toBe("error");
    expect(wrapper.classList.contains("is-invalid")).toBe(false);
    expect(wrapper.classList.contains("is-valid")).toBe(true);
  });

  test("normalizes URL on blur, paste, drop and Enter", async () => {
    const { input, pasteBtn, downloadBtn } = getState();
    downloadBtn.disabled = false;
    const clickSpy = jest.spyOn(downloadBtn, "click");

    input.value = "example.com/video";
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    expect(input.value).toBe("https://example.com/video");

    pasteBtn.click();
    await flushPromises();
    expect(input.value).toBe("https://youtube.com/watch?v=test");

    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: {
        getData: (type) => (type === "text" ? "example.org/file" : ""),
      },
    });
    document.querySelector(".url-input-wrapper").dispatchEvent(drop);
    expect(input.value).toBe("https://example.org/file");

    input.value = "example.net/test";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(input.value).toBe("https://example.net/test");
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  test("pauses the brand wave until URL input has been idle for 800 ms", () => {
    const { input } = getState();
    input.dispatchEvent(new Event("input"));
    jest.advanceTimersByTime(600);
    input.dispatchEvent(new Event("input"));
    jest.advanceTimersByTime(600);
    expect(input.classList.contains("is-typing")).toBe(true);
    jest.advanceTimersByTime(200);
    expect(input.classList.contains("is-typing")).toBe(false);
  });

  test("warms full video info after a recognized preview without blocking preview render", async () => {
    const { input, previewCard } = getState();
    const previewListener = jest.fn();
    window.addEventListener("downloader:preview-info", previewListener);
    getVideoInfoMock.mockImplementation((channel) =>
      Promise.resolve(
        channel === "get-video-preview"
          ? {
              success: true,
              title: "Demo title",
              thumbnail: "https://example.com/thumb.jpg",
            }
          : {
              success: true,
              title: "Demo title",
              thumbnail: "https://example.com/thumb.jpg",
              formats: [{ format_id: "18", vcodec: "h264", acodec: "aac" }],
            },
      ),
    );

    input.value = "https://youtube.com/watch?v=warm";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(previewCard.style.display).not.toBe("none");
    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "get-video-preview",
      "https://youtube.com/watch?v=warm",
    );
    expect(getVideoInfoMock).not.toHaveBeenCalledWith(
      "get-video-info",
      "https://youtube.com/watch?v=warm",
    );

    jest.advanceTimersByTime(900);
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "get-video-info",
      "https://youtube.com/watch?v=warm",
      { background: true, requestId: expect.any(String) },
    );
    expect(previewListener).toHaveBeenLastCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          info: expect.objectContaining({
            formats: [{ format_id: "18", vcodec: "h264", acodec: "aac" }],
          }),
        }),
      }),
    );
  });

  test("cancels stale full-info warmup when URL changes", async () => {
    const { input } = getState();
    getVideoInfoMock.mockImplementation((channel) => {
      if (channel === "get-video-preview") {
        return Promise.resolve({
          success: true,
          title: "Demo title",
          thumbnail: "https://example.com/thumb.jpg",
        });
      }
      if (channel === "get-video-info") {
        return new Promise(() => {});
      }
      return Promise.resolve({ success: true });
    });

    input.value = "https://youtube.com/watch?v=warm-old";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();
    jest.advanceTimersByTime(900);
    await flushPromises();

    input.value = "https://youtube.com/watch?v=warm-new";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(getVideoInfoMock).toHaveBeenCalledWith("cancel-video-info-request", {
      url: "https://youtube.com/watch?v=warm-old",
      requestId: expect.any(String),
      previewOnly: false,
    });
  });

  test("normalizes native pasted URL before preview without auto-download", async () => {
    const { input, downloadBtn } = getState();
    downloadBtn.disabled = false;
    const clickSpy = jest.spyOn(downloadBtn, "click");
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Demo title",
      duration: 90,
      thumbnail: "https://example.com/thumb.jpg",
      formats: [{ format_id: "18", vcodec: "h264", acodec: "aac" }],
    });

    const pasteEvent = new Event("paste", { bubbles: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: (type) => (type === "text" ? "youtube.com/watch?v=test" : ""),
      },
    });
    input.dispatchEvent(pasteEvent);
    input.value = "youtube.com/watch?v=test";
    const inputEvent = new Event("input", { bubbles: true });
    Object.defineProperty(inputEvent, "inputType", {
      value: "insertFromPaste",
    });
    input.dispatchEvent(inputEvent);

    expect(input.value).toBe("https://youtube.com/watch?v=test");

    jest.advanceTimersByTime(600);
    await flushPromises();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "get-video-preview",
      "https://youtube.com/watch?v=test",
    );
    expect(clickSpy).not.toHaveBeenCalled();
  });

  const paste = (input, url) => {
    input.value = url;
    input.dispatchEvent(
      new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }),
    );
  };
  const playable = {
    success: true,
    title: "Example",
    livePreview: { src: "https://example.com/live.mp4" },
  };
  test.each(["button", "native"])(
    "opens a muted mini-player once on %s paste",
    async (method) => {
      const { input, pasteBtn, clearBtn } = getState();
      const listener = jest.fn();
      window.addEventListener("downloader:live-preview-open", listener);
      getVideoInfoMock.mockResolvedValue(playable);
      if (method === "button") pasteBtn.click();
      else paste(input, "https://youtube.com/watch?v=test");
      await flushPromises();
      await flushPromises();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0].detail.options).toMatchObject({
        mini: true,
        muted: true,
      });
      clearBtn.click();
      expect(hideDownloaderLivePreviewMock).toHaveBeenLastCalledWith({
        preserveMini: true,
      });
      window.removeEventListener("downloader:live-preview-open", listener);
    },
  );
  test("resolves a poster once and ignores its stale stream after replacement", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    let resolve;
    getVideoInfoMock.mockImplementation((channel, url) => {
      if (channel === "get-video-info" && url.endsWith("first"))
        return new Promise((done) => {
          resolve = done;
        });
      if (channel === "get-video-preview")
        return Promise.resolve({ success: true, title: "poster" });
      return Promise.resolve(playable);
    });
    paste(input, "https://youtube.com/watch?v=first");
    await flushPromises();
    await flushPromises();
    paste(input, "https://youtube.com/watch?v=second");
    await flushPromises();
    await flushPromises();
    resolve(playable);
    await flushPromises();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.options.pageUrl).toContain(
      "second",
    );
    window.removeEventListener("downloader:live-preview-open", listener);
  });
  test("refreshes the playing stream after clearing the card without restoring the URL", async () => {
    const { input, clearBtn } = getState();
    const url = "https://youtube.com/watch?v=mini";
    getVideoInfoMock.mockResolvedValue(playable);
    paste(input, url);
    await flushPromises();
    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-state", {
        detail: { isOpen: true, pageUrl: url },
      }),
    );
    clearBtn.click();
    const complete = jest.fn();
    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-retry", {
        detail: { url, complete },
      }),
    );
    await flushPromises();
    await flushPromises();
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ src: playable.livePreview.src }),
    );
    expect(input.value).toBe("");
    expect(getState().previewCard.hidden).toBe(true);
  });

  test("skips autoplay on opt-out, ordinary input, forced refresh and playlists", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    getVideoInfoMock.mockResolvedValue(playable);
    localStorage.setItem("thunder.livePreview.autoplay", "0");
    paste(input, "https://youtube.com/watch?v=test");
    await flushPromises();
    localStorage.removeItem("thunder.livePreview.autoplay");
    input.value = "https://youtube.com/watch?v=typed";
    input.dispatchEvent(new Event("input"));
    jest.advanceTimersByTime(600);
    await flushPromises();
    input.dispatchEvent(new Event("force-preview"));
    await flushPromises();
    getVideoInfoMock.mockResolvedValue({ ...playable, isPlaylist: true });
    paste(input, "https://youtube.com/playlist?list=demo");
    await flushPromises();
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener("downloader:live-preview-open", listener);
  });

  test("starts preview immediately after native paste without debounce delay", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Demo title",
      thumbnail: "https://example.com/thumb.jpg",
    });

    const pasteEvent = new Event("paste", { bubbles: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: (type) => (type === "text" ? "youtube.com/watch?v=fast" : ""),
      },
    });
    input.dispatchEvent(pasteEvent);
    input.value = "youtube.com/watch?v=fast";
    const inputEvent = new Event("input", { bubbles: true });
    Object.defineProperty(inputEvent, "inputType", {
      value: "insertFromPaste",
    });
    input.dispatchEvent(inputEvent);
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "get-video-preview",
      "https://youtube.com/watch?v=fast",
    );
  });

  test("force-preview reuses cached preview for the same URL", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValue({
      success: true,
      title: "Cached preview",
      thumbnail: "https://example.com/thumb.jpg",
    });

    input.value = "https://youtube.com/watch?v=cached";
    input.dispatchEvent(new Event("force-preview"));
    await flushPromises();
    input.dispatchEvent(new Event("force-preview"));
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenCalledTimes(1);
    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "get-video-preview",
      "https://youtube.com/watch?v=cached",
    );
  });

  test("cancels stale preview request when URL changes", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValue({
      success: true,
      title: "Preview",
      thumbnail: "https://example.com/thumb.jpg",
    });

    input.value = "https://youtube.com/watch?v=old";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    input.value = "https://youtube.com/watch?v=new";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(getVideoInfoMock).toHaveBeenCalledWith("cancel-video-info-request", {
      url: "https://youtube.com/watch?v=old",
      previewOnly: true,
    });
  });

  test("a late forced preview cannot restore a cleared card", async () => {
    const { input, previewCard } = getState();
    let finish;
    getVideoInfoMock.mockImplementation((channel) =>
      channel === "get-video-preview"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve({ success: true }),
    );
    input.value = "https://example.com/forced";
    input.dispatchEvent(new Event("force-preview"));
    await flushPromises();
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    finish({
      success: true,
      title: "Stale title",
      thumbnail: "https://example.com/old.jpg",
    });
    await flushPromises();
    expect(previewCard.hidden).toBe(true);
  });

  test("ignores stale preview response after rapid URL replacement", async () => {
    const { input, previewCard } = getState();
    let resolveOldPreview;
    getVideoInfoMock.mockImplementation((channel, url) => {
      if (
        channel === "get-video-preview" &&
        url === "https://example.com/old"
      ) {
        return new Promise((resolve) => {
          resolveOldPreview = resolve;
        });
      }
      if (
        channel === "get-video-preview" &&
        url === "https://example.com/new"
      ) {
        return Promise.resolve({
          success: true,
          title: "New preview",
          thumbnail: "https://example.com/new.jpg",
        });
      }
      return Promise.resolve({ success: true });
    });

    input.value = "https://example.com/old";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    input.value = "https://example.com/new";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    resolveOldPreview({
      success: true,
      title: "Old preview",
      thumbnail: "https://example.com/old.jpg",
    });
    await flushPromises();

    expect(previewCard.textContent).toContain("New preview");
    expect(previewCard.textContent).not.toContain("Old preview");
  });

  test("does not request preview for invalid URL and keeps preview hidden", () => {
    const { input, previewCard } = getState();
    input.value = "bad-url";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);

    expect(getVideoInfoMock).not.toHaveBeenCalled();
    expect(previewCard.style.display).toBe("none");
    expect(
      document
        .querySelector(".downloader-view")
        .classList.contains("has-preview"),
    ).toBe(false);
  });

  test("shows preview spinner while waiting and fetching preview", async () => {
    const { input, spinner, wrapper, helperText, container } = getState();
    input.value = "https://example.com/video";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(wrapper.classList.contains("is-preview-loading")).toBe(true);
    expect(container.classList.contains("is-preview-loading")).toBe(true);
    expect(spinner.classList.contains("hidden")).toBe(false);
    expect(helperText.textContent).toContain(
      "Получаем превью и проверяем ссылку",
    );

    jest.advanceTimersByTime(600);
    await flushPromises();
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenCalled();
    expect(wrapper.classList.contains("is-preview-loading")).toBe(false);
    expect(container.classList.contains("is-preview-loading")).toBe(false);
    expect(spinner.classList.contains("hidden")).toBe(true);
  });

  test("shows the URL hint on authentication failure for preview fetch failures", async () => {
    const { input, helperText, previewCard } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: false,
      errorCode: "AUTH_REQUIRED",
      error: "ERR_YTDLP_AUTH_REQUIRED: auth required",
    });
    input.value = "https://example.com/video";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(helperText.parentElement.dataset.state).toBe("error");
    expect(helperText.textContent).toBe("input.url.helper.unsupported");
    expect(previewCard.style.display).toBe("none");
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("shows the URL hint on timeout for non-YouTube preview failures", async () => {
    const { input, helperText, previewCard } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: false,
      errorCode: "NETWORK_TIMEOUT",
      error: "ERR_YTDLP_NETWORK_TIMEOUT: read timed out",
    });
    input.value = "https://www.avito.ru/profile/";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(helperText.parentElement.dataset.state).toBe("error");
    expect(helperText.textContent).toBe("input.url.helper.unsupported");
    expect(previewCard.style.display).toBe("none");
  });

  test("Escape clears input, preview and inline error", () => {
    const { input, helperText, wrapper, previewCard } = getState();
    input.value = "bad-url";
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    previewCard.style.display = "block";

    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    expect(input.value).toBe("");
    expect(previewCard.style.display).toBe("none");
    expect(helperText.parentElement.dataset.state).not.toBe("error");
    expect(wrapper.classList.contains("is-invalid")).toBe(false);
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("does not handle Enter or Escape from URL input while quality modal is open", () => {
    const { input, downloadBtn, previewCard } = getState();
    const clickSpy = jest.spyOn(downloadBtn, "click");
    const qualityModal = document.getElementById("download-quality-modal");

    input.value = "https://example.com/video";
    previewCard.style.display = "block";
    qualityModal.classList.add("is-open");

    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    expect(clickSpy).not.toHaveBeenCalled();
    expect(input.value).toBe("https://example.com/video");
    expect(previewCard.style.display).toBe("block");
  });

  test("keeps current paste/clear visibility behavior and shell states", () => {
    const { input, clearBtn, pasteBtn, wrapper, container, helperText } =
      getState();

    input.value = "https://example.com";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(clearBtn.classList.contains("hidden")).toBe(false);
    expect(pasteBtn.classList.contains("hidden")).toBe(true);
    expect(wrapper.classList.contains("has-value")).toBe(true);
    expect(container.classList.contains("has-value")).toBe(true);
    expect(helperText.textContent).toContain(
      "Получаем превью и проверяем ссылку",
    );

    clearBtn.click();
    expect(input.value).toBe("");
    expect(clearBtn.classList.contains("hidden")).toBe(true);
    expect(pasteBtn.classList.contains("hidden")).toBe(false);
    expect(wrapper.classList.contains("is-empty")).toBe(true);
    expect(container.classList.contains("is-empty")).toBe(true);
  });

  test("adds and removes drag-over class for drag events", () => {
    const { wrapper, container, helperText } = getState();
    wrapper.dispatchEvent(new Event("dragenter", { bubbles: true }));
    expect(wrapper.classList.contains("drag-over")).toBe(true);
    expect(container.classList.contains("drag-over")).toBe(true);
    expect(helperText.textContent).toContain("Отпустите ссылку");
    wrapper.dispatchEvent(new Event("dragleave", { bubbles: true }));
    expect(wrapper.classList.contains("drag-over")).toBe(false);
    expect(container.classList.contains("drag-over")).toBe(false);
  });

  test("marks downloader view as having preview when data is rendered", async () => {
    const { input, wrapper, container, previewCard } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Demo title",
      duration: 90,
      thumbnail: "https://example.com/thumb.jpg",
    });

    input.value = "https://example.com/video";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(previewCard.style.display).not.toBe("none");
    expect(wrapper.classList.contains("has-preview")).toBe(true);
    expect(container.classList.contains("has-preview")).toBe(true);
    expect(
      document
        .querySelector(".downloader-view")
        .classList.contains("has-preview"),
    ).toBe(true);
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
  });

  test("expands URL controls again while loading a new preview", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "First video",
      thumbnail: "https://example.com/first.jpg",
    });

    input.value = "https://example.com/first";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();
    expect(
      document
        .querySelector(".downloader-view")
        .classList.contains("has-preview"),
    ).toBe(true);

    input.value = "https://example.com/second";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(
      document
        .querySelector(".downloader-view")
        .classList.contains("has-preview"),
    ).toBe(false);
    expect(
      document
        .querySelector(".url-input-wrapper")
        .classList.contains("is-preview-loading"),
    ).toBe(true);
  });

  test("enables downloader background video for YouTube preview candidates", async () => {
    const { input } = getState();
    const backgroundPreview = {
      src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo",
      poster: "https://i.ytimg.com/vi/demo/maxresdefault.jpg",
      mime: "video/mp4",
      container: "mp4",
      width: 854,
      height: 480,
    };
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "YouTube demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      backgroundPreview,
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(applyDownloaderBackgroundPreviewMock).toHaveBeenCalledWith(
      backgroundPreview,
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );
  });

  test("applies downloader background video after full-info warmup when preview metadata is cached", async () => {
    const { input } = getState();
    const backgroundPreview = {
      src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-warm",
      poster: "https://i.ytimg.com/vi/demo/maxresdefault.jpg",
      mime: "video/mp4",
      container: "mp4",
      width: 854,
      height: 480,
    };
    getVideoInfoMock.mockImplementation((channel) => {
      if (channel === "get-video-preview") {
        return Promise.resolve({
          success: true,
          title: "YouTube demo",
          duration: 120,
          thumbnail: "https://example.com/thumb.jpg",
          webpage_url: "https://www.youtube.com/watch?v=demo",
          formats: [],
          backgroundPreview: null,
        });
      }
      if (channel === "get-video-info") {
        return Promise.resolve({
          success: true,
          title: "YouTube demo",
          duration: 120,
          thumbnail: "https://example.com/thumb.jpg",
          webpage_url: "https://www.youtube.com/watch?v=demo",
          formats: [{ format_id: "18" }],
          backgroundPreview,
        });
      }
      return Promise.resolve({ success: true });
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();
    jest.advanceTimersByTime(900);
    await flushPromises();

    expect(applyDownloaderBackgroundPreviewMock).toHaveBeenCalledWith(
      backgroundPreview,
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );
  });

  test("shows the play icon on the thumbnail for a live preview", async () => {
    const { input, previewCard } = getState();
    const playButton = document.getElementById("preview-open-live");
    expect(playButton?.classList).toContain("hidden");
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "YouTube demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      livePreview: {
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-live",
        mime: "video/mp4",
        container: "mp4",
      },
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(previewCard.textContent).not.toContain("Открыть live preview");
    expect(playButton?.closest(".preview-thumb-wrap")).not.toBeNull();
    expect(previewCard.querySelector(".preview-save").classList).not.toContain(
      "hidden",
    );
    expect(playButton?.textContent.trim()).toBe("");
    expect(playButton?.querySelector(".fa-play")).not.toBeNull();
    expect(playButton?.classList).not.toContain("hidden");
    expect(playButton?.getAttribute("aria-label")).toBe(
      "Открыть встроенный preview-плеер со звуком",
    );
  });

  test("resolves playback on demand for a thumbnail-only response", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    getVideoInfoMock.mockImplementation(async (channel) =>
      channel === "get-video-preview"
        ? { success: true, thumbnail: "https://example.com/image.jpg" }
        : {
            success: true,
            livePreview: { src: "https://example.com/live.mp4" },
          },
    );
    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    const play = document.getElementById("preview-open-live");
    expect(play.classList).not.toContain("hidden");
    play.click();
    await flushPromises();
    expect(listener.mock.calls[0][0].detail.preview.src).toBe(
      "https://example.com/live.mp4",
    );
    window.removeEventListener("downloader:live-preview-open", listener);
  });

  test("offers the live preview for background-only preview streams", async () => {
    const { input } = getState();
    const playButton = document.getElementById("preview-open-live");
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    const previewInfo = {
      success: true,
      title: "YouTube demo",
      backgroundPreview: {
        src: "https://example.com/video-preview.mp4",
        mime: "video/mp4",
        container: "mp4",
        poster: "https://example.com/background-poster.jpg",
      },
    };
    const audioInfo = {
      success: true,
      title: "YouTube demo",
      livePreview: {
        src: "https://example.com/video-with-audio.mp4",
        mime: "video/mp4",
        audioSrc: "https://example.com/audio.m4a",
        audioMime: "audio/mp4",
      },
    };
    getVideoInfoMock.mockImplementation(async (channel) =>
      channel === "get-video-preview" ? previewInfo : audioInfo,
    );

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    const previewThumbnail = document.getElementById("preview-thumb");
    expect(previewThumbnail.src).toBe(
      "https://example.com/background-poster.jpg",
    );
    expect(previewThumbnail.hidden).toBe(false);
    expect(playButton?.classList).not.toContain("hidden");
    playButton.click();
    await flushPromises();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.preview.src).toBe(
      "https://example.com/video-with-audio.mp4",
    );
    expect(listener.mock.calls[0][0].detail.preview.audioSrc).toBe(
      "https://example.com/audio.m4a",
    );
    window.removeEventListener("downloader:live-preview-open", listener);
  });

  test("clicking live preview action dispatches explicit player-open event", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "YouTube demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      livePreview: {
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-live",
        mime: "video/mp4",
        container: "mp4",
      },
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    document.getElementById("preview-open-live").click();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.preview.src).toContain("demo-live");
    expect(listener.mock.calls[0][0].detail.options).toEqual(
      expect.objectContaining({
        title: "YouTube demo",
        source: "YouTube",
        duration: "2:00",
      }),
    );
  });

  test("live preview action becomes a close toggle while player is open", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "YouTube demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      livePreview: {
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-live",
        mime: "video/mp4",
        container: "mp4",
      },
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-state", {
        detail: { isOpen: true },
      }),
    );

    const btn = document.getElementById("preview-open-live");
    expect(btn?.textContent.trim()).toBe("");
    expect(btn?.classList).toContain("is-active");
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("live preview retry returns fresh streams without reopening player", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:live-preview-open", listener);
    getVideoInfoMock
      .mockResolvedValueOnce({
        success: true,
        title: "YouTube demo",
        duration: 120,
        thumbnail: "https://example.com/thumb.jpg",
        webpage_url: "https://www.youtube.com/watch?v=demo",
        livePreview: {
          src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-live-1",
          mime: "video/mp4",
          container: "mp4",
        },
      })
      .mockResolvedValueOnce({
        success: true,
        title: "YouTube demo",
        duration: 120,
        thumbnail: "https://example.com/thumb.jpg",
        webpage_url: "https://www.youtube.com/watch?v=demo",
        livePreview: {
          src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-live-2",
          mime: "video/mp4",
          container: "mp4",
        },
      });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    const complete = jest.fn();
    window.dispatchEvent(
      new CustomEvent("downloader:live-preview-retry", {
        detail: { url: input.value, complete },
      }),
    );
    await flushPromises();
    expect(getVideoInfoMock).toHaveBeenCalledTimes(2);
    expect(listener).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ src: expect.stringContaining("demo-live-2") }),
    );
  });

  test("non-YouTube preview keeps the default downloader background", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Vimeo demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      backgroundPreview: null,
    });

    input.value = "https://vimeo.com/123";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(applyDownloaderBackgroundPreviewMock).not.toHaveBeenCalled();
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
  });

  test("clearing the URL stops and resets downloader background video", () => {
    const { input, clearBtn } = getState();

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    clearBtn.click();

    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("closing the preview card clears the downloader background video", async () => {
    const { input, previewCard } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "YouTube demo",
      duration: 120,
      thumbnail: "https://example.com/thumb.jpg",
      backgroundPreview: {
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo",
        mime: "video/mp4",
        container: "mp4",
      },
    });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    previewCard.querySelector(".preview-close").click();

    expect(
      document
        .querySelector(".downloader-view")
        .classList.contains("has-preview"),
    ).toBe(false);
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("switching from YouTube preview to another source clears stale video background", async () => {
    const { input } = getState();
    getVideoInfoMock
      .mockResolvedValueOnce({
        success: true,
        title: "YouTube demo",
        duration: 120,
        thumbnail: "https://example.com/thumb.jpg",
        backgroundPreview: {
          src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo",
          poster: "https://i.ytimg.com/vi/demo/maxresdefault.jpg",
          mime: "video/mp4",
          container: "mp4",
          width: 854,
          height: 480,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        title: "Other source",
        duration: 90,
        thumbnail: "https://example.com/thumb-2.jpg",
        backgroundPreview: null,
      });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    input.value = "https://example.com/video";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(applyDownloaderBackgroundPreviewMock).toHaveBeenCalledTimes(1);
    expect(clearDownloaderBackgroundPreviewMock).toHaveBeenCalled();
    expect(hideDownloaderLivePreviewMock).toHaveBeenCalled();
  });

  test("background recovery refreshes current YouTube preview without showing an error", async () => {
    const { input, helperText } = getState();
    getVideoInfoMock
      .mockResolvedValueOnce({
        success: true,
        title: "YouTube demo",
        duration: 120,
        thumbnail: "https://example.com/thumb.jpg",
        webpage_url: "https://www.youtube.com/watch?v=demo",
        backgroundPreview: {
          src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-1",
          mime: "video/mp4",
          container: "mp4",
        },
      })
      .mockResolvedValueOnce({
        success: true,
        title: "YouTube demo",
        duration: 120,
        thumbnail: "https://example.com/thumb.jpg",
        webpage_url: "https://www.youtube.com/watch?v=demo",
        backgroundPreview: {
          src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-2",
          mime: "video/mp4",
          container: "mp4",
        },
      });

    input.value = "https://www.youtube.com/watch?v=demo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    window.dispatchEvent(
      new CustomEvent("downloader:background-preview-recover", {
        detail: { url: "https://www.youtube.com/watch?v=demo" },
      }),
    );
    await flushPromises();

    expect(getVideoInfoMock).toHaveBeenLastCalledWith(
      "get-video-info",
      input.value,
      expect.objectContaining({ forceRefresh: true }),
    );
    expect(getVideoInfoMock).toHaveBeenCalledTimes(2);
    expect(helperText.parentElement.dataset.state).not.toBe("error");
    expect(applyDownloaderBackgroundPreviewMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?id=demo-2",
      }),
      { pageUrl: "https://www.youtube.com/watch?v=demo" },
    );
  });

  test("opens a structured single-entry playlist in the panel", async () => {
    const { input } = getState();
    const items = [{ url: "https://example.com/a", title: "A" }];
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Collection",
      isPlaylist: true,
      playlistItems: items,
    });
    input.value = "https://example.com/collection";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();
    expect(openPlaylistReviewMock).toHaveBeenCalledWith({
      sourceUrl: input.value,
      title: "Collection",
      items,
    });
  });

  test("opens the list from a YouTube video only on request", async () => {
    const { input } = getState();
    getVideoInfoMock.mockResolvedValueOnce({ success: true, title: "Movie" });
    input.value = "https://www.youtube.com/watch?v=abc&list=PLabc";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();
    expect(openBatchReviewMock).not.toHaveBeenCalled();
    document.getElementById("preview-choose-items").click();
    expect(openBatchReviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "https://www.youtube.com/playlist?list=PLabc",
      }),
    );
  });

  test("renders playlist summary and add-all action inside preview", async () => {
    const { input, previewCard, helperText } = getState();
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Playlist demo",
      duration: 90,
      playlistCount: 3,
      playlistDuration: 420,
      entries: [
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/c",
      ],
    });

    input.value = "https://example.com/playlist";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    expect(previewCard.textContent).toContain("3 элементов");
    expect(
      previewCard.querySelector(".preview-badges #preview-playlist-meta")
        ?.textContent,
    ).toContain("Всего: 7:00");
    expect(previewCard.textContent).toContain("Текущий ролик");
    expect(previewCard.textContent).toContain("Выбрать элементы (3)");
    expect(helperText.textContent).toContain("Это плейлист");
  });

  test("playlist current-item action reuses the normal download flow", async () => {
    const { input, downloadBtn } = getState();
    const clickSpy = jest.spyOn(downloadBtn, "click");
    downloadBtn.disabled = false;
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Playlist demo",
      duration: 90,
      playlistCount: 2,
      playlistDuration: 180,
      entries: ["https://example.com/a", "https://example.com/b"],
    });

    input.value = "https://example.com/playlist";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    document.getElementById("preview-current-only").click();

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  test("playlist review dispatches selected items", async () => {
    const { input } = getState();
    const listener = jest.fn();
    window.addEventListener("downloader:batch-reviewed", listener);
    openPlaylistReviewMock.mockResolvedValueOnce({
      mode: "playlist",
      urls: ["https://example.com/b"],
      action: "enqueue",
    });
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Playlist demo",
      duration: 90,
      playlistCount: 2,
      playlistDuration: 180,
      entries: ["https://example.com/a", "https://example.com/b"],
    });

    input.value = "https://example.com/playlist";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    jest.advanceTimersByTime(600);
    await flushPromises();

    document.getElementById("preview-choose-items").click();
    await flushPromises();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(openPlaylistReviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ url: "https://example.com/a" }),
        ]),
      }),
    );
    expect(listener.mock.calls[0][0].detail.urls).toEqual([
      "https://example.com/b",
    ]);
  });

  test("opens current source URL when clicking the source icon button", async () => {
    const { input, sourceLink } = getState();
    input.value = "youtube.com/watch?v=test";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    sourceLink.click();

    expect(window.electron.invoke).toHaveBeenCalledWith(
      "open-external-link",
      "https://youtube.com/watch?v=test",
    );
  });
});
