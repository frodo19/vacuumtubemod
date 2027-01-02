# VacuumTube Mod for LibreELEC – frodo19 edition

This is a fork of [atrugiel69/vacuumtubemod](https://github.com/atrugiel69/vacuumtubemod), a LibreELEC add-on that runs [VacuumTube](https://github.com/shy1132/VacuumTube) (YouTube TV) with Dynamic HDR10, refresh-rate matching and 5.1 E-AC-3 audio. **Everything here is built on that work – please see [Credits](#credits).**

This edition adds a number of playback, subtitle and settings features on top of upstream, aimed at a remote-only (e.g. `ur02`) living-room setup. The complete, modified app source is in [`app/`](app/); the add-on source is under `libreelec/`. Upstream's own files (patches, Hyprland add-on packaging, build scripts) are left untouched.

> Provided "as is", with no guarantee of support. Based on upstream **v1.3.3**.

## What this edition adds

**Player**
- **Scrub-resume**: after you scrub with Left/Right the video continues by itself after a delay you choose (0.1 – 10 s, default 2 s).
- **Pause bar hide**: the player bar hides while paused after a delay you choose (3 – 30 s, default 5 s); the dark gradient at the bottom of the picture fades out with it.
- **Movable player bar** (captions follow it) and extra **Quality (HD)**, **Stats for nerds** and **Screen off** buttons in the bar. The Stats button toggles the panel directly through the player API; Screen off puts a pure black layer over the picture while playback and sound go on (any key brings it back). Each of the three buttons can be switched off separately in the settings.
- **Progress bar colour**: the played part of the progress bar (also on videos with chapters) can be red, orange or pink while it is not focused; YouTube's own red stays while you scrub.
- **Stats for nerds** page: panel size, opacity, maximum width and corner.

**Subtitles**
- Full YouTube auto-translation language list (156 languages) with a compact scrollbar.
- Remembered auto-translate language and remembered captions on/off (restored through the player API, without opening the player bar).
- Arial Bold, centred and outlined captions, caption offset.
- **Page-style captions**: auto-generated captions are shown as whole pages of 2, 3 or 4 lines instead of scrolling (off by default).

**Audio and display (add-on)**
- 5.1 → stereo downmix for displays whose ELD reports only 2 PCM channels, with adjustable front/centre/surround/LFE levels.
- Original **Kodi UI sounds** in menus (silent during video playback).

**Remote and settings**
- Upstream's remote keymap editor is included; this edition adds a **Screenshot** action to it (default `F12`, files are saved to `/storage/screenshots`).
- Settings reorganised: *Playback* is split into Content / Subtitles / Player / Quality, with separate *Subtitles* and *Stats for nerds* pages.
- Startup menu, settings window size, sidebar customisation, optional feed cache.
- Hungarian translation next to English.

## Installation (pre-built releases)

1. In Kodi install **Flatpak** (`tools.flatpak`) and **External programs helper** (`tools.externalhelper`) from the official LibreELEC repository.
2. Download from **this repository's** [latest release](https://github.com/frodo19/vacuumtubemod/releases/latest):
   - `flatpak.vacuumtubemod-<version>.zip` (contains the app bundle)
3. Download from **upstream's** [latest release](https://github.com/atrugiel69/vacuumtubemod/releases/latest):
   - `tools.hyprland-1.1.2.zip`
4. In Kodi: *Add-ons → Install from zip file*, install `tools.hyprland` first, then `flatpak.vacuumtubemod`.
5. Open **VacuumTube Mod** from Program Add-ons. On first start it offers to install `org.freedesktop.Platform` and downloads the Electron runtime (`vacuumtube-mod-electron-x86_64.tar.gz`) from upstream's release.

The Electron runtime and the Hyprland add-on are **not** re-published here; they come from upstream's releases and are unchanged.

## Building from source

- **`app/`** – the full modified VacuumTube source (MIT). Install dependencies and package it as upstream does (`npm install`, then electron-builder / asar), and put the resulting `app.asar` into the add-on's `bin/` folder or publish it as a release asset.
- **Add-on** – `libreelec/packages/addons/flatpak/flatpak.vacuumtubemod/`, built with `libreelec/build-addons.sh` as described in upstream's README. If the files were uploaded through GitHub's web interface, their executable bit is lost: run `chmod +x bin/*.py bin/start-vtmod-session` inside the add-on's `source/` folder before building.
- **Electron + E-AC-3 runtime** – upstream's `vacuumtube/patches/chromium-eac3.patch`, `ffmpeg-eac3.patch` and `vacuumtube/build/args.gn` are used unchanged.

The patch files under `vacuumtube/patches/` are upstream's. This edition's app source is kept as a full tree in `app/` instead of patches.

## Credits

This project exists because of other people's work:

- **[atrugiel69](https://github.com/atrugiel69/vacuumtubemod)** – author of VacuumTube Mod. This edition is a fork of it and builds on all of it (Dynamic HDR, refresh-rate matching, the remote keymap editor and the add-on packaging).
- **[shy1132](https://github.com/shy1132/VacuumTube)** – VacuumTube (MIT), the app everything is based on.
- **[hcliec001](https://forum.libreelec.tv/core/user/34926-hcliec001/)** (LibreELEC forum) – author of the first mod packages this work started from, including the Kodi sounds and the subtitle handling, and the idea behind Custom JS userscripts.
- **[nissel](https://forum.libreelec.tv/core/user/35969-nissel/)** (LibreELEC forum) – the idea of dynamic 2.0 / 5.1 channel switching.
- **[Hyprland](https://github.com/hyprwm/Hyprland)** (BSD-3-Clause), **[Team LibreELEC](https://libreelec.tv)** (GPL-2.0-or-later), and **E-AC-3 patches** adapted from [Alex313031/thorium](https://github.com/Alex313031/thorium).

## License

Packaging scripts and integration code in this repository are licensed under **GPL-2.0-or-later** (see [LICENSE](LICENSE)). The app source in `app/` is VacuumTube's MIT code (see [app/LICENSE](app/LICENSE)) with this edition's changes.
