<script setup lang="ts">
import {
    ClockIcon,
    CalendarIcon,
    Cog6ToothIcon,
    ChartPieIcon,
    ArrowDownTrayIcon,
} from '@heroicons/vue/24/outline'
import { useRouter, useRoute } from 'vue-router'
import { computed } from 'vue'
import {
    Button,
    PrimaryButton,
    LoadingSpinner,
    TooltipProvider,
    Tooltip,
    TooltipTrigger,
    TooltipContent,
    Popover,
    PopoverTrigger,
    PopoverContent,
} from '@solidtime/ui'
import {
    installingUpdate,
    installUpdate,
    updateInstallMessage,
    updatePreferenceChanged,
    updateReady,
    updateVersion,
    releaseUpdateAvailable,
    releaseLatestVersion,
    releaseDownloadUrl,
    releasesUrl,
} from '../utils/appUpdate.ts'

const router = useRouter()
const route = useRoute()

const navItems = [
    {
        name: 'Work',
        path: '/work',
        icon: ClockIcon,
    },
    {
        name: 'Calendar',
        path: '/calendar',
        icon: CalendarIcon,
    },
    {
        name: 'Statistics',
        path: '/statistics',
        icon: ChartPieIcon,
    },
    {
        name: 'Settings',
        path: '/settings',
        icon: Cog6ToothIcon,
    },
]

const currentPath = computed(() => route?.path || '/')

function isActive(path: string) {
    return currentPath.value === path
}

function navigateTo(path: string, event?: MouseEvent) {
    router.push(path)
    // A pointer click leaves the button focused. Unlike the web app, where the
    // sidebar is re-rendered on every page visit, this sidebar persists, so a
    // dialog (command palette, modal) opened later would restore focus to this
    // stale button on close and show its focus ring and tooltip. Keyboard
    // activation (event.detail === 0) keeps focus for accessibility.
    if (event?.detail && event.currentTarget instanceof HTMLElement) {
        event.currentTarget.blur()
    }
}
</script>

<template>
    <TooltipProvider :ignoreNonKeyboardFocus="true">
        <div
            class="w-12 bg-background flex flex-col items-center py-3"
            data-testid="sidebar-navigation">
            <Tooltip v-for="item in navItems" :key="item.path">
                <TooltipTrigger asChild>
                    <Button
                        variant="ghost"
                        :class="[
                            'transition-colors text-text-tertiary w-9 h-9 [&_svg]:size-5',
                            isActive(item.path) &&
                                'text-text-primary shadow-xs bg-quaternary hover:!bg-quaternary',
                        ]"
                        @click="navigateTo(item.path, $event)">
                        <component :is="item.icon" class="w-16 h-16"></component>
                    </Button>
                </TooltipTrigger>
                <TooltipContent side="right">
                    <p>{{ item.name }}</p>
                </TooltipContent>
            </Tooltip>
            <Popover v-if="updateReady">
                <PopoverTrigger asChild>
                    <Button
                        variant="ghost"
                        data-testid="sidebar-update-button"
                        class="relative mt-auto transition-colors text-text-tertiary w-9 h-9 [&_svg]:size-5">
                        <ArrowDownTrayIcon class="w-16 h-16"></ArrowDownTrayIcon>
                        <span
                            data-testid="update-ready-dot"
                            class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500"></span>
                    </Button>
                </PopoverTrigger>
                <PopoverContent
                    side="right"
                    class="z-50 w-64 rounded-md border border-card-background-separator bg-card-background p-4 shadow-md">
                    <div class="text-sm font-medium text-text-primary mb-1">
                        Update{{ updateVersion ? ` ${updateVersion}` : '' }} ready
                    </div>
                    <p class="text-xs text-muted-foreground mb-3">
                        {{ updateInstallMessage }}
                        <span v-if="updatePreferenceChanged">
                            Your new preference applies to future updates.
                        </span>
                    </p>
                    <PrimaryButton
                        class="w-full justify-center"
                        :disabled="installingUpdate"
                        @click="installUpdate">
                        <LoadingSpinner v-if="installingUpdate"></LoadingSpinner>
                        {{ installingUpdate ? 'Restarting...' : 'Restart & Update' }}
                    </PrimaryButton>
                </PopoverContent>
            </Popover>
            <Popover v-else-if="releaseUpdateAvailable">
                <PopoverTrigger asChild>
                    <Button
                        variant="ghost"
                        data-testid="sidebar-release-update-button"
                        class="relative mt-auto transition-colors text-text-tertiary w-9 h-9 [&_svg]:size-5">
                        <ArrowDownTrayIcon class="w-16 h-16"></ArrowDownTrayIcon>
                        <span
                            data-testid="release-update-dot"
                            class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-blue-500"></span>
                    </Button>
                </PopoverTrigger>
                <PopoverContent
                    side="right"
                    class="z-50 w-64 rounded-md border border-card-background-separator bg-card-background p-4 shadow-md">
                    <div class="text-sm font-medium text-text-primary mb-1">
                        Update{{ releaseLatestVersion ? ` ${releaseLatestVersion}` : '' }} available
                    </div>
                    <p class="text-xs text-muted-foreground mb-3">
                        A new release is available on GitHub. Download it manually to update.
                    </p>
                    <a
                        v-if="releaseDownloadUrl"
                        :href="releaseDownloadUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="block w-full">
                        <PrimaryButton class="w-full justify-center">
                            Download
                        </PrimaryButton>
                    </a>
                    <a
                        v-else-if="releasesUrl"
                        :href="releasesUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="block w-full">
                        <PrimaryButton class="w-full justify-center">
                            View Releases
                        </PrimaryButton>
                    </a>
                </PopoverContent>
            </Popover>
        </div>
    </TooltipProvider>
</template>
