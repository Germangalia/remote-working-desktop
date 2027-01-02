import { app, ipcMain } from 'electron'
import log from 'electron-log'
import { isE2ETesting, isFlatpak } from './env'
import { getMainWindow } from './mainWindow'
import { getReleasesUrl } from './updatableRelease'

const GITHUB_OWNER = 'Germangalia'
const GITHUB_REPO = 'remote-working-desktop'

/** What a manual check answers to the renderer. */
export interface ReleaseCheckResult {
    success: boolean
    /** Version installed in this app, as reported by the package. */
    currentVersion: string
    /** Newest published version, when the API answered. */
    latestVersion?: string
    /** True only when `latestVersion` is genuinely newer than `currentVersion`. */
    updateAvailable: boolean
    /** Direct link to the installer for this platform, when one matches. */
    downloadUrl?: string
    /** The release page, so a failed match still leaves somewhere to go. */
    releasesUrl: string
    error?: string
}

interface ReleaseAsset {
    name: string
    browserDownloadUrl: string
}

interface GitHubReleaseAsset {
    name: string
    browser_download_url: string
}

interface ReleaseApiResponse {
    tag_name: string
    draft?: boolean
    prerelease?: boolean
    assets?: GitHubReleaseAsset[]
}

function mapAssets(assets: GitHubReleaseAsset[] | undefined): ReleaseAsset[] {
    return (assets ?? []).map((asset) => ({
        name: asset.name,
        browserDownloadUrl: asset.browser_download_url,
    }))
}

/**
 * The updater can be blocked in three ways at once, and the release check shares
 * the answer: the Flatpak build is updated by Flathub, the E2E run must not touch
 * GitHub, and an unsigned macOS build has no updater to talk about — but that one
 * is exactly why the release check exists. It is kept separate from
 * `automaticUpdatesAllowed()` on purpose: the two questions are "can this app
 * replace itself" and "is there a newer release to point at".
 */
function releaseCheckAllowed(): boolean {
    return !isFlatpak() && !isE2ETesting()
}

/**
 * Release numbers as they appear in this project: `0.0.71`, `0.0.70-beta.13`.
 * `semver` is deliberately not a dependency — the main-process bundle externalises
 * its deps, and a plain numeric comparison is all the version scheme needs.
 *
 * Comparison is numeric segment by segment, so `0.0.10` is newer than `0.0.9` — a
 * plain string sort would rank them the other way round. A prerelease
 * (`-beta.13`) sorts below its own base release: the Stable channel should prefer
 * `0.0.71` over `0.0.71-beta.2`, which is also what the release CI publishes.
 */
export function compareVersions(a: string, b: string): number {
    const left = splitVersion(a)
    const right = splitVersion(b)
    const length = Math.max(left.core.length, right.core.length)

    for (let index = 0; index < length; index++) {
        const diff = (left.core[index] ?? 0) - (right.core[index] ?? 0)
        if (diff !== 0) return diff > 0 ? 1 : -1
    }

    // Same core version: a prerelease is the earlier of the two.
    if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
    if (left.prerelease.length === 0) return 1
    if (right.prerelease.length === 0) return -1

    const tagLength = Math.max(left.prerelease.length, right.prerelease.length)
    for (let index = 0; index < tagLength; index++) {
        const leftTag = left.prerelease[index]
        const rightTag = right.prerelease[index]
        if (leftTag === undefined) return -1
        if (rightTag === undefined) return 1
        if (leftTag !== rightTag) return leftTag > rightTag ? 1 : -1
    }

    return 0
}

function splitVersion(version: string): { core: number[]; prerelease: number[] } {
    const [corePart, prereleasePart] = String(version).replace(/^v/, '').split('-', 2)
    const core = (corePart ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0)
    const prerelease = prereleasePart
        ? prereleasePart.split('.').map((part) => Number.parseInt(part, 10) || 0)
        : []
    return { core, prerelease }
}

