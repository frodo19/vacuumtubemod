const fs = require('fs')
const crypto = require('crypto')
const electron = require('electron')
const path = require('path')

const userData = electron.app.getPath('userData')
const legacyStateFile = path.join(userData, 'state.json')
const configFile = path.join(userData, 'config.json')
const tempConfigFile = configFile + '.tmp'
const oldConfigFile = configFile + '.old'

let changed = false;
let saveFailed = false;
let config = {}

const defaults = { //mess
    volume: 100, //video volume (0-100)
    adblock: true, //block ads
    sponsorblock: false, //enable sponsorblock
    sponsorblock_uuid: crypto.randomUUID(), //sponsorblock wants to track this per user so you can ask it for stats later
    sponsorblock_skip_sponsor: true,
    sponsorblock_skip_selfpromo: false,
    sponsorblock_skip_interaction: false,
    sponsorblock_skip_intro: false,
    sponsorblock_skip_outro: false,
    sponsorblock_skip_preview: false,
    sponsorblock_skip_hook: false,
    sponsorblock_skip_filler: false,
    dearrow: false, //replaces titles and thumbnails with more accurate and less sensationalized versions from a crowdsourced database (https://dearrow.ajay.app/)
    dislikes: false, //readds youtube dislikes via https://www.returnyoutubedislike.com/
    remove_super_resolution: false, //block "super resolution" (ai upscaled qualities)
    hide_shorts: false, //hide youtube shorts from homepage
    block_continue_watching: false, //blocks the "Video paused. Continue watching?" prompt that appears after being idle for a while
    h264ify: false, // enable codec blocking feature 
    h264ify_disable_webm: true, //when h264ify is enabled, block webm container streams
    h264ify_disable_vp8: true, //when h264ify is enabled, block vp8 streams
    h264ify_disable_vp9: true, //when h264ify is enabled, block vp9 streams
    h264ify_disable_av1: true, //when h264ify is enabled, block av1 streams
    unlock_resolution: false, //unlock resolution past window resolution
    hardware_decoding: true, //use hardware gpu video decoding
    wayland_hdr: false, //whether or not to enable wayland color management, which allows hdr but sometimes has issues on non-hdr systems
    wayland_refresh_rate: false, //whether or not to adjust display refresh rate to match video frame rate on wayland
    wayland_refresh_rate_skip_shorts: true, //whether or not to skip display refresh rate switching when watching YouTube Shorts
    wayland_refresh_rate_ignore_fractional: false, //whether or not to map NTSC fractional rates (23.976/29.97/59.94/119.88) to integer rates
    wayland_refresh_rate_delay: 0, //delay in seconds (0.0-10.0) after refresh rate change before starting playback
    startup_page: 'subscriptions', //preferred initial YouTube TV browse destination (home, subscriptions, library, music, gaming, news, podcasts, sports, movies_and_tv, live)
    subscriptions_startup_list: 'hide', //'hide' keeps the Subscriptions channel list collapsed before first render; 'show' keeps YouTube's default
    guide_tab_order: [], //optional custom sidebar order; empty means YouTube TV's original order
    experimental_instant_menus: true, //45s in-memory replay of top-level browse JSON (Home, Subscriptions, Library) on revisits
    instant_guide_legacy_site: false, //optional exact OoTvYc:48:47 150 -> 0 ms guide timer
    instant_guide_verified_site: false, //optional exact OoTvYc:118:47 150 -> 0 ms guide timer
    subtitle_desktop_catalogue: true, //full 156 YouTube WEB auto-translation targets in the native TV caption menu
    subtitle_virtual_scrollbar: true, //slim native caption-menu scrollbar with continuous hold paging
    subtitle_arial_bold: false, //render native captions in Arial Bold (falls back to Liberation Sans)
    player_extra_buttons: true, //Quality and Stats for nerds shortcut buttons next to CC/Settings in the player
    player_button_quality: true, //show the Quality button (needs player_extra_buttons)
    player_button_stats: true, //show the Stats for nerds button (needs player_extra_buttons)
    player_button_screenoff: true, //show the Screen off button (needs player_extra_buttons)
    subtitle_center: false, //centre native captions horizontally on the video
    subtitle_pages: 0, //page-style roll-up captions: 0 = YouTube scrolling, 2-4 = lines per page
    subtitle_remember_translation: false, //reuse the auto-translation language last picked in the caption menu
    subtitle_translate_lang: '', //set automatically by subtitle-remember-translation
    settings_ui_scale: 0, //VacuumTube settings window size in percent (0 = automatic, follows screen width)
    kodi_ui_sounds_navigation: true, //original Kodi cursor.wav on remote direction presses (menus only, never during playback)
    kodi_ui_sounds_select: true, //original Kodi click.wav on Enter/Select
    kodi_ui_sounds_back: true, //original Kodi back.wav on Back/Escape
    kodi_ui_sounds_volume: 25, //Kodi UI sounds volume, 0-100 percent
    stats_key: '', //key code that toggles Stats for nerds (learned from settings)
    screenshot_key: '', //key code that saves a screenshot (learned from settings)
    player_bar_offset: 0, //move the player control bar down by this many pixels
    progress_color: '#ff0000', //colour of the played part of the progress bar while it is not focused ('' = YouTube's white)
    stats_scale: 100, //Stats for nerds panel size in percent
    stats_opacity: 100, //Stats for nerds panel opacity in percent
    stats_width: 0, //Stats for nerds max width in percent of screen (0 = default), long lines wrap
    stats_corner: 'right', //Stats for nerds panel corner: right or left
    captions_remember: true, //switch the CC button on again at video start if it was on (YouTube TV forgets it after a restart)
    captions_on: false, //set automatically from your own CC presses
    captions_track: '', //id of the caption track that was showing (set automatically, used to switch the same one on again)
    subtitle_outline: 0, //black outline around native captions, percent of the font size (0 = YouTube's own style)
    subtitle_offset: 0, //move native captions down by this many pixels
    low_memory_mode: false, //enables env_isLimitedMemory
    fullscreen: false, //whether or not to launch in fullscreen, changes automatically if user enters/exits fullscreen
    features_enabled: false, //whether or not VacuumTube extended features are enabled
    music_mode_feature: false, //whether or not the music mode *feature* is enabled
    music_mode: false, //whether or not music mode *itself* is enabled
    ultrawide_feature: false, //whether or not to expand the interface via css to fill ultrawide displays
    remaining_time_feature: false, //whether or not to show videos remaining playback time
    no_window_decorations: false, //whether or not to disable window decorations
    keep_on_top: false, //whether or not to keep window on top
    pause_on_blur: false, //whether or not to pause video when out of focus (such as tabbing out)
    default_guest_mode: false, //automatically enter guest mode on launch
    userstyles: false, //whether or not to enable custom CSS injection
    disabled_userstyles: [], //array of filenames that are disabled
    userscripts: false, //whether or not to enable custom JS userscripts
    disabled_userscripts: [], //array of userscript filenames that are disabled
    touch_overlay: true, //whether or not to enable the touch overlay interface when touch is detected
    controller_support: true, //whether or not to enable game controller support
    remote_keymap: true, //whether or not to enable built-in Kodi & Remote Keymap + Editor
    device_discoverability: true, //whether or not to enable DIAL support
    auto_update: true, //whether or not to download and install updates automatically (only on installs that support it)
    screensaver_enabled: false, //whether or not to enable the inactivity dimmer screensaver
    screensaver_timeout: 5, //inactivity time in minutes before dimming
    screensaver_dim_percentage: 75, //percentage to dim the screen (e.g. 75 = 75% dark)
    scrub_resume: true, //after scrubbing with left/right the video continues by itself (no OK press needed)
    scrub_resume_delay: 2, //seconds without input after scrubbing before the video continues
    pause_hide_bar: true, //the player bar slides down while the video is paused
    pause_hide_bar_delay: 5 //seconds without input before the bar slides down
}

