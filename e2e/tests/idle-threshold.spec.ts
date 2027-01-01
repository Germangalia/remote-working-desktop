import { test, expect } from '../fixtures/electron-test'
import {
    startTimer,
    stubIdleDialog,
    simulateLock,
    simulateUnlock,
    countIdleBuckets,
} from '../fixtures/idle-helpers'

test('lock/unlock shorter than the idle threshold does not show the idle dialog', async ({
    page,
    electronApp,
}) => {
    await startTimer(page, electronApp)
    await stubIdleDialog(electronApp, 0)

    const windowStart = new Date(Date.now() - 5000).toISOString()
    // 10-minute threshold via the same IPC seam the settings UI uses. Set apart
    // from the lock: the app boots with the default 5-minute threshold, and a
    // poll landing between the two steps would already be over it.
    await electronApp.evaluate(({ ipcMain }) => {
        ipcMain.emit('updateIdleThreshold', null, 10)
    })
    // A lock with 3s of idle clock is well under that threshold, so nothing should fire
    await simulateLock(electronApp, 'lock-screen', 3)
    await page.waitForTimeout(2000)
    await simulateUnlock(electronApp, 'unlock-screen')

    // Give the dialog path time to (incorrectly) fire before asserting
    await page.waitForTimeout(2000)
    expect(await electronApp.evaluate(() => globalThis.__idleDialogCalls)).toBe(0)

    // The sub-threshold gap counts as active time, so no idle period exists
    const windowEnd = new Date(Date.now() + 5000).toISOString()
    expect(await countIdleBuckets(page, windowStart, windowEnd)).toBe(0)
})

test('lock/unlock longer than the idle threshold shows the dialog and records the idle period even when discarded', async ({
    page,
    electronApp,
}) => {
    await startTimer(page, electronApp)
    // Respond "Discard Idle Time" — the idle period must be saved regardless
    await stubIdleDialog(electronApp, 1)

    const windowStart = new Date(Date.now() - 5000).toISOString()
    // Fractional minutes keep the test fast; the IPC only requires > 0
    await electronApp.evaluate(({ ipcMain }) => {
        ipcMain.emit('updateIdleThreshold', null, 0.05) // 3 seconds
    })
    // 60s of clock while locked keeps the 1s poll on the idle side for the whole
    // 5s wait, so the duration is the one the test's own unlock event produces
    await simulateLock(electronApp, 'lock-screen', 60)
    await page.waitForTimeout(5000)
    await simulateUnlock(electronApp, 'unlock-screen')

    await expect
        .poll(async () => electronApp.evaluate(() => globalThis.__idleDialogCalls), {
            timeout: 10000,
        })
        .toBe(1)

    // The idle activity period is a factual record — saved despite "Discard"
    await expect
        .poll(
            async () => {
                const windowEnd = new Date(Date.now() + 5000).toISOString()
                return countIdleBuckets(page, windowStart, windowEnd)
            },
            { timeout: 10000 }
        )
        .toBeGreaterThan(0)
})
