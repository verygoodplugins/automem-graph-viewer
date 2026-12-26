import { useReducer, useEffect, useCallback } from 'react'
import type { GraphNode, GraphEdge, GraphSnapshot } from '@/lib/types'
import { normalizeNode, type RawNode } from '@/lib/normalizeNode'
import { importanceRangeOf, type ImportanceRange } from '@/lib/importanceScale'
import {
  connectionReferenceOf,
  countConnections,
  type ConnectionReference,
} from '@/lib/connectionScale'

/**
 * The live, growing in-memory graph that sits on top of the immutable snapshot.
 *
 * The TanStack-Query snapshot is a bounded overview (2,000 nodes by default). This reducer
 * lets the user grow that overview by expanding any node's neighborhood (fetched
 * via /graph/neighbors and merged here). Completeness comes from reachability-by-
 * exploration rather than loading the entire 10k–50k corpus at once.
 *
 * Invariants:
 *  - **Append-only.** Existing node indices never move or reorder, and the node
 *    objects of memories that stay are passed through, never copied.
 *    `useForceLayout` tells an append from a new overview by object identity: a
 *    copy would lay the whole graph out again.
 *  - **Dedupe by id** for both nodes and edges.
 *  - **reset on snapshot identity change.** A new overview size / filter produces a
 *    new query object → reset. This collapses expansions back to the overview
 *    (documented v1 limitation).
 *  - **Every merged node is normalized.** Neighbor projections omit
 *    timestamp/updated_at/metadata and could in principle carry non-finite
 *    importance/confidence. Merged raw into the simulation, a node with an
 *    undefined radius or NaN importance poisons forceCollide (`d.radius * …`),
 *    the Fibonacci/seed math (`50 + (1 - importance) * 100`), and the time-travel
 *    min/max scan — collapsing the whole graph on the first expand. Normalizing in
 *    the reducer is the single mitigation and also makes expansion correct against
 *    today's backend without waiting on the server shape-parity change.
 *
 * A second way in, `append`, merges LIVE arrivals from the activity stream (a
 * memory stored a moment ago, a link just made). It obeys the same invariants.
 * Unlike `expand` it is never undoable, and because it lengthens the tail it
 * retires any pending expansion undo: removing that expansion would no longer
 * be a suffix removal.
 *
 * `normalizeNode` itself lives in `@/lib/normalizeNode` (a pure, non-React
 * module) so the API client can reuse the exact same normalization without
 * pulling hook code into the API layer.
 */

interface ExpandableGraphState {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Node ids added by the most recent expansion (for transient highlight). */
  newNodeIds: Set<string>
  /** newNodeId → centerId of the expansion that introduced it (seed anchor). */
  expansionAnchors: Map<string, string>
  /**
   * What the most recent expand appended, for single-level undo. ONLY the last
   * expansion is undoable: its nodes sit at the array TAIL, so removing them
   * never moves an earlier node's index — the one removal the append-only
   * invariant permits. (Arbitrary per-expansion removal would reorder indices
   * and teleport nodes via the index-keyed interpolation buffers.)
   */
  lastExpansion: { centerId: string; nodeIds: string[]; edgeIds: string[] } | null
  /** Internal O(1) dedupe sets. */
  nodeIds: Set<string>
  edgeIds: Set<string>
  /**
   * The snapshot object this state was last reset from. Null before the first
   * overview, and again while one is loading (see `detach`).
   */
  source: GraphSnapshot | null
  /**
   * Importance range of the overview this state was reset from: the scale
   * resting light is drawn on (see lib/importanceScale.ts). Set by `reset`
   * only, so expansions and live arrivals never rescale the scene, and kept
   * through `detach` so the scene does not flicker while an overview loads.
   */
  overviewImportance: ImportanceRange | null
  /**
   * How connected that overview was: what sizes are measured against (see
   * lib/connectionScale.ts). Set by `reset` only, for the same reason. A memory
   * that gains links grows on this scale, and only that memory.
   */
  overviewConnections: ConnectionReference | null
}

