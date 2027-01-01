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
