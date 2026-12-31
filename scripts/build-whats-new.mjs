import cards from "../src/js/app/releaseCards.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(process.cwd());
const rootWhatsNewPath = path.join(root, "whats-new.md");
const rootWhatsNewEnPath = path.join(root, "whats-new.en.md");
const buildDir = path.join(root, "build");
const releaseNotesPath = path.join(buildDir, "release-notes.md");
const releaseNotesEnPath = path.join(buildDir, "release-notes.en.md");
const githubReleaseNotesPath = path.join(buildDir, "github-release-notes.md");
const pkgPath = path.join(root, "package.json");

function fail(message) {
  console.error(`[whats-new:build] ${message}`);
  process.exit(1);
}

function readFileSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    return null;
  }
}

export function readVersionFromMarkdown(markdown = "") {
  const match = String(markdown).match(/version:\s*([0-9A-Za-z._-]+)/i);
  return match ? match[1] : null;
}

export function stripVersionHtmlComment(markdown = "") {
  return String(markdown).replace(/^\s*<!--\s*version:.*?-->\s*\n?/i, "");
}

function demoteTitleHeading(markdown = "") {
  return cards
    .textOnly(String(markdown))
    .replace(/^<!-- en-only -->\r?\n\r?\n?/gm, "")
    .replace(/^#\s+/m, "### ");
}

export function sharedCardShape(parsed, language) {
  return parsed
    .filter((card) => {
      if (!/^<!-- en-only -->(?:\r?\n|$)/.test(card.body)) return true;
      if (
        language !== "en" ||
        !card.media?.video ||
        !card.media.src.endsWith("-en.webm")
      )
        throw new Error("Expected an English-only video: " + card.title);
      return false;
    })
    .map((card) => [card.summary, card.media?.video]);
}

export function buildGitHubReleaseNotes(ruNotes, enNotes) {
  return [
    "## Русский",
    "<!-- release-notes:ru -->",
    demoteTitleHeading(ruNotes).trim(),
    "<!-- /release-notes:ru -->",
    "",
    "## English",
    "<!-- release-notes:en -->",
    demoteTitleHeading(enNotes).trim(),
    "<!-- /release-notes:en -->",
    "",
  ].join("\n");
}

export function validateVersions(current, ru, en, mode = "") {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(current);
  const next = match && `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
  if (!["", "--current", "--next-patch"].includes(mode))
    throw new Error("Unknown version mode: " + mode);
  if (ru !== en)
    throw new Error(
      `Version mismatch: whats-new.md=${ru}, whats-new.en.md=${en}`,
    );
  const allowed =
    mode === "--current"
      ? [current]
      : mode === "--next-patch"
        ? [next]
        : [current, next];
  if (!ru || !allowed.includes(ru))
    throw new Error(
      `Notes version ${ru}, expected ${allowed.filter(Boolean).join(" or ")} (package.json=${current})`,
    );
}

function readNotes(sourcePath) {
  const markdown = readFileSafe(sourcePath);
  if (!markdown) fail(`Missing or empty file: ${sourcePath}`);
  const version = readVersionFromMarkdown(markdown);
  if (!version) fail(`Unable to find version in ${sourcePath}`);
  const releaseNotes = stripVersionHtmlComment(markdown);
  const heading = releaseNotes.match(/^# (.+)$/m)?.[1];
  if (heading?.trim().split(/\s+/).pop() !== version)
    fail(`Expected title ending in ${version} in ${sourcePath}`);
  return { releaseNotes, version };
}

function main() {
  const pkg = JSON.parse(readFileSafe(pkgPath) || "{}");
  if (!pkg.version) fail(`Unable to read version from ${pkgPath}`);
  const ruResult = readNotes(rootWhatsNewPath);
  const enResult = readNotes(rootWhatsNewEnPath);
  const rootVersion = ruResult.version;
  try {
    validateVersions(
      pkg.version,
      rootVersion,
      enResult.version,
      process.argv.slice(2).join(" "),
    );
  } catch (error) {
    fail(error.message);
  }

  const shape = ({ releaseNotes, version }, language) =>
    sharedCardShape(
      cards.parseCards(releaseNotes, version, root, true),
      language,
    );
  if (
    JSON.stringify(shape(ruResult, "ru")) !==
    JSON.stringify(shape(enResult, "en"))
  )
    fail("Release cards differ between RU and EN");
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(releaseNotesPath, ruResult.releaseNotes);
  fs.writeFileSync(releaseNotesEnPath, enResult.releaseNotes);
  fs.writeFileSync(
    githubReleaseNotesPath,
    buildGitHubReleaseNotes(ruResult.releaseNotes, enResult.releaseNotes),
  );

  console.log(
    `[whats-new:build] Generated RU, EN, and GitHub release notes for version ${rootVersion}`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
