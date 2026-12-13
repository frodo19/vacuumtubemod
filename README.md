# VacuumTube Mod for LibreELEC (Dynamic HDR10 + Refresh Rate Matching + 5.1 E-AC-3)

Standalone Kodi add-ons and runtime patches for running [Vacuum Tube](https://github.com/shy1132/VacuumTube) on **LibreELEC 13 (`Generic.x86_64`)** with:

- **Per-video Dynamic SDR <-> HDR10 switching** via a self-contained **Hyprland 0.57.2** Wayland compositor add-on (`tools.hyprland`) and real-time stream detection (`hdr_state` + `hdr-watcher.py`), keeping menus and SDR videos in SDR while switching the display to HDR10 only during PQ/HLG HDR playback, honoring Kodi's `videoscreen.maxbpc` setting, and automatically inheriting Kodi's configured keyboard layout (`KODI_KEYBOARD_LAYOUT`).
- **Automatic Display Refresh Rate Matching** (`23.976`–`120 Hz` with NTSC fractional pairing, configurable pre-playback hold delay, YouTube Shorts skip option, and an optional **Ignore Fractional Refresh Rates** toggle to restrict switching to integer rates) parsed directly from stream container headers and player metadata. Uses minimal covering sets (e.g., `120 Hz` covers `60`/`30`/`24 fps`) and lazy return hysteresis to avoid redundant mode switches.
- **Custom JS Userscripts**: Drop `.js` files into `userData/userscripts/` to run custom scripts synchronously before YouTube TV loads (`document-start`), with master and per-script toggles under **Settings -> Advanced -> Custom JS** (credit to **hcliec001** on the LibreELEC forums).
- **Dynamic 2.0 Stereo / 5.1 Surround Sound (Dolby Digital Plus / E-AC-3 & AC-3)** via a custom **Electron 44.5.1** (`libffmpeg.so`) runtime and automatic PulseAudio ALSA sink channel switching (`2ch` for menus and stereo streams so AVR upmixers work normally; `6ch` only for multichannel streams—shoutout to **nissel** from the LibreELEC forums).
- **5.1 on displays that accept only 2 PCM channels** (add-on 1.3.23): the add-on reads the display's ELD and, only when needed, shows an *Audio* settings category with a choice of **Stereo downmix** (own ALSA downmix with adjustable levels) or **Dolby Digital (AC-3)** (5.1 re-encoded with ffmpeg and sent to the receiver like Kodi passthrough; ffmpeg is downloaded once automatically). See the last section.
- **Subtitle, player-bar and menu features** (`vacuumtube-mod-features.patch`, all under *Settings -> Playback -> Subtitles -> Auto-translate subtitles* unless noted):
  - Full YouTube WEB auto-translation language list (156 languages) and a compact scrollbar in the native caption menus.
  - Arial Bold, centred and outlined captions, a caption offset, remembered auto-translate language and remembered captions on/off.
  - Quality (HD) and Stats for nerds buttons in the player bar, Stats panel size/opacity/width/corner, a movable player bar (captions follow it) and remote keys for Stats for nerds and screenshots (saved to `/storage/screenshots`).
  - Stats for nerds also shows CPU load, RAM usage and temperature rows.
  - Original Kodi UI sounds (cursor, click, back) in menus, silent during video playback (*Controls & Devices -> Kodi UI Sounds*). The add-on copies the sound pack that is active in Kodi (Settings -> Interface -> Sound -> UI sounds) to the app at every start; if none is usable, the original Kodi WAV files are fetched once and cached.
  - Page-style captions (*Auto-translate subtitles -> Subtitle display*): auto-generated captions are shown as whole pages of 2, 3 or 4 lines that appear together and are replaced by the next page, instead of scrolling (`vacuumtube-subtitle-pages.patch`). Off by default.
  - *General -> Behavior*: choose the startup menu and the settings window size; *Appearance*: sidebar customisation; *Advanced -> Performance*: optional 45 s feed cache and faster sidebar navigation.
  - Hungarian translation plus English strings for every new option.
- **Zero-conflict isolation**: Does not modify LibreELEC's `tools.externalhelper` add-on or Flathub's official `rocks.shy.VacuumTube` installation.

## Quick Installation (Pre-built Releases)

> Provided "as is", with no guarantee of support.

1. **Install official prerequisites in Kodi**:
   - Install **Flatpak** (`tools.flatpak`) and **External programs helper** (`tools.externalhelper`) from the official LibreELEC Add-on repository.
2. **Download the two add-on `.zip` files** from the [latest Release](https://github.com/atrugiel69/vacuumtubemod/releases/latest):
   - `tools.hyprland-1.1.2.zip`
   - `flatpak.vacuumtubemod-1.3.2.zip`
3. **Install both `.zip` files in Kodi**:
   - Go to **Add-ons -> Install from zip file** and install `tools.hyprland-1.1.2.zip` first, then `flatpak.vacuumtubemod-1.3.2.zip`.
4. **First Launch & Upgrades**:
   - Open **VacuumTube Mod** from Kodi Program Add-ons.
   - On first run, it prompts to install `org.freedesktop.Platform` (if not already present) and automatically downloads the Electron runtime (`vacuumtube-mod-electron-x86_64.tar.gz`) and the latest app bundle (`app.asar`) from GitHub into `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/runtime/` (local `/storage/vacuumtube-mod-electron-x86_64.tar.gz` and `/storage/app.asar` files are used automatically if present).
   - On subsequent upgrades, the Electron runtime is preserved (and add-on-only updates such as `v1.3.1` -> `v1.3.2` also reuse the existing `app.asar` without re-downloading).
5. **Configure Display & Userscript Options**:
   - Inside VacuumTube's settings overlay (`Ctrl+O`), turn **Wayland HDR** ON and adjust **Adjust Display Refresh Rate**, **Refresh Rate Switch Delay**, **Skip for Shorts**, and **Ignore Fractional Refresh Rates** as desired.
   - To enable custom scripts, open **Advanced -> Custom JS**, place `.js` files in `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/`, enable **Userscripts**, and click **Reload to apply changes**.

## Hyprland Configuration & `v1.3.2` Migration

Starting with `flatpak.vacuumtubemod` `v1.3.2` and `tools.hyprland` `1.1.2`, Hyprland configuration follows LibreELEC's standard override model:

- **Default config**: `/storage/.kodi/addons/tools.hyprland/config/hyprland.conf` is used directly and stays automatically updated across future `tools.hyprland` releases (including automatic inheritance of Kodi's keyboard layout via `KODI_KEYBOARD_LAYOUT`).
- **User override**: `/storage/.config/hypr/hyprland.conf` is no longer auto-copied on first launch. If you create that file yourself, it takes full precedence over the add-on default.
- **One-time migration from `<= v1.3.1`**: Previous versions auto-copied `hyprland.conf` into `/storage/.config/hypr/hyprland.conf` on first launch, which prevented add-on config updates from taking effect. On the first launch of `v1.3.2`, any existing `/storage/.config/hypr/hyprland.conf` is automatically renamed once to `/storage/.config/hypr/hyprland.bak` so your system switches to the updated add-on default:
  - **If you never edited `hyprland.conf`**: No action is needed (you may optionally delete `/storage/.config/hypr/hyprland.bak`).
  - **If you had custom edits** (for example, a fixed display mode or custom volume keybinds): Copy the new add-on default (the only addition compared to `1.1.1` is the `KODI_KEYBOARD_LAYOUT` / `input.kb_layout` entry) and reapply your customizations from the backup:

        cp /storage/.kodi/addons/tools.hyprland/config/hyprland.conf /storage/.config/hypr/hyprland.conf
        # Reapply your custom lines from /storage/.config/hypr/hyprland.bak into /storage/.config/hypr/hyprland.conf

    Once restored, your custom `/storage/.config/hypr/hyprland.conf` will be preserved across future launches and add-on updates.

## Building from Source

### 1. LibreELEC Add-ons (`tools.hyprland` & `flatpak.vacuumtubemod`)

    git clone --depth 1 https://github.com/LibreELEC/LibreELEC.tv.git
    ./libreelec/build-addons.sh ./LibreELEC.tv

Generated `.zip` packages appear under `LibreELEC.tv/target/addons/*/Generic/x86_64/`.

### 2. Custom Electron 44.5.1 + E-AC-3 Runtime & Modded `app.asar`

1. **Electron + FFmpeg (E-AC-3/AC-3)**:
   - Set up an Electron `v44.5.1` Linux `x64` build tree.
   - Apply `vacuumtube/patches/chromium-eac3.patch` in `src/` and `vacuumtube/patches/ffmpeg-eac3.patch` in `src/third_party/ffmpeg/`.
   - Copy `vacuumtube/build/args.gn` to `src/out/Release/args.gn` and build `ninja -C out/Release electron`.
2. **VacuumTube JS (`app.asar` with Dynamic HDR, Refresh Rate Matching & Userscripts)**:
   - Clone `https://github.com/shy1132/VacuumTube.git`, apply `vacuumtube/patches/vacuumtube-dynamic-hdr.patch`, `vacuumtube/patches/vacuumtube-refresh-rate.patch`, `vacuumtube/patches/vacuumtube-ignore-fractional-rr.patch`, `vacuumtube/patches/vacuumtube-userscripts-loader.patch`, `vacuumtube/patches/vacuumtube-dynamic-audio-channels.patch`, `vacuumtube/patches/vacuumtube-mod-features.patch`, `vacuumtube/patches/vacuumtube-kodi-ui-sounds.patch` and `vacuumtube/patches/vacuumtube-subtitle-pages.patch` (in this order), and run `npm install && npx electron-builder --linux --dir -c.electronVersion=44.5.1`.
   - Publish `dist/linux-unpacked/resources/app.asar` as a standalone release asset; replace `dist/linux-unpacked/vacuumtube` and `dist/linux-unpacked/libffmpeg.so` with your custom Electron `v44.5.1` binaries, remove `dist/linux-unpacked/resources/app.asar`, and archive `dist/linux-unpacked/` into `vacuumtube-mod-electron-x86_64.tar.gz`.

## Credits & License

- **Vacuum Tube**: [shy1132/VacuumTube](https://github.com/shy1132/VacuumTube) (MIT)
- **Hyprland**: [hyprwm/Hyprland](https://github.com/hyprwm/Hyprland) (BSD-3-Clause)
- **LibreELEC**: [Team LibreELEC](https://libreelec.tv) (GPL-2.0-or-later)
- **E-AC-3 Patches**: Adapted from [Alex313031/thorium](https://github.com/Alex313031/thorium)
- **Custom JS Userscripts**: Credit to **hcliec001** (LibreELEC forums)
- **Dynamic Stereo / 5.1 Channel Switching**: Shoutout to **nissel** (LibreELEC forums)

Packaging scripts and integration code in this repository are licensed under **GPL-2.0-or-later** (see [LICENSE](LICENSE)).

## 5.1 audio on displays that accept only 2 PCM channels (add-on 1.3.23)

`bin/hdr-watcher.py` reads the display's ELD and picks one of three modes whenever a 5.1 video plays:

1. **Plain 5.1 PCM**: for displays/AVRs that report 6 or 8 PCM channels. Nothing to configure, the audio
   settings are not shown.
2. **Stereo downmix**: for displays that report at most 2 PCM channels. The 6-channel sink goes through an own ALSA
   `route` downmix (`vtmod_down`, managed block in `/storage/.config/asound.conf`). Levels
   (front/center/surround/LFE, default 50/40/50/25 %) are add-on settings.
3. **Dolby Digital (AC-3)**: optional on the same displays if they list AC-3 5.1 in their ELD.
   `bin/ac3-bridge.py` records the `vtmod` sink monitor, encodes AC-3 with ffmpeg and sends the IEC 61937
   bitstream to the HDMI device, so all six channels reach the AVR (like Kodi's passthrough).

The add-on checks the ELD at every start (Kodi log: `Display: LPCM max N ch, AC-3 max M ch -> ...`) and shows the
"Audio" settings category with the choice *Stereo downmix / Dolby Digital (AC-3)* only when the display needs it.
For AC-3, ffmpeg is taken from `/storage/ffmpeg` if present, otherwise it is downloaded once to the add-on data folder
(setting "ffmpeg download URL", default: the johnvansickle.com static build).

If AC-3 cannot be started (no ffmpeg, bridge errors three times in a minute) the add-on falls back to the downmix;
if the downmix sink cannot be loaded, to plain 2 channels. Logs: `/tmp/vtmod-hdr-watcher.log`, `/tmp/vtmod-ac3-bridge.log`.
