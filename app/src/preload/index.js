if (location.host === 'www.youtube.com' && location.pathname === '/tv') {
    const xhrModifiers = require('./util/xhrModifiers')
    xhrModifiers.block() //it makes an xhr request pretty fast as soon as it loads, so fast that some modules don't have time to modify it...
    try {
    // Custom layer is initialised before YouTube can send its first XHR.
    try { require('./custom/instant-guide-timers').install() } catch (err) { console.error('[VT Guide] Optional acceleration unavailable', err) }
    try { require('./custom/startup')() } catch (err) { console.error('[VT Custom] Early routing failed', err) }

    const fs = require('fs')
    const path = require('path')

    let modulesPath = path.join(__dirname, 'modules')
    let moduleFiles = fs.readdirSync(modulesPath, { withFileTypes: true })

    let modules = []
    for (let file of moduleFiles) {
        let modulePath;
        if (file.isDirectory()) {
            modulePath = path.join(modulesPath, file.name + '/index.js')
        } else if (file.name.endsWith('.js')) {
            modulePath = path.join(modulesPath, file.name)
        } else {
            continue;
        }

        try {
            modules.push(require(modulePath))
        } catch (err) {
            console.error('[VT Startup] Module require failed:', file.name, err)
        }
    }

    for (let module of modules) {
        try {
            module()
        } catch (err) {
            console.error('a module experienced failure while loading', err)
        }
    }

    // After sidebar filtering, align the first guide selection with the startup feed.
    try { require('./custom/startup').installGuideHook() } catch (err) { console.error('[VT Custom] Guide selection sync failed', err) }

    } catch (error) {
        console.error('[VT Startup] Preload initialisation interrupted:', error)
    } finally {
        // never leave YouTube TV XHR blocked if something above throws
        xhrModifiers.unblock()
    }
}