// Narrow, virtual-list-aware scrollbar for YouTube TV's native caption menus.
// Uses YouTube's native ga(index) controller; does not rewrite player/OSD data.
'use strict'
const config=require('../config')
const {ALL_LANGUAGES}=require('../util/subtitle-translation-core')
const {clamp,transformOffsetPx,scrollbarMetrics,nativePageTarget,isAutoTranslationHeading}=
    require('../util/caption-virtual-scroll-core')
const ID='vt-caption-virtual-scrollbar'
const TITLE_SELECTORS='h1,h2,h3,h4,[role="heading"],yt-formatted-string,div,span'
const PROBE_MS=200
const HOLD_DELAY_MS=180
const HOLD_PAGE_MS=155
const HOLD_EASE_MS=185
// Actual YouTube TV focus colours from the supplied DOM trace, not guessed.
const FOCUS_BG='rgb(241, 241, 241)'
const NEUTRAL_BG='rgb(41, 41, 41)'
const NEUTRAL_TEXT='rgb(241, 241, 241)'
const STYLE_ID='vt-caption-scrollbar-focus-style'
function installFocusStyle(doc) {
    let sheet=doc.getElementById?.(STYLE_ID)
    if(sheet)return sheet
    sheet=doc.createElement('style')
    sheet.id=STYLE_ID
    // Paint only: the actual native language item keeps keyboard focus.
    // Limit the override to the one marked virtual-list submenu.
    sheet.textContent=`yt-virtual-list[data-vt-caption-rail-active="true"] ytlr-button.zylon-focus,
      yt-virtual-list[data-vt-caption-rail-active="true"] .zylon-focus > ytlr-button {
        background-color: ${NEUTRAL_BG} !important;
        color: ${NEUTRAL_TEXT} !important;
      }
      yt-virtual-list[data-vt-caption-rail-active="true"] ytlr-button.zylon-focus *,
      yt-virtual-list[data-vt-caption-rail-active="true"] .zylon-focus > ytlr-button * {
        color: ${NEUTRAL_TEXT} !important;
      }`
    doc.head?.appendChild(sheet)
    return sheet
}

const safeRect=el=>{try{return el?.getBoundingClientRect()}catch{return null}}

