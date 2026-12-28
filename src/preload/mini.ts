import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// The main process starts an HTTP API on 127.0.0.1 before opening any window and
// passes its base URL here, so the renderer knows where to call from the first line.
// Spell of LOCAL_API_ARGUMENT in src/main/mainWindow.ts
const localApiEndpoint =
    process.argv.find((arg) => arg.startsWith('--rwd-api='))?.slice('--rwd-api='.length) ?? null

// Custom APIs for renderer
const api = {}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
    try {
        contextBridge.exposeInMainWorld('electron', electronAPI)
        contextBridge.exposeInMainWorld('api', api)
        contextBridge.exposeInMainWorld('electronAPI', {
            startTimer: () => ipcRenderer.send('startTimer'),
            stopTimer: () => ipcRenderer.send('stopTimer'),
            startBreak: () => ipcRenderer.send('startBreak'),
            resumeAfterBreak: () => ipcRenderer.send('resumeAfterBreak'),
            showMainWindow: () => ipcRenderer.send('showMainWindow'),
            getSettings: () => ipcRenderer.invoke('getSettings'),
            /* Base URL of this app's own API. Read from the window's command line,
               so it is there before the renderer runs a single line. */
            localApiEndpoint,
            getLocalApiEndpoint: () => ipcRenderer.invoke('getLocalApiEndpoint'),
        })
    } catch (error) {
        console.error(error)
    }
} else {
    // @ts-ignore (define in dts)
    window.electron = electronAPI
    // @ts-ignore (define in dts)
    window.api = api
}
