const {
  canonicalizeBatchUrl,
  extractBatchUrls,
  normalizePlaylistItems,
  parseBatchText,
} = require("../features/batchReview/model");

describe("batch review model", () => {
  test("extracts links from mixed text and preserves order", () => {
    expect(
      extractBatchUrls(
        "first https://example.com/a\nhttps://example.com/b; ignored",
      ),
    ).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  test("canonicalizes YouTube and tracking parameters", () => {
    expect(
      canonicalizeBatchUrl("https://youtu.be/demo?si=tracking&utm_source=x"),
    ).toBe("https://www.youtube.com/watch?v=demo");
  });

  test("separates valid, duplicate, and unsupported links", () => {
    const result = parseBatchText(
      [
        "https://example.com/a?utm_source=test",
        "https://example.com/a",
        "https://unsupported.example/file",
      ].join("\n"),
      {
        isValidUrl: (url) => url.startsWith("https://"),
        isSupportedUrl: (url) => !url.includes("unsupported"),
      },
    );

    expect(result.valid.map((item) => item.url)).toEqual([
      "https://example.com/a",
    ]);
    expect(result.duplicates).toHaveLength(1);
    expect(result.unsupported).toHaveLength(1);
  });

  test("normalizes playlist metadata and retains unavailable rows", () => {
    expect(
      normalizePlaylistItems([
        { id: "a", url: "https://example.com/a", title: "A" },
        { id: "private", url: "", title: "Private", available: false },
      ]),
    ).toEqual([
      expect.objectContaining({ id: "a", index: 1, available: true }),
      expect.objectContaining({
        id: "private",
        index: 2,
        url: "",
        available: false,
      }),
    ]);
  });

  test("handles an empty and a 250-link batch", () => {
    expect(parseBatchText("").valid).toEqual([]);
    const text = Array.from(
      { length: 250 },
      (_, index) => `https://example.com/${index}`,
    ).join("\n");
    expect(parseBatchText(text).valid).toHaveLength(250);
  });
});

test("independent positions share one download across groups", () => {
  const {
    playlistRows,
    uniqueSelection,
  } = require("../features/batchReview/model.js");
  const entry = { id: "same", url: "https://example.com/a" };
  const rows = [
    ...playlistRows([entry, entry], "a"),
    ...playlistRows([entry], "b"),
  ];
  const selected = new Set(rows.map((i) => i.id));
  expect(selected.size).toBe(3);
  expect(uniqueSelection(rows, selected)).toEqual([rows[0]]);
  selected.delete(rows[0].id);
  selected.delete(rows[1].id);
  expect(uniqueSelection(rows, selected)).toEqual([rows[2]]);
});

test("editing sources keeps selection per group and selects only new unique downloads", () => {
  const {
    playlistRows,
    reconcileSources,
    uniqueSelection,
  } = require("../features/batchReview/model");
  const sourceKey = "https://example.org/list";
  const rows = playlistRows(
    Array.from({ length: 37 }, (_, i) => ({ url: "https://example.org/" + i })),
    "original",
    "Playlist",
  ).map((row) => ({ ...row, sourceKey }));
  const selected = new Set(rows.slice(0, 15).map((row) => row.id));
  const parsed = parseBatchText(
    [
      sourceKey,
      ...[0, 40, 41, 42, 43].map((n) => "https://example.org/" + n),
    ].join("\n"),
  );
  const next = reconcileSources(parsed, rows, selected);
  expect(uniqueSelection(next.rows, next.selected)).toHaveLength(19);
  expect(next.selected.has(next.rows[15].id)).toBe(false);
  next.rows.at(-1).title = "Resolved title";
  const reordered = reconcileSources(
    parseBatchText("https://example.org/43\n" + sourceKey),
    next.rows,
    next.selected,
  );
  expect(reordered.rows[0].title).toBe("Resolved title");
  expect(reordered.selected.size).toBe(16);
});
