import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceCenter,
  forceCollide,
  forceRadial,
  forceX,
  forceY,
  forceZ,
} from 'd3-force-3d'
import type { PositionForce3D } from 'd3-force-3d'
import type {
  GraphNode,
  GraphEdge,
  SimulationNode,
  SimulationLink,
  ForceConfig,
} from '../lib/types'
import { DEFAULT_FORCE_CONFIG } from '../lib/types'
import { drawnRadius, type ConnectionScale } from '../lib/connectionScale'
import { collideRadius, linkRestLength, placeNewcomers } from '../lib/placeNewcomers'

// Maps the 0–1 cluster-strength config knob to a real d3 force strength. Tuned
// empirically (headless physics probe over a 2000-node entity-mode graph): at
// the default 0.3 knob this yields s≈0.9, strong enough to drag members onto
// their anchor (all 16 lobes centered) once charge is damped on anchored nodes.
const CLUSTER_FORCE_SCALE = 3.0
// forceManyBody (charge) at full strength across 2000 nodes overwhelms the
// cluster force — lobes never tighten. Damp charge on anchored nodes to this
// fraction so members settle into a compact ball around their anchor. 0.10 was
// the probe sweet spot: tightest lobe with a positive surface-to-surface gap
// (going to 0.08 overshot into overlap).
const CLUSTER_CHARGE_DAMP = 0.1
// forceRadial pulls every node toward origin-centered importance shells, which
// fights the off-origin cluster anchors. When clustering is active, anchored
// nodes get zero radial pull so the cluster force fully owns their position.
const CLUSTER_RADIAL_DAMP = 0
// The settling loop stops here, so a simulation at or below this is at rest.
const SETTLED_ALPHA = 0.01
// Above this many memories one step of the simulation takes longer than a frame.
// The layout then takes one step per frame instead of three, and judges distant
// groups more coarsely (d3's theta, 0.9 by default), so the page still responds
// while it settles. Well above the default overview, which live memories can
// push a few hundred past its size.
const LARGE_LAYOUT = 3000
const LARGE_LAYOUT_THETA = 1.5
const STEPS_PER_FRAME = 3

interface UseForceLayoutOptions {
  nodes: GraphNode[]
  edges: GraphEdge[]
  forceConfig?: ForceConfig
  /**
   * newNodeId → centerId of the expansion that introduced it. Used to seed
   * newly-merged nodes next to the node the user clicked instead of letting them
   * fly in from a random Fibonacci-shell position.
   */
  expansionAnchors?: Map<string, string>
  /**
   * nodeId → deterministic cluster anchor {x,y,z}. When present, a genuine
   * forceX/Y/Z pulls each member toward its anchor so cluster modes physically
   * separate into spatial lobes. Single-valued per node (the caller collapses
   * multi-membership to one dominant anchor) so a node is never pulled to dead
   * space between two anchors.
   */
  clusterAnchors?: Map<string, { x: number; y: number; z: number }>
  /** 0–1 cluster pull strength (from clusterConfig.clusterStrength). */
  clusterForceStrength?: number
  /**
   * Structural cluster signature (the cluster MODE, not the strength). Folded
   * into the layout cache key so flipping modes rebuilds + re-settles, while a
   * strength-slider drag (same mode) mutates the live force in place instead.
   */
  clusterSignature?: string
  /**
   * How connected each memory is, which is the size it is drawn at. Memories
   * keep apart by that size, so a hub gets the room it takes up. A memory that
   * gains links grows where it is: this never starts a new layout by itself.
   */
  connectionScale?: ConnectionScale | null
}

interface LayoutState {
  nodes: SimulationNode[]
  isSimulating: boolean
}

