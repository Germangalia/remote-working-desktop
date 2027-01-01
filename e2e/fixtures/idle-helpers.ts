import { expect, type Page } from '@playwright/test'
import type { ElectronApplication } from 'playwright'

declare global {
    // eslint-disable-next-line no-var
    var __idleDialogCalls: number | undefined
    // eslint-disable-next-line no-var
    var __timerRunningSeen: boolean | undefined
}

/** Starts a timer through the UI so the main process knows one is running. */
export async function startTimer(page: Page, electronApp: ElectronApplication) {
    await electronApp.evaluate(({ ipcMain }) => {
        globalThis.__timerRunningSeen = false
        ipcMain.on('timerStateChanged', (_event, running: boolean) => {
            if (running) globalThis.__timerRunningSeen = true
        })
    })

    const timer = page.getByTestId('dashboard_timer')
    const descriptionInput = timer.getByTestId('time_entry_description')
    await expect(descriptionInput).toBeVisible({ timeout: 10000 })
    await descriptionInput.fill('Threshold test')
    await descriptionInput.press('Enter')

    // The idle dialog only shows when the main process knows a timer runs
    await expect
        .poll(async () => electronApp.evaluate(() => globalThis.__timerRunningSeen), {
            timeout: 10000,
        })
        .toBe(true)
}

/** Replaces the native idle dialog with a counting stub in the main process. */
export async function stubIdleDialog(electronApp: ElectronApplication, response: number) {
    await electronApp.evaluate(
        (({ dialog }, resp) => {
            globalThis.__idleDialogCalls = 0
            dialog.showMessageBox = async () => {
                globalThis.__idleDialogCalls!++
                return { response: resp, checkboxChecked: false }
            }
        }) as Parameters<typeof electronApp.evaluate>[0],
        response
    )
}

/**
 * Simulated power events, emitted together with the idle clock they imply.
 *
 * src/main/idleMonitor.ts reads the idle clock through a seam that is pinned to
 * 0 — "someone is here" — under E2E, because the real OS clock on a developer
 * machine reports however long nobody touched the mouse, usually tens of
 * minutes. Left to that, a run boots already idle and an idle test measures the
 * host instead of the app.
 *
 * So a test that simulates a lock hands over `idleSeconds` as well, the way a
 * real locked screen makes the OS clock grow. Pass at least the test's own
 * threshold and the 1s poll agrees the machine is idle for the whole simulated
 * lock, which leaves the test's own unlock event as the thing that decides how
 * long the absence was. That is the number these tests are about.
 */
type LockEvent = 'lock-screen' | 'user-did-resign-active'
type UnlockEvent = 'unlock-screen' | 'user-did-become-active'

/** What a simulated lock carries: the event and the idle clock it implies. */
type SimulatedLock = { event: LockEvent; idleSeconds: number }

export async function simulateLock(
    electronApp: ElectronApplication,
    event: LockEvent,
    idleSeconds: number
): Promise<void> {
    await electronApp.evaluate(runSimulatedLock, { event, idleSeconds })
}

/** Back to "someone is here", then the matching unlock event. */
export async function simulateUnlock(
    electronApp: ElectronApplication,
    event: UnlockEvent
): Promise<void> {
    await electronApp.evaluate(({ powerMonitor }, unlocked: UnlockEvent) => {
        ;(powerMonitor as { e2eIdleSeconds?: number }).e2eIdleSeconds = 0
        powerMonitor.emit(unlocked)
    }, event)
}

/**
 * Runs in the main process: hand over the idle clock, then emit the lock event,
 * in one round trip so no 1s poll can land between the two.
 */
function runSimulatedLock(
    { powerMonitor }: { powerMonitor: LockMonitor },
    { event, idleSeconds }: SimulatedLock
): void {
    powerMonitor.e2eIdleSeconds = idleSeconds
    powerMonitor.emit(event)
}

/** The bits of Electron's powerMonitor a test touches, typed once. */
type LockMonitor = {
    e2eIdleSeconds?: number
    emit(event: string): void
}

/** Fetches idle bucket count in a window via the app's own IPC (3s buckets). */
export async function countIdleBuckets(page: Page, start: string, end: string): Promise<number> {
    return page.evaluate(
        async ({ start, end }) => {
            const result = await window.electron.ipcRenderer.invoke(
                'getActivityPeriods',
                start,
                end,
                0.05
            )
            if (!result?.success || !result.data) return -1
            const periods = JSON.parse(result.data) as { isIdle: boolean }[]
            return periods.filter((p) => p.isIdle).length
        },
        { start, end }
    )
}
