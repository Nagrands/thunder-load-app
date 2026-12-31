# Develop and release Thunder

[Русский](WORKFLOW.ru.md) · [Feature map and documentation rules](../AGENTS.md) · [Site](../website/README.md)

## Run locally

Use Node.js and the pnpm version in package.json. Run `pnpm install` from the repository root, then `pnpm start`. Use `pnpm run dev` for developer tools. The site has its own package.json and dependencies.

## Work through a change (D.O.C.S.)

1. **Discover.** Reproduce the problem. Record the expected result and affected modules in the issue or working notes.
2. **Organize.** Plan small steps and checks. For stored data, plan migration and rollback. Reuse existing modules and keep unrelated edits separate.
3. **Check.** Add tests for changed logic. Run the checks below. Review the diff, permissions and IPC boundaries. Try the main user flow with the keyboard and in both languages.
4. **Share.** Update affected documents in the same change using the [checklist](../AGENTS.md#documentation-is-part-of-every-change). Include results and unverified cases in the PR. Use focused commits with a title like `docs(site): explain queue recovery`.

After making changes, an assistant ends its reply with a [suggested commit title](../AGENTS.md#commit-titles) and creates a commit only on explicit request.

## Build and verify

| Changed area | From the repository root |
| --- | --- |
| Nunjucks templates | `pnpm run templates:build` regenerates HTML including `src/index.html`. Use `pnpm run templates:watch` while editing. |
| SCSS | `pnpm run css:build` or `pnpm run css:watch` |
| Application | `pnpm run check` runs ESLint, `pnpm run lint:scss` and Jest. |
| Renderer styles | Run `pnpm run test:ui` on a desktop to rebuild templates and CSS and check layouts in an isolated Electron profile. See the [SCSS guide](STYLES.ru.md). |
| Site | In `website/`, run `pnpm test`, `pnpm run build`, then `pnpm run test:links`. |

For system integration, test the packaged app on the target OS. For the Windows tray, check both themes, scaling, taskbar position, multiple monitors, keyboard navigation, dismissal on blur or Escape and native fallback.

## Release

Update `whats-new.md` and `whats-new.en.md`. Use the same version in both markers and headings. With 1.8.2 in `package.json`, you can write notes for 1.8.2 or the next patch, 1.8.3. Run `pnpm run whats-new:build` and inspect `build/github-release-notes.md`. Thunder displays notes only when their version matches the app. See the [media guide](WHATS_NEW.ru.md).

Before a patch release, run `pnpm run whats-new:build --next-patch`. After committing the changes, run `pnpm run release:patch` from a clean branch with an upstream. It repeats the check, bumps the patch version once and pushes changes and tags. Skip the manual version bump. To verify an exact match before publishing, run `pnpm run whats-new:build --current` and click the version in Thunder to check both languages.

Use `pnpm run build` for the current platform, `pnpm run build-mac` for DMG or `pnpm run build-linux` for AppImage. The [release workflow](../.github/workflows/release.yml) checks both release notes and their media before packaging macOS and Windows. Keep media in `assets/whats-new/<version>/` and update both Markdown files when bumping the version.
