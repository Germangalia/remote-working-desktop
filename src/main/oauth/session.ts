import crypto from 'crypto'
import { shell } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { db } from '../db/client'
import { localUsers, localMemberships, timeEntries, settings } from '../db/schema'
import { eq } from 'drizzle-orm'
import { getOauthCredentials } from './credentials'
import { openLoopbackReceiver, type LoopbackReceiver } from './callbackServer'
import { isE2ETesting } from '../env'
import {
    getTotpSecret,
    hasTotpSecret,
    verifyTotpCode,
    generateTotpSecret,
    storeTotpSecret,
    clearTotpSecret,
    buildOtpauthUri,
    qrDataUrl,
} from './totp'

/**
 * Google sign-in for this app.
 *
 * There is no server behind it: the OAuth credentials live only on this
 * machine's database (encrypted with the OS keychain, see credentials.ts),
 * the consent screen opens in the system browser, and the authorization code
 * comes back to a loopback listener this process opens for the duration of the
 * attempt (see callbackServer.ts). The profile Google returns becomes the
 * app's local account, and a four-hour session clock decides when the renderer
 * must send the window back to the sign-in screen.
 */

export const SESSION_TTL_MS = 4 * 60 * 60 * 1000
const SESSION_START_KEY = 'oauth_session_started_at'

const OAUTH_SCOPES = 'openid email profile'
const AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo'

/** Attempts older than this are dropped: their code will not outlive it either,
 *  and the loopback listener stops with them. */
const ATTEMPT_TTL_MS = 10 * 60 * 1000

interface PendingAttempt {
    state: string
    codeVerifier: string
    redirectUri: string
    receiver: LoopbackReceiver
}

let pendingAttempt: PendingAttempt | null = null

/** Drops the current attempt and stops its listener. */
function clearPendingAttempt(): void {
    pendingAttempt?.receiver.close()
    pendingAttempt = null
}

// A TOTP code is only checked by the main process, so "is a real person in
// front of this computer right now" is decided per run of the app, not just
// by the four-hour clock. It starts false on every launch and is true only
// after a valid code for this process; the renderer is not trusted with it.
let totpVerifiedThisRun = false

// The Google account that has accepted sign-in but is still waiting on its
// one-time code. Kept in memory for this process only: a restart means the
// user re-enters the code, which is the point of the factor.
let pending2FA: OauthAuthUser | null = null

const HOST_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const HOST_WEEK_START = 'monday'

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
    /**
     * Google accepted the account, but the one-time code has not been verified
     * in this process yet - the sign-in screen asks for it before the session
     * starts. The session clock stays off while this is true.
     */
    awaiting2FA: boolean
    /**
     * Whether an authenticator-app secret is enrolled on this machine. When
     * false and a Google account just signed in, the sign-in screen shows the
     * enrollment QR before the code field.
     */
    totpConfigured: boolean
}

/**
 * The one-time-code step the sign-in screen shows after Google accepts the
 * account. `secretBase32` and `qrDataUrl` are only ever sent to the screen
 * that enrolls the authenticator app for the first time; the stored secret
 * itself is never returned.
 */
export interface TotpEnrollment {
    configured: boolean
    accountEmail: string | null
    secretBase32: string | null
    qrDataUrl: string | null
    otpauthUri: string | null
}

export type OauthCallbackResult = { ok: true; user: OauthAuthUser } | { ok: false; error: string }

/** The outcome of checking a typed one-time code. */
export type OtpVerifyResult = { ok: true; sessionExpiresAt: string } | { ok: false; error: string }

function newId(): string {
    return crypto.randomUUID()
}

function toAuthUser(row: {
    name: string
    email: string
    profilePhotoUrl: string | null
}): OauthAuthUser {
    return { name: row.name, email: row.email, profilePhotoUrl: row.profilePhotoUrl }
}

async function getSessionStart(): Promise<Date | null> {
    try {
        const [row] = await db.select().from(settings).where(eq(settings.key, SESSION_START_KEY))
        if (!row?.value) return null
        const started = new Date(row.value)
        return isNaN(started.getTime()) ? null : started
    } catch {
        return null
    }
}

