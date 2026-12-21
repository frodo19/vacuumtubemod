// Kodi UI sounds controls (Settings > Controls & Tools).
'use strict'
const configManager = require('../../../config')
const volume = () => Math.max(0, Math.min(100, Number(configManager.get().kodi_ui_sounds_volume) || 0))
const adjust = (delta) => configManager.set({ kodi_ui_sounds_volume: Math.max(0, Math.min(100, volume() + delta)) })

module.exports = {
    id: 'kodi_ui_sounds',
    title: (locale) => locale.kodi_ui_sounds.title,
    description: (locale) => locale.kodi_ui_sounds.description,
    rows: (settings, locale) => [
        { type: 'toggle', key: 'kodi_ui_sounds_navigation', title: locale.kodi_ui_sounds.navigation_title, description: locale.kodi_ui_sounds.navigation_description },
        { type: 'toggle', key: 'kodi_ui_sounds_select', title: locale.kodi_ui_sounds.select_title, description: locale.kodi_ui_sounds.select_description },
        { type: 'toggle', key: 'kodi_ui_sounds_back', title: locale.kodi_ui_sounds.back_title, description: locale.kodi_ui_sounds.back_description },
        { type: 'button', title: locale.kodi_ui_sounds.volume_down, description: locale.kodi_ui_sounds.volume_current.replace('{0}', volume()), run: () => adjust(-5) },
        { type: 'button', title: locale.kodi_ui_sounds.volume_up, description: locale.kodi_ui_sounds.volume_current.replace('{0}', volume()), run: () => adjust(5) }
    ]
}