// Module-level cache that survives React Strict Mode and HMR
// This is outside React's lifecycle so it persists across component recreation
const layoutCache = {
  /** The memories and links the layout stands for, as they were passed in. */
  source: [] as GraphNode[],
  edges: [] as GraphEdge[],
  /** Force config and cluster mode it was built for (see `layoutSettings`). */
  settings: '',
  /** Same ids and order as `source`. */
  nodes: [] as SimulationNode[],
  // Its alpha is the single source of truth for how far the layout has settled:
  // computeLayout leaves the starting alpha on it, the settling loop cools it
  // down, and placing newcomers leaves it at 0. The settle effect and the next
  // append both read it.
  simulation: null as LayoutSimulation | null,
  // The cluster MODE the cached layout was built for. A change here means the
  // anchors moved (members must relocate), so we settle from a firmer alpha than
  // a plain node-append even though every node survives.
  clusterSignature: '',
}

type LayoutSimulation = ReturnType<typeof forceSimulation>

// Everything besides the graph itself that the layout depends on. forceConfig
// goes in by value so parent re-render identity churn doesn't trigger needless
// recomputes. clusterSignature is the cluster MODE only (NOT the strength): a
// strength-slider tick mutates the live force in place instead of rebuilding
// ~2000 nodes per drag frame.
function layoutSettings(forceConfig: ForceConfig, clusterSignature: string): string {
  return `${JSON.stringify(forceConfig)}|c:${clusterSignature}`
}

function sameIds(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id) return false
  return true
}

/**
 * True when `nodes` is the graph the cached layout stands for with only its
 * tail changed: memories appended, or the last expansion undone, or neither
 * (links only).
 *
 * Told by object identity, not by id. The graph reducer hands every memory that
 * stays through untouched, and makes new objects when it resets onto an
 * overview. By id alone, undoing an expansion looks just like loading a smaller
 * overview, and expanding just like loading a larger one, and those do need a
 * new layout.
 */
function onlyTailChanged(nodes: GraphNode[]): boolean {
  const { source } = layoutCache
  const shared = Math.min(nodes.length, source.length)
  if (shared === 0) return false
  for (let i = 0; i < shared; i++) if (nodes[i] !== source[i]) return false
  return true
}

// Small random offset (±half the span) so co-seeded nodes don't stack exactly.
function jitter(span: number): number {
  return (Math.random() - 0.5) * span
}

/**
 * Seed a brand-new (no preserved position) node. Prefer landing it right next to
 * something already on screen so an expansion grows outward from where the user
 * clicked rather than teleporting in from a random shell:
 *   (a) an already-positioned edge-neighbor, else
 *   (b) the expansion's center (clicked node), else
 *   (c) the importance-shell Fibonacci fallback (used for the initial overview).
 */
function seedNewNode(
  node: GraphNode,
  index: number,
  total: number,
  existingById: Map<string, SimulationNode>,
  adjacency: Map<string, string[]>,
  expansionAnchors?: Map<string, string>,
  incremental = false,
): { x: number; y: number; z: number } {
  // (a) positioned edge-neighbor
  const neighborIds = adjacency.get(node.id)
  if (neighborIds) {
    for (const nid of neighborIds) {
      const anchor = existingById.get(nid)
      if (anchor) {
        return {
          x: (anchor.x ?? 0) + jitter(30),
          y: (anchor.y ?? 0) + jitter(30),
          z: (anchor.z ?? 0) + jitter(30),
        }
      }
    }
  }

  // (b) expansion center
  const centerId = expansionAnchors?.get(node.id)
  if (centerId) {
    const center = existingById.get(centerId)
    if (center) {
      return {
        x: (center.x ?? 0) + jitter(30),
        y: (center.y ?? 0) + jitter(30),
        z: (center.z ?? 0) + jitter(30),
      }
    }
  }

  // (c) Importance shell; high importance = center.
  const radius = 50 + (1 - node.importance) * 100
  if (incremental) {
    // A few arrivals into an existing layout (e.g. a live memory with no links
    // and no anchor yet). The Fibonacci index below would put every such node
    // at the END of the spiral — one small patch at the far pole — so they
    // would pile up behind the graph. Pick a random direction on the shell.
    const u = Math.random() * 2 - 1
    const theta = Math.random() * Math.PI * 2
    const ring = Math.sqrt(1 - u * u)
    return {
      x: radius * ring * Math.cos(theta),
      y: radius * ring * Math.sin(theta),
      z: radius * u,
    }
  }
  // Fibonacci sphere — the initial overview distribution.
  const phi = Math.acos(1 - (2 * (index + 0.5)) / total)
  const theta = Math.PI * (1 + Math.sqrt(5)) * index
  return {
    x: radius * Math.sin(phi) * Math.cos(theta),
    y: radius * Math.sin(phi) * Math.sin(theta),
    z: radius * Math.cos(phi),
  }
}

