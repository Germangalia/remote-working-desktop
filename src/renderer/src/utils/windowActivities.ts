import type {
    WindowActivityStats,
    WindowActivityHistoryDay,
    WindowActivityTimelineEntry,
} from '../../../preload/interface'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/vue-query'

/**
 * Get window activity statistics (aggregated by app/url) for a date range
 */
export async function getWindowActivityStats(
    startDate: string,
    endDate: string
): Promise<WindowActivityStats[]> {
    try {
        const stats = await window.electronAPI.getWindowActivityStats(startDate, endDate)
        return stats || []
    } catch (error) {
        console.error('Failed to get window activity stats:', error)
        return []
    }
}

/**
 * Get window activity history (aggregated by local calendar day) for a date range
 */
export async function getWindowActivityHistory(
    startDate: string,
    endDate: string
): Promise<WindowActivityHistoryDay[]> {
    try {
        const history = await window.electronAPI.getWindowActivityHistory(startDate, endDate)
        return history || []
    } catch (error) {
        console.error('Failed to get window activity history:', error)
        return []
    }
}

/**
 * Get all window activities (one entry per activity) for a date range
 */
export async function getWindowActivityTimeline(
    startDate: string,
    endDate: string
): Promise<WindowActivityTimelineEntry[]> {
    try {
        const activities = await window.electronAPI.getWindowActivityTimeline(startDate, endDate)
        return activities || []
    } catch (error) {
        console.error('Failed to get window activity timeline:', error)
        return []
    }
}

/**
 * The delete handlers answer `{ success, error }` instead of throwing, so a
 * failure looks exactly like a success to the caller. Throwing here is what makes
 * `onError` fire: the confirmation modal keeps the reason on screen instead of
 * closing and leaving the data untouched, as if it had been deleted.
 */
export function orThrow(result: { success: boolean; error?: string }, fallback: string): void {
    if (result.success) return
    throw new Error(result.error?.trim() || fallback)
}

/** Window activity data lives in three projections, so every delete refreshes all three. */
function invalidateWindowActivityQueries(queryClient: QueryClient): void {
    queryClient.invalidateQueries({ queryKey: ['windowActivityStats'] })
    queryClient.invalidateQueries({ queryKey: ['windowActivityHistory'] })
    queryClient.invalidateQueries({ queryKey: ['windowActivityTimeline'] })
}

export function useDeleteAllWindowActivitiesMutation() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async () => {
            orThrow(
                await window.electronAPI.deleteAllWindowActivities(),
                'Could not delete window activities.'
            )
        },
        onSuccess: () => invalidateWindowActivityQueries(queryClient),
    })
}

export function useDeleteWindowActivitiesInRangeMutation() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async ({ start, end }: { start: string; end: string }) => {
            orThrow(
                await window.electronAPI.deleteWindowActivitiesInRange(start, end),
                'Could not delete window activities for this time range.'
            )
        },
        onSuccess: () => invalidateWindowActivityQueries(queryClient),
    })
}

export function useDeleteAllActivityPeriodsMutation() {
    return useMutation({
        mutationFn: async () => {
            orThrow(
                await window.electronAPI.deleteAllActivityPeriods(),
                'Could not delete activity periods.'
            )
        },
    })
}

export function useDeleteActivityPeriodsInRangeMutation() {
    return useMutation({
        mutationFn: async ({ start, end }: { start: string; end: string }) => {
            orThrow(
                await window.electronAPI.deleteActivityPeriodsInRange(start, end),
                'Could not delete activity periods for this time range.'
            )
        },
    })
}

export function useClearIconCacheMutation() {
    return useMutation({
        mutationFn: async () => {
            orThrow(await window.electronAPI.clearIconCache(), 'Could not clear the icon cache.')
        },
    })
}
