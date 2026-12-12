const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
let mockRoot;

jest.mock("../toolsPaths", () => ({
  getDefaultToolsDir: () => mockRoot,
  getEffectiveToolsDir: () => mockRoot,
  getExecName: (name) => name,
}));

const {
  createScratch,
  expiredScratch,
  measureStorage,
} = require("../dependencyStorage");
const { verifyReleaseAsset } = require("../dependencyBackups");

describe("installer storage", () => {
  beforeEach(() => {
    mockRoot = fs.mkdtempSync(path.join(os.tmpdir(), "thunder-cache-test-"));
  });
  afterEach(() => fs.rmSync(mockRoot, { recursive: true, force: true }));

  test("counts and clears only expired installer workspaces", async () => {
    const old = await createScratch();
    const fresh = await createScratch();
    const unrelated = path.join(path.dirname(old), "documents");
    fs.mkdirSync(unrelated);
    fs.writeFileSync(path.join(old, "artifact"), "12345");
    fs.writeFileSync(path.join(mockRoot, "deno"), "app");
    for (const dir of [old, unrelated]) fs.utimesSync(dir, 1, 1);
    const usage = await measureStorage(new Map());
    expect(usage).toMatchObject({
      installed: 3,
      temporary: 5,
      backups: 0,
      writable: true,
    });
    expect(usage.free).toBeGreaterThan(0);
    expect(await expiredScratch(true)).toBe(5);
    expect(fs.existsSync(old)).toBe(false);
    for (const dir of [fresh, unrelated]) expect(fs.existsSync(dir)).toBe(true);
  });

  test("checks the matching GitHub asset and rejects mismatches", async () => {
    const file = path.join(mockRoot, "test");
    fs.writeFileSync(file, "actual");
    const url =
      "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";
    const digest =
      "sha256:" + crypto.createHash("sha256").update("actual").digest("hex");
    const api = async () => ({ assets: [{ name: "yt-dlp", digest }] });
    expect(await verifyReleaseAsset(url, file, api)).toBe(true);
    fs.writeFileSync(file, "modified");
    await expect(verifyReleaseAsset(url, file, api)).rejects.toThrow(
      "checksum",
    );
    expect(await verifyReleaseAsset(url, file, async () => ({}))).toBe(false);
  });
});
