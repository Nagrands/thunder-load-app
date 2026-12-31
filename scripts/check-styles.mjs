import { readdirSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import * as sass from "sass";

// Stylelint checks individual partials. Sass can emit the same global
// animation from different partials, including through mixins.
const dir = resolve("src/scss");
const build = sass.compile(resolve(dir, "styles.scss"));
const sources = new Set(build.loadedUrls.map((url) => fileURLToPath(url)));
const errors = [];
for (const file of readdirSync(dir, { recursive: true })) {
  if (file.endsWith(".scss") && !sources.has(resolve(dir, file)))
    errors.push(`Unused SCSS module: ${file}`);
}
const definitions = new Map();
postcss.parse(build.css).walkAtRules("keyframes", (rule) => {
  const line = rule.source.start.line;
  if (definitions.has(rule.params))
    errors.push(
      `Duplicate @keyframes ${rule.params} in ${relative(process.cwd(), dir)}/styles.scss output, CSS lines ${definitions.get(rule.params)} and ${line}`,
    );
  definitions.set(rule.params, line);
});
if (errors.length) throw new Error(errors.join("\n"));