// The simulation for a set of nodes that already have positions. Not started:
// its internal d3 timer is stopped, ticking is up to the caller.
function buildSimulation(
  simNodes: SimulationNode[],
  edges: GraphEdge[],
  forceConfig: ForceConfig,
  clusterAnchors: Map<string, { x: number; y: number; z: number }> | undefined,
  clusterForceStrength: number,
  radiusOf: (id: string) => number,
): LayoutSimulation {
  // Create node lookup
  const nodeById = new Map(simNodes.map((n) => [n.id, n]))

  // Create links (only between nodes present in the snapshot)
  const links: SimulationLink[] = edges
    .filter((e) => nodeById.has(e.source) && nodeById.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      strength: e.strength,
      type: e.type,
    }))

  // Identify isolated nodes (no edges in the current snapshot) so we can apply
  // a stronger radial force to keep them visible rather than letting them drift
  // to the far periphery under pure charge repulsion.
  const connectedNodeIds = new Set<string>()
  for (const link of links) {
    connectedNodeIds.add(link.source as string)
    connectedNodeIds.add(link.target as string)
  }

  // Cluster force is live only when anchors were supplied for this mode.
  const hasAnchor = !!clusterAnchors && clusterAnchors.size > 0

  // Create 3D force simulation
  const simulation = forceSimulation(simNodes, 3)
    .force(
      'link',
      forceLink(links)
        .id((d: SimulationNode) => d.id)
        .distance((d: SimulationLink) => linkRestLength(d.strength, forceConfig.linkDistance))
        .strength((d: SimulationLink) => d.strength * forceConfig.linkStrength)
    )
    .force(
      'charge',
      forceManyBody()
        .theta(simNodes.length > LARGE_LAYOUT ? LARGE_LAYOUT_THETA : 0.9)
        .strength((d: SimulationNode) =>
          // Anchored nodes get damped charge so the cluster force can pull them
          // into a tight lobe; everyone else keeps full repulsion.
          hasAnchor && clusterAnchors!.has(d.id)
            ? forceConfig.chargeStrength * CLUSTER_CHARGE_DAMP
            : forceConfig.chargeStrength,
        ),
    )
    .force('center', forceCenter(0, 0, 0).strength(forceConfig.centerStrength))
    .force(
      'collision',
      forceCollide()
        .radius((d: SimulationNode) => collideRadius(radiusOf(d.id), forceConfig.collisionRadius))
        .strength(0.7)
    )
    .force(
      'radial',
      forceRadial(
        (d: SimulationNode) => 30 + (1 - d.importance) * 70,
        0,
        0,
        0
      ).strength((d: SimulationNode) => {
        // An anchored node is governed by the cluster force; the origin-centered
        // radial pull would fight its off-origin anchor, so damp it hard.
        if (hasAnchor && clusterAnchors!.has(d.id)) return CLUSTER_RADIAL_DAMP
        // Isolated nodes (no edges in snapshot) get a much stronger radial pull so
        // they stay on their importance shell and remain visible in the viewport.
        // Connected nodes use a gentle 0.3 strength — link forces position them.
        return connectedNodeIds.has(d.id) ? 0.3 : 0.8
      })
    )
    .alphaDecay(0.02)
    .velocityDecay(0.3)

  // Cluster force: pull each anchored member toward its deterministic anchor with
  // a genuine d3 forceX/Y/Z. forceCollide then spreads members into a ball around
  // the anchor, so cluster modes physically separate into distinct lobes. Strength
  // is mutated live (without a rebuild) on a strength-slider change — see the
  // strength effect in the hook below.
  if (hasAnchor) {
    const s = clusterForceStrength * CLUSTER_FORCE_SCALE
    const strengthFor = (d: SimulationNode) => (clusterAnchors!.has(d.id) ? s : 0)
    simulation
      .force(
        'clusterX',
        forceX((d: SimulationNode) => clusterAnchors!.get(d.id)?.x ?? 0).strength(
          strengthFor,
        ),
      )
      .force(
        'clusterY',
        forceY((d: SimulationNode) => clusterAnchors!.get(d.id)?.y ?? 0).strength(
          strengthFor,
        ),
      )
      .force(
        'clusterZ',
        forceZ((d: SimulationNode) => clusterAnchors!.get(d.id)?.z ?? 0).strength(
          strengthFor,
        ),
      )
  }

  return simulation.stop()
}

