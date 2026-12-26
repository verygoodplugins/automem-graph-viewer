/**
 * Activity bus — the single "fire" primitive behind every animation that means
 * "something just happened to this memory".
 *
 * The shapes, borrowed from how neurons are filmed rather than drawn:
 *  - a NODE FIRE: brightness swells and fades slowly (the calcium-imaging
 *    envelope — quick rise, long decay);
 *  - an EDGE PULSE: a dot travels ONE way along an edge and lights the node it
 *    lands on;
 *  - a LINK TRACE: the light that dot draws behind it. The link stays lit for as
 *    long as the trace holds, so where the activity went can still be read once
 *    it has passed;
 *  - a BIRTH: a memory grows in at a set moment, and the links that came with it
 *    can draw themselves in (`growth`) instead of being there at once;
 *  - a BACKDROP: for a moment, everything but a set of memories steps back, so
 *    a flash that is a few memories out of thousands can be seen at all.
 *
 * Everything that animates activity goes through here — a click's hop ripple,
 * a found path, an expansion and what the production event stream brings (all
 * four staged in lib/choreography.ts) — so the scene has one visual vocabulary and the
 * renderer has one thing to read.
 *
 * This is deliberately a plain module singleton (like `soundManager`), not
 * React state: fires arrive in bursts from a network stream and are read once
 * per animation frame. Routing them through React would re-render the app per
 * event; here they cost a Map write and are consumed inside `useFrame`.
 *
 * Times are `performance.now()` milliseconds. A fire/pulse may be scheduled in
 * the future (`delayMs`) — that is how a ripple is staged hop by hop.
 *
 * A group can be held (`holdGroup`): its clock stops, so its dots, lit nodes
 * and staged fires stay exactly where they are until `releaseGroup`. That is
 * how Pause freezes the live stream's animation without touching a ripple the
 * user starts meanwhile. Anything that reads an item's time goes through
 * `timeFor`.
 */

/**
 * What the live stream does to the graph itself: memories growing in, links
 * drawing themselves. Also a flash that may not have the scene.
 */
export const LIVE_GROUP = 'live'
/**
 * The live event that has the scene (`playLive` in lib/choreography). A group of
 * its own, so taking up a search or a selection stops the show and leaves a new
 * memory or link coming in.
 */
export const LIVE_SPOTLIGHT_GROUP = 'live-spotlight'
/** Everything the live stream fires. Pause holds these. */
export const LIVE_GROUPS = [LIVE_GROUP, LIVE_SPOTLIGHT_GROUP] as const

/** How long a node takes to swell to full brightness. */
export const FIRE_ATTACK_MS = 240
/** Exponential decay time constant after the attack. */
export const FIRE_DECAY_MS = 1500
/** After this the tail is under ~1% — the fire is pruned. */
export const FIRE_LIFETIME_MS = 7200
/** Overlapping fires add up, but never past this. */
const MAX_LEVEL = 1.6
/** A node can hold a few staged fires (ripple + live event); more is noise. */
const MAX_FIRES_PER_NODE = 4
/** Hard cap on simultaneously tracked pulses (the renderer's pool size). */
export const MAX_PULSES = 400

const DEFAULT_PULSE_MS = 1100
/** A landing dot lights its target this long before it stops, so the two meet. */
const IGNITE_LEAD_MS = 120

/** Hard cap on traces, however many links a ripple reaches. */
export const MAX_TRACES = 900
/** How long a trace takes to fade once its hold is over, or when it is let go. */
const TRACE_OUT_MS = 1600
const TRACE_RELEASE_MS = 700
/** A new link cut short (cancelled) finishes drawing itself in this fast. */
const GROWTH_FINISH_MS = 400

/** How long the fresh end of a trace takes to settle once it has arrived. */
export const TRACE_COOL_MS = 1200

/** How long a memory takes to grow in. */
export const BIRTH_MS = 1800

/** How long a backdrop takes to come up, and to go again. */
export const BACKDROP_IN_MS = 600
const BACKDROP_OUT_MS = 1600
/** Going early, because the user took up something else. */
const BACKDROP_CANCEL_MS = 400
/** How long a memory takes to light once its turn comes. */
const LIT_RISE_MS = 500

interface NodeFire {
  at: number
  intensity: number
  group?: string
  /** When a newer backdrop of its group takes over (see `Backdrop.handover`). */
  handover?: number
}

