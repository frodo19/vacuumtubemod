// Built-in Kodi UI sounds: directional cursor, Select click, and Back.
// No userscript, diagnostic output, remote console or playback interception.
'use strict'
const { ipcRenderer } = require('electron')
const config = require('../config')

const CODES = Object.freeze({
    8:'back', 27:'back', 13:'select',
    37:'navigation', 38:'navigation', 39:'navigation', 40:'navigation',
    32768:'select', 32769:'back',
    32780:'navigation', 32781:'navigation', 32782:'navigation', 32783:'navigation',
    32785:'navigation', 32786:'navigation', 32787:'navigation', 32788:'navigation'
})
const KEY_NAMES = Object.freeze({
    ArrowUp:'navigation', ArrowDown:'navigation', ArrowLeft:'navigation', ArrowRight:'navigation',
    Enter:'select', ' ':'select', Escape:'back', Backspace:'back'
})

function eventSound(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return null
    if (event.key && Object.prototype.hasOwnProperty.call(KEY_NAMES, event.key)) {
        return KEY_NAMES[event.key]
    }
    return CODES[event.keyCode] || null
}

function inputIdentifier(event) {
    return event.key && KEY_NAMES[event.key] ? event.key : `keycode:${event.keyCode}`
}

function shouldPlay(sound, settings) {
    const key = { navigation:'kodi_ui_sounds_navigation', select:'kodi_ui_sounds_select', back:'kodi_ui_sounds_back' }[sound]
    return !!(key && settings[key] && Number(settings.kodi_ui_sounds_volume) > 0)
}

// UI sounds are for browsing only, not player controls. A watch route
// remains a watch route when playback is paused or before media has loaded.
// When a primary YouTube player is playing outside that route (for example,
// a cast handoff), keep its controls silent as well. Ignore browsing previews.
function isPlaybackActive(doc, win) {
    const hash = String(win?.location?.hash || '')
    if (/^#\/watch(?:[/?]|$)/.test(hash)) return true
    // Only fall back to the page marker when no routed page is known.
    if (!hash.startsWith('#/') && doc?.body?.classList?.contains('WEB_PAGE_TYPE_WATCH')) return true
    const video = doc?.querySelector?.('#movie_player video.html5-main-video, #player-container video.html5-main-video')
    return !!(video && !video.ended && !video.paused)
}

function install({doc = document, win = window, send = ipcRenderer.invoke.bind(ipcRenderer)} = {}) {
    const bytes = Object.create(null)
    const decoded = Object.create(null)
    const pending = Object.create(null)
    const pressed = new Set()
    let ctx = null
    let disposed = false

    // The trusted main process loads Kodi WAVs from disk, or fetches official
    // originals once and caches them. No script or markup is fetched/executed.
    Promise.resolve(send('vt-kodi-ui-sounds-get')).then(assets => {
        if (disposed || !assets) return
        for (const sound of ['cursor','click','back']) {
            if (assets[sound]) bytes[sound] = Uint8Array.from(assets[sound])
        }
    }).catch(() => {})

    function audioContext() {
        if (!ctx) {
            const Context = win.AudioContext || win.webkitAudioContext
            if (!Context) return null
            ctx = new Context()
        }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {})
        return ctx
    }

    function startBuffer(buffer, settings) {
        const audio = audioContext()
        if (!audio || disposed || isPlaybackActive(doc, win)) return
        const source = audio.createBufferSource()
        const gain = audio.createGain()
        source.buffer = buffer
        gain.gain.value = Math.min(1, Math.max(0, Number(settings.kodi_ui_sounds_volume) / 100))
        source.connect(gain)
        gain.connect(audio.destination)
        source.onended = () => { source.disconnect(); gain.disconnect() }
        source.start(0)
    }

    function play(sound, settings = config.get()) {
        if (disposed || !shouldPlay(sound, settings) || isPlaybackActive(doc, win)) return
        const file = {navigation:'cursor',select:'click',back:'back'}[sound]
        if (!file) return
        if (decoded[file]) { startBuffer(decoded[file], settings); return }
        if (!bytes[file]) return
        const audio = audioContext()
        if (!audio) return
        if (!pending[file]) {
            const raw = bytes[file]
            pending[file] = audio.decodeAudioData(raw.slice().buffer)
                .then(buffer => { decoded[file] = buffer; return buffer })
                .catch(() => null)
        }
        // First key still sounds once decode completes. Later keys use the decoded buffer.
        pending[file].then(buffer => { if (buffer) startBuffer(buffer, settings) })
    }

    function down(event) {
        const sound = eventSound(event)
        if (!sound) return
        const target = event.target
        if (target?.closest?.('input,textarea,select,[contenteditable="true"]')) return
        const id = inputIdentifier(event)
        if (event.repeat || pressed.has(id)) return // no audio spam on held remote keys
        pressed.add(id)
        play(sound)
    }
    function up(event) { pressed.delete(inputIdentifier(event)) }
    function reset() { pressed.clear() }
    doc.addEventListener('keydown', down, true)
    doc.addEventListener('keyup', up, true)
    win.addEventListener('blur', reset)
    return {
        dispose() {
            disposed = true
            doc.removeEventListener('keydown', down, true)
            doc.removeEventListener('keyup', up, true)
            win.removeEventListener('blur', reset)
            ctx?.close?.().catch(() => {})
        },
        play
    }
}

module.exports = () => install()
module.exports.install = install
module.exports.eventSound = eventSound
module.exports.shouldPlay = shouldPlay
module.exports.isPlaybackActive = isPlaybackActive