async function writeSessionStart(started: Date): Promise<void> {
    const value = started.toISOString()
    const existing = await db.select().from(settings).where(eq(settings.key, SESSION_START_KEY))
    if (existing.length > 0) {
        await db
            .update(settings)
            .set({ value, updatedAt: new Date().toISOString() })
            .where(eq(settings.key, SESSION_START_KEY))
    } else {
        await db
            .insert(settings)
            .values({ key: SESSION_START_KEY, value, updatedAt: new Date().toISOString() })
    }
}

/**
 * Sign-in state, answered through IPC.
 *
 * Under E2E there is no browser round trip to wait for, so the account the
 * local API already owns is reported as signed in and the four-hour clock is
 * left off - the specs exercise the app itself, not the sign-in screen.
 */
export async function getAuthStatus(): Promise<OauthAuthStatus> {
    if (isE2ETesting()) {
        const [user] = await db.select().from(localUsers).limit(1)
        return {
            signedIn: true,
            signInStarted: false,
            sessionExpiresAt: null,
            credentialsConfigured: false,
            user: user ? toAuthUser(user) : null,
            awaiting2FA: false,
            totpConfigured: false,
        }
    }

    const [credentials, sessionStart, totpConfigured] = await Promise.all([
        getOauthCredentials(),
        getSessionStart(),
        hasTotpSecret(),
    ])
    const sessionLive =
        sessionStart !== null && Date.now() < sessionStart.getTime() + SESSION_TTL_MS
    // The clock alone is not enough: the code must have been verified in this
    // process too, and it is only true after a valid check since the launch.
    const signedIn = sessionLive && totpVerifiedThisRun
    const [user] = await db.select().from(localUsers).limit(1)

    return {
        signedIn,
        signInStarted: pendingAttempt !== null,
        sessionExpiresAt: signedIn
            ? new Date(sessionStart!.getTime() + SESSION_TTL_MS).toISOString()
            : null,
        credentialsConfigured: credentials !== null,
        user: user ? toAuthUser(user) : null,
        awaiting2FA: !signedIn && pending2FA !== null,
        totpConfigured,
    }
}

/**
 * Opens the Google consent screen with a fresh PKCE attempt.
 *
 * The attempt owns a loopback listener for its whole lifetime: Google only
 * accepts a `redirect_uri` it can hand to a client it believes is listening,
 * so the URL the consent screen is given and the URL replayed at token exchange
 * are the same one this function built. The `state` proves the callback
 * belongs to this attempt; the code verifier never leaves the main process.
 *
 * `notify` reports how the attempt ended, whether it landed or timed out, so
 * the sign-in screen can react without polling.
 */
