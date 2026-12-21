// Dependency-free first browse routing, tested against the Nov 1, 2026 VacuumTube HAR.
// News / Podcasts / Sports / Movies & TV / Live routes were observed in
// v0.7.34 Windows native menu hits, documented in v0.7.74 source snapshot.
// Do not guess a Shorts route: native Shorts may use a reel/watch endpoint.
// The YouTube TV client actually sends browseId: "default" at launch; older
// code expected "FEwhat_to_watch" and therefore never intercepted startup.
const DESTINATIONS = Object.freeze({
    home: null,
    subscriptions: 'FEsubscriptions',
    library: 'FElibrary',
    music: 'FEtopics_music',
    gaming: 'FEtopics_gaming',
    news: 'FEtopics_news',
    podcasts: 'FEtopics_podcasts',
    sports: 'FEtopics_sports',
    movies_and_tv: 'FEtopics_movies',
    live: 'FEtopics_live'
})

function isBrowseRequest(url) {
    return typeof url === 'string' && /^(?:https?:\/\/www\.youtube\.com)?\/youtubei\/v1\/browse(?:[?]|$)/.test(url)
}

function redirectInitialHomeBrowse(url, body, destination) {
    const browseId = DESTINATIONS[destination]
    if (!browseId || typeof body !== 'string' || !isBrowseRequest(url)) {
        return { body, rewritten: false }
    }
    let payload
    try { payload = JSON.parse(body) } catch { return { body, rewritten: false } }
    // Real VacuumTube 2.0.1 startup: browseId "default" (verified from HAR).
    // Support the older explicit Home ID as a secondary route.
    // The caller processes only the FIRST valid browse request: never override
    // user-triggered changes later in the same session.
    const original = payload?.browseId
    if (original !== 'default' && original !== 'FEwhat_to_watch') {
        return { body, rewritten: false }
    }
    return {
        body: JSON.stringify({ ...payload, browseId }),
        rewritten: true,
        from: original,
        to: browseId
    }
}

module.exports = { DESTINATIONS, isBrowseRequest, redirectInitialHomeBrowse }
