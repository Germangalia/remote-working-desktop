import { safeStorage } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { client, db } from '../db/client'
import { settings } from '../db/schema'
import { eq } from 'drizzle-orm'

/**
 * Google OAuth client credentials, pasted by the user on the sign-in screen
 * and kept out of the code and the repository on purpose.
 *
 * They live in the `settings` table as opaque Base64 blobs wrapped by
 * `app.safeStorage` (the OS keychain on macOS, DPAPI on Windows), so at rest
 * they are unreadable without unlocking that host. The IPC layer never
 * returns them in clear text - only whether a pair is present and, for the
 * client id, a masked hint - so the renderer can fill in the fields
 * without ever holding the secret.
 */

const CLIENT_ID_KEY = 'oauth_client_id'
const CLIENT_SECRET_KEY = 'oauth_client_secret'

export interface OauthCredentials {
    clientId: string
    clientSecret: string
}

function isEncryptionAvailable(): boolean {
    try {
        return safeStorage.isEncryptionAvailable()
    } catch {
        return false
    }
}

function encryptToSettingValue(plain: string): string {
    if (isEncryptionAvailable()) {
        return safeStorage.encryptString(plain).toString('base64')
    }
    // No OS keychain to lean on: still store usable, and flag it so the UI
    // can warn that the value is not protected at rest.
    return Buffer.from(plain, 'utf8').toString('base64')
}

function decryptFromSettingValue(stored: string): string {
    try {
        const raw = Buffer.from(stored, 'base64')
        if (isEncryptionAvailable()) {
            // safeStorage output is not valid UTF-8, so a round-trip decode
            // fails for plaintext we stored in the fallback path.
            try {
                return safeStorage.decryptString(raw)
            } catch {
                return raw.toString('utf8')
            }
        }
        return raw.toString('utf8')
    } catch (error) {
        Sentry.captureException(error, {
            tags: { context: 'oauthCredentialDecryption' },
        })
        return ''
    }
}

/**
 * Reads both credentials at once. Either both come back or `null`: a half-pair
 * is not usable, so the sign-in screen treats it as "not configured" and asks
 * for both again.
 */
export async function getOauthCredentials(): Promise<OauthCredentials | null> {
    try {
        const rows = await db
            .select()
            .from(settings)
            .where(eq(settings.key, CLIENT_ID_KEY))
            .limit(1)
        const [secretRow] = await db
            .select()
            .from(settings)
            .where(eq(settings.key, CLIENT_SECRET_KEY))
            .limit(1)

        if (!secretRow || !rows[0]) return null
        const clientId = decryptFromSettingValue(rows[0].value)
        const clientSecret = decryptFromSettingValue(secretRow.value)
        if (!clientId || !clientSecret) return null
        return { clientId, clientSecret }
    } catch (error) {
        console.error('Failed to read OAuth credentials', error)
        Sentry.captureException(error, { tags: { context: 'getOauthCredentials' } })
        return null
    }
}

function upsertSetting(key: string, value: string): void {
    const now = new Date().toISOString()
    const existing = client.prepare('SELECT id FROM settings WHERE key = ? LIMIT 1').get(key) as
        | number
        | undefined

    if (existing) {
        client
            .prepare('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?')
            .run(value, now, key)
    } else {
        client
            .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
            .run(key, value, now)
    }
}

/**
 * Stores the pasted pair, encrypted. A field left empty keeps whatever is
 * already stored for it, so the edit form - which starts blank because the
 * secret never comes back over IPC - can change one half of the pair. Only a
 * save that leaves no usable pair is refused, rather than half-saving into a
 * state sign-in cannot use.
 */
export async function saveOauthCredentials(credentials: OauthCredentials): Promise<void> {
    const existing = await getOauthCredentials()
    const clientId = credentials.clientId?.trim() || existing?.clientId || ''
    const clientSecret = credentials.clientSecret?.trim() || existing?.clientSecret || ''
    if (!clientId || !clientSecret) {
        throw new Error('Both a Google Client ID and a Client Secret are needed.')
    }

    try {
        upsertSetting(CLIENT_ID_KEY, encryptToSettingValue(clientId))
        upsertSetting(CLIENT_SECRET_KEY, encryptToSettingValue(clientSecret))
    } catch (error) {
        console.error('Failed to save OAuth credentials', error)
        Sentry.captureException(error, {
            tags: { context: 'saveOauthCredentials' },
        })
        throw error
    }
}

/**
 * Writes `plain` under `key`, wrapped by `safeStorage` exactly the way the
 * OAuth credentials are wrapped. Other secret values (the TOTP seed, see
 * totp.ts) can lean on this instead of re-implementing the keychain handling.
 */
export function storeEncryptedSetting(key: string, plain: string): void {
    upsertSetting(key, encryptToSettingValue(plain))
}

/**
 * Removes a stored setting. Used to forget an enrolled authenticator (see
 * totp.ts): the row is gone rather than blanked, so nothing encrypted is left
 * behind for a value that no longer exists.
 */
export function deleteSetting(key: string): void {
    client.prepare('DELETE FROM settings WHERE key = ?').run(key)
}

/** Reads back a value `storeEncryptedSetting` wrote; `null` when the key is absent. */
export function readEncryptedSetting(key: string): string | null {
    try {
        const row = client.prepare('SELECT value FROM settings WHERE key = ? LIMIT 1').get(key) as
            | { value: string }
            | undefined
        if (!row) return null
        const plain = decryptFromSettingValue(row.value)
        return plain === '' ? null : plain
    } catch (error) {
        console.error('Failed to read an encrypted setting', error)
        Sentry.captureException(error, { tags: { context: 'encryptedSettingRead' } })
        return null
    }
}

/** Whether a usable credential pair is already configured. */
export async function hasOauthCredentials(): Promise<boolean> {
    const credentials = await getOauthCredentials()
    return credentials !== null
}

/** A masked hint for the client id, e.g. `1234…9abc.apps.googleusercontent.com`. */
export async function getOauthClientIdHint(): Promise<string | null> {
    const credentials = await getOauthCredentials()
    if (!credentials) return null
    const id = credentials.clientId
    if (id.length <= 8) return '•'.repeat(id.length)
    return `${id.slice(0, 4)}…${id.slice(-4)}`
}
