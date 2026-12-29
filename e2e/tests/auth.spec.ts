import { test, expect } from '../fixtures/electron-test'

test.describe('Authentication gate', () => {
    test('opens straight into the app under E2E: the OAuth gate short-circuits to signed-in', async ({
        page,
    }) => {
        // Under E2E_TESTING the Google OAuth gate resolves to already-signed-in, so a
        // brand new profile skips the login screen and lands on the time page.
        await page.waitForURL(/#\/time/, { timeout: 10000 })
        await expect(page.getByText(/no work running/i)).toBeVisible({ timeout: 10000 })
    })

    test('exposes the OAuth authentication surface to the renderer', async ({ page }) => {
        const status = await page.evaluate(() => window.electronAPI.getAuthStatus())
        // The gate is bypassed under E2E, but the API the login screen uses must be wired up.
        expect(status.success).toBe(true)
        expect(status.success && status.data).toHaveProperty('signedIn')
    })

    test('talks to its own API on this computer', async ({ page }) => {
        // The main process starts an HTTP API on a free loopback port and hands the
        // base URL to the window, so the renderer never points at somebody else's server
        const endpoint = await page.evaluate(() => window.electronAPI.localApiEndpoint)
        expect(endpoint).toMatch(/^https?:\/\/(127\.0\.0\.1|localhost):\d+\/api$/)
    })
})

test.describe('Main app', () => {
    test('shows the main app when authenticated', async ({ page }) => {
        // The footer shows "No work running" when authenticated with no active timer
        const footer = page.getByText(/no work running/i)
        await expect(footer).toBeVisible({ timeout: 10000 })
    })

    test('shows the time page by default', async ({ page }) => {
        await page.waitForURL(/#\/time/, { timeout: 5000 })
        expect(page.url()).toContain('#/time')
    })

    test('shows the sidebar navigation', async ({ page }) => {
        // The sidebar contains navigation buttons (4 icon buttons)
        const sidebarButtons = page.locator(
            '[data-testid="sidebar-navigation"] button, [data-testid="sidebar-navigation"] [role="button"]'
        )
        await expect(sidebarButtons.first()).toBeVisible({ timeout: 5000 })
    })
})
