import { ipcMain, app, autoUpdater as nativeAutoUpdater } from 'electron'
import type { AppUpdater } from 'electron-updater'
import electronUpdater from 'electron-updater'
import log from 'electron-log'
import { readFileSync } from 'fs'
import path from 'path'
import { isE2ETesting, isFlatpak } from './env'
import { getAppSettings, type UpdateChannel } from './settings'
import { getReleasesUrl, getUpdatableReleaseStatusCached } from './updatableRelease'

let updaterLifecycleLoggingRegistered = false
let channelSettingApplied: Promise<void> = Promise.resolve()
let readyUpdateAutoInstalls: boolean | null = null
// electron-updater resets its own once-only flag when a repeated
// quitAndInstall() is ignored, so a third call would start a second installer.
// Only the first request goes through until an updater error. Module-level so
// it also holds if createWindow() registers the listeners again.
let installRequested = false
// Set while a manual "Update now" run (check -> download -> install) is busy,
// so a second click can't start a parallel download.
let manualUpdateInFlight = false
// Periodic re-check handle. Cleared by stopUpdateCheckTimer().
let periodicCheckTimer: NodeJS.Timeout | null = null
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
// createWindow() runs more than once (macOS "activate" relaunches it after
// every window was closed), and each call registers the update IPC handlers
// and the updater event listeners. Registering a second ipcMain handler for
// the same channel crashes the app, so the ipc layer registers once; the
// updater events always send to the newest main window held in
// updateTargetWindow, which each call re-points.
let autoUpdateIpcRegistered = false
let updateTargetWindow: Electron.BrowserWindow | null = null

const GITHUB_OWNER = 'Germangalia'
const GITHUB_REPO = 'remote-working-desktop'

export interface ReleaseInfo {
    version: string
    tag: string
    prerelease: boolean
    publishedAt: string
}

/**
 * Reads a `channel:` key out of the update config on disk.
 *
 * Our configs have none: electron-builder publishes only the platform-default
 * files (latest.yml, latest-mac.yml, latest-linux.yml,
 * latest-linux-arm64.yml) to GitHub whatever the version is, and
 * electron-updater re-derives the beta channel from the release tag itself. So
 * this returns undefined today. It stays because setFeedURL() in
 * downloadVersion() overrides the disk config for the whole session: if a
 * self-hosted generic feed ever pins a per-arch channel, the pin/restore
 * round-trip has to carry it, or an x64 install would pick the arm64 file out
 * of a merged yml.
 */
function getConfiguredYmlChannel(): string | undefined {
    try {
        const configPath = app.isPackaged
            ? path.join(process.resourcesPath, 'app-update.yml')
            : path.join(app.getAppPath(), 'dev-app-update.yml')
        const match = readFileSync(configPath, 'utf8').match(/^channel:\s*(.+)$/m)
        return match?.[1]?.trim()
    } catch {
        return undefined
    }
}

export function getAutoUpdater(): AppUpdater {
    // Using destructuring to access autoUpdater due to the CommonJS module of 'electron-updater'.
    // It is a workaround for ESM compatibility issues, see https://github.com/electron-userland/electron-builder/issues/7976.
    const { autoUpdater } = electronUpdater
    log.transports.file.level = 'debug'
    autoUpdater.logger = log
    return autoUpdater
}

/**
 * Called by the OS-shutdown handlers before quitting: an installer spawned
 * during shutdown could be killed mid-install, corrupting the app.
 */
export function disableInstallOnQuit() {
    getAutoUpdater().autoInstallOnAppQuit = false
}

export function applyUpdateChannel(channel: UpdateChannel) {
    getAutoUpdater().allowPrerelease = channel === 'beta'
    log.info(`[updater] update channel set to ${channel}`)
}

/**
 * Whether electron-updater may run in this install at all.
 *
 * Two cases stop it: the Flatpak build, which Flathub updates, and a macOS build
 * that carries no real code signature - Squirrel.Mac refuses to install an update
 * into an unsigned app, and Electron's docs say an unsigned or ad-hoc signed one
 * "may behave inconsistently" rather than fail cleanly. macOS releases from this
 * repository are unsigned on purpose (see src/main/updatableRelease.ts), so the
 * updater stays off there and each version is downloaded by hand.
 *
 * The answer is read once from the installed bundle, which is also what
 * getUpdateSupport hands to the renderer: no second source of truth that can
 * drift from what electron-builder actually produced.
 */
