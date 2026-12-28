import { app, BrowserWindow } from 'electron'

/*
 * The app owns the remoteworking:// scheme in its packaging, but there is
 * nothing left to hand to the renderer: the login callback that used to arrive
 * this way is gone, since the app authenticates against nothing at all. What
 * still matters is the second launch - the single instance lock makes the new
 * process quit, so without this the user would click twice and see nothing.
 */
export function registerDeeplinkListeners(mainWindow: BrowserWindow) {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.show()
            mainWindow.focus()
        }
    })
}
