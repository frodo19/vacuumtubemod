// VacuumTube CustomDev: early startup routing, single-feed bootstrap (v0.3.3).
// Keep the first data-request rewrite that avoids the Home flash, but DO NOT
// send a second navigation command. Synchronise initial guide selection and
// route cache from the native guide response, once, before YouTube renders it.
'use strict'
const xhrModifiers = require('../util/xhrModifiers')
const configManager = require('../config')
const { ipcRenderer } = require('electron')
const { patchInitialSubscriptionsBrowse } = require('./subscriptions-bootstrap-core')
const { DESTINATIONS, isBrowseRequest, redirectInitialHomeBrowse } = require('./startup-routing-core')

const HOME_IDS = new Set(['default', 'FEwhat_to_watch', 'FEtopics'])
let context = null

function selectedGuide() {
    return document.querySelector('ytlr-guide-entry-renderer[id^="selected-guide-item"]')?.getAttribute('aria-label') || null
}
function isGuideRequest(url) {
    try {
        const uri = new URL(url, 'https://www.youtube.com')
        return uri.hostname === 'www.youtube.com' && uri.pathname === '/youtubei/v1/guide'
    } catch { return false }
}
function findEntry(guideData, targetId) {
    if (!Array.isArray(guideData?.items)) return null
    let index = 0
    for (const section of guideData.items) {
        const entries = section?.guideSectionRenderer?.items
        if (!Array.isArray(entries)) continue
        for (const item of entries) {
            const entry = item?.guideEntryRenderer || item?.guideAccountEntryRenderer
            if (entry?.navigationEndpoint?.browseEndpoint?.browseId === targetId) {
                return { index, entry }
            }
            index++
        }
    }
    return null
}
// Alter the initial cached Home command's browse identity only; do not ask the
// router to navigate and therefore do not cause a second network request.
// Unknown/current non-Home destinations are NEVER changed (user navigation).
function syncOneCommand(command, browseId) {
    const endpoint = command?.browseEndpoint
    if (!endpoint || typeof endpoint !== 'object') return 'missing'
    const current = endpoint.browseId
    if (current === browseId) return 'already-target'
    if (!HOME_IDS.has(current)) return 'different-route'
    try {
        endpoint.browseId = browseId
        return endpoint.browseId === browseId ? 'rewritten' : 'readonly'
    } catch { return 'readonly' }
}
function synchronizeNativeRoute(ctx) {
    if (ctx.routeSyncDone || ctx.userInteracted || !ctx.state.initialBrowseRewritten) return
    let app
    try { app = document.querySelector('ytlr-app')?.__instance } catch { return }
    if (!app) return
    const candidateCommands = []
    try {
        const historyCommand = app.P?.Ca?.()?.command
        if (historyCommand) candidateCommands.push({ source: 'current-history', command: historyCommand })
    } catch { /* YouTube may change internal APIs; never break startup */ }
    if (app.props?.Pa?.command) candidateCommands.push({ source: 'active-app', command: app.props.Pa.command })
    const seen = new Set()
    for (const { command } of candidateCommands) {
        if (seen.has(command)) continue
        seen.add(command)
        const outcome = syncOneCommand(command, ctx.target)
        if (outcome === 'rewritten' || outcome === 'already-target') ctx.routeSyncDone = true
    }

}
function selectGuideFromResponse(ctx, url, text) {
    if (ctx.guideHandled || ctx.userInteracted || !ctx.state.initialBrowseRewritten ||
        !isGuideRequest(url) || typeof text !== 'string') return
    let guideData
    try { guideData = JSON.parse(text) } catch { return }
    const match = findEntry(guideData, ctx.target)
    if (!match) return
    ctx.guideHandled = true
    guideData.selectedIndex = match.index
    // Response modifiers run before native guide component receives the response.
    // At this point the native app usually already exists; retry twice after
    // guide render without recurring polling if it is not mounted yet.
    synchronizeNativeRoute(ctx)
    if (!ctx.routeSyncDone) {
        setTimeout(() => synchronizeNativeRoute(ctx), 0)
        setTimeout(() => synchronizeNativeRoute(ctx), 250)
    }
    return JSON.stringify(guideData)
}