function automaticUpdatesAllowed(): boolean {
    return !isFlatpak() && getUpdatableReleaseStatusCached(app).automaticUpdatesSupported
}

/** The reply an explicit update request gets when the updater is off by design. */
function unsupportedUpdateError(): string {
    const reason = getUpdatableReleaseStatusCached(app).reason
    return reason === ''
        ? 'Automatic updates are not available in this build.'
        : `${reason} Open ${getReleasesUrl()} in a browser.`
}

/**
 * The one place every automatic check goes through.
 *
 * It is silent: no OS notification, no dialog, nothing to confirm. The download
 * is armed by `autoDownload = true`, and the install happens either on the next
 * quit (when the user kept "Install updates automatically") or from the Updates
 * section of Settings. Failures only reach the log, so a check the user never
 * asked for can't pop up an error.
 */
export async function runUpdateCheck(source: string): Promise<void> {
    if (isFlatpak()) {
        return
    }
    if (!automaticUpdatesAllowed()) {
        log.info(`[updater] check (${source}) skipped: automatic updates are off in this build`)
        return
    }
    try {
        await channelSettingApplied
        const result = await getAutoUpdater().checkForUpdates()
        if (result === null) {
            log.info(`[updater] check (${source}) skipped: updater not active`)
            return
        }
        await result.downloadPromise
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error(`[updater] check (${source}) failed: ${message}`)
    }
}

/**
 * Starts the periodic re-check. The app is meant to stay open for whole working
 * days, and the launch-time check alone would then only ever run once a week.
 * The interval matches the login session window, so a long-running app picks up
 * a new release without the user doing anything.
 */
export function startUpdateCheckTimer(): void {
    if (periodicCheckTimer !== null) {
        return
    }
    if (!automaticUpdatesAllowed()) {
        log.info('[updater] periodic check not armed: automatic updates are off in this build')
        return
    }
    periodicCheckTimer = setInterval(() => {
        void runUpdateCheck('periodic')
    }, PERIODIC_CHECK_INTERVAL_MS)
    // A timer must not be the reason the app stays alive.
    periodicCheckTimer.unref()
    log.info(`[updater] periodic check armed (every ${PERIODIC_CHECK_INTERVAL_MS / 60000} min)`)
}

export function stopUpdateCheckTimer(): void {
    if (periodicCheckTimer === null) {
        return
    }
    clearInterval(periodicCheckTimer)
    periodicCheckTimer = null
}