export async function startLogin(
    notify: (result: OauthCallbackResult) => void
): Promise<{ ok: true } | { ok: false; error: string }> {
    if (isE2ETesting()) return { ok: false, error: 'Sign-in is not used during tests.' }

    const credentials = await getOauthCredentials()
    if (!credentials) {
        return { ok: false, error: 'Google credentials are not configured yet.' }
    }

    // A click while an attempt is still open replaces it. The listener it owned
    // is closed here, otherwise its port would sit idle until its own timeout.
    clearPendingAttempt()

    let receiver: LoopbackReceiver
    try {
        receiver = await openLoopbackReceiver(ATTEMPT_TTL_MS)
    } catch (error) {
        console.error('Could not open the sign-in callback listener', error)
        Sentry.captureException(error, { tags: { context: 'oauthCallbackListener' } })
        return {
            ok: false,
            error: 'Could not open the sign-in callback on this computer. Try signing in again.',
        }
    }

    try {
        // PKCE: the verifier is random bytes, the challenge its SHA-256, both
        // base64url without padding - Google's required profile for native
        // clients that own no trusted redirect host.
        const codeVerifier = crypto.randomBytes(32).toString('base64url')
        const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')
        const state = crypto.randomBytes(16).toString('base64url')
        pendingAttempt = {
            state,
            codeVerifier,
            redirectUri: receiver.redirectUri,
            receiver,
        }

        const url = new URL(AUTHORIZATION_URL)
        url.searchParams.set('client_id', credentials.clientId)
        url.searchParams.set('redirect_uri', receiver.redirectUri)
        url.searchParams.set('response_type', 'code')
        url.searchParams.set('scope', OAUTH_SCOPES)
        url.searchParams.set('state', state)
        url.searchParams.set('code_challenge', codeChallenge)
        url.searchParams.set('code_challenge_method', 'S256')

        // What Google is asked for, printed where the user can compare it with
        // the request details Google shows on a rejected consent screen.
        console.log(`Sign-in request sent to Google: redirect_uri=${receiver.redirectUri}`)

        await shell.openExternal(url.toString())

        // The listener stays open until the browser answers or the attempt
        // runs out; either way the window is told what happened, and the
        // attempt is dropped with it so the sign-in screen is not left
        // waiting on a listener that already closed.
        void receiver.waitForCallback().then(async (params) => {
            if (pendingAttempt?.receiver !== receiver) return
            const result = params
                ? await completeAuthorization(params, receiver.redirectUri)
                : { ok: false as const, error: 'The sign-in was not completed in the browser.' }
            clearPendingAttempt()
            notify(result)
        })

        return { ok: true }
    } catch (error) {
        clearPendingAttempt()
        console.error('Failed to start Google sign-in', error)
        Sentry.captureException(error, { tags: { context: 'oauthStartLogin' } })
        return {
            ok: false,
            error: error instanceof Error ? error.message : 'Failed to start sign-in.',
        }
    }
}

/**
 * What the browser's hand-off turns into: exchange the code, read the profile,
 * make it the local account and start the four-hour clock. Errors come back as
 * `{ ok: false }` with a message the sign-in screen can show.
 */
async function completeAuthorization(
    params: URLSearchParams,
    redirectUri: string
): Promise<OauthCallbackResult> {
    const code = params.get('code')
    const state = params.get('state')
    const errorParam = params.get('error')
    const errorDescription = params.get('error_description')

    if (errorParam) {
        clearPendingAttempt()
        return {
            ok: false,
            error:
                errorParam === 'access_denied'
                    ? 'You closed the sign-in before authorizing.'
                    : errorDescription || `Google declined the sign-in (${errorParam}).`,
        }
    }
    if (!code || !state || !pendingAttempt || pendingAttempt.state !== state) {
        clearPendingAttempt()
        return {
            ok: false,
            error: 'The sign-in response did not match this app. Please try again.',
        }
    }

    const credentials = await getOauthCredentials()
    const verifier = pendingAttempt.codeVerifier
    clearPendingAttempt()
    if (!credentials) {
        return { ok: false, error: 'Google credentials are no longer configured.' }
    }

    let tokens: { access_token?: string; error?: string; error_description?: string }
    try {
        const response = await fetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code,
                client_id: credentials.clientId,
                client_secret: credentials.clientSecret,
                redirect_uri: redirectUri,
                grant_type: 'authorization_code',
                code_verifier: verifier,
            }).toString(),
        })
        tokens = (await response.json()) as typeof tokens
    } catch (error) {
        console.error('OAuth token exchange failed', error)
        Sentry.captureException(error, { tags: { context: 'oauthTokenExchange' } })
        return { ok: false, error: 'Could not reach Google. Check this computer’s internet.' }
    }
    if (!tokens?.access_token) {
        // Only the error label is logged, never a credential.
        console.error('OAuth token exchange rejected', tokens?.error)
        return {
            ok: false,
            error: tokens?.error_description || 'Google did not accept the sign-in.',
        }
    }

    const profile = await fetchProfile(tokens.access_token)
    if (!profile) {
        return { ok: false, error: 'Google did not return a profile for this account.' }
    }

    try {
        await signInWithProfile(profile)
    } catch (error) {
        console.error('Failed to store the signed-in account', error)
        Sentry.captureException(error, { tags: { context: 'oauthSignIn' } })
        return { ok: false, error: 'The sign-in finished but the account could not be saved.' }
    }
    return { ok: true, user: profile }
}