function init(overrides = {}) {
    if (fs.existsSync(legacyStateFile) && !fs.existsSync(configFile)) {
        console.log('[config] Migrating legacy state.json')
        fs.renameSync(legacyStateFile, configFile)
    }

    let parsed = fs.existsSync(configFile) ? readConfig(configFile) : null;
    if (fs.existsSync(configFile) && !parsed) {
        console.error(`[config] ${configFile} is not valid, backing it up to ${oldConfigFile} and starting with default config`)

        try {
            fs.renameSync(configFile, oldConfigFile)
        } catch (err) {
            console.error('[config] Failed to back up invalid config file', err)
        }
    }

    if (parsed) {
        console.log(`[config] Reading config from ${configFile}`)

        if (parsed['0']) { //i was accidentally still passing the path of the config file to the init function before the overrides (old behavior), causing it to apply the path string as an override and ignore the actual overrides... oops
            for (let key of Object.keys(parsed)) {
                if (!isNaN(Number(key))) { //remove each character of the path string...
                    delete parsed[key];
                }
            }

            changed = true;
        }

        config = {
            ...defaults,
            ...parsed
        }

        if (Object.keys(config).length > Object.keys(parsed).length) { //some defaults were missing
            changed = true;
        }

        console.log('[config] Loaded config', config)
    } else {
        console.log('[config] Initializing default config')

        config = {
            ...defaults,
            ...overrides
        }

        changed = true;
    }

    save()

    setInterval(save, 500)

    return config;
}

function save() {
    if (!changed) return;

    try {
        writeConfig(config)
        changed = false;
        saveFailed = false;
        console.log('[config] Saved config to file')
        return true;
    } catch (err) {
        if (!saveFailed) {
            console.error('[config] Failed to write config file, will keep retrying', err)
        }

        saveFailed = true;
        return false; //stays changed, so it's retried on the next save
    }
}

function writeConfig(value) {
    fs.mkdirSync(userData, { recursive: true })

    //atomic write to avoid corruption
    let fd = fs.openSync(tempConfigFile, 'w')
    try {
        fs.writeSync(fd, JSON.stringify(value, null, 4))
        fs.fsyncSync(fd)
    } finally {
        fs.closeSync(fd)
    }

    fs.renameSync(tempConfigFile, configFile)
}

function update(newConfig = {}) {
    config = {
        ...defaults,
        ...config,
        ...newConfig
    }

    changed = true;
}

function get() {
    return config;
}

function readConfig(file) {
    try {
        let json = JSON.parse(fs.readFileSync(file, 'utf-8'))
        if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;

        return json;
    } catch {
        return null;
    }
}

module.exports = {
    init,
    save,
    update,
    get
}
