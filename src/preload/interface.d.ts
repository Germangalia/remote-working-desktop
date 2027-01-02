export type UpdateChannel = 'stable' | 'beta'

export interface AppSettings {
    widgetActivated: boolean
    trayTimerActivated: boolean
    idleDetectionEnabled: boolean
    idleThresholdMinutes: number
    activityTrackingEnabled: boolean
    updateChannel: UpdateChannel
    autoInstallUpdatesEnabled: boolean
    /** Days recorded activity is kept; 0 keeps it forever */
    activityRetentionDays: number
}

export interface ReleaseInfo {
    version: string
    tag: string
    prerelease: boolean
    publishedAt: string
}

export interface DownloadedUpdate {
    version?: string
    installsAutomatically: boolean
}

/**
 * What the GitHub release check found. Unlike `DownloadedUpdate` nothing is on
 * disk here: `downloadUrl` is a link to the published installer, and installing it
 * stays the user's own doing.
 */
export interface ReleaseCheckResult {
    success: boolean
    currentVersion: string
    latestVersion?: string
    updateAvailable: boolean
    downloadUrl?: string
    releasesUrl: string
    error?: string
}

export interface WindowActivityStats {
    appName: string
    url: string | null
    windowTitle: string | null
    count: number
}

export interface WindowActivityHistoryAppUsage {
    appName: string
    seconds: number
}

export interface WindowActivityHistoryDay {
    /** Local calendar day in YYYY-MM-DD format. */
    date: string
    seconds: number
    apps: WindowActivityHistoryAppUsage[]
}

export interface WindowActivityTimelineEntry {
    /** UTC ISO start of the entry. */
    start: string
    /** UTC ISO wall-clock end of the entry. */
    end: string
    /** Active seconds for activities, idle seconds for idle entries. */
    seconds: number
    isIdle: boolean
    /** True for the still-running activity; its end is the time of the query. */
    isCurrent: boolean
    appName: string | null
    windowTitle: string | null
    url: string | null
}

export interface XWinExtensionStatus {
    applicable: boolean
    /** restart: installed, GNOME Shell loads it after the next login */
    state: 'missing' | 'restart' | 'disabled' | 'ready' | 'error'
    error?: string
}

export interface XWinExtensionActionResult {
    success: boolean
    status: XWinExtensionStatus
    error?: string
}

export type RuleMatchType = 'contains' | 'equals'

export interface ActivityRuleInput {
    enabled: boolean
    priority: number
    appPattern: string | null
    appMatch: RuleMatchType
    titlePattern: string | null
    titleMatch: RuleMatchType
    urlPattern: string | null
    urlMatch: RuleMatchType
    organizationId: string
    projectId: string | null
    taskId: string | null
    description: string | null
    billable: boolean
    mergeGapMinutes: number
    minDurationMinutes: number
}

export interface ActivityRule extends ActivityRuleInput {
    id: number
    createdAt: string
    updatedAt: string
}

export interface RulePreview {
    matchedSeconds: number
    suggestionCount: number
    suggestedSeconds: number
    topApps: string[]
}

export interface RuleSuggestion {
    id: string
    ruleId: number
    start: string
    end: string
    activeSeconds: number
    ongoing: boolean
    projectId: string | null
    taskId: string | null
    description: string
    billable: boolean
    evidence: string[]
}

export interface RuleSuggestionsRequest {
    start: string
    end: string
    organizationId: string
    timeEntries: { start: string; end: string | null }[]
}

export type IpcResult<T> = { success: true; data: T } | { success: false; error: string }

export interface OauthAuthUser {
    name: string
    email: string
    profilePhotoUrl: string | null
}

export interface OauthAuthStatus {
    signedIn: boolean
    signInStarted: boolean
    /** ISO timestamp the session runs out, or null when not signed in. */
    sessionExpiresAt: string | null
    credentialsConfigured: boolean
    user: OauthAuthUser | null
    /** Google accepted the account but the one-time code has not been verified yet. */
    awaiting2FA: boolean
    /** Whether an authenticator-app secret is enrolled on this machine. */
    totpConfigured: boolean
}

/** The client id/secret the user pastes on the sign-in screen. */
export interface OauthCredentialsInput {
    clientId: string
    clientSecret: string
}