export function initializeAutoUpdater() {
    registerUpdaterLifecycleLogging()

    const updater = getAutoUpdater()
    // electron-updater refuses to run outside a packaged app. With UPDATE_CHECK_DEV=true
    // it reads dev-app-update.yml instead, which points at the same GitHub releases,
    // so the whole check/download path can be exercised from `npm run dev`. E2E stays
    // out of it: those runs must not reach the network.
    updater.forceDevUpdateConfig = process.env.UPDATE_CHECK_DEV === 'true' && !isE2ETesting()
    updater.autoDownload = true
    // Updates install automatically when the app quits unless the user turned
    // the setting off. The OS-shutdown handlers still call
    // disableInstallOnQuit() so an installer is never spawned during shutdown.
    updater.autoInstallOnAppQuit = true
    // The automatic checks must never roll a client back to an older release:
    // e.g. a stable 0.1.0 client switched to the beta channel, whose newest
    // build is still 0.0.70-beta.N, would otherwise "update" backwards on its
    // own. The one sanctioned downgrade path is the explicit
    // "Other versions…" pick in Settings, which re-arms this flag per call
    // inside downloadVersion() below and restores it afterwards.
    updater.allowDowngrade = false
    readyUpdateAutoInstalls = null

    channelSettingApplied = getAppSettings()
        .then((settings) => {
            applyUpdateChannel(settings.updateChannel)
            updater.autoInstallOnAppQuit = settings.autoInstallUpdatesEnabled
        })
        .catch((error) => {
            log.error(`[updater] failed to load updater settings: ${String(error)}`)
        })

    ipcMain.handle('updateUpdateChannel', (_event, channel: UpdateChannel) => {
        if (channel !== 'stable' && channel !== 'beta') {
            return { success: false, error: `Invalid update channel: ${String(channel)}` }
        }
        applyUpdateChannel(channel)
        // The setting is kept even when updates are off, so it is already right
        // if a signed build arrives later. Only the check is skipped.
        if (automaticUpdatesAllowed()) {
            updater.checkForUpdatesAndNotify().catch((error) => {
                const message = error instanceof Error ? error.message : String(error)
                log.error(`[updater] checkForUpdatesAndNotify after channel switch: ${message}`)
            })
        }
        return { success: true }
    })

    // Persisted by the renderer via updateSettings; this applies it live.
    ipcMain.handle('updateAutoInstallUpdates', (_event, enabled: boolean) => {
        const appliesToCurrentUpdate = readyUpdateAutoInstalls === null
        if (appliesToCurrentUpdate) {
            updater.autoInstallOnAppQuit = enabled === true
        }
        log.info(
            `[updater] install on quit ${enabled ? 'enabled' : 'disabled'} for ${
                appliesToCurrentUpdate ? 'the current and future updates' : 'future updates'
            }`
        )
        return { success: true, appliesToCurrentUpdate }
    })

    ipcMain.handle('listReleases', async () => {
        try {
            const response = await fetch(
                `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=100`,
                { headers: { Accept: 'application/vnd.github+json' } }
            )
            if (!response.ok) {
                return { success: false, error: `GitHub API responded with ${response.status}` }
            }
            const releases = (await response.json()) as Array<{
                tag_name: string
                prerelease: boolean
                draft: boolean
                published_at: string
            }>
            const list: ReleaseInfo[] = releases
                .filter((release) => !release.draft)
                .map((release) => ({
                    version: release.tag_name.replace(/^v/, ''),
                    tag: release.tag_name,
                    prerelease: release.prerelease,
                    publishedAt: release.published_at,
                }))
            return { success: true, releases: list }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log.error(`[updater] listReleases failed: ${message}`)
            return { success: false, error: message }
        }
    })

    ipcMain.handle('downloadVersion', async (_event, tag: string) => {
        if (typeof tag !== 'string' || !/^v?[\w.-]+$/.test(tag)) {
            return { success: false, error: `Invalid tag: ${String(tag)}` }
        }
        if (!automaticUpdatesAllowed()) {
            return { success: false, error: unsupportedUpdateError() }
        }
        log.info(`[updater] pinning feed to release ${tag} for manual (down)grade`)
        const ymlChannel = getConfiguredYmlChannel()
        if (ymlChannel) {
            updater.channel = ymlChannel
        }
        // Automatic checks run with allowDowngrade off; this is the explicit
        // user choice of a specific release, older ones included. Restore the
        // previous value once the generic feed is put back.
        const allowDowngradeBefore = updater.allowDowngrade
        updater.allowDowngrade = true
        updater.setFeedURL({
            provider: 'generic',
            url: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}`,
        })
        try {
            const result = await updater.checkForUpdatesAndNotify()
            await result?.downloadPromise
            return { success: true }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log.error(`[updater] downloadVersion(${tag}) failed: ${message}`)
            return { success: false, error: message }
        } finally {
            updater.allowDowngrade = allowDowngradeBefore
            updater.setFeedURL({
                provider: 'github',
                owner: GITHUB_OWNER,
                repo: GITHUB_REPO,
            })
        }
    })

    const status = getUpdatableReleaseStatusCached(app)
    log.info(
        `[updater] initialized (appVersion=${app.getVersion()}, isPackaged=${app.isPackaged}, platform=${process.platform}, automaticUpdates=${status.automaticUpdatesSupported ? 'on' : 'off'})`
    )
    if (!status.automaticUpdatesSupported) {
        log.info(`[updater] automatic updates off: ${status.reason || 'not a packaged build'}`)
    }
}

export function registerAutoUpdateListeners(mainWindow: Electron.BrowserWindow) {
    const updater = getAutoUpdater()
    updateTargetWindow = mainWindow
    if (autoUpdateIpcRegistered) {
        log.info(
            `[updater] update listeners already registered, re-pointing at the new main window`
        )
        return
    }
    autoUpdateIpcRegistered = true

    ipcMain.on('updateAutoUpdater', () => {
        void runUpdateCheck('renderer')
    })

    // The manual "Update" button in Settings: check, wait for the download, then
    // install now instead of on the next quit. checkForUpdates() both emits 'error'
    // and rethrows, so the error path is caught here and reported to the window;
    // the reply carries the outcome so the button can show it without guessing from
    // the event stream.
    ipcMain.handle('updateNow', async () => {
        if (!automaticUpdatesAllowed()) {
            return { success: false, error: unsupportedUpdateError() }
        }
        if (manualUpdateInFlight) {
            return { success: false, error: 'An update is already in progress.' }
        }
        manualUpdateInFlight = true
        try {
            await channelSettingApplied
            const result = await updater.checkForUpdates()
            if (result === null) {
                return {
                    success: false,
                    error: 'The updater is not active in this build.',
                }
            }
            if (!result.isUpdateAvailable) {
                return { success: false, notAvailable: true }
            }
            await result.downloadPromise
            // autoDownload armed the download; the update-downloaded event has
            // already fired, so the ready-update UI is in place. Installing right
            // away is the user's explicit request, which is also the one path that
            // works when they turned install-on-quit off.
            if (installRequested) {
                return { success: true }
            }
            installRequested = true
            updater.quitAndInstall()
            return { success: true }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log.error(`[updater] updateNow failed: ${message}`)
            return { success: false, error: message }
        } finally {
            manualUpdateInFlight = false
        }
    })

    updater.addListener('update-available', (info) => {
        log.info(`[updater] update-available (version=${info.version})`)
        sendToMainWindow('updateAvailable')
    })

    updater.addListener('update-not-available', () => {
        sendToMainWindow('updateNotAvailable')
    })

    updater.addListener('update-downloaded', (info) => {
        readyUpdateAutoInstalls = updater.autoInstallOnAppQuit
        log.info(
            `[updater] update-downloaded (version=${info.version}, autoInstallOnAppQuit=${readyUpdateAutoInstalls})`
        )
        sendToMainWindow('updateDownloaded', {
            version: info.version,
            installsAutomatically: readyUpdateAutoInstalls,
        })
    })

    updater.addListener('error', (error) => {
        installRequested = false
        log.error(`[updater] error: ${error.message}`)
        sendToMainWindow('updateError', error.message)
    })

    ipcMain.on('installUpdate', () => {
        if (installRequested) {
            log.info(`[updater] installUpdate IPC ignored, install already requested`)
            return
        }
        if (!automaticUpdatesAllowed()) {
            // Nothing was ever downloaded into this install, so there is nothing
            // to install. The Settings UI hides the button; this is the guard.
            log.info(`[updater] installUpdate IPC ignored: automatic updates are off in this build`)
            sendToMainWindow('updateError', unsupportedUpdateError())
            return
        }
        installRequested = true
        log.info(`[updater] installUpdate IPC received, calling quitAndInstall()`)
        try {
            updater.quitAndInstall()
        } catch (error) {
            installRequested = false
            const message = error instanceof Error ? error.message : String(error)
            log.error(`[updater] quitAndInstall() threw: ${message}`)
            sendToMainWindow('updateError', message)
        }
    })
}

function sendToMainWindow(channel: string, ...args: unknown[]) {
    if (updateTargetWindow && !updateTargetWindow.isDestroyed()) {
        updateTargetWindow.webContents.send(channel, ...args)
    }
}

function registerUpdaterLifecycleLogging() {
    if (updaterLifecycleLoggingRegistered) {
        return
    }

    updaterLifecycleLoggingRegistered = true

    // These four events are the ones that tell us whether Squirrel.Mac is actually
    // being reached during an install. Keep them.
    nativeAutoUpdater.on('before-quit-for-update', () => {
        log.info(`[updater] native autoUpdater emitted before-quit-for-update`)
    })

    app.on('before-quit', () => {
        log.info(`[updater] app emitted before-quit`)
    })

    app.on('will-quit', () => {
        log.info(`[updater] app emitted will-quit`)
    })

    app.on('quit', (_event, exitCode) => {
        log.info(`[updater] app emitted quit (exitCode=${exitCode})`)
    })
}
