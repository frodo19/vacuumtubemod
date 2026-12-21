//custom JavaScript userscripts (loaded synchronously at document-start)

const vm = require('vm')
const { ipcRenderer } = require('electron')
const configManager = require('../config')

module.exports = () => {
    const config = configManager.get()
    if (!config.userscripts) {
        console.log('[Userscripts] Disabled in config')
        return;
    }

    const disabled = new Set(config.disabled_userscripts || [])
    let scripts = []
    try {
        scripts = ipcRenderer.sendSync('get-userscripts-sync') || []
    } catch (err) {
        console.error('[Userscripts] Failed to fetch userscripts:', err)
        return;
    }

    let loaded = 0;
    for (const { filename, filePath, code } of scripts) {
        if (disabled.has(filename)) {
            console.log(`[Userscripts] Skipping disabled: ${filename}`)
            continue;
        }

        try {
            vm.runInThisContext(code, { filename: filePath || filename })
            loaded++;
            console.log(`[Userscripts] Executed: ${filename}`)
        } catch (err) {
            console.error(`[Userscripts] Failed to execute ${filename}:`, err)
        }
    }

    console.log(`[Userscripts] Executed ${loaded} of ${scripts.length} scripts`)
}
