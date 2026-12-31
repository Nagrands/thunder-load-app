import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGitHubReleaseNotes,
  readVersionFromMarkdown,
  sharedCardShape,
  validateVersions,
  stripVersionHtmlComment,
} from "./build-whats-new.mjs";

test("only explicitly marked English videos are excluded from shared card checks", () => {
  const demo = {
    title: "Settings",
    body: "<!-- en-only -->\n\nSearch settings.",
    media: { video: true, src: "file:///settings-en.webm" },
  };
  const shared = { ...demo, body: "Shared video." };
  const summary = { summary: true, body: "Other improvements" };
  assert.deepEqual(
    sharedCardShape([shared, demo, summary], "en"),
    sharedCardShape([shared, summary], "ru"),
  );
  assert.notDeepEqual(sharedCardShape([shared], "en"), []);
  assert.throws(() => sharedCardShape([demo], "ru"), /English-only/);
  assert.throws(
    () => sharedCardShape([{ ...demo, media: null }], "en"),
    /English-only/,
  );
  assert.doesNotMatch(buildGitHubReleaseNotes("", demo.body), /en-only/);
});

test("reads and strips the source version marker", () => {
  const markdown = "<!-- version: 2.3.4 -->\n\n# Notes\n";
  assert.equal(readVersionFromMarkdown(markdown), "2.3.4");
  assert.equal(stripVersionHtmlComment(markdown), "# Notes\n");
});

test("builds bilingual GitHub notes with stable markers and demoted titles", () => {
  const output = buildGitHubReleaseNotes("# Новое\n\nRU\n", "# New\n\nEN\n");
  assert.match(output, /<!-- release-notes:ru -->\n### Новое/);
  assert.match(output, /<!-- release-notes:en -->\n### New/);
  assert.doesNotMatch(output, /version:/i);
  assert.equal((output.match(/release-notes:ru/g) || []).length, 2);
  assert.equal((output.match(/release-notes:en/g) || []).length, 2);
});

import releaseCards from "../src/js/app/releaseCards.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("local release media stays out of GitHub notes and unsafe paths fail", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "thunder-cards-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = "assets/whats-new/1.2.3";
  fs.mkdirSync(path.join(root, dir), { recursive: true });
  const parse = (name, strict = true) =>
    releaseCards.parseCards(
      "## Test\nDetails\n![Example](" +
        dir +
        "/" +
        name +
        ")\n## Other improvements\n- Fix",
      "1.2.3",
      root,
      strict,
    );
  for (const file of ["a.webm", "b.png", "c.jpg", "d.webp"]) {
    fs.writeFileSync(path.join(root, dir, file), "fixture");
    const [card, summary] = parse(file);
    assert.equal(card.media.video, file === "a.webm");
    assert.equal(card.body, "Details");
    assert.ok(summary.summary);
  }
  for (const file of ["../a.webm", "a.gif", "a.mp4", "missing.png"])
    assert.throws(() => parse(file));
  assert.equal(parse("missing.png", false)[0].media, null);
  assert.equal(releaseCards.parseCards("| A | B |", "1.2.3", root).length, 0);
  assert.doesNotMatch(
    buildGitHubReleaseNotes("## A\n![Example](" + dir + "/a.webm)", "## B"),
    /assets/,
  );
});

test("drafts accept only the current or next patch in both languages", () => {
  const check = (v, en = v) => validateVersions("1.8.9", v, en);
  check("1.8.9");
  check("1.8.10");
  assert.throws(() => check("1.8.9", "1.8.10"), /mismatch/);
  for (const version of [
    "1.8.8",
    "1.8.11",
    "1.9.0",
    "1.8.10-beta",
    "1.8.010",
  ]) {
    assert.throws(() => check(version), /expected/);
  }
});

test("patch preflight and publishing require opposite sides of the bump", () => {
  const check = (version, mode) =>
    validateVersions(version, "1.8.3", "1.8.3", mode);
  check("1.8.2", "--next-patch");
  assert.throws(() => check("1.8.2", "--current"), /expected 1.8.2/);
  check("1.8.3", "--current");
  assert.throws(() => check("1.8.3", "--next-patch"), /expected 1.8.4/);
  assert.throws(() => check("1.8.3", "--typo"), /Unknown/);
});
