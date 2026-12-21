// Pure logic for page-style captions (no DOM access, unit tested).
// The timed caption data (json3) is turned into whole pages of N lines. A page appears completely when its
// first word is spoken (a little earlier when there is time) and stays until it can be read, then the next page follows - nothing scrolls.
'use strict'

// json3 -> words [{ t, e, s }] (start ms, end ms of the event, text), in spoken order
function parseJson3(json) {
    const words = []
    for (const ev of Array.isArray(json?.events) ? json.events : []) {
        if (!Array.isArray(ev.segs)) continue
        const base = Number(ev.tStartMs) || 0
        const end = base + (Number(ev.dDurationMs) || 0)
        for (const seg of ev.segs) {
            const text = typeof seg.utf8 === 'string' ? seg.utf8 : ''
            const t = base + (Number(seg.tOffsetMs) || 0)
            for (const s of text.split(/\s+/)) if (s) words.push({ t, e: Math.max(end, t), s })
        }
    }
    words.sort((a, b) => a.t - b.t) // Array.prototype.sort is stable
    return words.filter((w, i) => i === 0 || w.t !== words[i - 1].t || w.s !== words[i - 1].s)
}

// Caption data that is loaded again for the same track (YouTube asks for it more than once, and the times of the
// repeated data can differ a little) replaces the older words in its own time range instead of being added to them,
// otherwise every sentence would be there twice. Parts that cover other times (data that arrives in pieces) are kept.
function mergeWords(a, b) {
    if (!b.length) return a
    const lo = Math.min(...b.map((w) => w.t)), hi = Math.max(...b.map((w) => w.t))
    const SLACK = 3000 // an old word just outside the new range is its twin if the same word is there in the new data
    const twin = (w) => b.some((x) => x.s === w.s && Math.abs(x.t - w.t) <= SLACK)
    const keep = (w) => (w.t < lo - SLACK || w.t > hi + SLACK) || ((w.t < lo || w.t > hi) && !twin(w))
    const all = [...a.filter(keep), ...b].sort((x, y) => x.t - y.t)
    return all.filter((w, i) => i === 0 || w.t !== all[i - 1].t || w.s !== all[i - 1].s)
}

// words -> pages [{ start, end, lines }], times in ms (start: shown from, end: shown until)
// charsPerLine: line width in characters; size: lines per page; a pause longer than gapMs always starts a new page.
// Words that share one start time and end (a whole caption cue, as in hand-made subtitles) are kept together on one
// page, so a cue is never cut in half and never shown before its time. Words with their own times (automatic
// captions) fill the lines one after the other. A page comes a little before its first word (leadMs) when the
// previous page is already done, and stays long enough to be read (about 15 characters per second, at least 1.8 s).
function buildPages(words, charsPerLine, size, gapMs = 3000, leadMs = 100) {
    const raw = []
    let lines = [], line = '', first = null, last = null, lastE = 0, prevT = null
    const closeLine = () => { if (line) { lines.push(line); line = '' } }
    const closePage = () => {
        closeLine()
        if (lines.length) raw.push({ first, last, lastE, lines })
        lines = []; first = null; lastE = 0
    }
    const wrap = (list) => {
        const out = []
        let cur = ''
        for (const word of list) {
            if (cur && cur.length + 1 + word.length > charsPerLine) { out.push(cur); cur = word } else cur = cur ? cur + ' ' + word : word
        }
        if (cur) out.push(cur)
        return out
    }
    // consecutive words with the same start and end = one cue
    const grouped = []
    for (const w of words) {
        const c = grouped[grouped.length - 1]
        if (c && c.t === w.t && c.e === w.e) c.words.push(w.s)
        else grouped.push({ t: w.t, e: w.e, words: [w.s] })
    }
    // Overlapping cues often repeat the words of the previous one (rolling or translated captions): a run of
    // 3+ words that the cues still on screen already contain is not shown a second time.
    const hasRun = (hay, needle) => {
        outer: for (let i = 0; i + needle.length <= hay.length; i++) {
            for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
            return true
        }
        return false
    }
    const chunks = []
    for (const g of grouped) {
        if (g.words.length > 1) {
            const live = chunks.filter((x) => x.words.length > 1 && x.e > g.t).slice(-3)
            const hay = live.flatMap((x) => x.words)
            if (hay.length) {
                const kept = []
                for (let i = 0; i < g.words.length;) {
                    let m = 0
                    for (let len = g.words.length - i; len >= 3; len--) if (hasRun(hay, g.words.slice(i, i + len))) { m = len; break }
                    if (m) i += m
                    else kept.push(g.words[i++])
                }
                if (!kept.length) continue
                g.words = kept
            }
        }
        chunks.push(g)
    }
    for (const c of chunks) {
        if (prevT !== null && c.t - prevT > gapMs) closePage()
        if (c.words.length === 1) { // a single timed word
            const word = c.words[0]
            if (line && line.length + 1 + word.length > charsPerLine) {
                closeLine()
                if (lines.length >= size) closePage()
            }
            if (first === null) first = c.t
            line = line ? line + ' ' + word : word
            last = c.t; lastE = c.e
        } else { // a whole cue
            closeLine()
            const cue = wrap(c.words)
            if (lines.length && lines.length + cue.length > size) closePage()
            if (cue.length <= size) {
                if (first === null) first = c.t
                lines.push(...cue)
                last = c.t; lastE = c.e
            } else { // longer than one page: pages follow each other across the length of the cue
                const parts = Math.ceil(cue.length / size)
                const span = c.e > c.t ? (c.e - c.t) / parts : 2500
                const base = Math.floor(cue.length / parts), extra = cue.length % parts
                let at = 0
                for (let k = 0; k < parts; k++) { // evenly filled pages, no lone last word
                    const n = base + (k < extra ? 1 : 0)
                    lines = cue.slice(at, at + n)
                    at += n
                    first = last = Math.round(c.t + k * span)
                    lastE = k === parts - 1 ? c.e : first + span
                    closePage()
                }
            }
        }
        prevT = c.t
    }
    closePage()
    const pages = []
    for (let i = 0; i < raw.length; i++) {
        const r = raw[i]
        const chars = r.lines.reduce((n, l) => n + l.length + 1, 0)
        const hold = Math.min(8000, Math.max(1800, 900 + chars * 60))
        let end = Math.max(r.last + 1500, r.lastE > r.last ? Math.min(r.lastE, r.last + 6000) : 0, r.first + hold)
        if (i + 1 < raw.length) end = Math.min(end, raw[i + 1].first)
        const prevEnd = pages.length ? pages[pages.length - 1].end : -Infinity
        pages.push({ start: Math.min(r.first, Math.max(0, r.first - leadMs, prevEnd)), end, lines: r.lines })
    }
    return pages
}

// the page to show at time ms, or null
function pageAt(pages, ms) {
    let lo = 0, hi = pages.length - 1, found = -1
    while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (pages[mid].start <= ms) { found = mid; lo = mid + 1 } else hi = mid - 1
    }
    return found >= 0 && ms < pages[found].end ? pages[found] : null
}

module.exports = { parseJson3, mergeWords, buildPages, pageAt }
