'use strict'

// Experimental, session-only, fail-closed cache for *top-level* YouTube TV
// browse responses. No disk persistence, no playback/guide/pagination replay.
// The XHR integration consumes a raw successful response BEFORE the existing
// response modifiers, so hide-watched, adblock etc run anew on every revisit.
const crypto = require('node:crypto')

const ROUTES = new Set(['FEwhat_to_watch', 'FEsubscriptions', 'FElibrary'])
const DEFAULT_TTL_MS = 45_000
const MAX_ENTRY_BYTES = 1_200_000
const MAX_TOTAL_BYTES = 4_500_000
const MAX_ENTRIES = 6
const AUTH_HEADERS = [
    'authorization', 'x-goog-authuser', 'x-goog-pageid',
    'x-goog-visitor-id', 'x-youtube-client-name',
    'x-youtube-client-version', 'x-goog-api-key'
]

function isBrowseUrl(url, base = 'https://www.youtube.com/tv') {
    try {
        const parsed = new URL(url, base)
        return parsed.protocol === 'https:' && parsed.hostname === 'www.youtube.com' &&
            parsed.pathname === '/youtubei/v1/browse'
    } catch { return false }
}

// Invalidate only known *write* endpoints. YouTube TV also POSTs to
// read-only endpoints such as account/account_menu, notification/get_unseen_count
// and playlist/get_add_to_playlist while merely opening or navigating the guide.
// Clearing on those endpoint families made the cache unusable in live testing.
// For account identity isolation, fingerprints retain user/client context and account-bound authentication
// identity; account/playback route changes clear the cache too.
function isFeedMutationPath(pathname) {
    if (typeof pathname !== 'string' || !pathname.startsWith('/youtubei/v1/')) return false
    const path = pathname.slice('/youtubei/v1/'.length).toLowerCase()
    if (/^(?:subscribe|unsubscribe|feedback|edit_playlist|create_playlist|delete_playlist|add_to_playlist|remove_from_playlist)$/.test(path)) return true
    if (/^subscription\/(?:subscribe|unsubscribe|modify|edit|remove)$/.test(path)) return true
    if (/^like\/(?:like|dislike|removelike|remove_dislike|remove_like)$/.test(path)) return true
    if (/^playlist\/(?:create|delete|edit|add|remove|create_playlist|delete_playlist|edit_playlist|add_to_playlist|remove_from_playlist)$/.test(path)) return true
    if (/^(?:history|watch_history)\/(?:delete|remove|clear|delete_history|remove_video|clear_history|pause_history)$/.test(path)) return true
    if (/^account\/(?:switch_account|select_account|signout|sign_out|logout|set_setting|update_setting|update_settings)$/.test(path)) return true
    if (/^notification\/(?:modify|mark_as_read|mark_read|dismiss|delete)$/.test(path)) return true
    return false
}

function routeFromHash(hash) {
    if (typeof hash !== 'string') return null
    const match = hash.match(/(?:^|[?#/&])(?:browse\/)?(FE(?:what_to_watch|subscriptions)|FElibrary)(?:[/?#&]|$)/i)
    return match?.[1] || null
}

function rawParse(text) {
    return (JSON.parse.__vtRawParse || JSON.parse)(text)
}

// Requests on these routes can include extra top-level fields (for example,
// a feed's `params`). Treat those fields as part of the cache identity, never
// silently drop them. Do NOT replay pagination/continuation requests.
// Exact payload matching means that varying filters and unknown future fields
// fail safely (as misses) rather than receiving a different feed's response.
const PAGINATION_FIELDS = new Set([
    'continuation', 'continuationToken', 'ctoken', 'nextPageToken',
    'pageToken', 'cursor', 'offset', 'startIndex', 'continuationCommand',
    'reloadContinuationItemsCommand', 'pagination'
])

function eligibleBrowsePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
    if (!ROUTES.has(payload.browseId)) return false
    if (!payload.context || typeof payload.context !== 'object' || Array.isArray(payload.context)) return false
    if (payload.context.user && (typeof payload.context.user !== 'object' || Array.isArray(payload.context.user))) return false
    if (Object.keys(payload).some(k => PAGINATION_FIELDS.has(k))) return false
    return true
}

// YouTube attaches rapidly changing transport/tracking metadata to otherwise
// identical feed requests. These known fields do not select the requested
// browse feed, and must not make every revisit a cache miss. Preserve ALL
// other fields, including user, visitor, country/language, filter/params and
// authorization context. Do not strip unknown future fields speculatively.
const VOLATILE_REQUEST_CONTEXT = new Set(['internalExperimentFlags', 'consistencyTokenJars'])
const VOLATILE_CLIENT_FIELDS = new Set(['originalUrl'])

function canonicalJSON(value) {
    // JSON object key insertion order isn't semantically significant. Arrays
    // ARE significant and keep their order. Values are parsed JSON only.
    if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']'
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalJSON(value[k])).join(',') + '}'
    }
    return JSON.stringify(value)
}

