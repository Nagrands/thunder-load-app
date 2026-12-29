const {
  createDownloadRuntime,
  normalizeParallelLimit,
} = require("../download/runtime");

jest.mock("electron-log", () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));
jest.mock("../toolsVersions", () => ({
  getToolsVersions: jest.fn().mockResolvedValue({
    ytDlp: { ok: true },
    ffmpeg: { ok: true },
  }),
}));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function createFixture({ parallelLimit = 2 } = {}) {
  const values = { downloadParallelLimit: parallelLimit };
  const store = {
    get: jest.fn((key, fallback) => values[key] ?? fallback),
    set: jest.fn((key, value) => {
      values[key] = value;
    }),
  };
  const engine = {
    createDownloadToken: jest.fn(() => ({ cancelled: false })),
    downloadMedia: jest.fn(),
    getVideoInfo: jest.fn().mockResolvedValue({
      title: "Fixture",
      formats: [{ format_id: "best" }],
    }),
    getVideoPreview: jest.fn(),
    selectFormatsByQuality: jest.fn(() => ({
      videoFormat: "bestvideo",
      audioFormat: "bestaudio",
      resolution: "1080p",
      fps: 30,
      videoExt: "mp4",
      audioExt: "m4a",
    })),
    stopDownload: jest.fn().mockResolvedValue(1),
  };
  const runtime = createDownloadRuntime({
    store,
    engine,
    getDownloadPath: () => "/tmp",
  });
  return { engine, runtime, store, values };
}

