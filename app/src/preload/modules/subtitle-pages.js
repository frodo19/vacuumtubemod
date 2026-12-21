// Page-style captions. The timed caption data that the player itself requests (timedtext) is read as json3 and
// turned into pages of 2-4 lines. A whole page appears when its first word is spoken and disappears when its
// last word is done, then the next page follows - nothing scrolls. YouTube's own caption window is only hidden.
// Text style comes from YouTube's own caption segment, so the other subtitle settings (font, outline, offset,
// centering) keep working; a page is a few `.ytp-caption-segment` lines inside the caption layer.
'use strict'
const configManager = require('../config')
const xhrModifiers = require('../util/xhrModifiers')
const core = require('../util/subtitle-pages-core')
const controlsBar = require('../util/controls-bar')

const STYLE_ID = 'vt-subtitle-pages-style'
const BOX_ID = 'vt-subtitle-pages-box'
const CSS = `.caption-window { visibility: hidden !important; }
#${BOX_ID} { position: absolute; left: 5%; width: 90%; bottom: 5%; pointer-events: none; display: flex; flex-direction: column; }
#${BOX_ID} > div { display: block !important; width: fit-content; max-width: none; white-space: nowrap !important; }`

const videoId = () => (/[?&]v=([^&]+)/.exec(location.hash) || [])[1] || ''

module.exports = function installSubtitlePages() {
    let cues = null // { vid, track, words }
    let lastUrl = ''
    let segStyle = null // inline style and font size of the last native caption segment
    let lastNative = 0
    let pages = null
    let pagesKey = ''
    let shownKey = ''
    let box = null
    let lift = 0 // layer units the page is raised while the player controls are on screen

    const load = (url) => {
        try {
            const u = new URL(url, location.origin)
            u.searchParams.set('fmt', 'json3')
            const href = u.toString()
            if (href === lastUrl) return
            lastUrl = href
            const vid = u.searchParams.get('v') || videoId()
            // one caption track = video + language + translation + kind; parts of the same track are merged
            const track = ['lang', 'tlang', 'kind', 'name'].map((k) => u.searchParams.get(k) || '').join('|')
            fetch(href, { credentials: 'include' })
                .then((r) => r.json())
                .then((json) => {
                    const words = core.parseJson3(json)
                    if (!words.length) return
                    const same = cues && cues.vid === vid && cues.track === track
                    cues = { vid, track, words: same ? core.mergeWords(cues.words, words) : words }
                    pagesKey = ''
                })
                .catch(() => { if (href === lastUrl) lastUrl = "" })
        } catch {}
    }

    xhrModifiers.addRequestModifier((url, body) => {
        try { if (Number(configManager.get().subtitle_pages) >= 2 && /timedtext/.test(String(url))) load(String(url)) } catch {}
        return body
    })

    const clean = () => {
        document.getElementById(STYLE_ID)?.remove()
        document.getElementById(BOX_ID)?.remove()
        box = null
        shownKey = ''
    }

    // While the player controls are shown the page sits above their progress bar, afterwards it drops back
    const updateLift = (layer) => {
        if (!box || box.parentElement !== layer) return
        let target = 0
        const bar = controlsBar()
        const lr = layer.getBoundingClientRect()
        const scale = layer.offsetHeight ? lr.height / layer.offsetHeight : 1
        if (bar && scale > 0) {
            const natural = box.getBoundingClientRect().bottom + lift * scale
            const wanted = bar.getBoundingClientRect().top - lr.height * 0.03
            target = Math.max(0, Math.round((natural - wanted) / scale))
        }
        if (Math.abs(target - lift) > 1 || (target === 0 && lift !== 0)) {
            lift = target
            box.style.bottom = lift ? `calc(5% + ${lift}px)` : ''
        }
    }

    const tick = () => {
        const size = Number(configManager.get().subtitle_pages) || 0
        if (size < 2 || !/^#\/watch/.test(location.hash)) {
            if (document.getElementById(STYLE_ID) || document.getElementById(BOX_ID)) clean()
            return
        }
        const now = Date.now()
        // remember the look of YouTube's own captions (also while they are hidden)
        const seg = document.querySelector('.caption-window .ytp-caption-segment')
        if (seg) {
            lastNative = now
            segStyle = { css: seg.getAttribute('style') || '', size: parseFloat(getComputedStyle(seg).fontSize) || 0 }
        }
        const layer = document.getElementById('ytp-caption-window-container')
        const video = document.querySelector('video')
        const armed = !!(cues && cues.vid === videoId() && segStyle && segStyle.size && layer && video)
        // YouTube's own window is only hidden once pages can take over
        const styleEl = document.getElementById(STYLE_ID)
        if (armed && !styleEl) {
            const style = document.createElement('style')
            style.id = STYLE_ID
            style.textContent = CSS
            ;(document.head || document.documentElement).appendChild(style)
        } else if (!armed && styleEl) styleEl.remove()
        if (!armed) { document.getElementById(BOX_ID)?.remove(); box = null; shownKey = ''; return }

        // captions switched off in the player? The CC button says so; without it YouTube's own window is the hint
        const ccBtn = document.querySelector('ytlr-captions-button yt-button-container')
        const captionsOn = ccBtn && ccBtn.hasAttribute('aria-pressed') ? ccBtn.getAttribute('aria-pressed') === 'true' : now - lastNative < 12000
        const cpl = Math.max(12, Math.floor((layer.offsetWidth * 0.9) / (segStyle.size * 0.55)))
        const key = `${cpl}/${size}`
        if (pagesKey !== key || !pages) { pages = core.buildPages(cues.words, cpl, size); pagesKey = key }
        const page = captionsOn ? core.pageAt(pages, video.currentTime * 1000) : null
        const center = !!configManager.get().subtitle_center
        const showKey = page ? `${page.start}|${size}|${center}|${segStyle.css}` : ''
        if (showKey === shownKey) { updateLift(layer); return }
        shownKey = showKey
        // no page on screen: leave no element above the video (an extra layer can make HDR video darker)
        if (!page) { box?.remove(); box = null; return }
        if (!box || box.parentElement !== layer) {
            box?.remove()
            box = document.createElement('div')
            box.id = BOX_ID
            layer.appendChild(box)
        }
        box.textContent = ''
        box.style.alignItems = center ? 'center' : 'flex-start'
        for (const text of page.lines) {
            const d = document.createElement('div')
            d.className = 'ytp-caption-segment'
            d.style.cssText = segStyle.css
            d.textContent = text
            box.appendChild(d)
        }
        lift = 0
        box.style.bottom = ''
        window.dispatchEvent(new Event('vt-subtitle-refresh')) // style module applies offset and centring right now
        updateLift(layer)
    }

    const start = () => setInterval(() => { try { tick() } catch (err) { console.error('[VT pages]', err) } }, 100)
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
}
