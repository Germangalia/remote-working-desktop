<script setup lang="ts">
import {
    Button,
    PrimaryButton,
    SecondaryButton,
    LoadingSpinner,
    Modal,
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuItem,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    TextInput,
} from '@solidtime/ui'
import { themeSetting } from '../utils/theme.ts'
import { groupSimilarSessionsSetting } from '../utils/timeEntryGrouping.ts'
import { usePreferredColorScheme } from '@vueuse/core'
import {
    isWidgetActivated,
    isTrayTimerActivated,
    idleDetectionEnabled,
    idleThresholdMinutes,
    activityTrackingEnabled,
    updateChannel,
    autoInstallUpdatesEnabled,
    activityRetentionDays,
} from '../utils/settings.ts'
import {
    automaticUpdatesReason,
    automaticUpdatesSupported,
    checkForNewRelease,
    checkingRelease,
    installUpdate,
    installingUpdate,
    loadLastReleaseCheck,
    releaseCheckError,
    releaseDownloadUrl,
    releaseLatestVersion,
    releaseUpdateAvailable,
    releasesUrl,
    updateInstallMessage,
    updatePreferenceChanged,
    updateReady,
    updateVersion,
} from '../utils/appUpdate.ts'
import { useQuery } from '@tanstack/vue-query'
import { getMe } from '../utils/me'
import {
    useDeleteAllWindowActivitiesMutation,
    useDeleteWindowActivitiesInRangeMutation,
    useDeleteAllActivityPeriodsMutation,
    useDeleteActivityPeriodsInRangeMutation,
    useClearIconCacheMutation,
} from '../utils/windowActivities.ts'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dayjs } from '../utils/dayjs.ts'
import {
    ArrowPathIcon,
    CircleStackIcon,
    ComputerDesktopIcon,
    EllipsisVerticalIcon,
    PaintBrushIcon,
    UserCircleIcon,
} from '@heroicons/vue/24/outline'
import SettingsGroup from '../components/SettingsGroup.vue'
import SettingsRow from '../components/SettingsRow.vue'
import ActivityRulesSection from '../components/ActivityRulesSection.vue'
import GnomeExtensionSetup from '../components/GnomeExtensionSetup.vue'
import type { XWinExtensionStatus } from '../../../preload/interface'

const isFlatpak = window.electronAPI.isFlatpak
const preferredColor = usePreferredColorScheme()

const {
    data,
    isPending: isFetchingData,
    isError: accountLookupFailed,
} = useQuery({
    queryKey: ['me'],
    queryFn: () => getMe(),
})

const appVersion = ref('')
const checkingForUpdate = ref(false)
const downloadingUpdate = ref(false)
// How the last check the user asked for ended. Both answers are temporary, so one
// timer owns both: a failed check that follows a "nothing found" replaces that line
// instead of leaving two messages stacked under the button.
const updateCheckOutcome = ref<'notAvailable' | 'failed' | ''>('')
let updateCheckOutcomeTimer: ReturnType<typeof setTimeout> | undefined

function reportUpdateOutcome(outcome: 'notAvailable' | 'failed') {
    clearTimeout(updateCheckOutcomeTimer)
    updateCheckOutcome.value = outcome
    updateCheckOutcomeTimer = setTimeout(() => {
        updateCheckOutcome.value = ''
    }, 5000)
}

// True while the manual "Update now" call is running in the main process.
const updatingNow = ref(false)
const updateNowError = ref('')
const showPermissionModal = ref(false)
const showManualInstructionsModal = ref(false)

const hasPermission = ref(false)
// Nothing about this row is known until the main process answers: not the support
// note, not whether the switch may be used. Starting out as "supported" shows a
// clickable switch for a few frames on Linux platforms that cannot track at all,
// and a click there turns tracking on and opens the permission modal.
const activityTrackingSupportKnown = ref(false)
const activityTrackingSupported = ref(true)
const activityTrackingUnsupportedReason = ref('')
const showDeleteWindowActivitiesModal = ref(false)
const showDeleteActivityPeriodsModal = ref(false)
const showDeleteIconCacheModal = ref(false)
const xWinExtensionStatus = ref<XWinExtensionStatus | null>(null)
const xWinBusy = ref<'check' | 'install' | 'enable' | null>(null)
const xWinActionError = ref<string | null>(null)
const myData = computed(() => data.value?.data)

// Google OAuth credentials, stored encrypted by the main process. The renderer
// only ever sees a masked client-id hint; the secret never crosses IPC.
const oauthClientIdHint = ref<string | null>(null)
const showOauthEditor = ref(false)
const oauthClientId = ref('')
const oauthClientSecret = ref('')
const oauthSaving = ref(false)
const oauthMessage = ref('')

async function loadOauthClientIdHint(): Promise<void> {
    const res = await window.electronAPI.getOauthClientIdHint()
    if (res.success) oauthClientIdHint.value = res.data
}

// Whether an authenticator app is enrolled, for display only: the secret itself
// never comes back over IPC, and resetting it is the only way to swap phones.
const totpConfigured = ref(false)
const showResetTotpModal = ref(false)
const resettingTotp = ref(false)
const resetTotpError = ref('')

function openResetTotpModal(): void {
    resetTotpError.value = ''
    showResetTotpModal.value = true
}

async function confirmResetTotp(): Promise<void> {
    resettingTotp.value = true
    resetTotpError.value = ''
    try {
        const res = await window.electronAPI.resetTotp2FA()
        if (!res.success) {
            resetTotpError.value = res.error
            return
        }
        // Success ends the session, and the main process pushes the sign-in
        // screen over us. Staying in the modal would only be a flash.
        showResetTotpModal.value = false
    } finally {
        resettingTotp.value = false
    }
}

// Signing out ends the session in the main process, which pushes the gate back
// to the sign-in screen. Nothing on this computer is deleted, so it is one click.
const signingOut = ref(false)
const signOutError = ref('')

async function signOut(): Promise<void> {
    signingOut.value = true
    signOutError.value = ''
    try {
        const res = await window.electronAPI.signOut()
        if (!res.success) signOutError.value = res.error
        // On success the main process pushes the sign-in screen; this page is gone.
    } finally {
        signingOut.value = false
    }
}

