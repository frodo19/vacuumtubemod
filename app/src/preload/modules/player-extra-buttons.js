// Adds three shortcut buttons (Quality, Stats for nerds, Screen off) to the player's CC/Settings button group.
// They drive YouTube TV's own Settings menu with genuine input events sent from the main process.
'use strict'
const configManager = require('../config')
const { ipcRenderer } = require('electron')

const ATTR = 'data-vt-ext'
const STYLE_ID = 'vt-ext-buttons-style'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const onWatch = () => /^#\/watch/.test(location.hash)
const enabled = () => configManager.get().player_extra_buttons !== false
const KINDS = ['quality', 'stats', 'screenoff']
const wanted = () => { const c = configManager.get(); return KINDS.filter((k) => c[`player_button_${k}`] !== false) }

const ICONS = {
    quality: '<svg viewBox="0 0 24 24" width="100%" height="100%"><rect x="2" y="5" width="20" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><text x="12" y="15.6" font-size="8.6" font-weight="700" text-anchor="middle" fill="currentColor" font-family="Arial,sans-serif">HD</text></svg>',
    screenoff: '<svg viewBox="0 0 24 24" width="100%" height="100%"><rect x="2" y="4.5" width="20" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="8" y="20" width="8" height="2" fill="currentColor"/><path d="M3 3 L21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    stats: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="11" y="10.5" width="2" height="6.5" fill="currentColor"/><rect x="11" y="6.8" width="2" height="2.2" fill="currentColor"/></svg>'
}
const LABELS = { quality: 'Quality', stats: 'Stats for nerds', screenoff: 'Screen off' }
const localeProvider = require('../util/localeProvider')
const labelOf = (kind) => {
    try {
        const t = localeProvider.getLocale()?.settings?.subtitle_translation
        return (kind === 'quality' ? t?.bar_quality : kind === 'screenoff' ? t?.bar_screenoff : t?.bar_stats) || LABELS[kind]
    } catch { return LABELS[kind] }
}

function findGear() {
    const cc = document.querySelector('ytlr-captions-button')
    if (cc) {
        let gear = cc.nextElementSibling
        while (gear && gear.hasAttribute(ATTR)) gear = gear.nextElementSibling
        return gear ? { cc, gear, group: cc.parentElement } : null
    }
    // videos without captions have no CC button: the settings gear is then the last button of the right-most control group
    const groups = Array.from(document.querySelectorAll('.clJQEe')).filter((g) => g.querySelector('ytlr-button-renderer') && !g.querySelector('ytlr-redux-connect-ytlr-like-button'))
    const group = groups[groups.length - 1]
    if (!group) return null
    const btns = Array.from(group.children).filter((c) => !c.hasAttribute(ATTR) && c.tagName === 'YTLR-BUTTON-RENDERER')
    const gear = btns[btns.length - 1]
    return gear ? { cc: null, gear, group } : null
}
const exts = () => Array.from(document.querySelectorAll(`[${ATTR}]`))
const gearButton = () => findGear()?.gear.querySelector('yt-button-container') || findGear()?.gear

function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return
    const s = document.createElement('style')
    s.id = STYLE_ID
    s.textContent = `[${ATTR}] { display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box;
        color:#fff; border-radius:50%; outline:none; vertical-align:middle; flex:0 0 auto; }
        html.vt-ext-busy ytlr-overlay-two-panel-renderer, html.vt-ext-busy ytlr-overlay-section-renderer { opacity:0 !important; transition:none !important; }
        html.vt-sel-on ytlr-button-renderer.zylon-focus, html.vt-sel-on ytlr-button-renderer .zylon-focus,
        html.vt-sel-on ytlr-toggle-button-renderer.zylon-focus, html.vt-sel-on ytlr-toggle-button-renderer .zylon-focus { background:transparent !important; background-color:transparent !important; box-shadow:none !important; }
        html.vt-sel-on ytlr-button-renderer .zylon-focus yt-icon, html.vt-sel-on ytlr-toggle-button-renderer .zylon-focus yt-icon { filter:invert(1) !important; }
        [${ATTR}]:focus, [${ATTR}][data-vt-sel] { background:rgba(255,255,255,.92); color:#0f0f0f; }`
    ;(document.head || document.documentElement).appendChild(s)
}

