# FlashScore Linux Desktop (Tauri v2)

This repository includes a complete **Tauri v2** Linux desktop shell (`src-tauri/`) that runs FlashScore backed by a supervised, crash-tolerant local Node/Express server (`dist-server/server.mjs`).

## Why it stays fast & crash-free on both old HDD desktops and modern laptops
- **Single-file local server bundle (`dist-server/server.mjs`)**: starts in ~100ms with zero `node_modules` crawl on spinning HDDs.
- **Supervised auto-restart**: if the local server ever exits unexpectedly, the Rust host restarts it automatically with exponential backoff (`250ms` → `5s`) and shuts it down cleanly when you close the window.
- **HDD-friendly atomic disk snapshot cache**: debounced temp-file + rename snapshots in `~/.cache/flashscore-desktop/` hydrate today's fixtures and league tables immediately on cold launch.
- **Per-host circuit breakers & HLS manifest micro-cache**: dead feeds fail fast instead of freezing the UI; channel zapping reuses hot playlists and cancels stale requests cleanly.
- **Eco Performance Mode**: automatically detects lower-core/reduced-motion systems (or toggle manually under the header Preferences icon) to disable heavy GPU blurs and trim video buffer RAM.
- **Optional `mpv` / `vlc` launch**: inside the Linux app, click the external player button on any live stream for near-zero-CPU hardware-decoded playback via `mpv --hwdec=auto-safe`.

## Build locally on Linux (Ubuntu/Debian)
```bash
sudo apt-get update && sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev \
  librsvg2-dev libssl-dev patchelf build-essential nodejs
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"

npm install
npm run tauri:build
```
Outputs are written to `src-tauri/target/release/bundle/`:
- `appimage/*.AppImage`
- `deb/*.deb`
- `rpm/*.rpm`

## Troubleshooting on older GPUs (Intel/nouveau)
Launch with Eco GPU mode if WebKitGTK flickers:
```bash
FLASHSCORE_ECO_GPU=1 ./FlashScore_*.AppImage
```

## Automated cloud builds
Push a tag like `v1.0.0` (or trigger manually in GitHub Actions) to build `.AppImage`, `.deb`, and `.rpm` via `.github/workflows/build-linux.yml`.
