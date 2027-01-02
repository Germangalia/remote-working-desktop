import {
    app,
    BrowserWindow,
    ipcMain,
    dialog,
    systemPreferences,
    desktopCapturer,
    nativeImage,
} from 'electron'
import { join } from 'path'

// Set the app name as early as possible so the macOS menu bar doesn't fall
// back to "Electron". In dev mode macOS still reads CFBundleName + the bundle
// icon from node_modules/electron/dist/Electron.app, so a dev-only bundle patch
// (Info.plist + icns, scripts/patch_dev_bundle.mjs) is what changes the
// on-screen menu-bar name and icon. The Dock running-app tile labels itself
// from the executable name (CFBundleExecutable = "Electron"), which we can't
// rename in dev without breaking the un-packaged detection, so we override the
// tile label explicitly via app.dock.setTitle below.
app.setName('Remote Working Desktop')

import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/linux_icon.png?asset'
import {
    initializeAutoUpdater,
    registerAutoUpdateListeners,
    disableInstallOnQuit,
    startUpdateCheckTimer,
    stopUpdateCheckTimer,
} from './autoUpdater'
import { initializeTray, registerTrayListeners } from './tray'
import { initializeMainWindow, registerMainWindowListeners, getMainWindow } from './mainWindow'
import { initializeMiniWindow, registerMiniWindowListeners } from './miniWindow'
import { registerSecondInstanceListener } from './secondInstance'
import { registerVueDevTools } from './devtools'
import { initializeIdleMonitor } from './idleMonitor'
import { runMigrations } from './db/migrate'
import { registerActivityPeriodListeners } from './activityPeriods'
import { registerSettingsListeners } from './settings'
import { registerActivityCleanup } from './activityCleanup'
import { initializeActivityTracker, stopActivityTracking } from './activityTracker'
import { registerWindowActivitiesHandlers } from './windowActivities'
import { registerAppIconHandlers } from './appIcons'
import { registerXWinExtensionHandlers } from './xWinExtension'
import { registerActivityRuleHandlers } from './rules'
import { getActivityTrackingSupport } from './activityTrackingSupport'
import { getReleasesUrl, getUpdatableReleaseStatusCached } from './updatableRelease'
import { registerReleaseCheckHandlers, runReleaseCheck } from './releaseCheck'
import { registerLocalApiIpcHandler, startLocalApiServer, stopLocalApiServer } from './localApi'
import { registerOauthIpcHandlers, armSessionExpiryTimer } from './oauth/ipc'
import { getAuthStatus } from './oauth/session'
import * as Sentry from '@sentry/electron/main'
import { stopIdleMonitoring } from './idleMonitor'

import { isE2ETesting, isFlatpak } from './env'

// Global error handlers to capture full error details
process.on('uncaughtException', (error) => {
    console.error('=== UNCAUGHT EXCEPTION ===')
    console.error('Error name:', error.name)
    console.error('Error message:', error.message)
    console.error('Error stack:', error.stack)
    console.error('Full error object:', JSON.stringify(error, Object.getOwnPropertyNames(error), 2))

    // Show error dialog (skip in E2E testing to avoid blocking)
    if (!isE2ETesting()) {
        dialog.showErrorBox(
            'A JavaScript error occurred in the main process',
            `${error.name}: ${error.message}\n\nStack:\n${error.stack}`
        )
    }
})

process.on('unhandledRejection', (reason, promise) => {
    console.error('=== UNHANDLED REJECTION ===')
    console.error('Promise:', promise)
    console.error('Reason:', reason)
    if (reason instanceof Error) {
        console.error('Error stack:', reason.stack)
    }
})

if (!isE2ETesting()) {
    const gotTheLock = app.requestSingleInstanceLock()
    if (!gotTheLock) {
        app.quit()
    }
}

// Flathub delivers updates for the Flatpak build, so electron-updater stays off.
// The periodic re-check is armed here too: the app is meant to stay open through
// working days, and a launch-only check would miss a release published mid-week.
if (!isFlatpak()) {
    initializeAutoUpdater()
    startUpdateCheckTimer()
}