describe("download runtime", () => {
  test("a deferred job reserves the destination without counting as an active download", async () => {
    const { runtime } = createFixture();
    const queue = runtime.enableQueue({});
    try {
      queue.command({ type: "init", jobs: [] });
      expect(runtime.getActiveCount()).toBe(0);
      queue.command({
        type: "add",
        jobs: [
          { url: "https://example.com/a", quality: "Source", deferred: true },
        ],
      });
      await Promise.resolve();
      expect(runtime.isBusy()).toBe(true);
      expect(runtime.getActiveCount()).toBe(0);
      expect(queue.view().jobs).toHaveLength(1);
    } finally {
      await runtime.dispose();
    }
  });

  test("holds the dependency guard through concurrent metadata and download requests", async () => {
    const { runtime, engine } = createFixture();
    const media = deferred();
    const preview = deferred();
    engine.downloadMedia.mockReturnValueOnce(media.promise);
    engine.getVideoPreview.mockReturnValueOnce(preview.promise);
    const job = runtime.start({
      event: {},
      url: "https://example.com/a",
      quality: "Source",
    });
    const info = runtime.getVideoPreview("https://example.com/a");
    const replace = jest.fn().mockResolvedValue("done");
    expect(await runtime.dependencyAccess.change(replace)).toMatchObject({
      code: "dependenciesBusy",
    });
    media.resolve({ filePath: "/tmp/a.mp4", actualQuality: "Source" });
    await job;
    expect(await runtime.dependencyAccess.change(replace)).toMatchObject({
      code: "dependenciesBusy",
    });
    expect(replace).not.toHaveBeenCalled();
    preview.reject(new Error("failed"));
    await info;
    expect(await runtime.dependencyAccess.change(replace)).toBe("done");
  });

  test("prevents new jobs during replacement and releases after failure", async () => {
    const { runtime, engine } = createFixture();
    const update = deferred();
    const work = runtime.dependencyAccess.change(() => update.promise);
    const args = { event: {}, url: "https://example.com/a", quality: "Source" };
    expect(await runtime.start(args)).toMatchObject({
      code: "dependenciesBusy",
    });
    expect(engine.createDownloadToken).not.toHaveBeenCalled();
    update.reject(new Error("failed"));
    await expect(work).rejects.toThrow("failed");
    expect(await runtime.dependencyAccess.use(() => 42)).toBe(42);
  });

  test("normalizes and persists the supported parallel range", () => {
    const { runtime, store } = createFixture();

    expect(normalizeParallelLimit(0)).toBe(1);
    expect(runtime.setParallelLimit(99)).toBe(2);
    expect(runtime.getParallelLimit()).toBe(2);
    expect(store.set).toHaveBeenCalledWith("downloadParallelLimit", 2);
  });

  test("owns parallel jobs and cancels only the requested token", async () => {
    const { engine, runtime } = createFixture();
    const firstMedia = deferred();
    const secondMedia = deferred();
    const tokenA = { cancelled: false };
    const tokenB = { cancelled: false };
    engine.createDownloadToken
      .mockReturnValueOnce(tokenA)
      .mockReturnValueOnce(tokenB);
    engine.downloadMedia
      .mockReturnValueOnce(firstMedia.promise)
      .mockReturnValueOnce(secondMedia.promise);

    const first = runtime.start({
      event: {},
      url: "https://example.com/a",
      quality: "Source",
      jobId: "job-a",
    });
    const second = runtime.start({
      event: {},
      url: "https://example.com/b",
      quality: "Source",
      jobId: "job-b",
    });

    expect(runtime.getActiveCount()).toBe(2);
    await expect(runtime.cancel("job-b")).resolves.toEqual({
      success: true,
      jobId: "job-b",
      cancelled: true,
    });
    expect(engine.stopDownload).toHaveBeenCalledWith(tokenB);
    await expect(
      runtime.start({
        event: {},
        url: "https://example.com/c",
        quality: "Source",
        jobId: "job-c",
      }),
    ).rejects.toThrow("Parallel download limit reached");

    firstMedia.resolve("/tmp/a.mp4");
    secondMedia.resolve("/tmp/b.mp4");
    await Promise.all([first, second]);
    expect(runtime.isBusy()).toBe(false);
    expect(runtime.getActiveCount()).toBe(0);
  });

  test("cancels an in-flight metadata token", async () => {
    const { engine, runtime } = createFixture();
    const info = deferred();
    const token = { cancelled: false };
    engine.createDownloadToken.mockReturnValueOnce(token);
    engine.getVideoInfo.mockReturnValueOnce(info.promise);

    const request = runtime.getVideoInfo("https://example.com/video");
    await expect(
      runtime.cancelVideoInfo({
        url: "https://example.com/video",
        previewOnly: false,
      }),
    ).resolves.toEqual({ success: true, cancelled: true });
    expect(engine.stopDownload).toHaveBeenCalledWith([token]);
    info.resolve({ title: "Fixture", formats: [] });
    await request;
  });

  test("refreshes metadata and verifies the selected subtitle source before downloading", async () => {
    const { engine, runtime } = createFixture();
    const quality = {
      type: "subtitle-only",
      downloadKind: "subtitle",
      subtitleLang: "pt-BR",
      subtitleSource: "manual",
    };
    engine.getVideoInfo.mockResolvedValueOnce({
      title: "Fixture",
      formats: [],
      subtitles: {},
      automatic_captions: { "pt-BR": [] },
    });

    const result = await runtime.start({
      event: {},
      url: "https://example.com/video",
      quality,
    });

    expect(engine.getVideoInfo).toHaveBeenCalledWith(
      "https://example.com/video",
      expect.any(Object),
      { forceRefresh: true },
    );
    expect(result).toMatchObject({
      success: false,
      errorCode: "SUBTITLE_TRACK_UNAVAILABLE",
      retryable: false,
      subtitleFallbackQuality: { ...quality, subtitleSource: "automatic" },
    });
    expect(engine.downloadMedia).not.toHaveBeenCalled();
  });

  test("does not offer a fallback when the other subtitle source lacks that language", async () => {
    const { engine, runtime } = createFixture();
    engine.getVideoInfo.mockResolvedValueOnce({
      title: "Fixture",
      formats: [],
      subtitles: {},
      automatic_captions: { en: [] },
    });

    const result = await runtime.start({
      event: {},
      url: "https://example.com/video",
      quality: {
        type: "subtitle-only",
        downloadKind: "subtitle",
        subtitleLang: "ru",
        subtitleSource: "manual",
      },
    });

    expect(result).toMatchObject({
      success: false,
      errorCode: "SUBTITLE_TRACK_UNAVAILABLE",
      subtitleFallbackQuality: null,
    });
    expect(engine.downloadMedia).not.toHaveBeenCalled();
  });

  test("dispose cancels all owned tokens and is idempotent", async () => {
    const { engine, runtime } = createFixture();
    const media = deferred();
    const token = { cancelled: false };
    engine.createDownloadToken.mockReturnValueOnce(token);
    engine.downloadMedia.mockReturnValueOnce(media.promise);
    const pending = runtime.start({
      event: {},
      url: "https://example.com/a",
      quality: "Source",
      jobId: "job-a",
    });

    await runtime.dispose();
    await runtime.dispose();
    expect(engine.stopDownload).toHaveBeenCalledTimes(1);
    expect(engine.stopDownload).toHaveBeenCalledWith([token]);
    media.resolve("/tmp/a.mp4");
    await pending;
    await expect(
      runtime.start({
        event: {},
        url: "https://example.com/b",
        quality: "Source",
      }),
    ).rejects.toThrow("disposed");
  });
});

