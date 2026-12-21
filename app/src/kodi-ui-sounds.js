// Original Kodi UI WAV files: resource.uisounds.kodi (not synthesized sounds).
// Uses an existing Kodi install if available, otherwise caches the official
// Kodi WAV files under VacuumTube's current (including portable) userData.
'use strict'
const fs = require('fs')
const path = require('path')
const https = require('https')

const NAMES = Object.freeze(['cursor.wav', 'click.wav', 'back.wav'])
const SOURCE = 'https://raw.githubusercontent.com/xbmc/xbmc/master/addons/resource.uisounds.kodi/resources/'
const MAX_WAV_BYTES = 512 * 1024

function isWav(data) {
    return Buffer.isBuffer(data) && data.length > 44 && data.length <= MAX_WAV_BYTES &&
        data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE'
}

function localPaths(filename) {
    const folders = [
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Kodi', 'addons', 'resource.uisounds.kodi', 'resources'),
        process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Kodi', 'addons', 'resource.uisounds.kodi', 'resources'),
        '/usr/share/kodi/addons/resource.uisounds.kodi/resources',
        '/usr/local/share/kodi/addons/resource.uisounds.kodi/resources'
    ]
    return folders.filter(Boolean).map(dir => path.join(dir, filename))
}

function readWav(file) {
    try {
        const bytes = fs.readFileSync(file)
        return isWav(bytes) ? bytes : null
    } catch (_) { return null }
}

function fetchWav(name) {
    if (!NAMES.includes(name)) return Promise.resolve(null)
    return new Promise(resolve => {
        const request = https.get(SOURCE + name, { timeout: 7500 }, response => {
            if (response.statusCode !== 200) { response.resume(); resolve(null); return }
            const chunks = []
            let size = 0
            response.on('data', chunk => {
                size += chunk.length
                if (size > MAX_WAV_BYTES) {
                    response.destroy()
                    resolve(null)
                } else chunks.push(chunk)
            })
            response.on('end', () => {
                const bytes = Buffer.concat(chunks)
                resolve(isWav(bytes) ? bytes : null)
            })
            response.on('error', () => resolve(null))
        })
        request.on('timeout', () => request.destroy())
        request.on('error', () => resolve(null))
    })
}

function createService(userData) {
    const cache = path.join(userData, 'kodi-ui-sounds')
    let inFlight = null
    async function load() {
        const pairs = await Promise.all(NAMES.map(async name => {
            for (const file of [...localPaths(name), path.join(cache, name)]) {
                const bytes = readWav(file)
                if (bytes) return [name.slice(0, -4), new Uint8Array(bytes)]
            }
            const bytes = await fetchWav(name)
            if (!bytes) return [name.slice(0, -4), null]
            try {
                fs.mkdirSync(cache, { recursive: true })
                fs.writeFileSync(path.join(cache, name), bytes)
            } catch (_) { /* sound works in-memory if cache is unwritable */ }
            return [name.slice(0, -4), new Uint8Array(bytes)]
        }))
        return Object.fromEntries(pairs)
    }
    return {
        load: () => {
            if (!inFlight) inFlight = load().finally(() => { inFlight = null })
            return inFlight
        }
    }
}

function setup({ipcMain, userData, allowed}) {
    const service = createService(userData)
    ipcMain.handle('vt-kodi-ui-sounds-get', event => {
        if (!allowed(event.sender)) return null
        return service.load()
    })
}

module.exports = { setup, createService, isWav, NAMES }
