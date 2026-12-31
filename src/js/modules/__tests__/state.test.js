/** @jest-environment jsdom */

const buildDom = () => {
  document.body.innerHTML = `
    <input id="url" type="text" />
    <button id="download-button" type="button"></button>
    <button id="download-more"></button>
    <button id="enqueue-button" type="button"></button>
    <button id="download-cancel" type="button"></button>
  `;
};

describe("state", () => {
  beforeEach(() => {
    jest.resetModules();
    buildDom();
    localStorage.clear();
  });

  test("disables the split button and closes its menu when the URL is cleared", async () => {
    jest.doMock("../downloaderAvailability.js", () => ({
      isDownloaderAvailable: () => true,
    }));
    jest.doMock("../validation.js", () => ({
      isValidUrl: Boolean,
      isSupportedUrl: () => true,
    }));
    const { updateButtonState } = await import("../state.js");
    const more = document.getElementById("download-more");
    const hidePopover = jest.fn();
    Object.defineProperty(more, "popoverTargetElement", {
      value: { hidePopover },
    });
    document.getElementById("url").value = "https://example.com/video";
    updateButtonState();
    expect(more.disabled).toBe(false);
    expect(hidePopover).not.toHaveBeenCalled();
    document.getElementById("url").value = "";
    updateButtonState();
    expect(more.disabled).toBe(true);
    expect(more.getAttribute("aria-disabled")).toBe("true");
    expect(hidePopover).toHaveBeenCalledTimes(1);
  });

  test("keeps download actions disabled when downloader is unavailable", async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("../validation.js", () => ({
        isValidUrl: jest.fn(() => true),
        isSupportedUrl: jest.fn(() => true),
      }));
      jest.doMock("../features/queue/store.js", () => ({
        getActiveDownloadJobs: jest.fn(() => []),
      }));
      jest.doMock("../downloaderAvailability.js", () => ({
        isDownloaderAvailable: jest.fn(() => false),
      }));

      const { updateButtonState } = await import("../state.js");
      document.getElementById("url").value = "https://example.com/video";

      updateButtonState();

      expect(document.getElementById("download-button").disabled).toBe(true);
      expect(
        document
          .getElementById("download-button")
          .getAttribute("aria-disabled"),
      ).toBe("true");
      expect(document.getElementById("download-more").disabled).toBe(true);
      expect(document.getElementById("enqueue-button").disabled).toBe(true);
      expect(
        document.getElementById("enqueue-button").getAttribute("aria-disabled"),
      ).toBe("true");
    });
  });

  test("marks history as not hydrated by default", async () => {
    const { state } = await import("../state.js");

    expect(state.historyHydrated).toBe(false);
    expect(state).not.toHaveProperty("activeDownloads");
    expect(state).not.toHaveProperty("downloadQueue");
    expect(state).not.toHaveProperty("failedDownloads");
    expect(state).not.toHaveProperty("completedDownloads");
  });
});