test("restart finds the exact partial and retains the original directory, name and formats", async () => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const dir = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "thunder-resume-"),
  );
  const { engine, store } = createFixture();
  const args = {
    event: {},
    url: "https://example.com/test",
    quality: { videoFormatId: "137" },
    jobId: "job-check",
  };
  const target = path.join(dir, "combined_Fixture__key.mkv");
  const partial = path.join(dir, "combined_Fixture__key.fbestvideo.mp4.part");
  const entered = deferred();
  const active = deferred();
  engine.downloadMedia.mockImplementationOnce(({ onResumeTarget }) => {
    onResumeTarget(target);
    entered.resolve();
    return active.promise;
  });
  const first = createDownloadRuntime({
    engine,
    store,
    getDownloadPath: () => dir,
  });
  const work = first.start(args);
  await entered.promise;
  try {
    const next = createDownloadRuntime({
      engine,
      store,
      getDownloadPath: () => "/changed",
    });
    await fs.writeFile(target + ".json", "{}");
    expect(await next.hasPartial(args.jobId)).toBe(false);
    await fs.writeFile(partial, "partial content");
    expect(await next.hasPartial(args.jobId)).toBe(true);
    await fs.unlink(partial);
    expect(await next.hasPartial(args.jobId)).toBe(false);
    engine.getVideoInfo.mockResolvedValue({ title: "Renamed" });
    engine.downloadMedia.mockResolvedValue(target);
    await next.start(args);
    expect(engine.downloadMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({
        downloadPath: dir,
        outputFilename: "Fixture",
        videoFormat: "bestvideo",
        audioFormat: "bestaudio",
      }),
    );
    expect(engine.selectFormatsByQuality).toHaveBeenCalledTimes(1);
  } finally {
    active.resolve(target);
    await work;
    await fs.rm(dir, { recursive: true });
  }
});

test("uses distinct cancellation tokens for a batch and a quality editor on the same URL", async () => {
  const { engine, runtime } = createFixture();
  const url = "https://example.com/selected";
  const loaded = deferred();
  engine.getVideoInfo.mockReturnValue(loaded.promise);
  const batch = runtime.getVideoInfo(url, {
    requestId: "batch",
    background: true,
  });
  const editor = runtime.getVideoInfo(url, { requestId: "editor" });
  const [, token, options] = engine.getVideoInfo.mock.calls[0];
  expect(options.background).toBe(true);
  expect(engine.getVideoInfo.mock.calls[1][1]).not.toBe(token);
  await runtime.cancelVideoInfo({
    url,
    previewOnly: false,
    requestId: "batch",
  });
  expect(engine.stopDownload.mock.calls[0][0][0]).toBe(token);
  loaded.resolve({ title: "Selected", formats: [] });
  await batch;
  await expect(editor).resolves.toMatchObject({ success: true });
});
