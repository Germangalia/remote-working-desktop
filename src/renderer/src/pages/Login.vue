<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { PrimaryButton, SecondaryButton, TextInput } from '@solidtime/ui'
import { useTheme } from '../utils/theme.ts'
import type { OauthAuthStatus, TotpEnrollment } from '../../../preload/interface'

/**
 * The mandatory sign-in gate shown before the app's main window.
 *
 * The first time it appears there are no Google credentials yet, so the user
 * pastes their OAuth client id + secret here (an app created in Google Cloud
 * Console). The main process stores them encrypted in the local database and
 * never puts them in code or the repo. Once configured, a "Sign in with
 * Google" button opens the consent screen; the four-hour session clock decides
 * when the user has to come back and sign in again.
 *
 * The consent screen's answer arrives in the main process, so the outcome of a
 * sign-in comes back over the session-changed push rather than as the reply to
 * the click - which is also what carries a failed sign-in onto this screen.
 */

const showCredentialForm = ref(false)
const clientId = ref('')
const clientSecret = ref('')
const status = ref<OauthAuthStatus | null>(null)
const credentialHint = ref<string | null>(null)
const saving = ref(false)
const signingIn = ref(false)
const message = ref('')

// The one-time-code step. It is reached only after Google accepted the
// account, so these stay empty until the status says a code is being asked
// for; the authenticator app then produces the six-digit code to type in.
const otpCode = ref('')
const verifying = ref(false)
const enrollment = ref<TotpEnrollment | null>(null)

/**
 * Where to create the OAuth client in Google Cloud Console. The main process
 * sends every link the renderer opens to the system browser, so this is a
 * plain anchor - the user can follow it next to this screen.
 */
const credentialsHelpUrl = 'https://console.cloud.google.com/apis/credentials'

/** Set while a consent screen is open, so a push can be told from a click. */
let awaitingConsent = false
let unlistenSessionChanged: (() => void) | null = null

onMounted(async () => {
    await useTheme()
    await refresh()
    unlistenSessionChanged = window.electronAPI.onSessionChanged((payload) => {
        if (awaitingConsent && !payload.ok) message.value = payload.error
        awaitingConsent = false
        refresh()
    })
})

onUnmounted(() => {
    unlistenSessionChanged?.()
    unlistenSessionChanged = null
})

async function refresh(): Promise<void> {
    const [statusRes, hintRes] = await Promise.all([
        window.electronAPI.getAuthStatus(),
        window.electronAPI.getOauthClientIdHint(),
    ])
    if (statusRes.success) status.value = statusRes.data
    if (hintRes.success) credentialHint.value = hintRes.data
}

/**
 * Opens the editor for a pair that is already stored. Neither value is filled
 * in: the main process only ever hands back a masked hint for the client id,
 * and the secret never crosses the IPC boundary, so both fields start empty
 * and only what the user types replaces what is stored.
 */
function openCredentialForm(): void {
    clientId.value = ''
    clientSecret.value = ''
    message.value = ''
    showCredentialForm.value = true
}

function closeCredentialForm(): void {
    showCredentialForm.value = false
    clientId.value = ''
    clientSecret.value = ''
}

async function saveCredentials(): Promise<void> {
    saving.value = true
    message.value = ''
    try {
        const res = await window.electronAPI.saveOauthCredentials({
            clientId: clientId.value.trim(),
            clientSecret: clientSecret.value.trim(),
        })
        if (!res.success) {
            message.value = res.error
            return
        }
        showCredentialForm.value = false
        clientId.value = ''
        clientSecret.value = ''
        await refresh()
    } finally {
        saving.value = false
    }
}

async function signIn(): Promise<void> {
    signingIn.value = true
    message.value = ''
    try {
        // From here the outcome is the main process's to report: it opens the
        // consent screen and waits for the browser to hand the code back.
        awaitingConsent = true
        const res = await window.electronAPI.startLogin()
        if (!res.success) {
            awaitingConsent = false
            message.value = res.error
        } else if (!res.data.ok) {
            awaitingConsent = false
            message.value = res.data.error
        } else {
            await refresh()
        }
    } finally {
        signingIn.value = false
    }
}

