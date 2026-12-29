/* A loopback HTTP API, so the app needs no external server.

   The renderer talks to Solidtime's REST API through @solidtime/api, and the e2e suite
   intercepts those requests with Playwright's page.route(), which only ever sees real
   network traffic. Both keep working when the main process answers the calls itself on
   127.0.0.1, backed by the same SQLite file the rest of the app already owns. Nothing
   leaves the machine. Authentication is handled separately by the Google OAuth gate:
   the local user row this API serves is created from the signed-in Google account. */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { ipcMain } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { logger } from '../logger'
import {
    createClient,
    createProject,
    createTag,
    createTask,
    createTimeEntry,
    deleteTimeEntries,
    ensureSession,
    getActiveTimeEntry,
    getMe,
    getMyMemberships,
    getOrganization,
    listClients,
    listProjects,
    listTags,
    listTasks,
    listTimeEntries,
    patchTimeEntries,
    updateTimeEntry,
} from './store'

/* API timestamps are second precision. Milliseconds are accepted too - a running timer can
   send them - and the store writes them back down to seconds. Anything else is a client bug
   that should surface as a 422 rather than a silently wrong row. */
const API_TIME_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

const ORGANIZATION = '([^/]+)'
const ID = '([^/]+)'

interface Request {
    method: string
    pathname: string
    queries: Map<string, string>
    body: Record<string, unknown>
}

interface Response {
    status: number
    json?: unknown
}

let server: http.Server | null = null
let endpoint: string | null = null

/* Starts the server on a free port and resolves with the base URL the renderer uses. */
export function startLocalApiServer(): Promise<string> {
    if (server && endpoint) {
        return Promise.resolve(endpoint)
    }

    /* The one account the app owns, created on first start. */
    ensureSession()

    const httpServer = http.createServer((request, response) => {
        void handleRequest(request, response)
    })

    return new Promise((resolve, reject) => {
        httpServer.once('error', reject)
        /* Port 0 lets the operating system pick a free port, so two instances of the
           app or any other local service never collide. */
        httpServer.listen(0, '127.0.0.1', () => {
            const address = httpServer.address() as AddressInfo
            server = httpServer
            endpoint = `http://127.0.0.1:${address.port}/api`
            logger.info(`Local API listening on ${endpoint}`)
            resolve(endpoint)
        })
    })
}

export function stopLocalApiServer() {
    if (server) {
        server.close()
        server = null
        endpoint = null
    }
}

export function getLocalApiEndpoint(): string | null {
    return endpoint
}

export function registerLocalApiIpcHandler() {
    ipcMain.handle('getLocalApiEndpoint', () => endpoint)
}

async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse) {
    setCorsHeaders(response)

    if (request.method === 'OPTIONS') {
        response.writeHead(204).end()
        return
    }

    try {
        const result = routeRequest(await readRequest(request))
        if (result.json === undefined) {
            response.writeHead(result.status).end()
            return
        }
        const payload = JSON.stringify(result.json)
        response.writeHead(result.status, {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
        })
        response.end(payload)
    } catch (error) {
        logger.error('Local API request failed', error)
        Sentry.captureException(error, { tags: { context: 'localApi' } })
        const payload = JSON.stringify({ message: 'Internal server error.' })
        response.writeHead(500, {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
        })
        response.end(payload)
    }
}

function setCorsHeaders(response: http.ServerResponse) {
    /* In development the renderer runs on the vite server, which is another origin, so
       the browser needs an explicit answer. Only 127.0.0.1 can reach this server, so any
       origin is safe to allow. */
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    /* Chromium asks before a page calls a machine-local server and wants this header back
       on the answer, otherwise it drops the request. */
    response.setHeader('Access-Control-Allow-Private-Network', 'true')
}

async function readRequest(request: http.IncomingMessage): Promise<Request> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const chunks: Buffer[] = []
    for await (const chunk of request) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: Record<string, unknown> = {}
    if (raw.length > 0) {
        try {
            const parsed: unknown = JSON.parse(raw)
            if (parsed && typeof parsed === 'object') {
                body = parsed as Record<string, unknown>
            }
        } catch {
            body = {}
        }
    }
    return {
        method: request.method ?? 'GET',
        pathname: url.pathname,
        queries: new Map(url.searchParams.entries()),
        body,
    }
}

/* Requests arrive as /api/v1/... because the base URL the client is built with ends in
   /api. Dropping that prefix lets the patterns below read like the API docs. */
function match(pathname: string, pattern: RegExp): RegExpExecArray | null {
    const withoutPrefix = pathname.startsWith('/api') ? pathname.slice(4) : pathname
    return pattern.exec(withoutPrefix)
}

