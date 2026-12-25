import { openActivityStream } from './client'

/**
 * Client for the AutoMem activity stream (`GET /stream`, Server-Sent Events).
 *
 * The server pushes one JSON object per event:
 *   data: {"type":"memory.store","timestamp":"…","data":{…}}\n\n
 * plus a `: keepalive` comment every 30s. There are no event ids and no replay:
 * anything emitted while we are disconnected (or while the server's bounded
 * per-subscriber queue is full) is simply gone. Treat the stream as a live
 * *view* of activity, never as a log to reconcile state from.
 *
 * One server quirk shapes the status reporting: AutoMem writes nothing until
 * the first event or keepalive, and its HTTP server only sends the response
 * headers together with the first body chunk. So on a quiet store `fetch()`
 * does not resolve for up to 30 s. We are subscribed for that whole time (no
 * event is lost), but all the client can truthfully say is "connecting".
 */

export interface StreamEvent {
  type: string
  timestamp: string
  data: Record<string, unknown>
}

export type StreamStatus =
  /** Not requested. */
  | 'off'
  | 'connecting'
  | 'live'
  /** Dropped; waiting to retry. */
  | 'reconnecting'
  /** Token rejected — retrying won't help. */
  | 'unauthorized'
  /** This server has no /stream (older AutoMem, or a static host). */
  | 'unsupported'

export interface StreamHandlers {
  onEvent: (event: StreamEvent) => void
  onStatus: (status: StreamStatus) => void
}

export interface StreamHandle {
  close: () => void
}

/** Server keepalive is 30s; two missed beats means the connection is dead. */
const SILENCE_TIMEOUT_MS = 75_000
const BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000]
/** A frame this large without a delimiter is not SSE — drop it. */
const MAX_BUFFER_CHARS = 1_000_000

/**
 * Pull complete SSE frames out of `buffer`, returning the unconsumed tail.
 * Exported for clarity of the wire contract; only `data:` lines matter here.
 */
export function drainSseBuffer(buffer: string, onEvent: (event: StreamEvent) => void): string {
  let rest = buffer
  for (;;) {
    const match = /\r?\n\r?\n/.exec(rest)
    if (!match) break
    const frame = rest.slice(0, match.index)
    rest = rest.slice(match.index + match[0].length)

    let payload = ''
    for (const line of frame.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue // comments (":keepalive"), event:, id:
      payload += (payload ? '\n' : '') + line.slice(5).replace(/^ /, '')
    }
    if (!payload) continue
    try {
      const parsed = JSON.parse(payload) as Partial<StreamEvent>
      if (parsed && typeof parsed.type === 'string') {
        onEvent({
          type: parsed.type,
          timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : '',
          data: parsed.data && typeof parsed.data === 'object' ? parsed.data : {},
        })
      }
    } catch {
      // A malformed frame must not take the stream down.
    }
  }
  return rest.length > MAX_BUFFER_CHARS ? '' : rest
}

/**
 * Connect and stay connected until `close()`. Reconnects with backoff on any
 * drop; stops for good only on an auth rejection, or on a server without
 * /stream when the stream has never worked in this session.
 */
export function connectActivityStream({ onEvent, onStatus }: StreamHandlers): StreamHandle {
  let closed = false
  let controller: AbortController | null = null
  let attempt = 0
  // Once the stream has worked, a later 404 / HTML answer is a deploy or a
  // proxy hiccup, not "this server has no /stream": keep retrying.
  let everLive = false
  let retryTimer: number | undefined
  let silenceTimer: number | undefined

  const armSilenceTimer = () => {
    window.clearTimeout(silenceTimer)
    silenceTimer = window.setTimeout(() => controller?.abort(), SILENCE_TIMEOUT_MS)
  }

  const run = async () => {
    if (closed) return
    controller = new AbortController()
    onStatus(attempt === 0 ? 'connecting' : 'reconnecting')
    // Armed before the request: a connection that is accepted and then never
    // answered would otherwise sit in "connecting" until the browser gave up.
    // The timeout is longer than the server's 30 s of pre-header silence.
    armSilenceTimer()
    try {
      const response = await openActivityStream(controller.signal)
      if (closed) return
      if (response.status === 401 || response.status === 403) {
        onStatus('unauthorized')
        return
      }
      const contentType = response.headers.get('content-type') ?? ''
      // 404/405: no such route. A 200 that isn't an event stream is a static
      // host's SPA fallback answering with index.html — same meaning.
      if (
        response.status === 404 ||
        response.status === 405 ||
        (response.ok && !contentType.includes('text/event-stream'))
      ) {
        controller.abort()
        if (everLive) throw new Error(`stream answered ${response.status} after being live`)
        onStatus('unsupported')
        return
      }
      if (!response.ok || !response.body) {
        throw new Error(`stream responded ${response.status}`)
      }

      everLive = true
      onStatus('live')
      armSilenceTimer()

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        // Only a connection that actually delivers bytes resets the backoff —
        // one that is accepted and dropped at once must keep backing off.
        attempt = 0
        armSilenceTimer()
        buffer = drainSseBuffer(buffer + decoder.decode(value, { stream: true }), onEvent)
      }
    } catch (error) {
      // "No API token configured" is thrown before any request is made.
      if (!closed && error instanceof Error && /no api token/i.test(error.message)) {
        onStatus('unauthorized')
        return
      }
      // Otherwise: aborted (silence timeout / close) or a network drop → retry.
    } finally {
      window.clearTimeout(silenceTimer)
    }

    if (closed) return
    onStatus('reconnecting')
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
    attempt++
    retryTimer = window.setTimeout(run, delay)
  }

  void run()

  return {
    close() {
      closed = true
      window.clearTimeout(retryTimer)
      window.clearTimeout(silenceTimer)
      controller?.abort()
    },
  }
}
