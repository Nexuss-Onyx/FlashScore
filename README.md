# FlashScore (Linux Desktop & Android)

Fast, crash-tolerant **Tauri v2** app for live football scores, commentary, lineups, standings, news, and live streaming.

## Install on Android (`.apk` — Android 5.1 through 15+)

Download and install the **Universal APK** (supports `arm64-v8a`, `armeabi-v7a`, and `x86_64` on Android 5.1+ through 15+) from the [v1.2.0 Release](https://github.com/Nexuss-Onyx/FlashScore/releases/tag/v1.2.0):

- [FlashScore_1.2.0_universal.apk](https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.2.0/FlashScore_1.2.0_universal.apk) (12 MB)

> If you previously tried an older build, uninstall it first so there is no signing-certificate conflict.

Or install via ADB:
```bash
curl -fL -o /tmp/FlashScore_1.2.0_universal.apk https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.2.0/FlashScore_1.2.0_universal.apk && adb install -r /tmp/FlashScore_1.2.0_universal.apk && rm -f /tmp/FlashScore_1.2.0_universal.apk
```

## Install on Linux

Download the latest installer from the [Releases page](https://github.com/Nexuss-Onyx/FlashScore/releases/latest) (`v1.2.0` shown below).

### Debian / Ubuntu (`.deb`)
```bash
curl -fL -o /tmp/FlashScore_1.2.0_amd64.deb https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.2.0/FlashScore_1.2.0_amd64.deb && sudo apt install -y /tmp/FlashScore_1.2.0_amd64.deb && rm -f /tmp/FlashScore_1.2.0_amd64.deb
```

### Fedora / RHEL (`.rpm`)
```bash
sudo dnf install ./FlashScore-1.2.0-1.x86_64.rpm
```

### AppImage (any distro)
```bash
chmod +x FlashScore_1.2.0_amd64.AppImage
./FlashScore_1.2.0_amd64.AppImage
```
> Desktop installers require `nodejs` (`.deb` and `.rpm` install it automatically). The Android APK is completely self-contained.

### Optional: hardware-decoded streaming (Linux)
Install `mpv` for ultra-low CPU playback via the player's external launch button:
```bash
sudo apt install mpv   # Debian/Ubuntu
sudo dnf install mpv   # Fedora
```

### Older GPUs (if WebKitGTK flickers on Linux)
```bash
FLASHSCORE_ECO_GPU=1 ./FlashScore_1.2.0_amd64.AppImage
```

## Build from source

See [LINUX_DESKTOP.md](./LINUX_DESKTOP.md) for Linux system dependencies and Tauri v2 build instructions.

```bash
npm install --legacy-peer-deps
npm run dev                  # local web server on http://localhost:3000
npm run tauri:build          # build .AppImage, .deb, and .rpm
npm run tauri:android:init   # initialize Android project (requires JDK 17 + Android NDK 27)
npm run tauri:android:build  # build universal Android APK (arm64-v8a + armeabi-v7a + x86_64)
```