// Sentry must be initialized before Electron's ready event.
// Crash reporting stays off entirely until you create your own Sentry project and set
// SENTRY_DSN — the upstream project's DSN is deliberately not shipped here.
function initializeSentry(): void {
    Sentry.init({
        dsn: process.env.SENTRY_DSN,
    })
}

if (!isE2ETesting() && process.env.SENTRY_DSN) {
    initializeSentry()
}

/* Set once the local API is up. Each window gets it as a command line argument,
   which is the only way the preload script knows the port before it runs. */
let localApiEndpoint: string | null = null

function createWindow(): void {
    // Create the browser window.
    const mainWindow = initializeMainWindow(icon, localApiEndpoint ?? undefined)
    registerMainWindowListeners(mainWindow)
    registerSecondInstanceListener(mainWindow)
    if (!isFlatpak()) {
        registerAutoUpdateListeners(mainWindow)
    }

    const miniWindow = initializeMiniWindow(icon, localApiEndpoint ?? undefined)
    registerMiniWindowListeners(miniWindow)

    const tray = initializeTray(mainWindow)
    registerTrayListeners(tray, mainWindow)

    // HMR for renderer base on electron-vite cli.
    // Load the remote URL for development or the local html file for production.
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
        mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
        miniWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/index-mini.html`)
    } else {
        mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
        miniWindow.loadFile(join(__dirname, '../renderer/index-mini.html'))
    }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
    // A second instance only quits; the running one gets 'second-instance'.
    if (!isE2ETesting() && !app.hasSingleInstanceLock()) return

    registerVueDevTools()

    // Set the user model id for Windows taskbar grouping.
    electronApp.setAppUserModelId('io.remoteworking.desktop')

    // In dev mode the Dock/minimize icon comes from the Electron bundle; override
    // it with our own so the Dock and window minimize show the app, not Electron.
    // There is no Electron API to rename the running-app Dock tile label — it
    // comes from the process/bundle name, which in dev is still "Electron".
    // Production ships the real "Remote Working Desktop" app bundle, so the
    // label is correct there. This whole block is dev-only.
    if (is.dev && process.platform === 'darwin' && app.dock) {
        app.dock.setIcon(nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')))
    }

    // Run database migrations first
    try {
        await runMigrations()
        console.log('Database migrations completed successfully')
    } catch (error) {
        console.error('Failed to run migrations:', error)

        // Skip dialog in E2E tests to avoid hanging the app
        if (isE2ETesting()) {
            console.warn('Migration failed in E2E, continuing anyway.')
        } else {
            // Show error dialog to user
            const { response } = await dialog.showMessageBox({
                type: 'error',
                title: 'Database Initialization Failed',
                message: 'The application database could not be initialized.',
                detail: 'This may be due to a corrupted database or insufficient permissions. Would you like to continue anyway? (Some features may not work correctly)',
                buttons: ['Quit Application', 'Continue Anyway'],
                defaultId: 0,
                cancelId: 0,
            })

            if (response === 0) {
                // User chose to quit
                app.quit()
                return
            }
            // If response === 1, continue but log warning
            console.warn('User chose to continue despite migration failure')
        }
    }

    // Default open or close DevTools by F12 in development
    // and ignore CommandOrControl + R in production.
    // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
    app.on('browser-window-created', (_, window) => {
        optimizer.watchWindowShortcuts(window)
    })

    // IPC test
    ipcMain.on('ping', () => console.log('pong'))

    // The renderer talks to this app's own HTTP API on 127.0.0.1. It is started
    // before any window opens, so each window can be handed the port.
    registerLocalApiIpcHandler()
    try {
        localApiEndpoint = await startLocalApiServer()
    } catch (error) {
        console.error('Failed to start the local API:', error)
    }

    // Register IPC handlers
    registerActivityPeriodListeners()
    registerSettingsListeners()
    registerActivityCleanup()
    registerWindowActivitiesHandlers()
    registerAppIconHandlers()
    registerXWinExtensionHandlers()
    registerActivityRuleHandlers()
    registerOauthIpcHandlers()
    registerReleaseCheckHandlers()

    // Activity tracking platform support check
    ipcMain.handle('getActivityTrackingSupport', () => getActivityTrackingSupport())

    // Whether electron-updater may run here, and why not when it may not. The
    // renderer hides the update controls from this: an unsigned macOS build cannot
    // update itself, so Settings points at the GitHub release instead.
    ipcMain.handle('getUpdateSupport', () => {
        const status = getUpdatableReleaseStatusCached(app)
        return {
            automaticUpdatesSupported: status.automaticUpdatesSupported,
            reason: status.reason,
            releasesUrl: status.automaticUpdatesSupported ? '' : getReleasesUrl(),
        }
    })

    ipcMain.handle('getAppVersion', () => app.getVersion())

    // Screen recording permission handlers
    ipcMain.handle('checkScreenRecordingPermission', async () => {
        if (process.platform === 'darwin') {
            const status = systemPreferences.getMediaAccessStatus('screen')
            return status === 'granted'
        }
        return true // Non-macOS platforms don't need this permission
    })

    ipcMain.handle('requestScreenRecordingPermission', async () => {
        if (process.platform === 'darwin') {
            try {
                // Invoke desktopCapturer to trigger the macOS permission prompt
                await desktopCapturer.getSources({
                    types: ['screen'],
                    thumbnailSize: { width: 1, height: 1 },
                })

                // Check the permission status after the prompt
                const status = systemPreferences.getMediaAccessStatus('screen')
                return status === 'granted'
            } catch (error) {
                console.error('Error requesting screen recording permission:', error)
                return false
            }
        }
        return true // Non-macOS platforms don't need this permission
    })

    createWindow()

    // Kick the 4-hour session clock so an already-expired session bounces the
    // window back to the sign-in screen right away, without the renderer polling.
    getAuthStatus()
        .then((status) => armSessionExpiryTimer(status.sessionExpiresAt))
        .catch((error) => console.error('Failed to arm session expiry timer:', error))

    // A newer published release, looked up on startup. This is the check that
    // still runs on a build whose updater is off — see releaseCheck.ts.
    void runReleaseCheck('startup')

    // handles shutdowns on windows and makes sure everything is stored
    // and shut down correctly via before-quit
    const mainWindow = getMainWindow()
    mainWindow?.on('query-session-end', (event) => {
        console.log('Windows session end query:', event.reasons)
        event.preventDefault()
        disableInstallOnQuit()
        app.quit()
    })
    mainWindow?.on('session-end', () => {
        console.log('Windows session ending')
        disableInstallOnQuit()
        app.quit()
    })

    await initializeIdleMonitor()
    await initializeActivityTracker()

    app.on('activate', function () {
        // On macOS it's common to re-create a window in the app when the
        // dock icon is clicked and there are no other windows open.
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

// Save active periods before quitting. Use app.quit() after the async save so
// Squirrel.Mac can finish updater handoff; app.exit(0) bypasses it.
let saveCompleted = false
let saveInProgress = false

app.on('before-quit', (event) => {
    // No new update check while the app is going down: a check landing here could
    // start a download right when Squirrel.Mac is handing the update over.
    stopUpdateCheckTimer()

    if (isE2ETesting()) {
        return
    }

    if (saveCompleted) {
        return
    }

    event.preventDefault()

    if (saveInProgress) {
        return
    }
    saveInProgress = true

    saveActivePeriodsBeforeQuit()
        .catch((error) => {
            console.error('Error saving active periods on quit:', error)
        })
        .finally(() => {
            saveCompleted = true
            // Let the prevented before-quit attempt unwind before resuming quit.
            setImmediate(() => app.quit())
        })
})

async function saveActivePeriodsBeforeQuit(): Promise<void> {
    console.log('App quitting - saving active periods...')

    const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Save operation timeout after 5 seconds')), 5000)
    })

    const savePromise = Promise.all([
        stopActivityTracking(),
        stopIdleMonitoring(),
        stopLocalApiServer(),
    ])

    await Promise.race([savePromise, timeoutPromise])

    console.log('Active periods saved successfully')
}

// In this file you can include the rest of your app"s specific main process
// code. You can also put them in separate files and require them here.
