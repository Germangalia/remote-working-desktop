import http from 'http'
import { AddressInfo } from 'net'

/**
 * The hand-off point for Google's authorization redirect.
 *
 * Google's OAuth 2.0 policy for installed apps does not accept a custom URI
 * scheme as `redirect_uri` - the consent screen refuses such a request with
 * "it doesn't comply with Google's OAuth 2.0 policy for keeping apps secure"
 * (Error 400: invalid_request). What it does accept for a desktop client is a
 * loopback address on a port the app is already listening on, so sign-in opens
 * a one-shot HTTP server on 127.0.0.1, hands Google that exact URL, and stops
 * listening as soon as the browser has delivered the code.
 *
 * The server is deliberately as small as it can be: loopback only, one path,
 * one successful request, a fixed lifetime, and nothing but a "return to the
 * app" page in the response body.
 */

const CALLBACK_PATH = '/callback'

/** The host Google documents for installed clients. `localhost` is accepted too,
 *  but Google warns it "may cause issues with client firewalls". */
const CALLBACK_HOST = '127.0.0.1'

const LANDING_PAGE = `<!doctype html>
<html lang="en">
    <head>
        <meta charset="utf-8" />
        <meta name="robots" content="noindex" />
        <title>Remote Working Desktop</title>
        <style>
            body {
                margin: 0;
                min-height: 100vh;
                display: grid;
                place-items: center;
                background: #0b1120;
                color: #e5e7eb;
                font: 15px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            }
            main {
                max-width: 32rem;
                padding: 2rem;
                text-align: center;
            }
            h1 {
                font-size: 1.15rem;
                margin: 0 0 0.5rem;
            }
            p {
                margin: 0;
                color: #9ca3af;
            }
        </style>
    </head>
    <body>
        <main>
            <h1>Sign-in handed over</h1>
            <p>Remote Working Desktop received the response. You can close this tab.</p>
        </main>
    </body>
</html>`

export interface LoopbackReceiver {
    /** The value to send as `redirect_uri`, and to replay at token exchange. */
    redirectUri: string
    /** Resolves with the callback query, or null when the attempt never landed. */
    waitForCallback: () => Promise<URLSearchParams | null>
    /** Stops listening. Safe to call more than once. */
    close: () => void
}

/**
 * Listens on a free port on 127.0.0.1 and waits for Google's redirect.
 *
 * `null` is a normal outcome rather than an error: the user can close the
 * consent screen without authorizing, and an attempt that never lands must not
 * leave a socket open. The answer is kept whether it arrives before or after
 * `waitForCallback` was called, so the two are not racing each other.
 */
export function openLoopbackReceiver(lifetimeMs: number): Promise<LoopbackReceiver> {
    return new Promise((resolveListen, rejectListen) => {
        let outcome: URLSearchParams | null | undefined
        let reportOutcome: ((params: URLSearchParams | null) => void) | null = null
        let timer: NodeJS.Timeout | null = null
        let listening = false

        /** Records the answer and stops listening, whoever got there first. */
        const finish = (params: URLSearchParams | null): void => {
            if (outcome !== undefined) return
            outcome = params
            if (timer) {
                clearTimeout(timer)
                timer = null
            }
            if (listening) {
                server.close()
                // A browser keeps the connection it just used open, and on that
                // connection the port still answers. Closing the listener is not
                // enough to stop a second request - the sockets have to go too.
                server.closeAllConnections()
            }
            reportOutcome?.(params)
        }

        const server = http.createServer((req, res) => {
            const requestUrl = new URL(req.url ?? '/', `http://${CALLBACK_HOST}`)

            if (req.method !== 'GET' || requestUrl.pathname !== CALLBACK_PATH) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found')
                return
            }

            // The browser gets a page either way, so a replayed or late hit
            // never leaves it hanging on a dead connection.
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'Content-Length': Buffer.byteLength(LANDING_PAGE),
            }).end(LANDING_PAGE)

            finish(requestUrl.searchParams)
        })

        server.once('error', (error) => {
            if (outcome === undefined && !listening) rejectListen(error)
        })

        server.listen(0, CALLBACK_HOST, () => {
            listening = true
            const { port } = server.address() as AddressInfo
            const redirectUri = `http://${CALLBACK_HOST}:${port}${CALLBACK_PATH}`

            timer = setTimeout(() => finish(null), lifetimeMs)

            resolveListen({
                redirectUri,
                waitForCallback: () =>
                    outcome !== undefined
                        ? Promise.resolve(outcome)
                        : new Promise((res) => {
                              reportOutcome = res
                          }),
                close: () => finish(null),
            })
        })
    })
}
