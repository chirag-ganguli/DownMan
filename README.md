# DownMan

A download manager for Windows and macOS. DownMan splits each file into pieces and downloads them through every network you have at the same time (Wi-Fi, several Wi-Fi hotspots, phones over USB, Ethernet), then joins the pieces into one file. Torrents and magnet links use the same queue.

## Download

Get the latest build from the [Releases](../../releases) page.

| System | File |
| --- | --- |
| Windows 10/11 (64-bit) | `DownMan-<version>-windows-x64-setup.exe` (installer) or `…-portable.exe` |
| macOS, Apple Silicon (M1 and later) | `DownMan-<version>-macos-arm64.dmg` |
| macOS, Intel | `DownMan-<version>-macos-x64.dmg` |

The builds aren't code-signed yet:

- **Windows:** if SmartScreen appears, click **More info → Run anyway**.
- **macOS:** copy DownMan to Applications, then run this once in Terminal:
  `xattr -dr com.apple.quarantine /Applications/DownMan.app`

## Updates

DownMan checks GitHub for a new version at startup and every 6 hours. When one is found, an **Update available** card appears in the sidebar. **Settings → About & updates** shows the release notes and has a **Check for updates** button. Nothing is downloaded or installed until you click **Update now**. Then DownMan:

1. downloads the right file for your system and checks its SHA-256 against the release's `update.json`,
2. installs it:
   - **Windows installer:** runs the new installer silently
   - **Windows portable .exe:** replaces the .exe file
   - **macOS:** swaps the app bundle in place
3. restarts as the new version.

Copies built from a version tag follow stable releases. Copies built from `main` follow the rolling **nightly** build and update whenever a newer commit is published. Local builds (`npm start`) never check automatically. Automatic checks can be turned off in Settings.

The updater doesn't use the GitHub API, which limits anonymous use to 60 requests per hour per IP. It downloads `update.json` like any other release file. Downloads are only accepted from this repository's releases, and redirects only to GitHub's own download servers.

## Combining several networks and hotspots

Each network that is switched on and has internet downloads its own share of every HTTP/HTTPS file. DownMan finds new connections within a few seconds and tests each one for internet access on its own.

A computer joins one Wi-Fi network per Wi-Fi adapter, so:

| To add… | Do this |
| --- | --- |
| Another phone | Plug it in by USB and turn on **USB tethering** (Android) or **Personal Hotspot** (iPhone). Each phone is a separate connection, so you don't need an extra Wi-Fi adapter. This is the most reliable option. |
| Another Wi-Fi hotspot | Plug in a USB Wi-Fi adapter for each extra hotspot and join a different network on each one. |
| Wired internet | Ethernet or a USB Ethernet adapter, alongside Wi-Fi. |

**Windows:** by default Windows disconnects extra networks once one is online. In DownMan, open **Networks → Using several hotspots at once → Keep all networks connected** and click **Turn on…**. Windows asks for administrator permission. This sets the `fMinimizeConnections` policy to 0, and **Restore Windows default** removes it again. Reconnect your networks afterwards.

**macOS:** Android USB tethering needs a driver such as HoRNDIS. iPhone USB tethering works out of the box. Most USB Wi-Fi adapters have no current macOS drivers.

## Features

- **Multi-network downloading.** Each network runs several parallel connections and reuses them between pieces. When a connection runs out of work, it takes over half of the biggest unfinished piece, so a fast network never waits on a slow one. Networks without internet are skipped. A failing network is paused briefly and its work moves to the others. If an adapter switches to another hotspot, its new address is used straight away.
- **Per-network controls:** on/off, custom name (Wi-Fi networks are named after the hotspot automatically), speed limit, daily data limit with usage, and an option to stop using a network at its limit. Virtual adapters (WSL, Hyper-V, VirtualBox, VMware, VPNs) are recognised and left off.
- **Torrents and magnet links** (WebTorrent), including `.torrent` files and URLs, drag and drop, and the `magnet:` link handler.
- **Total speed limit** that covers HTTP and torrent traffic.
- **Resume** after pause, a crash or a restart. Progress is saved every few seconds.
- **Queue:** downloads-at-once limit, download first (priority), pause/resume all, retry, search, and status filters.
- **Scheduler** that only downloads during set hours, and an action for when everything finishes (quit, sleep, shut down) with a countdown you can cancel.
- **Batch links** with numbered ranges, for example `https://site/img[001-120].jpg`.
- **SHA-256 verification** after download.
- **Auto-sorting** into Video, Music, Images, Documents, Archives, Programs and Torrents folders.
- **Clipboard watcher**, keyboard shortcuts (`Ctrl/⌘+N` new download, `Ctrl/⌘+F` search, `Del` remove), right-click menus, tray icon with live speed, taskbar progress and notifications.
- **Browser extension** (Chrome, Edge, Brave, Arc): right-click "Download with DownMan", or capture all browser downloads. It passes cookies and the referrer, so downloads that need a login still work. It only talks to `127.0.0.1` and needs a token.

