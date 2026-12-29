import { app, BrowserWindow } from 'electron'

/**
 * Focuses the window this app already owns when a second launch is attempted.
 *
 * The single-instance lock quits the new process, so without this the user's
 * click looks ignored. Sign-in no longer arrives through a protocol handler -
 * it comes back to a loopback listener (see oauth/callbackServer.ts) - so this
 * listener does one job: bring the existing window forward.
 */
export function registerSecondInstanceListener(mainWindow: BrowserWindow): void {
    app.on('second-instance', () => {
        if (!mainWindow) return
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
    })
}