type ExpandableGraphAction =
  | {
      type: 'reset'
      nodes: GraphNode[]
      edges: GraphEdge[]
      typeColors: Record<string, string>
      source: GraphSnapshot
    }
  | {
      type: 'expand'
      centerId: string
      nodes: GraphNode[]
      edges: GraphEdge[]
      typeColors: Record<string, string>
    }
  | {
      type: 'append'
      /** Raw nodes: a /graph/neighbors center has no radius/opacity (normalized here). */
      nodes: RawNode[]
      edges: GraphEdge[]
      /** newNodeId → id of an in-view node to seed it next to. */
      anchors?: Record<string, string>
      typeColors: Record<string, string>
    }
  | { type: 'undoLast' }
  /** The overview went away (a new one is loading). Nodes and edges stay. */
  | { type: 'detach' }

const INITIAL_STATE: ExpandableGraphState = {
  nodes: [],
  edges: [],
  newNodeIds: new Set(),
  expansionAnchors: new Map(),
  lastExpansion: null,
  nodeIds: new Set(),
  edgeIds: new Set(),
  source: null,
  overviewImportance: null,
  overviewConnections: null,
}

function reducer(
  state: ExpandableGraphState,
  action: ExpandableGraphAction,
): ExpandableGraphState {
  switch (action.type) {
    case 'detach':
      // Only `source` changes: what is on screen stays until the next reset.
      // Clearing it is what lets a caller tell "the reducer holds this
      // snapshot" from "this snapshot is about to be reset onto it" when the
      // SAME cached object comes back (filter changed, then changed back).
      return state.source === null ? state : { ...state, source: null }

    case 'reset': {
      const nodeIds = new Set<string>()
      const nodes: GraphNode[] = []
      for (const n of action.nodes) {
        if (!n.id || nodeIds.has(n.id)) continue
        nodeIds.add(n.id)
        nodes.push(normalizeNode(n, action.typeColors))
      }

      const edgeIds = new Set<string>()
      const edges: GraphEdge[] = []
      for (const e of action.edges) {
        if (!e.id || edgeIds.has(e.id)) continue
        edgeIds.add(e.id)
        edges.push(e)
      }

      return {
        nodes,
        edges,
        newNodeIds: new Set(),
        expansionAnchors: new Map(),
        lastExpansion: null,
        nodeIds,
        edgeIds,
        source: action.source,
        overviewImportance: importanceRangeOf(nodes),
        overviewConnections: connectionReferenceOf(countConnections(nodes, edges)),
      }
    }

    case 'expand': {
      const { centerId, typeColors } = action

      const newNodeIds = new Set<string>()
      const addedNodes: GraphNode[] = []
      for (const n of action.nodes) {
        if (!n.id || state.nodeIds.has(n.id) || newNodeIds.has(n.id)) continue
        newNodeIds.add(n.id)
        addedNodes.push(normalizeNode(n, typeColors))
      }

      const addedEdges: GraphEdge[] = []
      const addedEdgeIds = new Set<string>()
      for (const e of action.edges) {
        if (!e.id || state.edgeIds.has(e.id) || addedEdgeIds.has(e.id)) continue
        addedEdgeIds.add(e.id)
        addedEdges.push(e)
      }

      // Nothing genuinely new — keep prior state identity so no layout rebuild or
      // re-render churn is triggered.
      if (addedNodes.length === 0 && addedEdges.length === 0) {
        return state
      }

      const nodeIds = addedNodes.length ? new Set(state.nodeIds) : state.nodeIds
      const edgeIds = addedEdges.length ? new Set(state.edgeIds) : state.edgeIds
      const expansionAnchors = addedNodes.length
        ? new Map(state.expansionAnchors)
        : state.expansionAnchors

      for (const n of addedNodes) {
        nodeIds.add(n.id)
        expansionAnchors.set(n.id, centerId)
      }
      for (const e of addedEdges) {
        edgeIds.add(e.id)
      }

      return {
        nodes: addedNodes.length ? [...state.nodes, ...addedNodes] : state.nodes,
        edges: addedEdges.length ? [...state.edges, ...addedEdges] : state.edges,
        newNodeIds,
        expansionAnchors,
        lastExpansion: {
          centerId,
          nodeIds: addedNodes.map((n) => n.id),
          edgeIds: addedEdges.map((e) => e.id),
        },
        nodeIds,
        edgeIds,
        source: state.source,
        overviewImportance: state.overviewImportance,
        overviewConnections: state.overviewConnections,
      }
    }

    case 'append': {
      const { typeColors, anchors } = action

      const newNodeIds = new Set<string>()
      const addedNodes: GraphNode[] = []
      for (const n of action.nodes) {
        if (!n.id || state.nodeIds.has(n.id) || newNodeIds.has(n.id)) continue
        newNodeIds.add(n.id)
        addedNodes.push(normalizeNode(n, typeColors))
      }

      const addedEdges: GraphEdge[] = []
      const addedEdgeIds = new Set<string>()
      const known = (id: string) => state.nodeIds.has(id) || newNodeIds.has(id)
      for (const e of action.edges) {
        if (!e.id || state.edgeIds.has(e.id) || addedEdgeIds.has(e.id)) continue
        // A live event can name a memory that left the view while the event
        // was in flight (an undone expansion). An edge to nowhere would sit in
        // `edgeIds` and block the real edge from merging later.
        if (!known(e.source) || !known(e.target)) continue
        addedEdgeIds.add(e.id)
        addedEdges.push(e)
      }

      if (addedNodes.length === 0 && addedEdges.length === 0) {
        return state
      }

      const nodeIds = addedNodes.length ? new Set(state.nodeIds) : state.nodeIds
      const edgeIds = addedEdges.length ? new Set(state.edgeIds) : state.edgeIds
      const expansionAnchors =
        addedNodes.length && anchors ? new Map(state.expansionAnchors) : state.expansionAnchors
      for (const n of addedNodes) {
        nodeIds.add(n.id)
        const anchorId = anchors?.[n.id]
        if (anchorId) expansionAnchors.set(n.id, anchorId)
      }
      for (const e of addedEdges) edgeIds.add(e.id)

      return {
        nodes: addedNodes.length ? [...state.nodes, ...addedNodes] : state.nodes,
        edges: addedEdges.length ? [...state.edges, ...addedEdges] : state.edges,
        // Drives the arrival animation; untouched when only edges arrived.
        newNodeIds: addedNodes.length ? newNodeIds : state.newNodeIds,
        expansionAnchors,
        // New nodes sit behind the last expansion's, so that expansion is no
        // longer the array tail and can't be undone without reordering indices.
        lastExpansion: addedNodes.length ? null : state.lastExpansion,
        nodeIds,
        edgeIds,
        source: state.source,
        overviewImportance: state.overviewImportance,
        overviewConnections: state.overviewConnections,
      }
    }

    case 'undoLast': {
      const last = state.lastExpansion
      if (!last) return state
      const dropNodes = new Set(last.nodeIds)
      const dropEdges = new Set(last.edgeIds)
      // The dropped nodes are the array tail (just appended), so this filter
      // removes a suffix — earlier indices are untouched and nothing moves.
      const nodes = dropNodes.size ? state.nodes.filter((n) => !dropNodes.has(n.id)) : state.nodes
      // Also drop any edge that touches a removed node: a live `append` may
      // have linked one of them since, and that edge is not in `last.edgeIds`.
      const edges: GraphEdge[] = []
      const edgeIds = new Set<string>()
      for (const e of state.edges) {
        if (dropEdges.has(e.id) || dropNodes.has(e.source) || dropNodes.has(e.target)) continue
        edges.push(e)
        edgeIds.add(e.id)
      }
      const nodeIds = new Set(state.nodeIds)
      dropNodes.forEach((id) => nodeIds.delete(id))
      const expansionAnchors = new Map(state.expansionAnchors)
      dropNodes.forEach((id) => expansionAnchors.delete(id))
      return {
        nodes,
        edges,
        newNodeIds: new Set(),
        expansionAnchors,
        lastExpansion: null, // single-level undo
        nodeIds,
        edgeIds,
        source: state.source,
        overviewImportance: state.overviewImportance,
        overviewConnections: state.overviewConnections,
      }
    }

    default:
      return state
  }
}

