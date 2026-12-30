import { useStorage } from '@vueuse/core'

const STORAGE_KEY = 'group-similar-sessions'
// Used before the settings were renamed to talk about sessions instead of time entries.
const LEGACY_STORAGE_KEY = 'group-similar-time-entries'

/** Carry the saved choice over from the old key, once, so nobody loses it on update. */
function migrateLegacyKey(): boolean | null {
    try {
        if (localStorage.getItem(STORAGE_KEY) !== null) return null
        const legacy = localStorage.getItem(LEGACY_STORAGE_KEY)
        if (legacy === null) return null
        localStorage.setItem(STORAGE_KEY, legacy)
        localStorage.removeItem(LEGACY_STORAGE_KEY)
        return JSON.parse(legacy)
    } catch {
        return null
    }
}

export const groupSimilarSessionsSetting = useStorage<boolean>(
    STORAGE_KEY,
    migrateLegacyKey() ?? true
)
