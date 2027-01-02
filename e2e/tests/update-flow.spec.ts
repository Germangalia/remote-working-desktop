import { test, expect } from '../fixtures/electron-test'
import type { ElectronApplication } from '@playwright/test'

/**
 * Tests the auto-update flow by emitting `update-downloaded` on the real
 * electron-updater singleton inside the main process. electron-updater is
 * externalized in the main bundle, so the module loaded here is the same
 * instance the app listens on, and the whole production path runs: the
 * auto-install setting sync, install-on-quit arming, and the IPC to the
 * renderer. Only the actual download/install is out of scope.
 */

// The evaluate context has neither `require` nor dynamic import, so reach the
// CJS loader via process.getBuiltinModule. The CJS cache is shared with the
// app's own import, so this is the same autoUpdater singleton the app uses.
function emitUpdateDownloaded(electronApp: ElectronApplication, version: string) {
    return electronApp.evaluate(({ app }, v) => {
        const { createRequire } = process.getBuiltinModule('module')
        const req = createRequire(app.getAppPath() + '/package.json')
        const { autoUpdater } = req('electron-updater')
        autoUpdater.emit('update-downloaded', { version: v })
    }, version)
}

/**
 * Answer `getUpdateSupport` the way an unsigned macOS release does.
 *
 * The handler lives in the main process (src/main/index.ts), so it is replaced
 * there rather than faked in the renderer: every step the app actually takes -
 * `initializeAppUpdateState`, the preload bridge, the Settings branch - still
 * runs, and only the answer about this build changes. E2E always reports the
 * build as updatable, because it runs unpackaged against Electron's own
 * bundle, so this is the only way to reach the other branch at all.
 */
function stubUnsignedMacosUpdateSupport(electronApp: ElectronApplication) {
    return electronApp.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('getUpdateSupport')
        ipcMain.handle('getUpdateSupport', () => ({
            automaticUpdatesSupported: false,
            reason:
                'This macOS build is not code-signed, so macOS will not let it update itself. ' +
                'Download the new version from the GitHub release instead.',
            releasesUrl: 'https://github.com/Germangalia/remote-working-desktop/releases',
        }))
    })
}

/**
 * Answer the release check without GitHub.
 *
 * Both handlers live in the main process, so everything else still runs for real:
 * the preload bridge, the `appUpdate` state, the Settings line the answer lands
 * in. Only what GitHub said is fixed here, and the lookup it would have performed
 * is covered without a network in src/main/__tests__/releaseCheck.test.ts.
 *
 * `getReleaseCheckResult` answers null: the startup check is inert under E2E, so
 * Settings starts with nothing to show and only the click produces a result.
 */
function stubReleaseCheck(electronApp: ElectronApplication) {
    return electronApp.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('getReleaseCheckResult')
        ipcMain.handle('getReleaseCheckResult', () => null)
        ipcMain.removeHandler('checkForNewRelease')
        ipcMain.handle('checkForNewRelease', () => ({
            success: true,
            currentVersion: '0.0.70',
            latestVersion: '9.9.9',
            updateAvailable: true,
            downloadUrl:
                'https://github.com/Germangalia/remote-working-desktop/releases/download/v9.9.9/remoteworking-arm64.dmg',
            releasesUrl: 'https://github.com/Germangalia/remote-working-desktop/releases',
        }))
    })
}

function getInstallOnQuit(electronApp: ElectronApplication): Promise<boolean> {
    return electronApp.evaluate(({ app }) => {
        const { createRequire } = process.getBuiltinModule('module')
        const req = createRequire(app.getAppPath() + '/package.json')
        return req('electron-updater').autoUpdater.autoInstallOnAppQuit as boolean
    })
}

