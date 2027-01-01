import { describe, expect, it } from 'vitest'
import {
    hasRealSignature,
    inspectUpdatableRelease,
    type UpdatableReleaseProbe,
} from '../updatableRelease'

/**
 * What `codesign -dvv` actually prints, taken from the real bundles built here:
 * the unsigned one and the two ad-hoc variants Electron's toolchain leaves behind.
 */
const UNSIGNED = 'code object is not signed at all\nIn architecture: x86_64\n'

const LINKER_SIGNED = `Executable=/Applications/Remote Working Desktop.app/Contents/MacOS/Remote Working Desktop
Identifier=Electron
Format=app bundle with Mach-O thin (x86_64)
CodeDirectory v=20400 size=513 flags=0x20002(adhoc,linker-signed) hashes=0+0 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements=none
`

const ADHOC_HARDENED = `Executable=/tmp/copy.app/Contents/MacOS/Remote Working Desktop
Identifier=io.remoteworking.desktop
CodeDirectory v=20400 size=4213 flags=0x10002(adhoc,runtime) hashes=121+7 location=embedded
Signature=adhoc
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=104
`

const DEVELOPER_ID = `Executable=/Applications/Remote Working Desktop.app/Contents/MacOS/Remote Working Desktop
Identifier=io.remoteworking.desktop
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=4213 flags=0x10000(runtime) hashes=121+7 location=embedded
Signature size=9016
Authority=Developer ID Application: German Beltran (AB12CD34EF)
Authority=Developer ID Certification Authority
TeamIdentifier=AB12CD34EF
Sealed Resources version=2 rules=13 files=104
Internal requirements count=1 size=196
`

describe('hasRealSignature', () => {
    it('rejects an unsigned binary', () => {
        expect(hasRealSignature(UNSIGNED)).toBe(false)
    })

    it('rejects the linker-signed stub (flags=0x20002, TeamIdentifier=not set)', () => {
        expect(hasRealSignature(LINKER_SIGNED)).toBe(false)
    })

    it('rejects an ad-hoc signature, which Squirrel.Mac does not accept either', () => {
        expect(hasRealSignature(ADHOC_HARDENED)).toBe(false)
    })

    it('accepts a Developer ID signature with hardened runtime', () => {
        expect(hasRealSignature(DEVELOPER_ID)).toBe(true)
    })
})

describe('inspectUpdatableRelease', () => {
    // The inspection looks at a real bundle before it believes codesign, so the fake
    // macOS probe points at an executable that exists on this machine: the test runner.
    const probeFor = (overrides: Partial<UpdatableReleaseProbe>): UpdatableReleaseProbe => ({
        isPackaged: true,
        platform: 'darwin',
        executable: process.execPath,
        describe: () => UNSIGNED,
        ...overrides,
    })

    it('keeps updates on for a packaged Windows install', () => {
        const status = inspectUpdatableRelease(probeFor({ platform: 'win32' }))
        expect(status.automaticUpdatesSupported).toBe(true)
        expect(status.reason).toBe('')
    })

    it('keeps updates on for a packaged Linux install', () => {
        const status = inspectUpdatableRelease(probeFor({ platform: 'linux' }))
        expect(status.automaticUpdatesSupported).toBe(true)
    })

    it('switches updates off for an unsigned packaged macOS build, with a reason', () => {
        const status = inspectUpdatableRelease(probeFor({}))
        expect(status.automaticUpdatesSupported).toBe(false)
        expect(status.reason).toContain('not code-signed')
        expect(status.reason).toContain('GitHub release')
    })

    it('switches updates back on when the bundle carries a Developer ID signature', () => {
        const status = inspectUpdatableRelease(probeFor({ describe: () => DEVELOPER_ID }))
        expect(status.automaticUpdatesSupported).toBe(true)
        expect(status.reason).toBe('')
    })

    it('leaves the update UI alone for dev and E2E runs, which are never packaged', () => {
        // e2e/tests/update-flow.spec.ts launches the unpackaged app and drives the
        // update controls, so an unpackaged run must report "supported".
        const status = inspectUpdatableRelease(probeFor({ isPackaged: false }))
        expect(status.automaticUpdatesSupported).toBe(true)
        expect(status.reason).toBe('')
    })

    it('reports unsigned when codesign finds nothing at all', () => {
        const status = inspectUpdatableRelease(
            probeFor({ executable: '/does/not/exist', describe: () => '' })
        )
        expect(status.automaticUpdatesSupported).toBe(false)
    })
})
