/* The data behind the loopback API, in the shapes the renderer expects.

   The renderer speaks the Solidtime wire format (snake_case bodies, second precision
   timestamps), so this module is the only place where that format and our drizzle rows
   meet. It is deliberately independent of HTTP, which is what makes it unit testable. */
import { and, asc, desc, eq, gte, isNull, lt } from 'drizzle-orm'
import { db } from '../db/client'
import {
    clients,
    localMemberships,
    localOrganizations,
    localUsers,
    projects,
    tags,
    tasks,
    timeEntries,
    type Client,
    type LocalMembership,
    type LocalOrganization,
    type LocalUser,
    type NewTimeEntryRow,
    type Project,
    type Tag,
    type Task,
    type TimeEntryRow,
} from '../db/schema'

export interface WireTimeEntry {
    id: string
    description: string
    user_id: string
    start: string
    end: string | null
    duration: number | null
    task_id: string | null
    project_id: string | null
    tags: string[]
    billable: boolean
    type: string
    organization_id: string
}

export interface PageMeta {
    current_page: number
    last_page: number
    per_page: number
    total: number
}

export interface Envelope<T> {
    data: T[]
    meta: PageMeta
}

/* An entry that is still running: the renderer treats it as "no active entry" as long
   as every field but tags and type is empty. */
export const EMPTY_TIME_ENTRY: WireTimeEntry = {
    id: '',
    description: null as unknown as string,
    user_id: '',
    start: '',
    end: null,
    duration: null,
    task_id: null,
    project_id: null,
    tags: [],
    billable: false,
    type: 'work',
    organization_id: '',
}

const PERSONAL_ORGANIZATION_NAME = 'My workspace'
const FALLBACK_TIMEZONE = 'UTC'

function newId(): string {
    return crypto.randomUUID()
}

function now(): string {
    return new Date().toISOString()
}

/* Timestamps on the wire: seconds, never milliseconds, never a local offset. */
function toWireTimestamp(value: string): string {
    return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function hostTimezone(): string {
    try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return timezone || FALLBACK_TIMEZONE
    } catch {
        return FALLBACK_TIMEZONE
    }
}

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/* The week_start the renderer expects is a locale fact, so it is read from the machine
   instead of typed in by the user. */
function hostWeekStart(): string {
    const locale = new Intl.DateTimeFormat().resolvedOptions().locale
    const weekInfo = (new Intl.Locale(locale) as Intl.Locale & { weekInfo?: { firstDay?: number } })
        .weekInfo
    const firstDay = weekInfo?.firstDay
    if (typeof firstDay === 'number' && firstDay >= 1 && firstDay <= 7) {
        /* ICU numbers the week 1 = Monday, while Date.getDay runs 0 = Sunday. */
        return WEEKDAY_NAMES[firstDay % 7]
    }
    return 'monday'
}

function parseTags(value: string | null | undefined): string[] {
    if (!value) {
        return []
    }
    try {
        const parsed: unknown = JSON.parse(value)
        return Array.isArray(parsed) ? parsed.map(String) : []
    } catch {
        return []
    }
}

function toWireTimeEntry(row: TimeEntryRow): WireTimeEntry {
    return {
        id: row.id,
        description: row.description ?? '',
        user_id: row.userId,
        start: toWireTimestamp(row.start),
        end: row.end === null ? null : toWireTimestamp(row.end),
        duration: row.duration,
        task_id: row.taskId,
        project_id: row.projectId,
        tags: parseTags(row.tags),
        billable: row.billable,
        type: row.type,
        organization_id: row.organizationId,
    }
}

function toWireOrganization(row: LocalOrganization) {
    return {
        id: row.id,
        name: row.name,
        is_personal: row.isPersonal,
        billable_rate: row.billableRate,
        employees_can_see_billable_rates: row.employeesCanSeeBillableRates,
        employees_can_manage_tasks: row.employeesCanManageTasks,
        prevent_overlapping_time_entries: row.preventOverlappingTimeEntries,
        breaks_enabled: row.breaksEnabled,
        currency: row.currency,
        currency_symbol: row.currencySymbol,
        number_format: row.numberFormat,
        currency_format: row.currencyFormat,
        date_format: row.dateFormat,
        interval_format: row.intervalFormat,
        time_format: row.timeFormat,
    }
}

