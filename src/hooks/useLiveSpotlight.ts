import { useCallback, useEffect, useMemo, useRef } from 'react'
import { activity, LIVE_SPOTLIGHT_GROUP } from '@/lib/activity'
import { flashLive, playLive } from '@/lib/choreography'
import type { EventSubject } from '@/lib/streamEvents'
import { idleFor, onUserAction } from '@/lib/userIdle'

/**
 * Shows a live event on the graph: the scene steps back and the memories the
 * event is about light up, with their names (`playLive`). The same for every kind
 * of event, so whoever is watching has one thing to learn.
 *
 * This only decides WHEN and WHETHER. What an event does to the graph (a new
 * memory, a new link) happens in useLiveActivity, always, and does not wait for
 * the light.
 */

/**
 * A selection or an opened recall keeps the scene to itself for this long after
 * the user last did something. After that a live event plays over it: the viewer
 * can be left open to watch without anything having to be closed first.
 */
const WATCHED_AFTER_MS = 10000
/**
 * How long an event waits for its memories to be drawn: a new one has to be
 * fetched first. Then it plays with the ones that are.
 */
const ARRIVAL_MS = 3000
/** How often to look whether what is waited for is still coming. */
const RECHECK_MS = 200
/** Ids remembered of what is playing: the wait is capped, so only the last few matter. */
const MAX_PLAYING = 75

export interface LiveSpotlightOptions {
  /** Memories that are drawn and not dimmed by a filter: what may light. */
  drawnIds: ReadonlySet<string>
  /** The scene is the user's own: a search, or a path. */
  sceneTaken: boolean
  /**
   * What the user is looking into, if anything: the selected memory or the opened
   * recall. A live event waits until they have left it alone (WATCHED_AFTER_MS).
   */
  focusKey: unknown
  /** Live is paused: nothing new plays, and what was waiting is late by the time it can. */
  paused: boolean
  /** Whether a memory that is not drawn is on its way into the graph: worth waiting for. */
  isComing: (id: string) => boolean
}

export interface Announcement {
  /** False for one that is played late, after a pause or an overview load: no dim, no names. */
  live: boolean
  /** Flash its memories when it may not have the scene. A recall is then listed only. */
  orFlash: boolean
}

export interface LiveSpotlight {
  announce: (subject: EventSubject, how: Announcement) => void
  /** Drop what is playing and what is waiting. Memories that are lit fade as usual. */
  reset: () => void
}

interface Waiting extends Announcement {
  subject: EventSubject
  since: number
  /** Then it plays with what is drawn. `Infinity`: a mere flash, however long it takes. */
  until: number
}

/** What is left for an event that is not to have the scene any more: each memory flashes once drawn. */
function flashesFor(w: Waiting, ids = w.subject.ids): Waiting[] {
  if (!w.orFlash) return []
  return ids.map((id) => ({
    ...w,
    subject: { ids: [id], link: null },
    live: false,
    until: Infinity,
  }))
}