export interface ExpandPayload {
  centerId: string
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface AppendPayload {
  nodes: RawNode[]
  edges: GraphEdge[]
  anchors?: Record<string, string>
}

export interface ExpandableGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** O(1) membership for everything currently merged (read-only). */
  nodeIds: ReadonlySet<string>
  edgeIds: ReadonlySet<string>
  newNodeIds: Set<string>
  expansionAnchors: Map<string, string>
  /** Center id + size of the most recent (undoable) expansion, or null. */
  lastExpansion: { centerId: string; nodeIds: string[]; edgeIds: string[] } | null
  /**
   * The snapshot object the graph was last reset from. The reset happens in an
   * effect, so for one render after the snapshot changes this still names the
   * OLD snapshot: `source === snapshot` is how a caller knows the graph has
   * caught up. Null while no overview is loaded, so a cached snapshot that
   * comes back unchanged still has to wait for its reset.
   */
  source: GraphSnapshot | null
  /** Importance range of the loaded overview (the scale resting light uses). */
  overviewImportance: ImportanceRange | null
  /** How connected the loaded overview was (what sizes are measured against). */
  overviewConnections: ConnectionReference | null
  expand: (payload: ExpandPayload) => void
  /** Merge live arrivals from the activity stream (never undoable). */
  append: (payload: AppendPayload) => void
  /** Remove the most recent expansion (tail-only; see reducer invariants). */
  undoLastExpansion: () => void
}

