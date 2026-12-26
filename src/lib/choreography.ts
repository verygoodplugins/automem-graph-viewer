/**
 * Staged animations, built on the shapes of the activity bus (lib/activity.ts).
 *
 * The pace is meant to feel grown, not triggered: nothing leaves a memory before
 * the light has reached it, no two links take quite the same time, and what was
 * travelled stays lit. The variation comes from the ids, so the same memory
 * always plays the same way.
 */

import {
  activity,
  BACKDROP_IN_MS,
  FIRE_DECAY_MS,
  linkKey,
  LIVE_GROUP,
  LIVE_SPOTLIGHT_GROUP,
  MAX_PULSES,
  MAX_TRACES,
} from './activity'

export const RIPPLE_GROUP = 'ripple'
export const PATH_GROUP = 'path'
export const EXPAND_GROUP = 'expand'

export interface Link {
  source: string
  target: string
  strength?: number
}

/** A number from 0 to 1 that belongs to this text. */
function vary(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  // One more mix: ids that differ in their last character must not come out alike.
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

// ---------------------------------------------------------------------------
// The neighbourhood of a memory
// ---------------------------------------------------------------------------

/** How many hops out the ripple goes. Matches the depth of the selection dimming. */
const MAX_HOPS = 3

/** By hop: how hard a memory flashes (0 is the selected one), and how brightly its link stays lit. */
const HOP_FLASH = [1.1, 0.9, 0.6, 0.4]
const HOP_LINK_LIGHT = [0, 0.85, 0.5, 0.28]
/** A link between two memories that were both reached another way, against the above. */
const CROSS_LINK_LIGHT = 0.5
/** Past this many memories the whole ripple is turned down, so a hub is a glow and not a glare. */
const CROWD = 150

const LINK_MS = 750
const LINK_VARIES_MS = 450
/** A memory's links leave it over this long, longer the more of them there are. */
const FAN_MS = 120
const FAN_PER_LINK_MS = 25
const FAN_MAX_MS = 700
/** Between a memory being reached and the first link leaving it. */
const REST_MS = 80

/** Shares of the bus one ripple may take, so a live event always finds room. */
const MAX_DOTS_PER_HOP = Math.floor((MAX_PULSES * 0.8) / MAX_HOPS)
const MAX_RIPPLE_TRACES = Math.floor(MAX_TRACES * 0.75)

interface Step {
  from: string
  to: string
  /** Hops from the centre to the far end. */
  hop: number
  strength: number
}

interface Neighbourhood {
  /** The link each memory is first reached by, nearest hop first, strongest first within one. */
  tree: Step[]
  /** The other links among the memories reached: what makes it a web and not a tree. */
  cross: Step[]
  /** Memories reached at hop 1, 2, … */
  hops: number[]
}

function neighbourhoodOf(centerId: string, links: readonly Link[]): Neighbourhood {
  const around = new Map<string, { id: string; strength: number }[]>()
  const add = (a: string, b: string, strength: number) => {
    const list = around.get(a)
    if (list) list.push({ id: b, strength })
    else around.set(a, [{ id: b, strength }])
  }
  for (const l of links) {
    if (l.source === l.target) continue
    const strength = typeof l.strength === 'number' ? l.strength : 0.5
    add(l.source, l.target, strength)
    add(l.target, l.source, strength)
  }

  const hopOf = new Map([[centerId, 0]])
  const tree: Step[] = []
  const hops: number[] = []
  let frontier = [centerId]
  for (let hop = 1; hop <= MAX_HOPS && frontier.length > 0; hop++) {
    const reached = new Map<string, Step>()
    for (const from of frontier) {
      for (const { id, strength } of around.get(from) ?? []) {
        if (hopOf.has(id)) continue
        const known = reached.get(id)
        if (!known || strength > known.strength) reached.set(id, { from, to: id, hop, strength })
      }
    }
    if (reached.size === 0) break
    const steps = Array.from(reached.values()).sort((a, b) => b.strength - a.strength)
    steps.forEach((s) => hopOf.set(s.to, hop))
    tree.push(...steps)
    hops.push(steps.length)
    frontier = steps.map((s) => s.to)
  }

  const known = new Set(tree.map((s) => linkKey(s.from, s.to)))
  const cross: Step[] = []
  hopOf.forEach((hop, from) => {
    for (const { id, strength } of around.get(from) ?? []) {
      const other = hopOf.get(id)
      if (other === undefined || other < hop || known.has(linkKey(from, id))) continue
      known.add(linkKey(from, id))
      cross.push({ from, to: id, hop: other, strength })
    }
  })
  cross.sort((a, b) => a.hop - b.hop || b.strength - a.strength)
  return { tree, cross, hops }
}

/** How brightly each link of a neighbourhood stays lit, as many as the bus has room for. */
function linkLights({ tree, cross, hops }: Neighbourhood): Map<string, Step & { light: number }> {
  const count = hops.reduce((sum, n) => sum + n, 0)
  const crowd = Math.max(0.45, Math.min(1, CROWD / count))
  const lights = new Map<string, Step & { light: number }>()
  const put = (s: Step, share: number) => {
    if (lights.size >= MAX_RIPPLE_TRACES) return
    lights.set(linkKey(s.from, s.to), { ...s, light: HOP_LINK_LIGHT[s.hop] * crowd * share })
  }
  tree.forEach((s) => put(s, 1))
  cross.forEach((s) => put(s, CROSS_LINK_LIGHT))
  return lights
}

export interface RippleResult {
  /** Memories reached at hop 1, 2, … (may be shorter than the ripple could go). */
  hops: number[]
  /** Until the last memory reached has faded, ms. */
  durationMs: number
}

/**
 * A wave outward from a memory over the given links, whichever way they point,
 * hop after hop. Every link it takes stays lit until the group is cancelled, and
 * the links among the memories it reached come up after them: the memory's place
 * in the web, not only its own links.
 *
 * This shows a memory's NEIGHBOURHOOD in the loaded graph. It is not a picture
 * of recall: recall is vector + keyword seeding with at most one optional hop,
 * so callers must caption it as neighbourhood, never as "how recall works".
 */
export function rippleFrom(centerId: string, links: readonly Link[]): RippleResult {
  activity.cancelGroup(RIPPLE_GROUP)
  const web = neighbourhoodOf(centerId, links)
  const lights = linkLights(web)
  const group = RIPPLE_GROUP
  activity.fireNode(centerId, { intensity: HOP_FLASH[0], group })

  const fan = new Map<string, number>()
  web.tree.forEach((s) => fan.set(s.from, (fan.get(s.from) ?? 0) + 1))
  const arrives = new Map([[centerId, 0]])
  const dots = [0, 0, 0, 0]
  let last = 0
  for (const { from, to, hop } of web.tree) {
    const spread = Math.min(FAN_MAX_MS, FAN_MS + FAN_PER_LINK_MS * fan.get(from)!)
    const delayMs = arrives.get(from)! + REST_MS + spread * vary(to)
    const durationMs = LINK_MS + LINK_VARIES_MS * vary(`${to} ${from}`)
    arrives.set(to, delayMs + durationMs)
    last = Math.max(last, delayMs + durationMs)
    const light = lights.get(linkKey(from, to))
    const intensity = HOP_FLASH[hop] * Math.max(0.5, Math.min(1, CROWD / web.hops[hop - 1]))
    const trace = light && { holdMs: Infinity, intensity: light.light }
    if (dots[hop]++ < MAX_DOTS_PER_HOP) {
      activity.firePulse(from, to, { delayMs, durationMs, intensity, group, trace })
    } else {
      // A very wide hop: the weakest links go without a dot.
      if (trace) activity.traceLink(from, to, { delayMs, durationMs, group, ...trace })
      activity.fireNode(to, { delayMs: delayMs + durationMs, intensity, group })
    }
  }
  for (const { from, to } of web.cross) {
    const light = lights.get(linkKey(from, to))
    if (!light) continue
    // Once both of its ends have been reached.
    const ready = Math.max(arrives.get(from)!, arrives.get(to)!)
    activity.traceLink(from, to, {
      delayMs: ready + 250 + 500 * vary(`${from} ${to}`),
      durationMs: 1400,
      holdMs: Infinity,
      intensity: light.light,
      group,
    })
  }
  return { hops: web.hops, durationMs: last + FIRE_DECAY_MS }
}

/**
 * The links in view have changed while a memory is selected (a type toggled, a
 * new link): light the ones its neighbourhood has now, and let go of the rest.
 * Quietly: the wave does not run again.
 */
export function syncRipple(centerId: string, links: readonly Link[]): void {
  const lights = linkLights(neighbourhoodOf(centerId, links))
  activity.retainTraces(RIPPLE_GROUP, (t) => {
    const light = lights.get(t.key)
    if (!light || t.released) return false
    t.intensity = light.light
    lights.delete(t.key)
    return true
  })
  lights.forEach(({ from, to, hop, light }) => {
    activity.traceLink(from, to, {
      delayMs: (hop - 1) * 300 + 300 * vary(to),
      durationMs: LINK_MS + LINK_VARIES_MS * vary(`${to} ${from}`),
      holdMs: Infinity,
      intensity: light,
      group: RIPPLE_GROUP,
    })
  })
}

// ---------------------------------------------------------------------------
// A found path
// ---------------------------------------------------------------------------

const PATH_HOP_MS = 850

/** Run one pulse down an ordered list of memories, each leaving as the one before lands. */
export function pulsePath(ids: readonly string[]): void {
  activity.cancelGroup(PATH_GROUP)
  if (ids.length === 0) return
  activity.fireNode(ids[0], { intensity: 1.1, group: PATH_GROUP })
  for (let i = 0; i < ids.length - 1; i++) {
    activity.firePulse(ids[i], ids[i + 1], {
      delayMs: 200 + i * PATH_HOP_MS,
      durationMs: PATH_HOP_MS * 0.95,
      group: PATH_GROUP,
      trace: { holdMs: 1500, intensity: 0.8 },
    })
  }
}

// ---------------------------------------------------------------------------
// Memories joining the graph around one that is there
// ---------------------------------------------------------------------------

/** The scene has begun to step back before the first link leaves. */
const EXPAND_LEAD_MS = 450
const EXPAND_STEP_MS = 320
/** All of them have set out by then, however many there are. */
const EXPAND_SPREAD_MS = 3000
const EXPAND_LINK_MS = 900
const EXPAND_LINK_VARIES_MS = 300
/** A memory starts to grow in just before the light gets there. */
const EXPAND_BIRTH_LEAD_MS = 200
/** How long they stay lit and named after the last one is in. */
const EXPAND_HOLD_MS = 3000

export interface ExpansionScope {
  /** Memories and links in the graph before the expansion. */
  nodeIds: ReadonlySet<string>
  links: readonly Link[]
}

/**
 * Play an expansion the way a recall plays: the scene steps back, and one after
 * another the memories light, with their names, as a link draws itself out to
 * each. Memories and links already in the graph stay as they are, except the
 * ends of a new link, which light with it.
 *
 * Call it BEFORE the graph is given the memories, so that the first frame that
 * has them knows not to show them yet. Returns when the last of it is in place,
 * ms from now: 0 if there is nothing new.
 */
export function stageExpansion(
  centerId: string,
  memories: readonly { id: string }[],
  links: readonly Link[],
  { nodeIds, links: linked }: ExpansionScope,
): number {
  activity.cancelGroup(EXPAND_GROUP)
  const group = EXPAND_GROUP
  const present = (id: string) => nodeIds.has(id)
  const incoming = new Set(memories.map((m) => m.id).filter((id) => id && !present(id)))
  const drawn = new Set(linked.map((l) => linkKey(l.source, l.target)))
  // One per pair, and only between memories that will both be there.
  const fresh = new Map<string, Link>()
  for (const l of links) {
    const key = linkKey(l.source, l.target)
    if (l.source === l.target || drawn.has(key) || fresh.has(key)) continue
    if ([l.source, l.target].every((id) => present(id) || incoming.has(id))) fresh.set(key, l)
  }
  if (incoming.size === 0 && fresh.size === 0) return 0

  /** When each memory's turn has come. What was there already is ready. */
  const ready = new Map<string, number>()
  if (incoming.has(centerId)) activity.bear(centerId, { group })
  ready.set(centerId, 0)

  // From the centre first, strongest first; then what is left, its own way.
  const steps: { to: string; link?: string }[] = []
  Array.from(fresh)
    .filter(([, l]) => l.source === centerId || l.target === centerId)
    .sort(([, a], [, b]) => (b.strength ?? 0.5) - (a.strength ?? 0.5))
    .forEach(([key, l]) => steps.push({ to: l.source === centerId ? l.target : l.source, link: key }))
  const placed = new Set(steps.map((s) => s.to))
  incoming.forEach((id) => {
    if (id !== centerId && !placed.has(id)) steps.push({ to: id })
  })

  // Worked out first and played after: the backdrop has to be open before the
  // flashes that belong to it (see `openBackdrop`), and its length comes last.
  const plays: (() => void)[] = []
  const stepMs = Math.min(EXPAND_STEP_MS, EXPAND_SPREAD_MS / Math.max(1, steps.length))
  steps.forEach(({ to, link }, i) => {
    const delayMs = EXPAND_LEAD_MS + stepMs * (i + 0.5 * vary(to))
    const durationMs = EXPAND_LINK_MS + EXPAND_LINK_VARIES_MS * vary(`${to} ${centerId}`)
    const arrives = delayMs + durationMs
    if (incoming.has(to)) {
      activity.bear(to, { delayMs: arrives - EXPAND_BIRTH_LEAD_MS, group })
    }
    ready.set(to, arrives)
    if (link) {
      fresh.delete(link)
      plays.push(() =>
        activity.firePulse(centerId, to, {
          delayMs,
          durationMs,
          group,
          trace: { holdMs: EXPAND_HOLD_MS, intensity: 0.9, grows: true },
        }),
      )
    } else {
      // Found by meaning, not by a link: it just lights.
      plays.push(() => activity.fireNode(to, { delayMs: arrives, group }))
    }
  })

  // The links among them, each once both of its ends are in.
  let last = Math.max(...ready.values())
  fresh.forEach(({ source, target }) => {
    const delayMs = Math.max(ready.get(source) ?? 0, ready.get(target) ?? 0) + 200
    last = Math.max(last, delayMs + EXPAND_LINK_MS)
    plays.push(() =>
      activity.traceLink(source, target, {
        delayMs,
        durationMs: EXPAND_LINK_MS,
        holdMs: EXPAND_HOLD_MS,
        intensity: 0.5,
        grows: true,
        group,
      }),
    )
    for (const id of [source, target]) if (!ready.has(id)) ready.set(id, delayMs)
  })

  activity.openBackdrop(
    Array.from(ready, ([id, delayMs]) => ({ id, delayMs })),
    { holdMs: last + EXPAND_HOLD_MS, group, titles: true },
  )
  plays.forEach((play) => play())
  return last
}

// ---------------------------------------------------------------------------
// Something that just happened in the store
// ---------------------------------------------------------------------------

/** The scene starts to step back this long before the first memory lights. */
export const LIVE_LEAD_MS = 400
/** Time between two memories of one event lighting: slow enough to read, */
const LIVE_STEP_MS = 220
/** but all of them are lit this long after the first. */
const LIVE_SPREAD_MS = 3000
/** The light travels a new link in this time. */
export const LIVE_LINK_MS = 1400
/**
 * How long they stay lit and named, with the rest dimmed, after the last one has
 * lit. Events play one after another and the next starts as this ends: two at
 * once would read as one. With one waiting, the shorter hold does.
 */
const LIVE_HOLD_MS = 4000
const LIVE_MIN_HOLD_MS = 1500
/** An event that would start later than this after it happened does not get the scene. */
const LIVE_MAX_WAIT_MS = 10000

export interface LiveMoment {
  /** The memories it is about, in order. Only ones that are drawn. */
  ids: readonly string[]
  /** The link it is about, between two of them. */
  link?: { from: string; to: string } | null
}

function lightLive({ ids, link }: LiveMoment, startMs: number, group: string): void {
  liveOrder({ ids, link }).forEach(({ id, delayMs }) => {
    if (id !== link?.to) {
      activity.fireNode(id, { delayMs: startMs + delayMs, group })
      return
    }
    // A new link that has yet to start drawing itself does so along with this
    // light. One that is there already, or on its way, is only travelled. The
    // link keeps its own clock: stopping the light must not touch it.
    const startsIn = activity.growth(linkKey(link.from, id), performance.now())?.startsIn ?? 0
    activity.firePulse(link.from, id, {
      delayMs: startMs === 0 && startsIn > 0 ? startsIn : startMs + LIVE_LEAD_MS,
      durationMs: LIVE_LINK_MS,
      group,
      trace: { holdMs: LIVE_HOLD_MS },
    })
  })
}

/** When each memory of a live event lights: in turn, or as the light gets there. */
function liveOrder({ ids, link }: LiveMoment): { id: string; delayMs: number }[] {
  const step = Math.min(LIVE_STEP_MS, LIVE_SPREAD_MS / Math.max(1, ids.length))
  return ids.map((id, i) => ({
    id,
    delayMs: LIVE_LEAD_MS + (id === link?.to ? LIVE_LINK_MS : i * step),
  }))
}

/**
 * Give the scene to a live event, whatever kind it is: everything else steps
 * back, and its memories light one after another with their names. All of them
 * equally bright: brightness is not rank. A dot only runs along a link the event
 * itself is about. For a recall nothing travelled.
 *
 * Returns how long it waits for its turn, ms. Null if that would be too long,
 * with the `waitedMs` since it happened: nothing plays then.
 */
export function playLive(moment: LiveMoment, waitedMs = 0): number | null {
  if (moment.ids.length === 0) return null
  const group = LIVE_SPOTLIGHT_GROUP
  // Its dim comes up while the last one is still held, so the scene does not
  // brighten in between. The last one gives way as soon as it has been seen.
  activity.yieldBackdrops(group)
  const heldFor = activity.heldUntil(group) - BACKDROP_IN_MS - performance.now()
  const wait = Math.max(0, heldFor)
  if (waitedMs + wait > LIVE_MAX_WAIT_MS) return null
  const lit = liveOrder(moment)
  const allLitMs = Math.max(...lit.map((l) => l.delayMs))
  activity.openBackdrop(
    lit.map(({ id, delayMs }) => ({ id, delayMs: wait + delayMs })),
    {
      delayMs: wait,
      holdMs: allLitMs + LIVE_HOLD_MS,
      minHoldMs: allLitMs + LIVE_MIN_HOLD_MS,
      group,
    },
  )
  lightLive(moment, wait, group)
  return wait
}

/** The same event while the scene is not its to take: its memories flash where they are. */
export function flashLive(moment: LiveMoment): void {
  lightLive(moment, 0, LIVE_GROUP)
}