// Observe only during the initial hidden-window bootstrap. This sends a readiness
// signal but NEVER calls the native navigation method or synthesises any input.
function watchFirstSubscriptionsContent(ctx) {
    if (ctx.subscriptionsWatchStarted) return
    ctx.subscriptionsWatchStarted = true
    let finished = false
    let observer = null
    let probeScheduled = false
    let stabilityCheckScheduled = false
    const timers = []

    function nativeContentIsReady() {
        const host = document.querySelector('ytlr-tv-secondary-nav-renderer')
        const instance = host?.__instance
        const content = host?.querySelector('ytlr-tv-surface-content-renderer')
        const app = document.querySelector('ytlr-app')?.__instance
        if (!host || !content || !instance || !app) return false
        if (instance.props?.data?.selection !== 'content' || instance.ra !== 'content') return false
        if (app.state?.ra !== 'content') return false
        if (!content.classList.contains('zylon-focus') || content.classList.contains('zylon-hidden')) return false
        const rect = host.getBoundingClientRect()
        const contentRect = content.getBoundingClientRect()
        return rect.width > 100 && contentRect.width > 100 && contentRect.height > 100
    }
    function stop() {
        finished = true
        if (observer) { observer.disconnect(); observer = null }
        for (const timer of timers) clearTimeout(timer)
    }
    function signalIfStable() {
        stabilityCheckScheduled = false
        if (finished || !nativeContentIsReady()) return
        stop()
            try { ipcRenderer.send('vt-custom-subs-initial-ready', { state: 'content', source: 'native-renderer-ready' }) }
        catch (error) { console.warn('[VT Subs First Frame] Unable to signal readiness', error) }
    }
    function probe() {
        probeScheduled = false
        if (finished || stabilityCheckScheduled || !nativeContentIsReady()) return
        // Allow the renderer to settle after first layout. The Electron window
        // remains hidden through the native ~300ms layout transition, so its first visible frame has
        // the requested layout. No continuous background observation is left.
        stabilityCheckScheduled = true
        timers.push(setTimeout(signalIfStable, 360))
    }
    function scheduleProbe() {
        if (finished || probeScheduled) return
        probeScheduled = true
        timers.push(setTimeout(probe, 0))
    }
    try {
        observer = new MutationObserver(scheduleProbe)
        observer.observe(document, { childList: true, subtree: true,
            attributes: true, attributeFilter: ['class'] })
    } catch (error) { console.warn('[VT Subs First Frame] Observer not available', error) }
    for (const delay of [0, 50, 120, 250, 500, 850, 1500, 2400]) {
        timers.push(setTimeout(scheduleProbe, delay))
    }
    timers.push(setTimeout(stop, 3600)) // Electron has its own reveal fallback.
}

function startup() {
    const page = configManager.get().startup_page
    const target = DESTINATIONS[page]
    const state = {initialBrowseRewritten:false}
    if (!target) return
    context = { page, target, state, guideHandled:false, userInteracted:false, routeSyncDone:false }
    const ctx = context
    let firstBrowseHandled = false
    xhrModifiers.addRequestModifier((url, body) => {
        if (firstBrowseHandled || !isBrowseRequest(url) || typeof body !== 'string') return body
        let payload
        try { payload = JSON.parse(body) } catch { return body }
        if (typeof payload?.browseId !== 'string') return body
        firstBrowseHandled = true
        const result = redirectInitialHomeBrowse(url, body, page)
        if (!result.rewritten) {
            return body
        }
        state.initialBrowseRewritten = true
        return result.body
    })
    // Option B: the native component's FIRST data already says "content".
    // Register inside early preload, before the first XHR can be sent. Avoid
    // a second transition via secondary.Ob() after the renderer exists.
    if (page === 'subscriptions' && configManager.get().subscriptions_startup_list === 'hide') {
        xhrModifiers.addResponseModifier((url, responseText, meta) => {
            if (ctx.subscriptionsResponseHandled || ctx.userInteracted ||
                !state.initialBrowseRewritten) return
            const result = patchInitialSubscriptionsBrowse(url, responseText, meta?.requestBody)
            if (!result.modified) return
            ctx.subscriptionsResponseHandled = true
            watchFirstSubscriptionsContent(ctx)
            return result.body
        })
    }
    // Only needed while the initial guide is loading; event-driven, not polled.
    const interaction = e => { if (e.isTrusted) ctx.userInteracted = true }
    document.addEventListener('keydown', interaction, true)
    document.addEventListener('pointerdown', interaction, true)
    setTimeout(() => {
        document.removeEventListener('keydown', interaction, true)
        document.removeEventListener('pointerdown', interaction, true)
    }, 8500)
}
// Invoked by preload/index.js after the ordinary modules have registered their
// response modifiers, so Sidebar Reordering runs BEFORE we pick the guide index.
startup.installGuideHook = () => {
    if (!context || !context.target) return
    const ctx = context
    xhrModifiers.addResponseModifier((url, text) => selectGuideFromResponse(ctx, url, text))
}
startup.__test = { findEntry, syncOneCommand, synchronizeNativeRoute, selectGuideFromResponse, isGuideRequest }
module.exports = startup
