// The progress bar of the player controls, or null while the controls are not on screen.
'use strict'
module.exports = function controlsBar() {
    try {
        let el = document.querySelector('ytlr-watch-default yt-focus-container[idomkey="controls"] ytlr-progress-bar')
        if (!el) return null
        const bar = el
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.bottom <= 0 || r.top >= innerHeight) return null
        for (let i = 0; el && i < 14 && el !== document.body; i++, el = el.parentElement) {
            const cs = getComputedStyle(el)
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.2) return null
        }
        return bar
    } catch { return null }
}
