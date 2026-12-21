# FlashScore (Android & Linux Desktop)

Fast, crash-tolerant **Tauri v2** app for live football scores, commentary, lineups, standings, news, and smooth buffered live streaming.

Latest release: **[v1.5.1](https://github.com/Nexuss-Onyx/FlashScore/releases/tag/v1.5.1)** · [All Releases](https://github.com/Nexuss-Onyx/FlashScore/releases/latest)

## Quick Download (`v1.5.1`)

| Platform | File |
| :--- | :--- |
| Android 5.1–15+ (Universal) | [FlashScore_1.5.1_universal.apk](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_universal.apk) |
| Debian / Ubuntu | [FlashScore_1.5.1_amd64.deb](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_amd64.deb) |
| Fedora / RHEL | [FlashScore-1.5.1-1.x86_64.rpm](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore-1.5.1-1.x86_64.rpm) |
| Any Linux distro (AppImage) | [FlashScore_1.5.1_amd64.AppImage](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_amd64.AppImage) |

## Clean Reinstall in One Copy-Paste Block (`v1.5.1`)

Each block automatically **removes any older version**, clears old temp files, downloads `v1.5.1`, and installs it.

### Debian / Ubuntu (`.deb` — smallest & fastest)
```bash
rm -f /tmp/FlashScore*.deb && curl -fL -o /tmp/FlashScore_1.5.1_amd64.deb https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_amd64.deb && (sudo apt remove -y flashscore 2>/dev/null || true) && sudo apt install -y /tmp/FlashScore_1.5.1_amd64.deb && rm -f /tmp/FlashScore_1.5.1_amd64.deb
```

### Fedora / RHEL (`.rpm`)
```bash
rm -f /tmp/FlashScore*.rpm && curl -fL -o /tmp/FlashScore-1.5.1-1.x86_64.rpm https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore-1.5.1-1.x86_64.rpm && (sudo dnf remove -y flashscore FlashScore 2>/dev/null || true) && sudo dnf install -y /tmp/FlashScore-1.5.1-1.x86_64.rpm && rm -f /tmp/FlashScore-1.5.1-1.x86_64.rpm
```

### AppImage (any Linux distro, no install required)
```bash
curl -fL -o ~/FlashScore.AppImage.new https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_amd64.AppImage && rm -f ~/FlashScore*.AppImage && mv ~/FlashScore.AppImage.new ~/FlashScore.AppImage && chmod +x ~/FlashScore.AppImage && ~/FlashScore.AppImage
```

### Android (`.apk` via ADB — Android 5.1 through 15+)
```bash
rm -f /tmp/FlashScore*.apk && curl -fL -o /tmp/FlashScore_1.5.1_universal.apk https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_universal.apk && (adb uninstall app.flashscore.desktop 2>/dev/null || true) && adb install -r /tmp/FlashScore_1.5.1_universal.apk && rm -f /tmp/FlashScore_1.5.1_universal.apk
```

> Prefer installing directly on your phone? Uninstall the previous app first (if signatures differ), then download and tap **[FlashScore_1.5.1_universal.apk](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.5.1/FlashScore_1.5.1_universal.apk)**.
> Desktop `.deb` and `.rpm` packages install `nodejs` automatically and use system WebKitGTK for a tiny ~5 MB download. The Android APK is completely self-contained.

### Optional: hardware-decoded streaming (Linux)
Install `mpv` for ultra-low CPU playback via the player's external launch button:
```bash
sudo apt install mpv   # Debian/Ubuntu
sudo dnf install mpv   # Fedora
```

### Older GPUs (if WebKitGTK flickers on Linux)
```bash
FLASHSCORE_ECO_GPU=1 flashscore
# or with AppImage:
FLASHSCORE_ECO_GPU=1 ~/FlashScore.AppImage
```

## What's New in `v1.5.1`
- **Anti-lag live stream buffer**: streams now sit ~45s behind the live edge with deeper forward pre-downloading (`48s` hls.js / `42s` Shaka / `45s` `mpv` readahead) and smoother ABR ramps so segments download ahead before lagging.
- **Linux desktop parity & instant cold start**: disk-backed Cricify config and channel-list caching, deferred background warm-up on startup, HTTP keep-alive tuning, stronger HLS proxy retries/MIME/token handling, and faster startup health polling.
- **Upgraded Cricify Live TV engine (`v1.5.0`+)**: automatic host failover, HTML/challenge detection, Firebase Remote Config re-bootstrap, and hardened MPEG-TS decoy-header stripping.

## Build from source

See [LINUX_DESKTOP.md](./LINUX_DESKTOP.md) for Linux system dependencies and Tauri v2 build instructions.

```bash
npm install --legacy-peer-deps
npm run dev                  # local web server on http://localhost:3000
npm run tauri:build          # build .AppImage, .deb, and .rpm
npm run tauri:android:init   # initialize Android project (requires JDK 17 + Android NDK 27)
npm run tauri:android:build  # build universal Android APK (arm64-v8a + armeabi-v7a + x86_64)
```
