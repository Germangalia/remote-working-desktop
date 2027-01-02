import { computed, ref } from 'vue'
import { autoInstallUpdatesEnabled } from './settings.ts'

/**
 * Shared app-update state. Updates install automatically on quit; this state
 * drives the unobtrusive indicators (sidebar dot, settings section) that
 * replaced the fullscreen updater overlay.
 */
export const updateReady = ref(false)
export const updateVersion = ref<string | null>(null)
export const updateInstallsAutomatically = ref<boolean | null>(null)
// Set from the first Restart & Update click until the app quits; the quit can
// take a few seconds while activity data is saved.
export const installingUpdate = ref(false)

/**
 * Whether electron-updater can run in this install, and what to say when it
 * cannot. Ask the main process rather than guessing from the platform: it is the
 * one that inspects the bundle, so a signed build would show the update controls
 * again without a code change here. It starts as `null` — no answer yet — and the
 * update UI renders neither the controls nor the "this build cannot update itself"
 * copy until the answer arrives, so an unsigned macOS build never flashes controls
 * it would refuse a second later.
 */
export const automaticUpdatesSupported = ref<boolean | null>(null)
export const automaticUpdatesReason = ref('')
export const releasesUrl = ref('')

/**
 * What the GitHub release check found, for a build that cannot update itself.
 * Kept apart from `updateReady`: that one means "a file is on disk and electron-updater
 * will install it", and nothing is ever on disk here. This is a published release
 * and a link to it, so mixing the two would put a Restart & Update button on a
 * build that has no updater to press.
 */
export const releaseLatestVersion = ref<string | null>(null)
export const releaseUpdateAvailable = ref(false)
export const releaseDownloadUrl = ref('')
/** Set while Settings waits on GitHub for the manual check. */
export const checkingRelease = ref(false)
/**
 * Set when a check the user asked for could not answer. A background check that
 * fails stays silent; a click deserves to know that nothing was found rather than
 * looking like the app is up to date.
 */
export const releaseCheckError = ref('')

function applyReleaseCheck(result: {
    latestVersion?: string
    updateAvailable: boolean
    downloadUrl?: string
}) {
    releaseLatestVersion.value = result.latestVersion ?? null
    releaseUpdateAvailable.value = result.updateAvailable
    releaseDownloadUrl.value = result.downloadUrl ?? ''
    releaseCheckError.value = ''
}

/**
 * Read the answer a startup or login check already got, without asking GitHub again.
 * Settings calls this when it opens: the check fired before the window existed, and
 * re-running it just to fill in one line would hit GitHub on every visit.
 *
 * A failed background check is not applied: there is nothing to show for it, and a
 * version an earlier check found should not vanish because GitHub timed out at boot.
 */
export async function loadLastReleaseCheck() {
    const result = await window.electronAPI.getReleaseCheckResult()
    if (result?.success) applyReleaseCheck(result)
}

/**
 * Ask GitHub for the newest release, from the button in Settings. Returns whether
 * a newer one exists, so the caller can keep the button honest about what it found.
 */
export async function checkForNewRelease() {
    if (checkingRelease.value) return releaseUpdateAvailable.value
    checkingRelease.value = true
    releaseCheckError.value = ''
    try {
        const result = await window.electronAPI.checkForNewRelease()
        if (result?.success) {
            applyReleaseCheck(result)
        } else {
            releaseCheckError.value = result?.error || 'Could not check GitHub for a new release.'
        }
        return releaseUpdateAvailable.value
    } finally {
        checkingRelease.value = false
    }
}

/**
 * What a ready update says about how it will land. The download happened under
 * whatever preference was set then, so the wording has to follow that snapshot
 * rather than the switch as it stands now. Both surfaces (the sidebar popover and
 * Settings) show the same two sentences, so they live here.
 */
export const updateInstallMessage = computed(() =>
    updateInstallsAutomatically.value
        ? 'It installs automatically when you quit the app.'
        : 'Automatic installation was off when this update downloaded. Use Restart & Update.'
)

/**
 * True when the auto-install switch has moved since this update was downloaded -
 * the moment needs saying, because the change does not apply to what is already
 * sitting on disk.
 */
export const updatePreferenceChanged = computed(
    () =>
        updateInstallsAutomatically.value !== null &&
        autoInstallUpdatesEnabled.value !== updateInstallsAutomatically.value
)

export function installUpdate() {
    if (installingUpdate.value) return
    installingUpdate.value = true
    window.electronAPI.installUpdate()
}

let initialized = false

export function initializeAppUpdateState() {
    if (initialized) return
    initialized = true

    window.electronAPI.onUpdateDownloaded((update) => {
        updateReady.value = true
        updateVersion.value = update.version ?? null
        updateInstallsAutomatically.value = update.installsAutomatically
    })

    // A failed install leaves the app running, so allow another attempt.
    window.electronAPI.onAutoUpdaterError(async () => {
        installingUpdate.value = false
    })

    // A startup or login check that found a published release. It arrives while the
    // app is already open, so it lands in the same state Settings reads back.
    window.electronAPI.onUpdateAvailableFromGitHub((info) => {
        applyReleaseCheck(info)
        if (info.releasesUrl) releasesUrl.value = info.releasesUrl
    })

    // Ask the main process whether this install can update itself at all. On a
    // macOS build published unsigned it cannot, and every update control in the
    // UI is replaced by the reason plus the release page.
    void window.electronAPI
        .getUpdateSupport()
        .then((support) => {
            automaticUpdatesSupported.value = support.automaticUpdatesSupported
            automaticUpdatesReason.value = support.reason
            releasesUrl.value = support.releasesUrl
        })
        .catch(() => {
            // Never hide the controls on a failed lookup: an update that the user
            // could have installed silently becomes invisible.
            automaticUpdatesSupported.value = true
        })

    // Launch-time update check (previously triggered by the overlay). Flathub
    // handles updates for the Flatpak build.
    if (!window.electronAPI.isFlatpak) {
        window.electronAPI.updateAutoUpdater()
    }
}