export type OauthCallbackResult = { ok: true; user: OauthAuthUser } | { ok: false; error: string }

export type OauthStartLoginResult = { ok: true } | { ok: false; error: string }

/**
 * The one-time-code step the sign-in screen shows after Google accepted the
 * account. `secretBase32` and `qrDataUrl` are only sent on first enrolment;
 * the stored secret is never returned.
 */
export interface TotpEnrollment {
    configured: boolean
    accountEmail: string | null
    secretBase32: string | null
    qrDataUrl: string | null
    otpauthUri: string | null
}

/** The outcome of checking a typed one-time code. */
export type OtpVerifyResult = { ok: true; sessionExpiresAt: string } | { ok: false; error: string }

export interface IElectronAPI {
    loadPreferences: () => Promise<void>
    showMainWindow: () => void
    hideMainWindow: () => void
    showMiniWindow: () => void
    hideMiniWindow: () => void
    /** Returns a cleanup function that removes the listener. */
    onUpdateAvailable: (callback: () => void) => () => void
    /** Returns a cleanup function that removes the listener. */
    onUpdateDownloaded: (callback: (update: DownloadedUpdate) => void) => () => void
    updateAutoInstallUpdates: (
        enabled: boolean
    ) => Promise<{ success: boolean; appliesToCurrentUpdate: boolean; error?: string }>
    listReleases: () => Promise<{ success: boolean; releases?: ReleaseInfo[]; error?: string }>
    cleanupOldActivity: () => Promise<{
        success: boolean
        data?: { deletedRows: number }
        error?: string
    }>
    downloadVersion: (tag: string) => Promise<{ success: boolean; error?: string }>
    /**
     * Check, download and install in one call — the manual "Update now" button.
     * `notAvailable` distinguishes "already up to date" from a real failure.
     */
    updateNow: () => Promise<{ success: boolean; notAvailable?: boolean; error?: string }>
    /** Returns a cleanup function that removes the listener. */
    onUpdateNotAvailable: (callback: () => void) => () => void
    installUpdate: () => void
    startTimer: () => void
    stopTimer: () => void
    startBreak: () => void
    resumeAfterBreak: () => void
    /** Returns a cleanup function that removes the listener. */
    onAutoUpdaterError: (callback: (error: string | undefined) => void) => () => void
    onStartTimer: (callback: () => void) => void
    onStopTimer: (callback: () => void) => void
    onStartBreak: (callback: () => void) => void
    onResumeAfterBreak: (callback: () => void) => void
    updateTrayState: (timeEntry: string, showTimer: boolean) => void
    updateAutoUpdater: () => void
    /**
     * Whether electron-updater can run in this install. A macOS build published
     * without a code signature cannot — Squirrel.Mac will not install an update
     * into it — so `reason` says why and `releasesUrl` points at the release page
     * to download from instead.
     */
    getUpdateSupport: () => Promise<{
        automaticUpdatesSupported: boolean
        reason: string
        releasesUrl: string
    }>
    /**
     * Ask GitHub for the newest published release. The manual button in Settings,
     * and the only update path on a build where electron-updater is switched off —
     * it never downloads or installs anything.
     */
    checkForNewRelease: () => Promise<ReleaseCheckResult>
    /** The startup check's answer, or null when it has not finished (or ran at all). */
    getReleaseCheckResult: () => Promise<ReleaseCheckResult | null>
    /**
     * A startup or login check found a newer published release.
     * Returns a cleanup function that removes the listener.
     */
    onUpdateAvailableFromGitHub: (
        callback: (info: {
            currentVersion: string
            latestVersion?: string
            updateAvailable: boolean
            downloadUrl?: string
            releasesUrl: string
        }) => void
    ) => () => void
    updateUpdateChannel: (channel: UpdateChannel) => Promise<{ success: boolean; error?: string }>
    updateIdleThreshold: (thresholdMinutes: number) => void
    updateIdleDetectionEnabled: (enabled: boolean) => void
    updateActivityTrackingEnabled: (enabled: boolean) => void
    timerStateChanged: (running: boolean) => void
    onIdleDialogResponse: (
        callback: (data: { choice: number; idleStartTime: string; idleEndTime: string }) => void
    ) => () => void // Returns cleanup function to remove listener
    getActivityTrackingSupport: () => Promise<{ supported: boolean; reason?: string }>
    /** True inside a Flatpak sandbox, where Flathub handles updates. */
    isFlatpak: boolean
    /**
     * Base URL of the API this app runs for itself on 127.0.0.1, or null when the
     * main process could not start it. Handed to the window as a command line
     * argument, so it is set before the renderer runs.
     */
    localApiEndpoint: string | null
    /** Same value again, for code that runs before the window got its argument. */
    getLocalApiEndpoint: () => Promise<string | null>
    getSettings: () => Promise<{ success: boolean; data?: AppSettings; error?: string }>
    updateSettings: (
        settings: Partial<AppSettings>
    ) => Promise<{ success: boolean; data?: AppSettings; error?: string }>
    getWindowActivityStats: (startDate: string, endDate: string) => Promise<WindowActivityStats[]>
    getWindowActivityHistory: (
        startDate: string,
        endDate: string
    ) => Promise<WindowActivityHistoryDay[]>
    getWindowActivityTimeline: (
        startDate: string,
        endDate: string
    ) => Promise<WindowActivityTimelineEntry[]>
    getAppIcon: (appName: string) => Promise<string | null>
    getIcons: (names: string[]) => Promise<Record<string, string | null>>
    clearIconCache: () => Promise<{ success: boolean }>
    onAppIconsChanged: (callback: (appNames: string[]) => void) => () => void
    checkScreenRecordingPermission: () => Promise<boolean>
    requestScreenRecordingPermission: () => Promise<boolean>
    deleteAllWindowActivities: () => Promise<{ success: boolean; error?: string }>
    deleteAllActivityPeriods: () => Promise<{ success: boolean; error?: string }>
    deleteWindowActivitiesInRange: (
        startDate: string,
        endDate: string
    ) => Promise<{ success: boolean; error?: string }>
    deleteActivityPeriodsInRange: (
        startDate: string,
        endDate: string
    ) => Promise<{ success: boolean; error?: string }>
    setTitleBarOverlay: (theme: 'dark' | 'light') => void
    getAppVersion: () => Promise<string>
    getActivityRules: () => Promise<IpcResult<ActivityRule[]>>
    createActivityRule: (rule: ActivityRuleInput) => Promise<IpcResult<ActivityRule>>
    updateActivityRule: (id: number, rule: ActivityRuleInput) => Promise<IpcResult<ActivityRule>>
    deleteActivityRule: (id: number) => Promise<IpcResult<null>>
    previewActivityRule: (
        rule: ActivityRuleInput,
        start: string,
        end: string
    ) => Promise<IpcResult<RulePreview>>
    getRuleSuggestions: (request: RuleSuggestionsRequest) => Promise<IpcResult<RuleSuggestion[]>>
    dismissRuleSuggestion: (suggestion: {
        ruleId: number
        start: string
        end: string
    }) => Promise<IpcResult<null>>
    getXWinExtensionStatus: () => Promise<XWinExtensionStatus>
    installXWinExtension: () => Promise<XWinExtensionActionResult>
    enableXWinExtension: () => Promise<XWinExtensionActionResult>
    getAuthStatus: () => Promise<IpcResult<OauthAuthStatus>>
    startLogin: () => Promise<IpcResult<OauthStartLoginResult>>
    getOauthClientIdHint: () => Promise<IpcResult<string | null>>
    saveOauthCredentials: (credentials: OauthCredentialsInput) => Promise<IpcResult<null>>
    verifyOtpCode: (code: string) => Promise<IpcResult<OtpVerifyResult>>
    getTotpEnrollment: () => Promise<IpcResult<TotpEnrollment>>
    /** Ends the session now; the sign-in gate comes back on the next push. */
    signOut: () => Promise<IpcResult<null>>
    /**
     * Forgets the enrolled authenticator and ends the session with it. Nothing
     * about the stored secret comes back - the new one only appears during the
     * next sign-in's enrolment.
     */
    resetTotp2FA: () => Promise<IpcResult<null>>
    onSessionExpired: (callback: () => void) => void
    /** The callback fires for every session change; the return value stops it. */
    onSessionChanged: (callback: (payload: OauthCallbackResult) => void) => () => void
}

declare global {
    interface Window {
        electronAPI: IElectronAPI
    }
}
