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
// eslint-disable-next-line no-constant-condition
if (process.contextIsolated || true) {
    try {
        contextBridge.exposeInMainWorld('electron', electronAPI)
        contextBridge.exposeInMainWorld('api', api)
        contextBridge.exposeInMainWorld('electronAPI', {
            onStartTimer: (callback) =>
                ipcRenderer.on('startTimer', (_event, value) => callback(value)),
            onStopTimer: (callback) =>
                ipcRenderer.on('stopTimer', (_event, value) => callback(value)),
            onStartBreak: (callback) =>
                ipcRenderer.on('startBreak', (_event, value) => callback(value)),
            onResumeAfterBreak: (callback) =>
                ipcRenderer.on('resumeAfterBreak', (_event, value) => callback(value)),
            showMiniWindow: () => ipcRenderer.send('showMiniWindow'),
            hideMiniWindow: () => ipcRenderer.send('hideMiniWindow'),
            showMainWindow: () => ipcRenderer.send('showMainWindow'),
            installUpdate: () => ipcRenderer.send('installUpdate'),
            onUpdateAvailable: (callback) => {
                const listener = () => callback()
                ipcRenderer.on('updateAvailable', listener)
                return () => ipcRenderer.removeListener('updateAvailable', listener)
            },
            onUpdateDownloaded: (callback) => {
                const listener = (_event, update) => callback(update)
                ipcRenderer.on('updateDownloaded', listener)
                return () => ipcRenderer.removeListener('updateDownloaded', listener)
            },
            updateAutoInstallUpdates: (enabled: boolean) =>
                ipcRenderer.invoke('updateAutoInstallUpdates', enabled),
            listReleases: () => ipcRenderer.invoke('listReleases'),
            cleanupOldActivity: () => ipcRenderer.invoke('cleanupOldActivity'),
            downloadVersion: (tag: string) => ipcRenderer.invoke('downloadVersion', tag),
            updateNow: () => ipcRenderer.invoke('updateNow'),
            onUpdateNotAvailable: (callback) => {
                const listener = () => callback()
                ipcRenderer.on('updateNotAvailable', listener)
                return () => ipcRenderer.removeListener('updateNotAvailable', listener)
            },
            onAutoUpdaterError: (callback) => {
                const listener = (_event, value) => callback(value)
                ipcRenderer.on('updateError', listener)
                return () => ipcRenderer.removeListener('updateError', listener)
            },
            updateTrayState: (timeEntry: string, showTimer: boolean) =>
                ipcRenderer.send('updateTrayState', timeEntry, showTimer),
            updateAutoUpdater: () => ipcRenderer.send('updateAutoUpdater'),
            getUpdateSupport: () => ipcRenderer.invoke('getUpdateSupport'),
            // The GitHub release check for a build whose updater is off: the manual
            // button, the answer the startup check already got, and the download link.
            checkForNewRelease: () => ipcRenderer.invoke('checkForNewRelease'),
            getReleaseCheckResult: () => ipcRenderer.invoke('getReleaseCheckResult'),
            // The download itself is a plain <a> in the page: mainWindow's
            // setWindowOpenHandler already hands every link to the system browser.
            onUpdateAvailableFromGitHub: (callback) => {
                const listener = (_event, info) => callback(info)
                ipcRenderer.on('updateAvailableFromGitHub', listener)
                return () => ipcRenderer.removeListener('updateAvailableFromGitHub', listener)
            },
            updateUpdateChannel: (channel: 'stable' | 'beta') =>
                ipcRenderer.invoke('updateUpdateChannel', channel),
            updateIdleThreshold: (thresholdMinutes: number) =>
                ipcRenderer.send('updateIdleThreshold', thresholdMinutes),
            updateIdleDetectionEnabled: (enabled: boolean) =>
                ipcRenderer.send('updateIdleDetectionEnabled', enabled),
            updateActivityTrackingEnabled: (enabled: boolean) =>
                ipcRenderer.invoke('updateActivityTrackingEnabled', enabled),
            timerStateChanged: (running: boolean) => ipcRenderer.send('timerStateChanged', running),
            getWindowActivityStats: (startDate: string, endDate: string) =>
                ipcRenderer.invoke('getWindowActivityStats', startDate, endDate),
            getWindowActivityHistory: (startDate: string, endDate: string) =>
                ipcRenderer.invoke('getWindowActivityHistory', startDate, endDate),
            getWindowActivityTimeline: (startDate: string, endDate: string) =>
                ipcRenderer.invoke('getWindowActivityTimeline', startDate, endDate),
            getAppIcon: (appName: string) => ipcRenderer.invoke('getAppIcon', appName),
            getIcons: (names: string[]) => ipcRenderer.invoke('getIcons', names),
            clearIconCache: () => ipcRenderer.invoke('clearIconCache'),
            onAppIconsChanged: (callback) => {
                const listener = (_event, appNames) => callback(appNames)
                ipcRenderer.on('appIconsChanged', listener)
                return () => ipcRenderer.removeListener('appIconsChanged', listener)
            },
            onIdleDialogResponse: (callback) => {
                const listener = (_event, value) => callback(value)
                ipcRenderer.on('idleDialogResponse', listener)
                // Return cleanup function to remove the listener
                return () => ipcRenderer.removeListener('idleDialogResponse', listener)
            },
            getActivityTrackingSupport: () => ipcRenderer.invoke('getActivityTrackingSupport'),
            isFlatpak: Boolean(process.env.FLATPAK_ID),
            /* Base URL of this app's own API. Read from the window's command line,
               so it is there before the renderer runs a single line. */
            localApiEndpoint,
            getLocalApiEndpoint: () => ipcRenderer.invoke('getLocalApiEndpoint'),
            getSettings: () => ipcRenderer.invoke('getSettings'),
            updateSettings: (settings) => ipcRenderer.invoke('updateSettings', settings),
            checkScreenRecordingPermission: () =>
                ipcRenderer.invoke('checkScreenRecordingPermission'),
            requestScreenRecordingPermission: () =>
                ipcRenderer.invoke('requestScreenRecordingPermission'),
            deleteAllWindowActivities: () => ipcRenderer.invoke('deleteAllWindowActivities'),
            deleteAllActivityPeriods: () => ipcRenderer.invoke('deleteAllActivityPeriods'),
            deleteWindowActivitiesInRange: (startDate: string, endDate: string) =>
                ipcRenderer.invoke('deleteWindowActivitiesInRange', startDate, endDate),
            deleteActivityPeriodsInRange: (startDate: string, endDate: string) =>
                ipcRenderer.invoke('deleteActivityPeriodsInRange', startDate, endDate),
            setTitleBarOverlay: (theme: 'dark' | 'light') =>
                ipcRenderer.send('setTitleBarOverlay', theme),
            getAppVersion: () => ipcRenderer.invoke('getAppVersion'),
            getActivityRules: () => ipcRenderer.invoke('getActivityRules'),
            createActivityRule: (rule) => ipcRenderer.invoke('createActivityRule', rule),
            updateActivityRule: (id: number, rule) =>
                ipcRenderer.invoke('updateActivityRule', id, rule),
            deleteActivityRule: (id: number) => ipcRenderer.invoke('deleteActivityRule', id),
            previewActivityRule: (rule, start: string, end: string) =>
                ipcRenderer.invoke('previewActivityRule', rule, start, end),
            getRuleSuggestions: (request) => ipcRenderer.invoke('getRuleSuggestions', request),
            dismissRuleSuggestion: (suggestion) =>
                ipcRenderer.invoke('dismissRuleSuggestion', suggestion),
            getXWinExtensionStatus: () => ipcRenderer.invoke('getXWinExtensionStatus'),
            installXWinExtension: () => ipcRenderer.invoke('installXWinExtension'),
            enableXWinExtension: () => ipcRenderer.invoke('enableXWinExtension'),
            getAuthStatus: () => ipcRenderer.invoke('getAuthStatus'),
            startLogin: () => ipcRenderer.invoke('startLogin'),
            getOauthClientIdHint: () => ipcRenderer.invoke('getOauthClientIdHint'),
            saveOauthCredentials: (credentials: { clientId: string; clientSecret: string }) =>
                ipcRenderer.invoke('saveOauthCredentials', credentials),
            verifyOtpCode: (code: string) => ipcRenderer.invoke('verifyOtpCode', code),
            getTotpEnrollment: () => ipcRenderer.invoke('getTotpEnrollment'),
            signOut: () => ipcRenderer.invoke('signOut'),
            resetTotp2FA: () => ipcRenderer.invoke('resetTotp2FA'),
            onSessionExpired: (callback) =>
                ipcRenderer.on('oauth:session-expired', () => callback()),
            onSessionChanged: (callback) => {
                const listener = (_event, payload) => callback(payload)
                ipcRenderer.on('oauth:session-changed', listener)
                return () => ipcRenderer.removeListener('oauth:session-changed', listener)
            },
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