test.describe('Update flow', () => {
    test('an unsigned macOS build says so instead of offering updates', async ({
        electronApp,
        page,
    }) => {
        await stubUnsignedMacosUpdateSupport(electronApp)
        await stubReleaseCheck(electronApp)
        // The answer is read once when the renderer starts up, so the page has to
        // load after the stub is in place.
        await page.reload()
        await page.waitForURL(/.*#\/.*/, { timeout: 10000 })
        await page.evaluate(() => (window.location.hash = '#/settings'))
        await page.waitForTimeout(1000)

        const updates = page.getByText('Updates', { exact: true })
        await expect(updates).toBeVisible({ timeout: 10000 })
        await expect(
            page.getByText('code-signed, so macOS will not let it update itself')
        ).toBeVisible()
        await expect(page.getByRole('link', { name: 'Open the releases page' })).toHaveAttribute(
            'href',
            'https://github.com/Germangalia/remote-working-desktop/releases'
        )

        // Nothing that could start an update is left on screen, in Settings or in
        // the sidebar: Squirrel.Mac would fail partway through installing it.
        await expect(page.getByRole('button', { name: 'Update now' })).toHaveCount(0)
        await expect(
            page.getByRole('switch', { name: 'Install updates automatically' })
        ).toHaveCount(0)
        await expect(page.getByText('Other versions…')).toHaveCount(0)
        await expect(page.getByTestId('sidebar-update-button')).toBeHidden()

        // What stands in their place is a lookup the user starts. Clicking it shows
        // the newest published version and the download for this platform, which is
        // a plain link: the window handler opens it in the browser.
        await page.getByRole('button', { name: 'Check for update' }).click()
        await expect(page.getByText('Version 9.9.9 is published.')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Download it' })).toHaveAttribute(
            'href',
            'https://github.com/Germangalia/remote-working-desktop/releases/download/v9.9.9/remoteworking-arm64.dmg'
        )
    })

    test('toggle before download controls whether that update installs on quit', async ({
        electronApp,
        page,
    }) => {
        const updateButton = page.getByTestId('sidebar-update-button')

        // No update yet: no sidebar update button, but install-on-quit is
        // armed by default.
        await expect(updateButton).toBeHidden()
        expect(await getInstallOnQuit(electronApp)).toBe(true)

        // Before a download, the setting applies directly to the updater.
        const sidebarButtons = page.locator('[data-testid="sidebar-navigation"] button')
        await sidebarButtons.nth(3).click()
        await page.getByText('Install updates automatically when quitting').click()
        await expect.poll(() => getInstallOnQuit(electronApp)).toBe(false)
        await sidebarButtons.nth(0).click()

        // The update captures that choice when it finishes downloading.
        await emitUpdateDownloaded(electronApp, '9.9.9')
        await expect(updateButton).toBeVisible()
        expect(await getInstallOnQuit(electronApp)).toBe(false)
        await updateButton.click()
        await expect(
            page.getByText(
                'Automatic installation was off when this update downloaded. Use Restart & Update.'
            )
        ).toBeVisible()
        await expect(page.getByText('Update 9.9.9 ready')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Restart & Update' })).toBeVisible()
    })

    test('toggle after download is saved for future updates without changing the ready update', async ({
        electronApp,
        page,
    }) => {
        const updateButton = page.getByTestId('sidebar-update-button')

        // The default is captured when this update finishes downloading.
        await emitUpdateDownloaded(electronApp, '9.9.9')
        await expect(updateButton).toBeVisible()
        expect(await getInstallOnQuit(electronApp)).toBe(true)

        // The settings page shows the ready update and its captured behavior.
        const sidebarButtons = page.locator('[data-testid="sidebar-navigation"] button')
        await sidebarButtons.nth(3).click()
        await expect(page.getByText('Update 9.9.9 ready')).toBeVisible()
        await expect(page.getByText('Restart & Update')).toBeVisible()
        await expect(
            page.getByText('It installs automatically when you quit the app.')
        ).toBeVisible()

        // Turning the setting off is persisted, but this already-downloaded
        // update remains armed because macOS has already staged it.
        await page.getByText('Install updates automatically when quitting').click()
        await expect(page.getByText('Your new preference applies to future updates.')).toBeVisible()
        await expect(updateButton).toBeVisible()
        expect(await getInstallOnQuit(electronApp)).toBe(true)
        await expect
            .poll(() =>
                page.evaluate(async () => {
                    const result = await window.electronAPI.getSettings()
                    return result.data?.autoInstallUpdatesEnabled
                })
            )
            .toBe(false)
    })
})
