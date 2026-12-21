'use strict'
// Pure calculations for YouTube's transform-driven virtual caption list.
// scrollTop is *not* the scroll coordinate on this element.
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
function transformOffsetPx(style,rootFont=16) {
    const s=String(style||'')
    const v=s.match(/translateY\(\s*([-+\d.]+)(px|rem)\s*\)/i)
    if(v) return Math.max(0,-Number(v[1])*(v[2]==='rem'?rootFont:1))
    const m=s.match(/matrix\(\s*[-+\d.e]+\s*,\s*[-+\d.e]+\s*,\s*[-+\d.e]+\s*,\s*[-+\d.e]+\s*,\s*[-+\d.e]+\s*,\s*([-+\d.e]+)\s*\)/i)
    return m?Math.max(0,-Number(m[1])):0
}
function scrollbarMetrics({offsetPx=0,listHeight=600,rowHeight=60,totalItems=175,trackHeight=580}) {
    const fullHeight=Math.max(listHeight+1,Math.max(1,totalItems)*Math.max(rowHeight,1))
    const maxOffset=Math.max(1,fullHeight-listHeight)
    const ratio=clamp(offsetPx/maxOffset,0,1)
    const thumbHeight=Math.round(clamp(trackHeight*listHeight/fullHeight,30,Math.max(30,trackHeight*.34)))
    const travel=Math.max(0,trackHeight-thumbHeight)
    return {ratio,thumbHeight,travel,thumbTop:Math.round(ratio*travel),maxOffset,fullHeight}
}
// Match the number of *actual* rows in the viewport, not a fixed 72px guess.
// The real November trace has 84px cards separated by ~10.5px, giving a
// 94.5px pitch and 9 rows in an 840px list. An internal item may be a group
// header; count it in the native index, but never jump 12 in a 9-row list.
function nativePageTarget(current,total,viewport,direction,rowPitch=94.5) {
    if(direction!=='up' && direction!=='down')throw new RangeError('Invalid page direction')
    const count=Math.max(1,Math.floor(Number(total)||1))
    const actualPitch=(Number.isFinite(Number(rowPitch)) && Number(rowPitch)>=30 && Number(rowPitch)<=180)
        ? Number(rowPitch) : 94.5
    const size=Math.round(clamp((Number(viewport)||840)/actualPitch,1,15))
    const position=clamp(Math.round(Number(current)||0),0,count-1)
    return clamp(position+(direction==='down'?size:-size),0,count-1)
}
function isAutoTranslationHeading(text) {
    return /^auto[\s-]*translated\s+captions$/i.test(String(text||'').trim())
}
module.exports={clamp,transformOffsetPx,scrollbarMetrics,nativePageTarget,isAutoTranslationHeading}
