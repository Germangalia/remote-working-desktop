<script setup lang="ts">
import { Button, CommandPalette, PrimaryButton, time } from '@solidtime/ui'
import { MagnifyingGlassIcon } from '@heroicons/vue/16/solid'
import { ArrowRightOnRectangleIcon } from '@heroicons/vue/24/outline'
import { useCommandPalette } from './utils/useCommandPalette.ts'

declare global {
    interface Window {
        getTimezoneSetting: () => string
        getWeekStartSetting: () => string
    }
}

import { useQueryClient, useQuery } from '@tanstack/vue-query'
import { initializeAppUpdateState } from './utils/appUpdate.ts'

import { onMounted, provide, ref, watchEffect, watch, computed } from 'vue'
import { hideMiniWindow, showMiniWindow } from './utils/window.ts'
import OrganizationSwitcher from './components/OrganizationSwitcher.vue'
import { useTheme } from './utils/theme.ts'
import SidebarNavigation from './components/SidebarNavigation.vue'
import { isWidgetActivated } from './utils/settings.ts'

import UpdateStatusBar from './components/UpdateStatusBar.vue'
import { emptyTimeEntry, useTimer } from '@solidtime/composables'
import { useRouter } from 'vue-router'
import { listenForBackendEvent } from './utils/events.ts'
import { getMe } from './utils/me'
import { initializeSettings } from './utils/settings.ts'
import { useLiveTimer } from './utils/liveTimer'
import { dayjs } from './utils/dayjs'
import { useStorage } from '@vueuse/core'
import { useOrganization } from './utils/organization.ts'
import Login from './pages/Login.vue'

const router = useRouter()

// Shared ui components (e.g. the calendar) inject 'organization' for settings like breaks_enabled
const { organization } = useOrganization()
provide('organization', organization)

// Command palette (Cmd/Ctrl+K), shared UI from @solidtime/ui with desktop actions
const {
    isOpen: isCommandPaletteOpen,
    searchTerm: commandPaletteSearchTerm,
    groups: commandPaletteGroups,
    openPalette: openCommandPalette,
    togglePalette: toggleCommandPalette,
} = useCommandPalette()

const queryClient = useQueryClient()

// Use the timer composable for shared timer logic
const { stopTimer, continueLastTimer, isActive, lastTimeEntry, startBreak, resumeWorkAfterBreak } =
    useTimer()

// Live timer for bottom row display
const { liveTimer, startLiveTimer, stopLiveTimer } = useLiveTimer()
const currentTimeEntry = useStorage('currentTimeEntry', { ...emptyTimeEntry })

const currentTime = computed(() => {
    if (liveTimer.value && currentTimeEntry.value.start) {
        const startTime = dayjs(currentTimeEntry.value.start)
        const diff = liveTimer.value.diff(startTime, 'seconds')
        return time.formatDuration(diff)
    }
    return '00:00:00'
})

// Start/stop live timer based on active state
watchEffect(() => {
    if (isActive.value) {
        startLiveTimer()
    } else {
        stopLiveTimer()
    }
})

// Fetch the account this app owns, for the timezone and week start settings.
// The account is created by the Google OAuth gate once signed in; under E2E tests
// the gate short-circuits to signed-in so this resolves to the seed account.
const {
    data: meResponse,
    isError: meError,
    failureCount: meFailureCount,
    refetch: refetchMe,
} = useQuery({
    queryKey: ['me'],
    queryFn: () => getMe(),
})

const meFailed = computed(() => meError.value || meFailureCount.value >= 2)

const appVersion = ref('')

const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
window.getTimezoneSetting = () => meResponse.value?.data?.timezone || deviceTimezone
window.getWeekStartSetting = () => meResponse.value?.data?.week_start || 'monday'

// Time-formatting UI must not mount before the real timezone is loaded, or
// <keep-alive> will cache it with the fallback for the whole session.
const isMeLoaded = computed(() => !!meResponse.value?.data)