let cache = null // last measured { size, gap }: the framework re-renders the row and drops our nodes, re-add them at once with the same size
function ensureButtons() {
    const f = findGear()
    if (!f || !f.group) return
    const want = wanted()
    const have = exts().map((b) => b.getAttribute(ATTR))
    if (have.length === want.length && want.every((k, i) => have[i] === k)) return
    exts().forEach((b) => b.remove()) // the switches changed: rebuild the set
    const ref = f.gear.querySelector('yt-button-container') || f.gear
    const r = ref.getBoundingClientRect()
    if (r.width && r.height) {
        const size = Math.round(Math.min(r.width, r.height))
        if (f.cc) cache = { size, gap: Math.max(0, Math.round(r.left - f.cc.getBoundingClientRect().right)) }
        else cache = { size, gap: cache ? cache.gap : 0 }
    }
    if (!cache) return // never measured yet
    const gap = cache.gap
    ensureStyle()
    const make = (kind) => {
        const b = document.createElement('div')
        b.setAttribute(ATTR, kind)
        b.setAttribute('role', 'button')
        b.setAttribute('tabindex', '-1')
        b.setAttribute('hybridnavfocusable', 'true')
        b.setAttribute('aria-label', LABELS[kind])
        b.style.width = b.style.height = `${cache.size}px`
        b.style.marginLeft = `${gap}px`
        b.innerHTML = `<span style="display:block;width:55%;height:55%">${ICONS[kind]}</span>`
        b.addEventListener('click', () => run(kind))
        return b
    }
    want.slice().reverse().forEach((k) => f.gear.insertAdjacentElement('afterend', make(k)))
}

const send = (spec) => ipcRenderer.invoke('vt-input', spec).catch(() => false)
async function clickEl(el) {
    const r = el.getBoundingClientRect()
    await send({ kind: 'click', x: r.left + r.width / 2, y: r.top + r.height / 2 })
}
const menuItems = () => Array.from(document.querySelectorAll(
    'ytlr-overlay-panel-item-list-renderer ytlr-button[role="menuitem"], ytlr-overlay-panel-item-list-renderer ytlr-button[role="checkbox"]'))
async function waitFor(fn, timeout = 3000) {
    const start = Date.now()
    while (Date.now() - start < timeout) {
        const v = fn()
        if (v) return v
        await sleep(100)
    }
    return null
}
const isFocused = (el) => !!el && (document.activeElement === el || el.contains(document.activeElement))

async function openSettings() {
    const btn = gearButton()
    if (!btn) return false
    document.activeElement?.blur?.()
    await clickEl(btn)
    return !!(await waitFor(() => menuItems().length > 0))
}

