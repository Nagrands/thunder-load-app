beforeEach(() => {
  jest.doMock("../toast", () => ({
    ...jest.requireActual("../toast"),
    notify: jest.fn(),
  }));
});

const buildDom = () => {
  document.body.innerHTML = `
    <input id="url" />
    <button id="download-button"><span class="button-text"></span></button>
    <button id="enqueue-button"></button>
    <button id="download-cancel"></button>
    <div id="downloader-job-summary" class="hidden">
      <strong id="downloader-job-summary-title"></strong>
      <span id="downloader-job-summary-meta"></span>
    </div>
    <div id="progress-bar-container"></div>
    <div id="progress-bar"></div>
    <button id="open-last-video"></button>
    <button id="pulse-queue" hidden aria-expanded="false"></button>
    <div id="download-queue-info" class="hidden"></div>
    <h3 class="queue-title"><span>Queue</span><span id="queue-total-count" class="queue-title-count">(0)</span></h3>
    <span id="queue-cap-state" class="hidden"></span>
    <div id="queue-start-indicator" class="hidden"></div>
    <button id="queue-retry-failed-button"></button>
    <button id="queue-start-button"></button>
    <button id="queue-pause-button">
      <i data-lucide="pause"></i>
      <span data-i18n="queue.pause.short">Pause</span>
    </button>
    <button
      id="queue-toggle-button"
      aria-controls="queue-list"
      aria-expanded="true"
    ></button>
    <button id="queue-clear-button"></button>
    <div id="queue-list"></div>
    <span id="download-cancel-count" class="hidden"></span>
  `;
};

const jobsWithStatus = (state, statuses) => {
  const allowed = Array.isArray(statuses) ? statuses : [statuses];
  return state.downloadJobs.filter((job) => allowed.includes(job.status));
};

const replaceJobs = (state, statuses, jobs, fallbackStatus) => {
  const allowed = Array.isArray(statuses) ? statuses : [statuses];
  state.downloadJobs = [
    ...state.downloadJobs.filter((job) => !allowed.includes(job.status)),
    ...(Array.isArray(jobs) ? jobs : []).map((job) => {
      const signature =
        job.signature || `${job.url || ""}::${JSON.stringify(job.quality)}`;
      return {
        ...job,
        id: job.id || job.jobId || signature,
        jobId: job.jobId || job.id || signature,
        signature,
        status: allowed.includes(job.status) ? job.status : fallbackStatus,
        retryable:
          typeof job.retryable === "boolean"
            ? job.retryable
            : fallbackStatus === "failed",
      };
    }),
  ];
};

const activeJobs = (state) => jobsWithStatus(state, "running");
const pendingJobs = (state) => jobsWithStatus(state, ["pending", "paused"]);
const failedJobs = (state) => jobsWithStatus(state, "failed");
const completedJobs = (state) => jobsWithStatus(state, "done");
const setActiveJobs = (state, jobs) =>
  replaceJobs(state, "running", jobs, "running");
const setPendingJobs = (state, jobs) =>
  replaceJobs(state, ["pending", "paused"], jobs, "pending");
const setFailedJobs = (state, jobs) =>
  replaceJobs(state, "failed", jobs, "failed");
const setCompletedJobs = (state, jobs) =>
  replaceJobs(state, "done", jobs, "done");
const originalConsoleWarn = console.warn;

beforeEach(() => {
  console.warn = () => {};
  delete window.__videoInfoCache;
  delete window.__videoInfoBrokerState;
});

afterEach(() => {
  console.warn = originalConsoleWarn;
});

describe("downloadManager queue persistence", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  it("loadQueueFromStorage filters invalid entries and exact duplicates", () => {
    localStorage.setItem(
      "downloadQueue",
      JSON.stringify([
        { url: "https://example.com/a", quality: "q1" },
        { url: "https://example.com/a", quality: "q1" },
        { url: "notaurl", quality: "q2" },
        { url: "https://example.com/b", quality: "q3" },
      ]),
    );

    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      state.currentUrl = "https://example.com/b";
      const { loadQueueFromStorage } = require("../downloadManager");
      const res = loadQueueFromStorage();
      expect(res).toHaveLength(2);
      expect(res[0].url).toBe("https://example.com/a");
      expect(res[1].url).toBe("https://example.com/b");
    });
  });

  it("does not count failed history records as completed downloads", () => {
    jest.isolateModules(() => {
      const historyEntries = [
        {
          id: "video-failed",
          sourceUrl: "https://example.com/video",
          downloadKind: "video",
          downloadStatus: "failed",
        },
        {
          id: "audio-failed",
          sourceUrl: "https://example.com/audio",
          downloadKind: "audio",
          status: "error",
        },
        {
          id: "subs-failed",
          sourceUrl: "https://example.com/subtitles",
          quality: "RU subtitles",
          error: { code: "SUBTITLE_NOT_SAVED" },
        },
        {
          id: "video-done",
          sourceUrl: "https://example.com/video-done",
          downloadKind: "video",
          downloadStatus: "done",
        },
      ];
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => historyEntries),
      }));

      const {
        _buildDownloadedUrlMap,
        _getUnresolvedFailedHistoryEntryId,
      } = require("../downloadManager");
      const downloaded = _buildDownloadedUrlMap(historyEntries);
      expect(downloaded.has("https://example.com/video")).toBe(false);
      expect(downloaded.has("https://example.com/audio")).toBe(false);
      expect(downloaded.has("https://example.com/subtitles")).toBe(false);
      expect(downloaded.get("https://example.com/video-done")).toEqual(
        new Set(["video"]),
      );

      historyEntries.push(
        {
          id: "older-failure",
          sourceUrl: "https://example.com/retry",
          downloadKind: "video",
          downloadStatus: "failed",
          timestamp: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "newer-failure",
          sourceUrl: "https://example.com/retry",
          downloadKind: "video",
          downloadStatus: "failed",
          timestamp: "2026-01-02T00:00:00.000Z",
        },
        { id: "old-recovered", retryOfHistoryId: "older-failure" },
      );
      expect(
        _getUnresolvedFailedHistoryEntryId(
          "https://example.com/retry",
          "video",
        ),
      ).toBe("newer-failure");
      historyEntries.push({
        id: "new-recovered",
        retryOfHistoryId: "newer-failure",
      });
      expect(
        _getUnresolvedFailedHistoryEntryId(
          "https://example.com/retry",
          "video",
        ),
      ).toBe("");
    });
  });

  it("classifies subtitle-only payloads and gives them a distinct queue signature", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const {
        _getQueueSignature,
        _resolveDownloadKind,
      } = require("../downloadManager");
      const subtitleQuality = {
        type: "subtitle-only",
        downloadKind: "subtitle",
        label: "RU subtitles",
        subtitleLang: "ru",
      };

      expect(_resolveDownloadKind(subtitleQuality)).toBe("subtitle");
      expect(
        _getQueueSignature("https://example.com/video", subtitleQuality),
      ).not.toBe(_getQueueSignature("https://example.com/video", "Source"));
      expect(
        _getQueueSignature("https://example.com/video", {
          type: "exact",
          label: "1080p",
          videoFormatId: "video-a",
        }),
      ).not.toBe(
        _getQueueSignature("https://example.com/video", {
          type: "exact",
          label: "1080p",
          videoFormatId: "video-b",
        }),
      );
    });
  });

  it("persistQueue stores the queue in localStorage", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const { persistQueue } = require("../downloadManager");
      setPendingJobs(state, [{ url: "https://example.com/a", quality: "q1" }]);
      persistQueue();
      const raw = localStorage.getItem("downloadQueue");
      expect(raw).toBeTruthy();
      const parsed = JSON.parse(raw);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].url).toBe("https://example.com/a");
    });
  });

  it("removes queue key from localStorage when queue becomes empty", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const { persistQueue } = require("../downloadManager");

      setPendingJobs(state, [{ url: "https://example.com/a", quality: "q1" }]);
      persistQueue();
      expect(localStorage.getItem("downloadQueue")).toBeTruthy();

      setPendingJobs(state, []);
      persistQueue();
      expect(localStorage.getItem("downloadQueue")).toBeNull();
    });
  });

  it("refreshes and persists pending queue title after restore", async () => {
    localStorage.setItem(
      "downloadQueue",
      JSON.stringify([
        { url: "https://example.com/a", quality: "q1", title: "" },
      ]),
    );

    await jest.isolateModulesAsync(async () => {
      window.electron = {
        invoke: jest.fn(),
        ipcRenderer: {
          invoke: jest.fn().mockImplementation((channel) => {
            if (channel === "get-video-preview") {
              return Promise.resolve({
                success: true,
                title: "Resolved title",
              });
            }
            return Promise.resolve({});
          }),
        },
        on: jest.fn(),
      };

      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));

      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].title).toBe("Resolved title");

      const raw = localStorage.getItem("downloadQueue");
      const parsed = JSON.parse(raw || "[]");
      expect(parsed[0].title).toBe("Resolved title");
    });
  });
});

describe("downloadManager intent warmup", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  const mockDownloadManagerDeps = () => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueClearButton: document.getElementById("queue-clear-button"),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => {}),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
  };

  it("warms full video info on download button intent and throttles repeats", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDownloadManagerDeps();
      window.electron.ipcRenderer.invoke.mockResolvedValue({
        success: true,
        title: "Intent title",
        formats: [{ format_id: "18" }],
      });
      const { initDownloadButton } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      const downloadButton = document.getElementById("download-button");
      urlInput.value = "https://example.com/intent";

      initDownloadButton();
      downloadButton.dispatchEvent(new Event("pointerenter"));
      downloadButton.dispatchEvent(new Event("focus"));
      await Promise.resolve();

      expect(window.electron.ipcRenderer.invoke).toHaveBeenCalledTimes(1);
      expect(window.electron.ipcRenderer.invoke).toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/intent",
      );
    });
  });

  it("does not warm video info when download button is disabled", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDownloadManagerDeps();
      const { initDownloadButton } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      const downloadButton = document.getElementById("download-button");
      urlInput.value = "https://example.com/disabled";
      downloadButton.disabled = true;

      initDownloadButton();
      downloadButton.dispatchEvent(new Event("pointerenter"));
      downloadButton.dispatchEvent(new Event("focus"));
      await Promise.resolve();

      expect(window.electron.ipcRenderer.invoke).not.toHaveBeenCalled();
    });
  });
});

describe("downloadManager queue format readiness", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn().mockResolvedValue({
        fileName: "Queued",
        filePath: "/tmp/queued.mp4",
        quality: "Source",
        actualQuality: "Source",
        sourceUrl: "https://example.com/queued",
      }),
      ipcRenderer: { invoke: jest.fn().mockResolvedValue({ success: true }) },
      on: jest.fn(),
    };
  });

  it("warms full formats before starting a queued task", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const { initiateDownload } = require("../downloadManager");
      const quality = {
        type: "pair",
        label: "1080p + audio",
        videoFormatId: "137",
        audioFormatId: "140",
      };

      await initiateDownload("https://example.com/queued", quality, {
        fromQueue: true,
      });

      expect(window.electron.ipcRenderer.invoke).toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/queued",
      );
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/queued",
        quality,
        expect.any(String),
      );
    });
  });

  it("does not warm full formats for simple queued preset labels", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      const { initiateDownload } = require("../downloadManager");

      await initiateDownload("https://example.com/queued", "Source", {
        fromQueue: true,
      });

      expect(window.electron.ipcRenderer.invoke).not.toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/queued",
      );
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/queued",
        "Source",
        expect.any(String),
      );
    });
  });
});