async function saveOauthCredentials(): Promise<void> {
    oauthSaving.value = true
    oauthMessage.value = ''
    try {
        const res = await window.electronAPI.saveOauthCredentials({
            clientId: oauthClientId.value.trim(),
            clientSecret: oauthClientSecret.value.trim(),
        })
        if (!res.success) {
            oauthMessage.value = res.error
            return
        }
        showOauthEditor.value = false
        oauthClientId.value = ''
        oauthClientSecret.value = ''
        await loadOauthClientIdHint()
    } finally {
        oauthSaving.value = false
    }
}
const activityTrackingToggleDisabled = computed(
    () =>
        !activityTrackingSupportKnown.value ||
        (!activityTrackingSupported.value && !activityTrackingEnabled.value)
)
const { mutate: deleteAllWindowActivities, isPending: isDeletingWindowActivities } =
    useDeleteAllWindowActivitiesMutation()
const { mutate: deleteWindowActivitiesInRange, isPending: isDeletingWindowActivitiesRange } =
    useDeleteWindowActivitiesInRangeMutation()
const { mutate: deleteAllActivityPeriods, isPending: isDeletingActivityPeriods } =
    useDeleteAllActivityPeriodsMutation()
const { mutate: deleteActivityPeriodsInRange, isPending: isDeletingActivityPeriodsRange } =
    useDeleteActivityPeriodsInRangeMutation()
const { mutate: clearIconCache, isPending: isDeletingIconCache } = useClearIconCacheMutation()

// Time-range dropdown state
// Select values are strings; the setting is a number of days, 0 for forever
const ACTIVITY_RETENTION_OPTIONS = [
    { value: '30', label: '1 month' },
    { value: '90', label: '3 months' },
    { value: '180', label: '6 months' },
    { value: '365', label: '1 year' },
    { value: '0', label: 'Forever' },
]
const activityRetentionModel = computed({
    get: () => String(activityRetentionDays.value),
    set: (value: string) => (activityRetentionDays.value = Number(value)),
})

const showWindowActivitiesDropdown = ref(false)
const showActivityPeriodsDropdown = ref(false)

// Time-range delete modal state
const showDeleteWindowActivitiesRangeModal = ref(false)
const showDeleteActivityPeriodsRangeModal = ref(false)
const selectedRangeLabel = ref('')
const selectedRangeStart = ref('')
const selectedRangeEnd = ref('')

type TimeRangeOption = { label: string; minutes: number }

const timeRangeOptions: TimeRangeOption[] = [
    { label: 'Last 15 minutes', minutes: 15 },
    { label: 'Last hour', minutes: 60 },
    { label: 'Last 24 hours', minutes: 60 * 24 },
    { label: 'Last 7 days', minutes: 60 * 24 * 7 },
    { label: 'Last 4 weeks', minutes: 60 * 24 * 28 },
]

function computeRange(minutes: number) {
    const end = dayjs().utc().format()
    const start = dayjs().subtract(minutes, 'minutes').utc().format()
    return { start, end }
}

/**
 * Why the last delete attempt failed, per confirmation modal. A delete that fails
 * has to stay on screen with the reason: closing the modal made it look like the
 * data was gone.
 */
const deleteErrors = ref<Record<string, string>>({})

function clearDeleteError(key: string): void {
    if (deleteErrors.value[key]) {
        const rest = { ...deleteErrors.value }
        delete rest[key]
        deleteErrors.value = rest
    }
}

function openWindowActivitiesModal(): void {
    clearDeleteError('windowActivities')
    showDeleteWindowActivitiesModal.value = true
}

function openActivityPeriodsModal(): void {
    clearDeleteError('activityPeriods')
    showDeleteActivityPeriodsModal.value = true
}

function openIconCacheModal(): void {
    clearDeleteError('iconCache')
    showDeleteIconCacheModal.value = true
}

function deleteFailure(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback
}

function openWindowActivitiesRangeModal(option: TimeRangeOption) {
    const range = computeRange(option.minutes)
    selectedRangeLabel.value = option.label
    selectedRangeStart.value = range.start
    selectedRangeEnd.value = range.end
    clearDeleteError('windowActivitiesRange')
    showDeleteWindowActivitiesRangeModal.value = true
}

function openActivityPeriodsRangeModal(option: TimeRangeOption) {
    const range = computeRange(option.minutes)
    selectedRangeLabel.value = option.label
    selectedRangeStart.value = range.start
    selectedRangeEnd.value = range.end
    clearDeleteError('activityPeriodsRange')
    showDeleteActivityPeriodsRangeModal.value = true
}

function confirmDeleteWindowActivitiesRange() {
    deleteWindowActivitiesInRange(
        { start: selectedRangeStart.value, end: selectedRangeEnd.value },
        {
            onSuccess: () => (showDeleteWindowActivitiesRangeModal.value = false),
            onError: (error) => {
                deleteErrors.value.windowActivitiesRange = deleteFailure(
                    error,
                    'Could not delete window activities for this time range.'
                )
            },
        }
    )
}

function confirmDeleteActivityPeriodsRange() {
    deleteActivityPeriodsInRange(
        { start: selectedRangeStart.value, end: selectedRangeEnd.value },
        {
            onSuccess: () => (showDeleteActivityPeriodsRangeModal.value = false),
            onError: (error) => {
                deleteErrors.value.activityPeriodsRange = deleteFailure(
                    error,
                    'Could not delete activity periods for this time range.'
                )
            },
        }
    )
}

// Manual version selection (including downgrades)
type ReleaseInfo = { version: string; tag: string; prerelease: boolean; publishedAt: string }
const showVersionPicker = ref(false)
const releases = ref<ReleaseInfo[]>([])
const releasesError = ref('')
const loadingReleases = ref(false)
const selectedReleaseTag = ref('')
const downloadingVersion = ref(false)
// Everything except what is already installed. The picker is the escape hatch from
// the channel rule - a Stable user who wants a beta on purpose can have one, and
// each beta is labelled as such. The channel setting still decides what the
// automatic checks pick up.
const availableReleases = computed(() =>
    releases.value.filter((release) => release.version !== appVersion.value)
)

watch(availableReleases, (available) => {
    if (!available.some((release) => release.tag === selectedReleaseTag.value)) {
        selectedReleaseTag.value = ''
    }
})

async function openVersionPicker() {
    // Every open starts clean: a message left from an earlier attempt would
    // otherwise reappear over a list that loaded fine this time.
    showVersionPicker.value = true
    releasesError.value = ''
    if (releases.value.length > 0) return
    loadingReleases.value = true
    try {
        const result = await window.electronAPI.listReleases()
        if (result.success && result.releases) {
            releases.value = result.releases
        } else {
            releasesError.value = result.error || 'Failed to load the list of releases.'
        }
    } catch {
        releasesError.value = 'Failed to load the list of releases.'
    } finally {
        loadingReleases.value = false
    }
}

