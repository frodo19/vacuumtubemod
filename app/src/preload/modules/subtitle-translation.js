// Full YouTube WEB auto-translation targets inside YouTube TV's native captions menu.
'use strict'
const configManager = require('../config')
const jsonModifiers = require('../util/jsonModifiers')
const xhrModifiers = require('../util/xhrModifiers')
const {ipcRenderer} = require('electron')
const {mergeTranslationLanguages, WEB_CATALOGUE} = require('../util/subtitle-translation-core')
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
function isPlayerRequest(url) {
    try { const u=new URL(url, location.origin)
        return u.hostname==='www.youtube.com' && u.pathname==='/youtubei/v1/player'
    } catch {return false}
}
module.exports = function installSubtitleTranslation() {
    const enabled = () => !!configManager.get().subtitle_desktop_catalogue
    const metadata = new Map(), jobs = new Map()
    let currentCatalogue = WEB_CATALOGUE
    const lookup = id => {
        if (!VIDEO_ID.test(String(id||'')) || !enabled()) return Promise.resolve(null)
        const hit=metadata.get(id)
        if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value)
        if (hit) metadata.delete(id)
        if (jobs.has(id)) return jobs.get(id)
        const work=ipcRenderer.invoke('vt-desktop-captions-get',id).then(result=>{
            if (result?.available && result.videoId===id &&
                Array.isArray(result.translationLanguages) && result.translationLanguages.length>=50) {
                const combined=new Map(WEB_CATALOGUE.map(lang=>[lang.languageCode,lang]))
                for (const lang of result.translationLanguages) {
                    if (lang?.languageCode && lang?.languageName?.simpleText)
                        combined.set(lang.languageCode,lang)
                }
                currentCatalogue=Array.from(combined.values())
            }
            metadata.set(id,{value:result,expires:Date.now()+110000})
            if (metadata.size>12) metadata.delete(metadata.keys().next().value)
            return result
        }).catch(()=>null).finally(()=>jobs.delete(id))
        jobs.set(id,work)
        return work
    }
    // Extend only caption translation targets; never inject caption tracks or
    // alter video streams, audio streams, subtitle enabled state or TV controls.
    jsonModifiers.addModifier(json=>{
        if (!enabled() || (!json?.captions && !json?.playerResponse?.captions)) return json
        const id=json?.videoDetails?.videoId || json?.playerResponse?.videoDetails?.videoId
        if (VIDEO_ID.test(String(id||''))) void lookup(id)
        for (const source of [json,json.playerResponse]) {
            const renderer=source?.captions?.playerCaptionsTracklistRenderer
            if (renderer) mergeTranslationLanguages(renderer,currentCatalogue)
        }
        return json
    })
    // Start a read-only WEB lookup while native TV playback is already loading.
    xhrModifiers.addRequestModifier((url,body)=>{
        if (enabled() && isPlayerRequest(url) && typeof body==='string') {
            try {
                const parse=JSON.parse.__vtRawParse || JSON.parse
                const id=parse(body)?.videoId
                if (VIDEO_ID.test(String(id||''))) void lookup(id)
            } catch {}
        }
        return body
    })
}