function captionMenuTitle(text) {
    const title=String(text||'').trim()
    if(isAutoTranslationHeading(title))return 'auto'
    if(/^Subtitles\/closed captions$/i.test(title))return 'parent'
    return null
}
function findNativeCaptionList(doc,win) {
    // A native settings stack can keep the parent and child overlays mounted
    // simultaneously. Choose the *focused*, topmost caption overlay, never
    // the first matching ancestor or a hidden screen behind the active one.
    const matches=[]
    let order=0
    for(const overlay of doc.querySelectorAll('ytlr-animated-overlay')) {
        order++
        if(!overlay.isConnected || overlay.closest('[aria-hidden="true"],[hidden]'))continue
        const pane=overlay.querySelector('div.JeQbSb')
        if(!pane)continue
        let menu=null
        for(const node of pane.querySelectorAll(TITLE_SELECTORS)) {
            if(node.children.length>3)continue
            menu=captionMenuTitle(node.textContent)
            if(menu)break
        }
        if(!menu)continue
        const list=pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list[idomkey="scrollable-vertical"]') ||
            pane.querySelector('ytlr-overlay-panel-item-list-renderer yt-virtual-list')
        const r=safeRect(list)
        if(!r || r.width<150 || r.height<200 || r.left<win.innerWidth*.46 ||
            r.right>win.innerWidth+4)continue
        const focused=!!(list?.classList?.contains?.('zylon-focus') ||
            overlay.classList?.contains?.('zylon-focus') ||
            list?.contains?.(doc.activeElement))
        if(!focused)continue
        matches.push({list,rect:r,overlay,pane,menu,order})
    }
    return matches.sort((a,b)=>b.order-a.order)[0]||null
}
function virtualState(list, doc, height) {
    const content=list?.querySelector(':scope > div.NUDen') || list?.firstElementChild
    const font=parseFloat(doc.defaultView.getComputedStyle(doc.documentElement).fontSize)||16
    const transform=content?.style?.transform||''
    const offset=transformOffsetPx(transform,font)
    // In the real trace, menu cards are 84px high but their vertical pitch
    // is ~94.5px. Reading the first TXB27d (a 31.5px category heading) as a
    // row made page calculations and the thumb inaccurate.
    const cards=Array.from(list?.querySelectorAll('div.TXB27d')||[])
    const buttons=cards.filter(el=>!!el.querySelector('ytlr-button'))
    const itemHeights=buttons.map(el=>safeRect(el)?.height||0).filter(h=>h>30&&h<200)
    const typicalHeight=itemHeights.length ?
        itemHeights.sort((a,b)=>a-b)[Math.floor(itemHeights.length/2)] : font*4
    const positions=cards.map(el=>{
        const match=String(el.style.transform||'').match(/translateY\(\s*([-+\d.]+)(px|rem)\s*\)/i)
        return match ? Number(match[1])*(match[2]==='rem'?font:1) : NaN
    }).filter(Number.isFinite).sort((a,b)=>a-b)
    const gaps=positions.slice(1).map((n,i)=>n-positions[i])
        .filter(g=>g>=typicalHeight*.75 && g<typicalHeight*2)
    const rowStep=gaps.length ? gaps.sort((a,b)=>a-b)[Math.floor(gaps.length/2)] : typicalHeight*1.12
    const rowHeight=rowStep
    const renderedMax=Math.max(0,...Array.from(list?.querySelectorAll('div.TXB27d')||[])
        .map(el=>transformOffsetPx(String(el.style.transform||'').replace(/translateY\(\s*([\d.]+)/, 'translateY(-$1'),font)))
    const estimatedItems=Math.max(ALL_LANGUAGES.length+20,
        Math.ceil((offset+height)/Math.max(1,rowHeight))+12,
        Math.ceil(renderedMax/Math.max(1,rowHeight))+8)
    const metrics=scrollbarMetrics({offsetPx:offset,listHeight:height,rowHeight,
        totalItems:estimatedItems,trackHeight:height})
    return {offset,rowHeight,estimatedItems,metrics,transform}
}
function createRail(doc) {
    const rail=doc.createElement('div')
    rail.id=ID
    rail.setAttribute('role','scrollbar')
    rail.setAttribute('aria-orientation','vertical')
    rail.setAttribute('aria-label','Auto-translated subtitle languages, page scrollbar')
    rail.setAttribute('aria-valuemin','0')
    rail.setAttribute('aria-valuemax','100')
    rail.setAttribute('title','Right from a language: scrollbar. Up/Down: page. Left: return. Drag or click to seek.')
    rail.tabIndex=-1 // Preserve YouTube's real zylon focus on a language card.
    Object.assign(rail.style,{position:'fixed',display:'none',width:'13px',
        borderRadius:'9px',background:'#292929',border:'none',boxSizing:'border-box',
        zIndex:'2147483000',cursor:'pointer',userSelect:'none',touchAction:'none',
        pointerEvents:'auto',opacity:'.86'})
    const thumb=doc.createElement('div')
    Object.assign(thumb.style,{position:'absolute',left:'2px',width:'9px',borderRadius:'6px',
        background:'#858585',minHeight:'30px',pointerEvents:'none',
        transition:'top 75ms linear,background-color 70ms ease'})
    rail.appendChild(thumb)
    doc.body.appendChild(rail)
    return {rail,thumb}
}
function install(options={}) {
    const doc=options.document||document,win=options.window||window
    const getConfig=options.getConfig||(()=>config.get())
    let ui=null,panel=null,active=false,disposed=false,dragging=false
    let lastNativeFocus=null
    let markedList=null
    let lastState=null,lastBlockKeyUp=null
    let holdTimer=null,holdInterval=null,holdKey=null,holdContent=null,holdPreviousTransition=null
    let holdPendingTarget=null,holdPendingAt=0
    const cfg=()=>getConfig()
    const enabled=()=>!!cfg().subtitle_virtual_scrollbar
    const onWatch=()=>/^#\/watch(?:\?|\/|$)/.test(win.location.hash||'')
    const nativeFocused=()=>!!(panel && (panel.list.contains(doc.activeElement) ||
        panel.list.querySelector('.zylon-focus ytlr-button,.zylon-focus ytlr-menu-item')))
    function markFocusList(list) {
        if(markedList && markedList!==list)markedList.removeAttribute?.('data-vt-caption-rail-active')
        markedList=list||null
        if(markedList) {
            if(active)markedList.setAttribute?.('data-vt-caption-rail-active','true')
            else markedList.removeAttribute?.('data-vt-caption-rail-active')
        }
    }
    function hide() {
        stopHold()
        markFocusList(null)
        panel=null;lastState=null;active=false;dragging=false
        if(ui) ui.rail.style.display='none'
    }
    function refresh() {
        if(disposed || !enabled() || !onWatch() ||
            doc.querySelector('#vt-settings-overlay-root:not(.vt-settings-hidden)')) {hide();return}
        const found=findNativeCaptionList(doc,win)
        if(!found){hide();return}
        const changed=panel?.list!==found.list
        panel=found
        // Keep scrollbar mode if YouTube replaces the virtual list in-place.
        if(changed && !lastNativeFocus)active=false
        if(!ui)ui=createRail(doc)
        if(active)installFocusStyle(doc)
        markFocusList(found.list)
        const r=found.rect,screenW=win.innerWidth
        // The spare margin is ~34 CSS px in the user's recorded 1186 px view.
        const left=r.right+8+13<=screenW-4 ?r.right+8 : r.right-17
        const top=Math.max(4,r.top+4)
        const height=Math.max(150,Math.min(win.innerHeight-8,r.bottom-4)-top)
        Object.assign(ui.rail.style,{display:'block',left:Math.round(left)+'px',
            top:Math.round(top)+'px',height:Math.round(height)+'px',
            background:NEUTRAL_BG})
        const state=virtualState(found.list,doc,height)
        lastState=state
        // Unlike scrollTop or the transform offset, selectedIndex is the
        // authoritative native virtual-list position (verified with ga()).
        const native=getNativeController()
        const m=native ? nativeMetrics(state,height,native) : state.metrics
        ui.thumb.style.height=m.thumbHeight+'px'
        ui.thumb.style.top=m.thumbTop+'px'
        // White follows the *movable pill*, never the full-height track.
        ui.thumb.style.background=active?FOCUS_BG:'#858585'
        ui.rail.setAttribute('aria-valuenow',String(Math.round(m.ratio*100)))
        ui.rail.setAttribute('aria-valuetext',native ?
            `Language ${native.index+1} of ${native.total}` :
            `${Math.round(m.ratio*100)} percent`)
    }
    function activate() {
        if(!panel)return
        active=true
        // Never call rail.focus(): the real YouTube list must keep focus.
        if(panel.list.contains(doc.activeElement))lastNativeFocus=doc.activeElement
        refresh()
    }
    function moveBack() {
        stopHold()
        active=false;dragging=false
        const target=panel?.list.querySelector('.zylon-focus ytlr-button') ||
            (lastNativeFocus?.isConnected && panel?.list.contains(lastNativeFocus)
                ?lastNativeFocus : null)
        if(target && doc.activeElement===doc.body)target.focus?.({preventScroll:true})
        refresh()
    }
    function getNativeController() {
        // YouTube's internal instance is the only verified method that moves
        // the focused language, virtualised content and native selection as one.
        const inst=panel?.list?.__instance
        const total=inst?.props?.items?.length
        const index=inst?.props?.selectedIndex
        if(!inst || typeof inst.ga!=='function' || !Number.isInteger(total) ||
            total<2 || !Number.isInteger(index))return null
        return {inst,total,index:clamp(index,0,total-1)}
    }
    function nativeMetrics(state,height,native) {
        const total=Math.max(1,native.total)
        // Maintain the slim native-coloured rail while deriving the thumb
        // from the current selection, not unreliable CSS or scrollTop.
        const full=Math.max(height+1,total*Math.max(1,state.rowHeight||72))
        const thumbHeight=Math.round(clamp(height*height/full,30,height*.34))
        const travel=Math.max(0,height-thumbHeight)
        const ratio=native.index/Math.max(1,total-1)
        return {ratio,thumbHeight,travel,thumbTop:Math.round(ratio*travel)}
    }
    function jumpTo(index) {
        const n=getNativeController()
        if(!n)return false
        const target=clamp(Math.round(index),0,n.total-1)
        if(target===n.index)return true
        try {
            n.inst.ga(target)
            refresh()
            return true
        }catch(error){
            return false
        }
    }
    function page(direction) {
        if(!active||!panel)return
        const n=getNativeController()
        if(!n)return
        const rowPitch=lastState?.rowHeight||94.5
        // Auto-translated captions reserve native index 0 for a heading.
        // A fast held Up must never land focus on that non-language row.
        const first=panel.menu==='auto'?1:0
        const target=clamp(nativePageTarget(n.index,n.total,panel.rect.height,direction,rowPitch),first,n.total-1)
        return jumpTo(target)
    }
    function seek(relative) {
        if(!active||!panel)return
        const n=getNativeController()
        if(!n)return
        const first=panel.menu==='auto'?1:0
        jumpTo(Math.max(first,Math.round(clamp(relative,0,1)*(n.total-1))))
    }
    function relativeAt(e) {
        const r=safeRect(ui?.rail)
        if(!r)return 0
        const n=getNativeController()
        const thumbHeight=n ? nativeMetrics(lastState||{rowHeight:72},r.height,n).thumbHeight :
            lastState?.metrics.thumbHeight||30
        return clamp((e.clientY-r.top-thumbHeight*.5)/Math.max(1,r.height-thumbHeight),0,1)
    }
    function pointerDown(e) {
        if(!panel)return
        stopHold()
        e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.()
        activate();dragging=true;ui.rail.setPointerCapture?.(e.pointerId)
        seek(relativeAt(e))
    }
    function pointerMove(e) {
        if(!dragging || !active)return
        e.preventDefault();e.stopPropagation()
        seek(relativeAt(e))
    }
    function pointerUp(e) {dragging=false;try{ui?.rail.releasePointerCapture?.(e.pointerId)}catch{}}
    function stopHold() {
        if(holdTimer!==null){clearTimeout(holdTimer);holdTimer=null}
        if(holdInterval!==null){clearInterval(holdInterval);holdInterval=null}
        if(holdContent?.style){
            if(typeof holdContent.style.removeProperty==='function') {
                holdContent.style.removeProperty('transition')
                if(holdPreviousTransition)holdContent.style.transition=holdPreviousTransition
            } else holdContent.style.transition=holdPreviousTransition||''
        }
        holdContent=null;holdPreviousTransition=null;holdKey=null
        holdPendingTarget=null;holdPendingAt=0
    }
    // A tap performs one native page jump. A hold runs one uninterrupted
    // page scheduler, even when React commits the native index asynchronously.
    // A slightly overlapping visual transition can reduce stop/start motion;
    // it is not a replacement for YouTube's native virtual-list renderer.
    function beginHold(k, direction) {
        stopHold()
        holdKey=k
        holdTimer=setTimeout(()=>{
            holdTimer=null
            if(!active || !panel || holdKey!==k)return
            function easeContent() {
                const el=panel?.list?.querySelector(':scope > div.NUDen') ||
                    panel?.list?.firstElementChild
                if(!el?.style)return
                if(el!==holdContent){
                    if(holdContent?.style){
                        if(holdContent.style.removeProperty)
                            holdContent.style.removeProperty('transition')
                        if(holdPreviousTransition)
                            holdContent.style.transition=holdPreviousTransition
                    }
                    holdContent=el
                    holdPreviousTransition=el.style.transition||''
                }
                if(el.style.setProperty)
                    el.style.setProperty('transition',`transform ${HOLD_EASE_MS}ms linear`,'important')
                else el.style.transition=`transform ${HOLD_EASE_MS}ms linear`
            }
            easeContent()
            // The first repeated page happens immediately after the hold
            // threshold; subsequent repeats advance one visible page each.
            const advance=()=>{
                if(!active || !panel || holdKey!==k || !enabled()) {stopHold();return}
                easeContent()
                const n=getNativeController()
                if(!n){stopHold();return}
                // YouTube may commit selectedIndex asynchronously after ga().
                // Do NOT interpret an unchanged synchronous read as a failed
                // page jump: that incorrectly cancels the hold and causes a
                // fresh 180ms delay on the next keyboard-repeat event.
                if(holdPendingTarget!==null && n.index!==holdPendingTarget) {
                    // Wait for the previous native selection to commit.
                    // If YouTube rejects that target, rebase to the actual
                    // index rather than issuing duplicate jumps indefinitely.
                    if(Date.now()-holdPendingAt<450) return
                    holdPendingTarget=null
                }
                const rowPitch=lastState?.rowHeight||94.5
                const first=panel.menu==='auto'?1:0
                const target=clamp(nativePageTarget(n.index,n.total,panel.rect.height,
                    direction,rowPitch),first,n.total-1)
                if(target===n.index) {stopHold();return} // genuine end of list
                if(jumpTo(target) && holdKey===k && active) {
                    holdPendingTarget=target
                    holdPendingAt=Date.now()
                }
                easeContent()
            }
            advance()
            if(holdKey===k)holdInterval=setInterval(advance,HOLD_PAGE_MS)
        },HOLD_DELAY_MS)
    }
    function key(e) {
        if(!panel || !enabled() || e.ctrlKey || e.altKey || e.metaKey)return
        const k=e.key
        if(!active) {
            if(k==='ArrowRight' && nativeFocused())activate()
            else return
        } else if(k==='ArrowLeft'||k==='Escape'||k==='Backspace')moveBack()
        else if(k==='ArrowUp'||k==='PageUp'||k==='ArrowDown'||k==='PageDown') {
            const direction=(k==='ArrowUp'||k==='PageUp')?'up':'down'
            // One short press = one native page jump. Holding repeats full
            // native page jumps quickly; native key repeat is swallowed.
            if(!e.repeat && holdKey!==k) {
                page(direction)
                beginHold(k,direction)
            } else if(e.repeat && holdKey!==k) {
                beginHold(k,direction)
            }
        }
        else if(k==='Home'){stopHold();seek(0)}
        else if(k==='End'){stopHold();seek(1)}
        else if(k==='ArrowRight'){}
        else return
        lastBlockKeyUp=k
        e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.()
    }
    function keyup(e) {
        if(e.key===holdKey)stopHold()
        // In particular, swallow Left release after deactivation. Otherwise
        // native Leanback may act on a key-up that our key-down intercepted.
        if(!panel)return
        if(e.key===lastBlockKeyUp || (active &&
            ['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','PageUp','PageDown',
                'Home','End','Escape','Backspace'].includes(e.key))) {
            if(e.key===lastBlockKeyUp)lastBlockKeyUp=null
            e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.()
        }
    }
    function interval() {
        // Small, narrowly scoped 200 ms refresh; no global DOM text-node walk.
        refresh()
    }
    function bindUI(){
        if(!ui)return
        ui.rail.addEventListener('pointerdown',pointerDown,true)
        ui.rail.addEventListener('pointermove',pointerMove,true)
        ui.rail.addEventListener('pointerup',pointerUp,true)
        ui.rail.addEventListener('pointercancel',pointerUp,true)
        ui.rail.addEventListener('wheel',e=>{
            e.preventDefault();e.stopPropagation();activate();page(e.deltaY<0?'up':'down')
        },{passive:false})
    }
    const timer=setInterval(()=>{
        const before=ui
        interval()
        if(ui && before!==ui)bindUI()
    },PROBE_MS)
    win.addEventListener('keydown',key,true)
    win.addEventListener('keyup',keyup,true)
    win.addEventListener('resize',refresh)
    win.addEventListener('hashchange',hide)
    interval()
    if(ui)bindUI()
    const instance={refresh,dispose:()=>{disposed=true;clearInterval(timer);hide();
        win.removeEventListener('keydown',key,true);win.removeEventListener('keyup',keyup,true);
        win.removeEventListener('resize',refresh);win.removeEventListener('hashchange',hide);
        doc.getElementById?.(STYLE_ID)?.remove?.();
        ui?.rail.remove()}}
    return instance
}
module.exports=()=>install()
module.exports.install=install
module.exports.findNativeCaptionList=findNativeCaptionList
module.exports.virtualState=virtualState
