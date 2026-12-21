// Remembers the auto-translation language you pick in the native caption menu (taken from the
// timedtext request's tlang parameter) and offers it as the default caption track on later videos.
// Best effort: it only adds a translated track to the player response; YouTube TV decides whether
// to select it.
'use strict'
const configManager = require('../config')
const jsonModifiers = require('../util/jsonModifiers')
const xhrModifiers = require('../util/xhrModifiers')
const { WEB_CATALOGUE } = require('../util/subtitle-translation-core')

const enabled = () => !!configManager.get().subtitle_remember_translation
const nameOf = (code) => WEB_CATALOGUE.find((l) => l.languageCode === code)?.languageName?.simpleText || code

function addTranslatedTrack(renderer, lang) {
    const tracks = renderer?.captionTracks
    if (!Array.isArray(tracks) || !tracks.length) return
    let index = tracks.findIndex((t) => t.languageCode === lang && t.kind !== 'asr' && !/[?&]tlang=/.test(t.baseUrl || ''))
    if (index < 0) index = tracks.findIndex((t) => /[?&]tlang=/.test(t.baseUrl || '') && t.languageCode === lang)
    if (index < 0) {
        const source = tracks.find((t) => t.kind !== 'asr' && t.baseUrl) || tracks.find((t) => t.baseUrl)
        if (!source || source.isTranslatable === false) return
        const baseUrl = String(source.baseUrl).replace(/([?&])tlang=[^&]*&?/, '$1').replace(/[?&]$/, '')
        tracks.push({
            ...source,
            baseUrl: `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}tlang=${encodeURIComponent(lang)}`,
            name: { simpleText: `${nameOf(lang)} (auto-translated)` },
            languageCode: lang,
            vssId: `.${lang}`,
            isTranslatable: false
        })
        index = tracks.length - 1
    }
    for (const audio of Array.isArray(renderer.audioTracks) ? renderer.audioTracks : []) {
        const list = Array.isArray(audio.captionTrackIndices) ? audio.captionTrackIndices : (audio.captionTrackIndices = [])
        if (!list.includes(index)) list.push(index)
        audio.defaultCaptionTrackIndex = index
    }
}

module.exports = function installRememberTranslation() {
    let lastSaved = configManager.get().subtitle_translate_lang || ''
    xhrModifiers.addRequestModifier((url, body) => {
        try {
            if (enabled() && /timedtext/.test(String(url))) {
                const lang = new URL(url, location.origin).searchParams.get('tlang')
                if (lang && lang !== lastSaved && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(lang)) {
                    lastSaved = lang
                    configManager.set({ subtitle_translate_lang: lang })
                }
            }
        } catch {}
        return body
    })
    jsonModifiers.addModifier((json) => {
        try {
            const lang = configManager.get().subtitle_translate_lang
            if (!enabled() || !lang || (!json?.captions && !json?.playerResponse?.captions)) return json
            for (const source of [json, json.playerResponse]) {
                const renderer = source?.captions?.playerCaptionsTracklistRenderer
                if (renderer) addTranslatedTrack(renderer, lang)
            }
        } catch (err) { console.warn('[VT Subtitles] remember-translation skipped', err) }
        return json
    })
}
