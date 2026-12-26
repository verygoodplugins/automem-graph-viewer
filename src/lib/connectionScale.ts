/**
 * Size: how connected a memory is.
 *
 * A memory is drawn larger the more other memories it links to, so the hubs of
 * a store stand out. Importance has nothing to do with it: that is what light is
 * for (lib/importanceScale). The server's `node.radius` is importance again
 * (0.5 + importance * 1.5), so nothing here reads it.
 *
 * What counts is what is loaded, not what is shown. Hiding a relationship type,
 * time travel or a filter does not make a memory less connected, so none of them
 * resizes anything.
 */

/** Written between any two memories stored one after the other: a clock, not a connection. */
const NOT_A_CONNECTION = 'PRECEDED_BY'

/** Drawn radius of a memory at 1x. Keeps a real overview about as full as it was when size was importance. */
export const NODE_RADIUS = 1.35

const MIN_SIZE = 0.6
const MAX_SIZE = 2.2

/** A hub has at least this many links, or a store with hardly any would make a hub of every pair. */
const MIN_HUB = 6
/** And this many times the typical number, or a store linked evenly would be all hubs. */
const HUB_OVER_TYPICAL = 4

/**
 * What the sizes are measured against. Taken from the overview once, when it is
 * loaded (the reducer's `reset`), so exploring never rescales what is on screen.
 */
export interface ConnectionReference {
  /** Links of the median memory. At least 1. */
  typical: number
  /** Links from which a memory is drawn at full size. */
  hub: number
}

export interface ConnectionScale {
  counts: ReadonlyMap<string, number>
  reference: ConnectionReference
}

/**
 * How many other loaded memories each loaded memory links to. Two links between
 * the same pair count once (SIMILAR_TO is stored in both directions). A link
 * whose other end is not loaded does not count.
 */
export function countConnections(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string; type: string }[],
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const n of nodes) counts.set(n.id, 0)
  const seen = new Set<string>()
  for (const { source, target, type } of edges) {
    if (type === NOT_A_CONNECTION || source === target) continue
    const a = counts.get(source)
    const b = counts.get(target)
    if (a === undefined || b === undefined) continue
    const pair = source < target ? `${source}\n${target}` : `${target}\n${source}`
    if (seen.has(pair)) continue
    seen.add(pair)
    counts.set(source, a + 1)
    counts.set(target, b + 1)
  }
  return counts
}

export function connectionReferenceOf(counts: ReadonlyMap<string, number>): ConnectionReference {
  const sorted = Array.from(counts.values()).sort((a, b) => a - b)
  const at = (share: number) => sorted[Math.floor(share * (sorted.length - 1))] ?? 0
  const typical = Math.max(1, at(0.5))
  // The top hundredth, not the top one: a single mega-hub would flatten the rest.
  return { typical, hub: Math.max(MIN_HUB, HUB_OVER_TYPICAL * typical, at(0.99)) }
}

/**
 * Size multiplier for a number of links: 0.6x for none, about 1.1x for the
 * typical memory, 2.2x for a hub and anything beyond it. Logarithmic, so the
 * first few links, where nearly all memories are, take the largest steps.
 */
export function connectionSizeFactor(count: number, { typical, hub }: ConnectionReference): number {
  const n = Math.min(Math.max(count, 0), hub)
  return MIN_SIZE + ((MAX_SIZE - MIN_SIZE) * Math.log1p(n / typical)) / Math.log1p(hub / typical)
}

/**
 * The radius a memory is drawn with at rest. Whatever sits around a memory
 * (rings, titles, labels) takes it from here, so it fits. Before anything is
 * loaded there is no scale, and every memory is 1x.
 */
export function drawnRadius(
  id: string,
  scale: ConnectionScale | null | undefined,
  nodeSizeScale = 1,
): number {
  const factor = scale ? connectionSizeFactor(scale.counts.get(id) ?? 0, scale.reference) : 1
  return NODE_RADIUS * factor * nodeSizeScale
}
