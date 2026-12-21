const electron = require('electron')
const path = require('path')
const fs = require('fs')

let userscriptsDir = null;

function isYouTubeTvSender(event) {
    const url = event.senderFrame?.url || event.sender?.getURL?.() || ''
    return /^https:\/\/www\.youtube\.com\/tv(?:[?#]|$)/.test(url);
}

function getUserscripts() {
    const scripts = []

    if (!userscriptsDir || !fs.existsSync(userscriptsDir)) {
        return scripts;
    }

    const files = fs.readdirSync(userscriptsDir)
        .filter((file) => !file.startsWith('.') && file.endsWith('.js'))
        .sort((a, b) => a.localeCompare(b))

    for (const file of files) {
        const filePath = path.join(userscriptsDir, file)
        try {
            if (!fs.statSync(filePath).isFile()) continue;
            const code = fs.readFileSync(filePath, 'utf-8')
            scripts.push({ filename: file, filePath, code })
        } catch (err) {
            console.error(`Failed to read userscript ${file}:`, err)
        }
    }

    return scripts;
}

function setup(options = {}) {
    userscriptsDir = path.join(options.userData, 'userscripts')

    if (!fs.existsSync(userscriptsDir)) {
        fs.mkdirSync(userscriptsDir, { recursive: true })
    }

    electron.ipcMain.on('get-userscripts-sync', (event) => {
        event.returnValue = isYouTubeTvSender(event) ? getUserscripts() : []
    })

    electron.ipcMain.handle('get-userscripts', (event) => {
        return isYouTubeTvSender(event) ? getUserscripts().map(({ filename }) => ({ filename })) : []
    })

    electron.ipcMain.handle('open-userscripts-folder', () => {
        electron.shell.openPath(userscriptsDir)
    })
}

module.exports = {
    setup
}
