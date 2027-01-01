import { execFileSync } from 'child_process'
import { existsSync } from 'fs'

export interface UpdatableReleaseStatus {
    /** Whether electron-updater may run at all in this install. */
    automaticUpdatesSupported: boolean
    /** English reason shown in the UI when automatic updates are off. */
    reason: string
}

const UNSIGNED_MACOS_REASON =
    'This macOS build is not code-signed, so macOS will not let it update itself. Download the new version from the GitHub release instead.'

/**
 * Squirrel.Mac - the updater electron-updater uses on macOS - refuses to install
 * an update into an app that carries no real code signature, and Electron's own
 * docs say an unsigned or ad-hoc signed app "may behave inconsistently" instead
 * of failing cleanly. A half-applied update is worse than none: files inside the
 * .app get swapped while the running process still holds the old ones.
 *
 * macOS releases from this repository are unsigned on purpose - `mac.identity:
 * null` in electron-builder.yml - because signing and notarization need a paid
 * Apple Developer ID certificate and the app ships only from the GitHub release.
 * So the updater is switched off on macOS and each new version is downloaded by
 * hand. The price is spelled out in README.md: after the first blocked launch,
 * System Settings -> Privacy & Security -> "Open Anyway", once per version.
 *
 * The state is read from the installed bundle rather than from a build-time
 * constant, so there is no second source of truth that can drift: install a
 * signed build and automatic updates come back on their own. `codesign -dvv` is
 * asked about the app's own executable, and only a Developer-ID style signature
 * counts - the linker-signed stub Apple's toolchain stamps onto binaries is
 * rejected, because it does not make Squirrel.Mac work either.
 */
export function hasRealSignature(codesignOutput: string): boolean {
    if (!codesignOutput.includes('CodeDirectory')) {
        return false
    }
    // adhoc: `flags=0x20002(adhoc,linker-signed)` (nobody signed this) and
    // `flags=0x10002(adhoc,runtime)` (an ad-hoc signature).
    if (/adhoc/i.test(codesignOutput)) {
        return false
    }
    const team = /TeamIdentifier=(\S+)/.exec(codesignOutput)?.[1]
    return Boolean(team) && team !== 'not set'
}

/** Describes the app's own executable, empty when codesign finds nothing. */
export function readCodesignDescription(executable: string): string {
    try {
        return execFileSync('/usr/bin/codesign', ['-dvv', executable], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        })
    } catch (error) {
        // codesign exits non-zero for an unsigned binary ("code object is not
        // signed at all") but still prints what it found on stderr.
        const execError = error as { stdout?: unknown; stderr?: unknown }
        return `${String(execError.stdout ?? '')}${String(execError.stderr ?? '')}`
    }
}

export interface UpdatableReleaseProbe {
    isPackaged: boolean
    platform: NodeJS.Platform
    /** The running app's own executable: Contents/MacOS/<name> once packaged. */
    executable: string
    /** Injectable so tests can feed codesign output without a macOS binary. */
    describe?: (executable: string) => string
}

export function inspectUpdatableRelease(probe: UpdatableReleaseProbe): UpdatableReleaseStatus {
    if (!probe.isPackaged) {
        // Dev and E2E runs never reach the real updater feed, and their bundle is
        // Electron's own. They keep the update UI so the update flow stays testable.
        return { automaticUpdatesSupported: true, reason: '' }
    }
    if (probe.platform !== 'darwin') {
        // Windows (NSIS) and Linux (deb/rpm/AppImage) update through their own paths.
        return { automaticUpdatesSupported: true, reason: '' }
    }
    const describe = probe.describe ?? readCodesignDescription
    const signed = existsSync(probe.executable) && hasRealSignature(describe(probe.executable))
    return signed
        ? { automaticUpdatesSupported: true, reason: '' }
        : { automaticUpdatesSupported: false, reason: UNSIGNED_MACOS_REASON }
}

export function getUpdatableReleaseStatus(app: Electron.App): UpdatableReleaseStatus {
    return inspectUpdatableRelease({
        isPackaged: app.isPackaged,
        platform: process.platform,
        // While the app runs, process.execPath is the executable inside
        // Contents/MacOS - the one a Developer ID signature is stamped on.
        executable: process.execPath,
    })
}

/**
 * How a user reaches the updater state, memoised: `codesign` is cheap (about
 * 0.08 s on a real bundle) but there is no reason to pay it per IPC call.
 */
let cachedStatus: UpdatableReleaseStatus | undefined
export function getUpdatableReleaseStatusCached(app: Electron.App): UpdatableReleaseStatus {
    cachedStatus ??= getUpdatableReleaseStatus(app)
    return cachedStatus
}

/** Where a user gets the app when automatic updates are off. */
export function getReleasesUrl(): string {
    return 'https://github.com/Germangalia/remote-working-desktop/releases'
}
