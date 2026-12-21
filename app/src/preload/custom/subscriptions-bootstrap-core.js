'use strict'
// Change only the initial FEsubscriptions tvSecondaryNavRenderer selection.
// This occurs inside xhrModifiers before YouTube TV receives the response.
function patchInitialSubscriptionsBrowse(url, body, requestBody) {
    if (typeof body !== 'string' || typeof requestBody !== 'string' ||
        !/^(?:https?:\/\/www\.youtube\.com)?\/youtubei\/v1\/browse(?:[?]|$)/.test(String(url))) {
        return { modified: false, reason: 'not-browse' }
    }
    let request
    try { request = JSON.parse(requestBody) } catch { return { modified: false, reason: 'bad-request-json' } }
    if (request?.browseId !== 'FEsubscriptions') return { modified: false, reason: 'different-browse' }
    let response
    try { response = JSON.parse(body) } catch { return { modified: false, reason: 'bad-response-json' } }
    const nav = response?.contents?.tvBrowseRenderer?.content?.tvSecondaryNavRenderer
    if (!nav || !Array.isArray(nav.sections)) return { modified: false, reason: 'no-secondary-nav' }
    const before = typeof nav.selection === 'string' ? nav.selection : null
    nav.selection = 'content'
    return { modified: true, body: JSON.stringify(response), before, after: nav.selection,
        sectionCount: nav.sections.length }
}
module.exports = { patchInitialSubscriptionsBrowse }
