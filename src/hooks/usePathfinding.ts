/**
 * usePathfinding - Find shortest paths between memory nodes
 *
 * Implements Dijkstra's algorithm with edge weights based on relationship strength.
 * Stronger relationships = lower weight = preferred path.
 *
 * A path only runs over relationship types that are shown (the Settings toggles),
 * so hiding a type never leaves a path lit along its links. Time travel and the tag
 * filter do not narrow it: time travel's visible set is new on every playback frame.
 */

import { useMemo, useCallback, useState } from 'react'
import { isRelationVisible } from '../lib/edgeStyles'
import type { GraphEdge, RelationshipVisibility, SimulationNode } from '../lib/types'

export interface PathStep {
  nodeId: string
  edgeType?: string
  strength?: number
}

export interface PathResult {
  path: PathStep[]
  totalStrength: number
  hopCount: number
}

interface UsePathfindingOptions {
  nodes: SimulationNode[]
  edges: GraphEdge[]
  relationshipVisibility: RelationshipVisibility
}

interface PathfindingState {
  sourceId: string | null
  targetId: string | null
  isSelectingTarget: boolean
  // The path the user stepped to. Null until they step, so the view follows the
  // best path. Its index is the fallback while one of its links is hidden.
  chosen: { path: PathStep[]; index: number } | null
}

interface Link {
  to: number
  weight: number
  type: string
  strength: number
}

// Memories are numbered once here, so the searches index arrays instead of
// looking ids up. Paths are searched again on every live link while one is shown.
interface Adjacency {
  ids: string[]
  numberOf: Map<string, number>
  links: Link[][]
}

// Stable, so an edge change with no path active changes nothing downstream.
const NO_PATHS: PathResult[] = []

/**
 * Build adjacency list from the edges whose type is shown
 */
function buildAdjacency(edges: GraphEdge[], visibility: RelationshipVisibility): Adjacency {
  const ids: string[] = []
  const numberOf = new Map<string, number>()
  const links: Link[][] = []

  const numberFor = (id: string) => {
    let number = numberOf.get(id)
    if (number === undefined) {
      number = ids.length
      ids.push(id)
      numberOf.set(id, number)
      links.push([])
    }
    return number
  }

  edges.forEach(edge => {
    if (!isRelationVisible(edge.type, visibility)) return

    // Weight is inverse of strength (stronger = lower weight = preferred)
    const strength = edge.strength ?? 0.5
    const weight = 1 - strength

    // Add both directions (undirected graph)
    const source = numberFor(edge.source)
    const target = numberFor(edge.target)
    links[source].push({ to: target, weight, type: edge.type, strength })
    links[target].push({ to: source, weight, type: edge.type, strength })
  })

  return { ids, numberOf, links }
}

interface QueueItem {
  node: number
  distance: number
  order: number
}

// Equal distances go first come, first served, so equally strong routes always
// resolve to the same one.
function comesBefore(a: QueueItem, b: QueueItem): boolean {
  return a.distance < b.distance || (a.distance === b.distance && a.order < b.order)
}

/** Add to a binary min-heap */
function heapPush(heap: QueueItem[], item: QueueItem) {
  let i = heap.length
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (!comesBefore(item, heap[parent])) break
    heap[i] = heap[parent]
    i = parent
  }
  heap[i] = item
}

/** Take the first item off a non-empty binary min-heap */
function heapPop(heap: QueueItem[]): QueueItem {
  const top = heap[0]
  const last = heap.pop()!
  const size = heap.length
  if (size > 0) {
    let i = 0
    for (let child = 1; child < size; child = 2 * i + 1) {
      if (child + 1 < size && comesBefore(heap[child + 1], heap[child])) child++
      if (!comesBefore(heap[child], last)) break
      heap[i] = heap[child]
      i = child
    }
    heap[i] = last
  }
  return top
}

/**
 * Dijkstra's algorithm to find shortest path. `avoid` names two memories whose
 * direct links are left out, in either direction.
 */