interface GoogleProfile {
    name: string
    email: string
    emailVerified: boolean
    profilePhotoUrl: string | null
}

async function fetchProfile(accessToken: string): Promise<GoogleProfile | null> {
    try {
        const response = await fetch(USERINFO_URL, {
            headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (!response.ok) return null
        const body = (await response.json()) as {
            name?: string
            email?: string
            verified_email?: boolean
            picture?: string
        }
        // The account owns its email verification; an unverified one does not count.
        if (!body.email || !body.verified_email) return null
        return {
            name: body.name || body.email,
            email: body.email,
            emailVerified: body.verified_email,
            profilePhotoUrl: body.picture ?? null,
        }
    } catch {
        return null
    }
}

/**
 * The Google profile becomes the local account. A row for that email already
 * here is updated in place; otherwise a new row is added and, when the app
 * ran before with the seeded local account, its memberships and time entries
 * are re-pointed at the real person and the placeholder row is removed, so
 * nothing typed before the first sign-in is orphaned.
 */
async function signInWithProfile(profile: GoogleProfile): Promise<void> {
    const now = new Date().toISOString()
    const existing = await db.select().from(localUsers).where(eq(localUsers.email, profile.email))

    let user
    if (existing.length > 0) {
        user = (
            await db
                .update(localUsers)
                .set({
                    name: profile.name,
                    profilePhotoUrl: profile.profilePhotoUrl,
                    updatedAt: now,
                })
                .where(eq(localUsers.id, existing[0].id))
                .returning()
        )[0]
    } else {
        user = (
            await db
                .insert(localUsers)
                .values({
                    id: newId(),
                    name: profile.name,
                    email: profile.email,
                    profilePhotoUrl: profile.profilePhotoUrl,
                    timezone: HOST_TZ,
                    weekStart: HOST_WEEK_START,
                })
                .returning()
        )[0]

        // The first sign-in usually happens with the seed's "Local User" already
        // in place. Fold that row's memberships and time entries onto the real
        // account, then drop the placeholder so we never have two owners.
        const previous = (await db.select().from(localUsers).limit(1))[0]
        if (previous && previous.id !== user.id) {
            await db
                .update(localMemberships)
                .set({ userId: user.id })
                .where(eq(localMemberships.userId, previous.id))
            await db
                .update(timeEntries)
                .set({ userId: user.id })
                .where(eq(timeEntries.userId, previous.id))
            await db.delete(localUsers).where(eq(localUsers.id, previous.id))
        }
    }

    // The password factor is done. The session clock starts only once the
    // one-time code is checked in this process, so the account that just
    // cleared Google is held here until a valid code arrives.
    pending2FA = toAuthUser(user)
}

/**
 * What the sign-in screen asks after Google accepted the account: the QR /
 * secret to enrol the authenticator app the first time, or, once a secret is
 * stored, just the confirmation that one is. The stored secret is never the
 * thing that comes back - only a freshly minted one, on its first enrolment.
 */
export async function getTotpEnrollment(): Promise<TotpEnrollment> {
    if (isE2ETesting()) {
        return {
            configured: false,
            accountEmail: null,
            secretBase32: null,
            qrDataUrl: null,
            otpauthUri: null,
        }
    }

    const secret = getTotpSecret()
    if (secret) {
        // Already enrolled: there is nothing to scan, and the secret stays put.
        return {
            configured: true,
            accountEmail: pending2FA?.email ?? null,
            secretBase32: null,
            qrDataUrl: null,
            otpauthUri: null,
        }
    }
    if (!pending2FA) {
        // Not in the one-time-code step, so no enrolment is on offer.
        return {
            configured: false,
            accountEmail: null,
            secretBase32: null,
            qrDataUrl: null,
            otpauthUri: null,
        }
    }

    const fresh = generateTotpSecret()
    try {
        storeTotpSecret(fresh)
    } catch (error) {
        console.error('Failed to store the TOTP secret', error)
        Sentry.captureException(error, { tags: { context: 'totpEnrol' } })
        return {
            configured: false,
            accountEmail: pending2FA.email,
            secretBase32: null,
            qrDataUrl: null,
            otpauthUri: null,
        }
    }
    const uri = buildOtpauthUri(pending2FA.email, fresh)
    const qr = await qrDataUrl(uri)
    return {
        configured: false,
        accountEmail: pending2FA.email,
        secretBase32: fresh,
        qrDataUrl: qr,
        otpauthUri: uri,
    }
}

/**
 * Check a typed one-time code against the stored secret. On success the
 * session clock starts and the "is a person present" flag turns on for this
 * run; a bad code starts nothing.
 */
export async function verifyOtpCode(code: string): Promise<OtpVerifyResult> {
    if (isE2ETesting()) return { ok: false, error: 'Sign-in is not used during tests.' }
    if (!pending2FA) return { ok: false, error: 'Sign in with Google first.' }

    const secret = getTotpSecret()
    if (!secret) {
        return { ok: false, error: 'No authenticator is enrolled for this account yet.' }
    }
    if (!verifyTotpCode(secret, code)) {
        return { ok: false, error: 'That code is not valid. Check your authenticator app.' }
    }

    try {
        await writeSessionStart(new Date())
    } catch (error) {
        console.error('The code was accepted but the session could not be started', error)
        Sentry.captureException(error, { tags: { context: 'totpVerify' } })
        return { ok: false, error: 'The code was accepted but the session could not be started.' }
    }
    totpVerifiedThisRun = true
    pending2FA = null
    return { ok: true, sessionExpiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString() }
}

/**
 * Drop the in-process 2FA state. Called when the session clock runs out so a
 * re-sign-in asks for a fresh Google round plus a fresh code, not just the
 * code field the account last cleared.
 */
export function clearPending2FA(): void {
    pending2FA = null
    totpVerifiedThisRun = false
}

/**
 * Sign out: end this session now instead of waiting for the clock.
 *
 * The stored session start is deleted, so the gate shows the sign-in screen
 * again even after a restart, and the in-process flags are dropped the same way
 * an expiry drops them. The enrolled authenticator is kept on purpose: signing
 * out does not unregister it, so the next sign-in needs Google plus a code from
 * the same app. A half-finished browser attempt is cancelled too, so a sign-out
 * during sign-in stops the loopback listener rather than leaving it open.
 */
export async function signOut(): Promise<void> {
    clearPendingAttempt()
    clearPending2FA()
    await clearSessionStart('oauthSignOut')
}

/**
 * Forget the authenticator app enrolled on this machine.
 *
 * Needed when the phone holding the authenticator changes, is wiped or is lost:
 * without this there is no way back except deleting the database. The stored
 * secret is deleted - not replaced, not returned - so the only secret the
 * renderer ever sees again is the freshly minted one during the next enrolment.
 *
 * The session ends with it. Codes are what opened the session, so an app that
 * can no longer produce them must not keep one, and dropping the stored session
 * start puts the window back on the sign-in screen. The next Google round then
 * finds no secret stored and offers a new QR to scan, which is exactly the
 * re-enrolment path the sign-in screen already knows.
 */
export async function resetTotp2FA(): Promise<void> {
    if (!hasTotpSecret()) {
        throw new Error('There is no authenticator app enrolled on this computer yet.')
    }
    try {
        clearTotpSecret()
    } catch (error) {
        console.error('Failed to clear the TOTP secret', error)
        Sentry.captureException(error, { tags: { context: 'totpReset' } })
        throw new Error('The authenticator could not be removed. Try again.')
    }
    clearPendingAttempt()
    clearPending2FA()
    await clearSessionStart('totpReset')
}

/** Deletes the stored session start. Shared by sign-out and the 2FA reset. */
async function clearSessionStart(context: string): Promise<void> {
    try {
        await db.delete(settings).where(eq(settings.key, SESSION_START_KEY))
    } catch (error) {
        console.error('The session could not be cleared', error)
        Sentry.captureException(error, { tags: { context } })
        throw new Error('You were signed out of this window, but the session was not cleared.')
    }
}
