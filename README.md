<p align="center">
  <img src="assets/icons/app/app-icon-256.png" alt="Thunder app icon" width="112" />
</p>

<h1 align="center">Thunder</h1>

<p align="center"><strong>Download video and audio. Manage your queue. Work with media files.</strong></p>
<p align="center">A desktop downloader and media toolkit for macOS and Windows, with Linux builds from source.</p>

<p align="center">
  <a href="https://nagrands.github.io/thunder-load-app/en/download/"><strong>Download Thunder</strong></a> ·
  <a href="https://nagrands.github.io/thunder-load-app/en/">Website</a> ·
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest">Latest release</a> ·
  <a href="docs/APP.en.md">User guide</a>
</p>

<p align="center">
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest"><img src="https://img.shields.io/github/v/release/Nagrands/thunder-load-app?style=flat-square&color=2D9CFF&label=release" alt="Latest release" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml/badge.svg" alt="CI tests" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml/badge.svg" alt="Release builds" /></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="docs/README.ru.md">Русский</a> · <a href="docs/README.uk.md">Українська</a>
</p>

## What is Thunder?

Thunder brings the capabilities of yt-dlp and FFmpeg into a single desktop workspace. Paste a media link, choose an output, and manage downloads without switching between command-line tools. Built-in utilities let you convert, inspect, verify, and back up local files.

## Download and install

| Platform    | Distribution                 | Updates                               |
| ----------- | ---------------------------- | ------------------------------------- |
| **macOS**   | DMG · Apple silicon / Intel  | Install a new DMG manually            |
| **Windows** | NSIS `.exe` · x64            | In-app update checks and installation |
| **Linux**   | AppImage · build from source | Manual builds; no automated releases  |