describe("downloadManager enqueueOnly behavior", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  it("adds to queue without starting download when enqueueOnly is true", async () => {
    jest.isolateModules(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
        updateDownloadCount: jest.fn(async () => {}),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const {
        resolveDownloaderSelection,
      } = require("../downloaderSelectionCard");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      expect(resolveDownloaderSelection).toHaveBeenCalledWith(
        "https://example.com/a",
      );
      expect(pendingJobs(state)).toHaveLength(1);
      expect(state.isDownloading).toBe(false);
    });
  });

  it("resolves unified metadata before adding a URL to the queue", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
        updateDownloadCount: jest.fn(async () => {}),
      }));
      jest.doMock("../downloadQualityModal", () => ({
        openDownloadQualityModal: jest.fn().mockResolvedValue("Source"),
      }));
      window.electron.invoke.mockImplementation((channel) => {
        if (channel === "load-history") return Promise.resolve([]);
        if (channel === "check-file-exists") return Promise.resolve(false);
        return Promise.resolve({ success: true });
      });
      window.electron.ipcRenderer.invoke.mockResolvedValue({
        success: true,
        title: "Queued title",
        thumbnail: "https://example.com/thumb.jpg",
        formats: [],
      });
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/no-formats";

      await handleDownloadButtonClick({ enqueueOnly: true });
      await Promise.resolve();

      expect(window.electron.ipcRenderer.invoke).toHaveBeenCalledWith(
        "get-video-preview",
        "https://example.com/no-formats",
        expect.objectContaining({ background: true }),
      );
      expect(window.electron.ipcRenderer.invoke).not.toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/no-formats",
      );
      expect(window.electron.invoke).not.toHaveBeenCalledWith(
        "download-video",
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  it("does not enqueue URL that already exists in history when the file is still on disk", async () => {
    await jest.isolateModulesAsync(async () => {
      window.electron.invoke.mockImplementation(async (channel, filePath) => {
        if (channel === "check-file-exists" && filePath === "/tmp/a.mp4") {
          return true;
        }
        return null;
      });
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => [
          { sourceUrl: "https://example.com/a", filePath: "/tmp/a.mp4" },
        ]),
      }));
      jest.doMock("../downloadQualityModal", () => ({
        openDownloadQualityModal: jest.fn().mockResolvedValue("Source"),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      expect(pendingJobs(state)).toHaveLength(0);
      expect(state.isDownloading).toBe(false);
      expect(urlInput.value).toBe("https://example.com/a");
    });
  });

  it("allows enqueue when URL exists in history but the downloaded file was removed", async () => {
    await jest.isolateModulesAsync(async () => {
      window.electron.invoke.mockImplementation(async (channel) => {
        if (channel === "history:inspect-files") {
          return {
            success: true,
            files: [{ filePath: "/tmp/a.mp4", exists: false, sizeBytes: null }],
          };
        }
        return null;
      });
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => [
          { sourceUrl: "https://example.com/a", filePath: "/tmp/a.mp4" },
        ]),
      }));
      jest.doMock("../downloadQualityModal", () => ({
        openDownloadQualityModal: jest.fn().mockResolvedValue("Source"),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].url).toBe("https://example.com/a");
      expect(state.isDownloading).toBe(false);
    });
  });

  it("uses the unified card media payload without opening the advanced modal", async () => {
    await jest.isolateModulesAsync(async () => {
      const compactPayload = {
        type: "pair",
        label: "1080p + audio",
        videoFormatId: "137",
        audioFormatId: "140",
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload: compactPayload,
          subtitlePayloads: [],
          summary: { text: "MP4 • H.264 + AAC" },
        }),
      }));
      window.electron.invoke.mockResolvedValue({
        fileName: "Video",
        filePath: "/tmp/video.mkv",
        quality: compactPayload,
        actualQuality: "1080p",
        sourceUrl: "https://example.com/compact",
      });

      const { handleDownloadButtonClick } = require("../downloadManager");
      const {
        resolveDownloaderSelection,
      } = require("../downloaderSelectionCard");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/compact";

      await handleDownloadButtonClick();

      expect(resolveDownloaderSelection).toHaveBeenCalledWith(
        "https://example.com/compact",
      );
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/compact",
        compactPayload,
        expect.any(String),
      );
    });
  });

  it("does not start a download when unified selection is unavailable", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue(null),
      }));

      const { handleDownloadButtonClick } = require("../downloadManager");
      const {
        resolveDownloaderSelection,
      } = require("../downloaderSelectionCard");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/auto";

      await handleDownloadButtonClick();

      expect(resolveDownloaderSelection).toHaveBeenCalledWith(
        "https://example.com/auto",
      );
      expect(window.electron.invoke).not.toHaveBeenCalledWith(
        "download-video",
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  it("adds media and subtitle companion as independent pending jobs", async () => {
    await jest.isolateModulesAsync(async () => {
      const mediaPayload = { type: "pair", label: "1080p + audio" };
      const subtitlePayload = {
        type: "subtitle-only",
        downloadKind: "subtitle",
        label: "RU subtitles",
        subtitleLang: "ru",
      };
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload,
          subtitlePayloads: [subtitlePayload],
          summary: { text: "MP4 · H.264 + AAC" },
        }),
      }));

      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      document.getElementById("url").value = "https://example.com/companions";

      await handleDownloadButtonClick({ enqueueOnly: true });

      expect(pendingJobs(state)).toHaveLength(2);
      expect(pendingJobs(state).map((job) => job.quality)).toEqual([
        mediaPayload,
        subtitlePayload,
      ]);
    });
  });

  it("applies one media payload to a reviewed batch without subtitle companions", async () => {
    await jest.isolateModulesAsync(async () => {
      const mediaPayload = { type: "pair", label: "1080p + audio" };
      const subtitlePayload = {
        type: "subtitle-only",
        downloadKind: "subtitle",
        label: "RU subtitles",
        subtitleLang: "ru",
      };
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload,
          subtitlePayloads: [subtitlePayload],
          summary: { text: "MP4 · H.264 + AAC" },
        }),
      }));

      const { state } = require("../state");
      const { submitBatchUrls } = require("../downloadManager");
      await submitBatchUrls(
        ["https://example.com/a", "https://example.com/b"],
        { enqueueOnly: true },
      );

      expect(pendingJobs(state)).toHaveLength(2);
      expect(pendingJobs(state).map((job) => job.quality)).toEqual([
        {
          type: "profile-intent",
          profileMode: "video-audio",
          targetHeight: 1080,
          audioOutput: "source",
          downloadKind: "video",
          label: "1080p + audio",
        },
        {
          type: "profile-intent",
          profileMode: "video-audio",
          targetHeight: 1080,
          audioOutput: "source",
          downloadKind: "video",
          label: "1080p + audio",
        },
      ]);
    });
  });

  it("queues per-item media overrides and subtitle companions", async () => {
    await jest.isolateModulesAsync(async () => {
      const mediaPayload = { type: "pair", label: "1080p + audio" };
      const subtitlePayload = {
        type: "subtitle-only",
        downloadKind: "subtitle",
        label: "RU subtitles",
        subtitleLang: "ru",
      };
      const customMedia = {
        type: "video-only",
        downloadKind: "video",
        label: "720p without audio",
        videoFormatId: "v720",
        resolution: "720p",
      };
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload,
          subtitlePayloads: [],
          summary: { text: "MP4 · H.264 + AAC" },
        }),
      }));

      const { state } = require("../state");
      const { submitBatchUrls } = require("../downloadManager");
      await submitBatchUrls(
        ["https://example.com/a", "https://example.com/b"],
        { enqueueOnly: true },
        {},
        [
          { url: "https://example.com/a", mediaPayload: customMedia },
          {
            url: "https://example.com/b",
            subtitlePayloads: [subtitlePayload],
          },
        ],
      );

      expect(pendingJobs(state)).toHaveLength(3);
      expect(pendingJobs(state).map((job) => [job.url, job.quality])).toEqual([
        ["https://example.com/a", customMedia],
        [
          "https://example.com/b",
          expect.objectContaining({
            type: "profile-intent",
            targetHeight: 1080,
          }),
        ],
        ["https://example.com/b", subtitlePayload],
      ]);
    });
  });

  it("starts reviewed batch jobs in free slots and leaves the rest pending", async () => {
    await jest.isolateModulesAsync(async () => {
      const never = new Promise(() => {});
      window.electron.invoke.mockImplementation((channel) =>
        channel === "download-video" ? never : Promise.resolve(null),
      );
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));

      const { state } = require("../state");
      const { submitBatchUrls } = require("../downloadManager");
      state.maxParallelDownloads = 2;

      const result = await submitBatchUrls([
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/c",
      ]);

      expect(result.added).toBe(3);
      expect(activeJobs(state)).toHaveLength(2);
      expect(pendingJobs(state)).toHaveLength(1);
      expect(
        window.electron.invoke.mock.calls.filter(
          ([channel]) => channel === "download-video",
        ),
      ).toHaveLength(2);
    });
  });

  it("keeps reviewed batch jobs pending when the pool is saturated", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));

      const { state } = require("../state");
      const { submitBatchUrls } = require("../downloadManager");
      state.maxParallelDownloads = 2;
      setActiveJobs(state, [
        {
          jobId: "active-a",
          url: "https://example.com/active-a",
          quality: "Source",
        },
        {
          jobId: "active-b",
          url: "https://example.com/active-b",
          quality: "Source",
        },
      ]);

      const result = await submitBatchUrls([
        "https://example.com/a",
        "https://example.com/b",
      ]);

      expect(result.added).toBe(2);
      expect(activeJobs(state)).toHaveLength(2);
      expect(pendingJobs(state)).toHaveLength(2);
      expect(window.electron.invoke).not.toHaveBeenCalledWith(
        "download-video",
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  it("allows a subtitle-only unified selection", async () => {
    await jest.isolateModulesAsync(async () => {
      const subtitlePayload = {
        type: "subtitle-only",
        downloadKind: "subtitle",
        label: "EN subtitles",
        subtitleLang: "en",
      };
      jest.doMock("../history", () => ({ getHistoryData: jest.fn(() => []) }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload: null,
          subtitlePayloads: [subtitlePayload],
          summary: { text: "Subtitles · EN" },
        }),
      }));

      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      document.getElementById("url").value = "https://example.com/subtitles";

      await handleDownloadButtonClick({ enqueueOnly: true });

      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].quality).toEqual(subtitlePayload);
    });
  });

  it("allows enqueue when URL exists in history but requested mode differs", async () => {
    jest.isolateModules(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => [
          { sourceUrl: "https://example.com/a", quality: "Source" },
        ]),
      }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload: { type: "audio-only", label: "Audio" },
          subtitlePayloads: [],
          summary: { text: "Audio" },
        }),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].quality.type).toBe("audio-only");
    });
  });
});

describe("downloadManager job summary", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  it("shows current active job stage and progress in summary", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");

      setActiveJobs(state, [
        {
          jobId: "job-1",
          title: "Demo video",
          url: "https://example.com/demo",
          quality: "Source",
          progress: 42,
          stage: "download",
        },
      ]);
      setPendingJobs(state, []);
      setFailedJobs(state, []);
      setCompletedJobs(state, []);

      updateQueueDisplay();

      expect(
        document
          .getElementById("downloader-job-summary")
          .classList.contains("hidden"),
      ).toBe(false);
      expect(
        document.getElementById("downloader-job-summary-title").textContent,
      ).toBe("Demo video");
      expect(
        document.getElementById("downloader-job-summary-meta").textContent,
      ).toContain("42%");
    });
  });

  it("renders stage, eta and audio badge for active queue items", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-03-08T12:00:00Z"));
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");

      setActiveJobs(state, [
        {
          jobId: "job-2",
          title: "Audio demo",
          url: "https://example.com/audio",
          quality: { type: "audio-only", label: "Audio" },
          type: "audio",
          progress: 50,
          stage: "download",
          createdAt: Date.now() - 10000,
        },
      ]);
      setPendingJobs(state, []);
      setFailedJobs(state, []);
      setCompletedJobs(state, []);

      updateQueueDisplay();

      const queueText = document.getElementById("queue-list").textContent || "";
      expect(queueText).toContain("Скачивание данных");
      expect(queueText).toContain("ETA");
      expect(queueText).toContain("Аудио");
    });
    jest.useRealTimers();
  });

  it("renders explicit reason and retry state chips for failed jobs", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");

      setFailedJobs(state, [
        {
          jobId: "fail-1",
          title: "Restricted video",
          url: "https://example.com/private",
          quality: "Source",
          errorCode: "AUTH_REQUIRED",
          retryable: false,
        },
      ]);

      updateQueueDisplay();

      const queueText = document.getElementById("queue-list").textContent || "";
      expect(queueText).toContain("Нужна авторизация");
      expect(queueText).toContain("Нужен ручной шаг");
    });
  });

  it("shows retry-all bulk action when failed jobs exist", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");

      setFailedJobs(state, [
        {
          jobId: "fail-2",
          title: "Retry all",
          url: "https://example.com/fail",
          quality: "Source",
          errorCode: "NETWORK_TIMEOUT",
          retryable: true,
        },
      ]);

      updateQueueDisplay();

      expect(
        document
          .getElementById("queue-retry-failed-button")
          .classList.contains("hidden"),
      ).toBe(false);
    });
  });
});