// Helper to run the force simulation (pure function, no React)
function computeLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  forceConfig: ForceConfig,
  existingNodes: SimulationNode[],
  radiusOf: (id: string) => number,
  expansionAnchors?: Map<string, string>,
  clusterAnchors?: Map<string, { x: number; y: number; z: number }>,
  clusterForceStrength = 0,
  clusterSignature = ''
): SimulationNode[] {
  // O(1) lookup of preserved positions (also powers seed-near-parent).
  const existingById = new Map(existingNodes.map((n) => [n.id, n]))

  // Undirected adjacency over the current edge set, so a new node can be seeded
  // beside any already-positioned node it links to.
  const adjacency = new Map<string, string[]>()
  for (const e of edges) {
    if (!adjacency.has(e.source)) adjacency.set(e.source, [])
    if (!adjacency.has(e.target)) adjacency.set(e.target, [])
    adjacency.get(e.source)!.push(e.target)
    adjacency.get(e.target)!.push(e.source)
  }

  // Create simulation nodes with initial positions. `positioned` starts as the
  // preserved layout and gains each new node as it is seeded, so a node later
  // in the same batch can land beside one seeded just before it (a live arrival
  // and the neighbours pulled in with it come as one append, the arrival first).
  let matchedExisting = 0
  let unpositioned = 0
  for (const node of nodes) if (!existingById.has(node.id)) unpositioned++
  // Incremental = some nodes joining a larger existing layout (expansion, live
  // arrivals, a modest overview change), as opposed to a fresh overview.
  const incremental =
    existingById.size > 0 && unpositioned > 0 && unpositioned < existingById.size
  const positioned = incremental ? new Map(existingById) : existingById
  const simNodes: SimulationNode[] = nodes.map((node, i) => {
    // Check if we have existing position for this node
    const existing = existingById.get(node.id)
    if (existing) {
      matchedExisting++
      return {
        ...node,
        x: existing.x,
        y: existing.y,
        z: existing.z,
        vx: existing.vx || 0,
        vy: existing.vy || 0,
        vz: existing.vz || 0,
      }
    }

    const seed = seedNewNode(
      node,
      i,
      nodes.length,
      positioned,
      adjacency,
      expansionAnchors,
      incremental,
    )
    const seeded: SimulationNode = {
      ...node,
      x: seed.x,
      y: seed.y,
      z: seed.z,
      vx: 0,
      vy: 0,
      vz: 0,
    }
    // Not on a fresh overview: there the Fibonacci shell is the layout, and
    // seeding 2,000 nodes beside whichever neighbour came first would clump it.
    if (incremental) positioned.set(node.id, seeded)
    return seeded
  })

  // Stop existing simulation, remembering how far it had settled: an append
  // that lands mid-settle must not cool the layout down early (see below).
  let priorAlpha = 0
  if (layoutCache.simulation) {
    priorAlpha = layoutCache.simulation.alpha()
    layoutCache.simulation.stop()
  }

  const simulation = buildSimulation(
    simNodes,
    edges,
    forceConfig,
    clusterAnchors,
    clusterForceStrength,
    radiusOf,
  )

  // Store simulation reference in cache for reheat / async settling
  layoutCache.simulation = simulation

  // Warm up just enough that frame 0 isn't a raw seed sphere, then stop the
  // internal d3 timer. Settling is driven afterwards by runSimulationAsync,
  // which ticks a few times per animation frame so the main thread never
  // blocks (the old 120-tick synchronous loop froze the tab around 2k nodes).
  // On expansion (append) existing nodes keep their positions and new nodes are
  // seeded near their parents, so we skip the warmup to avoid jostling the
  // graph before the gentle settle.
  //
  // This is the append that lands while the layout is still settling, or along
  // with a settings change. One that finds it settled moves nothing and never
  // gets here (see growSettledLayout).
  //
  // Append = every prior node survived AND the graph didn't more-than-double.
  //  - Expansion (+N neighbors): all prior survive, N < prior  → append (gentle).
  //  - Edges-only expansion (neighbors already present): prior survive, +0 nodes
  //    but new links → still append (gentle), not a full re-settle.
  //  - Overview resize 500→2000: top-500 ⊂ top-2000 so all survive, but +1500
  //    is not < 500 → fresh (full settle).
  //  - Overview 2000→500 / filter change: many prior vanish → fresh.
  //  - Undone expansion: some prior vanish too, but only the tail, and the rest
  //    is as far along as it was → gentle.
  const allPriorSurvived =
    existingNodes.length > 0 && matchedExisting === existingNodes.length
  const grewModestly = simNodes.length - existingNodes.length < existingNodes.length
  const isUndo = nodes.length < existingNodes.length && onlyTailChanged(nodes)
  const isAppend = (allPriorSurvived && grewModestly) || isUndo

  // A cluster-mode flip keeps every node (looks like a gentle append) but moves
  // the anchors, so members must relocate. Detect it and settle from a firmer
  // alpha than a plain append, while still avoiding the full fresh re-settle.
  const clusterChanged = clusterSignature !== layoutCache.clusterSignature
  layoutCache.clusterSignature = clusterSignature

  let settleAlpha: number
  const gentleAppend = isAppend && !clusterChanged
  if (gentleAppend) {
    // Gentle: existing nodes barely move, new neighbors settle. But never
    // cooler than the simulation already was — live activity can append while
    // the overview is still settling from 1.0, and restarting that at 0.3
    // would freeze it part-settled.
    settleAlpha = Math.max(0.3, Math.min(1, Number.isFinite(priorAlpha) ? priorAlpha : 0))
  } else if (allPriorSurvived && clusterChanged) {
    settleAlpha = 0.7 // firmer: relocate members to their new cluster anchors
  } else {
    settleAlpha = 1.0 // fresh overview / filter change
  }

  // These run before anything is drawn, so a large layout gets by with one.
  const warmupTicks = gentleAppend ? 0 : simNodes.length > LARGE_LAYOUT ? 1 : 8
  simulation.alpha(1)
  for (let i = 0; i < warmupTicks; i++) {
    simulation.tick()
  }
  simulation.alpha(settleAlpha)

  return simNodes
}

