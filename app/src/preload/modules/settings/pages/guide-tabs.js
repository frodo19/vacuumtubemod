// VacuumTube > Appearance > Customise Sidebar: native YouTube TV guide preferences.
const { ipcRenderer } = require('electron')
const configManager = require('../../../config')
const { KNOWN_TABS, MOVABLE_TABS, normalizeGuideOrder, moveGuideTab } = require('../../guide-tabs-core')
const GUIDE_TABS = KNOWN_TABS
const STARTUP_TABS = new Set(['subscriptions', 'library', 'music', 'gaming',
    'news', 'podcasts', 'sports', 'movies_and_tv', 'live'])

const labels = {
    note: 'Choose which entries appear. Select the arrows to reorder the original YouTube TV sidebar. Search and Home keep their native positions.',
    startup: 'Your current startup page must stay enabled. You can still change its order.',
    apply: 'Apply changes (reload YouTube TV)',
    reset: 'Show all tabs (reset visibility)',
    resetOrder: 'Restore original sidebar order',
    applyNote: 'Changes are saved now; select Apply changes to update the sidebar.',
    moveUp: 'Move up',
    moveDown: 'Move down'
}

function moveTab(id, direction, state) {
    const updated = moveGuideTab(state.guide_tab_order, id, direction)
    configManager.set({ guide_tab_order: updated })
}

module.exports = {
    id: 'guide_tabs',
    GUIDE_TABS,
    title: locale => locale.guide_tabs.title,
    description: locale => locale.guide_tabs.description,
    rows: (config, locale) => {
        const strings = locale.guide_tabs || {}
        const order = normalizeGuideOrder(config.guide_tab_order)
        const rows = [
            { type: 'notice', text: strings.reorder_note || labels.note },
            {
                type: 'toggle', id: 'guide-tab-search',
                title: strings.tabs?.search || 'Search',
                get: state => !(state.disabled_tabs || []).includes('search'),
                set: (on, state) => {
                    const disabled = Array.isArray(state.disabled_tabs) ? state.disabled_tabs.filter(x => x !== 'search') : []
                    configManager.set({ disabled_tabs: on ? disabled : [...disabled, 'search'] })
                }
            }
        ]

        for (const [index, id] of order.entries()) {
            const startupLocked = STARTUP_TABS.has(config.startup_page) && config.startup_page === id
            rows.push({
                type: 'reorder', id: `guide-tab-${id}`,
                title: strings.tabs?.[id] || id,
                description: startupLocked ? (strings.startup || labels.startup) : undefined,
                toggleDisabled: startupLocked,
                canUp: index > 0,
                canDown: index < order.length - 1,
                moveUpLabel: strings.move_up || labels.moveUp,
                moveDownLabel: strings.move_down || labels.moveDown,
                get: state => startupLocked || !(state.disabled_tabs || []).includes(id),
                set: (on, state) => {
                    const disabled = Array.isArray(state.disabled_tabs) ? state.disabled_tabs.filter(x => x !== id) : []
                    configManager.set({ disabled_tabs: on ? disabled : [...disabled, id] })
                },
                moveUp: state => moveTab(id, 'up', state),
                moveDown: state => moveTab(id, 'down', state)
            })
        }
        rows.push(
            { type: 'button', id: 'guide-reset-order', title: strings.reset_order || labels.resetOrder, run: () => configManager.set({ guide_tab_order: [] }) },
            { type: 'button', id: 'guide-reset-visibility', title: strings.reset || labels.reset, run: () => configManager.set({ disabled_tabs: [] }) },
            { type: 'notice', text: strings.apply_note || labels.applyNote },
            { type: 'button', id: 'guide-apply', title: strings.apply || labels.apply, run: () => ipcRenderer.invoke('reload') }
        )
        return rows
    }
}
