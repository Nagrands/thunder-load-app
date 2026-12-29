const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

function textOnly(markdown) {
  return markdown.replace(/^!\[[^\]\n]*\]\([^\n]*\)\s*$/gm, "");
}

function parseCards(markdown, version, root, strict = false) {
  const sections = markdown.split(/^##[ \t]+/m).slice(1);
  return sections.map((section, index) => {
    const [heading, ...lines] = section.split(/\r?\n/);
    const title = heading.trim();
    const summary = /^(Другие улучшения|Other improvements)$/i.test(title);
    const body = lines.join("\n");
    let media = null;
    const invalid = (reason) => {
      if (strict) throw new Error(title + ": " + reason);
    };
    if (!title || (summary && index !== sections.length - 1))
      invalid("Invalid release heading");
    for (const line of lines) {
      if (!line.includes("![")) continue;
      const match = line.match(
        /^!\[([^\]]+)\]\((assets\/whats-new\/([\w.-]+)\/[\w-]+\.(webm|png|jpe?g|webp))\)$/i,
      );
      if (
        !match ||
        match[3] !== version ||
        !/^\d/.test(version) ||
        media ||
        summary
      ) {
        invalid("Invalid release media");
        continue;
      }
      const file = path.resolve(root, match[2]);
      if (
        !fs.existsSync(file) ||
        !fs.statSync(file).isFile() ||
        fs.realpathSync(file) !== path.join(fs.realpathSync(root), match[2])
      ) {
        invalid("Missing or unsafe file " + match[2]);
        continue;
      }
      media = {
        src: pathToFileURL(file).href,
        alt: match[1],
        video: match[4].toLowerCase() === "webm",
      };
    }
    return { title, summary, media, body: textOnly(body).trim() };
  });
}
module.exports = { parseCards, textOnly };
