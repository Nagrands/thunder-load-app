const fs = require("fs");
const path = require("path");

function readVersionFromMarkdown(markdown = "") {
  const match = String(markdown).match(/version:\s*([0-9A-Za-z._-]+)/i);
  return match ? match[1] : null;
}

describe("whats-new version", () => {
  test.each(["whats-new.md", "whats-new.en.md"])(
    "%s uses valid media for the current release",
    (file) => {
      const root = path.resolve(__dirname, "../../../..");
      const { version } = require("../../../../package.json");
      const { parseCards } = require("../releaseCards");
      const markdown = fs.readFileSync(path.join(root, file), "utf8");
      parseCards(markdown, version, root, true);
    },
  );

  test("validates current or upcoming notes with the build rules", async () => {
    const { validateVersions } =
      await import("../../../../scripts/build-whats-new.mjs");
    const { version } = require("../../../../package.json");
    const [ru, en] = ["whats-new.md", "whats-new.en.md"].map((file) =>
      readVersionFromMarkdown(
        fs.readFileSync(path.resolve(__dirname, "../../../..", file), "utf8"),
      ),
    );
    expect(() => validateVersions(version, ru, en)).not.toThrow();
  });

  test("english whatsNew stays in sync when present", () => {
    const root = path.resolve(__dirname, "../../../..");
    const mdEnPath = path.join(root, "whats-new.en.md");
    if (!fs.existsSync(mdEnPath)) return;
    const mdEn = fs.readFileSync(mdEnPath, "utf-8");
    const versionEn = readVersionFromMarkdown(mdEn);

    const mdRootPath = path.join(root, "whats-new.md");
    const mdRoot = fs.readFileSync(mdRootPath, "utf-8");
    const versionRoot = readVersionFromMarkdown(mdRoot);

    expect(versionEn).toBe(versionRoot);
  });
});