export interface EdgePulse {
  source: string
  target: string
  /** Start time (`performance.now()` ms); may be in the future. */
  at: number
  /** Travel time source → target, ms. */
  duration: number
  intensity: number
  /** CSS color override. Default: the source node's color, lifted toward white. */
  color?: string
  group?: string
  /** Renderer-owned cache of the resolved linear RGB (never set by callers). */
  rgb?: [number, number, number]
  /** Renderer-owned cache of the two "is this edge drawn" lookup keys. */
  pairKeys?: [string, string]
}

/** The light left on a link, drawn from `source` to `target` as a dot travels it. */
export interface LinkTrace {
  source: string
  target: string
  /** `linkKey(source, target)`: the renderer finds the drawn link by it. */
  key: string
  /** Start, on the group's clock. It reaches the target after `duration`. */
  at: number
  duration: number
  /** End of the hold; `Infinity` holds until the group is cancelled. Fades after. */
  until: number
  intensity: number
  group?: string
  /** Let go: fades from the level and length it had. On the REAL clock, like a backdrop. */
  released?: { at: number; reach: number; level: number }
  /** When a newer backdrop of its group takes over (see `Backdrop.handover`). */
  handover?: number
}

/** A link that has just come into the graph and is still drawing itself in. */
interface LinkGrowth {
  /** The end it grows from. */
  from: string
  at: number
  duration: number
  /** Length it had at `at` (a growth cut short carries on from there). */
  start: number
  group?: string
}

interface Birth {
  at: number
  group?: string
}

export interface FireOptions {
  delayMs?: number
  intensity?: number
  /** Tag so a whole staged animation can be cancelled or held (see `cancelGroup`, `holdGroup`). */
  group?: string
}

export interface PulseOptions extends FireOptions {
  durationMs?: number
  color?: string
  /** Light the target when the pulse lands (default true). */
  igniteTarget?: boolean
  /** Leave the link lit behind the dot. */
  trace?: TraceOptions
}

export interface TraceOptions {
  /** How long the whole link stays lit once drawn. `Infinity`: until cancelled. */
  holdMs: number
  /** Default: the pulse's own. */
  intensity?: number
  /**
   * The link itself is new: it is drawn only as far as the dot has come. Only
   * for a pair with no other link, which would vanish until the dot has passed.
   */
  grows?: boolean
}

/** 0 → 1 → 0: quick rise, slow decay. `elapsedMs` < 0 (not started) is 0. */
export function fireEnvelope(elapsedMs: number): number {
  if (elapsedMs <= 0) return 0
  if (elapsedMs < FIRE_ATTACK_MS) return smooth(elapsedMs / FIRE_ATTACK_MS)
  return Math.exp(-(elapsedMs - FIRE_ATTACK_MS) / FIRE_DECAY_MS)
}

/**
 * Where along a link something that set out is, 0..1, `t` being the share of its
 * time gone. It gathers pace and slows into the memory it reaches. The dot, its
 * trace and a growing link all move by this, so they stay together.
 */
export function travel(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t))
}

/** One key per pair of memories, whichever way round. */
export function linkKey(a: string, b: string): string {
  return a < b ? `${a}\n${b}` : `${b}\n${a}`
}

/** For a moment, everything but these memories steps back. */
export interface Backdrop {
  /**
   * The memories that stay, each with the time it lights. Replaced, never
   * edited, when ids drop out: its identity says whether the set is the same.
   */
  litAt: ReadonlyMap<string, number>
  /** Start and end of the hold, on the group's clock. It eases out after. */
  at: number
  until: number
  /** Another one waiting may cut the hold short, but not before this. */
  yieldAt: number
  group?: string
  /** Names its memories even while the ticker's own text is hidden. */
  titles?: boolean
  /**
   * When the next backdrop of the group comes up. This one's memories go out as
   * it does, and stay out whatever becomes of it: two sets lit at once would not
   * show which memories belong together.
   */
  handover?: number
  /**
   * Cancelled: eases out from the level it had. On the REAL clock, because the
   * group's may be stopped by a pause, and the scene must not stay dark. `lit`
   * is the group's time then, so a memory halfway to lit fades from there.
   */
  released?: { at: number; from: number; lit: number }
}