function hash(value) { return crypto.createHash('sha256').update(canonicalJSON(value)).digest('hex') }

function normalizedBrowseRequest(payload) {
    const context = { ...payload.context }
    delete context.clickTracking
    delete context.adSignalsInfo
    if (context.client && typeof context.client === 'object' && !Array.isArray(context.client)) {
        context.client = { ...context.client }
        for (const key of VOLATILE_CLIENT_FIELDS) delete context.client[key]
    }
    if (context.request && typeof context.request === 'object' && !Array.isArray(context.request)) {
        context.request = { ...context.request }
        for (const key of VOLATILE_REQUEST_CONTEXT) delete context.request[key]
    }
    const request = { ...payload, context }
    delete request.clickTracking
    return request
}

// Signed-in YouTube requests may carry timestamped SAPISIDHASH values.
// Never share a cached feed merely because two signatures have the same
// scheme. Only normalize a well-formed rotating signature when a stable
// identity derived from the current account's auth cookies is available.
function stableAuthHeaders(headers, sessionIdentity) {
    const result = AUTH_HEADERS.map(k => [k, headers[k] || ''])
    if (sessionIdentity) {
        const auth = result.find(([k]) => k === 'authorization')
        if (auth && typeof auth[1] === 'string') {
            const signed = auth[1].trim()
            const pattern = /^(?:SAPISID(?:1P|3P)?HASH\s+\d+_[0-9a-f]{40}(?:_[a-z0-9]+)?)(?:\s+SAPISID(?:1P|3P)?HASH\s+\d+_[0-9a-f]{40}(?:_[a-z0-9]+)?)*$/i
            if (pattern.test(signed)) {
                const schemes = [...signed.matchAll(/SAPISID(?:1P|3P)?HASH(?=\s)/gi)].map(m=>m[0].toUpperCase())
                auth[1] = 'timestamped-signatures:' + schemes.join(',')
            }
        }
        // The cookie values never enter the report; the SHA256 is used only
        // as part of the key and isn't shown or persisted.
        result.push(['session-cookie-identity', hash(sessionIdentity)])
    }
    return result
}

// Live diagnostics from v0.7.15.5 isolated one repeatedly changing URL
// parameter: `t`, while all other request groups matched. In this opt-in
// top-level menu cache we treat `t` as a per-request transport/cache-busting
// option (an inference from the live traces, not an official YouTube contract).
// `key` is the app API key; `prettyPrint` affects JSON formatting. Sorting
// retains canonical parameter ordering. Every other URL parameter, account,
// client identity, feed option and request body still participates in the key.
// This normalizer is only used for eligible POST /youtubei/v1/browse calls to
// FEwhat_to_watch, FEsubscriptions, and FElibrary, not video playback or search.
const TRANSPORT_QUERY_PARAMS = new Set(['key', 'prettyPrint', 't'])
// Expose a parameter *name* to diagnostics only when it resembles an ordinary
// URL option identifier. Never expose the value (even in hash form). Weird or
// unusually long keys are deliberately collapsed to an anonymous label.
// This is diagnostic-only: the FULL raw query name/value remains in the key.
const REPORTABLE_URL_OPTIONS = new Set(['alt', 'fields', 'authuser', 'client', 'params', 'filter', 'visitorData'])
function safeUrlOptionName(name) {
    if (REPORTABLE_URL_OPTIONS.has(name)) return name
    if (/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(name) && !/^[a-f0-9]{16,}$/i.test(name)) {
        return 'param:' + name
    }
    return 'unrecognised-url-option'
}

