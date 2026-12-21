// Remembers whether the CC (captions) button was on and switches captions on again at the start of
// each video (YouTube TV forgets this when the app is restarted). Only your own CC presses are saved,
// so the state YouTube resets on startup never overwrites it.
// The captions are switched on through the player itself (no click, so the player bar stays closed);
// clicking the CC button is only the fallback.
'use strict'
const { ipcRenderer } = require('electron')
const configManager = require('../config')

const enabled = () => configManager.get().captions_remember !== false
const ccBtn = () => document.querySelector('ytlr-captions-button yt-button-container')
const pressed = (b) => b?.getAttribute('aria-pressed') === 'true'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const player = () => document.querySelector('.html5-video-player')
const apiOk = (p) => typeof p?.getOption === 'function' && typeof p?.setOption === 'function'
const trackId = (t) => (t && (t.vss_id || t.languageCode || t.name)) || ''
// the player itself knows whether a caption track is showing; right after the app starts the CC button can still look "off"
const currentTrack = () => { try { const p = player(); return apiOk(p) ? p.getOption('captions', 'track') : null } catch { return null } }
const captionsShowing = () => !!trackId(currentTrack())
// the CC click brings the player bar up; keep it out of sight while we do it
const STYLE_ID = 'vt-captions-auto-style'
const quiet = (on) => {
    try {
        if (on && !document.getElementById(STYLE_ID)) {
            const st = document.createElement('style')
            st.id = STYLE_ID
            st.textContent = 'html.vt-captions-auto ytlr-watch-default yt-focus-container[idomkey="controls"], html.vt-captions-auto ytlr-watch-default ytlr-squeezeback-player-overlay { opacity: 0 !important; transition: none !important; }'
            ;(document.head || document.documentElement).appendChild(st)
        }
        document.documentElement.classList.toggle('vt-captions-auto', on)
    } catch {}
}

module.exports = function installCaptionsRemember() {
    let apiTries = 0, clickTries = 0, last = 0, lastAuto = 0, loadAt = Date.now(), busy = false

    const remember = () => {
        const id = trackId(currentTrack())
        if (id) configManager.set({ captions_track: id })
        return id
    }
    const record = () => setTimeout(() => {
        try {
            const b = ccBtn()
            // ignore our own automatic switching and buttons whose state attribute is not there yet
            if (b && enabled() && Date.now() - lastAuto > 2500 && b.hasAttribute('aria-pressed')) {
                configManager.set({ captions_on: pressed(b) })
                if (pressed(b)) remember()
            }
        } catch {}
    }, 500)
    const onUser = (e) => {
        try {
            const t = e.target
            if (e.type === 'keydown' && !(e.key === 'Enter' || e.key === ' ')) return
            if (t?.closest?.('ytlr-captions-button')) record()
        } catch {}
    }
    window.addEventListener('keydown', onUser, true)
    window.addEventListener('click', onUser, true)

    // new video -> allow a fresh start attempt
    document.addEventListener('loadstart', () => { apiTries = 0; clickTries = 0; loadAt = Date.now() }, true)

    // 1) switch on through the player: no click, nothing opens
    const viaPlayer = async () => {
        const p = player()
        if (!apiOk(p)) return false
        try { if (typeof p.loadModule === 'function') p.loadModule('captions') } catch {}
        const saved = configManager.get().captions_track || ''
        const list = (() => { try { return p.getOption('captions', 'tracklist') } catch { return null } })()
        const attempts = []
        if (Array.isArray(list) && list.length && saved) {
            const t = list.find((x) => trackId(x) === saved) || list.find((x) => x.languageCode === saved)
            if (t) attempts.push(['list track', () => p.setOption('captions', 'track', t)])
        }
        if (saved) { // no track list in YouTube TV: name the track ourselves (".hu" = Hungarian, "a.hu" = automatic)
            const lang = saved.replace(/^a?\./, '')
            const asr = /^a\./.test(saved)
            const t = { languageCode: lang, vss_id: saved }
            if (asr) t.kind = 'asr'
            attempts.push(['named track ' + saved, () => p.setOption('captions', 'track', t)])
            attempts.push(['language only ' + lang, () => p.setOption('captions', 'track', { languageCode: lang })])
        }
        for (const fn of ['toggleSubtitlesOn']) {
            if (typeof p[fn] === 'function') attempts.push([fn, () => p[fn]()])
        }
        for (const [name, run] of attempts) {
            try {
                lastAuto = Date.now()
                run()
                await sleep(700)
                if (captionsShowing()) return true
            } catch {}
        }
        return false
    }
    // 2) fallback: press the CC button (this wakes the player bar, so it is kept out of sight for a while)
    const viaButton = async (b) => {
        quiet(true)
        try {
            b.click()
            lastAuto = Date.now()
            await sleep(600)
            if (pressed(b) || captionsShowing() || !document.contains(b)) return
            const r = b.getBoundingClientRect() // real input, only when the button is on screen
            if (r.width && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) {
                lastAuto = Date.now()
                await ipcRenderer.invoke('vt-input', { kind: 'click', x: r.left + r.width / 2, y: r.top + r.height / 2 }).catch(() => false)
                await sleep(600)
            }
        } finally { setTimeout(() => quiet(false), 5500) }
    }

    setInterval(async () => {
        if (busy) return
        try {
            if (!enabled()) return
            const v = document.querySelector('video')
            if (!v || v.readyState < 2) return
            const showing = captionsShowing()
            if (showing) { if (!configManager.get().captions_track) remember(); return }
            if (!configManager.get().captions_on) return
            if (Date.now() - loadAt < 3000 || Date.now() - last < 1500) return // let YouTube switch its own captions on first
            busy = true
            last = Date.now()
            if (apiTries < 1) {
                apiTries++
                if (await viaPlayer()) return
            }
            const b = ccBtn()
            if (b && b.hasAttribute('aria-pressed') && !pressed(b) && clickTries < 3 && !captionsShowing()) {
                clickTries++
                await viaButton(b)
            }
        } catch { quiet(false) } finally { busy = false }
    }, 1000)
}