export interface BackdropOptions {
  delayMs?: number
  holdMs: number
  /** The least it holds when another is waiting (`yieldBackdrops`). Default: all of it. */
  minHoldMs?: number
  group?: string
  /**
   * Name its memories whatever `activity.titles` says: the user asked for these
   * themselves. Never for something the stream brought up.
   */
  titles?: boolean
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}
function smooth(x: number): number {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}

/** What is left at `t` of a light that hands over to a newer backdrop. */
const beforeHandover = (handover: number | undefined, t: number) =>
  handover === undefined ? 1 : 1 - smooth((t - handover) / BACKDROP_IN_MS)

type Listener = () => void

class ActivityBus {
  private fires = new Map<string, NodeFire[]>()
  private fireCount = 0
  private listeners = new Set<Listener>()
  /** Held groups, each with the time its clock stopped at. */
  private held = new Map<string, number>()

  /** Live pulses. The renderer iterates this; `sweep` compacts it. */
  pulses: EdgePulse[] = []

  /** Backdrops up or waiting, oldest first. The renderer reads them through the methods below. */
  backdrops: Backdrop[] = []

  /** Links lit, or about to be. Read through `traceReach` and `traceLevel`. */
  traces: LinkTrace[] = []

  /** New links still drawing themselves in, by `linkKey`. Not in here = drawn whole. */
  private growths = new Map<string, LinkGrowth>()
  /** Memories growing in, or waiting to. Not in here = simply there. */
  private births = new Map<string, Birth>()

  /**
   * prefers-reduced-motion: no travelling dots and no scale bump — a pulse
   * degrades to a soft fade on the node it would have landed on, and a trace
   * fades in whole.
   */
  reducedMotion = false

  /** Name the memories a live event lights. Private text: on only while the ticker shows its own. */
  titles = false

  setTitles(on: boolean): void {
    this.titles = on
    this.notify()
  }

  get nodesIdle(): boolean {
    return this.fireCount === 0
  }

  /** Any memory growing in or waiting to: renderers skip `age` otherwise. */
  get birthsPending(): boolean {
    return this.births.size > 0
  }

  /** Any link still drawing itself in: renderers skip `growth` otherwise. */
  get growing(): boolean {
    return this.growths.size > 0
  }

  /**
   * Something is still moving. A render-on-demand loop keeps itself awake
   * while this is true; a scene where all that is left is held can rest, and so
   * can one with a trace that is drawn and just stays lit.
   */
  get animating(): boolean {
    const runs = (group: string | undefined) => group === undefined || !this.held.has(group)
    for (const p of this.pulses) if (runs(p.group)) return true
    for (const b of this.backdrops) if (b.released || runs(b.group)) return true
    for (const g of this.growths.values()) if (runs(g.group)) return true
    for (const b of this.births.values()) if (runs(b.group)) return true
    const now = performance.now()
    for (const t of this.traces) {
      if (t.released) return true
      if (runs(t.group) && (t.until !== Infinity || now < t.at + t.duration + TRACE_COOL_MS)) return true
    }
    if (this.fireCount === 0) return false
    if (this.held.size === 0) return true
    for (const list of this.fires.values()) {
      for (const f of list) if (runs(f.group)) return true
    }
    return false
  }

  /**
   * The clock an item of `group` runs on: `now`, or the moment its group was
   * held. Elapsed time for a fire or pulse is `timeFor(item.group, now) - item.at`.
   */
  timeFor(group: string | undefined, now: number): number {
    if (group === undefined || this.held.size === 0) return now
    return this.held.get(group) ?? now
  }

  /**
   * Freeze `group` where it is: dots stop on their edges, lit nodes hold their
   * level, staged fires stay staged. Other groups keep running.
   */
  holdGroup(group: string): void {
    if (!this.held.has(group)) this.held.set(group, performance.now())
  }

  /** Let a held group carry on from exactly where it stopped. */
  releaseGroup(group: string): void {
    const heldAt = this.held.get(group)
    if (heldAt === undefined) return
    this.held.delete(group)
    const shift = performance.now() - heldAt
    for (const p of this.pulses) {
      if (p.group === group) p.at += shift
    }
    this.fires.forEach((list) => {
      for (const f of list) {
        if (f.group !== group) continue
        f.at += shift
        if (f.handover !== undefined) f.handover += shift
      }
    })
    for (const b of this.backdrops) {
      if (b.group !== group || b.released) continue
      b.at += shift
      b.until += shift
      b.yieldAt += shift
      if (b.handover !== undefined) b.handover += shift
      b.litAt = new Map(Array.from(b.litAt, ([id, at]) => [id, at + shift]))
    }
    for (const t of this.traces) {
      if (t.group !== group || t.released) continue
      t.at += shift
      t.until += shift
      if (t.handover !== undefined) t.handover += shift
    }
    this.growths.forEach((g) => {
      if (g.group === group) g.at += shift
    })
    this.births.forEach((b) => {
      if (b.group === group) b.at += shift
    })
    this.notify()
  }