function normalizedBrowseUrl(url, base = 'https://www.youtube.com/tv') {
    const parsed = new URL(url, base)
    const retained = [...parsed.searchParams.entries()]
        .filter(([name]) => !TRANSPORT_QUERY_PARAMS.has(name))
        .sort(([keyA, valueA], [keyB, valueB]) => keyA.localeCompare(keyB) || valueA.localeCompare(valueB))
    const search = new URLSearchParams(retained).toString()
    return parsed.origin + parsed.pathname + (search ? '?' + search : '')
}

function safeUrlOptionGroups(url, base = 'https://www.youtube.com/tv') {
    const parsed = new URL(url, base)
    const groups = Object.create(null)
    for (const [name, value] of parsed.searchParams) {
        if (TRANSPORT_QUERY_PARAMS.has(name)) continue
        const label = safeUrlOptionName(name)
        ;(groups[label] ||= []).push(hash(name + '\0' + value))
    }
    for (const values of Object.values(groups)) values.sort()
    return groups
}

function changedUrlOptionGroups(previous, current) {
    if (!previous || !current) return []
    const labels = new Set([...Object.keys(previous), ...Object.keys(current)])
    return [...labels].filter(label => canonicalJSON(previous[label] || []) !== canonicalJSON(current[label] || [])).sort()
}
function changedUrlOptionDetails(previous, current) {
    return changedUrlOptionGroups(previous, current).map(name => ({
        name,
        change: !Object.hasOwn(previous, name) ? 'added'
            : !Object.hasOwn(current, name) ? 'removed' : 'value-changed'
    }))
}

function fingerprint(url, method, body, headers = {}, base, sessionIdentity = '') {
    if (method !== 'POST' || !isBrowseUrl(url, base) || typeof body !== 'string' || body.length > 150_000) return null
    let payload
    try { payload = rawParse(body) } catch { return null }
    if (!eligibleBrowsePayload(payload)) return null
    const request = normalizedBrowseRequest(payload)
    const urlId = normalizedBrowseUrl(url, base)
    const auth = stableAuthHeaders(headers, sessionIdentity)
    const key = hash({url: urlId, request, headers: auth})

    // Safe diagnostics: only hashed *groups* are retained in memory and only
    // the changed group names reach report(). Never expose request fields,
    // values, identity tokens, URLs with parameters, or even hashes to console.
    const ctx = request.context
    const intent = { ...request }
    delete intent.context
    const otherContext = { ...ctx }
    for (const k of ['client', 'user', 'request']) delete otherContext[k]
    const groups = {
        'feed-options': hash(intent),
        'client-context': hash(ctx.client || {}),
        'user-context': hash(ctx.user || {}),
        'request-context': hash(ctx.request || {}),
        'other-context': hash(otherContext),
        'auth-headers': hash(auth),
        'url-options': hash(urlId)
    }
    return { key, route: payload.browseId, groups, urlOptionGroups: safeUrlOptionGroups(url, base) }
}

function validResponse(text, route) {
    if (typeof text !== 'string' || !text.length || Buffer.byteLength(text, 'utf8') > MAX_ENTRY_BYTES) return false
    let value
    try { value = rawParse(text) } catch { return false }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    // Reject error, auth, captcha or player payloads rather than replay them.
    if (value.error || value.playabilityStatus || value.prompt || value.reloadContinuationItemsCommand) return false
    // The main browse page is an object with sections/actions/content; reject
    // unfamiliar empty or unexpected JSON to avoid poisoning a cache entry.
    return !!(value.contents || value.onResponseReceivedActions || value.onResponseReceivedEndpoints)
}