## Limits

- Multi-network speed-up applies to HTTP/HTTPS servers that support range requests, which covers most file hosts and CDNs. Other servers fall back to one connection.
- Torrent traffic uses the system's default network. WebTorrent can't pin peers to a network adapter.
- Downloads from `localhost` and private LAN addresses always use the default network, because other adapters can't reach them.

## Releases (GitHub Actions)

`.github/workflows/release.yml` builds Windows x64, macOS Apple Silicon and macOS Intel in parallel. Each build runs `npm test` first.

| Event | Result |
| --- | --- |
| Push to `main` or `master` | Rebuilds the rolling **nightly** pre-release with the new installers. Installed nightly copies offer the update. |
| Push a tag such as `v1.2.0` | Creates a permanent **v1.2.0** release. The app version is taken from the tag, and installed stable copies offer the update. |
| Pull request | Builds and tests only. Installers are attached to the workflow run. |

To publish a version:

```
git tag v1.0.1
git push origin v1.0.1
```

The workflow uses the built-in `GITHUB_TOKEN`, so you don't need to set up any secrets. If the repository's **Settings → Actions → General → Workflow permissions** is set to read-only, either switch it to *Read and write* or keep the `permissions: contents: write` line in the workflow.

### Signing (optional)

Unsigned builds work as described above. To sign, add these repository secrets and pass them as `env` in the *Package* step (and remove `CSC_IDENTITY_AUTO_DISCOVERY: false`):

- **Windows:** `CSC_LINK` (base64 `.pfx`) and `CSC_KEY_PASSWORD`.
- **macOS:** `CSC_LINK` (base64 Developer ID `.p12`), `CSC_KEY_PASSWORD`, and for notarization `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.

## Build from source

Requires Node.js 22.

```
npm ci
npm start            # run the app
npm test             # engine tests
npm run dist:win     # Windows installer + portable exe into dist/
npm run dist:mac     # macOS dmg + zip (on a Mac)
```

Building on Windows:

- If the build fails with `Cannot create symbolic link`, turn on Windows Developer Mode, or extract `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\*.7z` into a `winCodeSign-2.6.0` folder next to it.
- If it fails with `app.asar … used by another process`, an editor or antivirus is scanning `dist/`. Build elsewhere: `npx electron-builder --win "-c.directories.output=%TEMP%\downman-dist"`.

## Development notes

- `node test/live.js [url]` downloads a real file over your physical networks. `node test/live-torrent.js` fetches part of the public-domain *Sintel* torrent.
- `scripts/slow-server.js` serves large rate-limited test files. `scripts/shot.ps1` launches the app and saves a screenshot.
- `npm test` also runs `test/updater.test.js` (manifest checks, version comparison, SHA-256 verification, refusal of other hosts) against a local stand-in for GitHub.
- `scripts/e2e-update-win.ps1` and `scripts/e2e-update-portable.ps1` build v1.0.0 and v1.0.1, update one to the other through the real UI, and check that the new version restarts. They clean up after themselves.
- `package.json` pins `uint8-util` to 2.2.6 through `overrides`, because 2.3.3 breaks WebTorrent's magnet handling.
- Electron 39 or newer is required. Electron 33 (Node 20) crashes when loading `fs-native-extensions`, a WebTorrent storage dependency.
- Native modules ship as N-API prebuilds, so `npmRebuild` is off. Every runner builds for its own architecture.

```
src/main/main.js             window, tray, IPC, browser-extension bridge, clipboard watcher
src/main/preload.js          the API the UI is allowed to call
src/main/engine/downloader   segmented multi-network HTTP engine
src/main/engine/manager      queue, limits, data budgets, schedule, persistence, stats
src/main/engine/netif        network adapter discovery
src/main/engine/netinfo      adapter type / Wi-Fi name lookup and per-adapter internet checks
src/main/engine/torrent      WebTorrent wrapper
src/renderer/                UI (plain HTML/CSS/JS)
extension/                   Chromium extension (Manifest V3)
src/main/updater-core.js     update manifest, version checks, verified downloads (no Electron, unit tested)
src/main/updater.js          update state, scheduled checks, installing on Windows and macOS
scripts/after-pack.js        ad-hoc signs macOS builds when no certificate is configured
.github/workflows/           CI builds and releases
```

## License

DownMan is licensed under the [GNU General Public License v3.0](LICENSE). You may use, study, share and modify it. Copies and modified versions you distribute must also be released under GPL-3.0, with their source code.
