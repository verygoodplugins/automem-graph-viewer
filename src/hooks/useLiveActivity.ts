import { useCallback, useEffect, useRef, useState } from 'react'
import { connectActivityStream, type StreamEvent, type StreamStatus } from '@/api/stream'
import { fetchGraphNeighbors, getSnapshotCap } from '@/api/client'
import {
  activity,
  BACKDROP_IN_MS,
  linkKey,
  LIVE_GROUP,
  LIVE_GROUPS,
  LIVE_RECALL_GROUP,
} from '@/lib/activity'
import { currentRelationType, getEdgeStyle } from '@/lib/edgeStyles'
import { claimOwnRecall } from '@/lib/ownRecalls'
import { describeEvent, recallResultIds, type ActivityItem } from '@/lib/streamEvents'
import { idleFor, onUserAction } from '@/lib/userIdle'
import type { RawNode } from '@/lib/normalizeNode'
import type { GraphEdge } from '@/lib/types'
import type { ExpandableGraph } from './useExpandableGraph'

/**
 * Live activity: subscribes to the server's event stream and turns it into
 *  (a) ticker rows, and
 *  (b) changes to the scene — a memory appearing the moment it is stored, its
 *      links drawing in once enrichment has made them, a pulse when two
 *      memories in view are linked, a flash when one is updated, and the
 *      results of a recall flashing in the order the server returned them while
 *      the rest of the scene steps back.
 *
 * What it deliberately does NOT do:
 *  - load what a RECALL returned. Only results already drawn flash. The row says
 *    how many that is, and opening it offers to load the rest (useOpenRecall).
 *  - flash a recall late, over what the user is doing, or for the viewer's own
 *    search. Those are listed only (see `flashRecall`).
 *  - remove a deleted memory. The graph is append-only (index stability), so a
 *    deleted node flashes and stays until the next overview reload.
 *  - refresh an UPDATED memory. It flashes, but keeps the colour, size and text
 *    it was loaded with until the next overview reload (the reducer never
 *    replaces a node it already holds).
 *  - reconcile state. The stream has no ids or replay; a dropped event is gone.
 *    Everything here is additive and idempotent, so a miss only means a memory
 *    shows up on the next reload instead of live.
 */

/** Ticker history. */
const MAX_ITEMS = 30
/** Events buffered while paused; the oldest fall off. */
export const MAX_HELD = 200
/** Ticker state is flushed at most this often, so a burst is one render. */
const ITEM_FLUSH_MS = 200
/**
 * A new memory's links are created by enrichment, asynchronously. It is drawn
 * as soon as it is stored and wired again when `enrichment.complete` arrives;
 * this is the fallback if that event never does.
 */
const WIRE_FALLBACK_MS = 6000
const WIRE_AFTER_ENRICH_MS = 400
/** Out-of-view neighbours pulled in per wiring, so one event can't flood. */
const MAX_PULLED_NEIGHBOURS = 4
/** How long an id we just appended counts as in view before a render confirms it. */
const LANDED_TTL_MS = 5000
/**
 * Live growth is bounded by an absolute ceiling, not by how big the overview
 * happens to be: past `getSnapshotCap() + LIVE_HEADROOM` nodes no more
 * neighbours are pulled in, and past cap + 2×headroom a new memory is only
 * listed, not drawn. The physics runs on the main thread; an always-on stream
 * must not be able to walk the graph past what it can simulate.
 */
const LIVE_HEADROOM = 300
/** `/graph/neighbors` requests in flight at once (a resume can queue hundreds). */
const MAX_CONCURRENT_FETCHES = 4
/** Scene changes parked while the overview is (re)loading. */
const MAX_DEFERRED_EVENTS = 100
/** Travelling dots for one wiring's new links. */
const MAX_LINK_PULSES = 12
/** Announced links remembered per wiring (the server returns 100 neighbours at most). */
const MAX_LINK_HINTS = 100
/** A link-less arrival is seeded beside one of the first N memories of its type. */
const ANCHOR_CANDIDATES = 12
/** Ids remembered as "the user removed this with Undo" (oldest forgotten first). */
const MAX_REMOVED = 500
/** Memories whose enrichment finished while paused, re-wired on resume. */
const MAX_PAUSED_ENRICHED = 200
/** The server names this many of a recall's results at most. */
const MAX_RECALL_IDS = 25
/** Time between two results of one recall flashing: slow enough to read, */
const RECALL_STEP_MS = 220
/** but all of them are lit this long after the first. */
const RECALL_SPREAD_MS = 3000
/** The scene starts to step back this long before the first result flashes. */
const RECALL_LEAD_MS = 400
/**
 * How long the results stay lit and named, with the rest dimmed, after the last
 * one has flashed. Recalls play one after another and the next starts as this
 * ends: two at once would read as one. With one waiting, the shorter hold does.
 */
