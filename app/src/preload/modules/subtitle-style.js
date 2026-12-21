// Optional native-caption styling: Arial Bold (CSS) and a lower position (JS).
// A transform on the caption *wrapper* changed the containing block of the absolutely
// positioned caption box, so the text jumped to the top of the screen. The offset is now
// applied with the independent `translate` property to the positioned caption box itself.
'use strict'
const configManager = require('../config')
const { ipcRenderer } = require('electron')

const STYLE_ID = 'vt-subtitle-style'
const ATTR = 'data-vt-sub-block'
const TEXT = [
    '.ytp-caption-segment', '.captions-text', '.caption-visual-line', '.caption-visual-line span',
    '[class*="caption" i] span', 'ytlr-caption-window span', '[class*="Caption" i] span'
]
const WRAPPERS = '.caption-window, ytlr-caption-window, [class*="caption-window" i]'

function css(cfg) {
    const out = []
    if (cfg.subtitle_arial_bold) {
        out.push(`${TEXT.join(',\n')} { font-family: Arial, "Liberation Sans", Helvetica, sans-serif !important; font-weight: 700 !important; }`)
    }
    const ol = Number(cfg.subtitle_outline) || 0
    if (ol > 0) { // outline thickness as a percentage of the font size, drawn as a ring of black text-shadows
        const r = ol / 100, shadows = []
        for (const k of [0.5, 1]) {
            const n = 24
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2
                shadows.push(`${(Math.cos(a) * r * k).toFixed(4)}em ${(Math.sin(a) * r * k).toFixed(4)}em 0 #000`)
            }
        }
        out.push(`${TEXT.join(',\n')} { text-shadow: ${shadows.join(', ')} !important; }`)
    }
    if (cfg.subtitle_center) out.push(`[${ATTR}], [${ATTR}] * { text-align: center !important; }`)
    return out.join('\n')
}

// Outermost absolutely/fixed positioned element (with text) inside each caption wrapper;
// falls back to the wrapper's first element child if nothing is positioned.
function findBlocks(doc) {
    const blocks = new Set()
    for (const wrapper of doc.querySelectorAll(WRAPPERS)) {
        const all = [wrapper, ...wrapper.querySelectorAll('*')]
        const positioned = all.filter((el) => {
            if (!(el.textContent || '').trim()) return false
            const pos = getComputedStyle(el).position
            return pos === 'absolute' || pos === 'fixed'
        })
        const top = positioned.filter((el) => !positioned.some((other) => other !== el && other.contains(el)))
        if (top.length) top.forEach((el) => blocks.add(el))
        else if ((wrapper.textContent || '').trim() && wrapper.firstElementChild) blocks.add(wrapper.firstElementChild)
    }
    return blocks
}

const controlsBar = require('../util/controls-bar')
const controlsVisible = () => !!controlsBar()

module.exports = function installSubtitleStyle() {
    let marked = new Set()
    const apply = () => {
        const cfg = configManager.get()
        const text = css(cfg)
        let el = document.getElementById(STYLE_ID)
        if (!text) el?.remove()
        else {
            if (!el) {
                el = document.createElement('style')
                el.id = STYLE_ID
                ;(document.head || document.documentElement).appendChild(el)
            }
            if (el.textContent !== text) el.textContent = text
        }

        const barOff = Number(cfg.player_bar_offset) || 0
        // while the player bar is on screen, captions move down together with it
        const barShift = barOff > 0 && controlsVisible() ? barOff : 0
        const offset = (Number(cfg.subtitle_offset) || 0) + barShift
        // page-style subtitles are not pushed up by YouTube when the bar appears, so they skip that compensation
        const pageBox = document.getElementById('vt-subtitle-pages-box')
        const center = !!cfg.subtitle_center
        const wanted = (offset > 0 || center || barOff > 0) ? findBlocks(document) : new Set()
        for (const old of marked) {
            if (!wanted.has(old)) {
                old.removeAttribute(ATTR)
                old.style.removeProperty('translate')
                old.style.removeProperty('transition')
                delete old.__vtDx
            }
        }
        const video = center ? document.querySelector('video') : null
        const vr = video ? video.getBoundingClientRect() : null
        for (const block of wanted) {
            block.setAttribute(ATTR, '1')
            // Horizontal: shift the whole box so its centre matches the video centre.
            let dx = 0
            if (vr && vr.width > 0) {
                const r = block.getBoundingClientRect()
                const natural = r.left + r.width / 2 - (block.__vtDx || 0)
                dx = Math.round(vr.left + vr.width / 2 - natural)
            }
            block.__vtDx = dx
            // a block that gets its first shift (a new page) jumps there, later changes glide
            const had = block.style.getPropertyValue('translate') !== ''
            block.style.setProperty('transition', had ? 'translate .2s ease-out' : 'none', 'important')
            const off = block === pageBox ? offset - barShift : offset
            if (off > 0 || dx) block.style.setProperty('translate', `${dx}px ${off}px`, 'important')
            else block.style.removeProperty('translate')
        }
        // the page box sits inside a shifted caption layer: undo the bar part of the shift for it
        if (pageBox && !wanted.has(pageBox)) {
            if (barShift && [...wanted].some((b) => b.contains(pageBox))) {
                pageBox.style.setProperty('transition', 'translate .2s ease-out', 'important')
                pageBox.style.setProperty('translate', `0px ${-barShift}px`, 'important')
            } else pageBox.style.removeProperty('translate')
        }
        marked = wanted
    }
    const start = () => {
        apply()
        ipcRenderer.on('config-update', () => setTimeout(apply, 0))
        window.addEventListener('vt-subtitle-refresh', apply) // a new page box asks for its shift at once
        setInterval(() => {
            const c = configManager.get()
            if (Number(c.subtitle_offset) > 0 || Number(c.player_bar_offset) > 0 || c.subtitle_center || marked.size) apply()
        }, 300)
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
}