describe("downloadManager queue smart logic", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  const mockQueueReorderDependencies = () => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../i18n", () => ({
      getLanguage: jest.fn(() => "en"),
      t: jest.fn((key, params = {}) => {
        if (key === "queue.limit.near") return `Slots left: ${params.count}`;
        if (key === "queue.limit.full") return "Queue limit reached";
        return key;
      }),
    }));
    jest.doMock("../toast", () => ({
      showToast: jest.fn(),
      notify: jest.fn(),
    }));
  };

  it("retry all repeats only retryable failed jobs", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setFailedJobs(state, [
        {
          jobId: "f1",
          title: "Retryable",
          url: "https://example.com/a",
          quality: "Source",
          retryable: true,
          errorCode: "NETWORK_TIMEOUT",
        },
        {
          jobId: "f2",
          title: "Manual",
          url: "https://example.com/b",
          quality: "Source",
          retryable: false,
          errorCode: "AUTH_REQUIRED",
        },
      ]);

      initDownloadButton();
      updateQueueDisplay();
      document.getElementById("queue-retry-failed-button").click();

      expect(activeJobs(state)).toHaveLength(1);
      expect(activeJobs(state)[0].url).toBe("https://example.com/a");
      expect(failedJobs(state)).toHaveLength(1);
      expect(failedJobs(state)[0].url).toBe("https://example.com/b");
    });
  });

  it("does not render legacy completed jobs in the queue", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
        addNewEntryToHistory: jest.fn(),
        updateDownloadCount: jest.fn(),
      }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setCompletedJobs(state, [
        {
          jobId: "d1",
          title: "Done",
          url: "https://example.com/done",
          quality: "Source",
        },
      ]);

      initDownloadButton();
      updateQueueDisplay();
      expect(document.querySelector("[data-queue-remove-done]")).toBeNull();
      expect(document.getElementById("queue-list").textContent).not.toContain(
        "Done",
      );
    });
  });

  it("allows same URL with different quality labels in queue", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest
          .fn()
          .mockResolvedValueOnce({
            mediaPayload: "Source",
            subtitlePayloads: [],
            summary: { text: "Source" },
          })
          .mockResolvedValueOnce({
            mediaPayload: { type: "audio-only", label: "Audio" },
            subtitlePayloads: [],
            summary: { text: "Audio" },
          }),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");

      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });

      expect(pendingJobs(state)).toHaveLength(2);
      expect(pendingJobs(state)[0].quality).toBe("Source");
      expect(pendingJobs(state)[1].quality.type).toBe("audio-only");
    });
  });

  it("blocks duplicate queue item with same URL and same quality", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../downloaderSelectionCard", () => ({
        resolveDownloaderSelection: jest.fn().mockResolvedValue({
          mediaPayload: "Source",
          subtitlePayloads: [],
          summary: { text: "Source" },
        }),
      }));
      const { state } = require("../state");
      const { handleDownloadButtonClick } = require("../downloadManager");
      const urlInput = document.getElementById("url");

      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });
      urlInput.value = "https://example.com/a";
      await handleDownloadButtonClick({ enqueueOnly: true });

      expect(pendingJobs(state)).toHaveLength(1);
    });
  });

  it("supports moving queue item up/down from queue controls", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key, params = {}) => {
          if (key === "queue.limit.near") return `Slots left: ${params.count}`;
          if (key === "queue.limit.full") return "Queue limit reached";
          return key;
        }),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
        { url: "https://example.com/b", quality: "Source" },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      const firstHandle = document.querySelector(
        '.queue-item[data-queue-pending-index="0"] [data-queue-drag-handle]',
      );
      const pendingRow = document.querySelector("#queue-list li");
      expect(pendingRow?.querySelector(".queue-quality-chip")).toBeTruthy();
      firstHandle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      expect(pendingJobs(state)[0].url).toBe("https://example.com/b");

      const secondHandle = document.querySelector(
        '.queue-item[data-queue-pending-index="1"] [data-queue-drag-handle]',
      );
      secondHandle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
      );
      expect(pendingJobs(state)[0].url).toBe("https://example.com/a");
    });
  });

  it("supports dragging pending queue items by the grip handle", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key, params = {}) => {
          if (key === "queue.limit.near") return `Slots left: ${params.count}`;
          if (key === "queue.limit.full") return "Queue limit reached";
          return key;
        }),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
        { url: "https://example.com/b", quality: "Source" },
        { url: "https://example.com/c", quality: "Source" },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      const dataTransfer = {
        effectAllowed: "",
        dropEffect: "",
        setData: jest.fn(),
      };
      const dragStart = new Event("dragstart", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(dragStart, "dataTransfer", {
        value: dataTransfer,
      });
      document
        .querySelector(
          '.queue-item[data-queue-pending-index="2"] [data-queue-drag-handle]',
        )
        .dispatchEvent(dragStart);

      const firstRow = document.querySelector(
        '.queue-item[data-queue-pending-index="0"]',
      );
      firstRow.getBoundingClientRect = jest.fn(() => ({
        top: 100,
        left: 0,
        width: 500,
        height: 40,
        right: 500,
        bottom: 140,
      }));

      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(drop, "dataTransfer", { value: dataTransfer });
      Object.defineProperty(drop, "clientY", { value: 104 });
      firstRow.dispatchEvent(drop);

      expect(pendingJobs(state).map((item) => item.url)).toEqual([
        "https://example.com/c",
        "https://example.com/a",
        "https://example.com/b",
      ]);
      expect(dataTransfer.setData).toHaveBeenCalledWith(
        "text/plain",
        expect.stringContaining("https://example.com/c"),
      );
    });
  });

  it.each([
    {
      key: "ArrowUp",
      startIndex: 1,
      expectedUrls: [
        "https://example.com/b",
        "https://example.com/a",
        "https://example.com/c",
      ],
      expectedIndex: 0,
    },
    {
      key: "ArrowDown",
      startIndex: 1,
      expectedUrls: [
        "https://example.com/a",
        "https://example.com/c",
        "https://example.com/b",
      ],
      expectedIndex: 2,
    },
  ])(
    "moves a pending item with $key on its drag handle and keeps handle focus",
    ({ key, startIndex, expectedUrls, expectedIndex }) => {
      jest.isolateModules(() => {
        mockQueueReorderDependencies();
        const { state } = require("../state");
        const {
          initDownloadButton,
          updateQueueDisplay,
        } = require("../downloadManager");

        setPendingJobs(state, [
          { url: "https://example.com/a", quality: "Source" },
          { url: "https://example.com/b", quality: "Source" },
          { url: "https://example.com/c", quality: "Source" },
        ]);
        initDownloadButton();
        updateQueueDisplay();

        const handle = document.querySelector(
          `.queue-item[data-queue-pending-index="${startIndex}"] [data-queue-drag-handle]`,
        );
        handle.focus();
        handle.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );

        expect(pendingJobs(state).map((item) => item.url)).toEqual(
          expectedUrls,
        );
        expect(
          JSON.parse(localStorage.getItem("downloadQueue")).map(
            (item) => item.url,
          ),
        ).toEqual(expectedUrls);
        expect(document.activeElement).toBe(
          document.querySelector(
            `.queue-item[data-queue-pending-index="${expectedIndex}"] [data-queue-drag-handle]`,
          ),
        );
      });
    },
  );

  it.each([
    {
      key: "ArrowUp",
      startIndex: 1,
      expectedUrls: [
        "https://example.com/b",
        "https://example.com/a",
        "https://example.com/c",
      ],
      expectedIndex: 0,
    },
    {
      key: "ArrowDown",
      startIndex: 1,
      expectedUrls: [
        "https://example.com/a",
        "https://example.com/c",
        "https://example.com/b",
      ],
      expectedIndex: 2,
    },
  ])(
    "moves a pending item with Alt+$key on its row and keeps row focus",
    ({ key, startIndex, expectedUrls, expectedIndex }) => {
      jest.isolateModules(() => {
        mockQueueReorderDependencies();
        const { state } = require("../state");
        const {
          initDownloadButton,
          updateQueueDisplay,
        } = require("../downloadManager");

        setPendingJobs(state, [
          { url: "https://example.com/a", quality: "Source" },
          { url: "https://example.com/b", quality: "Source" },
          { url: "https://example.com/c", quality: "Source" },
        ]);
        initDownloadButton();
        updateQueueDisplay();

        const row = document.querySelector(
          `.queue-item[data-queue-pending-index="${startIndex}"]`,
        );
        row.focus();
        row.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            altKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );

        expect(pendingJobs(state).map((item) => item.url)).toEqual(
          expectedUrls,
        );
        expect(
          JSON.parse(localStorage.getItem("downloadQueue")).map(
            (item) => item.url,
          ),
        ).toEqual(expectedUrls);
        expect(document.activeElement).toBe(
          document.querySelector(
            `.queue-item[data-queue-pending-index="${expectedIndex}"]`,
          ),
        );
      });
    },
  );

  it.each([
    {
      selector:
        '.queue-item[data-queue-pending-index="0"] [data-queue-drag-handle]',
      key: "ArrowUp",
    },
    {
      selector:
        '.queue-item[data-queue-pending-index="2"] [data-queue-drag-handle]',
      key: "ArrowDown",
    },
    {
      selector: '.queue-item[data-queue-pending-index="0"]',
      key: "ArrowUp",
      altKey: true,
    },
    {
      selector: '.queue-item[data-queue-pending-index="2"]',
      key: "ArrowDown",
      altKey: true,
    },
  ])(
    "does not reorder beyond pending queue boundaries for $key",
    ({ selector, key, altKey = false }) => {
      jest.isolateModules(() => {
        mockQueueReorderDependencies();
        const { state } = require("../state");
        const {
          initDownloadButton,
          updateQueueDisplay,
        } = require("../downloadManager");
        const initialQueue = [
          { url: "https://example.com/a", quality: "Source" },
          { url: "https://example.com/b", quality: "Source" },
          { url: "https://example.com/c", quality: "Source" },
        ];

        setPendingJobs(
          state,
          initialQueue.map((item) => ({ ...item })),
        );
        initDownloadButton();
        updateQueueDisplay();
        localStorage.removeItem("downloadQueue");

        const target = document.querySelector(selector);
        target.focus();
        target.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            altKey,
            bubbles: true,
            cancelable: true,
          }),
        );

        expect(pendingJobs(state).map((item) => item.url)).toEqual(
          initialQueue.map((item) => item.url),
        );
        expect(localStorage.getItem("downloadQueue")).toBeNull();
        expect(document.activeElement).toBe(target);
      });
    },
  );

  it("removes the intended pending job when state changes before click", () => {
    jest.isolateModules(() => {
      mockQueueReorderDependencies();
      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setPendingJobs(state, [
        {
          jobId: "pending-a",
          url: "https://example.com/a",
          quality: "Source",
        },
        {
          jobId: "pending-b",
          url: "https://example.com/b",
          quality: "Source",
        },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      const menuButton = document.querySelector(
        '[data-queue-action="menu"][data-job-id="pending-b"]',
      );
      expect(menuButton).toBeTruthy();
      expect(menuButton.hasAttribute("data-index")).toBe(false);
      menuButton.click();
      const removeButton = document.querySelector(
        '[data-queue-menu-action="remove"]',
      );

      state.downloadJobs.unshift({
        id: "pending-inserted",
        jobId: "pending-inserted",
        url: "https://example.com/inserted",
        quality: "Source",
        signature: "pending-inserted",
        status: "pending",
      });
      removeButton.click();

      expect(state.downloadJobs.some((job) => job.jobId === "pending-b")).toBe(
        false,
      );
      expect(
        state.downloadJobs.some((job) => job.jobId === "pending-inserted"),
      ).toBe(true);
    });
  });

  it("renders 200 queued items when queue reaches max size", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key, params = {}) => {
          if (key === "queue.limit.near") return `Slots left: ${params.count}`;
          if (key === "queue.limit.full") return "Queue limit reached";
          return key;
        }),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      setPendingJobs(
        state,
        Array.from({ length: 200 }, (_, idx) => ({
          url: `https://example.com/${idx}`,
          quality: "Source",
        })),
      );
      updateQueueDisplay();

      const queueItems = document.querySelectorAll("#queue-list li");
      expect(queueItems).toHaveLength(200);
    });
  });

  it("renders active downloads with status chip and separate active counter", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key, vars = {}) => {
          if (key === "queue.pill.active") return `${vars.count || 0} активно`;
          if (key === "queue.status.downloading") return "Загрузка";
          if (key === "queue.pill.pending")
            return `${vars.count || 0} в очереди`;
          if (key === "queue.quality.label") return "Качество";
          if (key === "queue.limit.near")
            return `Осталось мест: ${vars.count || 0}`;
          if (key === "queue.limit.full") return "Лимит очереди достигнут";
          return key;
        }),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      setActiveJobs(state, [
        { jobId: "job-a", url: "https://example.com/a", quality: "Source" },
      ]);
      setPendingJobs(state, [
        { url: "https://example.com/b", quality: "Source" },
      ]);
      updateQueueDisplay();

      const activeSection = document.querySelector(
        '[data-queue-section="active"]',
      );
      expect(activeSection?.querySelector("h4")?.textContent).toBe(
        "queue.section.active",
      );
      expect(
        activeSection?.querySelector(".queue-section__header span")
          ?.textContent,
      ).toBe("1");
      const activeRow = document.querySelector("#queue-list li");
      expect(activeRow).toBeTruthy();
      expect(activeRow?.querySelector(".queue-quality-chip")).toBeTruthy();
      expect(activeRow?.querySelector('[role="progressbar"]')).toBeTruthy();
      expect(activeRow?.getAttribute("role")).toBe("listitem");
      expect(activeRow?.querySelector("[data-queue-remove]")).toBeNull();
    });
  });

  it("renders queue list with list/listitem roles and pending aria label", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key, vars = {}) => {
          if (key === "queue.pill.pending")
            return `${vars.count || 0} в очереди`;
          if (key === "queue.status.pending") return "В очереди";
          if (key === "queue.quality.label") return "Качество";
          if (key === "queue.links.many") return "ссылок";
          if (key === "queue.links.one") return "ссылка";
          if (key === "queue.links.few") return "ссылки";
          if (key === "queue.limit.near")
            return `Осталось мест: ${vars.count || 0}`;
          if (key === "queue.limit.full") return "Лимит очереди достигнут";
          return key;
        }),
      }));

      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
      ]);
      updateQueueDisplay();

      const queueList = document.getElementById("queue-list");
      const pendingRow = queueList.querySelector("li");
      expect(queueList.getAttribute("role")).toBe("list");
      expect(queueList.querySelector("ul")?.getAttribute("role")).toBe("list");
      expect(pendingRow?.getAttribute("role")).toBe("listitem");
      expect(
        pendingRow?.querySelector(".queue-status-chip")?.textContent || "",
      ).toContain("В очереди");
    });
  });

  it("renders failed items and retries failed task by action button", async () => {
    await jest.isolateModulesAsync(async () => {
      window.electron = {
        invoke: jest.fn(async (channel, url) => {
          if (channel === "download-video") {
            return {
              fileName: "file.mp4",
              filePath: "/tmp/file.mp4",
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            };
          }
          if (channel === "cache-history-preview") return { success: false };
          return {};
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key, params = {}) => {
          if (key === "queue.status.downloading") return "Загрузка";
          if (key === "queue.status.error") return "Ошибка";
          if (key === "queue.reason.authRequired") return "Нужна авторизация";
          if (key === "queue.retryState.needsAction") return "Нужен ручной шаг";
          if (key === "queue.pill.pending")
            return `${params.count || 0} в очереди`;
          if (key === "queue.pill.active")
            return `${params.count || 0} активно`;
          if (key === "queue.item.retrying")
            return "Повторная загрузка запущена.";
          if (key === "queue.retryFailed.toast")
            return `Повтор: ${params.count || 0} задач`;
          if (key === "queue.limit.near")
            return `Осталось мест: ${params.count || 0}`;
          if (key === "queue.limit.full") return "Лимит очереди достигнут";
          return key;
        }),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      setFailedJobs(state, [
        { url: "https://example.com/failed", quality: "Source" },
      ]);

      initDownloadButton();
      updateQueueDisplay();

      const failedRow = document.querySelector("#queue-list li");
      expect(failedRow).toBeTruthy();
      expect(failedRow?.querySelector(".queue-quality-chip")).toBeTruthy();
      expect(
        failedRow?.querySelector(
          ".queue-item-actions [data-queue-remove-failed]",
        ),
      ).toBeTruthy();
      const retryBtn = failedRow.querySelector("[data-queue-retry-failed]");
      retryBtn.click();
      await Promise.resolve();

      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/failed",
        "Source",
        expect.stringMatching(/^job-/),
      );
    });
  });

  it("disables individual retry for non-retryable failed jobs", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      window.electron = {
        invoke: jest.fn(async (channel, url) => {
          if (channel === "download-video") {
            return {
              fileName: "private.mp4",
              filePath: "/tmp/private.mp4",
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            };
          }
          if (channel === "cache-history-preview") return { success: false };
          return {};
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key) => {
          const dict = {
            "queue.status.error": "Ошибка",
            "queue.reason.authRequired": "Нужна авторизация",
            "queue.retryState.needsAction": "Нужен ручной шаг",
            "queue.item.retry.disabled.title":
              "Для этой ошибки нужен ручной шаг",
            "downloader.jobSummary.badgeError": "Ошибка",
            "queue.pill.active": "0 активно",
          };
          return dict[key] || key;
        }),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      state.downloadJobs = [
        {
          jobId: "failed-1",
          url: "https://example.com/private",
          title: "Private video",
          quality: "Source",
          signature: "failed-1",
          status: "failed",
          errorCode: "AUTH_REQUIRED",
          retryable: false,
        },
      ];

      initDownloadButton();
      updateQueueDisplay();

      const retryBtn = document.querySelector("[data-queue-retry-failed]");
      expect(retryBtn).toBeTruthy();
      expect(retryBtn.disabled).toBe(true);
      expect(retryBtn.getAttribute("title")).toBe("Нужен ручной шаг");
      expect(
        document.getElementById("downloader-job-summary-title").textContent,
      ).toBe("Private video");
      expect(
        document.getElementById("downloader-job-summary-meta").textContent,
      ).toContain("Нужна авторизация");
      retryBtn.click();
      await Promise.resolve();
      expect(window.electron.invoke).not.toHaveBeenCalledWith(
        "download-video",
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
      expect(failedJobs(state)).toHaveLength(1);
    });
  });

  it("toggles queue list visibility and persists collapsed state", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      const queueList = document.getElementById("queue-list");
      const toggleBtn = document.getElementById("queue-toggle-button");
      expect(queueList.classList.contains("hidden")).toBe(false);

      toggleBtn.click();
      expect(queueList.classList.contains("hidden")).toBe(true);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(localStorage.getItem("downloadQueueCollapsed")).toBe("1");

      jest.resetModules();
      buildDom();
      window.electron = {
        invoke: jest.fn(),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      jest.isolateModules(() => {
        jest.doMock("../domElements", () => ({
          urlInput: document.getElementById("url"),
          downloadButton: document.getElementById("download-button"),
          enqueueButton: document.getElementById("enqueue-button"),
          downloadCancelButton: document.getElementById("download-cancel"),
          buttonText: document.querySelector(".button-text"),
          progressBarContainer: document.getElementById(
            "progress-bar-container",
          ),
          progressBar: document.getElementById("progress-bar"),
          openLastVideoButton: document.getElementById("open-last-video"),
          queueStartButton: document.getElementById("queue-start-button"),
          queuePauseButton: document.getElementById("queue-pause-button"),
          queueToggleButton: document.getElementById("queue-toggle-button"),
          queueClearButton: document.getElementById("queue-clear-button"),
          historyContainer: null,
        }));
        jest.doMock("../history", () => ({
          getHistoryData: jest.fn(() => []),
        }));
        const { state } = require("../state");
        const {
          initDownloadButton,
          updateQueueDisplay,
        } = require("../downloadManager");
        setPendingJobs(state, [
          { url: "https://example.com/a", quality: "Source" },
        ]);
        initDownloadButton();
        updateQueueDisplay();
        expect(
          document.getElementById("queue-list").classList.contains("hidden"),
        ).toBe(true);
      });
    });
  });

  it("removes collapsed key when queue is expanded back", () => {
    jest.isolateModules(() => {
      localStorage.setItem("downloadQueueCollapsed", "1");
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      const toggleBtn = document.getElementById("queue-toggle-button");
      toggleBtn.click();
      expect(localStorage.getItem("downloadQueueCollapsed")).toBeNull();
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
      expect(
        document.getElementById("queue-list").classList.contains("hidden"),
      ).toBe(false);
    });
  });

  it("disables pause only when queue has no active and no pending items", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      const pauseBtn = document.getElementById("queue-pause-button");

      state.downloadJobs = [];
      setActiveJobs(state, []);
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
      ]);
      updateQueueDisplay();
      expect(pauseBtn.disabled).toBe(false);
      expect(pauseBtn.getAttribute("aria-pressed")).toBe("false");
      expect(pauseBtn.querySelector("[data-i18n]").textContent).toBe(
        "queue.pause.short",
      );

      state.downloadJobs = [];
      setActiveJobs(state, [
        { jobId: "job-1", url: "https://example.com/a", quality: "Source" },
      ]);
      updateQueueDisplay();
      expect(pauseBtn.disabled).toBe(false);

      state.downloadJobs = [];
      setActiveJobs(state, []);
      setPendingJobs(state, []);
      updateQueueDisplay();
      expect(pauseBtn.disabled).toBe(true);
    });
  });

  it("keeps start-all available while there is capacity and pending work", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      const startBtn = document.getElementById("queue-start-button");

      state.downloadJobs = [];
      setActiveJobs(state, []);
      setPendingJobs(state, [
        { url: "https://example.com/pending", quality: "Source" },
      ]);
      updateQueueDisplay();
      expect(startBtn.disabled).toBe(false);

      state.downloadJobs = [];
      setActiveJobs(state, [
        {
          jobId: "job-1",
          url: "https://example.com/active",
          quality: "Source",
        },
      ]);
      setPendingJobs(state, [
        { url: "https://example.com/pending", quality: "Source" },
      ]);
      updateQueueDisplay();
      expect(startBtn.disabled).toBe(false);
    });
  });

  it("pause suppresses auto-pump without stopping active jobs and resume continues the queue", async () => {
    await jest.isolateModulesAsync(async () => {
      let resolvePendingDownload;
      const pendingDownload = new Promise((resolve) => {
        resolvePendingDownload = resolve;
      });
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      const pauseBtn = document.getElementById("queue-pause-button");

      window.electron.invoke = jest.fn((channel, url) => {
        if (
          channel === "download-video" &&
          url === "https://example.com/pending"
        ) {
          return pendingDownload;
        }
        return Promise.resolve(null);
      });

      state.maxParallelDownloads = 2;
      setPendingJobs(state, [
        { url: "https://example.com/pending", quality: "Source" },
      ]);
      setActiveJobs(state, [
        {
          jobId: "job-1",
          url: "https://example.com/active",
          quality: "Source",
          progress: 35,
        },
      ]);
      state.suppressAutoPump = false;
      initDownloadButton();
      updateQueueDisplay();

      pauseBtn.click();
      await Promise.resolve();

      expect(window.electron.invoke).not.toHaveBeenCalledWith("stop-download");
      expect(state.suppressAutoPump).toBe(true);
      expect(activeJobs(state)).toHaveLength(1);
      expect(activeJobs(state)[0].url).toBe("https://example.com/active");
      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].url).toBe("https://example.com/pending");
      expect(localStorage.getItem("downloadQueuePaused")).toBe("1");

      pauseBtn.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(state.suppressAutoPump).toBe(false);
      expect(localStorage.getItem("downloadQueuePaused")).toBeNull();
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/pending",
        "Source",
        expect.stringMatching(/^job-/),
      );
      expect(activeJobs(state)).toHaveLength(2);
      expect(pendingJobs(state)).toHaveLength(0);

      resolvePendingDownload({
        fileName: "pending.mp4",
        filePath: "/tmp/pending.mp4",
        quality: "Source",
        actualQuality: "Source",
        sourceUrl: "https://example.com/pending",
        cancelled: false,
      });
      await Promise.resolve();
    });
  });

  it("restores paused queue state from local storage", () => {
    jest.isolateModules(() => {
      localStorage.setItem("downloadQueuePaused", "1");
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      setPendingJobs(state, [
        { url: "https://example.com/pending", quality: "Source" },
      ]);
      initDownloadButton();
      updateQueueDisplay();

      expect(state.suppressAutoPump).toBe(true);
      expect(state.queuePaused).toBe(true);
      expect(
        document.getElementById("queue-pause-button").getAttribute("title"),
      ).toBe("queue.resume.title");
      expect(
        document
          .getElementById("queue-pause-button")
          .getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        document.querySelector("#queue-pause-button [data-i18n]").textContent,
      ).toBe("queue.resume.short");
      expect(
        document.querySelector(".queue-status-chip")?.textContent,
      ).toContain("queue.status.paused");
    });
  });

  it("shows empty queue when there are no queue items", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");
      setActiveJobs(state, []);
      setPendingJobs(state, []);
      setFailedJobs(state, []);
      setCompletedJobs(state, []);
      updateQueueDisplay();
      expect(
        document
          .getElementById("download-queue-info")
          .classList.contains("hidden"),
      ).toBe(false);
    });
  });
});

