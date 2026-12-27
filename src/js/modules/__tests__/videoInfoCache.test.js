/** @jest-environment jsdom */

describe("videoInfoCache", () => {
  beforeEach(() => {
    jest.resetModules();
    delete window.__videoInfoCache;
  });

  it("stores full video info for quality modal reuse", async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        getCachedVideoInfo,
        setCachedVideoInfo,
      } = require("../videoInfoCache");
      const info = {
        success: true,
        title: "Video title",
        thumbnail: "https://cdn.example.com/thumb.jpg",
        formats: [{ format_id: "18", vcodec: "h264", acodec: "aac" }],
      };

      setCachedVideoInfo("https://example.com/watch?v=1", info);

      expect(getCachedVideoInfo("https://example.com/watch?v=1")).toEqual(
        expect.objectContaining({
          title: "Video title",
          thumbnail: "https://cdn.example.com/thumb.jpg",
          formats: info.formats,
        }),
      );
    });
  });

  it("bounds the renderer cache and expires live data earlier", () => {
    const {
      setCachedVideoInfo,
      getCachedVideoInfo,
    } = require("../videoInfoCache");
    const clock = jest.spyOn(Date, "now").mockReturnValue(100);
    try {
      for (let i = 0; i < 51; i++)
        setCachedVideoInfo("https://example.com/" + i, { is_live: i === 1 });
      expect(getCachedVideoInfo("https://example.com/0")).toBeNull();
      clock.mockReturnValue(60100);
      expect(getCachedVideoInfo("https://example.com/1")).toBeNull();
      expect(getCachedVideoInfo("https://example.com/2")).toBeTruthy();
      clock.mockReturnValue(600100);
      expect(getCachedVideoInfo("https://example.com/2")).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
});
