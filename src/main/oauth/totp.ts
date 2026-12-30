import crypto from 'crypto'
import { toBuffer } from 'qrcode'
import * as Sentry from '@sentry/electron/main'
import { storeEncryptedSetting, readEncryptedSetting, deleteSetting } from './credentials'

/**
 * A time-based one-time password (RFC 6238) factor, kept entirely on this
 * machine.
 *
 * Google sign-in proves the account's password; a code the user's authenticator
 * app computes from a shared secret proves a person who holds the device is
 * present right now. The secret is wrapped by `safeStorage` in the local
 * database (see credentials.ts) - it never lives in code or the repository, and
 * the main process is what checks a code against it, so a wrong or replayed
 * code is rejected before any session starts.
 */

const TOTP_SECRET_KEY = 'oauth_totp_secret'

/** Shown in the otpauth URI so the authenticator labels the entry. */
const ISSUER = 'Remote Working Desktop'

const PERIOD_SECONDS = 30
const DIGITS = 6
const HMAC_ALGORITHM = 'sha1'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Encode bytes as RFC 4648 base32, uppercase, no padding. */
function base32Encode(input: Buffer): string {
    let bits = 0
    let value = 0
    let output = ''
    for (const byte of input) {
        value = (value << 8) | byte
        bits += 8
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
            bits -= 5
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
    }
    return output
}

/**
 * Decode base32 back to bytes. Tolerant of case, whitespace and trailing
 * padding - the value is read back from storage, not typed by a user.
 */
function base32Decode(input: string): Buffer {
    const cleaned = input.toUpperCase().replace(/[=\s]+/g, '')
    let bits = 0
    let value = 0
    const bytes: number[] = []
    for (const char of cleaned) {
        const index = BASE32_ALPHABET.indexOf(char)
        if (index === -1) continue
        value = (value << 5) | index
        bits += 5
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff)
            bits -= 8
        }
    }
    return Buffer.from(bytes)
}

/** A fresh secret a user's authenticator app can enrol (10 random bytes). */
export function generateTotpSecret(): string {
    return base32Encode(crypto.randomBytes(10))
}

/** The URI an authenticator app scans/enters to start producing codes. */
export function buildOtpauthUri(email: string, secretBase32: string): string {
    const issuer = encodeURIComponent(ISSUER)
    const account = encodeURIComponent(email)
    return (
        `otpauth://totp/${issuer}:${account}` +
        `?secret=${secretBase32}` +
        `&issuer=${issuer}` +
        `&algorithm=${HMAC_ALGORITHM.toUpperCase()}` +
        `&digits=${DIGITS}` +
        `&period=${PERIOD_SECONDS}`
    )
}

/** A PNG data URL for `text`, rendered without any native image dependency. */
export async function qrDataUrl(text: string): Promise<string> {
    try {
        const buffer = await toBuffer(text, { type: 'png', width: 256, margin: 1 })
        return `data:image/png;base64,${buffer.toString('base64')}`
    } catch (error) {
        console.error('Could not render the TOTP QR code', error)
        Sentry.captureException(error, { tags: { context: 'totpQrCode' } })
        return ''
    }
}

/** Counter-based HOTP word for a given 64-bit counter, dynamically truncated. */
function hotp(secret: Buffer, counter: bigint): string {
    const input = Buffer.alloc(8)
    input.writeBigUInt64BE(counter)
    const digest = crypto.createHmac(HMAC_ALGORITHM, secret).update(input).digest()
    const offset = digest[digest.length - 1] & 0x0f
    const binary =
        ((digest[offset] & 0x7f) << 24) |
        ((digest[offset + 1] & 0xff) << 16) |
        ((digest[offset + 2] & 0xff) << 8) |
        (digest[offset + 3] & 0xff)
    return (binary % 10 ** DIGITS).toString().padStart(DIGITS, '0')
}

/**
 * Whether `code` is a valid current (or one-step-early/late) code for
 * `secretBase32`. The ±1 window absorbs clock skew between this host and the
 * user's phone without ever accepting a code from a different 30s step.
 */
export function verifyTotpCode(secretBase32: string, code: string): boolean {
    const normalized = code.replace(/\D/g, '')
    if (normalized.length !== DIGITS) return false
    const secret = base32Decode(secretBase32)
    if (secret.length === 0) return false
    const counter = Math.floor(Date.now() / (PERIOD_SECONDS * 1000))
    for (let i = -1; i <= 1; i += 1) {
        if (hotp(secret, BigInt(counter + i)) === normalized) return true
    }
    return false
}

/** The stored secret, or `null` when no authenticator app has enrolled yet. */
export function getTotpSecret(): string | null {
    return readEncryptedSetting(TOTP_SECRET_KEY)
}

/** Persist a secret (base32), encrypted with the OS keychain. */
export function storeTotpSecret(secretBase32: string): void {
    storeEncryptedSetting(TOTP_SECRET_KEY, secretBase32)
}

/** Whether a secret is enrolled on this machine. */
export function hasTotpSecret(): boolean {
    return getTotpSecret() !== null
}

/**
 * Forget the enrolled authenticator. The next sign-in offers a brand new
 * secret to scan, which is the only way back when the authenticator app on the
 * phone is replaced, wiped, or simply lost.
 */
export function clearTotpSecret(): void {
    deleteSetting(TOTP_SECRET_KEY)
}
