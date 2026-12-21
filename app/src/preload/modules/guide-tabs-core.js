'use strict'

// Native YouTube TV /youtubei/v1/guide item identifiers from actual guide API responses.
// Unknown entries are preserved. Search and Home have fixed positions so the UI never
// accidentally moves essential entry points or breaks first-start guide selection.
const ICON_TO_TAB = Object.freeze({
    SEARCH: 'search',
    YOUTUBE_SHORTS_FILL_24: 'shorts',
    SUBSCRIPTIONS: 'subscriptions',
    TAB_LIBRARY: 'library',
    YOUTUBE_MUSIC: 'music',
    GAMING: 'gaming',
    NEWS: 'news',
    BROADCAST: 'podcasts',
    TROPHY: 'sports',
    CLAPPERBOARD: 'movies_and_tv',
    LIVE: 'live'
})

const MOVABLE_TABS = Object.freeze([
    'shorts', 'subscriptions', 'library', 'music', 'gaming',
    'news', 'podcasts', 'sports', 'movies_and_tv', 'live',
    'news', 'podcasts', 'sports', 'movies_and_tv', 'live'
])
const KNOWN_TABS = Object.freeze(['search', ...MOVABLE_TABS])
const MOVABLE_SET = new Set(MOVABLE_TABS)
const STARTUP_TABS = new Set(['subscriptions', 'library', 'music', 'gaming',
    'news', 'podcasts', 'sports', 'movies_and_tv', 'live'])

function isGuideUrl(url) {
    if (typeof url !== 'string') return false
    try {
        const parsed = new URL(url, 'https://www.youtube.com')
        return parsed.pathname === '/youtubei/v1/guide' && parsed.hostname === 'www.youtube.com'
    } catch { return false }
}

function computeDisabled(disabledTabs, startupPage) {
    if (!Array.isArray(disabledTabs)) return new Set()
    const known = new Set(KNOWN_TABS)
    const result = new Set()
    for (const name of disabledTabs) {
        if (typeof name === 'string' && known.has(name)) result.add(name)
    }
    // Preserve the current startup destination so early routing cannot point to a missing tab.
    if (STARTUP_TABS.has(startupPage)) result.delete(startupPage)
    return result
}

// Saved order has stable string IDs rather than translated labels or API array positions.
// Incomplete/older settings gracefully gain newly supported tabs at their default tail.
function normalizeGuideOrder(order) {
    const result = []
    const seen = new Set()
    if (Array.isArray(order)) for (const id of order) {
        if (typeof id === 'string' && MOVABLE_SET.has(id) && !seen.has(id)) {
            result.push(id)
            seen.add(id)
        }
    }
    for (const id of MOVABLE_TABS) if (!seen.has(id)) result.push(id)
    return result
}

function moveGuideTab(order, tab, direction) {
    const result = normalizeGuideOrder(order)
    const from = result.indexOf(tab)
    const by = direction === 'up' ? -1 : direction === 'down' ? 1 : 0
    const to = from + by
    if (from < 0 || by === 0 || to < 0 || to >= result.length) return result
    ;[result[from], result[to]] = [result[to], result[from]]
    return result
}

function adjustSelectedIndex(before, after, originalIndex) {
    if (!Number.isInteger(originalIndex) || originalIndex < 0 || originalIndex >= before.length) return originalIndex
    const found = after.indexOf(before[originalIndex])
    if (found !== -1) return found
    let preceding = 0
    for (let i = 0; i < originalIndex; i++) if (after.includes(before[i])) preceding++
    return Math.min(preceding, Math.max(0, after.length - 1))
}

function getTab(entry) {
    return ICON_TO_TAB[entry?.guideEntryRenderer?.icon?.iconType]
}

// Only reorder known movable entries in their existing slots. Search/Home, unknown items,
// profile entries, and other API elements never change position; guide divider metadata
// remains attached to its own native entry (e.g. Library).
function reorderEntries(entries, order) {
    const ranks = new Map(normalizeGuideOrder(order).map((name, index) => [name, index]))
    const movable = entries.filter(entry => MOVABLE_SET.has(getTab(entry)))
    if (movable.length < 2) return entries
    movable.sort((a, b) => ranks.get(getTab(a)) - ranks.get(getTab(b)))
    let index = 0
    return entries.map(entry => MOVABLE_SET.has(getTab(entry)) ? movable[index++] : entry)
}

// Return undefined when nothing changes, preserving YouTube's unmodified response.
// This runs only when /guide loads (not per DOM frame, not on an interval).
function filterGuideResponse(text, disabledTabs, startupPage, customOrder) {
    if (typeof text !== 'string') return
    const disabled = computeDisabled(disabledTabs, startupPage)
    const hasOrder = Array.isArray(customOrder) && customOrder.length > 0
    if (!disabled.size && !hasOrder) return
    let doc
    try { doc = JSON.parse(text) } catch { return }
    if (!doc || !Array.isArray(doc.items)) return
    let changed = false
    for (const item of doc.items) {
        const section = item && item.guideSectionRenderer
        if (!section || !Array.isArray(section.items)) continue
        const before = section.items
        const filtered = disabled.size ? before.filter(entry => !disabled.has(getTab(entry))) : before
        // A server response containing only disabled entries is safer left intact.
        const kept = filtered.length ? filtered : before
        const after = hasOrder ? reorderEntries(kept, customOrder) : kept
        if (after.length === before.length && after.every((entry, index) => entry === before[index])) continue
        changed = true
        section.items = after
        if (Number.isInteger(section.selectedIndex)) {
            section.selectedIndex = adjustSelectedIndex(before, after, section.selectedIndex)
        }
    }
    return changed ? JSON.stringify(doc) : undefined
}

module.exports = {
    ICON_TO_TAB, KNOWN_TABS, MOVABLE_TABS, isGuideUrl,
    computeDisabled, normalizeGuideOrder, moveGuideTab, reorderEntries, filterGuideResponse
}