  fireNode(id: string, opts: FireOptions = {}): void {
    if (!id) return
    const now = performance.now()
    const at = this.timeFor(opts.group, now) + (opts.delayMs ?? 0)
    let list = this.fires.get(id)
    if (!list) {
      list = []
      this.fires.set(id, list)
    }
    if (list.length >= MAX_FIRES_PER_NODE) {
      // Evict the fire that has run longest (the most decayed), never one
      // still staged for the future — insertion order is not start order.
      // Measured on each fire's own clock: a held fire has not aged since its
      // group stopped, however long ago that was.
      const ran = (f: NodeFire) => this.timeFor(f.group, now) - f.at
      let oldest = 0
      for (let i = 1; i < list.length; i++) {
        if (ran(list[i]) > ran(list[oldest])) oldest = i
      }
      list.splice(oldest, 1)
      this.fireCount--
    }
    list.push({ at, intensity: opts.intensity ?? 1, group: opts.group })
    this.fireCount++
    this.notify()
  }

  firePulse(source: string, target: string, opts: PulseOptions = {}): void {
    if (!source || !target || source === target) return
    const delayMs = opts.delayMs ?? 0
    const duration = opts.durationMs ?? DEFAULT_PULSE_MS
    const intensity = opts.intensity ?? 1

    if (opts.igniteTarget !== false) {
      const lead = Math.min(IGNITE_LEAD_MS, duration / 4)
      this.fireNode(target, { delayMs: delayMs + duration - lead, intensity, group: opts.group })
    }
    if (opts.trace) {
      this.traceLink(source, target, {
        delayMs,
        durationMs: duration,
        intensity,
        ...opts.trace,
        group: opts.group,
      })
    }
    if (this.reducedMotion) return

    // Pool full: this pulse goes without its travelling dot (its target still
    // lights). Evicting an earlier pulse instead would cut a dot that is
    // already on screen, or drop the first hop of a ripple staged before it.
    if (this.pulses.length >= MAX_PULSES) return
    this.pulses.push({
      source,
      target,
      at: this.timeFor(opts.group, performance.now()) + delayMs,
      duration,
      intensity,
      color: opts.color,
      group: opts.group,
    })
    this.notify()
  }

  /**
   * Let a link that joins the graph draw itself in from `source`. Like `bear`,
   * call it before the link is added.
   */
  grow(source: string, target: string, opts: Omit<PulseOptions, 'trace'> = {}): void {
    if (!source || !target || source === target) return
    this.growths.set(linkKey(source, target), {
      from: source,
      at: this.timeFor(opts.group, performance.now()) + (opts.delayMs ?? 0),
      duration: opts.durationMs ?? DEFAULT_PULSE_MS,
      start: 0,
      group: opts.group,
    })
    this.notify()
  }

  /**
   * Light a link from `source` to `target` and leave it lit for `holdMs`, with or
   * without a dot (see `firePulse`). Like a dot, it only shows on a link that is
   * drawn.
   */
  traceLink(source: string, target: string, opts: TraceOptions & Omit<PulseOptions, 'trace'>): void {
    if (!source || !target || source === target) return
    const duration = opts.durationMs ?? DEFAULT_PULSE_MS
    const at = this.timeFor(opts.group, performance.now()) + (opts.delayMs ?? 0)
    const key = linkKey(source, target)
    if (opts.grows) this.grow(source, target, opts)
    if (this.traces.length >= MAX_TRACES) {
      // Full of what the last selection left behind: that is on its way out, and
      // this may be here to stay. The one that has faded the most makes way.
      const now = performance.now()
      let faintest = -1
      let least = Infinity
      this.traces.forEach((t, i) => {
        const level = t.released ? this.traceLevel(t, now) : Infinity
        if (level < least) {
          least = level
          faintest = i
        }
      })
      if (faintest >= 0) this.traces.splice(faintest, 1)
    }
    if (this.traces.length < MAX_TRACES) {
      this.traces.push({
        source,
        target,
        key,
        at,
        duration,
        until: at + duration + opts.holdMs,
        intensity: opts.intensity ?? 1,
        group: opts.group,
      })
    }
    this.notify()
  }