const RECALL_HOLD_MS = 4000
const RECALL_MIN_HOLD_MS = 1500
/** A recall that would have to wait longer than this is listed only. */
const RECALL_MAX_WAIT_MS = 10000
/**
 * A selection or an opened recall keeps the scene to itself for this long after
 * the user last did something. After that a live recall plays over it: the viewer
 * can be left open to watch without anything having to be closed first.
 */
const RECALL_IDLE_MS = 10000

/** Links of a wiring draw themselves in one after another. */
const LINK_LEAD_MS = 600
const LINK_STEP_MS = 180
const LINK_SPREAD_MS = 2400
const LINK_MS = 1400
const LINK_HOLD_MS = 2500
/** A pulled-in neighbour starts to grow just before its link gets there. */
const BIRTH_LEAD_MS = 250

export interface LiveActivityOptions {
  enabled: boolean
  /** Freeze the ticker and the scene; events are held and replayed on resume. */
  paused: boolean
  graph: ExpandableGraph
  /**
   * The overview snapshot object (TanStack `data`). When it changes the
   * reducer resets, so everything in flight is dropped; and until
   * `graph.source` names this same object the scene takes no changes.
   */
  snapshotKey: unknown
  /** Server-side filters the overview was loaded with; arrivals honour them. */
  minImportance: number
  types: readonly string[]
  /**
   * The memories a recall may flash: drawn, and not dimmed by a filter. Null
   * while the scene is the user's own (a search or a path).
   */
  recallFlashIds: ReadonlySet<string> | null
  /**
   * What the user is looking into, if anything: the selected memory or the opened
   * recall. A live recall waits until they have left it alone (RECALL_IDLE_MS).
   */
  focusKey: unknown
}

export interface LiveActivity {
  status: StreamStatus
  items: ActivityItem[]
  /** Events waiting while paused. */
  heldCount: number
  /** More than MAX_HELD arrived while paused; the oldest were dropped. */
  heldOverflow: boolean
}

interface WiringContext {
  graph: ExpandableGraph
  snapshotKey: unknown
  minImportance: number
  types: readonly string[]
  paused: boolean
}

interface LinkHint {
  from: string
  to: string
  /**
   * What the event said about the link. Enough to draw it when the fetched
   * neighbourhood leaves it out (the server returns at most 100 neighbours of
   * a hub, in no particular order).
   */
  relation: string
  strength: number | null
}

interface WireOptions {
  /**
   * The memory may be ADDED to the view (it was just stored, or an event
   * linked it to a memory in view). Without this a wiring only refreshes the
   * links of a memory that is already in view, and never (re-)adds one: a
   * refresh queued for a node the user has since removed must not bring it back.
   */
  adopt?: boolean
  /** Just stored: flash it, and come back once enrichment has had time. */
  birth?: boolean
  /** An in-view memory to seed it beside. */
  anchor?: string
  /** Links an event announced, in the event's direction (for the pulse). */
  links?: LinkHint[]
}

