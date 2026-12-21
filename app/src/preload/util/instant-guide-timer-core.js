// Targeted native YouTube TV guide-delay helpers (extracted from v0.7.40).
// Only two measured/observed OoTvYc bundle source locations are eligible.
'use strict'
const ORIGINAL_DELAY = 150
const SITES = Object.freeze({
    legacy: 'OoTvYc:48:47',
    verified: 'OoTvYc:118:47'
})
const GUIDE_SELECTOR = 'ytlr-guide-entry-renderer, guide-entry, .guide-entry, #guide [role="menuitem"]'
function guideEntry(target) {
    try { return target?.closest?.(GUIDE_SELECTOR) || null } catch { return null }
}
function kabukiSource(stack) {
    const lines = String(stack || '').slice(0, 9000).split('\n')
    const line = lines.find(x => x.includes('www.youtube.com/s/_/kabuki/') && /\/m=OoTvYc(?:\b|[:/])/.test(x))
    if (!line) return null
    const position = line.match(/:(\d{1,5}):(\d{1,6})\)?\s*$/)
    return position ? `OoTvYc:${position[1]}:${position[2]}` : null
}
function shouldShorten({site, delay, keyAge, focused, repeat, rapid, legacy, verified}) {
    return delay === ORIGINAL_DELAY &&
        ((site === SITES.legacy && legacy === true) || (site === SITES.verified && verified === true)) &&
        Number.isFinite(keyAge) && keyAge >= 0 && keyAge <= 80 &&
        focused === true && repeat !== true && rapid !== true
}
module.exports = { ORIGINAL_DELAY, SITES, guideEntry, kabukiSource, shouldShorten }
