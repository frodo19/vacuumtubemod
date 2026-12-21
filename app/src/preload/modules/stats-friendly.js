// Adds readable "Video" and "Audio" rows to the native Stats for nerds panel, derived from the
// Codecs / Current-Optimal-Res / Color rows. The original rows stay untouched.
'use strict'
const fs = require('fs')
const localeProvider = require('../util/localeProvider')
const TAG = 'data-vt-stat'

const AUDIO = { // itag -> [channels, kbps|null]
    140: ['2.0', 128], 141: ['2.0', 256], 139: ['2.0', 48], 250: ['2.0', null], 251: ['2.0', null], 249: ['2.0', null],
    256: ['5.1', 192], 258: ['5.1', 384], 327: ['5.1', 256], 328: ['5.1', 384], 380: ['5.1', 384], 325: ['5.1', 384],
    338: ['4.0', null]
}
const ACODEC = { 'ec-3': 'E-AC-3', 'ac-3': 'AC-3', 'opus': 'Opus', 'dtse': 'DTS Express', 'vorbis': 'Vorbis' }

function rows() { return Array.from(document.querySelectorAll('.html5-video-info-panel-content > div')) }
function rowValue(label) {
    const r = rows().find((x) => x.style.display !== 'none' && (x.firstElementChild?.textContent || '').trim() === label)
    return r ? { row: r, text: (r.querySelector(':scope > span')?.textContent || '').trim() } : null
}

function videoText(codecs, res, color) {
    const v = (codecs.split(' / ')[0] || '').trim()
    const m = v.match(/^([a-z0-9]+)(?:\.([0-9a-z.]+))?/i)
    if (!m) return ''
    const base = m[1].toLowerCase(), rest = (m[2] || '').split('.')
    let name = base, depth = 8
    if (base === 'av01') { name = 'AV1'; depth = parseInt(rest[2], 10) || 8 }
    else if (base === 'vp09') { name = 'VP9'; depth = parseInt(rest[2], 10) || 8 }
    else if (base === 'vp9') { name = 'VP9' }
    else if (base === 'avc1') { name = 'H.264' }
    else if (base === 'hev1' || base === 'hvc1') { name = 'HEVC' }
    const hm = (res || '').match(/(\d+)x(\d+)(?:@(\d+))?/)
    let size = ''
    if (hm) {
        const h = parseInt(hm[2], 10)
        size = h >= 4320 ? '8K' : h >= 2160 ? '4K' : `${h}p`
        if (hm[3]) size += ` ${hm[3]} fps`
    }
    const c = (color || '').toLowerCase()
    const range = c.includes('smpte2084') ? 'HDR10' : c.includes('arib-std-b67') ? 'HLG' : 'SDR'
    return [name, size, `${range} ${depth} bit`].filter(Boolean).join(' · ')
}

