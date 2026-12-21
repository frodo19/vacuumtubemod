// Read-only YouTube WEB translation-language metadata for the native TV caption menu.
'use strict'
const {desktopUserAgent} = require('./most-replayed')
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const MAX_HTML = 6_000_000
const MAX_PLAYER_JSON = 2_500_000
const TTL_MS = 3 * 60 * 1000
const NEG_TTL_MS = 20 * 1000
const CACHE_LIMIT = 24

function readBalancedObject(source, start) {
    if (source[start] !== '{') return null
    let depth = 0, quoted = false, escaped = false
    for (let i=start; i < Math.min(source.length, start+MAX_PLAYER_JSON); i++) {
        const ch = source[i]
        if (quoted) {
            if (escaped) escaped = false
            else if (ch === '\\') escaped = true
            else if (ch === '"') quoted = false
        } else if (ch === '"') quoted = true
        else if (ch === '{') depth++
        else if (ch === '}' && --depth === 0) {
            try { return JSON.parse(source.slice(start,i+1)) }
            catch { return null }
        }
    }
    return null
}
function extractPlayerResponse(html) {
    if (typeof html !== 'string' || html.length > MAX_HTML) return null
    const pattern = /\bytInitialPlayerResponse\s*=\s*\{/g
    for (let match; (match=pattern.exec(html)); ) {
        const value = readBalancedObject(html, match.index+match[0].length-1)
        if (value?.videoDetails?.videoId) return value
    }
    return null
}
function extractDesktopCaptions(html, requestedId) {
    if (!VIDEO_ID.test(String(requestedId || ''))) return null
    const player = extractPlayerResponse(html)
    if (player?.videoDetails?.videoId !== requestedId) return null
    const renderer = player?.captions?.playerCaptionsTracklistRenderer
    if (!renderer || typeof renderer !== 'object') return null
    const seen = new Set(), languages = []
    for (const item of Array.isArray(renderer.translationLanguages) ? renderer.translationLanguages : []) {
        const code = item?.languageCode
        const name = typeof item?.languageName?.simpleText === 'string'
            ? item.languageName.simpleText.slice(0,120)
            : Array.isArray(item?.languageName?.runs)
                ? item.languageName.runs.map(x=>x?.text || '').join('').slice(0,120) : null
        if (typeof code !== 'string' ||
            !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(code) ||
            !name || seen.has(code)) continue
        seen.add(code)
        if (languages.length < 200) languages.push({languageCode:code,languageName:{simpleText:name}})
    }
    if (!languages.length) return null
    return {available:true,videoId:requestedId,translationLanguages:languages}
}
function createDesktopCaptionService({electron, clock=Date.now, fetchPage, timeoutMs=8000}) {
    const cache = new Map(), pending = new Map()
    let desktopSession
    function session() {
        if (!desktopSession) {
            desktopSession=electron.session.fromPartition('vt-most-replayed-desktop')
            desktopSession.setUserAgent(desktopUserAgent(),'en-US,en')
        }
        return desktopSession
    }
    async function fetchHtml(videoId, shared=false) {
        if (fetchPage) return fetchPage(videoId,shared)
        const ac = new AbortController(), timer=setTimeout(()=>ac.abort(),timeoutMs)
        try {
            const headers = {'Accept':'text/html,application/xhtml+xml', 'Accept-Language':'en-US,en;q=0.9'}
            if (shared) headers['X-VT-MostReplayed-Desktop']='1'
            const response=await (shared?electron.session.defaultSession:session()).fetch(
                `https://www.youtube.com/watch?v=${videoId}&hl=en`, {
                    method:'GET',credentials:shared?'include':'omit',redirect:'follow',signal:ac.signal,headers})
            if (!response.ok || Number(response.headers.get('content-length'))>MAX_HTML ||
                !String(response.headers.get('content-type')||'').toLowerCase().includes('text/html')) return null
            if (response.url && new URL(response.url).hostname !== 'www.youtube.com') return null
            const html=await response.text()
            return html.length <= MAX_HTML ? html : null
        } catch { return null } finally {clearTimeout(timer)}
    }
    async function get(videoId) {
        if (!VIDEO_ID.test(String(videoId||''))) return {available:false,reason:'invalid-video-id'}
        const hit=cache.get(videoId)
        if (hit && hit.expiresAt>clock()) return hit.result
        if (pending.has(videoId)) return pending.get(videoId)
        const job=(async()=>{
            let result=null
            for (const shared of fetchPage ? [false] : [false,true]) {
                const html=await fetchHtml(videoId,shared)
                if (!html) continue
                result=extractDesktopCaptions(html,videoId)
                if (result) break
            }
            result ||= {available:false,videoId,reason:'desktop-caption-metadata-unavailable'}
            cache.delete(videoId)
            cache.set(videoId,{result,expiresAt:clock()+(result.available?TTL_MS:NEG_TTL_MS)})
            if (cache.size>CACHE_LIMIT) cache.delete(cache.keys().next().value)
            return result
        })()
        pending.set(videoId,job)
        try{return await job} finally {pending.delete(videoId)}
    }
    return {get}
}
module.exports={extractPlayerResponse,extractDesktopCaptions,createDesktopCaptionService,readBalancedObject}