function toWireUser(row: LocalUser) {
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        profile_photo_url: row.profilePhotoUrl,
        timezone: row.timezone,
        week_start: row.weekStart,
    }
}

function toWireMembership(row: LocalMembership, organization: LocalOrganization) {
    return {
        id: row.id,
        user_id: row.userId,
        organization_id: row.organizationId,
        role: row.role,
        is_placeholder: row.isPlaceholder,
        billable_rate: row.billableRate,
        organization: toWireOrganization(organization),
    }
}

function toWireProject(row: Project, spentTime: number) {
    return {
        id: row.id,
        name: row.name,
        color: row.color,
        client_id: row.clientId,
        is_archived: row.isArchived,
        billable_rate: row.billableRate,
        is_billable: row.isBillable,
        estimated_time: row.estimatedTime,
        spent_time: spentTime,
        is_public: row.isPublic,
        organization_id: row.organizationId,
    }
}

function toWireTag(row: Tag) {
    return { id: row.id, name: row.name }
}

function toWireTask(row: Task, spentTime: number) {
    return {
        id: row.id,
        name: row.name,
        is_done: row.isDone,
        project_id: row.projectId,
        estimated_time: row.estimatedTime,
        spent_time: spentTime,
    }
}

function toWireClient(row: Client) {
    return {
        id: row.id,
        name: row.name,
        is_archived: row.isArchived,
        created_at: toWireTimestamp(row.createdAt),
        updated_at: toWireTimestamp(row.updatedAt),
    }
}

/* The one account the app owns. Everything hangs off it, so it is created once and
   reused: the renderer never signs in, it only asks who it is. */
export function ensureSession(): { user: LocalUser; organization: LocalOrganization } {
    const existingUsers = db.select().from(localUsers).all()
    const existingOrganizations = db.select().from(localOrganizations).all()
    const existingMemberships = db.select().from(localMemberships).all()

    if (
        existingUsers.length > 0 &&
        existingOrganizations.length > 0 &&
        existingMemberships.length > 0
    ) {
        const organization =
            existingOrganizations.find((row) => row.isPersonal) ?? existingOrganizations[0]
        const membership = existingMemberships.find((row) => row.organizationId === organization.id)
        if (membership) {
            return { user: existingUsers[0], organization }
        }
    }

    const user =
        existingUsers[0] ??
        db
            .insert(localUsers)
            .values({
                id: newId(),
                name: 'Local User',
                email: 'local@remoteworking.local',
                timezone: hostTimezone(),
                weekStart: hostWeekStart(),
            })
            .returning()
            .get()

    const organization =
        existingOrganizations[0] ??
        db
            .insert(localOrganizations)
            .values({
                id: newId(),
                name: PERSONAL_ORGANIZATION_NAME,
            })
            .returning()
            .get()

    db.insert(localMemberships)
        .values({
            id: newId(),
            userId: user.id,
            organizationId: organization.id,
            role: 'owner',
        })
        .run()

    return { user, organization }
}

export function getMe() {
    const { user } = ensureSession()
    return { data: toWireUser(user) }
}

export function getMyMemberships() {
    const rows = db
        .select({
            membership: localMemberships,
            organization: localOrganizations,
        })
        .from(localMemberships)
        .innerJoin(localOrganizations, eq(localMemberships.organizationId, localOrganizations.id))
        .all()
    if (rows.length === 0) {
        ensureSession()
        return getMyMemberships()
    }
    return {
        data: rows.map(({ membership, organization }) =>
            toWireMembership(membership, organization)
        ),
    }
}

export function getMembership(membershipId: string) {
    const row = db
        .select({
            membership: localMemberships,
            organization: localOrganizations,
        })
        .from(localMemberships)
        .innerJoin(localOrganizations, eq(localMemberships.organizationId, localOrganizations.id))
        .where(eq(localMemberships.id, membershipId))
        .get()
    if (!row) {
        return null
    }
    return toWireMembership(row.membership, row.organization)
}