/**
 * Take a change to the graph's tail into a layout that has already settled:
 * memories appended, an expansion undone, or links that came or went. Whatever
 * stays keeps its position to the bit, so there is nothing for the camera to
 * lose and nothing to animate. Only newcomers get a place worked out for them.
 *
 * The simulation is still rebuilt around the new graph, at rest, so that the
 * next thing that does run it (reheat, a slider) has everyone in it.
 */
function growSettledLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  forceConfig: ForceConfig,
  settled: SimulationNode[],
  radiusOf: (id: string) => number,
  expansionAnchors: Map<string, string> | undefined,
  clusterAnchors: Map<string, { x: number; y: number; z: number }> | undefined,
  clusterForceStrength: number,
): SimulationNode[] {
  let simNodes = settled
  // With only links changed the same array goes back, so nothing downstream
  // takes it for a new layout.
  if (nodes.length !== settled.length) {
    const newcomers = nodes.slice(settled.length)
    const spots = placeNewcomers({
      placed: settled,
      newcomers,
      edges,
      expansionAnchors,
      clusterAnchors,
      radiusOf,
      linkDistance: forceConfig.linkDistance,
      collisionRadius: forceConfig.collisionRadius,
    })
    simNodes = nodes.map((node, i) => {
      const { x, y, z, vx = 0, vy = 0, vz = 0 }: Partial<SimulationNode> =
        i < settled.length ? settled[i] : spots[i - settled.length]
      return { ...node, x, y, z, vx, vy, vz }
    })
  }

  layoutCache.simulation?.stop()
  layoutCache.simulation = buildSimulation(
    simNodes,
    edges,
    forceConfig,
    clusterAnchors,
    clusterForceStrength,
    radiusOf,
  ).alpha(0)

  return simNodes
}