describe("downloadManager progress activity class", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
    window.electron = {
      invoke: jest.fn(async (channel) => {
        if (channel === "download-video") {
          return {
            fileName: "file.mp4",
            filePath: "/tmp/file.mp4",
            quality: "Source",
            actualQuality: "Source",
            sourceUrl: "https://example.com/a",
            thumbnail: "https://img.example.com/thumb.jpg",
            cancelled: false,
          };
        }
        if (channel === "cache-history-preview") return { success: false };
        return {};
      }),
      ipcRenderer: {
        invoke: jest.fn(async (_channel, url) => ({
          success: true,
          title: "Test title",
          webpage_url: url,
        })),
      },
      on: jest.fn(),
    };
  });

  it("adds and removes is-active on progress container around download", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const progressBarContainer = document.getElementById(
        "progress-bar-container",
      );

      const promise = initiateDownload("https://example.com/a", "Source");
      expect(progressBarContainer.classList.contains("is-active")).toBe(true);
      const previewInfoCallCountBeforeAwait =
        window.electron.ipcRenderer.invoke.mock.calls.filter(
          ([channel]) => channel === "get-video-preview",
        ).length;
      await promise;
      const previewInfoCallCountAfterAwait =
        window.electron.ipcRenderer.invoke.mock.calls.filter(
          ([channel]) => channel === "get-video-preview",
        ).length;
      expect(previewInfoCallCountAfterAwait).toBe(
        previewInfoCallCountBeforeAwait,
      );
      expect(progressBarContainer.classList.contains("is-active")).toBe(false);
      expect(
        progressBarContainer.style.getPropertyValue("--progress-ratio"),
      ).toBe("0");
      expect(progressBarContainer.getAttribute("aria-valuenow")).toBe("0");
    });
  });

  it("keeps completed progress briefly before reset", async () => {
    jest.useFakeTimers();
    window.electron.invoke.mockImplementation(async (channel) => {
      if (channel === "download-video") {
        return await new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                fileName: "file.mp4",
                filePath: "/tmp/file.mp4",
                quality: "Source",
                actualQuality: "Source",
                sourceUrl: "https://example.com/a",
                thumbnail: "https://img.example.com/thumb.jpg",
                cancelled: false,
              }),
            50,
          );
        });
      }
      if (channel === "cache-history-preview") return { success: false };
      return {};
    });
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const progressBarContainer = document.getElementById(
        "progress-bar-container",
      );

      const promise = initiateDownload("https://example.com/a", "Source");
      await jest.advanceTimersByTimeAsync(10);
      progressBarContainer.classList.add("is-complete");
      progressBarContainer.style.setProperty("--progress-ratio", "1");
      await jest.advanceTimersByTimeAsync(60);
      await promise;

      expect(progressBarContainer.classList.contains("is-active")).toBe(true);
      await jest.advanceTimersByTimeAsync(901);
      expect(progressBarContainer.classList.contains("is-active")).toBe(false);
      expect(
        progressBarContainer.style.getPropertyValue("--progress-ratio"),
      ).toBe("0");
      expect(progressBarContainer.getAttribute("aria-valuenow")).toBe("0");
    });
    jest.useRealTimers();
  });

  it("shows dedicated toast for yt-dlp network timeout", async () => {
    await jest.isolateModulesAsync(async () => {
      const consoleErrorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") {
            throw new Error(
              'ERR_YTDLP_NETWORK_TIMEOUT: ERROR: [youtube] aWJpcxjk5DQ: Unable to download API page: HTTPSConnectionPool(host="www.youtube.com", port=443): Read timed out. (read timeout=20.0)',
            );
          }
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const { showToast } = require("../toast");

      await initiateDownload(
        "https://www.youtube.com/watch?v=aWJpcxjk5DQ",
        "Source",
      );
      expect(showToast).toHaveBeenCalledWith(
        "download.error.networkTimeout",
        "error",
      );
      consoleErrorSpy.mockRestore();
    });
  });

  it("shows dedicated toast for auth-required videos", async () => {
    await jest.isolateModulesAsync(async () => {
      const consoleErrorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") {
            throw new Error(
              "ERR_YTDLP_AUTH_REQUIRED: This video requires authorization. Add browser cookies and try again.",
            );
          }
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const { showToast } = require("../toast");
      const { addNewEntryToHistory } = require("../history");

      await initiateDownload(
        "https://www.youtube.com/watch?v=private-video",
        "Source",
      );
      expect(showToast).toHaveBeenCalledWith(
        "download.error.authRequired",
        "error",
      );
      expect(addNewEntryToHistory).toHaveBeenCalledWith(
        expect.objectContaining({
          downloadStatus: "failed",
          errorCode: "AUTH_REQUIRED",
          retryable: false,
          sourceUrl: "https://www.youtube.com/watch?v=private-video",
        }),
      );
      consoleErrorSpy.mockRestore();
    });
  });

  it("handles structured DOWNLOAD_VIDEO failures without relying on thrown Error", async () => {
    await jest.isolateModulesAsync(async () => {
      const consoleErrorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") {
            return {
              success: false,
              errorCode: "PRIVATE_CONTENT",
              retryable: false,
              message:
                "Видео доступно только владельцу, подписчикам или участникам канала.",
            };
          }
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      const addNewEntryToHistory = jest.fn(async () => {});
      jest.doMock("../history", () => ({
        addNewEntryToHistory,
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      const showToast = jest.fn();
      jest.doMock("../toast", () => ({ showToast, notify: jest.fn() }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key) => {
          const dict = {
            "download.error.privateContent":
              "Видео доступно только владельцу, подписчикам или участникам канала.",
            "quality.custom": "Выбранный формат",
          };
          return dict[key] || key;
        }),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");

      await initiateDownload(
        "https://www.youtube.com/watch?v=private-video",
        "Source",
      );

      expect(showToast).toHaveBeenCalledWith(
        "Видео доступно только владельцу, подписчикам или участникам канала.",
        "error",
      );
      expect(addNewEntryToHistory).toHaveBeenCalledWith(
        expect.objectContaining({
          downloadStatus: "failed",
          errorCode: "PRIVATE_CONTENT",
          retryable: false,
        }),
      );
      consoleErrorSpy.mockRestore();
    });
  });

  it("treats renderer-side history bookkeeping failures as non-fatal after file is downloaded", async () => {
    await jest.isolateModulesAsync(async () => {
      const consoleWarnSpy = jest
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") {
            return {
              fileName: "done.mp4",
              filePath: "/tmp/done.mp4",
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: "https://example.com/done",
              cancelled: false,
            };
          }
          if (channel === "cache-history-preview") return { success: false };
          return {};
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {
          throw new Error("history write failed");
        }),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      const showToast = jest.fn();
      jest.doMock("../toast", () => ({ showToast, notify: jest.fn() }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const { state } = require("../state");

      const result = await initiateDownload(
        "https://example.com/done",
        "Source",
      );

      expect(result).toBeUndefined();
      expect(activeJobs(state)).toHaveLength(0);
      expect(state.downloadJobs.some((job) => job.status === "running")).toBe(
        false,
      );
      expect(showToast).not.toHaveBeenCalledWith(
        "download.error.retry",
        "error",
      );
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        "Post-download history bookkeeping failed, but file is already saved:",
        expect.any(Error),
      );
      consoleWarnSpy.mockRestore();
    });
  });

  it("moves successful downloads out of running state immediately after completion", async () => {
    await jest.isolateModulesAsync(async () => {
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") {
            return {
              fileName: "done.mp4",
              filePath: "/tmp/done.mp4",
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: "https://example.com/done",
              cancelled: false,
            };
          }
          if (channel === "cache-history-preview") return { success: false };
          return {};
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../validation", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../tooltipInitializer", () => ({
        initTooltips: jest.fn(),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "ru"),
        t: jest.fn((key) => key),
      }));
      jest.doMock("../urlInputHandler", () => ({
        hideUrlActionButtons: jest.fn(),
      }));

      const { initiateDownload } = require("../downloadManager");
      const { state } = require("../state");

      await initiateDownload("https://example.com/done", "Source");

      expect(state.downloadJobs.some((job) => job.status === "running")).toBe(
        false,
      );
      expect(completedJobs(state)).toHaveLength(0);
      expect(state.isDownloading).toBe(false);
    });
  });
});

