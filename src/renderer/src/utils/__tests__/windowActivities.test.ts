import { describe, it, expect } from 'vitest'
import { orThrow } from '../windowActivities'

// The delete IPC handlers answer `{ success, error }` instead of throwing, so a
// failed delete is indistinguishable from a successful one at the call site.
// `orThrow` is the seam that turns the failure back into an exception, which is
// what makes the mutation's onError run and keeps the confirmation modal open
// with the reason on screen. If it ever stops throwing, the settings screen
// closes the dialog and the data is still there.

describe('orThrow', () => {
    it('lets a successful delete through', () => {
        expect(() => orThrow({ success: true }, 'Could not delete.')).not.toThrow()
    })

    it('throws the reason the main process reported', () => {
        expect(() => orThrow({ success: false, error: 'disk is locked' }, 'fallback')).toThrow(
            'disk is locked'
        )
    })

    it('trims the reported reason before throwing it', () => {
        expect(() => orThrow({ success: false, error: '  disk is locked  ' }, 'fallback')).toThrow(
            'disk is locked'
        )
    })

    it('falls back when the failure carries no message', () => {
        expect(() => orThrow({ success: false }, 'Could not delete activity periods.')).toThrow(
            'Could not delete activity periods.'
        )
    })

    it('falls back when the failure carries only whitespace', () => {
        expect(() => orThrow({ success: false, error: '   ' }, 'Could not delete.')).toThrow(
            'Could not delete.'
        )
    })
})
