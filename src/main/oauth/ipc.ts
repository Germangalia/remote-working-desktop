import { ipcMain, BrowserWindow } from 'electron'
import { getMainWindow } from '../mainWindow'
import { runUpdateCheck } from '../autoUpdater'
import { runReleaseCheck } from '../releaseCheck'
import {
    getAuthStatus,
    startLogin,
    verifyOtpCode,
    getTotpEnrollment,
    clearPending2FA,
    signOut,
    resetTotp2FA,
    SESSION_TTL_MS,
} from './session'
import { getOauthClientIdHint, saveOauthCredentials } from './credentials'
import type { OauthCredentials } from './credentials'

/**
 * The renderer's window communicates with the OAuth flow over these channels.
 *
 * Everything returns the app's standard `IpcResult` envelope; the secret never
 * crosses the IPC boundary - only a masked hint does. A 4-hour timer is armed
 * here so that, when the session runs out, the main process can push an event
 * and the renderer does not have to poll.
 */

/** Push channel sent to the window when the session clock runs out. */
export const SESSION_EXPIRED_CHANNEL = 'oauth:session-expired'
/** Push channel sent after a callback completes, so the UI can refresh. */
export const SESSION_CHANGED_CHANNEL = 'oauth:session-changed'

export function registerOauthIpcHandlers(): void {
    ipcMain.handle('getAuthStatus', async () => {
        try {
            const status = await getAuthStatus()
            return { success: true, data: status }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('startLogin', async () => {
        try {
            // The flow reports back over SESSION_CHANGED once the browser has
            // answered (or the attempt ran out), so the sign-in screen does not
            // have to poll for the outcome.
            return { success: true, data: await startLogin(notifySessionChanged) }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('getOauthClientIdHint', async () => {
        try {
            return { success: true, data: await getOauthClientIdHint() }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('saveOauthCredentials', async (_event, credentials: OauthCredentials) => {
        try {
            await saveOauthCredentials(credentials)
            return { success: true, data: undefined }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('verifyOtpCode', async (_event, code: string) => {
        try {
            const result = await verifyOtpCode(code ?? '')
            // The clock only started with the accepted code; arm it now so the
            // next expiry pushes the window back to the sign-in screen.
            if (result.ok) {
                armSessionExpiryTimer(result.sessionExpiresAt)
                // The gate (App.vue) only refreshes on a session-changed push,
                // so tell it the state changed: signedIn just flipped true.
                notifySessionChanged({ ok: true })
                // Login is one of the automatic update triggers. Silent: a check the
                // user never asked for must not surface an error on the way in.
                void runUpdateCheck('login')
                // ...and the one that still runs when electron-updater is off, so a
                // sign-in on an unsigned macOS build learns about a new release too.
                void runReleaseCheck('login')
            }
            return { success: true, data: result }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('getTotpEnrollment', async () => {
        try {
            return { success: true, data: await getTotpEnrollment() }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('signOut', async () => {
        try {
            // Cancel the expiry first: without a session there is nothing for
            // the timer to expire, and a late push would be a confusing no-op.
            cancelSessionExpiryTimer()
            await signOut()
            // The gate only refreshes on a push, so send it: signedIn is false now.
            notifySessionChanged({ ok: false, error: 'You have been signed out.' })
            return { success: true, data: undefined }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })

    ipcMain.handle('resetTotp2FA', async () => {
        try {
            // Same shape as a sign-out: the reset ends the session, so the timer
            // that belongs to it is cancelled and the gate is pushed back to
            // the sign-in screen, where a new authenticator is offered.
            cancelSessionExpiryTimer()
            await resetTotp2FA()
            notifySessionChanged({
                ok: false,
                error: 'The authenticator was removed. Sign in again to enrol a new one.',
            })
            return { success: true, data: undefined }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error occurred'
            return { success: false, error: message }
        }
    })
}

/** The one armed expiry push. Kept as a handle so a sign-out can cancel it -
 *  a timer that outlives the session would fire an expiry for a session that
 *  already ended by hand. */
let expiryTimer: NodeJS.Timeout | null = null

/** Re-arms the expiry timer for the duration that is actually left, so an
 *  already-stale session flips the renderer back to the sign-in screen the
 *  moment the app starts instead of waiting out a full cycle. */
export function armSessionExpiryTimer(sessionExpiresAt: string | null): void {
    cancelSessionExpiryTimer()
    if (!sessionExpiresAt) return
    const remaining = new Date(sessionExpiresAt).getTime() - Date.now()
    if (remaining <= 0) {
        notifySessionExpired()
        return
    }
    expiryTimer = setTimeout(
        () => {
            expiryTimer = null
            notifySessionExpired()
        },
        Math.min(remaining, SESSION_TTL_MS)
    )
}

/** Stops a pending expiry push. Idempotent. */
export function cancelSessionExpiryTimer(): void {
    if (expiryTimer) {
        clearTimeout(expiryTimer)
        expiryTimer = null
    }
}

/**
 * Sends the expiry push to every window and drops this run's one-time-code
 * state, so the next sign-in asks for a fresh Google round and a fresh code
 * rather than reusing the account that just expired.
 */
function notifySessionExpired(): void {
    expiryTimer = null
    clearPending2FA()
    for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(SESSION_EXPIRED_CHANNEL)
    }
}

/** Lets the OAuth flow tell the window its state changed without importing it. */
export function notifySessionChanged(payload: unknown): void {
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(SESSION_CHANGED_CHANNEL, payload)
    }
}