describe("downloadManager parallel pool", () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
  });

  it("queues new task when parallel pool is full", async () => {
    await jest.isolateModulesAsync(async () => {
      window.electron = {
        invoke: jest.fn(),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const { initiateDownload } = require("../downloadManager");
      setActiveJobs(state, [
        { jobId: "job-1", signature: "sig-1" },
        { jobId: "job-2", signature: "sig-2" },
      ]);
      state.maxParallelDownloads = 2;

      await initiateDownload("https://example.com/c", "Source");
      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0]).toMatchObject({
        url: "https://example.com/c",
        quality: "Source",
        status: "pending",
      });
      expect(window.electron.invoke).not.toHaveBeenCalledWith(
        "download-video",
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  it("starts the whole queue without a mode prompt", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const downloads = new Map([
        ["https://example.com/a", first],
        ["https://example.com/b", second],
      ]);
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return downloads.get(url).promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview")
            return Promise.resolve({ success: false });
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn(async () => ({ success: true })) },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../modals", () => ({
        showConfirmationDialog: jest.fn(async () => "all"),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      const { showConfirmationDialog } = require("../modals");
      state.maxParallelDownloads = 2;
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
        { url: "https://example.com/b", quality: "Source" },
      ]);

      initDownloadButton();
      document.getElementById("queue-start-button").click();
      await Promise.resolve();
      await Promise.resolve();

      expect(showConfirmationDialog).not.toHaveBeenCalled();
      const downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel]) => channel === "download-video",
      );
      expect(downloadCalls).toHaveLength(2);
      expect(activeJobs(state)).toHaveLength(2);

      first.resolve("/tmp/a.mp4");
      second.resolve("/tmp/b.mp4");
      await Promise.resolve();
    });
  });

  it("starts only the selected queued item from its row action", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return first.promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview")
            return Promise.resolve({ success: false });
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn(async () => ({ success: true })) },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../modals", () => ({
        showConfirmationDialog: jest.fn(async () => "single"),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      state.maxParallelDownloads = 2;
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
        { url: "https://example.com/b", quality: "Source" },
      ]);

      initDownloadButton();
      document.querySelector("[data-queue-start-job]").click();
      await Promise.resolve();
      await Promise.resolve();

      const downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel]) => channel === "download-video",
      );
      expect(downloadCalls).toHaveLength(1);
      expect(downloadCalls[0][1]).toBe("https://example.com/a");
      expect(activeJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)).toHaveLength(1);
      expect(pendingJobs(state)[0].url).toBe("https://example.com/b");
      expect(state.suppressAutoPump).toBe(true);
      expect(state.queuePaused).toBe(true);

      first.resolve("/tmp/a.mp4");
      await Promise.resolve();
    });
  });

  it("starts a single queued item without asking for start mode", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return first.promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview")
            return Promise.resolve({ success: false });
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn(async () => ({ success: true })) },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../modals", () => ({
        showConfirmationDialog: jest.fn(async () => "all"),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));

      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      const { showConfirmationDialog } = require("../modals");
      state.maxParallelDownloads = 2;
      setPendingJobs(state, [
        { url: "https://example.com/a", quality: "Source" },
      ]);

      initDownloadButton();
      document.getElementById("queue-start-button").click();
      await Promise.resolve();
      await Promise.resolve();

      expect(showConfirmationDialog).not.toHaveBeenCalled();
      const downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel]) => channel === "download-video",
      );
      expect(downloadCalls).toHaveLength(1);

      first.resolve("/tmp/a.mp4");
      await Promise.resolve();
    });
  });

  it("starts download immediately when one slot is still free", async () => {
    await jest.isolateModulesAsync(async () => {
      const started = [];
      const activeDeferred = deferred();
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            started.push(url);
            if (url === "https://example.com/active") {
              return activeDeferred.promise;
            }
            return Promise.resolve({
              fileName: "file.mp4",
              filePath: "/tmp/file.mp4",
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            });
          }
          if (channel === "cache-history-preview")
            return Promise.resolve({ success: false });
          return Promise.resolve({});
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../downloadQualityModal", () => ({
        openDownloadQualityModal: jest.fn().mockResolvedValue("Source"),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initiateDownload,
        handleDownloadButtonClick,
      } = require("../downloadManager");
      const urlInput = document.getElementById("url");

      state.maxParallelDownloads = 2;
      let inputEvents = 0;
      let submittedEvents = 0;
      urlInput.addEventListener("input", () => {
        inputEvents += 1;
      });
      window.addEventListener("download:url-submitted", () => {
        submittedEvents += 1;
      });
      const activePromise = initiateDownload(
        "https://example.com/active",
        "Source",
      );
      await Promise.resolve();
      expect(activeJobs(state).length).toBe(1);

      urlInput.value = "https://example.com/new";
      await handleDownloadButtonClick();

      expect(started).toContain("https://example.com/new");
      expect(pendingJobs(state)).toHaveLength(0);
      expect(urlInput.value).toBe("");
      expect(inputEvents).toBeGreaterThan(0);
      expect(submittedEvents).toBe(1);
      expect(document.activeElement).toBe(urlInput);

      activeDeferred.resolve({
        fileName: "active.mp4",
        filePath: "/tmp/active.mp4",
        quality: "Source",
        actualQuality: "Source",
        sourceUrl: "https://example.com/active",
        cancelled: false,
      });
      await activePromise;
    });
  });

  it("starts next pending task when one active download completes", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const third = deferred();
      const map = new Map([
        ["https://example.com/a", first],
        ["https://example.com/b", second],
        ["https://example.com/c", third],
      ]);
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            const entry = map.get(url);
            if (!entry) {
              return Promise.resolve({
                fileName: "file.mp4",
                filePath: "/tmp/fallback.mp4",
                quality: "Source",
                actualQuality: "Source",
                sourceUrl: url,
                cancelled: false,
              });
            }
            return entry.promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview")
            return Promise.resolve({ success: false });
          return Promise.resolve({});
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const { initiateDownload } = require("../downloadManager");
      state.maxParallelDownloads = 2;
      setPendingJobs(state, [
        { url: "https://example.com/c", quality: "Source" },
      ]);

      const p1 = initiateDownload("https://example.com/a", "Source");
      const p2 = initiateDownload("https://example.com/b", "Source");
      const initialDownloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel]) => channel === "download-video",
      );
      expect(initialDownloadCalls).toHaveLength(2);

      first.resolve("/tmp/a.mp4");
      await p1;
      await Promise.resolve();

      const downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel]) => channel === "download-video",
      );
      expect(downloadCalls).toHaveLength(3);
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        "https://example.com/c",
        "Source",
        expect.stringMatching(/^job-/),
      );
      expect(pendingJobs(state)).toHaveLength(0);

      second.resolve("/tmp/b.mp4");
      third.resolve("/tmp/c.mp4");
      await p2;
      await Promise.resolve();
    });
  });

  it("starts an extra pending task when parallel limit increases", async () => {
    await jest.isolateModulesAsync(async () => {
      const activeUrl = "https://example.com/parallel-limit-active";
      const pendingUrl = "https://example.com/parallel-limit-pending";
      const first = deferred();
      const second = deferred();
      const map = new Map([
        [activeUrl, first],
        [pendingUrl, second],
      ]);

      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            const entry = map.get(url);
            if (!entry) {
              return Promise.resolve({
                fileName: "file.mp4",
                filePath: "/tmp/fallback.mp4",
                quality: "Source",
                actualQuality: "Source",
                sourceUrl: url,
                cancelled: false,
              });
            }
            return entry.promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview") {
            return Promise.resolve({ success: false });
          }
          return Promise.resolve({});
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };

      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        initiateDownload,
      } = require("../downloadManager");

      initDownloadButton();
      state.maxParallelDownloads = 1;
      setPendingJobs(state, [{ url: pendingUrl, quality: "Source" }]);

      const firstPromise = initiateDownload(activeUrl, "Source");
      await Promise.resolve();

      let downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel, url]) => channel === "download-video" && url === activeUrl,
      );
      expect(downloadCalls).toHaveLength(1);

      window.dispatchEvent(
        new CustomEvent("download:parallel-limit-changed", {
          detail: { limit: 2 },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("download:parallel-limit-changed", {
          detail: { limit: 2 },
        }),
      );
      await Promise.resolve();

      downloadCalls = window.electron.invoke.mock.calls.filter(
        ([channel, url]) => channel === "download-video" && url === pendingUrl,
      );
      expect(downloadCalls).toHaveLength(1);
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "download-video",
        pendingUrl,
        "Source",
        expect.stringMatching(/^job-/),
      );

      first.resolve("/tmp/a.mp4");
      second.resolve("/tmp/b.mp4");
      await firstPromise;
      await Promise.resolve();
    });
  });

  it("waits for active jobs to drain after parallel limit decreases", async () => {
    await jest.isolateModulesAsync(async () => {
      const activeUrlA = "https://example.com/parallel-down-a";
      const activeUrlB = "https://example.com/parallel-down-b";
      const pendingUrl = "https://example.com/parallel-down-pending";
      const first = deferred();
      const second = deferred();
      const third = deferred();
      const map = new Map([
        [activeUrlA, first],
        [activeUrlB, second],
        [pendingUrl, third],
      ]);

      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            const entry = map.get(url);
            if (!entry) {
              return Promise.resolve({
                fileName: "file.mp4",
                filePath: "/tmp/fallback.mp4",
                quality: "Source",
                actualQuality: "Source",
                sourceUrl: url,
                cancelled: false,
              });
            }
            return entry.promise.then((filePath) => ({
              fileName: "file.mp4",
              filePath,
              quality: "Source",
              actualQuality: "Source",
              sourceUrl: url,
              cancelled: false,
            }));
          }
          if (channel === "cache-history-preview") {
            return Promise.resolve({ success: false });
          }
          return Promise.resolve({});
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };

      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../toast", () => ({
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        initiateDownload,
      } = require("../downloadManager");

      initDownloadButton();
      state.maxParallelDownloads = 2;
      setPendingJobs(state, [{ url: pendingUrl, quality: "Source" }]);

      const promiseA = initiateDownload(activeUrlA, "Source");
      const promiseB = initiateDownload(activeUrlB, "Source");
      await Promise.resolve();

      window.dispatchEvent(
        new CustomEvent("download:parallel-limit-changed", {
          detail: { limit: 1 },
        }),
      );
      await Promise.resolve();

      let pendingCalls = window.electron.invoke.mock.calls.filter(
        ([channel, url]) => channel === "download-video" && url === pendingUrl,
      );
      expect(pendingCalls).toHaveLength(0);

      first.resolve("/tmp/a.mp4");
      await promiseA;
      await Promise.resolve();

      pendingCalls = window.electron.invoke.mock.calls.filter(
        ([channel, url]) => channel === "download-video" && url === pendingUrl,
      );
      expect(pendingCalls).toHaveLength(0);

      second.resolve("/tmp/b.mp4");
      await promiseB;
      await Promise.resolve();

      pendingCalls = window.electron.invoke.mock.calls.filter(
        ([channel, url]) => channel === "download-video" && url === pendingUrl,
      );
      expect(pendingCalls).toHaveLength(1);

      third.resolve("/tmp/c.mp4");
      await Promise.resolve();
    });
  });
});