async function downloadSelectedVersion() {
    if (!selectedReleaseTag.value) return
    downloadingVersion.value = true
    releasesError.value = ''
    const result = await window.electronAPI.downloadVersion(selectedReleaseTag.value)
    downloadingVersion.value = false
    if (!result.success) {
        releasesError.value = result.error || 'Failed to download this version.'
    } else {
        // The downloaded version now shows in the Updates section.
        showVersionPicker.value = false
    }
}

/**
 * The manual "Update now" button. One call runs check -> download -> install, so
 * the user does not have to quit the app first. Checks also happen on their own
 * (at launch, on login and every four hours); this is the "I don't want to wait"
 * path, and the only one that reports back whether anything was found.
 */
async function updateNow() {
    if (updatingNow.value) {
        return
    }
    updatingNow.value = true
    checkingForUpdate.value = true
    updateNowError.value = ''
    updateCheckOutcome.value = ''
    const result = await window.electronAPI.updateNow()
    updatingNow.value = false
    checkingForUpdate.value = false
    if (result.success) {
        // The main process is quitting to run the installer; the window goes with it.
        return
    }
    if (result.notAvailable) {
        // The main process also broadcasts 'updateNotAvailable' for this same
        // check. reportUpdateOutcome() replaces the earlier flash instead of
        // arming a second timer over it.
        reportUpdateOutcome('notAvailable')
        return
    }
    updateNowError.value = result.error || 'The update could not be installed.'
}

async function handleActivityTrackingToggle(enabled: boolean) {
    if (enabled) {
        // Check if we already have permission
        hasPermission.value = await window.electronAPI.checkScreenRecordingPermission()
        if (!hasPermission.value) {
            // Show modal to inform about optional permission
            showPermissionModal.value = true
        }
        // Enable activity tracking regardless of permission status
        window.electronAPI.updateActivityTrackingEnabled(enabled)
    } else {
        // Disabling activity tracking
        window.electronAPI.updateActivityTrackingEnabled(enabled)
    }
}

async function requestPermission() {
    const granted = await window.electronAPI.requestScreenRecordingPermission()
    showPermissionModal.value = false

    if (granted) {
        hasPermission.value = true
    } else {
        // Permission request failed - show manual instructions
        showManualInstructionsModal.value = true
    }
}

function enableWithoutPermission() {
    showPermissionModal.value = false
}

function closeManualInstructions() {
    showManualInstructionsModal.value = false
}

function reopenPermissionModal() {
    showPermissionModal.value = true
}

async function refreshXWinExtensionStatus() {
    xWinBusy.value = 'check'
    xWinActionError.value = null
    try {
        xWinExtensionStatus.value = await window.electronAPI.getXWinExtensionStatus()
    } finally {
        xWinBusy.value = null
    }
}

async function runXWinExtensionAction(action: 'install' | 'enable') {
    xWinBusy.value = action
    xWinActionError.value = null
    try {
        const result =
            action === 'install'
                ? await window.electronAPI.installXWinExtension()
                : await window.electronAPI.enableXWinExtension()
        xWinExtensionStatus.value = result.status
        if (!result.success) {
            xWinActionError.value = result.error ?? 'Something went wrong.'
        }
    } finally {
        xWinBusy.value = null
    }
}

function confirmDeleteWindowActivities() {
    deleteAllWindowActivities(undefined, {
        onSuccess: () => (showDeleteWindowActivitiesModal.value = false),
        onError: (error) => {
            deleteErrors.value.windowActivities = deleteFailure(
                error,
                'Could not delete window activities.'
            )
        },
    })
}

function confirmDeleteActivityPeriods() {
    deleteAllActivityPeriods(undefined, {
        onSuccess: () => (showDeleteActivityPeriodsModal.value = false),
        onError: (error) => {
            deleteErrors.value.activityPeriods = deleteFailure(
                error,
                'Could not delete activity periods.'
            )
        },
    })
}

function confirmDeleteIconCache() {
    clearIconCache(undefined, {
        onSuccess: () => (showDeleteIconCacheModal.value = false),
        onError: (error) => {
            deleteErrors.value.iconCache = deleteFailure(error, 'Could not clear the icon cache.')
        },
    })
}

/**
 * Mount order: listeners first, then the lookups.
 *
 * Four update listeners are added here and each one now hands back the remover,
 * kept below and run on unmount. Without that, every time this page is created
 * again - signing out tears the whole signed-in tree down, signing back in builds
 * it again - another set piles onto the IPC channel, and one update event reaches
 * the page several times over. The listeners go in before anything is awaited
 * because none of them depends on a lookup, and an update event that arrives
 * while the lookups are still running should not be missed.
 *
 * The lookups themselves run concurrently. They are independent, and one failing
 * (a slow disk, a not-yet-ready permission service) must not stop the rest of the
 * screen from filling in - hence Promise.allSettled rather than a chain of awaits.
 */
let removeUpdateListeners: (() => void)[] = []

onMounted(async () => {
    removeUpdateListeners = [
        window.electronAPI.onUpdateAvailable(() => {
            checkingForUpdate.value = false
            downloadingUpdate.value = true
        }),
        // The shared appUpdate state flips updateReady; only the local
        // downloading indicator is handled here.
        window.electronAPI.onUpdateDownloaded(() => {
            downloadingUpdate.value = false
        }),
        window.electronAPI.onUpdateNotAvailable(() => {
            checkingForUpdate.value = false
            // Checks also run on their own (launch, login, every four hours), so
            // "nothing found" is only worth saying when the user asked. A background
            // check must stay invisible.
            if (!updatingNow.value) {
                return
            }
            reportUpdateOutcome('notAvailable')
        }),
        window.electronAPI.onAutoUpdaterError(() => {
            checkingForUpdate.value = false
            downloadingUpdate.value = false
            // updateNow() reports its own failure with the main process's message;
            // this catch is for the checks the user never triggered. A background
            // error is not "no update available", so only the error line shows.
            if (updatingNow.value) {
                return
            }
            reportUpdateOutcome('failed')
        }),
    ]

    appVersion.value = await window.electronAPI.getAppVersion()

    await Promise.allSettled([
        // Whatever the startup or sign-in release check already found. It is a read
        // of the main process's last answer, not a new request to GitHub.
        loadLastReleaseCheck(),
        // The masked Google client id, when credentials are already configured.
        loadOauthClientIdHint(),
        // The gate only, so the reset row can say whether anything is enrolled.
        window.electronAPI.getAuthStatus().then((authStatus) => {
            if (authStatus.success) totpConfigured.value = authStatus.data.totpConfigured
        }),
        window.electronAPI.getActivityTrackingSupport().then((support) => {
            activityTrackingSupported.value = support.supported
            activityTrackingSupportKnown.value = true
            if (!support.supported) {
                activityTrackingUnsupportedReason.value =
                    support.reason || 'Activity tracking is not supported on this platform.'
            }
        }),
    ])

    // Permission and the GNOME extension come after the support answer, because
    // the extension check only means something on a platform that supports tracking.
    if (activityTrackingEnabled.value) {
        hasPermission.value = await window.electronAPI.checkScreenRecordingPermission()
    }
    if (activityTrackingSupported.value) {
        await refreshXWinExtensionStatus()
    }
})

