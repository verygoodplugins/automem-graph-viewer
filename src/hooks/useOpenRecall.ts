import { useCallback, useMemo, useRef, useState } from 'react'
import { ApiError, fetchGraphNeighbors } from '@/api/client'
import type { RawNode } from '@/lib/normalizeNode'
import type { RecallRef } from '@/lib/streamEvents'
import type { GraphEdge, GraphNeighbors } from '@/lib/types'
import type { ExpandableGraph } from './useExpandableGraph'

/**
 * A recall from the activity ticker, opened on the graph: its memories are lit
 * and the rest dims, like a search. The ones that are not loaded can be loaded,
 * and only when asked. A recall never grows the graph by itself.
 *
 * Loading reads `/graph/neighbors/{id}`. Not `/recall`, and not `/memory/{id}`:
 * both mark a memory as accessed, and looking at a recall must not change what
 * the next one returns.
 */

/** `/graph/neighbors` requests in flight at once. */
const MAX_CONCURRENT_FETCHES = 4
/** A memory with no links is seeded beside one of the first N of its type. */
const ANCHOR_CANDIDATES = 12

export interface OpenRecallScene {
  /** Results that are drawn and not dimmed by a filter: what the scene lights. */
  lit: Set<string>
  /** Loaded, but a filter hides or dims them. */
  hidden: number
  /** Not loaded, and still thought to be in the store. */
  missing: string[]
}

export interface OpenRecall {
  recall: RecallRef | null
  scene: OpenRecallScene | null
  loading: boolean
  /** A load can start: an overview is on screen and none is running. */
  canLoad: boolean
  /** Results that turned out to be deleted. */
  gone: number
  /** Results the last load could not fetch. They stay in `missing`. */
  failed: number
  open: (recall: RecallRef) => void
  close: () => void
  loadMissing: () => void
}

interface OpenRecallOptions {
  graph: ExpandableGraph
  /** Loaded, whether or not a filter draws them. */
  loadedIds: ReadonlySet<string>
  /** Drawn and not dimmed by a filter. */
  drawnIds: ReadonlySet<string>
}

interface LoadState {
  loading: boolean
  gone: ReadonlySet<string>
  failed: number
}

const NOT_LOADED: LoadState = { loading: false, gone: new Set(), failed: 0 }

/** What one load brings into the graph: the memories, their links, and where to seed them. */
function arrivalsFrom(found: readonly GraphNeighbors[], graph: ExpandableGraph) {
  const nodes: RawNode[] = []
  const edges: GraphEdge[] = []
  const anchors: Record<string, string> = {}
  /** In the graph already, or placed earlier in this batch: safe to seed beside. */
  const placed = new Set(graph.nodeIds)
  found.forEach((res, i) => {
    const { center } = res
    if (!center?.id || placed.has(center.id)) return
    nodes.push(center)
    // All of its links. The reducer keeps those with both ends in the graph.
    edges.push(...res.edges)
    let anchor: string | undefined
    let strongest = -1
    for (const e of res.edges) {
      const other = e.source === center.id ? e.target : e.source
      if (!placed.has(other) || e.strength <= strongest) continue
      anchor = other
      strongest = e.strength
    }
    if (!anchor) {
      const sameType: string[] = []
      for (const n of graph.nodes) {
        if (n.type !== center.type) continue
        sameType.push(n.id)
        if (sameType.length >= ANCHOR_CANDIDATES) break
      }
      anchor = sameType[i % Math.max(1, sameType.length)]
    }
    if (anchor) anchors[center.id] = anchor
    placed.add(center.id)
  })
  return { nodes, edges, anchors }
}

export function useOpenRecall({ graph, loadedIds, drawnIds }: OpenRecallOptions): OpenRecall {
  const [recall, setRecall] = useState<RecallRef | null>(null)
  const [load, setLoad] = useState<LoadState>(NOT_LOADED)
  /** Goes up whenever the opened recall changes: an answer for an older one is dropped. */
  const generation = useRef(0)
  const graphRef = useRef(graph)
  graphRef.current = graph

  const show = useCallback((next: RecallRef | null) => {
    generation.current++
    setRecall(next)
    setLoad(NOT_LOADED)
  }, [])
  const close = useCallback(() => show(null), [show])

  const scene = useMemo<OpenRecallScene | null>(() => {
    if (!recall) return null
    const lit = new Set<string>()
    const missing: string[] = []
    let hidden = 0
    for (const id of recall.ids) {
      if (drawnIds.has(id)) lit.add(id)
      else if (loadedIds.has(id)) hidden++
      else if (!load.gone.has(id)) missing.push(id)
    }
    return { lit, hidden, missing }
  }, [recall, drawnIds, loadedIds, load.gone])

  const missing = scene?.missing
  const canLoad = !load.loading && graph.source !== null
  const loadMissing = useCallback(async () => {
    if (!missing || missing.length === 0 || !canLoad) return
    const mine = generation.current
    const source = graphRef.current.source
    setLoad((prev) => ({ ...prev, loading: true, failed: 0 }))

    const answers = new Map<string, GraphNeighbors>()
    const gone: string[] = []
    let failed = 0
    const queue = [...missing]
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        if (generation.current !== mine) return
        try {
          answers.set(id, await fetchGraphNeighbors(id, { depth: 1, includeSemantic: false }))
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) gone.push(id)
          else failed++
        }
      }
    }
    await Promise.all(Array.from({ length: MAX_CONCURRENT_FETCHES }, worker))
    // Closed, or another recall was opened.
    if (generation.current !== mine) return

    const g = graphRef.current
    // The overview was replaced meanwhile: these were picked for the old one.
    // The caption counts again, and the button offers what is still missing.
    if (g.source !== source) {
      setLoad((prev) => ({ ...prev, loading: false }))
      return
    }
    const found = missing.flatMap((id) => answers.get(id) ?? [])
    if (found.length > 0) g.append(arrivalsFrom(found, g))
    setLoad((prev) => ({
      loading: false,
      gone: gone.length > 0 ? new Set([...prev.gone, ...gone]) : prev.gone,
      failed,
    }))
  }, [missing, canLoad])

  return {
    recall,
    scene,
    loading: load.loading,
    canLoad,
    gone: load.gone.size,
    failed: load.failed,
    open: show,
    close,
    loadMissing,
  }
}
