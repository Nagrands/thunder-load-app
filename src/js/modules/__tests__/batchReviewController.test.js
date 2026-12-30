/** @jest-environment jsdom */

function buildDom() {
  const template = require("node:fs").readFileSync(
    require("node:path").resolve(
      process.cwd(),
      "templates/partials/main-view/batch-review.njk",
    ),
    "utf8",
  );
  document.body.innerHTML =
    '<span id="downloader-output-summary">MP4 · H.264</span>' + template;
}

describe("batch review controller", () => {
  let controller;
  let getVideoPreviewMock;
  let getVideoInfoMock;

  test("opens a pasted group without changing the selection", () => {
    controller.openBatch({
      text: "https://example.com/a\nhttps://example.com/b",
    });
    const toggle = document.querySelector(".batch-disclosure");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      document.querySelector('[data-ui="source-summary"]').textContent,
    ).toContain("batch.sourceLinks:{} · 2");
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    expect(
      document.querySelector('[data-action="batch-review-download"]').disabled,
    ).toBe(false);
  });

  test("imports a local link list through the same review model", async () => {
    controller.openBatch({ text: "" });
    const input = document.querySelector('[data-ui="batch-file"]');
    Object.defineProperty(input, "files", {
      value: [
        {
          size: 42,
          text: async () => "https://example.com/a\nhttps://example.com/b",
        },
      ],
    });
    input.dispatchEvent(new Event("change"));
    await Promise.resolve();
    expect(
      document
        .querySelector("#batch-review-panel")
        .classList.contains("is-folded"),
    ).toBe(false);
    expect(
      document.querySelector('[data-ui="source-summary"]').textContent,
    ).toContain("batch.sourceLinks:{} · 2");
  });

  beforeEach(() => {
    jest.resetModules();
    buildDom();
    getVideoPreviewMock = jest.fn().mockResolvedValue({
      success: true,
      title: "Resolved title",
      duration: 125,
      thumbnail: "https://example.com/thumb.jpg",
      uploader: "Example channel",
    });
    getVideoInfoMock = jest.fn().mockResolvedValue({
      title: "Resolved title",
      thumbnail: "https://example.com/thumb.jpg",
      success: true,
      formats: [
        {
          format_id: "137",
          ext: "mp4",
          height: 1080,
          vcodec: "avc1",
          acodec: "none",
        },
        {
          format_id: "140",
          ext: "m4a",
          vcodec: "none",
          acodec: "mp4a",
          abr: 128,
        },
      ],
      subtitles: [{ lang: "ru", formats: [] }],
      automatic_captions: [{ lang: "en", formats: [] }],
    });
    jest.doMock("../videoInfoBroker.js", () => ({
      getVideoPreview: getVideoPreviewMock,
      getVideoInfo: getVideoInfoMock,
    }));
    jest.doMock("../i18n.js", () => ({
      t: (key, vars = {}) => `${key}:${JSON.stringify(vars)}`,
    }));
    jest.doMock("../validation.js", () => ({
      isValidUrl: (url) => /^https?:\/\//.test(url),
      isSupportedUrl: (url) => !url.includes("unsupported"),
    }));
    const module = require("../features/batchReview/controller.js");
    controller = module.initBatchReviewController();
  });

  afterEach(() => controller?.dispose());

  test("switching editors cannot deselect a row after a cancelled request", async () => {
    controller.openPlaylist({
      items: [
        { id: "a", url: "https://example.com/a" },
        { id: "b", url: "https://example.com/b" },
      ],
    });
    let reject;
    getVideoInfoMock.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const edit = (id) =>
      document
        .querySelector(
          '[data-action="batch-review-edit-quality"][data-item-id="' +
            id +
            '"]',
        )
        .click();
    edit("playlist-0");
    edit("playlist-1");
    reject(Error("aborted"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      document.querySelector('input[data-item-id="playlist-0"]').checked,
    ).toBe(true);
  });

  test("quality labels preserve stream IDs without guessing bitrate", () => {
    const { qualityCaption } = require("../downloadQualityOptions.js");
    const audio = qualityCaption(
      {
        kind: "audio",
        fmt: { ext: "m4a", acodec: "mp4a.40.2", format_id: "140" },
      },
      (key) => key,
    );
    expect(audio.primary).toBe("M4A");
    expect(audio.full).toContain("#140");
    expect(audio.secondary).toBe("AAC");
    const mp3 = qualityCaption(
      {
        kind: "audio",
        source: "mp3",
        title: "MP3",
        meta: "Best available audio",
        fmt: { abr: 131.732 },
      },
      (key, { rate }) => (key === "batch.rate" ? rate + " kbps" : key),
    );
    expect(mp3.secondary).toBe("132 kbps");
    expect(mp3.full).toContain("Best available audio");
    const video = qualityCaption(
      {
        kind: "video",
        fmt: { ext: "mp4", height: 1080, vcodec: "avc1", fps: 60 },
      },
      (key) => key,
    );
    expect(video.primary).toBe("1080p · MP4");
    expect(video.secondary).toBe("H.264 · 60 FPS");
  });

  test("a preview without formats requires manual selection", async () => {
    getVideoInfoMock.mockResolvedValueOnce({ success: true, formats: [] });
    const pending = controller.openBatch({ text: "https://example.com/a" });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const box = document.querySelector("input[type=checkbox]");
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    box.click();
    document.querySelector('[data-action="batch-review-download"]').click();
    expect((await pending).urls).toEqual(["https://example.com/a"]);
  });
  test("rejects single-label hosts before starting checks", () => {
    controller.openBatch({ text: "https://tooltips/" });
    expect(document.querySelector("input[type=checkbox]").disabled).toBe(true);
    expect(
      document.querySelector('[data-action="batch-review-download"]').disabled,
    ).toBe(true);
  });

  test("reviews batch links and resolves the selected action", async () => {
    const pending = controller.openBatch({
      text: [
        "https://example.com/a",
        "https://example.com/a",
        "https://unsupported.example/b",
      ].join("\n"),
    });

    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(3);
    expect(
      document.querySelectorAll(".batch-review-item.is-unavailable"),
    ).toHaveLength(2);
    expect(
      document.querySelector('[data-ui="batch-review-issues"]').textContent,
    ).toContain('"duplicates":1');
    expect(
      document.querySelector('[data-ui="batch-review-count"]').textContent,
    ).toContain('"selected":1,"total":1');
    expect(
      document.querySelector('[data-ui="batch-review-download-label"]')
        .textContent,
    ).toContain('"count":1');
    expect(
      document
        .querySelector('[data-ui="batch-review-list"]')
        .classList.contains("batch-review-panel__list--grid"),
    ).toBe(false);
    document.querySelector('[data-action="batch-review-enqueue"]').click();

    await expect(pending).resolves.toEqual({
      mode: "batch",
      urls: ["https://example.com/a"],
      items: [
        {
          url: "https://example.com/a",
          mediaPayload: expect.objectContaining({
            type: "profile-intent",
            targetHeight: 1080,
          }),
          subtitlePayloads: [],
        },
      ],
      action: "enqueue",
    });
  });

  test("loads titles and thumbnails for batch links", async () => {
    const pending = controller.openBatch({ text: "https://example.com/a" });

    await new Promise((resolve) => setTimeout(resolve, 120));

    const row = document.querySelector(".batch-review-item");
    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "https://example.com/a",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(row.querySelector("strong").textContent).toBe("Resolved title");
    expect(row.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.com/thumb.jpg",
    );
    expect(row.classList.contains("is-loading")).toBe(false);
    expect(row.querySelector(".batch-review-item__badge--loading")).toBeNull();

    controller.cancel();
    await expect(pending).resolves.toBeNull();
  });

  test("debounces metadata requests while the batch text changes", async () => {
    const input = document.querySelector('[data-ui="batch-review-input"]');
    const pending = controller.openBatch({ text: "" });

    input.value = "https://example.com/a";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.value = "https://example.com/b";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(getVideoInfoMock).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 520));

    expect(getVideoInfoMock).toHaveBeenCalledTimes(1);
    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "https://example.com/b",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    controller.cancel();
    await expect(pending).resolves.toBeNull();
  });

  test("filters items by availability", async () => {
    const pending = controller.openBatch({
      text: [
        "https://example.com/a",
        "https://example.com/a",
        "https://unsupported.example/b",
      ].join("\n"),
    });

    const problems = document.querySelector('[data-filter="problems"]');
    problems.click();
    expect(problems.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(2);

    document.querySelector('[data-filter="available"]').click();
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(1);

    document.querySelector('[data-filter="all"]').click();
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(3);

    controller.cancel();
    await expect(pending).resolves.toBeNull();
  });

  test("playlist mode uses compact rows and hides the source panel", async () => {
    const pending = controller.openPlaylist({
      items: [{ id: "a", url: "https://example.com/a", title: "Alpha" }],
    });

    expect(
      document
        .getElementById("batch-review-panel")
        .classList.contains("is-playlist"),
    ).toBe(true);
    expect(
      document
        .querySelector('[data-ui="batch-review-list"]')
        .classList.contains("batch-review-panel__list--grid"),
    ).toBe(false);
    expect(
      document.querySelector('[data-ui="batch-review-input-wrap"]').hidden,
    ).toBe(true);

    controller.cancel();
    await expect(pending).resolves.toBeNull();
  });

  test("search does not clear hidden playlist selections", async () => {
    const pending = controller.openPlaylist({
      sourceUrl: "https://example.com/playlist",
      items: [
        { id: "a", url: "https://example.com/a", title: "Alpha" },
        { id: "b", url: "https://example.com/b", title: "Beta" },
      ],
    });
    const search = document.querySelector('[data-ui="batch-review-search"]');
    search.value = "Alpha";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(1);

    document.querySelector('[data-action="batch-review-download"]').click();
    await expect(pending).resolves.toEqual({
      mode: "playlist",
      urls: ["https://example.com/a", "https://example.com/b"],
      items: [
        {
          url: "https://example.com/a",
          mediaPayload: expect.objectContaining({
            type: "profile-intent",
            targetHeight: 1080,
          }),
          subtitlePayloads: [],
        },
        {
          url: "https://example.com/b",
          mediaPayload: expect.objectContaining({
            type: "profile-intent",
            targetHeight: 1080,
          }),
          subtitlePayloads: [],
        },
      ],
      action: "download",
    });
  });

  test("loads item formats on demand and returns custom media and subtitle payloads", async () => {
    const pending = controller.openPlaylist({
      items: [{ id: "a", url: "https://example.com/a", title: "Alpha" }],
    });
    document.querySelector(".batch-review-item__settings").click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getVideoInfoMock).toHaveBeenCalledWith(
      "https://example.com/a",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    const audio = document.querySelector('[data-profile-part="audio"]');
    audio.value = "audio-140";
    audio.dispatchEvent(new Event("change", { bubbles: true }));
    const subtitles = document.querySelector('[data-profile-part="subtitles"]');
    subtitles.value = "subtitle-manual-ru";
    subtitles.dispatchEvent(new Event("change", { bubbles: true }));

    document.querySelector('[data-action="batch-review-enqueue"]').click();
    await expect(pending).resolves.toMatchObject({
      items: [
        {
          url: "https://example.com/a",
          mediaPayload: {
            type: "pair",
            videoFormatId: "137",
            audioFormatId: "140",
          },
          subtitlePayloads: [
            {
              type: "subtitle-only",
              subtitleLang: "ru",
              subtitleSource: "manual",
            },
          ],
        },
      ],
    });
  });

  test("preserves explicit subtitle-off and MP3 while inheriting a new height", async () => {
    const pending = controller.openBatch({
      text: "https://example.com/a https://example.com/b",
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    function change(selector, value) {
      const field = document.querySelector(selector);
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    change('[data-ui="batch-review-subtitles"]', "ru");
    document.querySelectorAll(".batch-review-item__settings")[0].click();
    change('[data-profile-part="subtitles"]', "subtitle-off");
    document.querySelectorAll(".batch-review-item__settings")[1].click();
    change('[data-profile-part="audio"]', "audio-mp3-140");
    change('[data-ui="batch-review-quality"]', "720p");
    expect(
      document.querySelector(".batch-review-item__meta").textContent,
    ).toContain("quality.profile.replaced");
    document.querySelector('[data-action="batch-review-download"]').click();
    await expect(pending).resolves.toMatchObject({
      items: [
        { mediaPayload: { targetHeight: 720 }, subtitlePayloads: [] },
        {
          mediaPayload: { type: "audio-only", audioExt: "mp3" },
          subtitlePayloads: [{ subtitleLang: "ru" }],
        },
      ],
    });
  });

  test("paginates large lists and cancel leaves no committed draft", async () => {
    const items = Array.from({ length: 205 }, (_, index) => ({
      id: String(index),
      url: `https://example.com/${index}`,
      title: `Item ${index}`,
    }));
    const pending = controller.openPlaylist({ items });
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(100);
    document.querySelector('[data-action="batch-review-next"]').click();
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(100);
    document.querySelector('[data-action="batch-review-cancel"]').click();
    await expect(pending).resolves.toBeNull();
  });

  test("reset closes an open review and discards its draft", async () => {
    const pending = controller.openBatch({ text: "https://example.com/a" });

    controller.reset("url-changed");

    await expect(pending).resolves.toBeNull();
    expect(document.getElementById("batch-review-panel").hidden).toBe(true);
    expect(controller.getDraft()).toBeNull();
  });

  test("checks the whole group even when collapsed or filtered", async () => {
    const text = Array.from(
      { length: 105 },
      (_, i) => "https://example.com/" + i,
    ).join(" ");
    const pending = controller.openBatch({ text });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getVideoInfoMock).toHaveBeenCalledTimes(105);
    const input = document.querySelector('[data-ui="batch-review-search"]');
    input.value = "104";
    input.dispatchEvent(new Event("input"));
    expect(getVideoInfoMock).toHaveBeenCalledTimes(105);
    controller.cancel();
    await pending;
  });

  test("closing a batch aborts outstanding work without starting preview fallbacks", async () => {
    let finish;
    getVideoInfoMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = controller.openBatch({ text: "https://example.com/a" });
    const options = getVideoInfoMock.mock.calls[0][1];
    expect(options.background).toBe(true);
    controller.cancel();
    expect(options.signal.aborted).toBe(true);
    finish({ success: false });
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getVideoPreviewMock).not.toHaveBeenCalled();
  });

  test("expands mixed links and retains a shared video when a group is cleared", async () => {
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      title: "Group",
      isPlaylist: true,
      playlistItems: [
        { url: "https://example.org/shared", id: "same" },
        { url: "https://example.org/other", id: "other" },
      ],
    });
    const result = controller.openBatch({
      text: "https://example.org/list\nhttps://example.org/shared",
    });
    await new Promise((resolve) => setTimeout(resolve, 130));
    const groups = document.querySelectorAll('[data-action="select-group"]');
    expect(groups).toHaveLength(2);
    expect(document.querySelectorAll(".batch-review-item")).toHaveLength(3);
    groups[0].click();
    document.querySelector('[data-action="batch-review-download"]').click();
    expect((await result).urls).toEqual(["https://example.org/shared"]);
  });

  test("editing a playlist retains its unchecked position and selects only new entries", async () => {
    const sourceUrl = "https://example.com/playlist";
    const pending = controller.openPlaylist({
      sourceUrl,
      title: "Travel",
      items: [
        { url: "https://example.com/a" },
        { url: "https://example.com/b" },
      ],
    });
    const q = (s) => document.querySelector(s);
    q(".batch-review-item input").click();
    q('[data-action="edit-links"]').click();
    const input = q('[data-ui="batch-review-input"]');
    expect(input.value).toBe(sourceUrl);
    expect(q('[data-ui="batch-file"]').hidden).toBe(true);
    input.value = "https://example.com/c";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(input.value).toBe(sourceUrl);
    q('[data-action="edit-links"]').click();
    input.value += "\nhttps://example.com/c";
    q('[data-action="apply-links"]').click();
    expect(q('[data-ui="batch-review-input-wrap"]').hidden).toBe(true);
    q('[data-action="batch-review-download"]').click();
    expect((await pending).urls).toEqual([
      "https://example.com/b",
      "https://example.com/c",
    ]);
  });
  test("search and profile menus close on Escape without cancelling the batch", () => {
    controller.openBatch({
      text: "https://example.com/a https://example.com/b",
    });
    const q = (s) => document.querySelector(s);
    const search = q('[data-action="toggle-search"]');
    search.click();
    expect(q("#batch-search-tools").hidden).toBe(false);
    q('[data-action="filters"]').click();
    const profile = q('[data-action="profile"]');
    profile.click();
    expect(q('[data-menu="filters"]').hidden).toBe(true);
    expect(q('[data-menu="profile"]').hidden).toBe(false);
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(document.activeElement).toBe(profile);
    expect(q("#batch-review-panel").hidden).toBe(false);
  });
  test("a linked playlist replaces only its video source", async () => {
    controller.openBatch({
      text: "https://www.youtube.com/watch?v=abc&list=PLabc\nhttps://example.com/b",
    });
    getVideoInfoMock.mockResolvedValueOnce({
      success: true,
      isPlaylist: true,
      title: "Group",
      playlistItems: [{ url: "https://example.org/c" }],
    });
    document.querySelector('[data-action="open-playlist"]').click();
    await new Promise((resolve) => setTimeout(resolve, 130));
    expect(document.querySelector('[data-ui="batch-review-input"]').value).toBe(
      "https://www.youtube.com/playlist?list=PLabc\nhttps://example.com/b",
    );
    expect(document.querySelectorAll(".batch-group")).toHaveLength(2);
  });
});