function routeRequest(request: Request): Response {
    const { method, pathname, queries, body } = request

    if (!pathname.startsWith('/api/v1/')) {
        return { status: 404, json: { message: 'Not found.' } }
    }

    /* ---- The session, which always exists ---- */

    if (match(pathname, /^\/v1\/users\/me$/) && method === 'GET') {
        return { status: 200, json: getMe() }
    }

    if (match(pathname, /^\/v1\/users\/me\/memberships$/) && method === 'GET') {
        return { status: 200, json: getMyMemberships() }
    }

    if (match(pathname, /^\/v1\/users\/me\/time-entries\/active$/) && method === 'GET') {
        return { status: 200, json: { data: getActiveTimeEntry(currentOrganizationId()) } }
    }

    if (match(pathname, /^\/v1\/users\/me\/current-organization$/) && method === 'GET') {
        return { status: 200, json: { data: getOrganization(currentOrganizationId()) } }
    }

    /* ---- One organization ---- */

    const organizationMatch = match(pathname, new RegExp(`^/v1/organizations/${ORGANIZATION}$`))
    if (organizationMatch && method === 'GET') {
        const organization = getOrganization(organizationMatch[1])
        return organization
            ? { status: 200, json: { data: organization } }
            : { status: 404, json: { message: 'Organization not found.' } }
    }

    /* ---- Time entries ---- */

    const timeEntryCollection = match(
        pathname,
        new RegExp(`^/v1/organizations/${ORGANIZATION}/time-entries$`)
    )
    if (timeEntryCollection) {
        const organizationId = timeEntryCollection[1]
        if (method === 'GET') {
            /* listTimeEntries already returns the { data: [...] } envelope - wrapping it
               again would give the renderer data.data and blank out the list. */
            return {
                status: 200,
                json: listTimeEntries(organizationId, {
                    memberId: queries.get('member_id'),
                    start: queries.get('start'),
                    end: queries.get('end'),
                    limit: queries.get('limit'),
                }),
            }
        }
        if (method === 'POST') {
            const invalid = (['start', 'end'] as const).find(
                (field) =>
                    typeof body[field] === 'string' && !API_TIME_FORMAT.test(body[field] as string)
            )
            if (invalid) {
                const message = `The ${invalid} field must match the format Y-m-d\\TH:i:s\\Z.`
                return { status: 422, json: { message, errors: { [invalid]: [message] } } }
            }
            const created = createTimeEntry(organizationId, {
                memberId:
                    typeof body.member_id === 'string' ? body.member_id : queries.get('member_id'),
                start: body.start as string,
                end: typeof body.end === 'string' ? body.end : null,
                description: typeof body.description === 'string' ? body.description : '',
                taskId: typeof body.task_id === 'string' ? body.task_id : null,
                projectId: typeof body.project_id === 'string' ? body.project_id : null,
                tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
                billable: body.billable === true,
                type: typeof body.type === 'string' ? body.type : 'work',
            })
            return { status: 201, json: { data: created } }
        }
        if (method === 'PATCH') {
            const ids = Array.isArray(body.ids) ? body.ids.map(String) : []
            const changes =
                body.changes && typeof body.changes === 'object'
                    ? (body.changes as Record<string, unknown>)
                    : {}
            return { status: 200, json: patchTimeEntries(ids, changes) }
        }
        if (method === 'DELETE') {
            return { status: 200, json: deleteTimeEntries(readIds(queries)) }
        }
    }

    const singleTimeEntry = match(
        pathname,
        new RegExp(`^/v1/organizations/${ORGANIZATION}/time-entries/${ID}$`)
    )
    if (singleTimeEntry && singleTimeEntry[2] !== 'aggregate') {
        const id = singleTimeEntry[2]
        if (method === 'PUT') {
            const updated = updateTimeEntry(id, body)
            return updated
                ? { status: 200, json: { data: updated } }
                : { status: 404, json: { message: 'Time entry not found.' } }
        }
        if (method === 'DELETE') {
            const { success } = deleteTimeEntries([id])
            return success.length > 0
                ? { status: 204 }
                : { status: 404, json: { message: 'Time entry not found.' } }
        }
    }

    /* ---- Projects, tasks, tags, clients ---- */

    const collectionMatch = match(
        pathname,
        new RegExp(`^/v1/organizations/${ORGANIZATION}/(projects|tasks|tags|clients)$`)
    )
    if (collectionMatch) {
        const organizationId = collectionMatch[1]
        const kind = collectionMatch[2]
        if (method === 'GET') {
            const data =
                kind === 'projects'
                    ? listProjects(organizationId, queries)
                    : kind === 'tasks'
                      ? listTasks(organizationId, queries)
                      : kind === 'tags'
                        ? listTags(organizationId, queries)
                        : listClients(organizationId, queries)
            return { status: 200, json: data }
        }
        if (method === 'POST') {
            const created =
                kind === 'projects'
                    ? createProject(organizationId, body)
                    : kind === 'tasks'
                      ? createTask(organizationId, body)
                      : kind === 'tags'
                        ? createTag(organizationId, body)
                        : createClient(organizationId, body)
            return { status: 201, json: { data: created } }
        }
    }

    /* Anything else in the endpoint list - charts, reports, invoices, imports, members -
       is not part of this desktop app. An empty page is what a collection request can
       handle; a 404 would throw out of fetchAllPages. */
    return { status: 200, json: { data: [], meta: emptyMeta() } }
}

/* Axios serializes `ids[]` as repeated keys, and url.searchParams.entries() gives back
   one entry per value, so both spellings end up here. */
function readIds(queries: Map<string, string>): string[] {
    const ids: string[] = []
    for (const [key, value] of queries) {
        if (key === 'ids' || key === 'ids[]') {
            for (const part of value.split(',')) {
                if (part.trim() !== '') {
                    ids.push(part.trim())
                }
            }
        }
    }
    return ids
}

function emptyMeta() {
    return { current_page: 1, last_page: 1, per_page: 100, total: 0 }
}

function currentOrganizationId(): string {
    return ensureSession().organization.id
}
