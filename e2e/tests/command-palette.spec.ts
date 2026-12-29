import { test, expect } from '../fixtures/electron-test'

test.describe('Command palette', () => {
    test('opens with Cmd/Ctrl+K and navigates to the selected page', async ({ page }) => {
        // Wait for the app to finish mounting: the Cmd+K listener is registered in
        // App.vue's onMounted, so pressing it too early is dropped by the window.
        await expect(page.getByTestId('command_palette_button')).toBeVisible()
        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByPlaceholder('Type a command or search...')).toBeVisible()

        await page.keyboard.type('go to calendar')
        // Wait for the filter to surface the option before Enter: pressing Enter
        // before the list recomputes selects whatever was highlighted pre-filter.
        await expect(page.getByRole('option', { name: /Go to Calendar/i })).toBeVisible()
        await page.keyboard.press('Enter')

        await expect(page).toHaveURL(/#\/calendar/)
    })

    test('opens from the header button', async ({ page }) => {
        await page.getByTestId('command_palette_button').click()
        await expect(page.getByPlaceholder('Type a command or search...')).toBeVisible()

        await page.keyboard.press('Escape')
        await expect(page.getByPlaceholder('Type a command or search...')).not.toBeVisible()
    })

    test('starts and stops the work session', async ({ page }) => {
        await expect(page.getByTestId('dashboard_timer')).toBeVisible({ timeout: 10000 })

        const startRequest = page.waitForRequest(
            (req) => req.url().includes('/time-entries') && req.method() === 'POST'
        )
        await page.keyboard.press('ControlOrMeta+k')
        await page.keyboard.type('start work')
        await page.keyboard.press('Enter')
        await startRequest
        await expect(page.getByPlaceholder('Type a command or search...')).not.toBeVisible()
        await expect(page.getByText(/no work running/i)).not.toBeVisible()

        // Only the matching work command is offered while a session runs
        await page.keyboard.press('ControlOrMeta+k')
        await page.keyboard.type('work')
        await expect(page.getByRole('option', { name: 'Start Work' })).toHaveCount(0)

        const stopRequest = page.waitForRequest(
            (req) => req.url().includes('/time-entries') && req.method() === 'PUT'
        )
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.type('stop work')
        await page.keyboard.press('Enter')
        await stopRequest
        await expect(page.getByText(/no work running/i)).toBeVisible()
    })

    test('switches the theme', async ({ page }) => {
        // Wait for the app to finish mounting (see above) before Cmd+K.
        await expect(page.getByTestId('command_palette_button')).toBeVisible()
        await page.keyboard.press('ControlOrMeta+k')
        await page.keyboard.type('dark theme')
        // Wait for the filter to surface the option before Enter (see above).
        await expect(page.getByRole('option', { name: /Switch to Dark Theme/i })).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(page.locator('html')).toHaveClass(/dark/)

        await page.keyboard.press('ControlOrMeta+k')
        await page.keyboard.type('light theme')
        await expect(page.getByRole('option', { name: /Switch to Light Theme/i })).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(page.locator('html')).not.toHaveClass(/dark/)
    })
})

test.describe('Dialog focus restore after closing the command palette', () => {
    async function activeElement(page) {
        return page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null
            return {
                tag: el?.tagName ?? null,
                placeholder: el?.getAttribute('placeholder') ?? null,
                focusVisible: el ? el.matches(':focus-visible') : null,
            }
        })
    }

    test('restores focus to the element focused when the palette was opened', async ({ page }) => {
        const description = page.getByPlaceholder('What are you working on?').first()
        await description.click()

        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByPlaceholder('Type a command or search...')).toBeVisible()
        await page.keyboard.press('Escape')

        // The exit animation can stall for seconds on headless Linux, so poll
        await expect
            .poll(async () => (await activeElement(page)).placeholder)
            .toBe('What are you working on?')
    })

    test('does not refocus a stale trigger when the palette was opened with nothing focused', async ({
        page,
    }) => {
        // First open from the description input: reka-ui stores it as trigger element
        const description = page.getByPlaceholder('What are you working on?').first()
        await description.click()
        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByPlaceholder('Type a command or search...')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        // Click outside so nothing is focused, then open and close again
        await page.getByText('No work running').click()
        await page.waitForTimeout(200)
        expect((await activeElement(page)).tag).toBe('BODY')

        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByPlaceholder('Type a command or search...')).toBeVisible()
        await page.keyboard.type('dark')
        await page.waitForTimeout(300)
        await page.keyboard.press('Enter')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        expect((await activeElement(page)).tag).toBe('BODY')
    })
})