  /** Let go of the traces of `group` that `keep` does not pick: they fade. */
  retainTraces(group: string, keep: (t: LinkTrace) => boolean): void {
    const now = performance.now()
    this.traces = this.traces.filter((t) => t.group !== group || keep(t) || this.letGo(t, now))
    this.notify()
  }

  /** Start fading a trace out. False if nothing of it can be seen. */
  private letGo(t: LinkTrace, now: number): boolean {
    if (t.released) return true
    const level = this.traceLevel(t, now)
    if (level <= 0) return false
    t.released = { at: now, reach: this.traceReach(t, now), level }
    return true
  }

  /** How much of the link is lit, 0..1 from its source. */
  traceReach(t: LinkTrace, now: number): number {
    if (t.released) return t.released.reach
    const elapsed = this.timeFor(t.group, now) - t.at
    if (this.reducedMotion) return elapsed > 0 ? 1 : 0
    return travel(elapsed / t.duration)
  }

  /** How bright, 0..`intensity`. */
  traceLevel(t: LinkTrace, now: number): number {
    if (t.released) {
      return t.released.level * (1 - smooth((now - t.released.at) / TRACE_RELEASE_MS))
    }
    const time = this.timeFor(t.group, now)
    if (time <= t.at) return 0
    const rise = this.reducedMotion ? smooth((time - t.at) / t.duration) : 1
    const fall = time <= t.until ? 1 : 1 - smooth((time - t.until) / TRACE_OUT_MS)
    return t.intensity * rise * fall * beforeHandover(t.handover, time)
  }

  /**
   * How fresh the light is, 1 while it is being drawn and 0 once it has settled:
   * the drawing end is brighter than what lies behind it.
   */
  traceHeat(t: LinkTrace, now: number): number {
    if (t.released) return 0
    const arrived = this.timeFor(t.group, now) - t.at - t.duration
    return 1 - smooth(arrived / TRACE_COOL_MS)
  }

  /**
   * A new link that is still drawing itself in: how far it has come, from which
   * end. Null once it is whole, as is every link nobody asked to grow, so a
   * growth that is lost (Undo, a cleared bus) can never leave a link missing.
   */
  growth(key: string, now: number): { from: string; reach: number; startsIn: number } | null {
    const g = this.growths.get(key)
    if (!g) return null
    const elapsed = this.timeFor(g.group, now) - g.at
    const t = elapsed / g.duration
    if (t >= 1) {
      this.growths.delete(key)
      return null
    }
    // Reduced motion: it is just there when the memory at its far end is.
    const gone = this.reducedMotion ? 0 : travel(t)
    return { from: g.from, reach: g.start + (1 - g.start) * gone, startsIn: -elapsed }
  }

  /**
   * Let a memory that joins the graph grow in, `delayMs` from now. Call it before
   * the memory is added: the first frame that has it must know to wait.
   */
  bear(id: string, opts: { delayMs?: number; group?: string } = {}): void {
    if (!id) return
    const at = this.timeFor(opts.group, performance.now()) + (opts.delayMs ?? 0)
    this.births.set(id, { at, group: opts.group })
    this.notify()
  }

  /**
   * Time since a memory began to grow in, ms. Negative: it has not yet, and must
   * not be seen. Null: it has long been there.
   */
  age(id: string, now: number): number | null {
    const birth = this.births.get(id)
    if (!birth) return null
    const age = this.timeFor(birth.group, now) - birth.at
    if (age < BIRTH_MS) return age
    this.births.delete(id)
    return null
  }