onBeforeUnmount(() => {
    clearTimeout(updateCheckOutcomeTimer)
    for (const remove of removeUpdateListeners) {
        remove()
    }
    removeUpdateListeners = []
})

// Watch for idle detection settings changes and notify main process
watch(idleDetectionEnabled, (enabled) => {
    window.electronAPI.updateIdleDetectionEnabled(enabled)
})

// The field keeps what's typed; only whole minutes from 1 to 60 are applied (saving and
// notifying the main process happens in utils/settings.ts). Anything else is flagged, and
// the field goes back to the value in effect when it loses focus.
const idleThresholdDraft = ref(String(idleThresholdMinutes.value))
const idleThresholdInvalid = ref(false)
watch(idleThresholdMinutes, (minutes) => {
    idleThresholdDraft.value = String(minutes)
    idleThresholdInvalid.value = false
})

function setIdleThreshold(value: unknown) {
    idleThresholdDraft.value = String(value ?? '')
    const minutes = Number(value)
    idleThresholdInvalid.value = !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 60)
    if (!idleThresholdInvalid.value) idleThresholdMinutes.value = minutes
}

function resetIdleThresholdDraft() {
    idleThresholdDraft.value = String(idleThresholdMinutes.value)
    idleThresholdInvalid.value = false
}

// Watch for activity tracking setting changes and notify main process
watch(activityTrackingEnabled, (enabled) => {
    if (!activityTrackingSupported.value && enabled) return
    void handleActivityTrackingToggle(enabled)
    if (enabled && activityTrackingSupported.value) {
        void refreshXWinExtensionStatus()
    }
})
</script>

