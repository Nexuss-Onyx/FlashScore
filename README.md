# FlashScore (Linux Desktop)

Fast, crash-tolerant Linux desktop app for live football scores, commentary, lineups, standings, news, and live streaming. Built with **Tauri v2** and a supervised local server.

## Install on Linux

Download the latest installer from the [Releases page](https://github.com/Nexuss-Onyx/FlashScore/releases/latest) (`v1.0.0` shown below).

### Debian / Ubuntu (`.deb`)
```bash
curl -fL -o /tmp/FlashScore_1.0.0_amd64.deb https://github.com/Nexuss-Onyx/FlashScore/releases/download/v1.0.0/FlashScore_1.0.0_amd64.deb && sudo apt install -y /tmp/FlashScore_1.0.0_amd64.deb && rm -f /tmp/FlashScore_1.0.0_amd64.deb
```

### Fedora / RHEL (`.rpm`)
```bash
sudo dnf install ./FlashScore-1.0.0-1.x86_64.rpm
```

### AppImage (any distro)
```bash
chmod +x FlashScore_1.0.0_amd64.AppImage
./FlashScore_1.0.0_amd64.AppImage
```
> Requires `nodejs` installed on your system (`.deb` and `.rpm` install it automatically).

### Optional: hardware-decoded streaming
Install `mpv` for ultra-low CPU playback via the player's external launch button:
```bash
sudo apt install mpv   # Debian/Ubuntu
sudo dnf install mpv   # Fedora
```

### Older GPUs (if WebKitGTK flickers)
```bash
FLASHSCORE_ECO_GPU=1 ./FlashScore_1.0.0_amd64.AppImage
```

## Build from source

See [LINUX_DESKTOP.md](./LINUX_DESKTOP.md) for Linux system dependencies and Tauri v2 build instructions.

```bash
npm install --legacy-peer-deps
npm run dev          # local web server on http://localhost:3000
npm run tauri:build  # build .AppImage, .deb, and .rpm
```