/**
 * Which asset a person on this machine should download. The names come straight
 * from electron-builder's `artifactName` in electron-builder.yml and from README,
 * so the app never points at a file the release does not contain — Linux publishes
 * deb / rpm / tar.gz and no AppImage.
 *
 * On macOS both the `.dmg` and the `.zip` are published; the `.dmg` is the one the
 * README describes, so it wins when both are there.
 */
export function pickDownloadUrl(
    assets: ReleaseAsset[],
    platform: NodeJS.Platform,
    arch: NodeJS.Architecture
): string {
    // `process.arch` is arm64 even where the package name spells it aarch64, which
    // is why the RPM candidate below is spelled that way.
    const armLike = arch === 'arm64'
    const candidates =
        platform === 'darwin'
            ? armLike
                ? ['remoteworking-arm64.dmg', 'remoteworking-arm64.zip']
                : ['remoteworking-x64.dmg', 'remoteworking-x64.zip']
            : platform === 'win32'
              ? armLike
                  ? ['remoteworking-setup-arm64.exe']
                  : ['remoteworking-setup-x64.exe']
              : platform === 'linux'
                ? armLike
                    ? [
                          'remoteworking-arm64.deb',
                          'remoteworking-aarch64.rpm',
                          'remoteworking-arm64.tar.gz',
                      ]
                    : [
                          'remoteworking-amd64.deb',
                          'remoteworking-x86_64.rpm',
                          'remoteworking-x64.tar.gz',
                      ]
                : []

    for (const name of candidates) {
        const match = assets.find((asset) => asset.name === name)
        if (match) return match.browserDownloadUrl
    }

    return ''
}

/**
 * Ask GitHub for the newest published release. `latest` answers with the newest
 * non-draft, non-prerelease release, which is the release page's "Latest" card —
 * the same one a person would land on. A prerelease-only repository has no
 * `latest`, so a beta build falls back to the releases list and picks the newest
 * tag itself.
 */
export async function fetchLatestRelease(
    fetchImpl: typeof fetch = fetch
): Promise<{ version: string; assets: ReleaseAsset[] } | null> {
    const apiBase = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
    const headers = { Accept: 'application/vnd.github+json' }

    const latest = await fetchImpl(`${apiBase}/latest`, { headers })
    if (latest.ok) {
        const release = (await latest.json()) as ReleaseApiResponse
        if (!release.draft && release.tag_name) {
            return { version: normalizeVersion(release.tag_name), assets: mapAssets(release.assets) }
        }
    }

    const all = await fetchImpl(`${apiBase}?per_page=100`, { headers })
    if (!all.ok) return null
    const releases = (await all.json()) as ReleaseApiResponse[]
    if (!Array.isArray(releases)) return null

    let newest: { version: string; assets: ReleaseAsset[] } | null = null
    for (const release of releases) {
        if (release.draft || !release.tag_name) continue
        const candidate = {
            version: normalizeVersion(release.tag_name),
            assets: mapAssets(release.assets),
        }
        if (newest === null || compareVersions(candidate.version, newest.version) > 0) {
            newest = candidate
        }
    }

    return newest
}

function normalizeVersion(tag: string): string {
    return tag.replace(/^v/, '')
}

/**
 * The last answer, so a check that finished before the renderer had attached its
 * listener is not lost. The startup check races the window: GitHub usually answers
 * after Vue mounts, but "usually" is not a contract, and a result nobody can read
 * might as well not have happened.
 */
let lastResult: ReleaseCheckResult | null = null

function rememberResult(result: ReleaseCheckResult): ReleaseCheckResult {
    lastResult = result
    return result
}

/** What the renderer can read back without starting another network call. */
export function getLastReleaseCheck(): ReleaseCheckResult | null {
    return lastResult
}

