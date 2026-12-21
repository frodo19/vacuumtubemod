// Native YouTube TV caption language catalogue; YouTube performs the actual translations.
'use strict'
const WEB_CATALOGUE = require('./desktop-language-catalogue.json')
const ALL_LANGUAGES = Object.freeze(WEB_CATALOGUE.map(item => [
    item.languageCode, item.languageName.simpleText
]).sort((a,b) => a[1].localeCompare(b[1], 'en')))
const plainObject = x => x !== null && typeof x === 'object' && !Array.isArray(x)

// Keep YouTube TV's original language entries and add only missing WEB targets.
function mergeTranslationLanguages(renderer, desktopLanguages=WEB_CATALOGUE) {
    if (!Array.isArray(renderer?.captionTracks) || !renderer.captionTracks.length ||
        !Array.isArray(desktopLanguages)) return 0
    const original = Array.isArray(renderer.translationLanguages) ? renderer.translationLanguages : []
    const existing = new Map(original.filter(x=>plainObject(x) && typeof x.languageCode === 'string')
        .map(x=>[x.languageCode,x]))
    let added=0
    for (const lang of desktopLanguages.slice(0,210)) {
        const code = lang?.languageCode
        const text = lang?.languageName?.simpleText
        if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(code || '') ||
            typeof text !== 'string' || !text.length || text.length > 120 || existing.has(code)) continue
        existing.set(code,{languageCode:code,languageName:{simpleText:text}})
        added++
    }
    renderer.translationLanguages=Array.from(existing.values())
    return added
}
module.exports={WEB_CATALOGUE,ALL_LANGUAGES,mergeTranslationLanguages}
