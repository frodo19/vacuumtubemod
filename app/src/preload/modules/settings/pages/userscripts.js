const { ipcRenderer } = require('electron')
const configManager = require('../../../config')

async function getScripts() {
    try {
        return await ipcRenderer.invoke('get-userscripts');
    } catch (err) {
        console.error('[Settings Overlay] Failed to load userscripts:', err)
        return null;
    }
}

module.exports = {
    id: 'userscripts',

    title: (locale) => locale.userscripts.manage_link,
    description: (locale) => locale.userscripts.description,

    rows: async (config, locale) => {
        const scripts = await getScripts()

        return [
            scripts === null && { type: 'notice', tone: 'warning', text: locale.userscripts.failed_to_load },
            scripts?.length === 0 && { type: 'notice', text: locale.userscripts.warn_empty },

            ...(scripts || []).map(({ filename }) => ({
                type: 'toggle',
                id: `userscript-${filename}`,
                title: filename,
                dependsOn: 'userscripts',
                get: (config) => !(config.disabled_userscripts || []).includes(filename),
                set: (on, config) => {
                    const disabled = (config.disabled_userscripts || []).filter((f) => f !== filename)
                    configManager.set({ disabled_userscripts: on ? disabled : [ ...disabled, filename ] })
                }
            })),

            { type: 'button', title: locale.userscripts.reload, run: () => ipcRenderer.invoke('reload') },
            { type: 'button', title: locale.userscripts.open_folder, run: () => ipcRenderer.invoke('open-userscripts-folder') }
        ];
    }
}