describe("downloadManager pool loading toast", () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  const mockDependencies = (showLoading) => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queuePauseButton: document.getElementById("queue-pause-button"),
      queueToggleButton: document.getElementById("queue-toggle-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => {}),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../toast", () => ({
      showToast: jest.fn(),
      notify: jest.fn(),
      showLoading,
    }));
    jest.doMock("../i18n", () => ({
      t: jest.fn((key, vars = {}) => {
        const values = Object.keys(vars);
        return values.length ? `${key}:${JSON.stringify(vars)}` : key;
      }),
    }));
  };

  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    global.window = global.window || {};
  });

  it("uses one toast for parallel downloads and closes after the last active job", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const close = jest.fn();
      const update = jest.fn();
      const showLoading = jest.fn(() => ({ close, update }));
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return url.endsWith("/a") ? first.promise : second.promise;
          }
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { state } = require("../state");
      const { initiateDownload } = require("../downloadManager");
      state.maxParallelDownloads = 2;
      const firstPromise = initiateDownload("https://example.com/a", "Source");
      const secondPromise = initiateDownload("https://example.com/b", "Source");

      expect(showLoading).toHaveBeenCalledTimes(1);
      expect(showLoading).toHaveBeenCalledWith(
        "download.loading.message",
        "download.loading.title",
      );

      first.resolve({ cancelled: true });
      await firstPromise;
      expect(close).not.toHaveBeenCalled();

      second.resolve({ cancelled: true });
      await secondPromise;
      expect(close).toHaveBeenCalledTimes(1);
    });
  });

  it("updates one toast for single and parallel progress stages", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const update = jest.fn();
      const showLoading = jest.fn(() => ({ close: jest.fn(), update }));
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return url.endsWith("/a") ? first.promise : second.promise;
          }
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { state } = require("../state");
      const {
        initDownloadButton,
        initiateDownload,
      } = require("../downloadManager");
      initDownloadButton();
      state.maxParallelDownloads = 2;

      const firstPromise = initiateDownload("https://example.com/a", "Source");
      const firstJobId = activeJobs(state)[0].jobId;
      window.dispatchEvent(
        new CustomEvent("download:progress-item", {
          detail: { jobId: firstJobId, progress: 25, phase: "download" },
        }),
      );
      expect(update).toHaveBeenLastCalledWith(
        'download.loading.stage.download.message:{"progress":25}',
        "download.loading.stage.download.title",
      );

      const secondPromise = initiateDownload("https://example.com/b", "Source");
      const secondJobId = activeJobs(state).find(
        (item) => item.jobId !== firstJobId,
      ).jobId;
      window.dispatchEvent(
        new CustomEvent("download:progress-item", {
          detail: { jobId: secondJobId, progress: 75, phase: "finalize" },
        }),
      );
      expect(update).toHaveBeenLastCalledWith(
        'download.loading.parallel.message:{"progress":50,"preparing":0,"downloading":1,"finalizing":1}',
        'download.loading.parallel.title:{"count":2}',
      );

      first.resolve({ cancelled: true });
      second.resolve({ cancelled: true });
      await Promise.all([firstPromise, secondPromise]);
    });
  });

  it("offers open and reveal once per saved download", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const close = jest.fn();
      const showLoading = jest.fn(() => ({ close, update: jest.fn() }));
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return url.endsWith("/a") ? first.promise : second.promise;
          }
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { state } = require("../state");
      const { notify } = require("../toast");
      const { initiateDownload } = require("../downloadManager");
      state.maxParallelDownloads = 2;
      const firstPromise = initiateDownload("https://example.com/a", "Source");
      const secondPromise = initiateDownload("https://example.com/b", "Source");

      first.resolve({ success: true, filePath: "/tmp/a.mp4" });
      await firstPromise;
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0][0].actions.map((a) => a.id)).toEqual([
        "open",
        "folder",
      ]);
      second.resolve({ success: true, filePath: "/tmp/b.mp4" });
      await secondPromise;
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify.mock.calls[1][0].id).not.toBe(notify.mock.calls[0][0].id);
    });
  });

  it.each([
    ["error", { success: false, errorCode: "UNKNOWN", retryable: true }],
    ["cancel", { cancelled: true }],
  ])(
    "does not show success when the session ends with %s",
    async (_label, response) => {
      await jest.isolateModulesAsync(async () => {
        const showLoading = jest.fn(() => ({
          close: jest.fn(),
          update: jest.fn(),
        }));
        window.electron = {
          invoke: jest.fn(async (channel) => {
            if (channel === "download-video") return response;
            return {};
          }),
          ipcRenderer: { invoke: jest.fn() },
          on: jest.fn(),
        };
        mockDependencies(showLoading);

        const { notify } = require("../toast");
        const { initiateDownload } = require("../downloadManager");
        await initiateDownload("https://example.com/result", "Source");
        expect(notify).not.toHaveBeenCalled();
      });
    },
  );

  it("keeps the same toast during queue handoff", async () => {
    await jest.isolateModulesAsync(async () => {
      const first = deferred();
      const second = deferred();
      const close = jest.fn();
      const showLoading = jest.fn(() => ({ close, update: jest.fn() }));
      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") {
            return url.endsWith("/a") ? first.promise : second.promise;
          }
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { state } = require("../state");
      const { notify } = require("../toast");
      const { initiateDownload } = require("../downloadManager");
      state.maxParallelDownloads = 1;
      setPendingJobs(state, [
        { url: "https://example.com/b", quality: "Source" },
      ]);

      const firstPromise = initiateDownload("https://example.com/a", "Source");
      first.resolve({ success: true, filePath: "/tmp/a.mp4" });
      await firstPromise;
      await Promise.resolve();

      expect(showLoading).toHaveBeenCalledTimes(1);
      expect(close).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);

      second.resolve({ cancelled: true });
      await Promise.resolve();
      await Promise.resolve();
      expect(close).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledTimes(1);
    });
  });

  it("does not reopen a manually dismissed toast until the next session", async () => {
    await jest.isolateModulesAsync(async () => {
      const downloads = [deferred(), deferred(), deferred()];
      let downloadIndex = 0;
      const controllers = [];
      const showLoading = jest.fn(() => {
        const toast = document.createElement("div");
        toast.className = "toast toast-loading";
        toast.innerHTML = '<button class="toast-close"></button>';
        document.body.appendChild(toast);
        const controller = {
          close: jest.fn(() => toast.remove()),
          update: jest.fn(),
        };
        controllers.push(controller);
        return controller;
      });
      window.electron = {
        invoke: jest.fn((channel) => {
          if (channel === "download-video") {
            const current = downloads[downloadIndex];
            downloadIndex += 1;
            return current.promise;
          }
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { initiateDownload } = require("../downloadManager");
      const firstPromise = initiateDownload("https://example.com/a", "Source");
      document.querySelector(".toast-loading .toast-close").click();
      const secondPromise = initiateDownload("https://example.com/b", "Source");
      expect(showLoading).toHaveBeenCalledTimes(1);

      downloads[0].resolve({ cancelled: true });
      downloads[1].resolve({ cancelled: true });
      await Promise.all([firstPromise, secondPromise]);

      const thirdPromise = initiateDownload("https://example.com/c", "Source");
      expect(showLoading).toHaveBeenCalledTimes(2);
      downloads[2].resolve({ cancelled: true });
      await thirdPromise;
      expect(controllers[1].close).toHaveBeenCalledTimes(1);
    });
  });

  it("allows final success after the loading toast was manually dismissed", async () => {
    await jest.isolateModulesAsync(async () => {
      const active = deferred();
      const showLoading = jest.fn(() => {
        const toast = document.createElement("div");
        toast.className = "toast toast-loading";
        toast.innerHTML = '<button class="toast-close"></button>';
        document.body.appendChild(toast);
        return {
          close: jest.fn(() => toast.remove()),
          update: jest.fn(),
        };
      });
      window.electron = {
        invoke: jest.fn((channel) => {
          if (channel === "download-video") return active.promise;
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { notify } = require("../toast");
      const { initiateDownload } = require("../downloadManager");
      const promise = initiateDownload("https://example.com/a", "Source");
      document.querySelector(".toast-loading .toast-close").click();
      active.resolve({ success: true, filePath: "/tmp/a.mp4" });
      await promise;

      expect(showLoading).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", duration: 5500 }),
      );
    });
  });

  it.each([
    ["success", { ok: true }],
    ["error", { error: true, errorCode: "UNKNOWN", retryable: true }],
    ["cancel", { cancelled: true }],
  ])("closes the toast after %s ends the session", async (_label, response) => {
    await jest.isolateModulesAsync(async () => {
      const close = jest.fn();
      const showLoading = jest.fn(() => ({ close, update: jest.fn() }));
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "download-video") return response;
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const { initiateDownload } = require("../downloadManager");
      await initiateDownload("https://example.com/result", "Source");
      expect(close).toHaveBeenCalledTimes(1);
    });
  });

  it("closes the toast when active jobs are reset by pause or cancel", async () => {
    await jest.isolateModulesAsync(async () => {
      const active = deferred();
      const close = jest.fn();
      const showLoading = jest.fn(() => ({ close, update: jest.fn() }));
      window.electron = {
        invoke: jest.fn((channel) => {
          if (channel === "download-video") return active.promise;
          return Promise.resolve({});
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      mockDependencies(showLoading);

      const {
        initiateDownload,
        resetDownloadUiState,
      } = require("../downloadManager");
      const downloadPromise = initiateDownload(
        "https://example.com/reset",
        "Source",
      );
      resetDownloadUiState({ suppressAutoPump: true });
      expect(close).toHaveBeenCalledTimes(1);
      const { notify } = require("../toast");
      expect(notify).not.toHaveBeenCalled();

      active.resolve({ success: true, filePath: "/tmp/reset.mp4" });
      await downloadPromise;
      expect(notify).not.toHaveBeenCalled();
    });
  });
});

describe("downloadManager History recovery actions", () => {
  const mockCompletedJobDependencies = () => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queuePauseButton: document.getElementById("queue-pause-button"),
      queueToggleButton: document.getElementById("queue-toggle-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      queueRetryFailedButton: document.getElementById(
        "queue-retry-failed-button",
      ),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => {}),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../i18n", () => ({
      getLanguage: jest.fn(() => "en"),
      t: jest.fn((key, params = {}) =>
        params.count === undefined ? key : `${key}:${params.count}`,
      ),
    }));
    jest.doMock("../toast", () => ({
      showLoading: jest.fn(),
      showToast: jest.fn(),
      notify: jest.fn(),
    }));
  };

  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    window.electron = {
      invoke: jest.fn(),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  it("stores the completed file path in job state", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedJobDependencies();
      window.electron.invoke.mockImplementation(async (channel, url) => {
        if (channel === "download-video") {
          return {
            fileName: "done.mp4",
            filePath: "/tmp/done.mp4",
            quality: "Source",
            actualQuality: "Source",
            sourceUrl: url,
          };
        }
        return {};
      });

      const { state } = require("../state");
      const { initiateDownload } = require("../downloadManager");

      await initiateDownload("https://example.com/done", "Source");

      expect(completedJobs(state)).toHaveLength(0);
      expect(state.downloadJobs).toHaveLength(0);
    });
  });

  it("hides empty counters and queue controls according to visible jobs", () => {
    jest.isolateModules(() => {
      mockCompletedJobDependencies();
      const { state } = require("../state");
      const { updateQueueDisplay } = require("../downloadManager");

      state.downloadJobs = [
        {
          jobId: "done-1",
          url: "https://example.com/done",
          quality: "Source",
          status: "failed",
          filePath: "/tmp/done.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        },
      ];
      updateQueueDisplay();

      expect(
        document.querySelector('[data-queue-section="pending"]'),
      ).toBeNull();
      expect(
        document.querySelector('[data-queue-section="active"]'),
      ).toBeNull();
      expect(
        document.querySelector('[data-queue-section="error"]'),
      ).toBeTruthy();
      expect(document.getElementById("queue-start-button").classList).toContain(
        "hidden",
      );
      expect(document.getElementById("queue-pause-button").classList).toContain(
        "hidden",
      );
      expect(
        document.getElementById("queue-clear-button").classList,
      ).not.toContain("hidden");

      state.downloadJobs.push({
        jobId: "pending-1",
        url: "https://example.com/pending",
        quality: "Source",
        status: "pending",
      });
      updateQueueDisplay();

      expect(
        document.getElementById("queue-start-button").classList,
      ).not.toContain("hidden");
      expect(
        document.getElementById("queue-pause-button").classList,
      ).not.toContain("hidden");
      expect(
        document.getElementById("queue-clear-button").classList,
      ).not.toContain("hidden");
    });
  });

  it("opens and reveals a saved file from recovery actions", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedJobDependencies();
      window.electron.invoke.mockImplementation(async (channel) => {
        if (channel === "open-last-video") return { success: true };
        return undefined;
      });

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      state.downloadJobs = [
        {
          jobId: "done-actions",
          url: "https://example.com/done",
          quality: "Source",
          signature: "done-actions",
          status: "failed",
          filePath: "/tmp/done.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        },
      ];

      initDownloadButton();
      updateQueueDisplay();

      const openButton = document.querySelector("[data-queue-open-recovery]");
      const revealButton = document.querySelector(
        "[data-queue-reveal-recovery]",
      );
      for (const button of [openButton, revealButton]) {
        expect(button.getAttribute("title")).toBeTruthy();
        expect(button.getAttribute("aria-label")).toBe(button.title);
      }

      openButton.click();
      revealButton.click();
      await Promise.resolve();
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "open-last-video",
        "/tmp/done.mp4",
      );
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "open-download-folder",
        "/tmp/done.mp4",
      );
      expect(failedJobs(state)).toHaveLength(1);
    });
  });

  it("shows localized toast errors when completed file IPC fails", async () => {
    await jest.isolateModulesAsync(async () => {
      const errorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      mockCompletedJobDependencies();
      window.electron.invoke.mockRejectedValue(new Error("IPC failed"));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      const { showToast } = require("../toast");
      state.downloadJobs = [
        {
          jobId: "done-errors",
          url: "https://example.com/done",
          quality: "Source",
          status: "failed",
          filePath: "/tmp/done.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        },
      ];

      initDownloadButton();
      updateQueueDisplay();
      document.querySelector("[data-queue-open-recovery]").click();
      document.querySelector("[data-queue-reveal-recovery]").click();
      await Promise.resolve();
      await Promise.resolve();

      expect(showToast).toHaveBeenCalledWith("queue.item.open.error", "error");
      expect(showToast).toHaveBeenCalledWith(
        "queue.item.reveal.error",
        "error",
      );
      expect(errorSpy).toHaveBeenCalledWith(
        "Error opening completed download:",
        expect.any(Error),
      );
      expect(errorSpy).toHaveBeenCalledWith(
        "Error revealing completed download:",
        expect.any(Error),
      );
      expect(failedJobs(state)).toHaveLength(1);
      errorSpy.mockRestore();
    });
  });

  it("opens the intended recovery job when state changes before click", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedJobDependencies();
      window.electron.invoke.mockResolvedValue({ success: true });

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      state.downloadJobs = [
        {
          id: "done-first",
          jobId: "done-first",
          url: "https://example.com/first",
          quality: "Source",
          signature: "done-first",
          status: "failed",
          filePath: "/tmp/first.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        },
        {
          id: "done-target",
          jobId: "done-target",
          url: "https://example.com/target",
          quality: "Source",
          signature: "done-target",
          status: "failed",
          filePath: "/tmp/target.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        },
      ];

      initDownloadButton();
      updateQueueDisplay();
      const openButton = document.querySelector(
        '[data-queue-open-recovery][data-job-id="done-target"]',
      );
      expect(openButton).toBeTruthy();
      expect(openButton.hasAttribute("data-index")).toBe(false);

      state.downloadJobs.unshift({
        id: "done-inserted",
        jobId: "done-inserted",
        url: "https://example.com/inserted",
        quality: "Source",
        signature: "done-inserted",
        status: "failed",
        filePath: "/tmp/inserted.mp4",
        errorCode: "HISTORY_SAVE_FAILED",
      });
      openButton.click();
      await Promise.resolve();

      expect(window.electron.invoke).toHaveBeenCalledWith(
        "open-last-video",
        "/tmp/target.mp4",
      );
    });
  });
});