export function useForceLayout({
  nodes,
  edges,
  forceConfig = DEFAULT_FORCE_CONFIG,
  expansionAnchors,
  clusterAnchors,
  clusterForceStrength = 0,
  clusterSignature = '',
  connectionScale,
}: UseForceLayoutOptions): LayoutState & { reheat: () => void; layoutTick: number } {
  const [isSimulating, setIsSimulating] = useState(false)
  const [layoutTick, setLayoutTick] = useState(0)

  // Handle to the in-flight rAF settling loop so we can cancel it on cleanup or
  // when a newer layout supersedes it.
  const rafRef = useRef<number | null>(null)

  // The memo must build the simulation with the CURRENT strength, but must not
  // re-run when only the strength changes (that's a live mutation, not a rebuild
  // — see the strength effect below). Reading it through a ref keeps it out of
  // the memo's dependency array.
  const clusterForceStrengthRef = useRef(clusterForceStrength)
  clusterForceStrengthRef.current = clusterForceStrength
  // The same goes for sizes: they are new on every append.
  const connectionScaleRef = useRef(connectionScale)
  connectionScaleRef.current = connectionScale

  // Compute layout synchronously (construction + tiny warmup only), with
  // module-level caching. Immune to React Strict Mode double-invocation.
  const layoutNodes = useMemo(() => {
    if (nodes.length === 0) {
      layoutCache.source = []
      layoutCache.edges = []
      layoutCache.nodes = []
      return []
    }

    // Key on nodes AND edges AND the settings: an edges-only expansion or a
    // force-slider change leaves the node set identical, but each must rebuild
    // the simulation (new links / new forces).
    const settings = layoutSettings(forceConfig, clusterSignature)
    const sameSettings = settings === layoutCache.settings
    if (
      sameSettings &&
      sameIds(nodes, layoutCache.nodes) &&
      sameIds(edges, layoutCache.edges)
    ) {
      // The same graph can come back as new objects: the raw snapshot is
      // followed by the reducer's normalized copy. The next append is told by
      // comparing with those, so keep the ones that are current.
      layoutCache.source = nodes
      layoutCache.edges = edges
      return layoutCache.nodes
    }

    const simulation = layoutCache.simulation
    const atRest = simulation !== null && simulation.alpha() <= SETTLED_ALPHA
    const scale = connectionScaleRef.current
    const radiusOf = (id: string) => drawnRadius(id, scale)
    const computed =
      sameSettings && atRest && onlyTailChanged(nodes)
        ? growSettledLayout(
            nodes,
            edges,
            forceConfig,
            layoutCache.nodes,
            radiusOf,
            expansionAnchors,
            clusterAnchors,
            clusterForceStrengthRef.current,
          )
        : computeLayout(
            nodes,
            edges,
            forceConfig,
            layoutCache.nodes,
            radiusOf,
            expansionAnchors,
            clusterAnchors,
            clusterForceStrengthRef.current,
            clusterSignature,
          )

    // Update cache
    layoutCache.source = nodes
    layoutCache.edges = edges
    layoutCache.settings = settings
    layoutCache.nodes = computed

    return computed
    // clusterForceStrength is intentionally NOT a dependency — it's read via ref
    // and applied live by the strength effect, so a slider drag never rebuilds.
  }, [nodes, edges, forceConfig, expansionAnchors, clusterAnchors, clusterSignature])

  // Drive the simulation asynchronously: a few ticks per animation frame,
  // bumping layoutTick each frame so consumers (usePositionInterpolation)
  // re-sync the mutated node positions. Generalizes the old reheat poll into a
  // reusable settler parameterized by a starting alpha. The internal d3 timer
  // is stopped (in buildSimulation) so ticking happens only here — never on the
  // main thread in a blocking loop, and never double-ticked.
  const runSimulationAsync = useCallback((targetAlpha: number) => {
    const sim = layoutCache.simulation
    if (!sim) return

    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    sim.alpha(targetAlpha)
    setIsSimulating(true)

    const step = () => {
      // A newer computeLayout replaced (and stopped) this simulation — bail so
      // overlapping loops never mutate the shared layoutCache concurrently
      // (matters under React Strict Mode's double-invoked effects).
      if (layoutCache.simulation !== sim) {
        rafRef.current = null
        setIsSimulating(false)
        return
      }

      const steps = sim.nodes().length > LARGE_LAYOUT ? 1 : STEPS_PER_FRAME
      for (let i = 0; i < steps; i++) sim.tick()
      setLayoutTick((t) => t + 1)

      if (sim.alpha() > SETTLED_ALPHA) {
        rafRef.current = requestAnimationFrame(step)
      } else {
        rafRef.current = null
        setIsSimulating(false)
      }
    }

    rafRef.current = requestAnimationFrame(step)
  }, [])

  // Kick off settling whenever a new layout is built. The starting alpha is
  // chosen once in computeLayout and left on the simulation (0.3 gentle append /
  // 0.7 cluster-mode relocate / 1.0 fresh overview), so the two call sites can
  // never disagree. A layout that only took in newcomers is at rest already.
  useEffect(() => {
    if (layoutNodes.length === 0) return

    const alpha = layoutCache.simulation?.alpha() ?? 0
    if (alpha > SETTLED_ALPHA) runSimulationAsync(alpha)

    // Even when nothing was started here: a reheat may start it later.
    return () => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [layoutNodes, runSimulationAsync])

  // Reheat re-energizes the current simulation at a moderate alpha, but never
  // cools one that is still settling from a hotter start.
  const reheat = useCallback(() => {
    runSimulationAsync(Math.max(0.5, layoutCache.simulation?.alpha() ?? 0))
  }, [runSimulationAsync])

  // Strength-slider changes at the SAME cluster mode (cache hit, no rebuild):
  // mutate the live cluster force in place and re-energize. d3's .strength(fn)
  // re-runs the force's internal initialize() over the stored nodes, so the new
  // strength takes effect on the next tick. Guarded by prevStrengthRef so this
  // fires only on an actual strength change — never on the initial build (the
  // memo already created the force at the right strength) and never piggybacking
  // on a mode flip (which the 0.7 relocate-settle owns).
  const prevStrengthRef = useRef(clusterForceStrength)
  useEffect(() => {
    if (prevStrengthRef.current === clusterForceStrength) return
    prevStrengthRef.current = clusterForceStrength

    const sim = layoutCache.simulation
    if (!sim) return
    const cx = sim.force('clusterX') as
      | PositionForce3D<SimulationNode>
      | undefined
    if (!cx) return // no cluster force on this layout (mode === 'none')

    const s = clusterForceStrength * CLUSTER_FORCE_SCALE
    const strengthFor = (d: SimulationNode) =>
      clusterAnchors && clusterAnchors.has(d.id) ? s : 0
    cx.strength(strengthFor)
    ;(sim.force('clusterY') as PositionForce3D<SimulationNode>).strength(
      strengthFor,
    )
    ;(sim.force('clusterZ') as PositionForce3D<SimulationNode>).strength(
      strengthFor,
    )
    runSimulationAsync(0.5)
  }, [clusterForceStrength, clusterAnchors, runSimulationAsync])

  return { nodes: layoutNodes, isSimulating, reheat, layoutTick }
}
