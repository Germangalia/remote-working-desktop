import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    version: '0.0.70',
    handles: new Map<string, () => unknown>(),
    window: null as null | {
        isDestroyed: () => boolean
        webContents: { send: ReturnType<typeof vi.fn> }
    },
}))

vi.mock('electron', () => ({
    app: { getVersion: () => mocks.version },
    ipcMain: {
        handle: (channel: string, handler: () => unknown) => {
            mocks.handles.set(channel, handler)
        },
    },
}))

vi.mock('electron-log', () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

vi.mock('../mainWindow', () => ({
    getMainWindow: () => mocks.window,
}))

import {
    compareVersions,
    getLastReleaseCheck,
    pickDownloadUrl,
    registerReleaseCheckHandlers,
    runReleaseCheck,
} from '../releaseCheck'

const RELEASES_PREFIX = 'https://github.com/Germangalia/remote-working-desktop/releases/download/'

/** One asset per platform/arch this project publishes, so a check always finds the right one. */
const EVERY_ASSET = [
    'remoteworking-arm64.dmg',
    'remoteworking-arm64.zip',
    'remoteworking-x64.dmg',
    'remoteworking-x64.zip',
    'remoteworking-setup-arm64.exe',
    'remoteworking-setup-x64.exe',
    'remoteworking-amd64.deb',
    'remoteworking-arm64.deb',
    'remoteworking-aarch64.rpm',
    'remoteworking-arm64.tar.gz',
    'remoteworking-x86_64.rpm',
    'remoteworking-x64.tar.gz',
].map((name) => ({ name, browserDownloadUrl: `${RELEASES_PREFIX}v0.0.71/${name}` }))

function asset(name: string, url = `${RELEASES_PREFIX}v0.0.71/${name}`) {
    return { name, browserDownloadUrl: url }
}

/** GitHub's API spells the asset URL `browser_download_url`; the code maps it. */
function apiAsset(name: string, url = `${RELEASES_PREFIX}v0.0.71/${name}`) {
    return { name, browser_download_url: url }
}

function everyApiAsset() {
    return EVERY_ASSET.map((item) => ({
        name: item.name,
        browser_download_url: item.browserDownloadUrl,
    }))
}

/** A copy, so no test can reach into another test's asset list. */
function everyAsset() {
    return EVERY_ASSET.map((item) => ({ ...item }))
}

/** A fetch stub answering the two calls releaseCheck makes, keyed by URL. */
function fetchWith({
    latest,
    list,
}: {
    latest?: { ok: boolean; body?: unknown }
    list?: { ok: boolean; body?: unknown }
}) {
    return vi.fn(async (url: string) => {
        const answer = String(url).includes('/latest') ? latest : list
        if (!answer) return { ok: false, json: async () => null }
        return { ok: answer.ok, json: async () => answer.body }
    }) as unknown as typeof fetch
}

function windowSpy() {
    mocks.window = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    return mocks.window
}

beforeEach(() => {
    mocks.version = '0.0.70'
    mocks.window = null
    delete process.env.FLATPAK_ID
    delete process.env.E2E_TESTING
})

describe('compareVersions', () => {
    it('compares each segment as a number, not as text', () => {
        // A string sort would rank these the other way round.
        expect(compareVersions('0.0.10', '0.0.9')).toBe(1)
        expect(compareVersions('0.0.9', '0.0.10')).toBe(-1)
        expect(compareVersions('0.10.0', '0.9.0')).toBe(1)
    })

    it('ignores the leading v a git tag carries', () => {
        expect(compareVersions('v0.0.71', '0.0.71')).toBe(0)
    })

    it('ranks a release above its own prerelease', () => {
        expect(compareVersions('0.0.71', '0.0.71-beta.2')).toBe(1)
        expect(compareVersions('0.0.71-beta.2', '0.0.71')).toBe(-1)
    })

    it('ranks prereleases against each other', () => {
        expect(compareVersions('0.0.71-beta.13', '0.0.71-beta.2')).toBe(1)
        expect(compareVersions('0.0.71-beta.2', '0.0.71-beta.2')).toBe(0)
    })

    it('reads a prerelease of an older release as older', () => {
        expect(compareVersions('0.0.71', '0.0.70-beta.13')).toBe(1)
    })

    it('pads a shorter version with zeros', () => {
        expect(compareVersions('0.0.71.1', '0.0.71')).toBe(1)
        expect(compareVersions('0.0', '0.0.0')).toBe(0)
    })
})

describe('pickDownloadUrl', () => {
    it('prefers the dmg on macOS, which is what the README describes', () => {
        expect(pickDownloadUrl(everyAsset(), 'darwin', 'arm64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-arm64.dmg`
        )
        expect(pickDownloadUrl(everyAsset(), 'darwin', 'x64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-x64.dmg`
        )
    })

    it('falls back to the zip when a macOS release has no dmg', () => {
        const onlyZip = [asset('remoteworking-arm64.zip')]
        expect(pickDownloadUrl(onlyZip, 'darwin', 'arm64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-arm64.zip`
        )
    })

    it('picks the nsis installer on Windows', () => {
        expect(pickDownloadUrl(everyAsset(), 'win32', 'x64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-setup-x64.exe`
        )
        expect(pickDownloadUrl(everyAsset(), 'win32', 'arm64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-setup-arm64.exe`
        )
    })

    it('picks the deb on Linux, and never an AppImage', () => {
        expect(pickDownloadUrl(everyAsset(), 'linux', 'x64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-amd64.deb`
        )
        expect(pickDownloadUrl(everyAsset(), 'linux', 'arm64')).toBe(
            `${RELEASES_PREFIX}v0.0.71/remoteworking-arm64.deb`
        )
        const appImageOnly = [asset('remoteworking-x86_64.AppImage')]
        expect(pickDownloadUrl(appImageOnly, 'linux', 'x64')).toBe('')
    })

    it('says nothing for a platform it has no package for', () => {
        expect(pickDownloadUrl(everyAsset(), 'freebsd', 'x64')).toBe('')
        expect(pickDownloadUrl([], 'darwin', 'arm64')).toBe('')
    })
})

describe('runReleaseCheck', () => {
    it('stays off inside a Flatpak, where Flathub does the updating', async () => {
        process.env.FLATPAK_ID = 'io.remoteworking.Remoteworking'
        const fetchImpl = fetchWith({ latest: { ok: true, body: { tag_name: 'v0.0.71' } } })

        const result = await runReleaseCheck('startup', fetchImpl)

        expect(result.success).toBe(false)
        expect(result.updateAvailable).toBe(false)
        expect(result.releasesUrl).toBe(
            'https://github.com/Germangalia/remote-working-desktop/releases'
        )
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('stays off under E2E, where the suite must not reach GitHub', async () => {
        process.env.E2E_TESTING = 'true'
        const fetchImpl = fetchWith({ latest: { ok: true, body: { tag_name: 'v0.0.71' } } })

        const result = await runReleaseCheck('login', fetchImpl)

        expect(result.success).toBe(false)
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('reports the newer release and the installer for this machine', async () => {
        const window = windowSpy()
        const fetchImpl = fetchWith({
            latest: {
                ok: true,
                body: { tag_name: 'v0.0.71', draft: false, assets: everyApiAsset() },
            },
        })

        const result = await runReleaseCheck('manual', fetchImpl)

        expect(result).toMatchObject({
            success: true,
            currentVersion: '0.0.70',
            latestVersion: '0.0.71',
            updateAvailable: true,
        })
        expect(result.downloadUrl?.startsWith(RELEASES_PREFIX)).toBe(true)
        expect(window.webContents.send).toHaveBeenCalledWith(
            'updateAvailableFromGitHub',
            expect.objectContaining({ latestVersion: '0.0.71' })
        )
    })

    it('says nothing when the installed version is already the newest', async () => {
        mocks.version = '0.0.71'
        const window = windowSpy()
        const fetchImpl = fetchWith({
            latest: { ok: true, body: { tag_name: 'v0.0.71', assets: everyApiAsset() } },
        })

        const result = await runReleaseCheck('startup', fetchImpl)

        expect(result.updateAvailable).toBe(false)
        expect(result.downloadUrl).toBe('')
        expect(window.webContents.send).not.toHaveBeenCalled()
    })

    it('accepts a prerelease ahead of the release it came from', async () => {
        mocks.version = '0.0.71-beta.2'
        const fetchImpl = fetchWith({
            latest: { ok: false },
            list: {
                ok: true,
                body: [
                    { tag_name: 'v0.0.71-beta.13', prerelease: true, assets: everyApiAsset() },
                    { tag_name: 'v0.0.71-beta.2', prerelease: true },
                ],
            },
        })

        const result = await runReleaseCheck('manual', fetchImpl)

        // /latest answers 404 for a prerelease-only repository, so the fallback list
        // has to pick the newer prerelease itself.
        expect(result.latestVersion).toBe('0.0.71-beta.13')
        expect(result.updateAvailable).toBe(true)
    })

    it('leaves the link out when the newer release has nothing for this machine', async () => {
        const fetchImpl = fetchWith({
            latest: {
                ok: true,
                body: { tag_name: 'v0.0.71', assets: [apiAsset('remoteworking-x86_64.AppImage')] },
            },
        })

        const result = await runReleaseCheck('startup', fetchImpl)

        expect(result.updateAvailable).toBe(true)
        expect(result.downloadUrl).toBe('')
        // Still worth showing: the release page carries whatever it published.
        expect(result.releasesUrl).toContain('/releases')
    })

    it('refuses a download link that points outside this project', async () => {
        const fetchImpl = fetchWith({
            latest: {
                ok: true,
                body: {
                    tag_name: 'v0.0.71',
                    assets: EVERY_ASSET.map((a) =>
                        apiAsset(a.name, 'https://mirror.example.com/remote-working-desktop.dmg')
                    ),
                },
            },
        })

        const result = await runReleaseCheck('manual', fetchImpl)

        expect(result.updateAvailable).toBe(true)
        expect(result.downloadUrl).toBe('')
    })

    it('reports a failed lookup without claiming the app is up to date', async () => {
        const window = windowSpy()
        const fetchImpl = fetchWith({ latest: { ok: false }, list: { ok: false } })

        const result = await runReleaseCheck('manual', fetchImpl)

        expect(result.success).toBe(false)
        expect(result.updateAvailable).toBe(false)
        expect(result.latestVersion).toBeUndefined()
        expect(window.webContents.send).not.toHaveBeenCalled()
    })

    it('survives a network error', async () => {
        const fetchImpl = vi.fn(async () => {
            throw new Error('fetch failed')
        }) as unknown as typeof fetch

        const result = await runReleaseCheck('login', fetchImpl)

        expect(result.success).toBe(false)
        expect(result.updateAvailable).toBe(false)
    })

    it('remembers the last answer for the renderer to read back', async () => {
        const found = fetchWith({
            latest: { ok: true, body: { tag_name: 'v0.0.71', assets: everyApiAsset() } },
        })
        const broken = fetchWith({ latest: { ok: false }, list: { ok: false } })

        await runReleaseCheck('startup', found)
        expect(getLastReleaseCheck()).toMatchObject({ latestVersion: '0.0.71' })

        // A check that found nothing replaces it. Settings asks GitHub once, on
        // startup, and reads the answer back on every visit — so the memo has to
        // hold what the newest check actually saw.
        await runReleaseCheck('manual', broken)
        expect(getLastReleaseCheck()).toMatchObject({ success: false })
    })
})

describe('registerReleaseCheckHandlers', () => {
    it('registers both channels once, because a second handle throws', () => {
        registerReleaseCheckHandlers()
        const channels = [...mocks.handles.keys()]
        expect(channels).toContain('checkForNewRelease')
        expect(channels).toContain('getReleaseCheckResult')

        registerReleaseCheckHandlers()
        expect([...mocks.handles.keys()]).toEqual(channels)
    })

    it('answers getReleaseCheckResult from the memo, with no new request', async () => {
        registerReleaseCheckHandlers()
        const fetchImpl = fetchWith({
            latest: { ok: true, body: { tag_name: 'v0.0.71', assets: everyApiAsset() } },
        })
        await runReleaseCheck('startup', fetchImpl)

        const answer = await mocks.handles.get('getReleaseCheckResult')?.()

        expect(answer).toMatchObject({ latestVersion: '0.0.71' })
    })
})