export function getOrganization(organizationId: string) {
    const row = db
        .select()
        .from(localOrganizations)
        .where(eq(localOrganizations.id, organizationId))
        .get()
    return row ? toWireOrganization(row) : null
}

/* Total seconds of the finished entries of one project, or one task. */
function spentTimeByProject(projectId: string): number {
    const rows = db
        .select({ duration: timeEntries.duration })
        .from(timeEntries)
        .where(eq(timeEntries.projectId, projectId))
        .all()
    return sumDurations(rows.map((row) => row.duration))
}

function spentTimeByTask(taskId: string): number {
    const rows = db
        .select({ duration: timeEntries.duration })
        .from(timeEntries)
        .where(eq(timeEntries.taskId, taskId))
        .all()
    return sumDurations(rows.map((row) => row.duration))
}

function sumDurations(durations: (number | null)[]): number {
    return durations.reduce((total: number, duration) => total + (duration ?? 0), 0)
}

function pageMeta(page: number, perPage: number, total: number): PageMeta {
    return {
        current_page: page,
        last_page: Math.max(1, Math.ceil(total / perPage)),
        per_page: perPage,
        total,
    }
}

function readPage(raw: string | undefined): number {
    const page = Number.parseInt(raw ?? '1', 10)
    return Number.isFinite(page) && page > 0 ? page : 1
}

function readPerPage(raw: string | undefined): number {
    /* Solidtime allows up to 100 per page; a larger ?per_page is a caller error. */
    const perPage = Number.parseInt(raw ?? '100', 10)
    if (!Number.isFinite(perPage) || perPage < 1) {
        return 100
    }
    return Math.min(perPage, 100)
}

function paginated<T>(all: T[], queries: Map<string, string>): Envelope<T> {
    const page = readPage(queries.get('page'))
    const perPage = readPerPage(queries.get('per_page'))
    return {
        data: all.slice((page - 1) * perPage, page * perPage),
        meta: pageMeta(page, perPage, all.length),
    }
}

export function listProjects(
    organizationId: string,
    queries: Map<string, string>
): Envelope<unknown> {
    const archived = queries.get('archived')
    const conditions = [eq(projects.organizationId, organizationId)]
    if (archived === 'false') {
        conditions.push(eq(projects.isArchived, false))
    } else if (archived === 'true') {
        conditions.push(eq(projects.isArchived, true))
    }
    const rows = db
        .select()
        .from(projects)
        .where(and(...conditions))
        .orderBy(asc(projects.createdAt), asc(projects.id))
        .all()
    return paginated(
        rows.map((row) => toWireProject(row, spentTimeByProject(row.id))),
        queries
    )
}

export function createProject(organizationId: string, body: Record<string, unknown>) {
    const inserted = db
        .insert(projects)
        .values({
            id: newId(),
            organizationId,
            name: String(body.name ?? ''),
            color: typeof body.color === 'string' ? body.color : '#3b82f6',
            clientId: typeof body.client_id === 'string' ? body.client_id : null,
            isArchived: body.is_archived === true,
            billableRate: readNumberOrNull(body.billable_rate),
            isBillable: body.is_billable === true,
            estimatedTime: readNumberOrNull(body.estimated_time),
            isPublic: body.is_public !== false,
        })
        .returning()
        .get()
    return toWireProject(inserted, 0)
}

export function listTasks(organizationId: string, queries: Map<string, string>): Envelope<unknown> {
    const done = queries.get('done')
    const conditions = [eq(tasks.organizationId, organizationId)]
    if (done === 'false') {
        conditions.push(eq(tasks.isDone, false))
    } else if (done === 'true') {
        conditions.push(eq(tasks.isDone, true))
    }
    const rows = db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .orderBy(asc(tasks.createdAt), asc(tasks.id))
        .all()
    return paginated(
        rows.map((row) => toWireTask(row, spentTimeByTask(row.id))),
        queries
    )
}