/**
 * Look for a newer published release and tell the window about it. It never
 * downloads and never installs: on a build whose updater is off, the honest
 * outcome is "there is a 0.0.72, here is the file for your machine", and the
 * install stays the user's own doing through the browser.
 *
 * Silent unless something is actually newer. A check that finds nothing — or fails
 * — logs and returns, so a launch nobody asked about cannot put an error on screen.
 */
export async function runReleaseCheck(
    source: string,
    fetchImpl: typeof fetch = fetch
): Promise<ReleaseCheckResult> {
    // The version the package itself reports: release CI stamps package.json from
    // the tag, so a packaged build answers with the release number it came from.
    const currentVersion = normalizeVersion(app.getVersion())
    const releases = getReleasesUrl()

    if (!releaseCheckAllowed()) {
        log.info(`[updater] release check (${source}) skipped: this install is updated elsewhere`)
        return rememberResult({
            success: false,
            currentVersion,
            updateAvailable: false,
            releasesUrl: releases,
        })
    }

    try {
        const latest = await fetchLatestRelease(fetchImpl)
        if (latest === null) {
            log.warn(`[updater] release check (${source}) found no published release`)
            return rememberResult({
                success: false,
                currentVersion,
                updateAvailable: false,
                releasesUrl: releases,
            })
        }

        const updateAvailable = compareVersions(latest.version, currentVersion) > 0
        const pickedUrl = updateAvailable
            ? pickDownloadUrl(latest.assets, process.platform, process.arch)
            : ''
        // The link goes straight into an <a href> in Settings, so it has to be one
        // of this project's own release files. The asset list arrives from the API,
        // and a link to somewhere else is not something the app should hand over.
        const downloadUrl = isProjectReleaseUrl(pickedUrl) ? pickedUrl : ''
        if (updateAvailable && downloadUrl === '') {
            log.warn(
                `[updater] release check (${source}): ${latest.version} has no downloadable ` +
                    'asset for this platform'
            )
        }

        log.info(
            `[updater] release check (${source}): installed ${currentVersion}, ` +
                `latest ${latest.version}, update ${updateAvailable ? 'available' : 'not available'}`
        )

        const result: ReleaseCheckResult = {
            success: true,
            currentVersion,
            latestVersion: latest.version,
            updateAvailable,
            downloadUrl,
            releasesUrl: releases,
        }

        if (updateAvailable) notifyUpdateAvailable(result)
        return rememberResult(result)
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error(`[updater] release check (${source}) failed: ${message}`)
        return rememberResult({
            success: false,
            currentVersion,
            updateAvailable: false,
            releasesUrl: releases,
        })
    }
}

function notifyUpdateAvailable(result: ReleaseCheckResult): void {
    const window = getMainWindow()
    if (window === null || window.isDestroyed()) return
    window.webContents.send('updateAvailableFromGitHub', {
        currentVersion: result.currentVersion,
        latestVersion: result.latestVersion,
        updateAvailable: result.updateAvailable,
        downloadUrl: result.downloadUrl,
        releasesUrl: result.releasesUrl,
    })
}

/**
 * Register the release-check IPC. Like the updater handlers, this runs once: a
 * second `ipcMain.handle` on the same channel throws, and `createWindow()` is not
 * the only path that can bring the app back up (macOS "activate").
 */
let releaseCheckIpcRegistered = false

export function registerReleaseCheckHandlers(): void {
    if (releaseCheckIpcRegistered) return
    releaseCheckIpcRegistered = true

    ipcMain.handle('checkForNewRelease', () => runReleaseCheck('manual'))

    // The startup check races the window: GitHub usually answers after Vue mounts,
    // so Settings can read the answer that already happened instead of asking
    // GitHub a second time just to fill in a line of text.
    ipcMain.handle('getReleaseCheckResult', () => getLastReleaseCheck())
}

function isProjectReleaseUrl(url: string | undefined): boolean {
    return (
        typeof url === 'string' &&
        url.startsWith(`https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`)
    )
}