// Mandatory sign-in gate. Until the four-hour session is live the main window
// shows the login screen instead of the app; the main process pushes
// oauth:session-expired when the clock runs out, which drops the user back here.
const authStatus = ref<{
    signedIn: boolean
    signInStarted: boolean
    sessionExpiresAt: string | null
    credentialsConfigured: boolean
    user: { name: string; email: string; profilePhotoUrl: string | null } | null
    awaiting2FA: boolean
    totpConfigured: boolean
} | null>(null)
const authGateReady = ref(false)

async function refreshAuthStatus(): Promise<void> {
    const res = await window.electronAPI.getAuthStatus()
    if (res.success) authStatus.value = res.data
    authGateReady.value = true
}

// Sign out from the top bar. The main process ends the session and pushes the
// gate back to the sign-in screen, so the app itself is replaced by Login.
const signingOut = ref(false)

async function signOut(): Promise<void> {
    if (signingOut.value) return
    signingOut.value = true
    try {
        const res = await window.electronAPI.signOut()
        if (!res.success) {
            authStatus.value = null
            await refreshAuthStatus()
        }
    } finally {
        signingOut.value = false
    }
}

// Watch timer state and notify main process for idle detection.
// immediate for already running time entry in local storage
watch(
    isActive,
    (active) => {
        if (window.electronAPI?.timerStateChanged) {
            window.electronAPI.timerStateChanged(active)
        }
    },
    { immediate: true }
)

onMounted(async () => {
    useTheme()

    appVersion.value = await window.electronAPI.getAppVersion()

    // Initialize settings from database
    await initializeSettings()

    initializeAppUpdateState()

    // Mandatory sign-in gate: check the session once, then let the main
    // process push expiry / state changes back to us.
    await refreshAuthStatus()
    window.electronAPI.onSessionExpired(() => {
        authStatus.value = null
        refreshAuthStatus()
    })
    window.electronAPI.onSessionChanged(() => {
        refreshAuthStatus()
    })

    // Listen for timer events from mini window / tray
    await listenForBackendEvent('startTimer', () => {
        continueLastTimer()
    })
    await listenForBackendEvent('stopTimer', () => {
        stopTimer()
    })
    await listenForBackendEvent('startBreak', () => {
        startBreak()
    })
    await listenForBackendEvent('resumeAfterBreak', () => {
        // Guard: a stale stored break entry must never be resumed as work
        if (lastTimeEntry.value?.start && lastTimeEntry.value.type !== 'break') {
            resumeWorkAfterBreak(lastTimeEntry.value)
        }
    })

    // Listen for idle dialog response from main process
    if (window.electronAPI?.onIdleDialogResponse) {
        window.electronAPI.onIdleDialogResponse((data) => {
            handleIdleDialogResponse(data.choice, data.idleStartTime)
        })
    }
})

async function handleIdleDialogResponse(choice: number, idleStartTime: string) {
    switch (choice) {
        case 0: // Keep Idle Time
            // Do nothing - keep the running work entry as-is
            break
        case 1: // Discard Idle Time
            // End the running entry at the moment idle started
            await stopTimer(idleStartTime)
            break
        case 2: // Discard & Start New Entry
            // Stop the timer and set the end time to when idle started
            await stopTimer(idleStartTime)
            // Continue with the last timer's values after the stop completes
            continueLastTimer()
            break
    }
}

watchEffect(async () => {
    if (isWidgetActivated.value) {
        showMiniWindow()
    } else {
        hideMiniWindow()
    }
})

import { useMagicKeys, whenever } from '@vueuse/core'
const isMac = window.electron.process.platform === 'darwin'

const keys = useMagicKeys()
whenever(keys['Cmd+,'], () => {
    router.push('/settings')
})

// Cmd+K on macOS only: there Ctrl+K deletes to the end of the line in text fields
const commandPaletteShortcut = isMac ? '⌘K' : 'Ctrl+K'
whenever(keys[isMac ? 'Cmd+K' : 'Ctrl+K'], () => {
    if (isMeLoaded.value) {
        toggleCommandPalette()
    }
})

