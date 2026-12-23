jest.mock("electron", () => ({
  app: { getPath: jest.fn(() => "/tmp/thunder-tests") },
}));

const { createDownloadEngine } = require("../download/engine");
const {
  buildSubtitleDownloadArgs,
  isYtDlpTransientNetworkError,
  shouldRetryYtDlpDownload,
} = createDownloadEngine();

describe("subtitle download resilience", () => {
  test("uses the requested language/source and SRT conversion arguments", () => {
    expect(
      buildSubtitleDownloadArgs({ lang: "pt-BR", source: "automatic" }),
    ).toEqual([
      "--skip-download",
      "--write-auto-subs",
      "--sub-langs",
      "pt-BR",
      "--sub-format",
      "srt/vtt/best",
      "--convert-subs",
      "srt",
      "--no-playlist",
    ]);
  });

  test("retries transient server/network errors for subtitle downloads only", () => {
    const networkError = new Error("ERR_YTDLP_NETWORK_TIMEOUT: timed out");
    const serverError = new Error("ERR_YTDLP_NETWORK_TIMEOUT: HTTP Error 503");
    const rateLimitError = new Error("ERR_YTDLP_RATE_LIMIT: HTTP 429");

    expect(
      isYtDlpTransientNetworkError("HTTP Error 503: Service Unavailable"),
    ).toBe(true);
    expect(
      isYtDlpTransientNetworkError("HTTP Error 429: Too Many Requests"),
    ).toBe(false);
    expect(
      shouldRetryYtDlpDownload("https://example.com/video", networkError, 1),
    ).toBe(false);
    expect(
      shouldRetryYtDlpDownload("https://example.com/video", networkError, 1, {
        retryTransientNetwork: true,
      }),
    ).toBe(true);
    expect(
      shouldRetryYtDlpDownload("https://example.com/video", serverError, 1, {
        retryTransientNetwork: true,
      }),
    ).toBe(true);
    expect(
      shouldRetryYtDlpDownload("https://example.com/video", rateLimitError, 1, {
        retryTransientNetwork: true,
      }),
    ).toBe(false);
    expect(
      shouldRetryYtDlpDownload("https://example.com/video", networkError, 3, {
        retryTransientNetwork: true,
      }),
    ).toBe(false);
  });
});
