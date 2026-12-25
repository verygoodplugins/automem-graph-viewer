/**
 * Recognises the viewer's own searches when they come back on the activity
 * stream.
 *
 * A search goes through `/recall` like an agent's recall does, so the server
 * announces both the same way, with nothing in the event that says who asked.
 * Without this the ticker would call your own search a recall and the scene
 * would flash its results twice.
 *
 * The event is sent BEFORE the response, so a search is registered before the
 * request goes out and matched by its query. Once the response has named its
 * results they have to agree too. Each search claims one event at most.
 *
 * The match is by text: another client recalling with the same words in the
 * same few seconds can be taken for this one. The cost is a wrong label and a
 * flash that does not play.
 */

/** The server cuts the query it announces to this many characters. */
const PREVIEW_CHARS = 50
/** How long after its response a search still waits for its event. */
const SETTLED_TTL_MS = 10_000
/** A request that never settles is forgotten after this. */
const PENDING_TTL_MS = 120_000
/** Searches remembered at once (typing sends several in a row). */
const MAX_ENTRIES = 20

interface OwnRecall {
  preview: string
  /** Result ids in the order returned. Null until the response is in. */
  ids: string[] | null
  expiresAt: number
}

let entries: OwnRecall[] = []

/** The query as `memory.recall` spells it (automem/api/stream.py, `preview_text`). */
function previewOf(query: string): string {
  // Code points, not UTF-16 units: that is what the server counts.
  const chars = Array.from(query.trim())
  return chars.length > PREVIEW_CHARS ? `${chars.slice(0, PREVIEW_CHARS).join('')}...` : chars.join('')
}

function prune(now: number): void {
  entries = entries.filter((e) => e.expiresAt > now).slice(-MAX_ENTRIES)
}

/**
 * Register a search that is about to be sent. Call the returned function when
 * the request ends: with the result ids, or with nothing if it failed (the
 * server may have announced it all the same).
 */
export function noteOwnRecall(query: string): (ids?: string[]) => void {
  const now = performance.now()
  const entry: OwnRecall = { preview: previewOf(query), ids: null, expiresAt: now + PENDING_TTL_MS }
  entries.push(entry)
  prune(now)
  return (ids) => {
    entry.ids = ids ?? null
    entry.expiresAt = performance.now() + SETTLED_TTL_MS
  }
}

/**
 * Is this `memory.recall` event one of the viewer's own searches? Ask once per
 * event, as it arrives: a yes uses the search up. `ids` is null when the server
 * does not send them.
 */
export function claimOwnRecall(query: string | null, ids: readonly string[] | null): boolean {
  if (query === null) return false
  prune(performance.now())
  const index = entries.findIndex((e) => {
    if (e.preview !== query) return false
    if (e.ids === null || ids === null) return true
    // The event names the first few results only.
    const known = e.ids
    return ids.length <= known.length && ids.every((id, i) => known[i] === id)
  })
  if (index === -1) return false
  entries.splice(index, 1)
  return true
}
