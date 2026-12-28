import { join } from 'path'
import {
    app,
    autoUpdater as nativeAutoUpdater,
    BrowserWindow,
    ipcMain,
    nativeTheme,
    shell,
} from 'electron'
import { isE2ETesting } from './env'

/* The window's command line argument that carries the local API base URL.
   src/preload/main.ts and src/preload/mini.ts read it back out of process.argv;
   the two bundles are separate, so the string is spelled out in each of them. */
export const LOCAL_API_ARGUMENT = '--rwd-api='

let mainWindowInstance: BrowserWindow | null = null

// Background and symbol colors for the Windows native window controls overlay,
// kept in sync with the app's top bar (`bg-background dark:bg-primary`).
const TITLE_BAR_OVERLAY_COLORS = {
    dark: { color: '#1c1c1c', symbolColor: '#ffffff' },
    light: { color: '#f5f5f5', symbolColor: '#18181b' },
} as const

// Best guess at the theme before the renderer loads: the OS preference.
// This matches when the when 'system' is configured as a theme, otherwise
// it may flash because the theme state is currently only in the renderer
function initialOverlayTheme(): 'dark' | 'light' {
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function getMainWindow(): BrowserWindow | null {
    return mainWindowInstance
}

export function initializeMainWindow(icon: string, localApiEndpoint?: string) {
    const mainWindow = new BrowserWindow({
        width: 800,
        minWidth: 400,
        trafficLightPosition: { x: 14, y: 15 },
        minHeight: 400,
        height: 800,
        show: false,
        backgroundColor: '#0f1011',
        titleBarStyle: 'hidden',
        // expose window controls in Windows/Linux
        ...(process.platform !== 'darwin'
            ? { titleBarOverlay: TITLE_BAR_OVERLAY_COLORS[initialOverlayTheme()] }
            : {}),
        autoHideMenuBar: true,
        icon,
        webPreferences: {
            preload: join(__dirname, '../preload/main.mjs'),
            sandbox: false,
            // The hidden main window drives requests for the mini widget and
            // tray — without this, Chromium suspends it and timer actions stall
            backgroundThrottling: false,
            // The vite dev server causes CORS issues, so we disable webSecurity in development mode
            webSecurity: process.env.NODE_ENV !== 'development',
            // The preload script hands this port to the renderer, which points
            // its API client at it
            ...(localApiEndpoint
                ? { additionalArguments: [LOCAL_API_ARGUMENT + localApiEndpoint] }
                : {}),
        },
    })

    app.on('activate', () => {
        if (!isE2ETesting()) {
            mainWindow.show()
            mainWindow.focus()
        }
    })

    let forcequit = false
    mainWindow.on('close', (event) => {
        if (forcequit === false) {
            event.preventDefault()
            mainWindow.hide()
        }
    })
    app.on('before-quit', () => {
        forcequit = true
    })
    nativeAutoUpdater.on('before-quit-for-update', () => {
        forcequit = true
    })

    const showInitially = () => {
        if (!isE2ETesting()) mainWindow.show()
    }
    // On Linux (GNOME Wayland) a hidden window sometimes never renders, so
    // 'ready-to-show' never fires and the window stays hidden
    if (process.platform === 'linux') {
        mainWindow.webContents.once('did-finish-load', showInitially)
    } else {
        mainWindow.once('ready-to-show', showInitially)
    }

    mainWindowInstance = mainWindow
    return mainWindow
}

export function registerMainWindowListeners(mainWindow: BrowserWindow) {
    ipcMain.on('startTimer', () => {
        mainWindow.webContents.send('startTimer')
    })
    ipcMain.on('stopTimer', () => {
        mainWindow.webContents.send('stopTimer')
    })
    ipcMain.on('startBreak', () => {
        mainWindow.webContents.send('startBreak')
    })
    ipcMain.on('resumeAfterBreak', () => {
        mainWindow.webContents.send('resumeAfterBreak')
    })
    ipcMain.on('showMainWindow', () => {
        if (mainWindow && !isE2ETesting()) {
            mainWindow.show()
            mainWindow.focus()
        }
    })
    ipcMain.on('setTitleBarOverlay', (_event, theme: 'dark' | 'light') => {
        // macOS uses native traffic lights (no overlay). Windows and Linux both
        // enable the overlay in the constructor, so keep it in sync with the theme.
        if (process.platform === 'darwin' || mainWindow.isDestroyed()) return
        try {
            mainWindow.setTitleBarOverlay(TITLE_BAR_OVERLAY_COLORS[theme])
        } catch {
            // The overlay may not be active on some Linux window managers;
            // setTitleBarOverlay throws in that case, so treat it as a no-op.
        }
    })

    // Every link the renderer opens belongs to the system browser - there is no
    // login flow that needs a window of its own.
    mainWindow.webContents.setWindowOpenHandler((details) => {
        shell.openExternal(details.url)
        return { action: 'deny' }
    })
}
