// Kodi-style vertical wrap for YouTube TV's *native watch-player settings*
// overlays. Completely independent of the optional caption scrollbar.
'use strict'

// YouTube TV can leave a grey pointer/hover highlight on Quality while the
// actual remote-control focus (white) moves through the player Settings menu.
// Only normalise the first, *unfocused* card of that specific native menu.
// The native focus classes, selection, and keyboard navigation are untouched.
const FIRST_ROW_ATTR='data-vt-osd-root-first-row'
const FIRST_ROW_STYLE_ID='vt-osd-root-inactive-first-style'
const FIRST_ROW_CSS=`
    div.TXB27d[${FIRST_ROW_ATTR}]:not(.zylon-focus):not(:has(.zylon-focus)) {
        background-color: transparent !important;
    }
    div.TXB27d[${FIRST_ROW_ATTR}]:not(.zylon-focus):not(:has(.zylon-focus)) ytlr-button,
    div.TXB27d[${FIRST_ROW_ATTR}]:not(.zylon-focus):not(:has(.zylon-focus)) ytlr-menu-item {
        background-color: rgb(41, 41, 41) !important;
    }
`
function findOsdRootFirstRow(doc,win) {
    if(!/^#\/watch(?:\?|\/|$)/.test(win.location?.hash||''))return null
    if(doc.querySelector?.('#vt-settings-overlay-root:not(.vt-settings-hidden)'))return null
    for(const overlay of doc.querySelectorAll('ytlr-animated-overlay')) {
        if(!overlay.isConnected || overlay.closest?.('[hidden],[aria-hidden="true"]'))continue
        const pane=overlay.querySelector?.('div.JeQbSb')
        if(!pane)continue
        // Identify the actual top-level player Settings, never a caption,
        // audio, quality, or translation submenu (nor VacuumTube's Ctrl+O UI).
        const text=String(pane.textContent||'')
        if(!/\bQuality\b/i.test(text) || !/\bCaptions\b/i.test(text) ||
            !/\bAudio\b/i.test(text))continue
        const list=pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list[idomkey="scrollable-vertical"]') ||
            pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list')
        if(!list)continue
        for(const card of list.querySelectorAll('div.TXB27d')) {
            if(card.querySelector?.('ytlr-button,ytlr-menu-item'))return card
        }
    }
    return null
}
function installInactiveFirstRowFix(doc,win) {
    let marked=null,observer=null,style=null,pending=false,disposed=false
    function sync() {
        if(disposed)return
        const next=findOsdRootFirstRow(doc,win)
        if(marked===next)return
        marked?.removeAttribute?.(FIRST_ROW_ATTR)
        marked=next
        marked?.setAttribute?.(FIRST_ROW_ATTR,'')
    }
    function schedule() {
        if(pending||disposed)return
        pending=true
        const defer=win.requestAnimationFrame?.bind(win) || (fn=>win.setTimeout(fn,0))
        defer(()=>{pending=false;sync()})
    }
    function attachedToOsd(mutations) {
        return mutations.some(m=>m.target?.closest?.('ytlr-animated-overlay') ||
            Array.from(m.addedNodes||[]).some(n=>n.nodeType===1 &&
                (n.matches?.('ytlr-animated-overlay') || n.querySelector?.('ytlr-animated-overlay'))))
    }
    function start() {
        if(disposed)return
        if(!doc.getElementById?.(FIRST_ROW_STYLE_ID)) {
            style=doc.createElement('style')
            style.id=FIRST_ROW_STYLE_ID
            style.textContent=FIRST_ROW_CSS
            ;(doc.head||doc.documentElement)?.appendChild(style)
        }
        sync()
        const Observer=win.MutationObserver
        if(Observer && doc.documentElement) {
            observer=new Observer(mutations=>{if(attachedToOsd(mutations))schedule()})
            observer.observe(doc.documentElement,{childList:true,subtree:true})
        }
    }
    if(doc.documentElement)start()
    else doc.addEventListener('DOMContentLoaded',start,{once:true})
    // Covers navigation between menus that reuse an existing overlay node.
    doc.addEventListener('keyup',schedule,true)
    return {dispose() {
        disposed=true
        observer?.disconnect()
        doc.removeEventListener('DOMContentLoaded',start)
        doc.removeEventListener('keyup',schedule,true)
        marked?.removeAttribute?.(FIRST_ROW_ATTR)
        style?.remove?.()
    }}
}

function findFocusedSettingsList(doc,win) {
    if(!/^#\/watch(?:\?|\/|$)/.test(win.location?.hash||''))return null
    if(doc.querySelector('#vt-settings-overlay-root:not(.vt-settings-hidden)'))return null
    const candidates=[]
    let order=0
    for(const overlay of doc.querySelectorAll('ytlr-animated-overlay')) {
        order++
        if(!overlay.isConnected || overlay.closest?.('[hidden],[aria-hidden="true"]'))continue
        const pane=overlay.querySelector('div.JeQbSb')
        if(!pane)continue
        const list=pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list[idomkey="scrollable-vertical"]') ||
            pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list')
        const rect=list?.getBoundingClientRect?.()
        const inst=list?.__instance
        if(!rect || rect.width<150 || rect.height<120 || !inst ||
            typeof inst.ga!=='function' || !Array.isArray(inst.props?.items) ||
            !Number.isInteger(inst.props?.selectedIndex))continue
        if(!list.classList?.contains?.('zylon-focus') &&
            !overlay.classList?.contains?.('zylon-focus') &&
            !list.contains?.(doc.activeElement))continue
        // Only the native OSD item-list renderer. Other virtual lists (browse
        // feeds and recommendations) are deliberately not affected.
        const title=(pane.querySelector('.JeQbSb')?.textContent||pane.textContent||'').slice(0,150)
        candidates.push({list,inst,pane,title,order})
    }
    return candidates.sort((a,b)=>b.order-a.order)[0]||null
}

function wrapTarget(index,total,direction,first=0) {
    if(!Number.isInteger(index)||!Number.isInteger(total)||total<2)return null
    if(direction==='up'&&index<=first)return total-1
    if(direction==='down'&&index>=total-1)return first
    return null
}
function install(options={}) {
    const doc=options.document||document
    const win=options.window||window
    let lastCaptured=null
    const inactiveFirstRow=installInactiveFirstRowFix(doc,win)
    function keyDown(e) {
        if((e.key!=='ArrowUp'&&e.key!=='ArrowDown') ||
            e.ctrlKey||e.shiftKey||e.altKey||e.metaKey)return
        // The scrollbar's capture-phase handler owns Up/Down while active.
        if(doc.querySelector?.('yt-virtual-list[data-vt-caption-rail-active="true"]'))return
        const current=findFocusedSettingsList(doc,win)
        if(!current)return
        const {inst,title}=current
        // The Auto-translated list begins with a non-selectable heading;
        // its first language is native index 1 (observed in the user's trace).
        const auto=/^Auto-translated captions/i.test(String(title).trim())
        const first=auto?1:0
        const target=wrapTarget(inst.props.selectedIndex,inst.props.items.length,
            e.key==='ArrowUp'?'up':'down',first)
        if(target===null)return
        try {inst.ga(target)}catch{return}
        lastCaptured=e.key
        e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.()
    }
    function keyUp(e) {
        if(e.key!==lastCaptured)return
        lastCaptured=null
        e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.()
    }
    doc.addEventListener('keydown',keyDown,true)
    doc.addEventListener('keyup',keyUp,true)
    return {dispose(){doc.removeEventListener('keydown',keyDown,true);doc.removeEventListener('keyup',keyUp,true);inactiveFirstRow.dispose()}}
}
module.exports=()=>install()
module.exports.install=install
module.exports.findFocusedSettingsList=findFocusedSettingsList
module.exports.wrapTarget=wrapTarget
module.exports.findOsdRootFirstRow=findOsdRootFirstRow
module.exports.installInactiveFirstRowFix=installInactiveFirstRowFix
