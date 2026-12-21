const config = require('../../../config')

// These 10 pages have observed /youtubei/v1/browse routes. Native Shorts,
// Search and Settings are not generic browse destinations and are excluded.
const DESTINATIONS = [
    'home', 'subscriptions', 'library', 'music', 'gaming',
    'news', 'podcasts', 'sports', 'movies_and_tv', 'live'
]

module.exports = {
    id: 'custom_startup',
    title: (locale) => locale.custom_startup.title,
    description: (locale) => locale.custom_startup.description,
    rows: (settings, locale) => [
        { type: 'notice', tone: 'warning', text: locale.custom_startup.note },
        ...DESTINATIONS.map((id) => ({
            type: 'toggle',
            id: `startup-${id}`,
            title: locale.custom_startup.destinations[id],
            get: (s) => s.startup_page === id,
            set: (on) => { if (on) config.set({ startup_page: id }) }
        })),
        ...(settings.startup_page === 'subscriptions' ? [
            { type: 'toggle', id: 'startup-subscriptions-hide-channel-list',
              title: locale.custom_startup.hide_subscriptions_list || 'Start with channel list hidden',
              get: (s) => s.subscriptions_startup_list === 'hide',
              set: (on) => config.set({ subscriptions_startup_list: on ? 'hide' : 'show' }) },
            { type: 'notice', text: locale.custom_startup.hide_subscriptions_note ||
                'Native pre-render state; channel list remains available with Left/Right.' }
        ] : []),
        { type: 'notice', text: locale.custom_startup.restart }
    ]
}
