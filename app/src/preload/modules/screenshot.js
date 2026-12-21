// Screenshot key: press the chosen remote/keyboard button while the app is focused to save a PNG of the
// window to <userData>/screenshots/. The key is set in the Remote Keymap Editor.
// Note: the video picture itself may be missing when it is rendered on a hardware overlay.
'use strict'
const { ipcRenderer } = require('electron')
const configManager = require('../config')

let toastEl = null
let toastTimer = null

function toast(text) {
    try {
        if (!toastEl) {
            toastEl = document.createElement('div')
            toastEl.style.cssText = 'position:fixed;left:50%;bottom:6%;transform:translateX(-50%);z-index:2147483647;background:rgba(0,0,0,.85);color:#fff;padding:.5em 1.2em;border-radius:.5em;font:600 28px Arial,sans-serif;pointer-events:none;max-width:80vw;text-align:center'
            ;(document.body || document.documentElement).appendChild(toastEl)
        }
        toastEl.textContent = text
        toastEl.style.display = 'block'
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { toastEl.style.display = 'none' }, 3500)
    } catch {}
}

async function take() {
    try {
        const r = await ipcRenderer.invoke('vt-screenshot')
        toast(r && r.ok ? 'Screenshot saved: ' + r.file : 'Screenshot failed')
    } catch { toast('Screenshot failed') }
}

//the screenshot key is set in the Remote Keymap Editor (action "Screenshot"); this module only takes the picture
function install() {}
module.exports = install
module.exports.toast = toast
module.exports.take = take
module.exports.takeDelayed = (ms = 4000) => { toast('Screenshot in ' + Math.round(ms / 1000) + ' s…'); setTimeout(take, ms) }