function createMenuResponseCache({ enabled = () => false, now = Date.now, ttlMs = DEFAULT_TTL_MS, base = 'https://www.youtube.com/tv', sessionIdentity = () => '' } = {}) {
    const entries = new Map()
    const stats = { hits: 0, misses: 0, stores: 0, skips: 0, evictions: 0, invalidations: 0 }
    let bytes = 0
    let lastRoute = null
    let lastSource = null
    let lastInvalidationEndpoint = null
    let lastMissReason = null
    let lastBrowseSkip = null
    let lastStoreSkip = null
    let lastFingerprintDiff = []
    let lastUrlOptionDiff = []
    let lastUrlOptionChanges = []
    const browseSkipReasons = Object.create(null)
    const missReasons = Object.create(null)
    const recent = []
    function remember(action, route, detail) {
        // Only event category, FE route and fixed reason labels: NEVER request
        // bodies, context, URL query strings, auth headers or cache keys.
        recent.push({ action, route: route || null, detail: detail || null })
        if (recent.length > 16) recent.shift()
    }
    function count(map, reason) { map[reason] = (map[reason] || 0) + 1 }
    function safeSkipReason(info) {
        if (info.responseType) return 'non-text-response-type'
        if (info.method !== 'POST') return 'non-post'
        if (typeof info.body !== 'string') return 'non-text-request-body'
        if (info.body.length > 150_000) return 'oversized-request-body'
        let payload
        try { payload = rawParse(info.body) } catch { return 'invalid-request-json' }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'invalid-request-shape'
        if (!ROUTES.has(payload.browseId)) return 'other-browse-route'
        if (!payload.context || typeof payload.context !== 'object' || Array.isArray(payload.context)) return 'missing-client-context'
        if (Object.keys(payload).some(k => PAGINATION_FIELDS.has(k))) return 'pagination-or-continuation'
        return 'unrecognised-request-shape'
    }

    function clear(reason = 'manual', endpoint = null) {
        const beforeEntries = entries.size
        const beforeRoutes = [...new Set([...entries.values()].map(e => e.route))]
        entries.clear()
        bytes = 0
        lastSource = reason
        lastInvalidationEndpoint = endpoint
        stats.invalidations++
        remember('clear', null, endpoint || reason)

    }
    function prune() {
        for (const [key, entry] of entries) {
            if (now() - entry.time >= ttlMs) {
                entries.delete(key)
                bytes -= entry.bytes
                stats.evictions++
                remember('expire', entry.route, 'ttl-expired')

            }
        }
    }
    function active() { return !!enabled() }
    function get(info) {
        if (!active()) return null
        const fp = fingerprint(info.url, info.method, info.body, info.headers, base, sessionIdentity())
        if (!fp || info.responseType) {
            stats.skips++
            if (isBrowseUrl(info.url, base)) {
                const reason = safeSkipReason(info)
                count(browseSkipReasons, reason)
                lastBrowseSkip = reason
                remember('browse-skip', null, reason)

            }
            return null
        }
        prune()
        const entry = entries.get(fp.key)
        if (!entry) {
            stats.misses++
            const sameRoute = [...entries.values()].filter(e => e.route === fp.route)
            lastMissReason = sameRoute.length ? 'same-route-different-fingerprint' : 'route-not-cached'
            const mostRecent = sameRoute.at(-1)
            lastFingerprintDiff = mostRecent
                ? Object.keys(fp.groups).filter(group => fp.groups[group] !== mostRecent.groups[group]) : []
            lastUrlOptionDiff = mostRecent && lastFingerprintDiff.includes('url-options')
                ? changedUrlOptionGroups(mostRecent.urlOptionGroups, fp.urlOptionGroups) : []
            lastUrlOptionChanges = mostRecent && lastFingerprintDiff.includes('url-options')
                ? changedUrlOptionDetails(mostRecent.urlOptionGroups, fp.urlOptionGroups) : []
            count(missReasons, lastMissReason)
            remember('miss', fp.route, lastMissReason)

            return null
        }
        entries.delete(fp.key)
        entries.set(fp.key, entry) // LRU
        stats.hits++
        lastRoute = fp.route
        lastSource = 'memory'
        remember('hit', fp.route, 'memory')

        return { text: entry.text, headers: entry.headers }
    }
    function put(info) {
        if (!active() || info.status !== 200 || info.responseType) return false
        const fp = fingerprint(info.url, info.method, info.body, info.requestHeaders, base, sessionIdentity())
        if (!fp) return false
        if (!validResponse(info.text, fp.route)) {
            lastStoreSkip = typeof info.text !== 'string' ? 'non-text-response'
                : Buffer.byteLength(info.text, 'utf8') > MAX_ENTRY_BYTES ? 'response-over-1.2mb'
                : 'invalid-or-unexpected-feed-response'
            remember('store-skip', fp.route, lastStoreSkip)

            return false
        }
        prune()
        if (entries.has(fp.key)) bytes -= entries.get(fp.key).bytes
        const size = Buffer.byteLength(info.text, 'utf8')
        entries.delete(fp.key)
        entries.set(fp.key, { text: info.text, headers: info.responseHeaders || '', bytes: size, time: now(), route: fp.route, groups: fp.groups, urlOptionGroups: fp.urlOptionGroups })
        bytes += size
        stats.stores++
        lastRoute = fp.route
        lastSource = 'network'
        remember('store', fp.route, 'network')

        while (entries.size > MAX_ENTRIES || bytes > MAX_TOTAL_BYTES) {
            const key = entries.keys().next().value
            bytes -= entries.get(key).bytes
            entries.delete(key)
            stats.evictions++

        }
        return true
    }
    function noteRequest(method, url) {
        if (!active()) return
        try {
            const { hostname, pathname } = new URL(url, base)
            if (hostname !== 'www.youtube.com' || method !== 'POST') return
            // Read-only account/notification/playlist queries must not clear the
            // menu cache. Mutation endpoints below still invalidate globally.
            if (isFeedMutationPath(pathname)) {
                clear('account-or-feed-change', pathname)
            }
        } catch { /* malformed URL; leave native XHR unchanged */ }
    }
    function onRouteChange(hash) {
        // Playback and account actions may change watched/progress/account data.
        // Switching among the three browse pages must not clear the snapshots.
        if (!active()) return
        // Search and Results are read-only navigation routes: they must NOT
        // destroy the Home/Subscriptions/Library snapshots merely because the
        // user moved through the sidebar. Keep conservative invalidation on
        // playback, sign-in/account changes, playlist and channel routes.
        if (typeof hash === 'string' && /^#?\/?(?:watch|account|signin|playlist|channel)(?:[/?#&]|$)/i.test(hash.replace(/^#/,''))) {
            clear('left-browse-pages')
        }
    }
    function report() {
        prune()
        return Object.freeze({ enabled: active(), ttlMs, routes: [...ROUTES], authCookieIdentityAvailable: !!sessionIdentity(), entries: entries.size,
            bytes, ...stats, lastRoute, lastSource, lastInvalidationEndpoint,
            lastMissReason, lastBrowseSkip, lastStoreSkip,
            lastFingerprintDiff: lastFingerprintDiff.slice(), lastUrlOptionDiff: lastUrlOptionDiff.slice(),
            lastUrlOptionChanges: lastUrlOptionChanges.map(item => ({...item})),
            missReasons: { ...missReasons }, browseSkipReasons: { ...browseSkipReasons },
            cachedRoutes: [...entries.values()].map(e => ({ route: e.route, ageMs: Math.max(0, now() - e.time) })),
            recent: recent.slice() })
    }
    return { get, put, clear, noteRequest, onRouteChange, report }
}

module.exports = { createMenuResponseCache, fingerprint, isBrowseUrl, validResponse, routeFromHash, isFeedMutationPath, normalizedBrowseUrl }