let busy = false
let qualityMode = false // Quality submenu opened by our button: one Back/choice should close the whole overlay
let closing = false
async function closeAll() {
    if (closing) return
    closing = true
    try {
        for (let i = 0; i < 5 && menuItems().length; i++) {
            await send({ kind: 'key', key: 'Escape' })
            await sleep(180)
        }
    } finally { closing = false; qualityMode = false }
}
const barShown = () => {
    try {
        let el = findGear()?.gear
        if (!el) return false
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.bottom <= 0 || r.top >= window.innerHeight) return false
        for (let i = 0; el && i < 14 && el !== document.body; i++, el = el.parentElement) {
            const cs = getComputedStyle(el)
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.2) return false
        }
        return true
    } catch { return false }
}
// started from a remote shortcut: the player bar may be hidden, bring it up first so the clicks land on real buttons
async function wakeBar() {
    if (barShown()) return true
    await send({ kind: 'key', key: 'Down' })
    const ok = await waitFor(barShown, 1500)
    await sleep(350)
    return !!ok
}
// the player toggles its own Stats panel directly, no need to go through the settings menu
function toggleStatsDirect() {
    try {
        const player = document.querySelector('.html5-video-player') || document.getElementById('movie_player')
        if (!player || typeof player.showVideoInfo !== 'function' || typeof player.hideVideoInfo !== 'function') return false
        const visible = typeof player.isVideoInfoVisible === 'function' ? !!player.isVideoInfoVisible() : statsOn()
        if (visible) player.hideVideoInfo()
        else player.showVideoInfo()
        return true
    } catch { return false }
}
// Screen off: a pure black layer over everything, playback and sound go on. Any key or click brings the picture back.
const CURTAIN_ID = 'vt-screen-off'
let curtainAt = 0
const curtain = () => document.getElementById(CURTAIN_ID)
function screenOff(on) {
    const cur = curtain()
    if (!on) { cur?.remove(); return }
    if (cur) return
    const d = document.createElement('div')
    d.id = CURTAIN_ID
    d.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483647;cursor:none;'
    curtainAt = Date.now()
    d.addEventListener('pointerdown', () => screenOff(false), true)
    ;(document.body || document.documentElement).appendChild(d)
    try { document.activeElement?.blur?.() } catch {}
}
async function run(kind, wake) {
    if (kind === 'screenoff') { screenOff(true); return }
    if (busy) return
    if (kind === 'stats' && toggleStatsDirect()) { setTimeout(paint, 120); return }
    busy = true
    try {
        if (wake) await wakeBar()
        if (kind === 'stats') document.documentElement.classList.add('vt-ext-busy')
        if (!(await openSettings())) return
        await sleep(300)
        if (kind === 'quality') {
            const q = menuItems()[0]
            if (!q) return
            if (isFocused(q)) await send({ kind: 'key', key: 'Return' })
            else await clickEl(q)
            qualityMode = true
        } else if (kind === 'stats') {
            document.documentElement.classList.add('vt-ext-busy')
            const boxes = menuItems().filter((el) => el.getAttribute('role') === 'checkbox')
            const target = boxes[boxes.length - 1] // "Stats for nerds" is the last checkbox in the menu
            if (!target) return
            const before = target.getAttribute('aria-checked')
            const r = target.getBoundingClientRect()
            if (r.width && r.top >= 0 && r.bottom <= window.innerHeight) await clickEl(target)
            await sleep(250)
            if (target.getAttribute('aria-checked') === before) { // click did nothing: step there with keys
                for (let i = 0; i < 16 && !isFocused(target); i++) {
                    await send({ kind: 'key', key: 'Down' })
                    await sleep(60)
                }
                if (!isFocused(target)) return
                await send({ kind: 'key', key: 'Return' })
                await sleep(200)
            }
            await closeAll()
        }
    } catch (err) {
        console.error('[VT buttons] action failed', err)
    } finally {
        document.documentElement.classList.remove('vt-ext-busy')
        busy = false
    }
}

let sel = -1 // virtual selection: the framework keeps DOM focus on its own gear, we only highlight ours
const statsOn = () => {
    const p = document.querySelector('.html5-video-info-panel')
    return !!p && p.getClientRects().length > 0 && getComputedStyle(p).display !== 'none'
}
// selected with the remote -> big white disc (like any focused button);
// Stats panel on but not selected -> only the icon itself turns solid (like the active CC button)
function paint() {
    const on = statsOn()
    document.documentElement.classList.toggle('vt-sel-on', sel >= 0)
    // the caption under the focused gear names the selected button instead of "Settings"
    try {
        const g = findGear()?.gear, lab = g && g.querySelector('yt-icon-button > div > yt-formatted-string')
        if (lab) {
            const cur = exts()[sel]
            if (cur) {
                if (!lab.hasAttribute('data-vt-orig')) lab.setAttribute('data-vt-orig', lab.textContent)
                const t = labelOf(cur.getAttribute(ATTR))
                if (lab.textContent !== t) lab.textContent = t
            } else if (lab.hasAttribute('data-vt-orig')) {
                lab.textContent = lab.getAttribute('data-vt-orig'); lab.removeAttribute('data-vt-orig')
            }
        }
    } catch {} // hide the framework's own focus disc while one of our buttons is selected
    exts().forEach((el, k) => {
        const isSel = k === sel
        const solid = !isSel && on && el.getAttribute(ATTR) === 'stats'
        if (isSel) el.setAttribute('data-vt-sel', '1'); else el.removeAttribute('data-vt-sel')
        if (isSel) { el.style.background = 'rgba(255,255,255,.95)'; el.style.color = '#0f0f0f' }
        else { el.style.background = ''; el.style.color = '' }
        if (el.getAttribute(ATTR) !== 'stats') return // only the info icon has a solid state
        const c = el.querySelector('circle'), rs = el.querySelectorAll('rect')
        if (c) { c.setAttribute('fill', solid ? 'currentColor' : 'none') }
        rs.forEach((r) => r.setAttribute('fill', solid ? '#1a1a1a' : 'currentColor'))
    })
}
function setSel(i) { sel = i; paint() }