/**
 * Fetch the enrolment bundle the first time a code is being asked for. On a
 * fresh machine there is no secret yet, so the main process mints one and
 * hands back the QR (and the base32 for manual entry) to show exactly once;
 * on a machine that already has an authenticator there is nothing to scan,
 * so the bundle comes back empty and only the code box shows.
 */
async function loadEnrollment(): Promise<void> {
    otpCode.value = ''
    message.value = ''
    const res = await window.electronAPI.getTotpEnrollment()
    if (res.success) enrollment.value = res.data
}

// Enter the one-time-code step: ask the main process for whatever enrolment
// state applies. Re-fetched on every entry so a fresh code attempt is not
// shown a stale (or never-shown) secret.
watch(
    () => status.value?.awaiting2FA,
    (awaiting) => {
        if (awaiting) loadEnrollment()
        else {
            enrollment.value = null
            otpCode.value = ''
        }
    }
)

/** Check the typed six-digit code and, on success, let the gate refresh in. */
async function verifyCode(): Promise<void> {
    if (!/\d{6}/.test(otpCode.value.replace(/\s/g, ''))) {
        message.value = 'Enter the six-digit code from your authenticator app.'
        return
    }
    verifying.value = true
    message.value = ''
    try {
        const res = await window.electronAPI.verifyOtpCode(otpCode.value.replace(/\s/g, ''))
        if (res.success) {
            if (res.data.ok) {
                // The main process pushes a session-changed, which refreshes
                // the gate and drops this screen; refresh locally too.
                await refresh()
            } else {
                message.value = res.data.error
            }
        } else {
            message.value = res.error
        }
    } finally {
        verifying.value = false
    }
}
</script>