**[Download the latest stable release →](https://nagrands.github.io/thunder-load-app/en/download/)**

Use the official download page or [GitHub Releases](https://github.com/Nagrands/thunder-load-app/releases). Choose the correct architecture for your device. Windows installers require administrator access because Thunder installs for all users. Current macOS and Windows installers are not digitally signed; consult the [installation guide](https://nagrands.github.io/thunder-load-app/en/docs/installation/) if your operating system presents a warning.

## Features

| Workspace           | What you can do                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Downloader**      | Paste or drop links, preview media, select video or audio quality, extract MP3, and save available subtitles.                     |
| **Queue**           | Add multiple links or playlists, prevent duplicate tasks, run up to two downloads in parallel, and manage pending or active work. |
| **History**         | Search, filter by source, sort, retry, open local files or source pages, undo supported removals, and export CSV or JSON.         |
| **Tools**           | Convert media, inspect codecs and streams, compare file hashes, manage backups, and access runtime dependencies.                  |
| **Personalization** | Russian and English interface, themes, configurable shortcuts, clipboard detection, and Windows tray controls.                    |
| **Web interface**   | Optionally control Downloader from another browser on your local network. Disabled by default; enable only on a trusted network.  |

### In development on `main`

The current source includes a redesigned Downloader with persistent quality profiles, one-click downloads, an inline batch review with item-level overrides, clearer queue feedback, and adaptive metadata request scheduling. These improvements may be newer than the latest downloadable release.

See the [current development notes](whats-new.en.md) or [published release notes](https://github.com/Nagrands/thunder-load-app/releases).

### Built-in utilities

| Tool               | Purpose                                                                          |
| ------------------ | -------------------------------------------------------------------------------- |
| Dependency Manager | Check, install, update, reinstall, and manage yt-dlp, FFmpeg, FFprobe, and Deno. |
| Format Converter   | Convert a local video or audio file using FFmpeg.                                |
| Media Inspector    | Inspect containers, codecs, streams, bitrates, HDR, and subtitles with FFprobe.  |
| Hash Check         | Calculate file hashes and compare files.                                         |
| Backup             | Configure reusable archive profiles, filters, and destinations.                  |
| WG Unlock          | Inspect and apply WireGuard recovery settings; behavior differs by platform.     |

## Get started

1. Install and launch Thunder; choose your interface language and theme.
2. Open **Tools → Dependency Manager** and install any missing components.
3. Set a downloads folder, then paste or drop a supported media URL into **Downloader**.
4. Review the preview and output quality, then start the download or add it to the queue.
5. Find the result in your downloads folder or **History**.

Source and format availability depends on the installed version of [yt-dlp](https://github.com/yt-dlp/yt-dlp), the media service, and the particular file. Download only material you are authorized to save.

## Documentation

- [Application guide](docs/APP.en.md) · [Руководство на русском](docs/APP.ru.md)
- [Installation and first launch](https://nagrands.github.io/thunder-load-app/en/docs/)
- [Developer workflow](docs/WORKFLOW.en.md) · [D.O.C.S. delivery method](docs/DOCS.en.md)
- [Documentation index](docs/INDEX.md) · [Brand guide](docs/brand/brand-guide.md)

## Development

Thunder is built with **Electron 43**, JavaScript, Nunjucks, and SCSS. It uses Node.js 22, pnpm 12, Jest, ESLint, and electron-builder. See `package.json` and `mise.toml` for the pinned tooling.

### Run locally

With Node.js 22 and the pnpm version pinned in `package.json` available:

```bash
git clone https://github.com/Nagrands/thunder-load-app.git
cd thunder-load-app
pnpm install
pnpm run dev
```

### Common commands

| Command                    | Purpose                                  |
| -------------------------- | ---------------------------------------- |
| `pnpm start`               | Build generated assets and start Thunder |
| `pnpm run dev:watch`       | Development mode with file watchers      |
| `pnpm run check`           | Run ESLint and Jest                      |
| `pnpm test`                | Run tests only                           |
| `pnpm run templates:build` | Generate HTML from Nunjucks              |
| `pnpm run css:build`       | Compile SCSS                             |
| `pnpm run whats-new:build` | Generate release notes                   |
| `pnpm run build`           | Package for the current platform         |
| `pnpm run build-mac`       | Build macOS DMG packages                 |
| `pnpm run build-linux`     | Build a Linux AppImage                   |

<details>
<summary>Project structure and local data</summary>

| Directory                        | Contents                                                |
| -------------------------------- | ------------------------------------------------------- |
| `src/js/app/`                    | Electron main process, downloads, IPC, window lifecycle |
| `src/js/modules/`                | Renderer modules and feature logic                      |
| `templates/`, `src/scss/`        | Nunjucks templates and SCSS styles                      |
| `assets/`                        | Icons and brand resources                               |
| `scripts/`, `.github/workflows/` | Build scripts and automation                            |
| `website/`, `docs/`              | Public website and project documentation                |

Settings, cached previews, history, and queue state live under the legacy `Thunder Load` data directory for compatibility:

- macOS: `~/Library/Application Support/Thunder Load`
- Windows: `%APPDATA%/Thunder Load`
- Linux: `~/.config/Thunder Load`

Managed binaries use their configured tools directory; compatible binaries can also be resolved from `PATH`. Linux may require system-installed FFmpeg and FFprobe.

</details>

## Feedback and contributions

Found a bug or have an idea? [Open an issue](https://github.com/Nagrands/thunder-load-app/issues/new). Include your OS, Thunder version, steps to reproduce, and any relevant logs with personal information removed. Pull requests are welcome; see the [developer workflow](docs/WORKFLOW.en.md) first.

<p align="center">
  <strong>Thunder · NGR Software</strong><br />
  <a href="https://nagrands.github.io/thunder-load-app/en/">Website</a> · <a href="https://github.com/Nagrands/thunder-load-app/releases">Releases</a> · <a href="https://github.com/Nagrands/thunder-load-app/issues">Issues</a>
</p>