let learnKind = null
const keyIdOf = (e) => (e.code && e.code !== 'Unidentified' ? e.code : e.key)

module.exports = function installPlayerExtraButtons() {
    // first listener: while the screen is off, the first key press only brings the picture back
    window.addEventListener('keydown', (e) => {
        if (!curtain()) return
        e.preventDefault(); e.stopImmediatePropagation()
        if (e.repeat || Date.now() - curtainAt < 700) return // the key press that started it must not end it
        screenOff(false)
    }, true)
    window.addEventListener('hashchange', () => { if (!onWatch()) screenOff(false) })
    // remote/keyboard shortcuts for the Quality and Stats actions (learned from the settings)
    window.addEventListener('keydown', (e) => {
        if (e.repeat) return
        const cfg = configManager.get()
        if (learnKind) {
            e.preventDefault(); e.stopImmediatePropagation()
            const k = learnKind; learnKind = null
            const id = keyIdOf(e)
            configManager.set({ stats_key: id })
            require('./screenshot').toast((k === 'quality' ? 'Quality' : 'Stats') + ' key set: ' + id)
            return
        }
        if (busy || closing || !enabled() || !onWatch()) return
        const id = keyIdOf(e)
        let kind = null
        if (cfg.stats_key && id === cfg.stats_key) kind = 'stats'
        if (!kind) return
        e.preventDefault(); e.stopImmediatePropagation()
        if (sel >= 0) setSel(-1)
        run(kind, true)
    }, true)
    const BACK = ['Escape', 'Backspace', 'BrowserBack', 'GoBack', 'XF86Back']
    window.addEventListener('keydown', (e) => {
        if (closing) return
        if (qualityMode) {
            if (!menuItems().length) qualityMode = false
            else if (BACK.includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); closeAll(); return }
            else if (e.key === 'Enter' && !busy) { setTimeout(closeAll, 450) } // choice made: close everything
        }
        if (busy || !enabled() || !onWatch()) return
        const list = exts()
        if (!list.length) { if (sel >= 0) setSel(-1); return }
        const swallow = () => { e.preventDefault(); e.stopImmediatePropagation() }
        const gear = findGear()?.gear
        const active = document.activeElement
        if (sel >= 0) {
            if (e.key === 'ArrowRight') { swallow(); setSel(Math.min(sel + 1, list.length - 1)) }
            else if (e.key === 'ArrowLeft') { swallow(); setSel(sel - 1) }
            else if (e.key === 'Enter' || e.key === ' ' || e.key === 'NumpadEnter') {
                swallow()
                const kind = list[sel]?.getAttribute(ATTR)
                setSel(-1)
                if (kind) run(kind)
            } else {
                // the screenshot key must not drop the highlight, so the picture shows the selected button
                const shot = configManager.get().screenshot_key
                const id = e.code && e.code !== 'Unidentified' ? e.code : e.key
                if (shot && id === shot) return
                setSel(-1) // any other key: leave our buttons, let YouTube handle it
            }
            return
        }
        if (active?.hasAttribute?.(ATTR)) { // real focus landed on one of ours (framework navigated here)
            swallow()
            const i = list.indexOf(active)
            if (e.key === 'ArrowRight') setSel(Math.min(i + 1, list.length - 1))
            else if (e.key === 'ArrowLeft') setSel(Math.max(i - 1, 0))
            else { setSel(i); if (e.key === 'Enter' || e.key === ' ') { const k = active.getAttribute(ATTR); setSel(-1); run(k) } }
            return
        }
        if (e.key === 'ArrowRight' && gear && gear.contains(active)) {
            swallow()
            setSel(0)
        }
    }, true)

    const BAR_ID = 'vt-bar-style'
    const applyBar = () => {
        try {
            const off = Number(configManager.get().player_bar_offset) || 0
            let st = document.getElementById(BAR_ID)
            if (!off) { if (st) st.textContent = ''; return }
            if (!st) { st = document.createElement('style'); st.id = BAR_ID; (document.head || document.documentElement).appendChild(st) }
            // move only the progress bar and the button rows; the recommendations shelf in the same container stays put
            const sel = 'ytlr-watch-default yt-focus-container[idomkey="controls"]'
            const css = `${sel} ytlr-progress-bar, ${sel} > ytlr-player-actions-container { translate: 0 ${off}px !important; z-index: 20 !important; }`
            // z-index only applies to positioned elements: make sure ours are, so the recommendation cards don't cover them
            document.querySelectorAll(`${sel} ytlr-progress-bar, ${sel} > ytlr-player-actions-container`).forEach(e => {
                if (getComputedStyle(e).position === 'static') e.style.position = 'relative'
            })
            if (st.textContent !== css) st.textContent = css
        } catch {}
    }
    setInterval(applyBar, 700)
    // played part of the progress bar: own colour while the bar is idle (YouTube shows white); while it is focused
    // (seeking) YouTube's own red stays. The slider holds two bars, buffered first and played second.
    const PROG_ID = 'vt-progress-style'
    const applyProgress = () => {
        try {
            const c = String(configManager.get().progress_color || '')
            const ok = /^#[0-9a-fA-F]{3,8}$/.test(c)
            let st = document.getElementById(PROG_ID)
            if (!ok) { if (st) st.textContent = ''; return }
            if (!st) { st = document.createElement('style'); st.id = PROG_ID; (document.head || document.documentElement).appendChild(st) }
            const idle = 'ytlr-progress-bar:not(.zylon-focus):not(:focus-within)'
               // plain bar: 2nd child of the slider = played part. Chaptered bar: finished chapters (those before the one holding "current-chapter") + the current-chapter fill
               const css = `${idle} [idomkey="slider"] > div:nth-child(2),
                   ${idle} [idomkey="current-chapter"],
                   ${idle} [idomkey^="chapter-"]:has(~ [idomkey^="chapter-"] > [idomkey="current-chapter"]) { background-color: ${c} !important; }`
            if (st.textContent !== css) st.textContent = css
        } catch {}
    }
    setInterval(applyProgress, 700)
    const STATS_ID = 'vt-stats-style'
    const applyStats = () => {
        try {
            const c = configManager.get()
            const sc = (Number(c.stats_scale) || 100) / 100
            const op = (Number(c.stats_opacity) || 100) / 100
            const left = c.stats_corner === 'left'
            const w = Number(c.stats_width) || 0
            let st = document.getElementById(STATS_ID)
            if (!st) { st = document.createElement('style'); st.id = STATS_ID; (document.head || document.documentElement).appendChild(st) }
            const css = `.html5-video-info-panel { scale:${sc} !important; opacity:${op} !important; transform-origin:${left ? 'top left' : 'top right'} !important;
                top:0 !important; margin:0 !important; ${left ? 'left:0 !important; right:auto !important;' : 'right:0 !important; left:auto !important;'}
                ${w ? `max-width:${w}vw !important; width:auto !important; box-sizing:border-box !important;` : ''} }
                ${w ? `.html5-video-info-panel-content > div:not([style*="display: none"]) { display:grid !important; grid-template-columns:11.5em minmax(0,1fr) !important; column-gap:.6em !important; align-items:start !important; }
                .html5-video-info-panel-content > div > div { text-align:right !important; }
                .html5-video-info-panel-content > div > span { display:block !important; min-width:0 !important; text-align:left !important; white-space:normal !important; overflow-wrap:anywhere !important; word-break:break-word !important; }
                .html5-video-info-panel-content > div > span span { display:inline !important; white-space:normal !important; max-width:none !important; }` : ''}`
            if (st.textContent !== css) st.textContent = css
        } catch {}
    }
    setInterval(applyStats, 700)
    const tick = () => { try { if (enabled() && onWatch()) { ensureButtons(); paint() } } catch {} }
    let queued = false
    const obs = new MutationObserver(() => {
        if (queued) return
        queued = true
        requestAnimationFrame(() => { queued = false; tick() })
    })
    const startObs = () => document.body && obs.observe(document.body, { childList: true, subtree: true })
    if (document.body) startObs(); else window.addEventListener('DOMContentLoaded', startObs)
    setInterval(tick, 500)
}

module.exports.learn = (kind) => {
    learnKind = kind
    require('./screenshot').toast('Press the button you want to use for ' + (kind === 'quality' ? 'Quality' : 'Stats') + '…')
    setTimeout(() => { if (learnKind === kind) { learnKind = null; require('./screenshot').toast('Key not changed') } }, 10000)
}