<template>
    <div class="flex h-screen items-center justify-center bg-background">
        <div class="w-full max-w-md px-6">
            <div
                class="rounded-2xl border border-border-primary bg-default-background p-8 shadow-sm">
                <div class="mb-8 flex flex-col items-center text-center">
                    <img
                        src="/logo.png"
                        alt="Remote Working Desktop logo"
                        class="mb-4 h-16 w-16 rounded-xl" />
                    <h1 class="text-lg font-semibold text-text-primary">Remote Working Desktop</h1>
                    <p class="mt-1 text-sm text-text-tertiary">
                        Sign in with your Google account to continue.
                    </p>
                </div>

                <template v-if="status">
                    <!-- Credentials are not configured yet: what to create, with
                         the console link inside the step it belongs to. -->
                    <div
                        v-if="!status.credentialsConfigured"
                        class="rounded-xl border border-border-primary bg-background p-4 text-sm text-text-tertiary">
                        <p class="font-medium text-text-primary">Set up your Google credentials</p>
                        <p class="mt-1">
                            Create an OAuth app in Google Cloud Console and paste its Client ID and
                            Client Secret here. They are stored encrypted on this computer only and
                            never leave it or go into the repository.
                        </p>
                        <ol class="mt-3 list-decimal space-y-1 pl-5">
                            <li>
                                <a
                                    :href="credentialsHelpUrl"
                                    target="_blank"
                                    rel="noreferrer"
                                    class="text-sky-700 hover:underline dark:text-sky-300">
                                    Open Google Cloud Console
                                </a>
                                and create (or pick) a project.
                            </li>
                            <li>Configure the OAuth consent screen for your organization.</li>
                            <li>Create an OAuth client ID of type "Desktop app".</li>
                            <li>Copy its Client ID and Client Secret and paste them below.</li>
                        </ol>
                    </div>

                    <!-- The editor is the same whether this is the first pair or
                         a change to one already stored. -->
                    <div v-if="showCredentialForm" class="mt-6 space-y-4">
                        <div>
                            <label
                                for="oauth-client-id"
                                class="mb-1.5 block text-sm font-medium text-text-primary">
                                Client ID
                            </label>
                            <TextInput
                                id="oauth-client-id"
                                v-model="clientId"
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
                                v-model="clientSecret"
                                type="password"
                                placeholder="GOCSPX-…" />
                        </div>
                        <p v-if="status.credentialsConfigured" class="text-xs text-text-tertiary">
                            A field left empty keeps the value already stored.
                        </p>
                        <div class="flex justify-end gap-3">
                            <SecondaryButton @click="closeCredentialForm">
                                Cancel
                            </SecondaryButton>
                            <PrimaryButton :loading="saving" @click="saveCredentials">
                                Save
                            </PrimaryButton>
                        </div>
                    </div>

                    <!-- Nothing configured: the only way in is to add a pair. -->
                    <div v-else-if="!status.credentialsConfigured" class="mt-6">
                        <PrimaryButton class="w-full justify-center" @click="showCredentialForm = true">
                            Add Google credentials
                        </PrimaryButton>
                    </div>

                    <!-- Configured: either sign in with Google, or verify the
                         one-time code when that step is up next. -->
                    <div v-else class="mt-6">
                        <!-- The one-time-code step, shown only after Google
                             accepted the account. On a fresh machine the QR
                             plus secret appear once; afterwards only the box. -->
                        <template v-if="status.awaiting2FA">
                            <p class="mb-3 text-sm font-medium text-text-primary">
                                Enter your code
                            </p>

                            <div
                                v-if="enrollment?.secretBase32"
                                class="mb-4 rounded-xl border border-border-primary bg-background p-4">
                                <p class="text-sm font-medium text-text-primary">
                                    Set up your authenticator app
                                </p>
                                <p class="mt-1 text-xs text-text-tertiary">
                                    Scan the code below with Google Authenticator (or a similar
                                    app), or add the account manually and enter this secret:
                                </p>
                                <div
                                    v-if="enrollment.qrDataUrl"
                                    class="mt-3 flex justify-center">
                                    <img
                                        :src="enrollment.qrDataUrl"
                                        alt="Authenticator setup QR code"
                                        class="h-44 w-44 rounded-lg" />
                                </div>
                                <p
                                    class="mt-3 break-all rounded-lg bg-background p-2 font-mono text-xs text-text-secondary">
                                    {{ enrollment.secretBase32 }}
                                </p>
                            </div>

                            <label
                                for="otp-code"
                                class="mb-1.5 block text-sm font-medium text-text-primary">
                                Six-digit code
                            </label>
                            <TextInput
                                id="otp-code"
                                v-model="otpCode"
                                inputmode="numeric"
                                autocomplete="one-time-code"
                                maxlength="10"
                                placeholder="123456"
                                class="text-center tracking-widest" />
                            <div class="mt-4">
                                <PrimaryButton
                                    class="w-full justify-center"
                                    :loading="verifying"
                                    @click="verifyCode">
                                    Verify
                                </PrimaryButton>
                            </div>
                        </template>
                        <!-- No code is owed yet: open the Google consent screen. -->
                        <PrimaryButton
                            v-else
                            class="w-full justify-center"
                            :loading="signingIn"
                            :disabled="status.signInStarted"
                            @click="signIn">
                            {{ status.signInStarted ? 'Opening Google…' : 'Sign in with Google' }}
                        </PrimaryButton>
                    </div>

                    <!-- The configured pair, with its masked hint and editor. -->
                    <div class="mt-4 flex flex-col items-center gap-2">
                        <p v-if="credentialHint" class="text-xs text-text-tertiary">
                            Configured client:
                            <span class="font-mono">{{ credentialHint }}</span>
                        </p>
                        <SecondaryButton size="small" @click="openCredentialForm">
                            Edit Google credentials
                        </SecondaryButton>
                    </div>
                </template>

                <p
                    v-if="message"
                    class="mt-4 rounded-lg bg-error/10 px-3 py-2 text-center text-sm text-error">
                    {{ message }}
                </p>
            </div>
        </div>
    </div>
</template>