function dijkstra(
  { ids, links }: Adjacency,
  source: number,
  target: number,
  avoid?: readonly [number, number]
): PathResult | null {
  const distances = new Array<number>(ids.length).fill(Infinity)
  const previous = new Array<{ from: number; link: Link } | null>(ids.length).fill(null)
  const visited = new Uint8Array(ids.length)
  const queue: QueueItem[] = []
  let queued = 0

  // Initialize
  distances[source] = 0
  heapPush(queue, { node: source, distance: 0, order: queued++ })

  while (queue.length > 0) {
    // Get node with smallest distance
    const current = heapPop(queue).node

    if (visited[current]) continue
    visited[current] = 1

    // Found target
    if (current === target) {
      break
    }

    // Process neighbors
    const avoided = avoid?.[0] === current ? avoid[1] : avoid?.[1] === current ? avoid[0] : -1
    for (const link of links[current]) {
      if (visited[link.to] || link.to === avoided) continue

      const newDist = distances[current] + link.weight

      if (newDist < distances[link.to]) {
        distances[link.to] = newDist
        previous[link.to] = { from: current, link }
        heapPush(queue, { node: link.to, distance: newDist, order: queued++ })
      }
    }
  }

  // Check if path exists
  if (!previous[target]) {
    return null
  }

  // Reconstruct path
  const path: PathStep[] = []
  let current = target
  let totalStrength = 0
  let hopCount = 0

  while (current !== -1) {
    const prev = previous[current]
    path.unshift({
      nodeId: ids[current],
      edgeType: prev?.link.type,
      strength: prev?.link.strength,
    })

    if (prev?.link.strength) {
      totalStrength += prev.link.strength
      hopCount++
    }

    current = prev?.from ?? -1
  }

  return {
    path,
    totalStrength: hopCount > 0 ? totalStrength / hopCount : 0,
    hopCount,
  }
}

/**
 * Find alternative paths by temporarily removing edges from the primary path
 */
function findAlternativePaths(
  adjacency: Adjacency,
  source: number,
  target: number,
  primaryPath: PathResult,
  maxAlternatives: number = 2
): PathResult[] {
  const alternatives: PathResult[] = []

  // Try removing each edge and finding alternative
  for (let i = 0; i < primaryPath.path.length - 1 && alternatives.length < maxAlternatives; i++) {
    const from = adjacency.numberOf.get(primaryPath.path[i].nodeId)!
    const to = adjacency.numberOf.get(primaryPath.path[i + 1].nodeId)!
    const altPath = dijkstra(adjacency, source, target, [from, to])

    if (altPath && !pathsEqual(altPath.path, primaryPath.path)) {
      // Check if we already have this alternative
      const isDuplicate = alternatives.some(a => pathsEqual(a.path, altPath.path))
      if (!isDuplicate) {
        alternatives.push(altPath)
      }
    }
  }

  return alternatives
}

/**
 * The path over the same memories by the strongest links that are shown now, or
 * null if two of them no longer have one
 */
function retracePath({ numberOf, links }: Adjacency, steps: PathStep[]): PathResult | null {
  const path: PathStep[] = [{ nodeId: steps[0].nodeId }]
  let totalStrength = 0
  let hopCount = 0

  for (let i = 1; i < steps.length; i++) {
    const from = numberOf.get(steps[i - 1].nodeId)
    const to = numberOf.get(steps[i].nodeId)
    if (from === undefined || to === undefined) return null

    let best: Link | null = null
    for (const link of links[from]) {
      if (link.to === to && (!best || link.weight < best.weight)) best = link
    }
    if (!best) return null

    path.push({ nodeId: steps[i].nodeId, edgeType: best.type, strength: best.strength })
    if (best.strength) {
      totalStrength += best.strength
      hopCount++
    }
  }

  return { path, totalStrength: hopCount > 0 ? totalStrength / hopCount : 0, hopCount }
}

/** The same memories in the same order are the same path, whichever links join them */
function pathsEqual(path1: PathStep[], path2: PathStep[]): boolean {
  if (path1.length !== path2.length) return false
  return path1.every((step, i) => step.nodeId === path2[i].nodeId)
}