describe("downloadManager legacy completed migration", () => {
  const completedJob = (overrides = {}) => ({
    jobId: "done-persisted",
    title: "Persisted download",
    url: "https://example.com/persisted",
    sourceUrl: "https://example.com/persisted",
    quality: "Source",
    status: "done",
    filePath: "/tmp/persisted.mp4",
    ...overrides,
  });

  const mockCompletedPersistenceDependencies = ({
    confirmClear = false,
  } = {}) => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queuePauseButton: document.getElementById("queue-pause-button"),
      queueToggleButton: document.getElementById("queue-toggle-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      queueRetryFailedButton: document.getElementById(
        "queue-retry-failed-button",
      ),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => {}),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../i18n", () => ({
      getLanguage: jest.fn(() => "en"),
      t: jest.fn((key, params = {}) =>
        params.count === undefined ? key : `${key}:${params.count}`,
      ),
    }));
    jest.doMock("../toast", () => ({
      showLoading: jest.fn(),
      showToast: jest.fn(),
      notify: jest.fn(),
    }));
    jest.doMock("../modals", () => ({
      showConfirmationDialog: jest.fn().mockResolvedValue(confirmClear),
    }));
  };

  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    window.electron = {
      invoke: jest.fn(async (channel) => {
        if (channel === "load-history") {
          return { success: true, entries: [], count: 0, revision: 1 };
        }
        if (channel === "save-history") {
          return { success: true, count: 0, revision: 2 };
        }
        if (channel === "history:inspect-files") {
          return { success: true, files: [] };
        }
        return null;
      }),
      ipcRenderer: { invoke: jest.fn() },
      on: jest.fn(),
    };
  });

  it("does not persist a successful download as a done job", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedPersistenceDependencies();
      window.electron.invoke.mockImplementation(async (channel, url) => {
        if (channel === "download-video") {
          return {
            fileName: "persisted.mp4",
            filePath: "/tmp/persisted.mp4",
            quality: "Source",
            actualQuality: "Source",
            sourceUrl: url,
          };
        }
        return {};
      });

      const { initiateDownload } = require("../downloadManager");
      const { loadCompletedJobs } = require("../features/queue/repository.js");

      await initiateDownload("https://example.com/persisted", "Source");

      expect(localStorage.getItem("downloadCompletedQueue")).toBeNull();
      expect(loadCompletedJobs()).toEqual([]);
    });
  });

  it("moves completed jobs to History during initialization", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedPersistenceDependencies();
      const {
        loadCompletedJobs,
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([completedJob()]);

      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(completedJobs(state)).toEqual([]);
      expect(loadCompletedJobs()).toHaveLength(0);
      expect(document.querySelector("[data-queue-remove-done]")).toBeNull();
    });
  });

  it("migrates multiple completed jobs in one History write", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedPersistenceDependencies();
      const {
        loadCompletedJobs,
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([
        completedJob(),
        completedJob({
          jobId: "done-second",
          title: "Second download",
          url: "https://example.com/second",
          sourceUrl: "https://example.com/second",
          filePath: "/tmp/second.mp4",
        }),
      ]);

      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(loadCompletedJobs()).toEqual([]);
      expect(localStorage.getItem("downloadCompletedQueue")).toBeNull();
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "save-history",
        expect.arrayContaining([
          expect.objectContaining({ filePath: "/tmp/persisted.mp4" }),
          expect.objectContaining({ filePath: "/tmp/second.mp4" }),
        ]),
      );
    });
  });

  it("does not expose migrated completed jobs to queue clear or Undo", async () => {
    await jest.isolateModulesAsync(async () => {
      mockCompletedPersistenceDependencies({ confirmClear: true });
      const {
        loadCompletedJobs,
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([
        completedJob(),
        completedJob({
          jobId: "done-clear-all-second",
          url: "https://example.com/clear-all-second",
          sourceUrl: "https://example.com/clear-all-second",
          filePath: "/tmp/clear-all-second.mp4",
        }),
      ]);

      const { initDownloadButton } = require("../downloadManager");
      const { showToast } = require("../toast");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(loadCompletedJobs()).toEqual([]);
      expect(localStorage.getItem("downloadCompletedQueue")).toBeNull();
      const undo = showToast.mock.calls.find(
        ([message]) => message === "queue.cleared",
      )?.[4];
      expect(undo).toBeUndefined();
    });
  });

  it("opens and reveals a completed job when migration needs recovery", async () => {
    await jest.isolateModulesAsync(async () => {
      const errorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      mockCompletedPersistenceDependencies();
      const {
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([completedJob()]);
      window.electron.invoke.mockImplementation(async (channel) => {
        if (channel === "load-history") return [];
        if (channel === "save-history") {
          return { success: false, error: "disk error" };
        }
        if (channel === "open-last-video") return { success: true };
        return undefined;
      });

      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      document.querySelector("[data-queue-open-recovery]").click();
      document.querySelector("[data-queue-reveal-recovery]").click();
      await Promise.resolve();

      expect(window.electron.invoke).toHaveBeenCalledWith(
        "open-last-video",
        "/tmp/persisted.mp4",
      );
      expect(window.electron.invoke).toHaveBeenCalledWith(
        "open-download-folder",
        "/tmp/persisted.mp4",
      );
      expect(errorSpy).toHaveBeenCalledWith(
        "Failed to migrate completed queue jobs:",
        expect.any(Error),
      );
      errorSpy.mockRestore();
    });
  });
});

describe("downloadManager queue completion semantics", () => {
  const mockDependencies = (historySaved = true, confirmClear = false) => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queuePauseButton: document.getElementById("queue-pause-button"),
      queueToggleButton: document.getElementById("queue-toggle-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      queueRetryFailedButton: document.getElementById(
        "queue-retry-failed-button",
      ),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => historySaved),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../i18n", () => ({
      getLanguage: jest.fn(() => "en"),
      t: jest.fn((key) => key),
    }));
    jest.doMock("../toast", () => ({
      showLoading: jest.fn(),
      showToast: jest.fn(),
      notify: jest.fn(),
    }));
    jest.doMock("../modals", () => ({
      showConfirmationDialog: jest.fn().mockResolvedValue(confirmClear),
    }));
  };

  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    buildDom();
  });

  it("keeps each saved card actionable for ten seconds without removing history or failures", async () => {
    jest.useFakeTimers();
    try {
      await jest.isolateModulesAsync(async () => {
        mockDependencies(true);
        window.electron = {
          invoke: jest.fn(async (channel, url) => {
            if (channel !== "download-video") return { success: true };
            if (url.endsWith("/missing")) return { success: true };
            return {
              filePath: "/tmp/" + url.split("/").pop() + ".mp4",
              sourceUrl: url,
            };
          }),
          ipcRenderer: { invoke: jest.fn() },
          on: jest.fn(),
        };
        const {
          initiateDownload,
          initDownloadButton,
        } = require("../downloadManager");
        const { addNewEntryToHistory } = require("../history");
        initDownloadButton();
        const cards = () => document.querySelectorAll(".queue-card--saved");
        await initiateDownload("https://example.com/a", "Source");
        jest.advanceTimersByTime(1000);
        await initiateDownload("https://example.com/b", "Source");
        await initiateDownload("https://example.com/missing", "Source");
        jest.advanceTimersByTime(8000);
        expect(cards()).toHaveLength(2);
        cards()[0].querySelector('[data-queue-action="open-saved"]').click();
        cards()[0].querySelector('[data-queue-action="reveal-saved"]').click();
        expect(window.electron.invoke).toHaveBeenCalledWith(
          "open-last-video",
          "/tmp/a.mp4",
        );
        expect(window.electron.invoke).toHaveBeenCalledWith(
          "open-download-folder",
          "/tmp/a.mp4",
        );
        jest.advanceTimersByTime(1000);
        expect(cards()).toHaveLength(1);
        jest.advanceTimersByTime(1000);
        expect(cards()).toHaveLength(0);
        expect(addNewEntryToHistory).toHaveBeenCalledWith(
          expect.objectContaining({ filePath: "/tmp/a.mp4" }),
          expect.anything(),
        );
        expect(
          document.querySelector(".queue-card--error details"),
        ).toBeTruthy();
        expect(
          JSON.parse(localStorage.getItem("downloadFailedQueue"))[0].errorCode,
        ).toBe("OUTPUT_NOT_SAVED");
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("removes a successful job immediately after History confirms the entry", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDependencies(true);
      window.electron = {
        invoke: jest.fn(async (channel, url) => {
          if (channel === "download-video") {
            return {
              fileName: "saved.mp4",
              filePath: "/tmp/saved.mp4",
              actualQuality: "Source",
              sourceUrl: url,
            };
          }
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      const { state } = require("../state");
      const { initiateDownload } = require("../downloadManager");

      await initiateDownload("https://example.com/saved", "Source");

      expect(state.downloadJobs).toHaveLength(0);
      expect(localStorage.getItem("downloadCompletedQueue")).toBeNull();
    });
  });

  it("migrates legacy completed jobs once and removes storage only after save", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDependencies(true);
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "load-history") return [];
          if (channel === "save-history") return { success: true, count: 1 };
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      const {
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([
        {
          jobId: "legacy-done",
          url: "https://example.com/legacy",
          title: "Legacy",
          quality: "Source",
          status: "done",
          filePath: "/tmp/legacy.mp4",
        },
      ]);
      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(window.electron.invoke).toHaveBeenCalledWith(
        "save-history",
        expect.arrayContaining([
          expect.objectContaining({ filePath: "/tmp/legacy.mp4" }),
        ]),
      );
      expect(localStorage.getItem("downloadCompletedQueue")).toBeNull();
    });
  });

  it("keeps a recoverable job when History save fails", async () => {
    await jest.isolateModulesAsync(async () => {
      const errorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      mockDependencies(true);
      window.electron = {
        invoke: jest.fn(async (channel) => {
          if (channel === "load-history") return [];
          if (channel === "save-history") {
            return { success: false, error: "disk error" };
          }
          return {};
        }),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      const {
        persistCompletedJobs,
      } = require("../features/queue/repository.js");
      persistCompletedJobs([
        {
          jobId: "legacy-recovery",
          url: "https://example.com/recovery",
          title: "Recovery",
          quality: "Source",
          status: "done",
          filePath: "/tmp/recovery.mp4",
        },
      ]);
      const { state } = require("../state");
      const { initDownloadButton } = require("../downloadManager");
      initDownloadButton();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failedJobs(state)).toEqual([
        expect.objectContaining({
          filePath: "/tmp/recovery.mp4",
          errorCode: "HISTORY_SAVE_FAILED",
        }),
      ]);
      expect(errorSpy).toHaveBeenCalledWith(
        "Failed to migrate completed queue jobs:",
        expect.any(Error),
      );
      errorSpy.mockRestore();
      expect(localStorage.getItem("downloadCompletedQueue")).toBeTruthy();
      expect(document.querySelector("[data-queue-open-recovery]")).toBeTruthy();
      expect(
        document.querySelector("[data-queue-reveal-recovery]"),
      ).toBeTruthy();
    });
  });

  it("clears only the selected error category and restores it with one Undo", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDependencies(true, "error");
      window.electron = {
        invoke: jest.fn(async () => ({})),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      const { state } = require("../state");
      const { showToast } = require("../toast");
      const { showConfirmationDialog } = require("../modals");
      showConfirmationDialog.mockResolvedValue("error");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");
      state.downloadJobs = [
        {
          jobId: "running",
          url: "https://example.com/running",
          quality: "Source",
          status: "running",
        },
        {
          jobId: "pending",
          url: "https://example.com/pending",
          quality: "Source",
          status: "pending",
        },
        {
          jobId: "failed",
          url: "https://example.com/failed",
          quality: "Source",
          status: "failed",
        },
      ];
      initDownloadButton();
      updateQueueDisplay();
      document.getElementById("queue-clear-button").click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.downloadJobs.map((job) => job.jobId)).toEqual([
        "running",
        "pending",
      ]);
      const undo = showToast.mock.calls.find(
        ([message]) => message === "queue.cleared",
      )?.[4];
      expect(undo).toEqual(expect.any(Function));
      undo();
      expect(state.downloadJobs.map((job) => job.jobId)).toEqual([
        "failed",
        "running",
        "pending",
      ]);
    });
  });

  it("keeps active Web Control jobs while clearing and restores inactive jobs", async () => {
    await jest.isolateModulesAsync(async () => {
      mockDependencies(true);
      window.electron = {
        invoke: jest.fn(async () => ({})),
        ipcRenderer: { invoke: jest.fn() },
        on: jest.fn(),
      };
      const { state } = require("../state");
      const {
        handleWebControlDownloaderAction,
      } = require("../downloadManager");
      state.downloadJobs = [
        {
          jobId: "web-running",
          url: "https://example.com/running",
          quality: "Source",
          status: "running",
        },
        {
          jobId: "web-pending",
          url: "https://example.com/pending",
          quality: "Source",
          status: "pending",
        },
        {
          jobId: "web-failed",
          url: "https://example.com/failed",
          quality: "Source",
          status: "failed",
        },
      ];

      const cleared = await handleWebControlDownloaderAction(
        "downloader:clear",
        { target: "all" },
      );
      expect(cleared.jobs.map((job) => job.jobId)).toEqual(["web-running"]);
      expect(cleared.undoClearAvailable).toBe(true);

      const restored = await handleWebControlDownloaderAction(
        "downloader:undo-clear",
      );
      expect(restored.jobs.map((job) => job.jobId)).toEqual([
        "web-pending",
        "web-failed",
        "web-running",
      ]);
      expect(restored.undoClearAvailable).toBe(false);
    });
  });
});

