// Two small helpers for the player, both switchable in the settings (General -> Behavior):
//  1. scrub_resume: after scrubbing with left/right the player waits on a still frame for OK; here the OK is pressed
//     for you after a short pause in the input, so the video simply continues from the new position.
//  2. pause_hide_bar: while the video is paused, the player bar slides down after a while (any key brings it back);
//     the dark gradient behind the bar fades out with it.
'use strict'
const configManager = require('../config')

const STYLE_ID = 'vt-pause-hide-style'
const HIDE_CLASS = 'vt-pause-hide'
const CSS = `html.${HIDE_CLASS} ytlr-watch-default yt-focus-container[idomkey="controls"] { transform: translateY(120%) !important; opacity: 0 !important; transition: transform .35s ease, opacity .35s ease !important; }
html.${HIDE_CLASS} ytlr-squeezeback-player-overlay > div[idomkey="shadow"] { opacity: 0 !important; transition: opacity .35s ease !important; }`

module.exports = function installScrubResume() {
    const watch = () => !!(document.body && document.body.classList.contains('WEB_PAGE_TYPE_WATCH'))
    const video = () => document.querySelector('.html5-video-player video') || document.querySelector('video')
    const cfg = () => configManager.get()

    let armed = false // the last thing the user did was scrubbing a playing video
    let scrubTimer = null
    let hideTimer = null
    let synthetic = false
    let hidden = false

    // ---- 2. the bar slides down while paused
    const unhide = () => {
        if (!hidden) return
        hidden = false
        document.documentElement.classList.remove(HIDE_CLASS)
    }
    const hide = () => {
        if (hidden) return
        if (!document.getElementById(STYLE_ID)) {
            const style = document.createElement('style')
            style.id = STYLE_ID
            style.textContent = CSS
            ;(document.head || document.documentElement).appendChild(style)
        }
        hidden = true
        document.documentElement.classList.add(HIDE_CLASS)
    }
    const armHideTimer = () => {
        clearTimeout(hideTimer)
        hideTimer = null
        const c = cfg()
        const v = video()
        if (!c.pause_hide_bar || !watch() || !v || !v.paused) return
        hideTimer = setTimeout(() => {
            const vv = video()
            if (cfg().pause_hide_bar && watch() && vv && vv.paused && !armed) hide()
        }, Math.max(1, Number(c.pause_hide_bar_delay) || 5) * 1000)
    }

    // ---- 1. continue after scrubbing
    const sendEnter = () => {
        const send = (type) => {
            const e = new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })
            ;(document.activeElement || document.body).dispatchEvent(e)
        }
        synthetic = true
        send('keydown')
        setTimeout(() => { try { send('keyup') } finally { synthetic = false } }, 40)
    }
    // YouTube pauses the video about a quarter of a second after the first arrow press, so with a very short delay
    // the pause may not have happened yet: keep looking for up to a second before giving up
    const fire = (tries = 0) => {
        scrubTimer = null
        if (!armed || !cfg().scrub_resume || !watch()) { armed = false; return }
        const v = video()
        if (v && v.paused) { armed = false; sendEnter(); return }
        if (tries < 20) { scrubTimer = setTimeout(() => fire(tries + 1), 50); return }
        armed = false
    }

    window.addEventListener('keydown', (e) => {
        try {
            if (synthetic || !e.isTrusted) return
            const dir = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
            const c = cfg()
            if (hidden) unhide()
            if (watch() && c.scrub_resume && dir && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                const v = video()
                if (!armed && v && !v.paused) armed = true // only a video that is playing right now
                if (armed) {
                    clearTimeout(scrubTimer)
                    scrubTimer = setTimeout(() => fire(), Math.max(0.1, Number(c.scrub_resume_delay) || 2) * 1000)
                }
            } else if (armed) {
                armed = false
                clearTimeout(scrubTimer)
            }
            armHideTimer()
        } catch {}
    }, true)

    window.addEventListener('keyup', (e) => {
        try {
            if (synthetic || !e.isTrusted) return
            if (armed && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                clearTimeout(scrubTimer)
                scrubTimer = setTimeout(() => fire(), Math.max(0.1, Number(cfg().scrub_resume_delay) || 2) * 1000)
            }
        } catch {}
    }, true)

    window.addEventListener('playing', () => { unhide(); clearTimeout(hideTimer) }, true)
    window.addEventListener('play', () => { unhide(); clearTimeout(hideTimer) }, true)
    window.addEventListener('pause', () => {
        if (!watch()) return
        armHideTimer()
    }, true)
}