export function usePathfinding({ nodes: _nodes, edges, relationshipVisibility }: UsePathfindingOptions) {
  const [state, setState] = useState<PathfindingState>({
    sourceId: null,
    targetId: null,
    isSelectingTarget: false,
    chosen: null,
  })
  const { sourceId, targetId, chosen } = state

  // Derived, not stored: hiding or showing a relationship type, an expansion and
  // a live link all change which paths there are. Costs nothing until both ends
  // are picked.
  const found = useMemo(() => {
    if (!sourceId || !targetId) return null
    const adjacency = buildAdjacency(edges, relationshipVisibility)
    const source = adjacency.numberOf.get(sourceId)
    const target = adjacency.numberOf.get(targetId)
    if (source === undefined || target === undefined) return null
    const primaryPath = dijkstra(adjacency, source, target)
    if (!primaryPath) return null
    const paths = [primaryPath, ...findAlternativePaths(adjacency, source, target, primaryPath)]
    return { adjacency, paths }
  }, [sourceId, targetId, edges, relationshipVisibility])

  // The search returns a few paths, so a toggle or a live link can push out the
  // one the user stepped to. It stays in the list for as long as its links are
  // shown. Separate from the search, so that stepping does not run it again.
  const paths = useMemo(() => {
    if (!found) return NO_PATHS
    if (!chosen || found.paths.some(path => pathsEqual(path.path, chosen.path))) return found.paths
    const kept = retracePath(found.adjacency, chosen.path)
    return kept ? [...found.paths, kept] : found.paths
  }, [found, chosen])

  const pathCount = paths.length
  const activePath = useMemo(() => {
    if (!chosen) return 0
    const index = paths.findIndex(path => pathsEqual(path.path, chosen.path))
    return index !== -1 ? index : Math.min(chosen.index, Math.max(0, paths.length - 1))
  }, [paths, chosen])
  const currentPath = paths[activePath] ?? null

  // Start path selection from a node
  const startPathSelection = useCallback((nodeId: string) => {
    setState(prev => ({
      ...prev,
      sourceId: nodeId,
      targetId: null,
      isSelectingTarget: true,
      chosen: null,
    }))
  }, [])

  // Complete path selection to a target node
  const completePathSelection = useCallback((targetId: string) => {
    setState(prev => {
      if (!prev.sourceId || prev.sourceId === targetId) return prev
      return { ...prev, targetId, isSelectingTarget: false, chosen: null }
    })
  }, [])

  // Cancel path selection
  const cancelPathSelection = useCallback(() => {
    setState({
      sourceId: null,
      targetId: null,
      isSelectingTarget: false,
      chosen: null,
    })
  }, [])

  // Clear current path (but keep source selected)
  const clearPath = useCallback(() => {
    setState(prev => ({
      ...prev,
      targetId: null,
      isSelectingTarget: false,
      chosen: null,
    }))
  }, [])

  // Cycle through alternative paths
  const stepPath = useCallback((step: 1 | -1) => {
    if (paths.length === 0) return
    const index = (activePath + step + paths.length) % paths.length
    setState(prev => ({ ...prev, chosen: { path: paths[index].path, index } }))
  }, [paths, activePath])
  const nextPath = useCallback(() => stepPath(1), [stepPath])
  const previousPath = useCallback(() => stepPath(-1), [stepPath])

  // Get node IDs in the current active path
  const pathNodeIds = useMemo(() => {
    return new Set(currentPath?.path.map(step => step.nodeId) ?? [])
  }, [currentPath])

  // Get edge keys in the current active path (for highlighting)
  const pathEdgeKeys = useMemo(() => {
    if (!currentPath) return new Set<string>()

    const keys = new Set<string>()
    for (let i = 0; i < currentPath.path.length - 1; i++) {
      const from = currentPath.path[i].nodeId
      const to = currentPath.path[i + 1].nodeId
      keys.add(`${from}-${to}`)
      keys.add(`${to}-${from}`)
    }
    return keys
  }, [currentPath])

  return {
    // State
    sourceId,
    targetId,
    isSelectingTarget: state.isSelectingTarget,
    paths,
    activePath,
    currentPath,
    pathNodeIds,
    pathEdgeKeys,

    // Actions
    startPathSelection,
    completePathSelection,
    cancelPathSelection,
    clearPath,
    nextPath,
    previousPath,

    // Computed
    hasPath: pathCount > 0,
    pathCount,
  }
}