export function useLiveSpotlight({
  drawnIds,
  sceneTaken,
  focusKey,
  paused,
  isComing,
}: LiveSpotlightOptions): LiveSpotlight {
  const latest = useRef({ drawnIds, sceneTaken, focusKey, paused, isComing })
  latest.current = { drawnIds, sceneTaken, focusKey, paused, isComing }
  const waiting = useRef<Waiting[]>([])
  const timer = useRef<number | undefined>(undefined)
  /** What the last event(s) lit. */
  const playing = useRef<string[]>([])

  const play = useCallback(({ subject, live, orFlash, since }: Waiting) => {
    const { drawnIds: drawn, sceneTaken: taken, focusKey: focus } = latest.current
    const ids = subject.ids.filter((id) => drawn.has(id))
    if (ids.length === 0) return
    const moment = { ids, link: ids.length === subject.ids.length ? subject.link : null }
    const free = live && !taken && (focus == null || idleFor() >= WATCHED_AFTER_MS)
    const wait = free ? playLive(moment, performance.now() - since) : null
    if (wait !== null) {
      playing.current = wait > 0 ? [...playing.current, ...ids].slice(-MAX_PLAYING) : ids
    } else if (orFlash) flashLive(moment)
  }, [])

  /**
   * Play what has its memories, or has waited long enough for them. In the order
   * the events came: one that could play waits for a store before it that is
   * still being fetched. A mere flash waits for nobody.
   */
  const check = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    const { drawnIds: drawn, paused: isPaused, isComing: coming } = latest.current
    if (isPaused || waiting.current.length === 0) return
    const now = performance.now()
    const due: Waiting[] = []
    const rest: Waiting[] = []
    let blocked = false
    for (const w of waiting.current) {
      const missing = w.subject.ids.filter((id) => !drawn.has(id) && coming(id))
      const isReady = missing.length === 0 || now >= w.until
      if (isReady && !(w.live && blocked)) {
        due.push(w)
        rest.push(...flashesFor(w, missing))
        continue
      }
      rest.push(w)
      if (w.live) blocked = true
    }
    waiting.current = rest
    due.forEach(play)
    if (rest.length > 0) timer.current = window.setTimeout(check, RECHECK_MS)
  }, [play])

  const announce = useCallback(
    (subject: EventSubject, { live, orFlash }: Announcement) => {
      // Asked now as well as when it plays: a search that is over by then still
      // had the scene when this happened.
      const free = live && !latest.current.sceneTaken
      if (!free && !orFlash) return
      const since = performance.now()
      waiting.current.push({ subject, live: free, orFlash, since, until: since + ARRIVAL_MS })
      check()
    },
    [check],
  )

  /** The scene is not free any more, or it is too late: what waits for it only flashes. */
  const standDown = useCallback(() => {
    waiting.current = waiting.current.flatMap((w) => (w.until === Infinity ? w : flashesFor(w)))
    check()
  }, [check])

  /** Drop what is staged. Lit memories fade as usual unless `cut` names them. */
  const stop = useCallback((cut?: (id: string) => boolean) => {
    activity.cancelGroup(LIVE_SPOTLIGHT_GROUP, cut)
    playing.current = cut ? playing.current.filter((id) => !cut(id)) : []
  }, [])

  const reset = useCallback(() => {
    waiting.current = []
    window.clearTimeout(timer.current)
    timer.current = undefined
    stop()
  }, [stop])

  // The user took up something else, or a filter took a lit memory out of the
  // light: what has not started yet does not play. A new set that still holds
  // every one of them (a memory just arrived) leaves it alone.
  useEffect(() => {
    if (sceneTaken) {
      if (playing.current.length > 0) stop()
      standDown()
    } else if (!playing.current.every((id) => drawnIds.has(id))) {
      stop((id) => !drawnIds.has(id))
    }
    check() // one of them may be what an event waits for
  }, [drawnIds, sceneTaken, stop, standDown, check])
  // So does looking into a memory or a recall. Closing one does not.
  useEffect(() => {
    if (focusKey == null) return
    stop()
    standDown()
  }, [focusKey, stop, standDown])
  // And so does coming back to the one that is open: an event only plays over it
  // while nobody is there, and one that is waiting for its turn must not start on
  // them. The Pause button is there to look at what is playing, so it keeps it.
  useEffect(
    () =>
      onUserAction(({ target }) => {
        if (latest.current.focusKey == null) return
        if (target instanceof Element && target.closest('[data-pauses-activity]')) return
        if (playing.current.length > 0) stop()
        standDown()
      }),
    [stop, standDown],
  )
  // A memory still on its way when Pause is pressed comes in after it, too late
  // for the scene.
  useEffect(() => {
    if (!paused) return
    standDown()
    return check
  }, [paused, standDown, check])
  useEffect(() => reset, [reset])

  return useMemo(() => ({ announce, reset }), [announce, reset])
}