  /**
   * Put everything but `lit` in the background for `holdMs`. Each memory comes
   * with its own delay, so they can light one after another. What the group lit
   * before hands over to it, flashes included. Open it before firing its own.
   */
  openBackdrop(lit: readonly { id: string; delayMs: number }[], opts: BackdropOptions): void {
    if (lit.length === 0) return // nothing to see: the scene stays as it is
    const start = this.timeFor(opts.group, performance.now())
    const at = start + (opts.delayMs ?? 0)
    if (opts.group !== undefined) {
      for (const b of this.backdrops) {
        if (b.group === opts.group) b.handover ??= at
      }
      this.fires.forEach((list) => {
        for (const f of list) {
          if (f.group === opts.group) f.handover ??= at
        }
      })
      for (const t of this.traces) {
        if (t.group === opts.group) t.handover ??= at
      }
    }
    this.backdrops.push({
      litAt: new Map(lit.map(({ id, delayMs }) => [id, start + delayMs])),
      at,
      until: at + opts.holdMs,
      yieldAt: at + Math.min(opts.holdMs, opts.minHoldMs ?? opts.holdMs),
      group: opts.group,
      titles: opts.titles,
    })
    this.notify()
  }

  /**
   * Another backdrop of `group` is about to be opened: those before it end as
   * soon as they may. Ask `heldUntil` after this.
   */
  yieldBackdrops(group: string): void {
    const now = this.timeFor(group, performance.now())
    for (const b of this.backdrops) {
      if (b.group === group && !b.released) b.until = Math.min(b.until, Math.max(b.yieldAt, now))
    }
  }

  /** Whether the memories a backdrop lights are named. */
  isTitled(b: Backdrop): boolean {
    return this.titles || b.titles === true
  }

  /** A backdrop that names its memories is up: other labels make room. */
  titlesUp(now: number): boolean {
    return this.backdrops.some((b) => this.isTitled(b) && this.backdropLevel(b, now) > 0)
  }

  /** When the last backdrop of `group` stops holding, on its clock. 0 if none is. */
  heldUntil(group: string): number {
    let last = 0
    for (const b of this.backdrops) {
      if (b.group === group && !b.released) last = Math.max(last, b.until)
    }
    return last
  }

  /** How far up a backdrop is, 0..1. */
  backdropLevel(b: Backdrop, now: number): number {
    if (b.released) {
      return b.released.from * (1 - smooth((now - b.released.at) / BACKDROP_CANCEL_MS))
    }
    const t = this.timeFor(b.group, now)
    if (t <= b.until) return smooth((t - b.at) / BACKDROP_IN_MS)
    return 1 - smooth((t - b.until) / BACKDROP_OUT_MS)
  }

  /**
   * How far something steps back, 0..1: a memory, or with no id whatever
   * belongs to none (the web of links, the cluster haze). The strongest
   * backdrop it is not part of decides, so one handing over to the next does
   * not let the scene up in between. One on its way out has no say over a
   * memory that a newer one lights.
   */
  recede(now: number, id?: string): number {
    let most = 0
    let claimed = 0
    for (let i = this.backdrops.length - 1; i >= 0; i--) {
      const b = this.backdrops[i]
      if (id !== undefined && b.litAt.has(id)) {
        claimed = Math.max(claimed, this.litIn(b, id, now))
      } else {
        most = Math.max(most, this.backdropLevel(b, now) * (1 - claimed))
      }
    }
    return most
  }

  /** How lit a memory is by the backdrops it is part of, 0..1. */
  litLevel(id: string, now: number): number {
    let most = 0
    for (const b of this.backdrops) most = Math.max(most, this.litIn(b, id, now))
    return most
  }

  /** The same, for one backdrop. */
  litIn(b: Backdrop, id: string, now: number): number {
    const litAt = b.litAt.get(id)
    if (litAt === undefined) return 0
    const t = b.released ? b.released.lit : this.timeFor(b.group, now)
    return (
      this.backdropLevel(b, now) *
      smooth((t - litAt) / LIT_RISE_MS) *
      beforeHandover(b.handover, t)
    )
  }

  /**
   * Current activation of a node, 0..MAX_LEVEL. Expired fires are pruned as a
   * side effect, so a node the renderer keeps asking about cleans itself up.
   */
  nodeLevel(id: string, now: number): number {
    const list = this.fires.get(id)
    if (!list) return 0
    let level = 0
    let expired = 0
    for (let i = 0; i < list.length; i++) {
      const t = this.timeFor(list[i].group, now)
      const elapsed = t - list[i].at
      if (elapsed > FIRE_LIFETIME_MS) {
        expired++
        continue
      }
      level += list[i].intensity * fireEnvelope(elapsed) * beforeHandover(list[i].handover, t)
    }
    if (expired > 0) this.pruneList(id, list, now)
    return level > MAX_LEVEL ? MAX_LEVEL : level
  }

