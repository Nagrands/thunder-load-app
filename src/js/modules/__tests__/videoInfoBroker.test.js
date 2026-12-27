/** @jest-environment jsdom */

const setupElectron = () => {
  const invoke = jest.fn();
  window.electron = {
    ipcRenderer: { invoke },
  };
  return invoke;
};

describe("videoInfoBroker", () => {
  beforeEach(() => {
    jest.resetModules();
    delete window.__videoInfoCache;
    delete window.__videoInfoBrokerState;
  });

  it("deduplicates parallel preview requests by URL", async () => {
    const invoke = setupElectron();
    invoke.mockResolvedValue({
      success: true,
      title: "Preview title",
      thumbnail: "https://cdn.example.com/thumb.jpg",
      formats: [],
    });

    await jest.isolateModulesAsync(async () => {
      const { getVideoPreview } = require("../videoInfoBroker");

      const [first, second] = await Promise.all([
        getVideoPreview("https://example.com/watch?v=1"),
        getVideoPreview("https://example.com/watch?v=1"),
      ]);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith(
        "get-video-preview",
        "https://example.com/watch?v=1",
      );
      expect(first).toMatchObject({ title: "Preview title", formats: [] });
      expect(second).toMatchObject({ title: "Preview title", formats: [] });
    });
  });

  it("serves preview from cached full info without another IPC request", async () => {
    const invoke = setupElectron();

    await jest.isolateModulesAsync(async () => {
      const { setCachedVideoInfo } = require("../videoInfoCache");
      const { getVideoPreview } = require("../videoInfoBroker");
      setCachedVideoInfo("https://example.com/video", {
        success: true,
        title: "Cached full info",
        thumbnail: "https://cdn.example.com/full.jpg",
        formats: [{ format_id: "137" }],
      });

      const preview = await getVideoPreview("https://example.com/video");

      expect(invoke).not.toHaveBeenCalled();
      expect(preview).toMatchObject({
        title: "Cached full info",
        thumbnail: "https://cdn.example.com/full.jpg",
        formats: [],
      });
    });
  });

  it("deduplicates full info requests and stores the successful result", async () => {
    const invoke = setupElectron();
    invoke.mockResolvedValue({
      success: true,
      title: "Full title",
      formats: [{ format_id: "137" }],
    });

    await jest.isolateModulesAsync(async () => {
      const { getCachedVideoInfo } = require("../videoInfoCache");
      const { getVideoInfo } = require("../videoInfoBroker");

      const [first, second] = await Promise.all([
        getVideoInfo("https://example.com/full"),
        getVideoInfo("https://example.com/full"),
      ]);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/full",
      );
      expect(first).toBe(second);
      expect(getCachedVideoInfo("https://example.com/full")).toMatchObject({
        title: "Full title",
        formats: [{ format_id: "137" }],
      });
    });
  });

  it("fetches full info when only preview metadata is cached", async () => {
    const invoke = setupElectron();
    invoke.mockImplementation((channel) =>
      Promise.resolve(
        channel === "get-video-preview"
          ? {
              success: true,
              title: "Preview only",
              thumbnail: "https://cdn.example.com/preview.jpg",
              formats: [],
            }
          : {
              success: true,
              title: "Full info",
              formats: [{ format_id: "140" }],
            },
      ),
    );

    await jest.isolateModulesAsync(async () => {
      const { getVideoInfo, getVideoPreview } = require("../videoInfoBroker");

      await getVideoPreview("https://example.com/preview-first");
      const info = await getVideoInfo("https://example.com/preview-first");

      expect(invoke).toHaveBeenCalledWith(
        "get-video-preview",
        "https://example.com/preview-first",
      );
      expect(invoke).toHaveBeenCalledWith(
        "get-video-info",
        "https://example.com/preview-first",
      );
      expect(info).toMatchObject({
        title: "Full info",
        formats: [{ format_id: "140" }],
      });
    });
  });

  it("cancels an in-flight preview request by URL", async () => {
    const invoke = setupElectron();
    invoke.mockResolvedValue({ success: true });

    await jest.isolateModulesAsync(async () => {
      const { cancelVideoPreviewRequest } = require("../videoInfoBroker");

      await cancelVideoPreviewRequest("https://example.com/cancel");

      expect(invoke).toHaveBeenCalledWith("cancel-video-info-request", {
        url: "https://example.com/cancel",
        previewOnly: true,
      });
    });
  });

  it("cancels an in-flight full info request by URL", async () => {
    const invoke = setupElectron();
    invoke.mockResolvedValue({ success: true });

    await jest.isolateModulesAsync(async () => {
      const { cancelVideoInfoRequest } = require("../videoInfoBroker");

      await cancelVideoInfoRequest("https://example.com/full-cancel");

      expect(invoke).toHaveBeenCalledWith("cancel-video-info-request", {
        url: "https://example.com/full-cancel",
        previewOnly: false,
      });
    });
  });

  it("isolates batch cancellation from a foreground subscriber and ignores stale cache writes", async () => {
    const invoke = setupElectron();
    const { getVideoInfo } = require("../videoInfoBroker");
    const controller = new AbortController();
    const url = "https://example.com/a";
    let stale;
    invoke
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            stale = resolve;
          }),
      )
      .mockResolvedValue({ success: true, title: "new", formats: [{}] });
    const old = getVideoInfo(url, {
      signal: controller.signal,
      background: true,
    });
    const info = getVideoInfo(url);
    const id = invoke.mock.calls[0][2].requestId;
    controller.abort();
    expect(invoke).toHaveBeenCalledWith("cancel-video-info-request", {
      url,
      requestId: id,
      previewOnly: false,
    });
    await info;
    stale({ success: true, title: "old", formats: [{}] });
    await old;
    expect((await getVideoInfo(url)).title).toBe("new");
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