function audioText(codecs) {
    const a = (codecs.split(' / ')[1] || '').trim()
    if (!a) return ''
    const m = a.match(/^([^\s(]+)(?:\s*\((\d+)\))?/)
    if (!m) return ''
    const raw = m[1].toLowerCase(), itag = parseInt(m[2], 10)
    let name = ACODEC[raw] || (raw.startsWith('mp4a') ? (raw.endsWith('.5') ? 'HE-AAC' : 'AAC') : raw)
    const info = AUDIO[itag]
    const parts = [name]
    if (info) { parts.push(info[0]); if (info[1]) parts.push(`${info[1]} kbps`) }
    return parts.join(' · ')
}

function put(kind, label, text, codecsRow) {
    let el = document.querySelector(`[${TAG}="${kind}"]`)
    if (el && el.parentElement !== codecsRow.parentElement) { el.remove(); el = null }
    if (!el) {
        el = codecsRow.cloneNode(true)
        el.setAttribute(TAG, kind)
        el.style.display = ''
        codecsRow.parentElement.insertBefore(el, codecsRow)
    }
    const lab = el.firstElementChild
    if (lab && lab.textContent !== label) lab.textContent = label
    const span = el.querySelector(':scope > span')
    if (span) { const t = ' ' + text; if (span.textContent !== t) span.textContent = t }
}

function pad(n) { return String(n).padStart(2, '0') }
function shortDate(text) { // "Sun Nov 29 2026 11:41:05 GMT+0000 (Coordinated Universal Time)" -> "2026-11-29 / 12:41:05" (local time)
    const t = Date.parse((text || '').replace(/\s*\(.*\)\s*$/, ''))
    if (!Number.isFinite(t)) return ''
    const d = new Date(t)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} / ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function ensureStyle() {
    if (document.getElementById('vt-stat-style')) return
    const st = document.createElement('style')
    st.id = 'vt-stat-style'
    st.textContent = '.html5-video-info-panel-content > div[data-vt-hide] { display: none !important; }'
    ;(document.head || document.documentElement).appendChild(st)
}

function update() {
    const panel = document.querySelector('.html5-video-info-panel-content')
    if (!panel) return
    const codecs = rowValue('Codecs')
    if (!codecs || !codecs.text) return
    const res = rowValue('Current / Optimal Res')?.text || ''
    const color = rowValue('Color')?.text || ''
    const v = videoText(codecs.text, res, color)
    const a = audioText(codecs.text)
    ensureStyle()
    const dateRow = rowValue('Date')
    if (dateRow && !dateRow.row.hasAttribute(TAG)) {
        const sd = shortDate(dateRow.text)
        if (sd) {
            dateRow.row.setAttribute('data-vt-hide', '1')
            let el = document.querySelector(`[${TAG}="date"]`)
            if (el && el.parentElement !== dateRow.row.parentElement) { el.remove(); el = null }
            if (!el) {
                el = dateRow.row.cloneNode(true)
                el.setAttribute(TAG, 'date')
                el.removeAttribute('data-vt-hide')
                el.style.display = ''
                dateRow.row.parentElement.insertBefore(el, dateRow.row.nextSibling)
            }
            const dl = el.firstElementChild
            const dlab = (() => { try { return localeProvider.getLocale()?.general?.stat_date } catch { return '' } })() || 'Date / Time'
            if (dl && dl.textContent !== dlab) dl.textContent = dlab
            const sp = el.querySelector(':scope > span')
            if (sp) { const t = ' ' + sd; if (sp.textContent !== t) sp.textContent = t }
        }
    }
    if (v) put('video', 'Video', v, codecs.row)
    if (a) put('audio', 'Audio', a, codecs.row)
}

// --- system load rows at the bottom of the panel: CPU, RAM, CPU temperature (a row without a value is not shown) ---
let lastCpu = null
function cpuPercent() {
    const f = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number)
    const idle = f[3] + (f[4] || 0), total = f.reduce((a, b) => a + b, 0)
    const prev = lastCpu
    lastCpu = { idle, total }
    if (!prev || total <= prev.total) return null
    return Math.round((1 - (idle - prev.idle) / (total - prev.total)) * 100)
}
function ramText() {
    const m = {}
    for (const l of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) { const x = /^(\w+):\s+(\d+)/.exec(l); if (x) m[x[1]] = Number(x[2]) }
    if (!m.MemTotal || m.MemAvailable === undefined) return ''
    const used = m.MemTotal - m.MemAvailable
    const gb = (kb) => (kb / 1048576).toFixed(1)
    return `${gb(used)} / ${gb(m.MemTotal)} GB (${Math.round((used / m.MemTotal) * 100)}%)`
}
function readNum(file) { try { const v = Number(fs.readFileSync(file, 'utf8').trim()); return Number.isFinite(v) ? v : null } catch { return null } }
function readStr(file) { try { return fs.readFileSync(file, 'utf8').trim() } catch { return '' } }
function cpuTemp() {
    const ok = (mc) => mc !== null && mc > 0 && mc < 150000 ? mc : null
    // hwmon chips of the CPU
    try {
        for (const d of fs.readdirSync('/sys/class/hwmon')) {
            const base = '/sys/class/hwmon/' + d
            if (!/^(coretemp|k10temp|zenpower|cpu_thermal|cpu-thermal|soc_thermal)/.test(readStr(base + '/name'))) continue
            let best = null
            for (const f of fs.readdirSync(base).filter((n) => /^temp\d+_input$/.test(n))) {
                const label = readStr(base + '/' + f.replace('_input', '_label'))
                const v = ok(readNum(base + '/' + f))
                if (v === null) continue
                if (/package|tctl|tdie/i.test(label)) return v / 1000
                if (best === null) best = v
            }
            if (best !== null) return best / 1000
        }
    } catch {}
    // thermal zones
    try {
        let any = null
        for (const d of fs.readdirSync('/sys/class/thermal').filter((n) => /^thermal_zone\d+$/.test(n))) {
            const base = '/sys/class/thermal/' + d
            const v = ok(readNum(base + '/temp'))
            if (v === null) continue
            if (/pkg_temp|cpu|soc|k10temp|coretemp/i.test(readStr(base + '/type'))) return v / 1000
            if (any === null) any = v
        }
        if (any !== null) return any / 1000
    } catch {}
    return null
}
function sysRow(kind, label, text, template) {
    let el = document.querySelector(`[${TAG}="${kind}"]`)
    if (!text) { el?.remove(); return }
    if (el && el.parentElement !== template.parentElement) { el.remove(); el = null }
    if (!el) {
        el = template.cloneNode(true)
        el.setAttribute(TAG, kind)
        el.removeAttribute('data-vt-hide')
        el.style.display = ''
        template.parentElement.appendChild(el)
    }
    const lab = el.firstElementChild
    if (lab && lab.textContent !== label) lab.textContent = label
    const span = el.querySelector(':scope > span')
    if (span) { const t = ' ' + text; if (span.textContent !== t) span.textContent = t }
}
// The three graphs (Connection Speed, Network Activity, Buffer Health) are drawn wider: the canvas and the boxes
// around it that have its width get 1.55x. YouTube redraws the canvas content itself, only the size is ours.
const GRAPH_FACTOR = 1.55
function widenGraphs() {
    for (const c of document.querySelectorAll('.html5-video-info-panel-content canvas')) {
        if (!c.dataset.vtW0) {
            const w = c.offsetWidth
            if (!w || w < 20) continue
            c.dataset.vtW0 = String(w)
        }
        const w0 = Number(c.dataset.vtW0), w1 = Math.round(w0 * GRAPH_FACTOR) + 'px'
        c.style.setProperty('width', w1, 'important')
        let el = c.parentElement
        for (let i = 0; i < 3 && el && el.tagName === 'DIV' && !el.matches('.html5-video-info-panel-content'); i++) {
            if (!el.hasAttribute('data-vt-g')) {
                if (Math.abs(el.offsetWidth - w0) > 8) break
                el.setAttribute('data-vt-g', '1')
            }
            el.style.setProperty('width', w1, 'important')
            el = el.parentElement
        }
    }
}
function updateSys() {
    const panel = document.querySelector('.html5-video-info-panel-content')
    const codecs = panel && rowValue('Codecs')
    if (!codecs) { lastCpu = null; return }
    let cpu = null, ram = '', temp = null
    try { cpu = cpuPercent() } catch {}
    try { ram = ramText() } catch {}
    try { temp = cpuTemp() } catch {}
    const g = (() => { try { return localeProvider.getLocale()?.general } catch { return null } })() || {}
    sysRow('cpu', g.stat_cpu || 'CPU Usage', cpu === null ? '' : `${cpu}%`, codecs.row)
    sysRow('ram', g.stat_ram || 'RAM Usage', ram, codecs.row)
    sysRow('temp', g.stat_temp || 'CPU Temperature', temp === null ? '' : `${Math.round(temp)} °C`, codecs.row)
    // keep the order CPU, RAM, temperature at the bottom (a row that appears later is moved into place)
    for (const kind of ['cpu', 'ram', 'temp']) {
        const el = document.querySelector(`[${TAG}="${kind}"]`)
        if (el && el !== el.parentElement.lastElementChild) el.parentElement.appendChild(el)
    }
}

module.exports = function install() {
    setInterval(() => { try { update() } catch {} }, 600)
    setInterval(() => { try { updateSys() } catch {} }, 1500)
    setInterval(() => { try { widenGraphs() } catch {} }, 600)
}
