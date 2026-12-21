// Optional 150 -> 0 ms native guide timer changes, with NO telemetry or cache involvement.
// Derived only from the v0.7.40 exact-source patch, not newer prefetch work.
'use strict'
const { ORIGINAL_DELAY, guideEntry, kabukiSource, shouldShorten } = require('../util/instant-guide-timer-core')
let instance = null
function install(win=window, doc=document, options={}) {
    if (instance && typeof window !== 'undefined' && win === window) return instance
    const cfg = options.config || require('../config')
    const subscribe = options.subscribe || (cb => require('electron').ipcRenderer.on('config-update', cb))
    const clock = options.now || (() => win.performance.now())
    const source = options.source || kabukiSource
    let flags = {
        legacy: cfg.get().instant_guide_legacy_site === true,
        verified: cfg.get().instant_guide_verified_site === true
    }
    let wrapped = null, original = null
    let lastKey = -Infinity, previousKey = -Infinity, repeat = false, rapid = false
    function onKey(e) {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
        if (!guideEntry(e.target) && !guideEntry(doc.activeElement)) return
        const t = clock()
        previousKey = lastKey
        lastKey = t
        repeat = !!e.repeat
        rapid = t - previousKey >= 0 && t - previousKey < 180
    }
    function refresh(next) {
        flags = {legacy: next.instant_guide_legacy_site === true, verified: next.instant_guide_verified_site === true}
        if (!(flags.legacy || flags.verified)) {
            // Restore native timer where our wrapper is still the outermost one.
            if (wrapped && win.setTimeout === wrapped) win.setTimeout = original
            // If another library wrapped ours, leave it in transparent pass-through mode.
            return
        }
        if (wrapped && win.setTimeout !== original && win.setTimeout !== wrapped) return
        if (wrapped && win.setTimeout === wrapped) return
        original = win.setTimeout
        wrapped = function(callback, delay, ...args) {
            let selectedDelay = delay
            if ((flags.legacy || flags.verified) && typeof callback === 'function' && delay === ORIGINAL_DELAY) {
                const keyAge = clock() - lastKey
                // Expensive callsite inspection is only performed immediately after a real guide key.
                if (keyAge >= 0 && keyAge <= 80) {
                    const site = source(new Error().stack)
                    if (shouldShorten({site, delay, keyAge, focused: !!guideEntry(doc.activeElement),
                        repeat, rapid, ...flags})) selectedDelay = 0
                }
            }
            return Reflect.apply(original, this, [callback, selectedDelay, ...args])
        }
        win.setTimeout = wrapped
    }
    doc.addEventListener('keydown', onKey, true)
    subscribe((_event, nextConfig) => refresh(nextConfig || cfg.get()))
    refresh(cfg.get())
    instance = Object.freeze({ getEnabled: () => ({...flags}) })
    return instance
}
module.exports = {install}