export function createTask(organizationId: string, body: Record<string, unknown>) {
    const projectId = typeof body.project_id === 'string' ? body.project_id : ''
    const inserted = db
        .insert(tasks)
        .values({
            id: newId(),
            organizationId,
            projectId,
            name: String(body.name ?? ''),
            isDone: body.is_done === true,
            estimatedTime: readNumberOrNull(body.estimated_time),
        })
        .returning()
        .get()
    return toWireTask(inserted, 0)
}

export function listTags(organizationId: string, queries: Map<string, string>): Envelope<unknown> {
    const rows = db
        .select()
        .from(tags)
        .where(eq(tags.organizationId, organizationId))
        .orderBy(asc(tags.name), asc(tags.id))
        .all()
    return paginated(rows.map(toWireTag), queries)
}

export function createTag(organizationId: string, body: Record<string, unknown>) {
    const inserted = db
        .insert(tags)
        .values({
            id: newId(),
            organizationId,
            name: String(body.name ?? ''),
        })
        .returning()
        .get()
    return toWireTag(inserted)
}

export function listClients(
    organizationId: string,
    queries: Map<string, string>
): Envelope<unknown> {
    const rows = db
        .select()
        .from(clients)
        .where(eq(clients.organizationId, organizationId))
        .orderBy(asc(clients.name), asc(clients.id))
        .all()
    return paginated(rows.map(toWireClient), queries)
}

export function createClient(organizationId: string, body: Record<string, unknown>) {
    const inserted = db
        .insert(clients)
        .values({
            id: newId(),
            organizationId,
            name: String(body.name ?? ''),
            isArchived: body.is_archived === true,
        })
        .returning()
        .get()
    return toWireClient(inserted)
}

/* Time entries, newest first. The time entry list pages by asking for everything that
   started before the oldest entry it already has, so `end` is a cursor there; the calendar
   asks for a `start` .. `end` window instead. Both go through the same two bounds, which
   is also how the mock handles them. */
export interface TimeEntryFilters {
    memberId?: string
    start?: string
    end?: string
    limit?: string
}

export function listTimeEntries(
    organizationId: string,
    filters: TimeEntryFilters
): { data: WireTimeEntry[] } {
    const membership = filters.memberId ? getMembership(filters.memberId) : null
    const conditions = [eq(timeEntries.organizationId, organizationId)]
    if (membership) {
        conditions.push(eq(timeEntries.userId, membership.user_id))
    }
    if (filters.start) {
        conditions.push(gte(timeEntries.start, filters.start))
    }
    if (filters.end) {
        conditions.push(lt(timeEntries.start, filters.end))
    }
    const rows = db
        .select()
        .from(timeEntries)
        .where(and(...conditions))
        .orderBy(desc(timeEntries.start), desc(timeEntries.id))
        .all()
    const limit = readPerPage(filters.limit)
    return { data: rows.slice(0, limit).map(toWireTimeEntry) }
}

export function getActiveTimeEntry(organizationId: string): WireTimeEntry {
    const row = db
        .select()
        .from(timeEntries)
        .where(and(eq(timeEntries.organizationId, organizationId), isNull(timeEntries.end)))
        .orderBy(desc(timeEntries.start))
        .limit(1)
        .get()
    return row ? toWireTimeEntry(row) : EMPTY_TIME_ENTRY
}

export interface NewTimeEntryInput {
    memberId?: string | null
    start: string
    end: string | null
    description: string
    taskId: string | null
    projectId: string | null
    tags: string[]
    billable: boolean
    type: string
}

export function createTimeEntry(organizationId: string, input: NewTimeEntryInput): WireTimeEntry {
    const membership = input.memberId ? getMembership(input.memberId) : null
    const values: NewTimeEntryRow = {
        id: newId(),
        organizationId,
        userId: membership?.user_id ?? ensureSession().user.id,
        description: input.description,
        start: toWireTimestamp(input.start),
        end: input.end === null ? null : toWireTimestamp(input.end),
        duration:
            input.end === null
                ? null
                : Math.round((Date.parse(input.end) - Date.parse(input.start)) / 1000),
        taskId: input.taskId,
        projectId: input.projectId,
        tags: JSON.stringify(input.tags),
        billable: input.billable,
        type: input.type,
    }
    const inserted = db.insert(timeEntries).values(values).returning().get()
    return toWireTimeEntry(inserted)
}

