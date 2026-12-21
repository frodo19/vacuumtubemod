// Most Replayed metadata: read-only extraction from YouTube's desktop /watch HTML.
// Never modifies the TV page, playback, cookies, video streams or account state.
'use strict'

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const MAX_HTML_BYTES = 6_000_000
const CACHE_LIMIT = 70
const POSITIVE_TTL = 6 * 60 * 60 * 1000
const NEGATIVE_TTL = 10 * 60 * 1000

// Locate a JSON object embedded in HTML without evaluating any page scripts or
// parsing the entire (often multi-megabyte) ytInitialData object.
function jsonObjectAt(source, key, from = 0) {
    const prefix = `"${key}"`
    let at = source.indexOf(prefix, from)
    while (at !== -1) {
        let p = at + prefix.length
        while (/\s/.test(source[p] || '') && p < source.length) p++
        if (source[p] !== ':') { at = source.indexOf(prefix, at + 1); continue }
        p++
        while (/\s/.test(source[p] || '') && p < source.length) p++
        if (source[p] !== '{') { at = source.indexOf(prefix, at + 1); continue }
        const start = p
        let depth = 0, inString = false, escaped = false
        const maxEnd = Math.min(source.length, start + 180000)
        for (; p < maxEnd; p++) {
            const ch = source[p]
            if (inString) {
                if (escaped) escaped = false
                else if (ch === '\\') escaped = true
                else if (ch === '"') inString = false
                continue
            }
            if (ch === '"') inString = true
            else if (ch === '{') depth++
            else if (ch === '}' && --depth === 0) {
                try {return {value: JSON.parse(source.slice(start, p + 1)), end:p + 1}}
                catch (_) {break}
            }
        }
        at = source.indexOf(prefix, at + 1)
    }
    return null
}

function extractMostReplayed(html, requestedVideoId) {
    if (!VIDEO_ID.test(requestedVideoId || '') || typeof html !== 'string') return null
    let from = 0
    for (let i = 0; i < 8; i++) {
        const match = jsonObjectAt(html, 'macroMarkersListEntity', from)
        if (!match) break
        from = match.end
        const entity = match.value
        if (entity?.externalVideoId !== requestedVideoId || entity?.markersList?.markerType !== 'MARKER_TYPE_HEATMAP') continue
        const raw = entity.markersList.markers
        if (!Array.isArray(raw) || raw.length < 4 || raw.length > 2000) continue
        const markers = []
        let ok = true, maxEnd = 0, lastStart = -1
        for (const point of raw) {
            const startMillis = Number(point.startMillis)
            const durationMillis = Number(point.durationMillis)
            const intensityScoreNormalized = Number(point.intensityScoreNormalized)
            if (![startMillis,durationMillis,intensityScoreNormalized].every(Number.isFinite) ||
                startMillis < 0 || startMillis < lastStart || durationMillis <= 0 ||
                intensityScoreNormalized < 0 || intensityScoreNormalized > 1.01) { ok = false; break }
            lastStart = startMillis
            maxEnd = Math.max(maxEnd, startMillis + durationMillis)
            markers.push({startMillis, durationMillis, intensityScoreNormalized:Math.min(1,intensityScoreNormalized)})
        }
        if (!ok || maxEnd <= 0 || maxEnd > 24 * 60 * 60 * 1000) continue
        const peak = markers.reduce((a,b)=>a.intensityScoreNormalized >= b.intensityScoreNormalized?a:b)
        return {
            videoId:requestedVideoId, available:true, source:'desktop-watch-html',
            durationMillis:maxEnd, markers,
            peakMillis:peak.startMillis,
            peakScore:peak.intensityScoreNormalized
        }
    }
    return null
}

// Chromium's session.fetch avoids TV-renderer CORS entirely. An isolated
// memory-only session keeps the desktop User-Agent separate from the existing
// Cobalt/Starboard YouTube TV session; no account cookies are copied.
function desktopUserAgent() {
    const platform = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' :
        process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64'
    const chrome = process.versions.chrome || '146.0.0.0'
    return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`
}

function createMostReplayedService({ electron, clock = Date.now, fetchPage, timeoutMs = 12000 }) {
    const cache = new Map(), pending = new Map()
    let desktopSession = null
    function session() {
        if (!desktopSession) {
            desktopSession = electron.session.fromPartition('vt-most-replayed-desktop')
            desktopSession.setUserAgent(desktopUserAgent(), 'en-US,en')
        }
        return desktopSession
    }
    async function fetchHtml(videoId, sharedSession=false) {
        if (fetchPage) return fetchPage(videoId, sharedSession)
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const sourceSession = sharedSession ? electron.session.defaultSession : session()
            // The special header is stripped by index.js BEFORE leaving the app.
            // This allows only this metadata GET to use a desktop User-Agent,
            // while the active TV player keeps its normal Cobalt/Starboard UA.
            const headers = {'Accept':'text/html,application/xhtml+xml', 'Accept-Language':'en-US,en;q=0.9'}
            if (sharedSession) headers['X-VT-MostReplayed-Desktop'] = '1'
            const response = await sourceSession.fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
                method:'GET', credentials:sharedSession?'include':'omit', redirect:'follow', signal:controller.signal,
                headers
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const expectedBytes = Number(response.headers.get('content-length'))
            if (expectedBytes > MAX_HTML_BYTES) throw new Error('HTML too large')
            if (!String(response.headers.get('content-type') || '').toLowerCase().includes('text/html'))
                throw new Error('Not an HTML watch response')
            const html = await response.text()
            if (html.length > MAX_HTML_BYTES) throw new Error('HTML too large')
            return html
        } finally { clearTimeout(timer) }
    }
    async function get(videoId) {
        if (!VIDEO_ID.test(String(videoId || ''))) return {available:false,reason:'invalid-video-id'}
        const cached = cache.get(videoId)
        if (cached && cached.expiresAt > clock()) return {...cached.result, cache:'hit'}
        if (pending.has(videoId)) return pending.get(videoId)
        const job = (async () => {
            const started = clock()
            let result
            let firstError = null
            try {
                const html = await fetchHtml(videoId, false)
                result = extractMostReplayed(html, videoId)
                if (result) result.retrieval='anonymous-desktop-session'
            } catch (error) {firstError = error}
            // European consent / login pages can hide the graph from a fresh
            // anonymous session. One guarded fallback uses the user's EXISTING
            // YouTube session (YouTube -> YouTube only), never exported/logged.
            if (!result && !fetchPage) {
                try {
                    const html = await fetchHtml(videoId, true)
                    result = extractMostReplayed(html, videoId)
                    if (result) result.retrieval='existing-youtube-session'
                } catch (error) {firstError = error}
            }
            if (!result) {
                const error = firstError
                result = error ? {available:false,videoId,reason:'fetch-failed',
                    errorName:String(error?.name || 'Error').slice(0,40),
                    errorMessage:String(error?.message || '').slice(0,90)} :
                    {available:false, videoId, reason:'no-heatmap-in-desktop-watch'}
            }
            result.fetchMs = Math.max(0, clock() - started)
            cache.delete(videoId)
            cache.set(videoId, {result, expiresAt:clock()+(result.available?POSITIVE_TTL:NEGATIVE_TTL)})
            if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
            return {...result, cache:'miss'}
        })()
        pending.set(videoId, job)
        try {return await job} finally {pending.delete(videoId)}
    }
    return { get }
}

module.exports = { extractMostReplayed, jsonObjectAt, createMostReplayedService, desktopUserAgent }
