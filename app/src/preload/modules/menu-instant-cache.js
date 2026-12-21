'use strict'

// Original 45-second in-memory Home / Subscriptions / Library replay.
// Account-aware, session-only, bounded, with conservative invalidation.
const { ipcRenderer } = require('electron')
const configManager = require('../config')
const xhrModifiers = require('../util/xhrModifiers')
const { createMenuResponseCache } = require('../util/menu-response-cache-core')

const ACCOUNT_COOKIE_NAMES = new Set([
    'SAPISID', 'APISID', '__Secure-1PAPISID', '__Secure-3PAPISID',
    'SID', '__Secure-1PSID', '__Secure-3PSID', 'HSID', 'SSID'
])
function stableSessionCookies() {
    try {
        return document.cookie.split(';').map(part => part.trim()).filter(part => {
            const index = part.indexOf('=')
            return index > 0 && ACCOUNT_COOKIE_NAMES.has(part.slice(0, index))
        }).sort().join(';')
    } catch { return '' }
}

module.exports = () => {
    const cache = createMenuResponseCache({
        enabled: () => !!configManager.get().experimental_instant_menus,
        sessionIdentity: stableSessionCookies
    })
    xhrModifiers.setMenuReplayCache(cache)
    window.addEventListener('hashchange', () => cache.onRouteChange(window.location.hash))
    window.addEventListener('vt-thumbnail-cache-clear', () => cache.clear('thumbnail-cache-clear'))
    ipcRenderer.on('config-update', (_event, next) => {
        if (!next.experimental_instant_menus) cache.clear('turned-off')
    })
}