async function retryMe() {
    await queryClient.cancelQueries({ queryKey: ['me'], exact: true })
    await refetchMe()
}
</script>

<template>
    <CommandPalette
        v-model:open="isCommandPaletteOpen"
        v-model:searchTerm="commandPaletteSearchTerm"
        :groups="commandPaletteGroups"></CommandPalette>
    <!-- Mandatory sign-in gate. While the four-hour session is not live the
         main window renders the login screen instead of the whole app. -->
    <Login v-if="authGateReady && authStatus && !authStatus.signedIn"></Login>
    <div v-else-if="authGateReady && authStatus && authStatus.signedIn" class="flex h-screen">
        <div class="flex-1 flex flex-col">
            <div
                class="h-11 w-full bg-background flex items-center"
                :class="isMac ? 'justify-end pr-3' : 'justify-start pl-3'">
                <div
                    v-if="isMac"
                    class="flex-1 h-full pl-20"
                    style="-webkit-app-region: drag"></div>
                <div class="flex items-center space-x-2">
                    <UpdateStatusBar></UpdateStatusBar>
                    <Button
                        variant="ghost"
                        size="icon"
                        data-testid="command_palette_button"
                        :title="`Command palette (${commandPaletteShortcut})`"
                        class="h-7 w-7 text-text-tertiary"
                        @click="openCommandPalette">
                        <MagnifyingGlassIcon class="w-4 h-4"></MagnifyingGlassIcon>
                    </Button>
                    <OrganizationSwitcher></OrganizationSwitcher>
                    <Button
                        variant="ghost"
                        size="icon"
                        title="Sign out"
                        data-testid="sign_out_button"
                        :disabled="signingOut"
                        class="h-7 w-7 text-text-tertiary"
                        @click="signOut">
                        <ArrowRightOnRectangleIcon class="w-4 h-4"></ArrowRightOnRectangleIcon>
                    </Button>
                </div>
                <div v-if="!isMac" class="flex-1 h-full" style="-webkit-app-region: drag"></div>
            </div>
            <div v-if="isMeLoaded" class="flex-1 flex flex-col overflow-hidden bg-background">
                <div class="flex-1 flex overflow-hidden">
                    <SidebarNavigation />
                    <!-- The content sits as a panel on the sidebar color, rounded at the top left -->
                    <div
                        class="flex-1 min-w-0 flex overflow-hidden rounded-tl-xl border-t border-l border-border-primary bg-default-background">
                        <router-view v-slot="{ Component }">
                            <keep-alive>
                                <component :is="Component" />
                            </keep-alive>
                        </router-view>
                    </div>
                </div>
                <!-- Footer Work -->
                <div
                    class="h-10 w-full bg-background border-t border-border-primary flex items-center justify-between px-4">
                    <div class="flex items-center space-x-3">
                        <div v-if="isActive" class="flex items-center space-x-3">
                            <div class="text-text-tertiary font-medium text-xs">Current Work</div>
                            <div class="text-text-primary font-medium text-sm">
                                {{ currentTime }}
                            </div>
                        </div>
                        <div v-else class="text-text-tertiary font-medium text-xs">
                            No work running
                        </div>
                    </div>
                </div>
            </div>
            <div v-else class="flex-1 flex items-center justify-center">
                <div v-if="meFailed" class="flex flex-col items-center space-y-4 px-6">
                    <p class="text-text-primary font-medium text-sm">
                        Could not reach the work tracking service
                    </p>
                    <p class="text-center text-text-tertiary text-sm max-w-sm">
                        Remote Working Desktop keeps its own data on this computer. Retry, or
                        restart the app if it keeps failing.
                    </p>
                    <PrimaryButton @click="retryMe">Retry</PrimaryButton>
                </div>
                <div v-else class="text-text-tertiary font-medium text-sm">Loading…</div>
            </div>
        </div>
    </div>
</template>

<style scoped></style>
