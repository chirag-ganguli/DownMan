# DownMan

A download manager for Windows and macOS that downloads each file through all your internet connections at once: Wi-Fi, phones over USB tethering, Ethernet and extra Wi-Fi adapters. Torrents and magnet links use the same queue.

## Download

Get it from [Releases](https://github.com/chirag-ganguli/DownMan/releases/latest).

- **Windows:** `…-windows-x64-setup.exe`, or `…-portable.exe` if you don't want to install it
- **macOS:** `…-macos-arm64.dmg` for Apple Silicon, or `…-macos-x64.dmg` for Intel

The builds aren't signed yet. On Windows, click **More info → Run anyway** if SmartScreen appears. On macOS, run this once after copying the app to Applications:

```
xattr -dr com.apple.quarantine /Applications/DownMan.app
```

DownMan checks for new versions and updates itself.

## Using more than one connection

Every connection that is switched on in **Networks** downloads part of each file.

- **Phones:** plug in over USB and turn on USB tethering (Android) or Personal Hotspot (iPhone).
- **More Wi-Fi hotspots:** you need one Wi-Fi adapter per hotspot (USB Wi-Fi adapters work).
- **Windows:** Windows disconnects extra connections by default. Turn on **Networks → Keep all networks connected**.

The speed-up works for normal HTTP/HTTPS downloads. Torrents use your default connection.

## Features

- Pause and resume, including after a restart
- Speed and daily data limits for each connection
- Torrents and magnet links
- Scheduler and an option for when downloads finish (quit, sleep or shut down)
- Batch links like `file[01-20].zip`, and SHA-256 checks
- Files sorted into folders by type
- Browser extension for Chrome, Edge and Brave (in `extension/`)

## Build from source

Requires Node.js 22.

```
npm ci
npm start
npm test
npm run dist:win   # or dist:mac on a Mac
```

Pushes to `main` publish a nightly build. Tags like `v1.0.1` publish a release.

## License

[GPL-3.0](LICENSE)