describe("downloadManager active job cancellation", () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  const mockActiveCancellationDependencies = () => {
    jest.doMock("../domElements", () => ({
      urlInput: document.getElementById("url"),
      downloadButton: document.getElementById("download-button"),
      enqueueButton: document.getElementById("enqueue-button"),
      downloadCancelButton: document.getElementById("download-cancel"),
      buttonText: document.querySelector(".button-text"),
      progressBarContainer: document.getElementById("progress-bar-container"),
      progressBar: document.getElementById("progress-bar"),
      openLastVideoButton: document.getElementById("open-last-video"),
      queueStartButton: document.getElementById("queue-start-button"),
      queuePauseButton: document.getElementById("queue-pause-button"),
      queueToggleButton: document.getElementById("queue-toggle-button"),
      queueClearButton: document.getElementById("queue-clear-button"),
      queueRetryFailedButton: document.getElementById(
        "queue-retry-failed-button",
      ),
      historyContainer: null,
    }));
    jest.doMock("../history", () => ({
      addNewEntryToHistory: jest.fn(async () => {}),
      updateDownloadCount: jest.fn(async () => {}),
      getHistoryData: jest.fn(() => []),
    }));
    jest.doMock("../i18n", () => ({
      getLanguage: jest.fn(() => "en"),
      t: jest.fn((key) => key),
    }));
    jest.doMock("../toast", () => ({
      showLoading: jest.fn(),
      showToast: jest.fn(),
      notify: jest.fn(),
    }));
    jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));
  };

  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
  });

  it.each([
    ["continues the pending pool when unpaused", false, 1],
    ["does not continue the pending pool when paused", true, 0],
  ])("%s", async (_label, paused, expectedPendingCalls) => {
    await jest.isolateModulesAsync(async () => {
      const cancelledDownload = deferred();
      const neighbouringDownload = deferred();
      const pendingDownload = deferred();
      const cancelRequest = deferred();
      const targetUrl = "https://example.com/cancel-target";
      const neighbourUrl = "https://example.com/cancel-neighbour";
      const pendingUrl = "https://example.com/cancel-pending";
      const downloads = new Map([
        [targetUrl, cancelledDownload],
        [neighbourUrl, neighbouringDownload],
        [pendingUrl, pendingDownload],
      ]);

      window.electron = {
        invoke: jest.fn((channel, url) => {
          if (channel === "download-video") return downloads.get(url).promise;
          if (channel === "cancel-download-job") return cancelRequest.promise;
          if (channel === "cache-history-preview") {
            return Promise.resolve({ success: false });
          }
          return Promise.resolve({});
        }),
        ipcRenderer: {
          invoke: jest.fn(async (_channel, url) => ({
            success: true,
            title: `Title ${url}`,
          })),
        },
        on: jest.fn(),
      };
      mockActiveCancellationDependencies();

      const { state } = require("../state");
      const {
        initDownloadButton,
        initiateDownload,
        updateQueueDisplay,
      } = require("../downloadManager");

      initDownloadButton();
      state.maxParallelDownloads = 2;
      const targetPromise = initiateDownload(targetUrl, "Source");
      const neighbourPromise = initiateDownload(neighbourUrl, "Source");
      await Promise.resolve();

      state.downloadJobs.push({
        id: "pending-cancel-test",
        jobId: "pending-cancel-test",
        url: pendingUrl,
        quality: "Source",
        status: paused ? "paused" : "pending",
      });
      state.suppressAutoPump = paused;
      state.queuePaused = paused;
      updateQueueDisplay();
      expect(
        state.downloadJobs.some(
          (job) =>
            job.url === pendingUrl &&
            (job.status === "pending" || job.status === "paused"),
        ),
      ).toBe(true);

      const targetJob = activeJobs(state).find((job) => job.url === targetUrl);
      const cancelButton = Array.from(
        document.querySelectorAll("[data-queue-cancel-job]"),
      ).find((button) => button.dataset.jobId === targetJob.jobId);

      expect(cancelButton).toBeTruthy();
      cancelButton.click();
      document
        .querySelector(`[data-job-id="${targetJob.jobId}"]`)
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));

      expect(window.electron.invoke).toHaveBeenCalledWith(
        "cancel-download-job",
        { jobId: targetJob.jobId },
      );
      expect(
        window.electron.invoke.mock.calls.filter(
          ([channel]) => channel === "cancel-download-job",
        ),
      ).toHaveLength(1);

      cancelRequest.resolve({ success: true, cancelled: true });
      await Promise.resolve();
      await Promise.resolve();

      expect(activeJobs(state)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ jobId: targetJob.jobId, url: targetUrl }),
          expect.objectContaining({ url: neighbourUrl }),
        ]),
      );

      cancelledDownload.resolve({ cancelled: true });
      await targetPromise;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(
        activeJobs(state).some((job) => job.jobId === targetJob.jobId),
      ).toBe(false);
      expect(activeJobs(state).some((job) => job.url === neighbourUrl)).toBe(
        true,
      );
      expect(
        window.electron.invoke.mock.calls.filter(
          ([channel, url]) =>
            channel === "download-video" && url === pendingUrl,
        ),
      ).toHaveLength(expectedPendingCalls);

      neighbouringDownload.resolve({ cancelled: true });
      await neighbourPromise;
      if (expectedPendingCalls) {
        pendingDownload.resolve({ cancelled: true });
        await Promise.resolve();
      }
    });
  });
});

describe("downloadManager grouped queue sections", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../downloaderSelectionCard", () => ({
      resolveDownloaderSelection: jest.fn().mockResolvedValue({
        mediaPayload: "Source",
        subtitlePayloads: [],
        summary: { text: "Source" },
      }),
    }));
    localStorage.clear();
    buildDom();
    window.electron = {
      invoke: jest.fn(async () => ({})),
      ipcRenderer: { invoke: jest.fn(async () => ({ success: false })) },
      on: jest.fn(),
    };
  });

  it("renders complete status groups together without completed jobs", () => {
    jest.isolateModules(() => {
      jest.doMock("../domElements", () => ({
        urlInput: document.getElementById("url"),
        downloadButton: document.getElementById("download-button"),
        enqueueButton: document.getElementById("enqueue-button"),
        downloadCancelButton: document.getElementById("download-cancel"),
        buttonText: document.querySelector(".button-text"),
        progressBarContainer: document.getElementById("progress-bar-container"),
        progressBar: document.getElementById("progress-bar"),
        openLastVideoButton: document.getElementById("open-last-video"),
        queueStartButton: document.getElementById("queue-start-button"),
        queuePauseButton: document.getElementById("queue-pause-button"),
        queueToggleButton: document.getElementById("queue-toggle-button"),
        queueClearButton: document.getElementById("queue-clear-button"),
        queueRetryFailedButton: document.getElementById(
          "queue-retry-failed-button",
        ),
        historyContainer: null,
      }));
      jest.doMock("../history", () => ({
        addNewEntryToHistory: jest.fn(async () => {}),
        updateDownloadCount: jest.fn(async () => {}),
        getHistoryData: jest.fn(() => []),
      }));
      jest.doMock("../i18n", () => ({
        getLanguage: jest.fn(() => "en"),
        t: jest.fn((key, params = {}) => {
          if (key.startsWith("queue.pill.")) {
            return `${key}:${params.count || 0}`;
          }
          return key;
        }),
      }));
      jest.doMock("../toast", () => ({
        showLoading: jest.fn(),
        showToast: jest.fn(),
        notify: jest.fn(),
      }));
      jest.doMock("../iconUpdater", () => ({ updateIcon: jest.fn() }));

      const { state } = require("../state");
      const {
        initDownloadButton,
        updateQueueDisplay,
      } = require("../downloadManager");

      initDownloadButton();
      state.downloadJobs = [
        {
          id: "active",
          jobId: "active",
          url: "https://example.com/active",
          quality: "Source",
          status: "running",
        },
        {
          id: "pending",
          jobId: "pending",
          url: "https://example.com/pending",
          quality: "Source",
          status: "pending",
        },
        {
          id: "paused",
          jobId: "paused",
          url: "https://example.com/paused",
          quality: "Source",
          status: "paused",
        },
        {
          id: "failed",
          jobId: "failed",
          url: "https://example.com/failed",
          quality: "Source",
          status: "failed",
        },
        {
          id: "done",
          jobId: "done",
          url: "https://example.com/done",
          quality: "Source",
          status: "done",
        },
      ];
      updateQueueDisplay();

      const allCounter = document.getElementById("queue-total-count");
      expect(allCounter.textContent).toBe("(4)");
      expect(
        document.querySelector(
          '[data-queue-section="pending"] .queue-section__header span',
        ).textContent,
      ).toBe("2");
      expect(
        document.querySelector(
          '[data-queue-section="error"] .queue-section__header span',
        ).textContent,
      ).toBe("1");

      expect(document.querySelector('[data-job-id="pending"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="paused"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="active"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="failed"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="done"]')).toBeNull();

      state.downloadJobs = state.downloadJobs.filter(
        (job) => job.status !== "pending" && job.status !== "paused",
      );
      updateQueueDisplay();

      expect(document.getElementById("queue-total-count").textContent).toBe(
        "(2)",
      );
      expect(
        document.querySelector('[data-queue-section="pending"]'),
      ).toBeNull();
      expect(document.querySelector('[data-job-id="active"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="failed"]')).toBeTruthy();
      expect(document.querySelector('[data-job-id="done"]')).toBeNull();
      expect(
        document.getElementById("download-queue-info").classList,
      ).not.toContain("hidden");

      const historyButton = document.createElement("button");
      historyButton.id = "open-history";
      document.body.append(historyButton);
      const queueButton = document.getElementById("pulse-queue");
      expect(queueButton.hidden).toBe(false);
      queueButton.setAttribute("aria-expanded", "true");
      state.downloadJobs = state.downloadJobs.filter(
        (job) => job.jobId === "failed",
      );
      updateQueueDisplay();
      expect(queueButton.hidden).toBe(false);
      queueButton.focus();
      state.downloadJobs = [];
      updateQueueDisplay();
      expect(queueButton.hidden).toBe(true);
      expect(document.activeElement).toBe(historyButton);
      expect(queueButton.getAttribute("aria-expanded")).toBe("false");
    });
  });
});