const EMPTY_TYPE_COLORS: Record<string, string> = {}

/**
 * Owns the mutable growing graph. Seeded (and reset) from the immutable snapshot;
 * grown by `expand`.
 */
export function useExpandableGraph(
  snapshot: GraphSnapshot | undefined,
): ExpandableGraph {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE)

  const typeColors = snapshot?.meta?.type_colors ?? EMPTY_TYPE_COLORS

  // Reset to the overview whenever the snapshot identity changes (new size/filter,
  // or an edit/delete that invalidated the query). Structural sharing in TanStack
  // Query keeps `snapshot` referentially stable across no-op refetches, so a
  // genuinely unchanged overview does NOT collapse live expansions.
  useEffect(() => {
    if (!snapshot) {
      dispatch({ type: 'detach' })
      return
    }
    dispatch({
      type: 'reset',
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      typeColors: snapshot.meta?.type_colors ?? EMPTY_TYPE_COLORS,
      source: snapshot,
    })
  }, [snapshot])

  const expand = useCallback(
    (payload: ExpandPayload) => {
      dispatch({
        type: 'expand',
        centerId: payload.centerId,
        nodes: payload.nodes,
        edges: payload.edges,
        typeColors,
      })
    },
    [typeColors],
  )

  const append = useCallback(
    (payload: AppendPayload) => {
      dispatch({
        type: 'append',
        nodes: payload.nodes,
        edges: payload.edges,
        anchors: payload.anchors,
        typeColors,
      })
    },
    [typeColors],
  )

  const undoLastExpansion = useCallback(() => {
    dispatch({ type: 'undoLast' })
  }, [])

  return {
    nodes: state.nodes,
    edges: state.edges,
    nodeIds: state.nodeIds,
    edgeIds: state.edgeIds,
    newNodeIds: state.newNodeIds,
    expansionAnchors: state.expansionAnchors,
    lastExpansion: state.lastExpansion,
    source: state.source,
    overviewImportance: state.overviewImportance,
    overviewConnections: state.overviewConnections,
    expand,
    append,
    undoLastExpansion,
  }
}
