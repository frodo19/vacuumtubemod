// Native YouTube TV guide customization. Operates on the existing guide response
// before Leanback builds its components; no DOM hiding, key simulation or polling.
const xhrModifiers = require('../util/xhrModifiers')
const configManager = require('../config')
const { filterGuideResponse, isGuideUrl } = require('./guide-tabs-core')

module.exports = () => {
    xhrModifiers.addResponseModifier((url, text) => {
        if (!isGuideUrl(url)) return
        const config = configManager.get()
        const hasDisabled = Array.isArray(config.disabled_tabs) && config.disabled_tabs.length > 0
        const hasOrder = Array.isArray(config.guide_tab_order) && config.guide_tab_order.length > 0
        if (!hasDisabled && !hasOrder) return
        // Undefined means 'unchanged', which preserves the original response bytes.
        return filterGuideResponse(text, config.disabled_tabs, config.startup_page, config.guide_tab_order)
    })
}