<template>
    <div class="flex-1 overflow-auto">
        <div class="max-w-4xl mx-auto p-8">
            <h1 class="text-2xl font-semibold mb-8">Settings</h1>

            <SettingsGroup title="Account" :icon="UserCircleIcon">
                <div v-if="myData" class="flex items-center justify-between gap-6 px-4 py-3">
                    <!-- No avatar: the app is used by one account on this computer. -->
                    <div class="min-w-0">
                        <div class="truncate text-sm font-medium">{{ myData.name }}</div>
                        <div class="truncate text-xs text-muted-foreground">
                            {{ myData.email }}
                        </div>
                    </div>
                    <div class="flex items-center gap-3">
                        <div class="text-xs text-muted-foreground">
                            Sessions and history stay on this computer.
                        </div>
                        <SecondaryButton
                            size="small"
                            data-testid="account_sign_out_button"
                            :disabled="signingOut"
                            @click="signOut">
                            {{ signingOut ? 'Signing out...' : 'Sign out' }}
                        </SecondaryButton>
                    </div>
                </div>
                <!-- The rows below (Google sign-in, 2FA) never depend on the account
                     lookup, so they stay on screen while it runs or if it fails; only
                     the name and email come from it. -->
                <div v-if="isFetchingData" class="border-t border-border-primary px-4 py-3">
                    <div class="text-xs text-muted-foreground">Loading account…</div>
                </div>
                <div
                    v-else-if="accountLookupFailed"
                    class="border-t border-border-primary px-4 py-3">
                    <p class="text-sm text-error" role="alert">
                        Could not load the account details for this computer.
                    </p>
                </div>
                <div v-if="signOutError" class="border-t border-border-primary px-4 py-3">
                    <p class="text-sm text-error" role="alert">{{ signOutError }}</p>
                </div>
                <div class="border-t border-border-primary px-4 py-3">
                    <div class="flex items-center justify-between gap-4">
                        <div class="min-w-0">
                            <div class="text-sm font-medium">Google sign-in</div>
                            <div class="text-xs text-muted-foreground">
                                <template v-if="oauthClientIdHint">
                                    Client ID:
                                    <span class="font-mono">{{ oauthClientIdHint }}</span>
                                </template>
                                <template v-else>No Google credentials configured yet.</template>
                            </div>
                        </div>
                        <SecondaryButton size="small" @click="showOauthEditor = !showOauthEditor">
                            {{ showOauthEditor ? 'Cancel' : 'Edit' }}
                        </SecondaryButton>
                    </div>
                    <div v-if="showOauthEditor" class="mt-4 space-y-3">
                        <div>
                            <label
                                for="oauth-client-id"
                                class="mb-1.5 block text-sm font-medium text-text-primary">
                                Client ID
                            </label>
                            <TextInput
                                id="oauth-client-id"
                                v-model="oauthClientId"
                                placeholder="123456789-xxxxxxxx.apps.googleusercontent.com" />
                        </div>
                        <div>
                            <label
                                for="oauth-client-secret"
                                class="mb-1.5 block text-sm font-medium text-text-primary">
                                Client Secret
                            </label>
                            <TextInput
                                id="oauth-client-secret"
                                v-model="oauthClientSecret"
                                type="password"
                                placeholder="GOCSPX-…" />
                        </div>
                        <p v-if="oauthMessage" class="text-sm text-error">{{ oauthMessage }}</p>
                        <div class="flex justify-end">
                            <PrimaryButton
                                size="sm"
                                :loading="oauthSaving"
                                @click="saveOauthCredentials">
                                Save credentials
                            </PrimaryButton>
                        </div>
                    </div>
                </div>
                <div class="border-t border-border-primary px-4 py-3">
                    <div class="flex items-center justify-between gap-4">
                        <div class="min-w-0">
                            <div class="text-sm font-medium">Two-factor authentication</div>
                            <div class="text-xs text-muted-foreground">
                                <template v-if="totpConfigured">
                                    An authenticator app is enrolled on this computer.
                                </template>
                                <template v-else>No authenticator app enrolled yet.</template>
                            </div>
                        </div>
                        <SecondaryButton
                            size="small"
                            data-testid="account_reset_2fa_button"
                            :disabled="!totpConfigured"
                            @click="openResetTotpModal()">
                            Reset 2FA
                        </SecondaryButton>
                    </div>
                </div>
            </SettingsGroup>

            <SettingsGroup title="Appearance" :icon="PaintBrushIcon">
                <SettingsRow title="Theme">
                    <template v-if="themeSetting === 'system'" #description>
                        System default: {{ preferredColor }}
                    </template>
                    <Select id="theme" v-model="themeSetting">
                        <SelectTrigger class="w-40" aria-label="Theme">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="system">System</SelectItem>
                            <SelectItem value="light">Light</SelectItem>
                            <SelectItem value="dark">Dark</SelectItem>
                        </SelectContent>
                    </Select>
                </SettingsRow>
                <SettingsRow
                    as="label"
                    title="Group similar sessions"
                    description="Combine sessions with the same description and project in the list">
                    <Switch v-model="groupSimilarSessionsSetting" name="group_similar_sessions" />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Sessions & Activity" :icon="ComputerDesktopIcon">
                <SettingsRow
                    as="label"
                    title="Show Work Widget"
                    description="A small floating window with the running work session">
                    <Switch v-model="isWidgetActivated" name="widget_activated" />
                </SettingsRow>
                <SettingsRow
                    as="label"
                    title="Show Tray / Menu Bar Session"
                    description="The running work session in the system tray or menu bar">
                    <Switch v-model="isTrayTimerActivated" name="tray_timer_activated" />
                </SettingsRow>
                <SettingsRow
                    as="label"
                    title="Enable Idle Detection"
                    description="Ask what to do with the time you were idle while a work session runs">
                    <Switch v-model="idleDetectionEnabled" name="idleDetection" />
                </SettingsRow>
                <!-- Always shown: idle time is left out of activity even without the prompt -->
                <SettingsRow title="Idle threshold">
                    <template #description>
                        <span
                            id="idleThresholdHint"
                            :class="idleThresholdInvalid ? 'text-red-600 dark:text-red-400' : ''">
                            {{
                                idleThresholdInvalid
                                    ? `Enter whole minutes from 1 to 60. Still using ${idleThresholdMinutes}.`
                                    : 'Minutes without input before you count as away (1 to 60)'
                            }}
                        </span>
                    </template>
                    <TextInput
                        id="idleThreshold"
                        :modelValue="idleThresholdDraft"
                        aria-label="Idle threshold in minutes"
                        aria-describedby="idleThresholdHint"
                        :aria-invalid="idleThresholdInvalid"
                        type="number"
                        min="1"
                        max="60"
                        class="w-20"
                        @update:model-value="setIdleThreshold"
                        @blur="resetIdleThresholdDraft" />
                </SettingsRow>
                <SettingsRow
                    as="label"
                    title="Enable Window Activity Tracking"
                    :disabled="activityTrackingToggleDisabled">
                    <template #description>
                        <span
                            v-if="!activityTrackingSupported"
                            class="text-yellow-700 dark:text-yellow-200">
                            {{ activityTrackingUnsupportedReason }}
                        </span>
                        <template v-else>
                            Tracks the active window and application to show detailed activity in
                            the calendar
                        </template>
                    </template>
                    <Switch
                        v-model="activityTrackingEnabled"
                        aria-label="Enable Window Activity Tracking"
                        :disabled="activityTrackingToggleDisabled"
                        name="activityTracking" />
                </SettingsRow>
                <div
                    v-if="
                        activityTrackingEnabled &&
                        activityTrackingSupported &&
                        (xWinExtensionStatus?.applicable || !hasPermission)
                    "
                    class="space-y-2 px-4 py-3">
                    <template v-if="xWinExtensionStatus?.applicable">
                        <p
                            v-if="xWinExtensionStatus.state === 'ready'"
                            class="text-xs text-green-700 dark:text-green-400">
                            GNOME extension active
                        </p>
                        <GnomeExtensionSetup
                            v-else
                            :state="xWinExtensionStatus.state"
                            :busy="xWinBusy"
                            :error="xWinActionError ?? xWinExtensionStatus.error"
                            @install="runXWinExtensionAction('install')"
                            @enable="runXWinExtensionAction('enable')"
                            @check="refreshXWinExtensionStatus" />
                    </template>
                    <div v-if="!hasPermission && activityTrackingEnabled" class="space-y-2">
                        <p class="text-xs text-yellow-700 dark:text-yellow-200">
                            Screen Recording permission not granted. Activity tracking is enabled
                            but window titles may not be captured.
                        </p>
                        <SecondaryButton class="text-xs py-1 px-2" @click="reopenPermissionModal">
                            Grant Permission
                        </SecondaryButton>
                    </div>
                </div>
            </SettingsGroup>

            <ActivityRulesSection />

            <SettingsGroup title="Updates" :icon="ArrowPathIcon">
                <!-- Flathub delivers updates for the Flatpak, so the app's own updater is off -->
                <div v-if="isFlatpak" class="space-y-2 px-4 py-3 text-sm text-muted-foreground">
                    <div v-if="appVersion">Current version: {{ appVersion }}</div>
                    <div>
                        Updates for the Flatpak version are installed through your software center
                        or <code>flatpak update</code>.
                    </div>
                </div>
                <!--
                    getUpdateSupport answers asynchronously, so the group waits for
                    it instead of guessing: showing the controls first and removing
                    them a moment later reads as a bug on the builds that cannot
                    update themselves.
                -->
                <div
                    v-else-if="automaticUpdatesSupported === null"
                    class="space-y-2 px-4 py-3 text-sm text-muted-foreground">
                    <div v-if="appVersion">Current version: {{ appVersion }}</div>
                </div>
                <!--
                    A macOS build published without a code signature cannot update
                    itself: Squirrel.Mac refuses to install an update into an unsigned
                    app. The main process says so through getUpdateSupport, and the
                    release page replaces the controls. What replaces them is the
                    release check (releaseCheck.ts): it still runs on startup and on
                    sign-in, so a new release is noticed without the updater, and the
                    button below is the same question asked on purpose. It points at a
                    file; installing it stays the user's own doing.
                -->
                <div v-else-if="!automaticUpdatesSupported" class="space-y-3 px-4 py-3 text-sm">
                    <div v-if="appVersion" class="text-muted-foreground">
                        Current version: {{ appVersion }}
                    </div>
                    <div class="text-yellow-700 dark:text-yellow-200">
                        {{ automaticUpdatesReason }}
                    </div>
                    <div class="flex flex-wrap items-center gap-3">
                        <SecondaryButton :disabled="checkingRelease" @click="checkForNewRelease">
                            <div class="flex items-center">
                                <LoadingSpinner v-if="checkingRelease"></LoadingSpinner>
                                <span>{{
                                    checkingRelease ? 'Checking...' : 'Check for update'
                                }}</span>
                            </div>
                        </SecondaryButton>
                        <!-- One line, whichever case it reports: a failed check says so
                             in error colour, a newer release offers the download, and
                             "nothing newer" is neutral. Before the first check nothing
                             is shown, because an answer nobody asked for is not yet
                             something to report. -->
                        <p v-if="releaseCheckError" class="text-sm text-error" role="alert">
                            {{ releaseCheckError }}
                        </p>
                        <p
                            v-else-if="releaseUpdateAvailable && releaseLatestVersion"
                            class="text-sm text-text-primary"
                            role="status">
                            Version {{ releaseLatestVersion }} is published.
                            <a
                                v-if="releaseDownloadUrl"
                                :href="releaseDownloadUrl"
                                target="_blank"
                                rel="noreferrer"
                                class="text-sky-700 hover:underline dark:text-sky-300">
                                Download it
                            </a>
                        </p>
                        <p
                            v-else-if="releaseLatestVersion"
                            class="text-sm text-muted-foreground"
                            role="status">
                            No update available — {{ releaseLatestVersion }} is the newest published
                            version.
                        </p>
                    </div>
                    <a
                        v-if="releasesUrl"
                        :href="releasesUrl"
                        target="_blank"
                        rel="noreferrer"
                        class="text-sky-700 hover:underline dark:text-sky-300">
                        Open the releases page
                    </a>
                </div>
                <template v-else>
                    <SettingsRow
                        title="Update channel"
                        description="Beta receives pre-release versions early. Switching back to Stable updates to the newest stable release, but never downgrades; pick a specific older release under “Other versions…”.">
                        <Select id="updateChannel" v-model="updateChannel">
                            <SelectTrigger class="w-40" aria-label="Update channel">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="stable">Stable</SelectItem>
                                <SelectItem value="beta">Beta</SelectItem>
                            </SelectContent>
                        </Select>
                    </SettingsRow>
                    <SettingsRow as="label" title="Install updates automatically when quitting">
                        <Switch v-model="autoInstallUpdatesEnabled" name="autoInstall" />
                    </SettingsRow>
                    <div class="space-y-2 px-4 py-3">
                        <div v-if="appVersion" class="text-sm text-muted-foreground">
                            Current version: {{ appVersion }}
                        </div>
                        <div v-if="updateReady" class="text-sm text-text-primary">
                            Update{{ updateVersion ? ` ${updateVersion}` : '' }} ready —
                            {{ updateInstallMessage }}
                            <span v-if="updatePreferenceChanged" class="text-text-tertiary">
                                Your new preference applies to future updates.
                            </span>
                        </div>
                        <div class="flex items-center gap-4">
                            <PrimaryButton
                                v-if="updateReady"
                                :disabled="installingUpdate"
                                @click="installUpdate">
                                <div class="flex items-center">
                                    <LoadingSpinner v-if="installingUpdate"></LoadingSpinner>
                                    <span>{{
                                        installingUpdate ? 'Restarting...' : 'Restart & Update'
                                    }}</span>
                                </div>
                            </PrimaryButton>
                            <SecondaryButton
                                v-if="!updateReady"
                                :disabled="updatingNow || checkingForUpdate || downloadingUpdate"
                                @click="updateNow">
                                <div class="flex items-center">
                                    <LoadingSpinner
                                        v-if="
                                            updatingNow || checkingForUpdate || downloadingUpdate
                                        "></LoadingSpinner>
                                    <span v-if="downloadingUpdate">Downloading update...</span>
                                    <span v-else>{{
                                        updatingNow ? 'Checking for updates...' : 'Update now'
                                    }}</span>
                                </div>
                            </SecondaryButton>
                            <!-- One line, whichever case it reports. A failure says so in
                                 error colour; "nothing found" is neutral. -->
                            <p
                                v-if="updateCheckOutcome === 'notAvailable'"
                                class="text-sm text-muted-foreground"
                                role="status">
                                No update available.
                            </p>
                            <p
                                v-else-if="updateCheckOutcome === 'failed'"
                                class="text-sm text-error"
                                role="alert">
                                There was an error while fetching the update.
                            </p>
                            <p v-else-if="updateNowError" class="text-sm text-error" role="alert">
                                {{ updateNowError }}
                                <a
                                    v-if="releasesUrl"
                                    :href="releasesUrl"
                                    target="_blank"
                                    rel="noreferrer"
                                    class="text-sky-700 hover:underline dark:text-sky-300">
                                    Open the releases page
                                </a>
                            </p>
                            <button
                                class="text-xs text-text-tertiary hover:text-text-primary transition-colors"
                                @click="openVersionPicker">
                                Other versions…
                            </button>
                        </div>
                    </div>
                </template>
            </SettingsGroup>

            <SettingsGroup title="Data Management" :icon="CircleStackIcon">
                <SettingsRow
                    title="Keep activity for"
                    description="Older window activity and idle history is deleted automatically. Work sessions are not affected.">
                    <Select id="activityRetention" v-model="activityRetentionModel">
                        <SelectTrigger class="w-40" aria-label="Keep activity for">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem
                                v-for="option in ACTIVITY_RETENTION_OPTIONS"
                                :key="option.value"
                                :value="option.value">
                                {{ option.label }}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </SettingsRow>
                <SettingsRow
                    title="Window Activities"
                    description="Delete all tracked window activities and application usage data">
                    <div class="flex items-center">
                        <Button
                            variant="outline"
                            class="rounded-r-none border-r-0"
                            @click="openWindowActivitiesModal">
                            Delete All
                        </Button>
                        <DropdownMenu v-model:open="showWindowActivitiesDropdown">
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="outline"
                                    size="icon"
                                    data-testid="window-activities-range-button"
                                    class="rounded-l-none">
                                    <EllipsisVerticalIcon class="w-4 h-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                    v-for="option in timeRangeOptions"
                                    :key="option.label"
                                    :data-testid="'wa-range-' + option.minutes"
                                    class="cursor-pointer"
                                    @click="openWindowActivitiesRangeModal(option)">
                                    {{ option.label }}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </SettingsRow>
                <SettingsRow
                    title="Activity Periods"
                    description="Delete all idle and active period records">
                    <div class="flex items-center">
                        <Button
                            variant="outline"
                            class="rounded-r-none border-r-0"
                            @click="openActivityPeriodsModal">
                            Delete All
                        </Button>
                        <DropdownMenu v-model:open="showActivityPeriodsDropdown">
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="outline"
                                    size="icon"
                                    data-testid="activity-periods-range-button"
                                    class="rounded-l-none">
                                    <EllipsisVerticalIcon class="w-4 h-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                    v-for="option in timeRangeOptions"
                                    :key="option.label"
                                    :data-testid="'ap-range-' + option.minutes"
                                    class="cursor-pointer"
                                    @click="openActivityPeriodsRangeModal(option)">
                                    {{ option.label }}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </SettingsRow>
                <SettingsRow title="Icon Cache" description="Clear cached application icons">
                    <Button variant="outline" @click="openIconCacheModal"> Clear Cache </Button>
                </SettingsRow>
            </SettingsGroup>
        </div>
    </div>

    <!-- Manual version picker ("Other versions…") -->
    <Modal
        :show="showVersionPicker"
        :maxWidth="'2xl'"
        :closeable="!downloadingVersion"
        @close="showVersionPicker = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Install another version
            </div>
            <div class="text-sm text-muted-foreground mb-4">
                Installs the selected version, including older ones. Downgrading may cause issues
                with data created by newer versions.
            </div>
            <Select v-model="selectedReleaseTag">
                <SelectTrigger class="w-56" aria-label="Version to install">
                    <SelectValue placeholder="Select a version" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem
                        v-for="release in availableReleases"
                        :key="release.tag"
                        :value="release.tag">
                        {{ release.version }}{{ release.prerelease ? ' (beta)' : '' }}
                    </SelectItem>
                </SelectContent>
            </Select>
            <!-- The list arrives over the network, so say what the empty picker means:
                 still loading, nothing published besides this version, or the lookup failed. -->
            <p v-if="loadingReleases" class="mt-3 text-sm text-muted-foreground" role="status">
                Loading the list of releases…
            </p>
            <p v-else-if="releasesError" class="mt-3 text-sm text-error" role="alert">
                {{ releasesError }}
            </p>
            <p
                v-else-if="availableReleases.length === 0"
                class="mt-3 text-sm text-muted-foreground">
                No other published version was found.
            </p>
            <div class="mt-6 flex justify-end space-x-2">
                <SecondaryButton :disabled="downloadingVersion" @click="showVersionPicker = false">
                    Cancel
                </SecondaryButton>
                <PrimaryButton
                    :disabled="
                        !selectedReleaseTag || downloadingVersion || availableReleases.length === 0
                    "
                    @click="downloadSelectedVersion">
                    <div class="flex items-center">
                        <LoadingSpinner v-if="downloadingVersion"></LoadingSpinner>
                        <span>{{ downloadingVersion ? 'Downloading...' : 'Download' }}</span>
                    </div>
                </PrimaryButton>
            </div>
        </div>
    </Modal>

    <!--
        Dismissible, unlike the delete confirmations: nothing here is irreversible
        and tracking is already on, so Escape means the same as "Continue Without
        Permission". A modal nobody can close with the keyboard is the one thing a
        notice like this should not be.
    -->
    <Modal
        :show="showPermissionModal"
        :maxWidth="'2xl'"
        :closeable="true"
        @close="enableWithoutPermission">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Improve Activity Tracking
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Activity tracking is now enabled! To capture window titles and improve detection
                    accuracy, grant screen recording permission.
                </p>
                <p>
                    <strong>Your privacy matters:</strong> All data is stored locally on your device
                    and is never transmitted to external servers.
                </p>
                <p class="text-xs text-muted-foreground">
                    Without this permission, activity tracking will still work but may have limited
                    information about window titles.
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton @click="enableWithoutPermission"
                >Continue Without Permission</SecondaryButton
            >
            <PrimaryButton @click="requestPermission">Grant Permission</PrimaryButton>
        </div>
    </Modal>

    <!-- Manual Permission Instructions Modal -->
    <Modal
        :show="showManualInstructionsModal"
        :maxWidth="'2xl'"
        :closeable="true"
        @close="closeManualInstructions">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Manually Grant Screen Recording Permission
            </div>

            <div class="text-sm text-muted-foreground space-y-4">
                <p>
                    If you do not get a permission popup you can manually grant screen recording
                    permission in macOS System Settings.
                </p>

                <div class="border border-border-secondary p-3 rounded-lg space-y-3">
                    <ol class="list-decimal list-inside space-y-2 text-xs">
                        <li>
                            Open <strong>System Settings</strong> (or System Preferences on older
                            macOS versions)
                        </li>
                        <li>Navigate to <strong>Privacy & Security</strong></li>
                        <li>Select <strong>Screen Recording</strong> from the list on the left</li>
                        <li>
                            Find <strong>Remote Working Desktop</strong> in the application list (or
                            add it via the + button at the bottom)
                        </li>
                        <li>
                            Toggle the switch to enable screen recording for
                            <strong>Remote Working Desktop</strong>
                        </li>
                        <li>You may need to restart the application for changes to take effect</li>
                    </ol>
                </div>

                <p class="text-xs">
                    After granting permission in System Settings, activity tracking will capture
                    window titles for improved accuracy.
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <PrimaryButton @click="closeManualInstructions">Got It</PrimaryButton>
        </div>
    </Modal>

    <!-- Delete Window Activities Confirmation Modal -->
    <Modal
        :show="showDeleteWindowActivitiesModal"
        :maxWidth="'2xl'"
        :closeable="!isDeletingWindowActivities"
        @close="showDeleteWindowActivitiesModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Delete Window Activities
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Are you sure you want to delete all window activities? This will permanently
                    remove all tracked application usage and window title data.
                </p>
                <p class="text-red-500 font-medium">This action cannot be undone.</p>
                <p v-if="deleteErrors.windowActivities" class="text-sm text-error" role="alert">
                    {{ deleteErrors.windowActivities }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton
                :disabled="isDeletingWindowActivities"
                @click="showDeleteWindowActivitiesModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton
                :disabled="isDeletingWindowActivities"
                class="bg-red-600 hover:bg-red-700"
                @click="confirmDeleteWindowActivities">
                <div class="flex items-center">
                    <LoadingSpinner v-if="isDeletingWindowActivities"></LoadingSpinner>
                    <span>{{ isDeletingWindowActivities ? 'Deleting...' : 'Delete All' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>

    <!-- Delete Activity Periods Confirmation Modal -->
    <Modal
        :show="showDeleteActivityPeriodsModal"
        :maxWidth="'2xl'"
        :closeable="!isDeletingActivityPeriods"
        @close="showDeleteActivityPeriodsModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Delete Activity Periods
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Are you sure you want to delete all activity periods? This will permanently
                    remove all idle and active period records.
                </p>
                <p class="text-red-500 font-medium">This action cannot be undone.</p>
                <p v-if="deleteErrors.activityPeriods" class="text-sm text-error" role="alert">
                    {{ deleteErrors.activityPeriods }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton
                :disabled="isDeletingActivityPeriods"
                @click="showDeleteActivityPeriodsModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton
                :disabled="isDeletingActivityPeriods"
                class="bg-red-600 hover:bg-red-700"
                @click="confirmDeleteActivityPeriods">
                <div class="flex items-center">
                    <LoadingSpinner v-if="isDeletingActivityPeriods"></LoadingSpinner>
                    <span>{{ isDeletingActivityPeriods ? 'Deleting...' : 'Delete All' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>

    <!-- Clear Icon Cache Confirmation Modal -->
    <Modal
        :show="showDeleteIconCacheModal"
        :maxWidth="'2xl'"
        :closeable="!isDeletingIconCache"
        @close="showDeleteIconCacheModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Clear Icon Cache
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Are you sure you want to clear the icon cache? This will remove all cached
                    application icons. They will be re-downloaded when needed.
                </p>
                <p class="text-xs text-muted-foreground">
                    Note: This is a safe operation and will not delete any activity data.
                </p>
                <p v-if="deleteErrors.iconCache" class="text-sm text-error" role="alert">
                    {{ deleteErrors.iconCache }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton
                :disabled="isDeletingIconCache"
                @click="showDeleteIconCacheModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton :disabled="isDeletingIconCache" @click="confirmDeleteIconCache">
                <div class="flex items-center">
                    <LoadingSpinner v-if="isDeletingIconCache"></LoadingSpinner>
                    <span>{{ isDeletingIconCache ? 'Clearing...' : 'Clear Cache' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>

    <!-- Reset 2FA Confirmation Modal -->
    <Modal
        :show="showResetTotpModal"
        :maxWidth="'2xl'"
        :closeable="!resettingTotp"
        @close="showResetTotpModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Reset Two-Factor Authentication
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Use this when the authenticator app you enrolled is no longer available - a new
                    phone, a wiped device, or a lost app. The enrolled authenticator is removed from
                    this computer and you sign in again, where a new one is offered for scanning.
                </p>
                <p>
                    Your Google credentials, sessions and history are untouched. Signing in again
                    still needs your Google account.
                </p>
                <p class="text-red-500 font-medium">This action cannot be undone.</p>
                <p v-if="resetTotpError" class="text-sm text-error" role="alert">
                    {{ resetTotpError }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton :disabled="resettingTotp" @click="showResetTotpModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton
                :disabled="resettingTotp"
                class="bg-red-600 hover:bg-red-700"
                @click="confirmResetTotp">
                <div class="flex items-center">
                    <LoadingSpinner v-if="resettingTotp"></LoadingSpinner>
                    <span>{{ resettingTotp ? 'Resetting...' : 'Reset 2FA' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>

    <!-- Delete Window Activities in Range Confirmation Modal -->
    <Modal
        :show="showDeleteWindowActivitiesRangeModal"
        :maxWidth="'2xl'"
        :closeable="!isDeletingWindowActivitiesRange"
        @close="showDeleteWindowActivitiesRangeModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Delete Window Activities
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Are you sure you want to delete window activities from the
                    <strong>{{ selectedRangeLabel.toLowerCase() }}</strong
                    >? This will permanently remove tracked application usage and window title data
                    for that period.
                </p>
                <p class="text-red-500 font-medium">This action cannot be undone.</p>
                <p
                    v-if="deleteErrors.windowActivitiesRange"
                    class="text-sm text-error"
                    role="alert">
                    {{ deleteErrors.windowActivitiesRange }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton
                :disabled="isDeletingWindowActivitiesRange"
                @click="showDeleteWindowActivitiesRangeModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton
                :disabled="isDeletingWindowActivitiesRange"
                class="bg-red-600 hover:bg-red-700"
                @click="confirmDeleteWindowActivitiesRange">
                <div class="flex items-center">
                    <LoadingSpinner v-if="isDeletingWindowActivitiesRange"></LoadingSpinner>
                    <span>{{ isDeletingWindowActivitiesRange ? 'Deleting...' : 'Delete' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>

    <!-- Delete Activity Periods in Range Confirmation Modal -->
    <Modal
        :show="showDeleteActivityPeriodsRangeModal"
        :maxWidth="'2xl'"
        :closeable="!isDeletingActivityPeriodsRange"
        @close="showDeleteActivityPeriodsRangeModal = false">
        <div class="px-6 py-4">
            <div class="text-lg font-medium text-text-primary mb-4" role="heading" :aria-level="2">
                Delete Activity Periods
            </div>

            <div class="text-sm text-muted-foreground space-y-3">
                <p>
                    Are you sure you want to delete activity periods from the
                    <strong>{{ selectedRangeLabel.toLowerCase() }}</strong
                    >? This will permanently remove idle and active period records for that period.
                </p>
                <p class="text-red-500 font-medium">This action cannot be undone.</p>
                <p v-if="deleteErrors.activityPeriodsRange" class="text-sm text-error" role="alert">
                    {{ deleteErrors.activityPeriodsRange }}
                </p>
            </div>
        </div>

        <div
            class="flex flex-row justify-end px-6 py-4 border-t space-x-2 border-card-background-separator bg-default-background rounded-b-2xl text-end">
            <SecondaryButton
                :disabled="isDeletingActivityPeriodsRange"
                @click="showDeleteActivityPeriodsRangeModal = false"
                >Cancel</SecondaryButton
            >
            <PrimaryButton
                :disabled="isDeletingActivityPeriodsRange"
                class="bg-red-600 hover:bg-red-700"
                @click="confirmDeleteActivityPeriodsRange">
                <div class="flex items-center">
                    <LoadingSpinner v-if="isDeletingActivityPeriodsRange"></LoadingSpinner>
                    <span>{{ isDeletingActivityPeriodsRange ? 'Deleting...' : 'Delete' }}</span>
                </div>
            </PrimaryButton>
        </div>
    </Modal>
</template>