/* A time entry edit. The timer stops by sending an end, everything else is a merge. */
export function updateTimeEntry(id: string, body: Record<string, unknown>): WireTimeEntry | null {
    const existing = db.select().from(timeEntries).where(eq(timeEntries.id, id)).get()
    if (!existing) {
        return null
    }
    const start = typeof body.start === 'string' ? toWireTimestamp(body.start) : existing.start
    const end = typeof body.end === 'string' ? toWireTimestamp(body.end) : existing.end
    const description =
        typeof body.description === 'string' ? body.description : existing.description
    const updated = db
        .update(timeEntries)
        .set({
            description,
            start,
            end,
            /* An entry that is still running has no end, and so no duration yet. */
            duration:
                end === null ? null : Math.round((Date.parse(end) - Date.parse(start)) / 1000),
            taskId: 'task_id' in body ? (body.task_id as string | null) : existing.taskId,
            projectId:
                'project_id' in body ? (body.project_id as string | null) : existing.projectId,
            tags: 'tags' in body ? JSON.stringify(body.tags ?? []) : existing.tags,
            billable: 'billable' in body ? body.billable === true : existing.billable,
            type: typeof body.type === 'string' ? body.type : existing.type,
            updatedAt: now(),
        })
        .where(eq(timeEntries.id, id))
        .returning()
        .get()
    return toWireTimeEntry(updated)
}

export function patchTimeEntries(
    ids: string[],
    changes: Record<string, unknown>
): { success: string[]; error: string[] } {
    const success: string[] = []
    const error: string[] = []
    for (const id of ids) {
        const existing = db.select().from(timeEntries).where(eq(timeEntries.id, id)).get()
        if (!existing) {
            error.push(id)
            continue
        }
        const merged: Record<string, unknown> = {
            description: existing.description,
            start: existing.start,
            end: existing.end,
            task_id: existing.taskId,
            project_id: existing.projectId,
            tags: parseTags(existing.tags),
            billable: existing.billable,
            type: existing.type,
        }
        if (changes.project_id === null) {
            merged.project_id = null
            merged.task_id = null
        } else if (typeof changes.project_id === 'string') {
            merged.project_id = changes.project_id
        }
        if (changes.task_id === null) {
            merged.task_id = null
        } else if (typeof changes.task_id === 'string') {
            merged.task_id = changes.task_id
        }
        if (typeof changes.description === 'string') {
            merged.description = changes.description
        }
        if (typeof changes.start === 'string') {
            merged.start = changes.start
        }
        if (typeof changes.end === 'string') {
            merged.end = changes.end
        }
        if (Array.isArray(changes.tags)) {
            merged.tags = changes.tags.map(String)
        }
        if (typeof changes.billable === 'boolean') {
            merged.billable = changes.billable
        }
        if (updateTimeEntry(id, merged)) {
            success.push(id)
        } else {
            error.push(id)
        }
    }
    return { success, error }
}

export function deleteTimeEntries(ids: string[]): { success: string[]; error: string[] } {
    const success: string[] = []
    const error: string[] = []
    for (const id of ids) {
        const deleted = db.delete(timeEntries).where(eq(timeEntries.id, id)).run()
        if (deleted.changes > 0) {
            success.push(id)
        } else {
            error.push(id)
        }
    }
    return { success, error }
}

function readNumberOrNull(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return Math.round(value)
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number.parseInt(value, 10)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

/* Used by the tests to make sure nothing leaks between cases. */
export function clearLocalApiData() {
    db.delete(timeEntries).run()
    db.delete(tasks).run()
    db.delete(tags).run()
    db.delete(clients).run()
    db.delete(projects).run()
    db.delete(localMemberships).run()
    db.delete(localOrganizations).run()
    db.delete(localUsers).run()
}
