# Thunder

Thunder is an Electron app for Windows and macOS. Linux builds are available from source. Keep changes focused and reuse existing modules. Start with the user action, trace it to the code that owns the state, then check its callers and tests.

## Find the feature

Paths below are relative to `src/js/`. The main process owns files, system integration and background work. The renderer displays state and handles input.

| User action | Start here | Related code |
| --- | --- | --- |
| Open a tab | `renderer.js`, `modules/app/registerTabs.js` | `modules/views/` |
| Paste links and choose quality | `modules/urlInputHandler.js`, `modules/downloadQualityModal.js` | `modules/features/batchReview/`, `app/download/formatSelector.js` |
| Review playlists | `modules/features/batchReview/controller.js`, `model.js` and `popup.js` in the same folder | `app/download/metadataResponse.js`, `metadataQueue.js` and `batches.js` in the same folder |
| Play, seek or minimize a preview | `modules/downloaderLivePreview.js` | `modules/livePreviewControls.js`, `livePreviewQuality.js`, `livePreviewMini.js`, `livePreviewFocus.js`, `livePreviewPlayback.js` in the same folder and `app/uiSettingsIpcHandlers.js` |
| Queue or retry a download | `modules/downloadManager.js`, `modules/features/queue/mainClient.js` | `app/download/mainQueue.js`, `planner.js`, `pipeline.js` and `recovery.js` |
| Search history | `modules/features/history/` | `app/historyPreviewIpcHandlers.js` |
| Inspect, convert or compare files | `modules/views/tools/` | `app/toolsHashIpcHandlers.js`, `app/runtimeTools.js` |
| Back up files | `modules/views/backupView.js` | `app/backupManager.js` |
| Install or update tools | `modules/dependencies/` | `app/toolsPaths.js`, `app/toolsVersions.js` |
| Change settings or shortcuts | `modules/features/settings/` | `app/shortcutService.js`, `i18n/translations/` |
| Use web control | `modules/features/settings/webControlSettings.js` | `app/webControlServer.js`, `modules/webControlBridge.js` |
| Use the Windows tray | `modules/windowsTrayMenu.js` | `app/windowsTrayMenu.js` |
| Read release notes | `modules/whatsNewModal.js` | [Release guide](docs/WHATS_NEW.ru.md) |

Keep `renderer.js` focused on startup. For IPC, review `ipc/channels.js`, the handler under `app/`, `preload.js` and the renderer call together. Keep the sandbox, context isolation and explicit allowlists. Avoid remote runtime scripts. Preserve existing profile paths, including the legacy name `Thunder Load`.

## Styles

Start at `src/scss/styles.scss`. Use `abstracts/_tokens.scss` for shared dimensions and motion, `themes/` for palettes, `components/` for reusable controls and `features/` for screen-specific rules. Check dynamic classes in the renderer before removing a selector. See [SCSS guide](docs/STYLES.ru.md).

## Documentation is part of every change

Check the following before finishing. Update affected files in the same change. In the PR, list what changed or explain why the current text still applies.

- **New or changed behavior** — update both articles in `website/src/content/docs/{en,ru}/` and both root release notes, `whats-new.md` and `whats-new.en.md`. Describe the action, result and relevant limitations. Use the actual UI labels. Check translations and examples against the implementation.
- **New capability, installation or support change** — check [English](README.md), [Russian](docs/README.ru.md) and [Ukrainian](docs/README.uk.md) together. Keep the overview short and link to the site for instructions.
- **Moved code or changed responsibilities** — update this map, [documentation index](docs/INDEX.md) and relevant technical notes. For process changes, keep both workflow guides and the PR template aligned.
- **Removed content** — check inbound links, build scripts, packaging and tests. Preserve unique findings and outstanding checks. Keep historical reports distinct from current instructions.

## Verify

From the repository root, rebuild changed sources with `pnpm run templates:build` for `templates/`, `pnpm run css:build` for `src/scss/` and `pnpm run whats-new:build` for release notes. Edit sources directly. Add regression tests for changed logic. Run `pnpm run check`. For renderer style changes also run `pnpm run test:ui` on a desktop.

For site changes run `pnpm test`, `pnpm run build` and then `pnpm run test:links` inside `website/`. Check both languages. Report skipped checks and platform limitations. See [development workflow](docs/WORKFLOW.en.md).

## Commit titles

After making changes, always end your final reply with one suggested commit title for the current changes. Put the title on its own line in the project's `type(scope): description` format. Omit the commit body and Git command. Only create a commit when the user explicitly asks you to.