interface WireJob {
  id: string
  generation: number
  opts: WireOptions
  dueAt: number
  timer: number | undefined
  /** deferred = the stream was paused when it came due; it runs on resume. */
  state: 'scheduled' | 'queued' | 'running' | 'deferred'
  /** A request that arrived mid-flight; started when this run ends. */
  next: { opts: WireOptions; dueAt: number } | null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The edge an associate event announced. */
function announcedEdge(link: LinkHint): GraphEdge {
  const type = currentRelationType(link.relation)
  return {
    // Same id the server builds for snapshot/neighbour edges, so a later
    // merge of the real edge dedupes against this one.
    id: `${link.from}-${link.relation}-${link.to}`,
    source: link.from,
    target: link.to,
    type,
    strength: link.strength ?? 0.5,
    color: getEdgeStyle(type).color,
  }
}

/** Combine two requests for the same memory; neither may cancel the other. */
function mergeOptions(a: WireOptions, b: WireOptions): WireOptions {
  // The latest hints are kept. How many get a pulse is decided when they are drawn.
  const links = [...(a.links ?? []), ...(b.links ?? [])].slice(-MAX_LINK_HINTS)
  return {
    adopt: a.adopt || b.adopt,
    birth: a.birth || b.birth,
    anchor: a.anchor ?? b.anchor,
    links: links.length > 0 ? links : undefined,
  }
}

/**
 * Everything that turns stream events into scene changes. Plain closure, not
 * React: it is driven by a network stream and timers, and reads the latest
 * graph/filters through `ctx()` when it needs them.
 */
function createLiveWiring(ctx: () => WiringContext) {
  const jobs = new Map<string, WireJob>()
  const queue: WireJob[] = []
  /** Ids with an adopting job pending: on their way, not certain to land. */
  const arriving = new Set<string>()
  /** Ids appended to the reducer that a render has not confirmed yet. */
  const landed = new Map<string, number>()
  /**
   * Ids the user took out of view with Undo. A wiring never pulls one back in
   * as a mere neighbour; only an event that names it (a store, or a link to
   * something in view) may adopt it again.
   */
  const removed = new Set<string>()
  let generation = 0
  let active = 0

  /** In view, or appended and about to be: safe to attach an edge to. */
  const inView = (id: string) => {
    if (ctx().graph.nodeIds.has(id)) return true
    const at = landed.get(id)
    return at !== undefined && performance.now() - at <= LANDED_TTL_MS
  }

  /** Nodes in view plus everything reserved, so concurrent arrivals can't overshoot. */
  const size = () => {
    const ids = ctx().graph.nodeIds
    const now = performance.now()
    landed.forEach((at, id) => {
      if (ids.has(id) || now - at > LANDED_TTL_MS) landed.delete(id)
    })
    // A reserved id can already be in view (a manual expansion got there
    // first). Count it once.
    let reserved = 0
    arriving.forEach((id) => {
      if (!ids.has(id) && !landed.has(id)) reserved++
    })
    return ids.size + landed.size + reserved
  }
  const hasRoomForArrival = () => size() < getSnapshotCap() + LIVE_HEADROOM * 2

  const passesFilters = (type: string | null, importance: number | null) => {
    const { minImportance, types } = ctx()
    if (importance != null && importance < minImportance) return false
    if (types.length > 0 && (!type || !types.includes(type))) return false
    return true
  }

  /**
   * Where a memory with no links yet should appear: beside a memory of its own
   * type (the overview is sorted by importance, so the first few are the heart
   * of that type's cluster). Without an anchor the layout can only drop it at
   * a random point on the outer shell.
   */
  const anchorFor = (type: string | undefined): string | undefined => {
    if (!type) return undefined
    const candidates: string[] = []
    for (const n of ctx().graph.nodes) {
      if (n.type !== type) continue
      candidates.push(n.id)
      if (candidates.length >= ANCHOR_CANDIDATES) break
    }
    return candidates.length > 0
      ? candidates[Math.floor(Math.random() * candidates.length)]
      : undefined
  }

  const isCurrent = (job: WireJob) =>
    job.generation === generation && jobs.get(job.id) === job

  const arm = (job: WireJob) => {
    if (job.timer !== undefined) window.clearTimeout(job.timer)
    job.timer = window.setTimeout(
      () => {
        job.timer = undefined
        start(job)
      },
      Math.max(0, job.dueAt - performance.now()),
    )
  }

  /** Park a job until resume, folding in anything that arrived mid-flight. */
  const defer = (job: WireJob) => {
    if (job.next) {
      job.opts = mergeOptions(job.opts, job.next.opts)
      job.next = null
    }
    job.state = 'deferred'
  }

  function start(job: WireJob) {
    if (!isCurrent(job)) return
    if (ctx().paused) {
      defer(job)
      return
    }
    if (active >= MAX_CONCURRENT_FETCHES) {
      job.state = 'queued'
      queue.push(job)
      return
    }
    void run(job)
  }

  async function run(job: WireJob) {
    job.state = 'running'
    active++
    let wantsFallback = false
    try {
      wantsFallback = await wireIn(job)
    } finally {
      active--
      if (isCurrent(job) && job.state === 'running') {
        jobs.delete(job.id)
        arriving.delete(job.id)
        const next = job.next
        if (wantsFallback) schedule(job.id, WIRE_FALLBACK_MS, {})
        if (next) schedule(job.id, Math.max(0, next.dueAt - performance.now()), next.opts)
      }
      while (active < MAX_CONCURRENT_FETCHES && queue.length > 0) {
        const waiting = queue.shift()!
        if (isCurrent(waiting) && waiting.state === 'queued') start(waiting)
      }
    }
  }

  /**
   * Ask for a memory to be wired in after `delayMs`. Requests for the same
   * memory MERGE: an earlier one is never cancelled or postponed by a later
   * one (a 6 s fallback must not swallow the 400 ms "enrichment finished"
   * re-wire, and a re-wire must not swallow a birth).
   */
  function schedule(id: string, delayMs: number, opts: WireOptions) {
    const dueAt = performance.now() + delayMs
    if (opts.adopt && !inView(id)) arriving.add(id)
    const job = jobs.get(id)
    if (!job) {
      const created: WireJob = {
        id,
        generation,
        opts: { ...opts },
        dueAt,
        timer: undefined,
        state: 'scheduled',
        next: null,
      }
      jobs.set(id, created)
      arm(created)
      return
    }
    if (job.state === 'running') {
      job.next = job.next
        ? { opts: mergeOptions(job.next.opts, opts), dueAt: Math.min(job.next.dueAt, dueAt) }
        : { opts: { ...opts }, dueAt }
      return
    }
    job.opts = mergeOptions(job.opts, opts)
    if (job.state === 'scheduled' && dueAt < job.dueAt) {
      job.dueAt = dueAt
      arm(job)
    }
    // queued / deferred: it runs as soon as it can; nothing to re-time.
  }

  /**
   * Fetch a memory's graph neighbourhood and merge what belongs in view: the
   * memory itself when it is being adopted (this is how a just-stored one is
   * born on screen), every edge to a memory already in view, and a few
   * out-of-view neighbours so it lands connected rather than adrift. New links
   * are drawn in with a pulse. Resolves true when a follow-up wiring is wanted.
   */
  async function wireIn(job: WireJob): Promise<boolean> {
    let res
    try {
      res = await fetchGraphNeighbors(job.id, { depth: 1, includeSemantic: false })
    } catch {
      return false // gone / network: the memory shows up on the next reload instead
    }
    // The overview was replaced, live was switched off, or this job was reset.
    if (!isCurrent(job)) return false
    // Paused while the request was out: drop the answer, ask again on resume.
    if (ctx().paused) {
      defer(job)
      return false
    }

    const opts = job.opts
    const g = ctx().graph
    const center = res.center
    if (!center?.id) return false
    const centerInView = inView(center.id)
    if (!centerInView) {
      if (!opts.adopt) return false
      // Checked from the record, at landing time: the filters may have changed
      // since the event, and a batch store carries no type or importance.
      if (!passesFilters(center.type ?? null, num(center.importance))) return false
      // Room was reserved when the job was queued, but the graph can have
      // grown since (a manual expansion). The ceiling is absolute, so it is
      // checked again here, without counting this job's own reservation.
      const others = size() - (arriving.has(job.id) ? 1 : 0)
      if (others >= getSnapshotCap() + LIVE_HEADROOM * 2) return false
    }

    const nodes: RawNode[] = centerInView ? [] : [center]
    const keep = new Set<string>([center.id])
    const anchors: Record<string, string> = {}
    if (!centerInView) {
      const anchor = opts.anchor && inView(opts.anchor) ? opts.anchor : anchorFor(center.type)
      if (anchor) anchors[center.id] = anchor
      removed.delete(center.id) // named by an event: it is welcome back
    }

    let pullBudget = Math.min(
      MAX_PULLED_NEIGHBOURS,
      getSnapshotCap() + LIVE_HEADROOM - size(),
    )
    for (const n of res.graph_neighbors) {
      if (!n.id || keep.has(n.id)) continue
      if (inView(n.id)) {
        keep.add(n.id)
        continue
      }
      // On its way under its own job, which will pick this link up when it lands.
      if (arriving.has(n.id)) continue
      if (removed.has(n.id)) continue
      if (pullBudget <= 0) continue
      if (!passesFilters(n.type ?? null, num(n.importance))) continue
      nodes.push(n)
      keep.add(n.id)
      anchors[n.id] = center.id
      pullBudget--
    }

    const edges = res.edges.filter((e) => keep.has(e.source) && keep.has(e.target))
    // A link an event announced is drawn even when the response leaves it out.
    // Only once both ends are here: this memory, and one already in view.
    const announced = new Map<string, GraphEdge>()
    for (const link of opts.links ?? []) {
      const otherEnd =
        link.from === center.id ? link.to : link.to === center.id ? link.from : null
      if (!otherEnd || otherEnd === center.id || !inView(otherEnd)) continue
      const edge = announcedEdge(link)
      announced.set(edge.id, edge) // two events for one link: the later one wins
    }
    if (announced.size > 0) {
      const returned = new Set(edges.map((e) => e.id))
      announced.forEach((edge, id) => {
        if (!returned.has(id)) edges.push(edge)
      })
    }
    const fresh = edges.filter((e) => !g.edgeIds.has(e.id))
    if (nodes.length === 0 && fresh.length === 0) return false

    const now = performance.now()
    nodes.forEach((n) => landed.set(n.id, now))
    const born = !!opts.birth && !centerInView
    if (born) activity.fireNode(center.id, { intensity: 1.2, delayMs: 200, group: LIVE_GROUP })
    // Set before the graph has them, so the first frame that does knows to wait.
    // One that no link below brings in simply grows in with the rest.
    nodes.forEach((n) => activity.bear(n.id, { group: LIVE_GROUP }))

    // Draw the new links in. A link an event announced travels the way the
    // event said; the rest fan out from the memory that was just wired.
    const hintFor = (e: GraphEdge) =>
      opts.links?.find(
        (l) => (l.from === e.source && l.to === e.target) || (l.from === e.target && l.to === e.source),
      )
    // Announced links first: the one the ticker just listed always gets its pulse.
    const ordered = [...fresh.filter((e) => hintFor(e)), ...fresh.filter((e) => !hintFor(e))]
    const linked = new Set(g.edges.map((e) => linkKey(e.source, e.target)))
    const waiting = new Set(nodes.map((n) => n.id))
    waiting.delete(center.id)
    const step = Math.min(LINK_STEP_MS, LINK_SPREAD_MS / Math.max(1, ordered.length))
    ordered.forEach((e, i) => {
      const hint = hintFor(e)
      let from = e.source
      let to = e.target
      if (hint) {
        from = hint.from
        to = hint.to
      } else if (e.target === center.id) {
        from = e.target
        to = e.source
      }
      if (from === to) return
      const delayMs = LINK_LEAD_MS + i * step
      const key = linkKey(from, to)
      const trace = { holdMs: LINK_HOLD_MS, intensity: 0.9, grows: !linked.has(key) }
      linked.add(key)
      // A neighbour pulled in with it grows in as the light reaches it, or before
      // the light leaves it.
      for (const id of [from, to]) {
        if (!waiting.delete(id)) continue
        const at = id === to ? delayMs + LINK_MS - BIRTH_LEAD_MS : delayMs - BIRTH_LEAD_MS
        activity.bear(id, { delayMs: at, group: LIVE_GROUP })
      }
      const timing = { delayMs, durationMs: LINK_MS, group: LIVE_GROUP }
      if (i < MAX_LINK_PULSES) activity.firePulse(from, to, { ...timing, trace })
      else activity.traceLink(from, to, { ...timing, ...trace })
    })
    g.append({ nodes, edges, anchors })

    return born
  }

  function apply(event: StreamEvent) {
    const d = event.data
    switch (event.type) {
      case 'memory.store': {
        const id = str(d.id)
        if (id && (num(d.count) ?? 1) === 1) {
          if (inView(id)) {
            // Already here (a re-store, or a replayed event): flash, re-wire.
            activity.fireNode(id, { intensity: 1.2, group: LIVE_GROUP })
            schedule(id, WIRE_FALLBACK_MS, {})
            return
          }
          if (arriving.has(id)) return
          // Cheap early exits; the record is checked again when it lands.
          if (!passesFilters(str(d.type), num(d.importance))) return
          if (!hasRoomForArrival()) return
          schedule(id, 0, { adopt: true, birth: true })
        } else if (Array.isArray(d.ids)) {
          // Batch store: ids only (the server sends at most five). wireIn
          // reads each record and decides what belongs in view.
          d.ids.forEach((raw, i) => {
            const batchId = str(raw)
            if (!batchId || inView(batchId) || arriving.has(batchId)) return
            if (!hasRoomForArrival()) return
            schedule(batchId, 300 + i * 200, { adopt: true, birth: true })
          })
        }
        return
      }

      case 'enrichment.complete': {
        const id = str(d.memory_id)
        if (id && d.success !== false && (inView(id) || arriving.has(id))) {
          schedule(id, WIRE_AFTER_ENRICH_MS, {})
        }
        return
      }

      case 'memory.associate': {
        const a = str(d.memory1_id)
        const b = str(d.memory2_id)
        const relation = str(d.relation_type)
        if (!a || !b || !relation) return
        const hasA = inView(a)
        const hasB = inView(b)
        const link: LinkHint = { from: a, to: b, relation, strength: num(d.strength) }
        if (hasA && hasB) {
          const g = ctx().graph
          const key = linkKey(a, b)
          const grows = !g.edges.some((e) => linkKey(e.source, e.target) === key)
          activity.fireNode(a, { group: LIVE_GROUP })
          activity.firePulse(a, b, {
            delayMs: 300,
            durationMs: LINK_MS,
            group: LIVE_GROUP,
            trace: { holdMs: LINK_HOLD_MS, intensity: 1, grows },
          })
          g.append({ nodes: [], edges: [announcedEdge(link)] })
          return
        }
        if (hasA || hasB) {
          // One end is in view: bring the OTHER one in, by fetching it. (Not
          // the in-view end: that is often a hub, and the server returns at
          // most 100 neighbours in no particular order, so the new link might
          // not be among them.)
          const here = hasA ? a : b
          const other = hasA ? b : a
          activity.fireNode(here, { intensity: 0.9, group: LIVE_GROUP })
          if (arriving.has(other) || hasRoomForArrival()) {
            schedule(other, 300, { adopt: true, anchor: here, links: [link] })
          }
        } else {
          // Neither is in view yet. If either is on its way, its wiring draws
          // the link once both have landed. Whichever lands second is the one
          // that sees the edge, so both carry the direction.
          if (arriving.has(a)) schedule(a, 300, { links: [link] })
          if (arriving.has(b)) schedule(b, 300, { links: [link] })
        }
        return
      }

      case 'memory.update': {
        const id = str(d.id)
        if (id && inView(id)) activity.fireNode(id, { intensity: 0.9, group: LIVE_GROUP })
        return
      }

      case 'memory.delete': {
        const id = str(d.id)
        if (id && inView(id)) activity.fireNode(id, { intensity: 0.6, group: LIVE_GROUP })
        return
      }

      default:
        return
    }
  }

  return {
    apply,
    /** Run everything that came due while paused. Call before replaying events. */
    resume() {
      const now = performance.now()
      jobs.forEach((job) => {
        if (job.state !== 'deferred') return
        job.state = 'scheduled'
        job.dueAt = now
        arm(job)
      })
    },
    /** The user removed these with Undo: never pull them back as neighbours. */
    noteRemoved(ids: readonly string[]) {
      for (const id of ids) {
        removed.delete(id) // re-insert at the end: Set order is insertion order
        removed.add(id)
      }
      while (removed.size > MAX_REMOVED) {
        const oldest = removed.values().next().value
        if (oldest === undefined) break
        removed.delete(oldest)
      }
    },
    /** Drop everything pending or in flight (new overview, or live switched off). */
    reset() {
      generation++
      jobs.forEach((job) => {
        if (job.timer !== undefined) window.clearTimeout(job.timer)
      })
      jobs.clear()
      queue.length = 0
      arriving.clear()
      landed.clear()
      removed.clear()
    },
  }
}

export function useLiveActivity({
  enabled,
  paused,
  graph,
  snapshotKey,
  minImportance,
  types,
  recallFlashIds,
  focusKey,
}: LiveActivityOptions): LiveActivity {
  const [status, setStatus] = useState<StreamStatus>('off')
  const [items, setItems] = useState<ActivityItem[]>([])
  const [held, setHeld] = useState({ count: 0, overflow: false })

  // Latest props for the long-lived stream callbacks (the connection must not
  // be torn down and rebuilt every time the graph or a filter changes).
  const latest = useRef<WiringContext>({ graph, snapshotKey, minImportance, types, paused })
  latest.current = { graph, snapshotKey, minImportance, types, paused }

  const wiringRef = useRef<ReturnType<typeof createLiveWiring> | null>(null)
  if (wiringRef.current === null) wiringRef.current = createLiveWiring(() => latest.current)
  const wiring = wiringRef.current

  const recallFlashIdsRef = useRef(recallFlashIds)
  recallFlashIdsRef.current = recallFlashIds
  const focusKeyRef = useRef(focusKey)
  focusKeyRef.current = focusKey

  const keyRef = useRef(0)
  const itemBufferRef = useRef<ActivityItem[]>([])
  const itemFlushRef = useRef<number | undefined>(undefined)
  const heldRef = useRef<{ event: StreamEvent; receivedAt: number; own: boolean }[]>([])
  const heldOverflowRef = useRef(false)
  const pausedEnrichedRef = useRef<Set<string>>(new Set())

  // The scene only takes changes once the reducer holds the CURRENT overview
  // (`graph.source` is the snapshot it was reset from). While an overview is
  // loading (first load, or after a filter change) the stream stays connected
  // and the ticker keeps listing, but scene changes are parked here: applied
  // to the outgoing graph they would be wiped by the reset.
  const ready = snapshotKey != null && graph.source === snapshotKey
  const deferredRef = useRef<StreamEvent[]>([])

  const flushItems = useCallback(() => {
    itemFlushRef.current = undefined
    // Paused inside the batching window: the list must not move once it says
    // Paused. The rows stay buffered and the resume effect flushes them.
    if (latest.current.paused) return
    // Newest first. Reversed here, not inside the updater: React may run an
    // updater twice, and an in-place reverse would undo itself.
    const fresh = itemBufferRef.current.reverse()
    itemBufferRef.current = []
    if (fresh.length === 0) return
    setItems((prev) => [...fresh, ...prev].slice(0, MAX_ITEMS))
  }, [])

  const armItemFlush = useCallback(
    (delayMs: number) => {
      if (itemFlushRef.current !== undefined) return
      itemFlushRef.current = window.setTimeout(flushItems, delayMs)
    },
    [flushItems],
  )

  const pushItem = useCallback(
    (item: ActivityItem) => {
      itemBufferRef.current.push(item)
      armItemFlush(ITEM_FLUSH_MS)
    },
    [armItemFlush],
  )

  /** What the last recall(s) set flashing. */
  const recallPlayingRef = useRef<string[]>([])

  /**
   * Flash the results of a recall that are drawn, in the order returned. All
   * equally bright (brightness is not rank) and with no dots (nothing travelled
   * along a link). The rest of the scene steps back meanwhile: a few memories
   * out of thousands are easy to miss. Called only for a recall that arrives
   * while the scene is live: a flash means "just now", so one held by a pause or
   * an overview load is never played later.
   */
  const flashRecall = useCallback((event: StreamEvent) => {
    const { graph: g, snapshotKey: key } = latest.current
    const drawn = recallFlashIdsRef.current
    if (key == null || g.source !== key || !drawn) return
    if (focusKeyRef.current != null && idleFor() < RECALL_IDLE_MS) return
    const ids = recallResultIds(event)?.filter((id) => drawn.has(id)) ?? []
    if (ids.length === 0) return
    // Its dim comes up while the last one is still held, so the scene does not
    // brighten in between. The last one gives way as soon as it has been seen.
    activity.yieldBackdrops(LIVE_RECALL_GROUP)
    const now = performance.now()
    const wait = Math.max(0, activity.heldUntil(LIVE_RECALL_GROUP) - BACKDROP_IN_MS - now)
    if (wait > RECALL_MAX_WAIT_MS) return
    const step = Math.min(RECALL_STEP_MS, RECALL_SPREAD_MS / ids.length)
    const lit = ids.map((id, i) => ({ id, delayMs: wait + RECALL_LEAD_MS + i * step }))
    const allLitMs = RECALL_LEAD_MS + ids.length * step
    activity.openBackdrop(lit, {
      delayMs: wait,
      holdMs: allLitMs + RECALL_HOLD_MS,
      minHoldMs: allLitMs + RECALL_MIN_HOLD_MS,
      group: LIVE_RECALL_GROUP,
    })
    lit.forEach(({ id, delayMs }) => activity.fireNode(id, { delayMs, group: LIVE_RECALL_GROUP }))
    // The wait is capped, so only the last few can still be playing or waiting.
    recallPlayingRef.current =
      wait > 0 ? [...recallPlayingRef.current.slice(-MAX_RECALL_IDS * 2), ...ids] : ids
  }, [])

  /** Drop what a recall has staged. Lit memories fade as usual unless `cut` names them. */
  const stopRecallFlash = useCallback((cut?: (id: string) => boolean) => {
    activity.cancelGroup(LIVE_RECALL_GROUP, cut)
    recallPlayingRef.current = cut ? recallPlayingRef.current.filter((id) => !cut(id)) : []
  }, [])

  // The user took up something else, or a filter took a flashing result out of
  // the light: what has not started yet does not play. A new set that still
  // holds every one of them (a memory just arrived) leaves the flash alone.
  useEffect(() => {
    if (recallFlashIds && recallPlayingRef.current.every((id) => recallFlashIds.has(id))) return
    if (recallPlayingRef.current.length === 0) return
    stopRecallFlash(recallFlashIds ? (id) => !recallFlashIds.has(id) : undefined)
  }, [recallFlashIds, stopRecallFlash])
  // So does looking into a memory or a recall. Closing one does not.
  useEffect(() => {
    if (focusKey != null) stopRecallFlash()
  }, [focusKey, stopRecallFlash])
  // And so does coming back to the one that is open: a recall only plays over it
  // while nobody is there, and one that is waiting for its turn must not start on
  // them. The Pause button is there to look at what is playing, so it keeps it.
  useEffect(
    () =>
      onUserAction(({ target }) => {
        if (focusKeyRef.current == null || recallPlayingRef.current.length === 0) return
        if (target instanceof Element && target.closest('[data-pauses-activity]')) return
        stopRecallFlash()
      }),
    [stopRecallFlash],
  )

  const applyToScene = useCallback(
    (event: StreamEvent) => {
      // Never parked or replayed (see flashRecall), and it must not take a slot
      // from an event that changes the graph.
      if (event.type === 'memory.recall') return
      const { graph: g, snapshotKey: key } = latest.current
      const deferred = deferredRef.current
      // Straight through when the graph is current and nothing is parked
      // ahead of this event (parked events are applied first, in order).
      if (key != null && g.source === key && deferred.length === 0) {
        wiring.apply(event)
        return
      }
      deferred.push(event)
      if (deferred.length > MAX_DEFERRED_EVENTS) deferred.shift()
    },
    [wiring],
  )

  const handleEvent = useCallback(
    (event: StreamEvent) => {
      const receivedAt = Date.now()
      // Asked now, also when paused: a search is only remembered for seconds.
      const own =
        event.type === 'memory.recall' &&
        claimOwnRecall(str(event.data.query), recallResultIds(event))
      if (latest.current.paused) {
        // Enrichment progress is not held as an event (it is not a row, and a
        // memory replayed later is fetched after its enrichment has finished).
        // But a memory drawn BEFORE the pause still needs its links, so the id
        // is remembered and re-wired on resume.
        if (event.type.startsWith('enrichment.')) {
          const id = event.type === 'enrichment.complete' ? str(event.data.memory_id) : null
          const done = pausedEnrichedRef.current
          if (id && event.data.success !== false && done.size < MAX_PAUSED_ENRICHED) done.add(id)
          return
        }
        const queue = heldRef.current
        queue.push({ event, receivedAt, own })
        if (queue.length > MAX_HELD) {
          queue.shift()
          heldOverflowRef.current = true
        }
        setHeld({ count: queue.length, overflow: heldOverflowRef.current })
        return
      }
      const item = describeEvent(event, keyRef.current++, receivedAt, own)
      if (item) pushItem(item)
      if (event.type !== 'memory.recall') applyToScene(event)
      else if (!own) flashRecall(event)
    },
    [applyToScene, flashRecall, pushItem],
  )

  /** Apply what was parked during an overview load, oldest first. */
  const drainDeferred = useCallback(() => {
    const { graph: g, snapshotKey: key, paused: isPaused } = latest.current
    if (isPaused || key == null || g.source !== key) return
    const deferred = deferredRef.current
    if (deferred.length === 0) return
    deferredRef.current = []
    deferred.forEach((event) => wiring.apply(event))
  }, [wiring])

  // Pause also stops the live animation already on screen: dots stay on their
  // edges and lit memories hold, then carry on from there. Released on resume
  // and on unmount (Live switched off), before the replay below fires anything
  // new. A ripple or path pulse the user starts meanwhile is another group and
  // keeps playing.
  useEffect(() => {
    if (!paused) return
    LIVE_GROUPS.forEach((group) => activity.holdGroup(group))
    return () => LIVE_GROUPS.forEach((group) => activity.releaseGroup(group))
  }, [paused])

  // Resume: run what came due while paused, then replay what was held, in
  // order and stamped with the time each event actually arrived.
  useEffect(() => {
    if (paused) return
    // Rows that were still in the batching window when Pause was pressed.
    if (itemBufferRef.current.length > 0) armItemFlush(0)
    wiring.resume()
    drainDeferred()
    const queue = heldRef.current
    heldRef.current = []
    if (queue.length > 0) {
      heldOverflowRef.current = false
      setHeld({ count: 0, overflow: false })
      queue.forEach(({ event, receivedAt, own }) => {
        const item = describeEvent(event, keyRef.current++, receivedAt, own)
        if (item) pushItem(item)
        applyToScene(event)
      })
    }
    // Memories whose enrichment finished during the pause: pick up their links.
    const enriched = pausedEnrichedRef.current
    if (enriched.size > 0) {
      pausedEnrichedRef.current = new Set()
      enriched.forEach((id) =>
        applyToScene({
          type: 'enrichment.complete',
          timestamp: '',
          data: { memory_id: id, success: true },
        }),
      )
    }
  }, [paused, wiring, applyToScene, pushItem, drainDeferred, armItemFlush])

  // New overview: whatever was in flight belongs to the outgoing graph.
  useEffect(() => {
    wiring.reset()
    stopRecallFlash()
    // A memory still waiting to grow in may be in the new overview, where it is
    // simply there.
    activity.cancelGroup(LIVE_GROUP)
  }, [snapshotKey, wiring, stopRecallFlash])

  // The reducer has caught up with the overview: apply what was parked
  // (unless paused; then the resume effect above does it).
  useEffect(() => {
    if (ready) drainDeferred()
  }, [ready, drainDeferred])

  // Undo: remember what the user removed, so a wiring that is already pending
  // for one of its neighbours does not pull it straight back in.
  const lastExpansionRef = useRef({ expansion: graph.lastExpansion, source: graph.source })
  useEffect(() => {
    const prev = lastExpansionRef.current
    lastExpansionRef.current = { expansion: graph.lastExpansion, source: graph.source }
    // Same overview only: after a reset the old expansion's nodes are gone
    // for a different reason, and the wiring was reset with it.
    if (!prev.expansion || prev.expansion === graph.lastExpansion) return
    if (prev.source !== graph.source) return
    const gone = prev.expansion.nodeIds.filter((id) => !graph.nodeIds.has(id))
    if (gone.length > 0) wiring.noteRemoved(gone)
  }, [graph.lastExpansion, graph.source, graph.nodeIds, wiring])

  useEffect(() => {
    if (!enabled) {
      setStatus('off')
      return
    }
    const handle = connectActivityStream({ onEvent: handleEvent, onStatus: setStatus })
    return () => {
      handle.close()
      wiring.reset()
      stopRecallFlash()
      activity.cancelGroup(LIVE_GROUP)
      window.clearTimeout(itemFlushRef.current)
      itemFlushRef.current = undefined
      itemBufferRef.current = []
      deferredRef.current = []
      heldRef.current = []
      heldOverflowRef.current = false
      pausedEnrichedRef.current = new Set()
      setHeld({ count: 0, overflow: false })
      // Switched off or signed out: the next session (possibly another store,
      // under another token) must not open on this one's history.
      setItems([])
    }
  }, [enabled, handleEvent, stopRecallFlash, wiring])

  return { status, items, heldCount: held.count, heldOverflow: held.overflow }
}
