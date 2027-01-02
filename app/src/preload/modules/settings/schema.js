/*
every setting in the overlay comes from this file, as categories -> sections -> rows

to add a toggle, add a row below and its title and description to locale/en.json (and any other languages you speak please...) under settings.<config key>
to add a setting with its own screen, write a page in pages/, list it in pages/index.js, and link a row to it

the row types and their fields are documented in render.js
category and section titles come from settings.categories and settings.sections in the locale
*/

const { ipcRenderer } = require('electron')
const { SPONSORBLOCK_KEYS } = require('./pages/sponsorblock')
const { CODEC_KEYS } = require('./pages/h264ify')
const { GUIDE_TABS } = require('./pages/guide-tabs')

function ratio(locale, on, total) {
    return locale.generic.ratio.replace('{on}', on).replace('{total}', total);
}

function countOn(config, keys) {
    return keys.filter((key) => config[key]).length;
}

function formatUnit(unit, unitDisplay = 'long') {
    const format = new Intl.NumberFormat(window.ytcfg.data_.HL, { style: 'unit', unit, unitDisplay })
    return (value) => format.format(value);
}

module.exports = (locale) => [
    {
        id: 'general',
        sections: [
            {
                id: 'window',
                rows: [
                    { type: 'toggle', key: 'fullscreen', onChange: (value) => ipcRenderer.invoke('set-fullscreen', value) },
                    { type: 'toggle', key: 'no_window_decorations' },
                    { type: 'toggle', key: 'keep_on_top', onChange: (value) => ipcRenderer.invoke('set-on-top', value) }
                ]
            },
            {
                id: 'behavior',
                rows: [
                    { type: 'toggle', key: 'pause_on_blur' },
                    { type: 'choice', key: 'settings_ui_scale', options: [ 0, 100, 150, 200, 250, 300 ], format: (v) => v === 0 ? locale.ui_scale.automatic : v + '%', title: locale.ui_scale.title, description: locale.ui_scale.description },
                    { type: 'link', page: 'custom_startup', title: locale.custom_startup.title, summary: (config) => locale.custom_startup.destinations[config.startup_page] || config.startup_page },
                    { type: 'toggle', key: 'default_guest_mode' },
                    { type: 'toggle', key: 'screensaver_enabled' },
                    { type: 'choice', key: 'screensaver_timeout', options: [ 1, 2, 5, 10, 15, 30 ], format: formatUnit('minute'), dependsOn: 'screensaver_enabled' },
                    { type: 'choice', key: 'screensaver_dim_percentage', options: [ 50, 75, 90, 100 ], format: formatUnit('percent', 'short'), dependsOn: 'screensaver_enabled' },
                    { type: 'toggle', key: 'wayland_refresh_rate', hide: process.platform !== 'linux' },
                    {
                        type: 'toggle',
                        key: 'wayland_refresh_rate_skip_shorts',
                        sub: true,
                        dependsOn: 'wayland_refresh_rate',
                        hide: (config) => process.platform !== 'linux' || !config.wayland_refresh_rate
                    },
                    {
                        type: 'toggle',
                        key: 'wayland_refresh_rate_ignore_fractional',
                        sub: true,
                        dependsOn: 'wayland_refresh_rate',
                        hide: (config) => process.platform !== 'linux' || !config.wayland_refresh_rate
                    },
                    {
                        type: 'choice',
                        key: 'wayland_refresh_rate_delay',
                        options: Array.from({ length: 101 }, (_, i) => Number((i * 0.1).toFixed(1))),
                        format: (value) => `${Number(value).toFixed(1)}s`,
                        dependsOn: 'wayland_refresh_rate',
                        hide: process.platform !== 'linux'
                    }
                ]
            },
            {
                id: 'updates',
                rows: [
                    { type: 'toggle', key: 'auto_update', hide: !ipcRenderer.sendSync('can-auto-update') } //hidden if installation can't auto-update to begin with
                ]
            }
        ]
    },
    {
        id: 'playback',
        sections: [
            {
                id: 'content', column: 'left',
                rows: [
                    { type: 'toggle', key: 'adblock' },
                    {
                        type: 'toggle', key: 'sponsorblock', page: 'sponsorblock',
                        summary: (config) => ratio(locale, countOn(config, SPONSORBLOCK_KEYS), SPONSORBLOCK_KEYS.length)
                    },
                    { type: 'toggle', key: 'block_continue_watching' },
                    { type: 'toggle', key: 'dearrow' },
                    { type: 'toggle', key: 'dislikes' }
                ]
            },
            {
                id: 'subtitles', column: 'right',
                rows: [
                    { type: 'link', page: 'subtitle_translation', title: locale.subtitle_translation.title }
                ]
            },
            {
                id: 'player', column: 'right',
                rows: [
                    { type: 'toggle', key: 'player_button_quality', title: locale.subtitle_translation.bar_quality_title, description: locale.subtitle_translation.bar_quality_description },
                    { type: 'toggle', key: 'player_button_stats', title: locale.subtitle_translation.bar_stats_title, description: locale.subtitle_translation.bar_stats_description },
                    { type: 'toggle', key: 'player_button_screenoff', title: locale.subtitle_translation.bar_screenoff_title, description: locale.subtitle_translation.bar_screenoff_description },
                    { type: 'choice', key: 'progress_color', options: [ '', '#ff0000', '#ff9800', '#e91e63' ], format: (v) => v || locale.subtitle_translation.progress_color_default, title: locale.subtitle_translation.progress_color_title, description: locale.subtitle_translation.progress_color_description },
                    { type: 'choice', key: 'player_bar_offset', options: [ 0, 30, 60, 90, 120, 160, 200, 230, 260, 290, 320, 350, 400 ], format: (v) => v === 0 ? locale.subtitle_translation.px_default : (v > 230 ? v + ' px (' + locale.subtitle_translation.bar_overlap + ')' : v + ' px'), title: locale.subtitle_translation.bar_offset_title, description: locale.subtitle_translation.bar_offset_description },
                    { type: 'toggle', key: 'scrub_resume' },
                    { type: 'choice', key: 'scrub_resume_delay', options: [ 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 2, 3, 4, 5, 6, 8, 10 ], format: formatUnit('second'), dependsOn: 'scrub_resume' },
                    { type: 'toggle', key: 'pause_hide_bar' },
                    { type: 'choice', key: 'pause_hide_bar_delay', options: [ 3, 5, 10, 20, 30 ], format: formatUnit('second'), dependsOn: 'pause_hide_bar' },
                    { type: 'link', page: 'stats_for_nerds', title: locale.subtitle_translation.stats_page_title }
                ]
            },
            {
                id: 'quality', column: 'left',
                rows: [
                    { type: 'toggle', key: 'unlock_resolution' },
                    { type: 'toggle', key: 'remove_super_resolution' },
                    { type: 'toggle', key: 'hardware_decoding' },
                    { type: 'toggle', key: 'wayland_hdr', hide: process.platform !== 'linux' },
                    {
                        type: 'toggle',key: 'h264ify', page: 'h264ify',
                        title: locale.h264ify.enable_title, description: locale.h264ify.enable_description,
                        summary: (config) => ratio(locale, countOn(config, CODEC_KEYS), CODEC_KEYS.length)
                    }
                ]
            }
        ]
    },
    {
        id: 'appearance',
        sections: [
            {
                id: 'interface',
                rows: [
                    { type: 'toggle', key: 'hide_shorts' },
                    {
                        type: 'link', page: 'guide_tabs',
                        title: locale.guide_tabs.title,
                        summary: (config) => ratio(locale, GUIDE_TABS.filter((tab) => !(config.disabled_tabs || []).includes(tab)).length, GUIDE_TABS.length)
                    }
                ]
            },
            {
                id: 'userstyles',
                rows: [
                    { type: 'toggle', key: 'userstyles', page: 'userstyles', title: locale.userstyles.enable, description: locale.userstyles.description }
                ]
            }
        ]
    },
    {
        id: 'controls',
        sections: [
            {
                id: 'input',
                rows: [
                    { type: 'toggle', key: 'controller_support' },
                    { type: 'toggle', key: 'remote_keymap', hide: process.platform !== 'linux' },
                    {
                        type: 'button',
                        id: 'remote_keymap_editor',
                        sub: true,
                        dependsOn: 'remote_keymap',
                        hide: (config) => process.platform !== 'linux' || !config.remote_keymap,
                        title: locale.remote_keymap?.open_title || 'Open Remote Keymap Editor',
                        description: locale.remote_keymap?.open_description || 'Remap remote control buttons (short and long press) for playback and menus.',
                        run: ({ close } = {}) => {
                            if (typeof close === 'function') close()
                            setTimeout(() => {
                                if (typeof window.vtOpenKeymapEditor === 'function') {
                                    window.vtOpenKeymapEditor()
                                } else {
                                    window.dispatchEvent(new CustomEvent('vtmod:open-keymap-editor'))
                                }
                            }, 0)
                        }
                    },
                    { type: 'toggle', key: 'touch_overlay' },
                    { type: 'link', page: 'kodi_ui_sounds', title: locale.kodi_ui_sounds.title, summary: (config) => ratio(locale, [config.kodi_ui_sounds_navigation, config.kodi_ui_sounds_select, config.kodi_ui_sounds_back].filter(Boolean).length, 3) }
                ]
            },
            {
                id: 'devices',
                rows: [
                    { type: 'toggle', key: 'device_discoverability' },
                    { type: 'link', page: 'mac_permissions', title: locale.mac_permissions.title, hide: process.platform !== 'darwin' }
                ]
            }
        ]
    },
    {
        id: 'advanced',
        sections: [
            {
                id: 'performance',
                rows: [
                    { type: 'toggle', key: 'low_memory_mode' },
                    { type: 'toggle', key: 'experimental_instant_menus' },
                    { type: 'toggle', key: 'instant_guide_legacy_site',
                      title: 'Faster sidebar navigation — original YouTube version',
                      description: 'Removes one 150 ms delay after Up/Down on a native menu entry when the older YouTube TV code is detected. Not a separate speed boost from the option below.' },
                    { type: 'toggle', key: 'instant_guide_verified_site',
                      title: 'Faster sidebar navigation — newer YouTube version',
                      description: 'Removes one 150 ms delay after Up/Down on a native menu entry when the newer YouTube TV code is detected. Enable either or both; savings do not add together.' }
                ]
            },
            {
                id: 'userscripts',
                rows: [
                    { type: 'toggle', key: 'userscripts', page: 'userscripts', title: locale.userscripts.enable, description: locale.userscripts.description }
                ]
            },
            {
                id: 'experimental',
                rows: [
                    { type: 'notice', tone: 'warning', title: locale.features.notice_title, text: locale.features.notice_description },
                    { type: 'toggle', key: 'features_enabled', page: 'features', title: locale.features.enable_title, description: locale.features.enable_description }
                ]
            }
        ]
    }
]
