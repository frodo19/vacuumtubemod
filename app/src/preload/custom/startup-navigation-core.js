// Find the underlying YouTube TV navigation endpoint, without fabricating DOM clicks.
// Leanback renderer internals differ between deployments, so probe common data slots.
function getGuideEndpoint(guide, browseId) {
    if (!guide) return null
    const sources = [
        guide.data, guide.__data?.data, guide.__dataInternal?.data,
        guide.polymerController?.data, guide.inst?.data,
        guide.__data?.navigationEndpoint, guide.navigationEndpoint
    ]
    for (const source of sources) {
        if (!source || typeof source !== 'object') continue
        const endpoint = source.navigationEndpoint || source.endpoint || source
        if (endpoint && typeof endpoint === 'object' && endpoint.browseEndpoint?.browseId === browseId) {
            return { endpoint, source: 'sidebar-endpoint' }
        }
    }
    return null
}

function getNativeBrowseCommand(guide, browseId) {
    return getGuideEndpoint(guide, browseId) || {
        endpoint: { browseEndpoint: { browseId } },
        source: 'constructed-browse-endpoint'
    }
}

// Do NOT rewrite later commands; the user must be able to navigate normally.
function redirectInitialHomeCommand(command, browseId) {
    if (!command || typeof command !== 'object' || !browseId) return false
    const original = command.browseEndpoint?.browseId
    if (original !== 'default' && original !== 'FEwhat_to_watch') return false
    command.browseEndpoint.browseId = browseId
    return original
}

module.exports = { getGuideEndpoint, getNativeBrowseCommand, redirectInitialHomeCommand }