  /**
   * Drop finished pulses and expired fires. Cheap; the renderer calls it about
   * once a second so fires for ids that are no longer drawn can't pile up.
   */
  sweep(now: number): void {
    if (this.pulses.length > 0) {
      let w = 0
      for (let i = 0; i < this.pulses.length; i++) {
        const p = this.pulses[i]
        if (this.timeFor(p.group, now) - p.at < p.duration) this.pulses[w++] = p
      }
      this.pulses.length = w
    }
    if (this.backdrops.length > 0) {
      this.backdrops = this.backdrops.filter((b) =>
        b.released
          ? now - b.released.at < BACKDROP_CANCEL_MS
          : this.timeFor(b.group, now) - b.until < BACKDROP_OUT_MS,
      )
    }
    if (this.traces.length > 0) {
      this.traces = this.traces.filter((t) =>
        t.released
          ? now - t.released.at < TRACE_RELEASE_MS
          : this.timeFor(t.group, now) - t.until < TRACE_OUT_MS,
      )
    }
    // Reading one that is over drops it.
    this.growths.forEach((_, key) => this.growth(key, now))
    this.births.forEach((_, id) => this.age(id, now))
    if (this.fireCount > 0) {
      this.fires.forEach((list, id) => this.pruneList(id, list, now))
    }
  }

  /**
   * Cancel what `group` still has queued: its travelling dots and the fires
   * that have not started yet. A node that is already lit is left to fade out
   * on its own — cutting it would snap the scene dark in a single frame. The
   * exception is a node `cut` picks: one that must not stay lit, because a
   * filter just took it out of the light. Its backdrop goes with it, unless
   * `cut` leaves some of its memories lit. Its traces fade from where they are.
   *
   * What was still to come into the graph comes in now: memories grow in and new
   * links finish drawing, on the real clock, because the group's may be held.
   * They are part of the graph, whatever became of the animation.
   */
  cancelGroup(group: string, cut?: (id: string) => boolean): void {
    const realNow = performance.now()
    const now = this.timeFor(group, realNow)
    this.backdrops = this.backdrops.filter((b) => {
      if (b.group !== group || b.released) return true
      // Whatever was to take over later is dropped here, so nothing hands over.
      if (b.handover !== undefined && b.handover > now) b.handover = undefined
      const from = this.backdropLevel(b, realNow)
      if (from <= 0) return false // still waiting its turn, or over
      const stays = Array.from(b.litAt).filter(([id, at]) => at <= now && !cut?.(id))
      if (stays.length < b.litAt.size) b.litAt = new Map(stays)
      if (!cut || stays.length === 0) b.released = { at: realNow, from, lit: now }
      return true
    })
    this.pulses = this.pulses.filter((p) => p.group !== group)
    this.traces = this.traces.filter((t) => t.group !== group || this.letGo(t, realNow))
    this.growths.forEach((g, key) => {
      if (g.group !== group) return
      const reach = this.growth(key, realNow)?.reach
      if (reach === undefined) return
      this.growths.set(key, { from: g.from, at: realNow, duration: GROWTH_FINISH_MS, start: reach })
    })
    this.births.forEach((b) => {
      if (b.group !== group) return
      b.at = realNow - Math.max(0, now - b.at)
      b.group = undefined
    })
    this.fires.forEach((list, id) => {
      let w = 0
      for (let i = 0; i < list.length; i++) {
        const f = list[i]
        if (f.group === group) {
          if (f.at > now || cut?.(id)) continue
          if (f.handover !== undefined && f.handover > now) f.handover = undefined
        }
        list[w++] = f
      }
      this.fireCount -= list.length - w
      list.length = w
      if (w === 0) this.fires.delete(id)
    })
    this.notify()
  }

  clear(): void {
    this.fires.clear()
    this.fireCount = 0
    this.pulses = []
    this.backdrops = []
    this.traces = []
    this.growths.clear()
    this.births.clear()
  }

  /** Called on every new fire/pulse — used to wake an on-demand render loop. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private pruneList(id: string, list: NodeFire[], now: number): void {
    let w = 0
    for (let i = 0; i < list.length; i++) {
      if (this.timeFor(list[i].group, now) - list[i].at <= FIRE_LIFETIME_MS) list[w++] = list[i]
    }
    this.fireCount -= list.length - w
    list.length = w
    if (w === 0) this.fires.delete(id)
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }
}

export const activity = new ActivityBus()
