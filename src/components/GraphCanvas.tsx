/**
 * GraphCanvas - High-performance 3D memory visualization
 *
 * Performance optimizations:
 * - Instanced mesh rendering for nodes (1 draw call for all nodes)
 * - Batched LineSegments for edges (1 draw call for all edges)
 * - Reduced geometry complexity (12x12 segments vs 32x32)
 * - LOD for labels (only show labels for nearby/selected nodes)
 * - Optional post-processing (performance mode toggle)
 * - Single useFrame callback for all animations
 *
 * Interaction model (simplified):
 * - Mouse: Click nodes to select, OrbitControls for navigation
 * - Hand gestures: Two-hand pinch to pan/zoom/rotate; one-hand fist grab to pan
 */

import {
  Suspense,
  useRef,
  useMemo,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, Text, Billboard, Stars } from "@react-three/drei";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { useForceLayout } from "../hooks/useForceLayout";
import { usePositionInterpolation } from "@/hooks/usePositionInterpolation";
import { useHandGestures, GestureState } from "../hooks/useHandGestures";
import { useIPhoneHandTracking } from "../hooks/useIPhoneHandTracking";
import { useHandLockAndGrab } from "../hooks/useHandLockAndGrab";
import type {
  GraphNode,
  GraphEdge,
  SimulationNode,
  ForceConfig,
  DisplayConfig,
  ClusterConfig,
  RelationshipVisibility,
} from "../lib/types";
import {
  DEFAULT_FORCE_CONFIG,
  DEFAULT_DISPLAY_CONFIG,
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_RELATIONSHIP_VISIBILITY,
} from "../lib/types";
import {
  useClusterDetection,
  type Cluster,
} from "../hooks/useClusterDetection";
import { ClusterBoundaries } from "./ClusterBoundaries";
import { ClusterLabels } from "./ClusterLabels";
import { RecallTitles } from "./RecallTitles";

interface NodeFocusState {
  depth: number;
  opacity: number;
  isInFocus: boolean;
}

const SELECTION_DEPTH_OPACITY = [1.0, 1.0, 0.7, 0.4];
const SELECTION_DEFAULT_OPACITY = 0.15;

// Glow grammar: LIGHT MEANS IMPORTANT OR ACTIVE — nothing else.
//
// The node material renders `emissive * vColor`, so a brighter per-instance
// color = a brighter core = more bloom. Resting brightness is a function of
// importance alone, on a squared curve so the two ends separate: an everyday
// memory sits matte and BELOW the bloom threshold (hue without glow), a
// high-importance one clears it and reads as a star.
//
// "Importance" here is RELATIVE to the loaded overview (lib/importanceScale):
// a real store's overview is its top slice, 2,000 memories all between 0.90
// and 1.00, and the raw value would paint every one of them the same. Bottom
// of the loaded range -> 0.6x, middle -> ~0.93x, 0.8 -> ~1.43x, top -> 1.9x.
// Size follows the same scale (importanceSizeFactor).
//
// Anything brighter than that is either transient ACTIVITY from the bus in
// lib/activity.ts (a click's ripple, a found path, a live store/link/recall) or an
// interaction highlight that lasts as long as the interaction does (hover,
// selection, path, search spotlight, arrival). Hue never decides what glows,
// and there is no ambient "recent" shimmer — recency is shown by the node
// actually firing when it is stored.
const RESTING_BRIGHTNESS_FLOOR = 0.6;
const RESTING_BRIGHTNESS_GAIN = 1.3;
/** `relative` is relativeImportance(), 0..1 within the loaded overview. */
function restingBrightness(relative: number): number {
  const i = relative > 1 ? 1 : relative > 0 ? relative : 0;
  return RESTING_BRIGHTNESS_FLOOR + RESTING_BRIGHTNESS_GAIN * i * i;
}

// Activity flash on a node (see lib/activity.ts for the envelope). The flash is
// mostly LIGHT — a hot, near-white core well past the bloom threshold — with a
// small swell so it also reads in performance mode, where there is no bloom.
const FIRE_GLOW = 2.6;
const FIRE_WHITEN = 0.45;
const FIRE_SWELL = 0.35;
// Ceiling on a node's per-channel brightness once every boost has stacked.
const MAX_NODE_GLOW = 6;
// Path / tag-filter dimming, relative to RESTING_BRIGHTNESS_FLOOR.
const DIMMED_BRIGHTNESS = RESTING_BRIGHTNESS_FLOOR * 0.5;
// A live recall holds the scene for a moment (the backdrop in lib/activity.ts):
// its memories stay as bright as search matches, and everything else goes down
// to this share of its light, links included.
const SPOTLIT_BRIGHTNESS = 2.0;
const BACKDROP_NODE_LIGHT = 0.18;
const BACKDROP_EDGE_LIGHT = 0.2;
const LIT_SWELL = 0.3;
// Links between two memories of that recall, drawn again on top as light.
const MAX_LIT_LINKS = 400;
const LIT_LINK_GLOW = 2;
const LIT_LINK_WHITEN = 0.15;
const LIT_LINK_RENDER_ORDER = 4;

// Curved edges: tessellate each link into a shallow arc instead of a straight
// segment, and modulate brightness by relationship strength. EDGE_SEGMENTS sub-
// segments per edge -> EDGE_SEGMENTS*2 lineSegments vertices. The arc itself
// (control point, bow depth) lives in lib/edgeArc.ts so the activity pulses that
// travel along edges sample the exact curve drawn here.
const EDGE_SEGMENTS = 6;
const EDGE_VERTS = EDGE_SEGMENTS * 2;

import {
  SelectionHighlight,
  PinchPreSelectHighlight,
  ExpansionFrontierRing,
} from "./SelectionHighlight";
import { getEdgeStyle, isRelationVisible } from "../lib/edgeStyles";
import { TRACE_START, TRACE_END, TRACE_PATH } from "../lib/palette";
import { matchesSearch } from "../lib/searchMatch";
import { getDefaultHandBridgeUrl } from "../lib/handBridge";
import { ActivityPulses } from "./ActivityPulses";
import { edgeControlPoint, edgePairKey } from "../lib/edgeArc";
import { activity, type Backdrop } from "../lib/activity";
import {
  importanceSizeFactor,
  relativeImportance,
  type ImportanceRange,
} from "../lib/importanceScale";
import { MiniMap } from "./MiniMap";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";

// Get iPhone WebSocket URL from URL params or default
function useIPhoneUrl() {
  const [iphoneUrl, setIphoneUrl] = useState(getDefaultHandBridgeUrl);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const url = params.get("iphone_url");
    if (url) {
      setIphoneUrl(url);
    }
  }, []);

  return iphoneUrl;
}

// Performance constants
const SPHERE_SEGMENTS = 12; // Reduced from 32 - good enough for small spheres
const LABEL_DISTANCE_THRESHOLD = 80; // Only show labels for nodes within this distance
const MAX_VISIBLE_LABELS = 10; // Maximum labels to show at once (for LOD)

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedNode: GraphNode | null;
  hoveredNode: GraphNode | null;
  searchTerm: string;
  onNodeSelect: (node: GraphNode | null) => void;
  onNodeHover: (node: GraphNode | null) => void;
  gestureControlEnabled?: boolean;
  trackingSource?: "mediapipe" | "iphone";
  onGestureStateChange?: (state: GestureState) => void;
  onTrackingInfoChange?: (info: {
    source: "mediapipe" | "iphone";
    iphoneUrl: string;
    iphoneConnected: boolean;
    hasLiDAR: boolean;
    phoneConnected: boolean;
    bridgeIps: string[];
    phonePort: number | null;
  }) => void;
  performanceMode?: boolean;
  forceConfig?: ForceConfig;
  displayConfig?: DisplayConfig;
  clusterConfig?: ClusterConfig;
  relationshipVisibility?: RelationshipVisibility;
  typeColors?: Record<string, string>;
  // Expansion: seed newly-merged nodes next to the node the user expanded from.
  expansionAnchors?: Map<string, string>;
  // Ids merged by the most recent expansion — drives the arrival animation
  // (scale-up + emissive pulse for ~1.5s so the user SEES the graph grow).
  newNodeIds?: Set<string>;
  // The importance range size and glow are drawn on (see lib/importanceScale).
  importanceScale?: ImportanceRange | null;
  // Unloaded-neighbor count for the selected node (the expansion frontier).
  // > 0 renders a dashed "+N more" ring: this node has more world to pull in.
  frontierCount?: number;
  // Type refinement from the search sidebar's pills — the graph spotlight
  // follows it so narrowing the list narrows the scene too.
  searchTypeFilter?: Set<string>;
  // The memories to light: a search's results once the server has answered, or
  // those of a recall opened from the ticker. Already narrowed by the parent to
  // what is drawn and to the list's type pills. Null when there are none, or
  // while a search has no answer (loading or failed); a search then falls back
  // to loaded memories whose text contains the term.
  spotlightIds?: Set<string> | null;
  // Keep the scene dimmed although nothing is lit: a search is loading (so the
  // scene does not blink bright between one term's results and the next), or
  // the list's type pills leave none of the drawn results.
  searchDimHold?: boolean;
  // `spotlightIds` are an opened recall's: name them all, not just the nearest.
  recallOpen?: boolean;
  onReheatReady?: (reheat: () => void) => void;
  onResetViewReady?: (resetView: () => void) => void;
  // Hands the parent the simulated nodes, which carry the live x/y/z. Called
  // when the array is replaced, not when the layout moves the nodes in it.
  onLayoutNodesChange?: (nodes: SimulationNode[]) => void;
  // Expose an imperative camera-navigation handle to the parent (used by the
  // inspector navigate action, search-result clicks, and breadcrumb jumps).
  // The parent passes a node id (+ optional frame flag); GraphCanvas resolves the
  // node's LIVE position and either re-targets gently or flies in + frames it.
  // The minimap keeps the cheaper re-target navigator.
  onNavigateForBookmarks?: (
    fn: (nodeId: string, frame?: boolean) => void,
  ) => void;
  // Pathfinding: highlight path nodes and edges
  pathNodeIds?: Set<string>;
  pathEdgeKeys?: Set<string>;
  pathSourceId?: string | null;
  pathTargetId?: string | null;
  isPathSelecting?: boolean;
  // Time Travel: filter nodes by timestamp
  timeTravelActive?: boolean;
  timeTravelVisibleNodes?: Set<string>;
  // Tag cloud filtering
  tagFilteredNodeIds?: Set<string>;
  hasTagFilter?: boolean;
  // Cluster interaction
  onClusterSelect?: (cluster: Cluster | null) => void;
}

export function GraphCanvas({
  nodes,
  edges,
  selectedNode,
  hoveredNode,
  searchTerm,
  onNodeSelect,
  onNodeHover,
  gestureControlEnabled = false,
  trackingSource: source = "mediapipe",
  onGestureStateChange,
  onTrackingInfoChange,
  performanceMode = false,
  forceConfig = DEFAULT_FORCE_CONFIG,
  displayConfig = DEFAULT_DISPLAY_CONFIG,
  clusterConfig = DEFAULT_CLUSTER_CONFIG,
  relationshipVisibility = DEFAULT_RELATIONSHIP_VISIBILITY,
  typeColors = {},
  expansionAnchors,
  newNodeIds,
  importanceScale,
  frontierCount = 0,
  searchTypeFilter,
  spotlightIds,
  searchDimHold,
  recallOpen,
  onReheatReady,
  onResetViewReady,
  onLayoutNodesChange,
  onNavigateForBookmarks,
  pathNodeIds,
  pathEdgeKeys,
  pathSourceId,
  pathTargetId,
  isPathSelecting,
  timeTravelActive = false,
  timeTravelVisibleNodes,
  tagFilteredNodeIds,
  hasTagFilter = false,
  onClusterSelect,
}: GraphCanvasProps) {
  // MiniMap state
  const [cameraState, setCameraState] = useState({
    x: 0,
    y: 0,
    z: 320,
    zoom: 1,
  });
  const [layoutNodesForMiniMap, setLayoutNodesForMiniMap] = useState<
    SimulationNode[]
  >([]);
  const handleLayoutNodesChange = useCallback(
    (layoutNodes: SimulationNode[]) => {
      setLayoutNodesForMiniMap(layoutNodes);
      onLayoutNodesChange?.(layoutNodes);
    },
    [onLayoutNodesChange],
  );
  // Bimanual grab state for visual feedback
  const [bimanualActive, setBimanualActive] = useState(false);
  const navigateToRef = useRef<((x: number, y: number) => void) | null>(null);

  const handleMiniMapNavigate = useCallback((x: number, y: number) => {
    navigateToRef.current?.(x, y);
  }, []);

  // Minimap navigation: cheap re-target only (no dolly).
  const handleNavigateToReady = useCallback(
    (fn: (x: number, y: number) => void) => {
      navigateToRef.current = fn;
    },
    [],
  );

  // Parent navigation: "fly in + frame" a node by id. Routed to the
  // inspector/search/breadcrumb handle so result clicks travel to + frame the node.
  const handleNavigateToNodeReady = useCallback(
    (fn: (nodeId: string, frame?: boolean) => void) => {
      onNavigateForBookmarks?.(fn);
    },
    [onNavigateForBookmarks],
  );

  // Get iPhone WebSocket URL (from URL param or default)
  const iphoneUrl = useIPhoneUrl();

  // MediaPipe hand tracking (webcam)
  const { gestureState: mediapipeState, isEnabled: mediapipeActive } =
    useHandGestures({
      enabled: gestureControlEnabled && source === "mediapipe",
      onGestureChange:
        source === "mediapipe" ? onGestureStateChange : undefined,
    });

  // iPhone hand tracking (WebSocket)
  const {
    gestureState: iphoneState,
    isConnected: iphoneConnected,
    hasLiDAR,
    phoneConnected,
    bridgeIps,
    phonePort,
  } = useIPhoneHandTracking({
    enabled: gestureControlEnabled && source === "iphone",
    serverUrl: iphoneUrl,
    onGestureChange: source === "iphone" ? onGestureStateChange : undefined,
  });

  // Use whichever source is active
  const gestureState = source === "iphone" ? iphoneState : mediapipeState;
  const gesturesActive =
    source === "iphone" ? iphoneConnected : mediapipeActive;

  useEffect(() => {
    onTrackingInfoChange?.({
      source,
      iphoneUrl,
      iphoneConnected,
      hasLiDAR,
      phoneConnected,
      bridgeIps,
      phonePort,
    });
  }, [
    onTrackingInfoChange,
    source,
    iphoneUrl,
    iphoneConnected,
    hasLiDAR,
    phoneConnected,
    bridgeIps,
    phonePort,
  ]);

  return (
    <div
      className={`relative w-full h-full transition-shadow duration-300 ${bimanualActive ? "ring-2 ring-inset ring-white/40 shadow-[inset_0_0_30px_rgba(232,236,244,0.15)]" : ""}`}
    >
      <Canvas
        camera={{ position: [0, 0, 320], fov: 60, near: 0.1, far: 10000 }}
        gl={{
          antialias: !performanceMode,
          alpha: true,
          powerPreference: "high-performance",
        }}
        style={{
          // Transparent so the fixed `.atmosphere` backdrop (gradient-mesh,
          // contour grid, grain) shows through the WebGL clear.
          background: "transparent",
        }}
        frameloop={performanceMode ? "demand" : "always"}
      >
        <Scene
          nodes={nodes}
          edges={edges}
          selectedNode={selectedNode}
          hoveredNode={hoveredNode}
          searchTerm={searchTerm}
          onNodeSelect={onNodeSelect}
          onNodeHover={onNodeHover}
          gestureState={gestureState}
          gestureControlEnabled={gestureControlEnabled && gesturesActive}
          performanceMode={performanceMode}
          forceConfig={forceConfig}
          displayConfig={displayConfig}
          clusterConfig={clusterConfig}
          relationshipVisibility={relationshipVisibility}
          typeColors={typeColors}
          expansionAnchors={expansionAnchors}
          newNodeIds={newNodeIds}
          importanceScale={importanceScale}
          frontierCount={frontierCount}
          searchTypeFilter={searchTypeFilter}
          spotlightIds={spotlightIds}
          searchDimHold={searchDimHold}
          recallOpen={recallOpen}
          onReheatReady={onReheatReady}
          onResetViewReady={onResetViewReady}
          onCameraStateChange={setCameraState}
          onLayoutNodesChange={handleLayoutNodesChange}
          onNavigateToReady={handleNavigateToReady}
          onNavigateToNodeReady={handleNavigateToNodeReady}
          pathNodeIds={pathNodeIds}
          pathEdgeKeys={pathEdgeKeys}
          pathSourceId={pathSourceId}
          pathTargetId={pathTargetId}
          isPathSelecting={isPathSelecting}
          timeTravelActive={timeTravelActive}
          timeTravelVisibleNodes={timeTravelVisibleNodes}
          tagFilteredNodeIds={tagFilteredNodeIds}
          hasTagFilter={hasTagFilter}
          onBimanualGrabChange={setBimanualActive}
          onClusterSelect={onClusterSelect}
        />
      </Canvas>

      {/* MiniMap Navigator */}
      <MiniMap
        nodes={layoutNodesForMiniMap}
        selectedNode={selectedNode}
        cameraPosition={cameraState}
        cameraZoom={cameraState.zoom}
        onNavigate={handleMiniMapNavigate}
        visible={!performanceMode && layoutNodesForMiniMap.length > 0}
        size={140}
      />
    </div>
  );
}

interface SceneProps extends Omit<
  GraphCanvasProps,
  "onGestureStateChange" | "onTrackingInfoChange"
> {
  gestureState: GestureState;
  gestureControlEnabled: boolean;
  performanceMode: boolean;
  onResetViewReady?: (resetView: () => void) => void;
  onCameraStateChange?: (state: {
    x: number;
    y: number;
    z: number;
    zoom: number;
  }) => void;
  onNavigateToReady?: (fn: (x: number, y: number) => void) => void;
  onNavigateToNodeReady?: (
    fn: (nodeId: string, frame?: boolean) => void,
  ) => void;
  // Pathfinding
  pathNodeIds?: Set<string>;
  pathEdgeKeys?: Set<string>;
  pathSourceId?: string | null;
  pathTargetId?: string | null;
  isPathSelecting?: boolean;
  // Time Travel
  timeTravelActive?: boolean;
  timeTravelVisibleNodes?: Set<string>;
  // Tag cloud filtering
  tagFilteredNodeIds?: Set<string>;
  hasTagFilter?: boolean;
  // Bimanual world-manipulation feedback
  onBimanualGrabChange?: (active: boolean) => void;
}

function Scene({
  nodes,
  edges,
  selectedNode,
  hoveredNode,
  searchTerm,
  onNodeSelect,
  onNodeHover,
  gestureState,
  gestureControlEnabled,
  performanceMode,
  forceConfig = DEFAULT_FORCE_CONFIG,
  displayConfig = DEFAULT_DISPLAY_CONFIG,
  clusterConfig = DEFAULT_CLUSTER_CONFIG,
  relationshipVisibility = DEFAULT_RELATIONSHIP_VISIBILITY,
  typeColors = {},
  expansionAnchors,
  newNodeIds,
  importanceScale,
  frontierCount = 0,
  searchTypeFilter,
  spotlightIds,
  searchDimHold = false,
  recallOpen = false,
  onReheatReady,
  onResetViewReady,
  onCameraStateChange,
  onLayoutNodesChange,
  onNavigateToReady,
  onNavigateToNodeReady,
  pathNodeIds,
  pathEdgeKeys,
  pathSourceId,
  pathTargetId,
  isPathSelecting: _isPathSelecting,
  timeTravelActive = false,
  timeTravelVisibleNodes,
  tagFilteredNodeIds,
  hasTagFilter = false,
  onBimanualGrabChange,
  onClusterSelect,
}: SceneProps) {
  const { camera } = useThree();

  // Cluster detection runs on the RAW nodes (position-independent now — it only
  // reads tags/type/edges) and feeds deterministic anchors into the layout below,
  // so it must be computed BEFORE useForceLayout.
  const clusters = useClusterDetection({
    nodes,
    edges,
    mode: clusterConfig.mode,
    typeColors,
  });

  // Single-valued anchor per node for the cluster FORCE. A node may belong to
  // several clusters (entity mode: multiple entity: tags); averaging their anchors
  // would pull it to dead space between lobes (in neither). Instead pick ONE
  // dominant cluster deterministically — the smallest cluster it belongs to (most
  // specific), tie-broken by smallest cluster id. Multi-membership is preserved
  // for boundaries/labels/affinity-highlighting; only the force anchor collapses.
  const clusterAnchorsByNodeId = useMemo(() => {
    const anchor = new Map<string, { x: number; y: number; z: number }>();
    const bestSize = new Map<string, number>();
    // Sort by id ascending so the tiebreak (equal member counts) is deterministic.
    const ordered = [...clusters].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    for (const cluster of ordered) {
      const size = cluster.memberCount;
      cluster.nodeIds.forEach((nodeId) => {
        const prev = bestSize.get(nodeId);
        // Strictly smaller wins; equal sizes keep the earlier (smaller-id) cluster.
        if (prev === undefined || size < prev) {
          bestSize.set(nodeId, size);
          anchor.set(nodeId, cluster.centroid);
        }
      });
    }
    return anchor;
  }, [clusters]);

  const {
    nodes: layoutNodes,
    isSimulating,
    reheat,
    layoutTick,
  } = useForceLayout({
    nodes,
    edges,
    forceConfig,
    expansionAnchors,
    clusterAnchors: clusterAnchorsByNodeId,
    // Passed UNCONDITIONALLY (not gated on mode !== 'none'): the force only exists
    // when anchors exist (mode !== 'none' → non-empty map), so keeping strength
    // constant across mode toggles means a mode flip never spuriously trips the
    // live strength-mutation effect — only the firmer relocate-settle runs.
    clusterForceStrength: clusterConfig.clusterStrength,
    clusterSignature: clusterConfig.mode,
  });

  // Live, always-current view of the simulated nodes. navigateToNode reads this
  // by id so it flies to a node's CURRENT position — the snapshot node objects
  // App holds don't carry the in-place simulation x/y/z, only layoutNodes do.
  const layoutNodesRef = useRef(layoutNodes);
  layoutNodesRef.current = layoutNodes;

  // Live view of whether the sim is still settling. A frame-fly to a freshly
  // injected off-graph node must KEEP following it: the append-settle moves that
  // node for ~1–2s after the 600ms fly would otherwise end, leaving the camera
  // frozen on empty space. navigateToNode reads this each frame to decide when
  // to stop tracking.
  const simRef = useRef(isSimulating);
  simRef.current = isSimulating;

  // Depth-based selection dimming: auto-spotlight when a node is selected. Hops
  // follow shown relationship types only, so nothing is lit through a hidden link.
  const focusStates = useMemo(() => {
    const result = new Map<string, NodeFocusState>();
    if (!selectedNode) {
      layoutNodes.forEach((n) => {
        result.set(n.id, { depth: -1, opacity: 1.0, isInFocus: true });
      });
      return result;
    }
    const adjacency = new Map<string, Set<string>>();
    edges.forEach((e) => {
      if (!isRelationVisible(e.type, relationshipVisibility)) return;
      if (!adjacency.has(e.source)) adjacency.set(e.source, new Set());
      if (!adjacency.has(e.target)) adjacency.set(e.target, new Set());
      adjacency.get(e.source)!.add(e.target);
      adjacency.get(e.target)!.add(e.source);
    });
    const depths = new Map<string, number>();
    depths.set(selectedNode.id, 0);
    const queue = [{ id: selectedNode.id, depth: 0 }];
    while (queue.length > 0) {
      const { id, depth } = queue.shift()!;
      if (depth >= 3) continue;
      const neighbors = adjacency.get(id);
      if (!neighbors) continue;
      for (const nId of neighbors) {
        if (!depths.has(nId)) {
          depths.set(nId, depth + 1);
          queue.push({ id: nId, depth: depth + 1 });
        }
      }
    }
    // Find entity-affinity nodes: share entity tags with selected node
    const selectedEntityTags = selectedNode.tags.filter((t) =>
      t.startsWith("entity:"),
    );
    const entityAffinitySet = new Set<string>();
    if (selectedEntityTags.length > 0) {
      for (const n of layoutNodes) {
        if (n.id === selectedNode.id) continue;
        if (n.tags.some((t) => selectedEntityTags.includes(t))) {
          entityAffinitySet.add(n.id);
        }
      }
    }

    layoutNodes.forEach((n) => {
      const depth = depths.get(n.id) ?? Infinity;
      if (depth < SELECTION_DEPTH_OPACITY.length) {
        result.set(n.id, {
          depth,
          opacity: SELECTION_DEPTH_OPACITY[depth],
          isInFocus: true,
        });
      } else if (entityAffinitySet.has(n.id)) {
        // Entity-affinity nodes: visible as if depth 3 even without direct edges
        result.set(n.id, {
          depth: 3,
          opacity: SELECTION_DEPTH_OPACITY[3],
          isInFocus: true,
        });
      } else {
        result.set(n.id, {
          depth: -1,
          opacity: SELECTION_DEFAULT_OPACITY,
          isInFocus: false,
        });
      }
    });
    return result;
  }, [layoutNodes, edges, selectedNode, relationshipVisibility]);

  // Position interpolation system. The cluster force now lives in the simulation,
  // so node positions come straight from the sim — there's no post-hoc target
  // override to apply. We only need the animated positions and the id→index map.
  const { currentPositions: animPositions, nodeIdToIdx } =
    usePositionInterpolation(layoutNodes, { lerpSpeed: 5, layoutTick });

  // Which node pairs have an edge ON SCREEN right now — the same three rules
  // BatchedEdges applies (isRelationVisible, then time travel and the tag
  // filter; keep those two in step). Activity pulses consult this at draw time,
  // so a dot never travels along a link the user has hidden, whoever fired it.
  const drawnPairs = useMemo(() => {
    const pairs = new Set<string>();
    for (const edge of edges) {
      if (!isRelationVisible(edge.type, relationshipVisibility)) continue;
      if (timeTravelActive && timeTravelVisibleNodes) {
        if (
          !timeTravelVisibleNodes.has(edge.source) ||
          !timeTravelVisibleNodes.has(edge.target)
        )
          continue;
      }
      if (hasTagFilter && tagFilteredNodeIds) {
        if (
          !tagFilteredNodeIds.has(edge.source) &&
          !tagFilteredNodeIds.has(edge.target)
        )
          continue;
      }
      pairs.add(edgePairKey(edge.source, edge.target));
    }
    return pairs;
  }, [
    edges,
    relationshipVisibility,
    timeTravelActive,
    timeTravelVisibleNodes,
    hasTagFilter,
    tagFilteredNodeIds,
  ]);

  // Display clusters: hull + label centroid/radius recomputed from where the
  // force-anchored members ACTUALLY settled, not from the deterministic anchor.
  // The anchor (clusterAnchorsByNodeId, built from `clusters`) still drives the
  // FORCE; this only moves the drawn hull/label onto the real node clump, so a
  // lobe's hull can never float over empty space regardless of physics tuning.
  //
  // Members are the single-assigned set (anchor === this cluster's centroid by
  // reference) — i.e. exactly the nodes the force pulls here, which is what you
  // see in the lobe. Nodes a smaller cluster claimed settled elsewhere and are
  // excluded so they don't drag the centroid into dead space.
  //
  // MUST depend on layoutTick: the sim mutates layoutNodes x/y/z in place (array
  // reference stays stable), so layoutTick is the only signal that positions
  // moved. Keying on layoutNodes alone would compute once at seed and never track
  // the settle. Limitation: a bimodal cluster (two sub-blobs) centers in the gap
  // between them — still strictly better than a hull over nothing.
  const displayClusters = useMemo(() => {
    const PAD = 6; // breathing room beyond the member spread
    const FLOOR = 12; // minimum visible hull for tiny/tight lobes
    const posById = new Map<string, { x: number; y: number; z: number }>();
    for (const n of layoutNodes) {
      if (n.x == null || n.y == null || n.z == null) continue;
      posById.set(n.id, { x: n.x, y: n.y, z: n.z });
    }
    // `clusters` is already bounded by useClusterDetection (MAX_ACTIVE_CLUSTERS) —
    // the single source of truth for how many lobes exist — so every cluster the
    // force anchors gets a hull/label. No separate render cap.
    return clusters.map((c) => {
      const pts: { x: number; y: number; z: number }[] = [];
      c.nodeIds.forEach((id) => {
        // Reference equality with the deterministic anchor identifies the nodes
        // the force actually pulled into THIS lobe (single-assignment winner).
        if (clusterAnchorsByNodeId.get(id) !== c.centroid) return;
        const p = posById.get(id);
        if (p) pts.push(p);
      });
      if (pts.length === 0) return c; // no settled members → keep anchor/estimate
      let sx = 0,
        sy = 0,
        sz = 0;
      for (const p of pts) {
        sx += p.x;
        sy += p.y;
        sz += p.z;
      }
      const centroid = {
        x: sx / pts.length,
        y: sy / pts.length,
        z: sz / pts.length,
      };
      const dists = pts
        .map((p) => {
          const dx = p.x - centroid.x;
          const dy = p.y - centroid.y;
          const dz = p.z - centroid.z;
          return Math.sqrt(dx * dx + dy * dy + dz * dz);
        })
        .sort((a, b) => a - b);
      // 90th percentile, not max — a single outlier shouldn't balloon the hull.
      const p90 = dists[Math.floor(0.9 * (dists.length - 1))] ?? 0;
      const radius = Math.max(FLOOR, p90 + PAD);
      return { ...c, centroid, radius };
    });
    // layoutTick is intentionally a dependency though unread in the body: the sim
    // mutates layoutNodes in place (stable ref), so layoutTick is what signals a
    // position change and forces this memo to re-read the settled positions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusters, clusterAnchorsByNodeId, layoutNodes, layoutTick]);

  // Expose reheat function to parent
  useEffect(() => {
    if (onReheatReady) {
      onReheatReady(reheat);
    }
  }, [onReheatReady, reheat]);

  // Camera flights below write the camera every frame for up to 3s. Each one
  // takes a new number when it starts and stops once the number has changed, so
  // a flight still in the air cannot undo a reset or pull against a newer one.
  const flightEpochRef = useRef(0);

  // Reset view function - centers the graph and resets rotation
  const resetView = useCallback(() => {
    flightEpochRef.current += 1;
    if (groupRef.current) {
      groupRef.current.position.set(0, 0, 0);
      groupRef.current.rotation.set(0, 0, 0);
    }
    // The graph may still be coasting after a hand let go of it, and a hand that
    // holds it has to start over from here or it would pull the graph back.
    grabVelocityRef.current.set(0, 0, 0);
    inertiaActiveRef.current = false;
    wasGrabbingRef.current = false;
    wasBimanualRef.current = false;
    const controls = controlsRef.current;
    if (controls) {
      // reset() keeps the glide left over from a drag, which would then carry the
      // camera away from home again. An update without damping uses it up first.
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
      controls.reset();
    }
  }, []);

  useEffect(() => {
    if (onResetViewReady) {
      onResetViewReady(resetView);
    }
  }, [onResetViewReady, resetView]);

  // MiniMap and arrow keys: Send layout nodes when they change
  useEffect(() => {
    onLayoutNodesChange?.(layoutNodes);
  }, [layoutNodes, onLayoutNodesChange]);

  // MiniMap: Navigate to function
  const navigateTo = useCallback((x: number, y: number, z?: number) => {
    if (controlsRef.current) {
      // Smoothly animate the OrbitControls target
      const controls = controlsRef.current;
      const startTarget = controls.target.clone();
      const endTarget = new THREE.Vector3(x, y, z ?? 0);
      const startTime = performance.now();
      const duration = 400;
      const epoch = ++flightEpochRef.current;

      const animate = () => {
        if (flightEpochRef.current !== epoch) return;
        const elapsed = performance.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3); // ease out cubic

        controls.target.lerpVectors(startTarget, endTarget, eased);
        controls.update();

        if (progress < 1) {
          requestAnimationFrame(animate);
        }
      };
      requestAnimationFrame(animate);
    }
  }, []);

  useEffect(() => {
    onNavigateToReady?.(navigateTo);
  }, [navigateTo, onNavigateToReady]);

  // Cluster interaction: explicit hover (from label) overrides derived hover (from node membership)
  const [explicitHoveredClusterId, setExplicitHoveredClusterId] = useState<
    string | null
  >(null);

  // Clear explicit hover when labels are hidden or cluster mode changes to avoid stuck state
  const previousClusterModeRef = useRef(clusterConfig.mode);
  useEffect(() => {
    const modeChanged = previousClusterModeRef.current !== clusterConfig.mode;
    previousClusterModeRef.current = clusterConfig.mode;

    if (!clusterConfig.showLabels || modeChanged) {
      setExplicitHoveredClusterId(null);
      return;
    }

    // Also clear if the hovered cluster no longer exists in the current cluster list
    setExplicitHoveredClusterId(current => {
      if (!current) return null;
      return clusters.some(c => c.id === current) ? current : null;
    });
  }, [clusters, clusterConfig.mode, clusterConfig.showLabels]);

  const handleClusterHover = useCallback((cluster: Cluster | null) => {
    setExplicitHoveredClusterId(cluster?.id ?? null);
  }, []);

  const navigateToCluster = useCallback(
    (cx: number, cy: number, cz: number, radius: number) => {
      if (!controlsRef.current) return;
      const controls = controlsRef.current;
      const startTarget = controls.target.clone();
      const endTarget = new THREE.Vector3(cx, cy, cz);
      const startCamPos = camera.position.clone();

      // Calculate desired distance: cluster fills ~60% of viewport
      const fovRad =
        ((camera as THREE.PerspectiveCamera).fov / 2) * (Math.PI / 180);
      const desiredDistance = Math.max(
        20,
        Math.min(500, (radius / Math.tan(fovRad)) * 1.5),
      );

      // Preserve current viewing direction
      const viewDir = startCamPos.clone().sub(startTarget).normalize();
      const endCamPos = endTarget
        .clone()
        .add(viewDir.multiplyScalar(desiredDistance));

      const startTime = performance.now();
      const duration = 600;
      const epoch = ++flightEpochRef.current;

      const animate = () => {
        if (flightEpochRef.current !== epoch) return;
        const elapsed = performance.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3); // ease out cubic

        controls.target.lerpVectors(startTarget, endTarget, eased);
        camera.position.lerpVectors(startCamPos, endCamPos, eased);
        controls.update();

        if (progress < 1) {
          requestAnimationFrame(animate);
        }
      };
      requestAnimationFrame(animate);
    },
    [camera],
  );

  // Navigate the camera to a node, resolved by id from the LIVE simulated
  // positions (layoutNodesRef) — the snapshot node objects App holds don't carry
  // the in-place x/y/z, so we must look up the current position here.
  //
  // Two modes, so we don't disrupt existing interactions:
  //  - frame=false (default): gentle re-target — pan the orbit center to the node
  //    and KEEP the current zoom (400ms). Used for direct graph clicks, keyboard
  //    nav, breadcrumb/inspector jumps — the pre-existing behavior.
  //  - frame=true: fly in AND frame — animate the orbit target and the camera
  //    distance (preserving view direction) so the node ends up centered and close
  //    (600ms). Used for clicking a search result, which should "travel to" a node
  //    that may be far off-screen. Distance floors closer than navigateToCluster.
  const navigateToNode = useCallback(
    (nodeId: string, frame = false) => {
      if (!controlsRef.current) return;
      const node = layoutNodesRef.current.find((n) => n.id === nodeId);
      if (!node) return;
      const controls = controlsRef.current;
      const startTarget = controls.target.clone();
      const startCamPos = camera.position.clone();
      const epoch = ++flightEpochRef.current;

      // Plain fly: ease the orbit target to a FIXED endpoint over 400ms. Used for
      // breadcrumb / inspector / linear-nav jumps to nodes already settled in the
      // graph, where the target isn't moving — no need to track it.
      if (!frame) {
        const endTarget = new THREE.Vector3(
          node.x ?? 0,
          node.y ?? 0,
          node.z ?? 0,
        );
        const startTime = performance.now();
        const duration = 400;
        const animate = () => {
          if (flightEpochRef.current !== epoch) return;
          const progress = Math.min(
            (performance.now() - startTime) / duration,
            1,
          );
          const eased = 1 - Math.pow(1 - progress, 3); // ease out cubic
          controls.target.lerpVectors(startTarget, endTarget, eased);
          controls.update();
          if (progress < 1) requestAnimationFrame(animate);
        };
        requestAnimationFrame(animate);
        return;
      }

      // Frame-fly: travel to AND frame the node, then KEEP following it until the
      // sim settles. Clicking a search result can inject a fresh off-graph node;
      // the append-settle then pulls it inward for ~1–2s AFTER a one-shot 600ms
      // fly would end — freezing the camera on empty space with the cluster shoved
      // into a corner (worse the farther the node seeds from origin). So instead of
      // capturing the endpoint once, we re-read the node's LIVE position each frame,
      // recompute the framed endpoint against it, and keep ticking past the ease
      // until isSimulating goes false (≈3s hard cap as a backstop only).
      const fovRad =
        ((camera as THREE.PerspectiveCamera).fov / 2) * (Math.PI / 180);
      const r = node.radius && node.radius > 0 ? node.radius : 2;
      // Frame the node + a little margin; much closer floor than the cluster path.
      const desiredDistance = Math.max(
        8,
        Math.min(120, (r / Math.tan(fovRad)) * 8),
      );
      // Approach direction is captured ONCE so the camera doesn't swing around the
      // moving target; only the distance-to-node endpoint tracks the live position.
      const viewOffset = startCamPos
        .clone()
        .sub(startTarget)
        .normalize()
        .multiplyScalar(desiredDistance);
      const liveTarget = new THREE.Vector3();
      const liveCamPos = new THREE.Vector3();

      const startTime = performance.now();
      const duration = 600;
      const settleCap = 3000; // backstop only; isSimulating is the real terminator

      const animate = () => {
        if (flightEpochRef.current !== epoch) return;
        const elapsed = performance.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3); // ease out cubic

        // Re-read the node each frame: the sim mutates positions, and on a
        // snapshot reset the node may vanish — bail cleanly if so.
        const live = layoutNodesRef.current.find((n) => n.id === nodeId);
        if (!live) return;
        liveTarget.set(live.x ?? 0, live.y ?? 0, live.z ?? 0);
        liveCamPos.copy(liveTarget).add(viewOffset);

        // Once the ease completes (eased === 1) these lerps land exactly on the
        // live endpoints, so the camera locks onto the node and follows its drift.
        controls.target.lerpVectors(startTarget, liveTarget, eased);
        camera.position.lerpVectors(startCamPos, liveCamPos, eased);
        controls.update();

        // Keep ticking while the ease is unfinished, OR while the sim is still
        // moving the node (under the cap). Stop once framed AND settled.
        if (progress < 1 || (simRef.current && elapsed < settleCap)) {
          requestAnimationFrame(animate);
        }
      };
      requestAnimationFrame(animate);
    },
    [camera],
  );

  useEffect(() => {
    onNavigateToNodeReady?.(navigateToNode);
  }, [navigateToNode, onNavigateToNodeReady]);

  const handleClusterClick = useCallback(
    (cluster: Cluster) => {
      navigateToCluster(
        cluster.centroid.x,
        cluster.centroid.y,
        cluster.centroid.z,
        cluster.radius,
      );
      onClusterSelect?.(cluster);
    },
    [navigateToCluster, onClusterSelect],
  );

  // Derive hovered cluster from currently-hovered node when label isn't directly hovered
  const derivedHoveredClusterId = useMemo(() => {
    if (!hoveredNode) return null;
    for (const cluster of clusters) {
      if (cluster.nodeIds.has(hoveredNode.id)) return cluster.id;
    }
    return null;
  }, [hoveredNode, clusters]);

  const hoveredClusterId = explicitHoveredClusterId ?? derivedHoveredClusterId;

  const groupRef = useRef<THREE.Group>(null);
  const clusterLabelsRef = useRef<THREE.Group>(null);
  const controlsRef = useRef<OrbitControlsImpl>(null);

  // MiniMap: Track camera state and update periodically
  const lastCameraUpdateRef = useRef(0);
  const lastCameraPosRef = useRef({ x: 0, y: 0, z: 320 });
  useFrame(() => {
    if (!onCameraStateChange) return;

    const now = performance.now();
    // Only update every 100ms to avoid excessive rerenders
    if (now - lastCameraUpdateRef.current < 100) return;

    // Get camera position (accounting for OrbitControls target)
    const target = controlsRef.current?.target ?? new THREE.Vector3(0, 0, 0);
    const pos = { x: target.x, y: target.y, z: camera.position.z };

    // Check if position changed significantly
    const lastPos = lastCameraPosRef.current;
    const dist = Math.sqrt(
      Math.pow(pos.x - lastPos.x, 2) +
        Math.pow(pos.y - lastPos.y, 2) +
        Math.pow(pos.z - lastPos.z, 2),
    );

    if (dist > 0.5) {
      lastCameraPosRef.current = pos;
      lastCameraUpdateRef.current = now;

      // Calculate zoom from camera distance
      const zoom = 150 / Math.max(camera.position.z, 10);

      onCameraStateChange({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        zoom,
      });
    }
  });

  // Hand controls: two-hand pinch world manipulation + single-hand lock/grab/pinch
  const {
    lock: handLock,
    deltas: grabDeltas,
    clearRequested,
    bimanualPinch,
    leftMetrics,
    rightMetrics,
  } = useHandLockAndGrab(gestureState, gestureControlEnabled);

  // A source that goes silent (phone app closed, webcam unplugged) leaves its
  // last hand behind, so a hand counts as tracked only while messages keep
  // coming. Each message is a new gestureState object: remember the one that
  // was left waiting too long.
  const HAND_SILENT_MS = 1000;
  const [silentGesture, setSilentGesture] = useState<GestureState | null>(null);
  useEffect(() => {
    if (!gestureControlEnabled || !gestureState.isTracking) return;
    const timeout = setTimeout(
      () => setSilentGesture(gestureState),
      HAND_SILENT_MS,
    );
    return () => clearTimeout(timeout);
  }, [gestureControlEnabled, gestureState]);
  const handTracked =
    gestureControlEnabled &&
    gestureState.isTracking &&
    gestureState !== silentGesture;

  // Clear selection when user holds open palm for ~0.5 seconds
  const clearWasRequestedRef = useRef(false);
  useEffect(() => {
    if (
      handTracked &&
      clearRequested &&
      !clearWasRequestedRef.current &&
      selectedNode
    ) {
      onNodeSelect(null);
    }
    clearWasRequestedRef.current = clearRequested;
  }, [handTracked, clearRequested, selectedNode, onNodeSelect]);

  // Notify parent of bimanual grab state for visual feedback (border glow)
  useEffect(() => {
    onBimanualGrabChange?.(handTracked && bimanualPinch);
  }, [handTracked, bimanualPinch, onBimanualGrabChange]);

  // Create node lookup for edges
  const nodeById = useMemo(
    () => new Map(layoutNodes.map((n) => [n.id, n])),
    [layoutNodes],
  );

  // The spotlight. For an opened recall it is that recall's results. For a
  // search, once the server has answered, it is exactly its results (a match
  // by meaning need not contain the words, and a memory that merely contains
  // them is not a result). Until then, and if the search fails, it is the
  // loaded memories whose text contains the term, narrowed by the list's type
  // pills.
  const searchLower = searchTerm.trim().toLowerCase();
  const matchingIds = useMemo(() => {
    if (spotlightIds) return spotlightIds;
    if (!searchLower) return new Set<string>();
    const typeGate = searchTypeFilter && searchTypeFilter.size > 0 ? searchTypeFilter : null;
    return new Set(
      layoutNodes
        .filter(
          (n) => matchesSearch(n, searchLower) && (!typeGate || typeGate.has(n.type)),
        )
        .map((n) => n.id),
    );
  }, [layoutNodes, searchLower, searchTypeFilter, spotlightIds]);

  // Spotlight is active only in the "results view": a search or an opened recall
  // has something to light, and NO node is selected. When a node is selected we
  // hand the scene over to selection-focus dimming instead (one clean switch, no
  // double-dim).
  // `searchDimHold` keeps the dim with nothing to light (see the prop).
  const spotlightActive =
    !selectedNode && (matchingIds.size > 0 || (searchDimHold && !!searchLower));

  // Performance mode renders on demand, and the spotlight is read inside the
  // frame loop: nothing else would redraw the scene when it changes.
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => invalidate(), [matchingIds, spotlightActive, invalidate]);

  // Get node IDs connected by a shown link when a node is selected
  const connectedIds = useMemo(() => {
    if (!selectedNode) return new Set<string>();
    const ids = new Set<string>([selectedNode.id]);
    edges.forEach((e) => {
      if (!isRelationVisible(e.type, relationshipVisibility)) return;
      if (e.source === selectedNode.id) ids.add(e.target);
      if (e.target === selectedNode.id) ids.add(e.source);
    });
    return ids;
  }, [selectedNode, edges, relationshipVisibility]);

  // Get selected node from layout (with current position)
  const selectedLayoutNode = useMemo(() => {
    if (!selectedNode) return null;
    return layoutNodes.find((n) => n.id === selectedNode.id) ?? null;
  }, [selectedNode, layoutNodes]);

  // Time travel hides a memory by drawing it at size 0. It can still be the
  // selected one, but it gets no ring or label, and a hand cannot pick it.
  const isShown = (id: string) =>
    !timeTravelActive || (timeTravelVisibleNodes?.has(id) ?? true);

  // The selection and frontier rings sit around the node as it is drawn, so
  // they scale with it (see importanceSizeFactor).
  const selectedSizeFactor = selectedLayoutNode
    ? importanceSizeFactor(
        relativeImportance(selectedLayoutNode.importance, importanceScale),
      )
    : 1;

  // Get hovered node from layout (for hand-tracking pre-select highlight)
  const hoveredLayoutNode = useMemo(() => {
    if (!hoveredNode) return null;
    return layoutNodes.find((n) => n.id === hoveredNode.id) ?? null;
  }, [hoveredNode, layoutNodes]);

  // The only writer of the page cursor. Nodes and cluster labels overlap on
  // screen, so neither may reset it on its own "out": derive it from both.
  const pointerOnTarget =
    hoveredLayoutNode !== null || explicitHoveredClusterId !== null;
  useEffect(() => {
    document.body.style.cursor = pointerOnTarget ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [pointerOnTarget]);

  // Track pinch strength for visual feedback (updated in useFrame)
  const [pinchStrength, setPinchStrength] = useState(0);
  const pinchStrengthRef = useRef(0);

  // Track world position at grab start for displacement-based movement
  const grabStartPosRef = useRef({ x: 0, y: 0, z: 0 });
  const grabPrevTargetRef = useRef(new THREE.Vector3());
  const grabVelocityRef = useRef(new THREE.Vector3());
  const wasGrabbingRef = useRef(false);
  const inertiaActiveRef = useRef(false);

  // Bimanual navigation: two-hand pinch to pan/zoom/rotate the cloud
  const wasBimanualRef = useRef(false);
  const bimanualAnchorRef = useRef<{
    distance: number;
    angle: number;
    center: { x: number; y: number };
    worldPos: { x: number; y: number; z: number };
    worldRotZ: number;
  } | null>(null);

  // Direct pinch selection ("pick the berry")
  // Position pinchPoint over a node on screen, pinch to select
  const PINCH_SELECT_RADIUS = 50; // pixels - fixed radius for selection
  const handHoverIdRef = useRef<string | null>(null);
  const pinchWasActiveRef = useRef(false); // for edge detection
  const lastClickMsRef = useRef(0);

  // The frame loop below stops pointing when the hand is no longer tracked, and
  // while two hands move the graph, so let go of the hand's hover here. While the
  // ref is set the pointer does not hover, and a stale one would leave the mouse
  // dead.
  const handPoints = handTracked && !bimanualPinch;
  useEffect(() => {
    if (handPoints || handHoverIdRef.current === null) return;
    handHoverIdRef.current = null;
    onNodeHover(null);
  }, [handPoints, onNodeHover]);

  // Temp objects for grab calculations
  const tmpTarget = useMemo(() => new THREE.Vector3(), []);
  const tmpInstVel = useMemo(() => new THREE.Vector3(), []);

  // Hand controls (grab inertia + point/pinch selection)
  useFrame((_, dt) => {
    if (!handTracked || !groupRef.current) return;

    const group = groupRef.current;
    const isLocked = handLock.mode === "locked";
    const isGrabbing = isLocked && handLock.grabbed;

    // --- Bimanual pinch: two-point transform (pan/zoom/rotate) ---
    if (bimanualPinch && leftMetrics && rightMetrics) {
      const PAN_SPEED = 350; // world units per normalized screen unit
      const ZOOM_SPEED = 320; // world units per ln(distance ratio)
      const ROTATE_SPEED = 1.0; // radians per radian of pinch-line rotation

      const left = leftMetrics.pinchPoint;
      const right = rightMetrics.pinchPoint;

      const center = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
      const dx = right.x - left.x;
      const dyUp = -(right.y - left.y); // flip Y so "up" is positive for angles
      const distance = Math.sqrt(dx * dx + dyUp * dyUp);

      const canonicalSegmentAngle = (angle: number) => {
        // Treat the segment as undirected: wrap to [-pi/2, pi/2) so swapping endpoints doesn't jump by pi.
        let a = angle;
        while (a >= Math.PI / 2) a -= Math.PI;
        while (a < -Math.PI / 2) a += Math.PI;
        return a;
      };

      const normalizeDeltaPi = (delta: number) => {
        // Normalize to [-pi/2, pi/2] to match canonical segment angle range.
        let d = delta;
        while (d > Math.PI / 2) d -= Math.PI;
        while (d < -Math.PI / 2) d += Math.PI;
        return d;
      };

      const angle = canonicalSegmentAngle(Math.atan2(dyUp, dx));

      if (!wasBimanualRef.current) {
        bimanualAnchorRef.current = {
          distance: Math.max(1e-4, distance),
          angle,
          center,
          worldPos: {
            x: group.position.x,
            y: group.position.y,
            z: group.position.z,
          },
          worldRotZ: group.rotation.z,
        };
      }

      const anchor = bimanualAnchorRef.current;
      if (anchor) {
        const safeDt = Math.max(1e-4, dt);
        const follow = 1 - Math.exp(-18 * safeDt);

        const panDx = center.x - anchor.center.x;
        const panDy = center.y - anchor.center.y;
        const rotationDelta = normalizeDeltaPi(angle - anchor.angle);

        // Standard pinch zoom uses a distance ratio. log() makes it symmetric for in/out.
        const distRatio =
          Math.max(1e-4, distance) / Math.max(1e-4, anchor.distance);
        const zoomDelta = Math.log(distRatio);

        const targetX = anchor.worldPos.x + panDx * PAN_SPEED;
        const targetY = anchor.worldPos.y - panDy * PAN_SPEED;
        const targetZ = anchor.worldPos.z + zoomDelta * ZOOM_SPEED;
        const targetRotZ = anchor.worldRotZ + rotationDelta * ROTATE_SPEED;

        group.position.x = THREE.MathUtils.lerp(
          group.position.x,
          targetX,
          follow,
        );
        group.position.y = THREE.MathUtils.lerp(
          group.position.y,
          targetY,
          follow,
        );
        group.position.z = THREE.MathUtils.lerp(
          group.position.z,
          targetZ,
          follow,
        );
        group.rotation.z = THREE.MathUtils.lerp(
          group.rotation.z,
          targetRotZ,
          follow,
        );
      }

      wasBimanualRef.current = true;
      wasGrabbingRef.current = false;
      return;
    } else {
      wasBimanualRef.current = false;
      bimanualAnchorRef.current = null;
    }

    // --- Grab: follow target with damping + inertial coast on release ---
    if (isGrabbing) {
      // On first frame of grab, capture current world position. The deltas count
      // from where the hand closed, which is earlier when a reset starts it over.
      if (grabDeltas.grabStart || !wasGrabbingRef.current) {
        grabStartPosRef.current = {
          x: group.position.x - grabDeltas.panX,
          y: group.position.y - grabDeltas.panY,
          z: group.position.z - grabDeltas.panZ,
        };
        grabPrevTargetRef.current.set(
          group.position.x,
          group.position.y,
          group.position.z,
        );
        grabVelocityRef.current.set(0, 0, 0);
        inertiaActiveRef.current = false;
      }

      // Target position relative to grab start
      const startPos = grabStartPosRef.current;
      tmpTarget.set(
        startPos.x + grabDeltas.panX,
        startPos.y + grabDeltas.panY,
        startPos.z + grabDeltas.panZ,
      );

      // Estimate target velocity (used for inertial release)
      const safeDt = Math.max(1e-4, dt);
      tmpInstVel
        .copy(tmpTarget)
        .sub(grabPrevTargetRef.current)
        .multiplyScalar(1 / safeDt);
      grabVelocityRef.current.lerp(tmpInstVel, 0.35);
      grabPrevTargetRef.current.copy(tmpTarget);

      // Follow target with a critically-damped feel (reduces jitter while still feeling 1:1)
      const follow = 1 - Math.exp(-28 * safeDt);
      group.position.lerp(tmpTarget, follow);
    } else {
      // Released: coast briefly with exponential decay (iOS-style momentum)
      if (wasGrabbingRef.current) inertiaActiveRef.current = true;

      if (inertiaActiveRef.current) {
        const safeDt = Math.max(1e-4, dt);
        group.position.x += grabVelocityRef.current.x * safeDt;
        group.position.y += grabVelocityRef.current.y * safeDt;
        group.position.z += grabVelocityRef.current.z * safeDt;

        const decay = Math.exp(-6.5 * safeDt);
        grabVelocityRef.current.multiplyScalar(decay);

        if (grabVelocityRef.current.lengthSq() < 1) {
          grabVelocityRef.current.set(0, 0, 0);
          inertiaActiveRef.current = false;
        }
      }
    }
    wasGrabbingRef.current = isGrabbing;

    // --- Direct pinch selection ("pick the berry") ---
    // Only active when locked and not grabbing
    const pinchActive = isLocked && !isGrabbing;

    // Update pinch strength for visual feedback
    const currentPinchStrength = isLocked ? handLock.metrics.pinch : 0;
    if (Math.abs(currentPinchStrength - pinchStrengthRef.current) > 0.02) {
      pinchStrengthRef.current = currentPinchStrength;
      setPinchStrength(currentPinchStrength);
    }

    if (!pinchActive) {
      // Clear hover when not in selection mode
      if (handHoverIdRef.current !== null) {
        onNodeHover(null);
        handHoverIdRef.current = null;
      }
      pinchWasActiveRef.current = false;
      // Reset pinch strength when not active
      if (pinchStrengthRef.current > 0.01) {
        pinchStrengthRef.current = 0;
        setPinchStrength(0);
      }
      return;
    }

    // Use the locked hand's pinch point when available, otherwise prefer right then left.
    const pinchPoint =
      handLock.mode === "locked"
        ? handLock.metrics.pinchPoint
        : (rightMetrics?.pinchPoint ?? leftMetrics?.pinchPoint ?? null);
    if (!pinchPoint) {
      if (handHoverIdRef.current !== null) {
        onNodeHover(null);
        handHoverIdRef.current = null;
      }
      return;
    }

    // Get canvas size for screen-space calculations
    const canvas = document.querySelector("canvas");
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    // Convert pinchPoint (0-1 normalized) to screen pixels
    const pinchScreenX = pinchPoint.x * rect.width;
    const pinchScreenY = pinchPoint.y * rect.height;

    // Find nearest node to pinchPoint in screen space
    let nearestNode: SimulationNode | null = null;
    let nearestDist = Infinity;

    const ap = animPositions.current;
    for (let ni = 0; ni < layoutNodes.length; ni++) {
      const n = layoutNodes[ni];
      if (!isShown(n.id)) continue;
      const px = ap.length > ni * 3 ? ap[ni * 3] : (n.x ?? 0);
      const py = ap.length > ni * 3 + 1 ? ap[ni * 3 + 1] : (n.y ?? 0);
      const pz = ap.length > ni * 3 + 2 ? ap[ni * 3 + 2] : (n.z ?? 0);
      const worldPos = new THREE.Vector3(px, py, pz);
      group.localToWorld(worldPos);

      // Project to screen coordinates
      const projected = worldPos.project(camera);
      const screenX = ((projected.x + 1) / 2) * rect.width;
      const screenY = ((-projected.y + 1) / 2) * rect.height;

      // Calculate distance to pinch point
      const dx = screenX - pinchScreenX;
      const dy = screenY - pinchScreenY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      // Check if within selection radius and closer than current best
      if (dist < PINCH_SELECT_RADIUS && dist < nearestDist) {
        nearestDist = dist;
        nearestNode = n;
      }
    }

    // Update hover state based on nearest node
    if (nearestNode) {
      if (handHoverIdRef.current !== nearestNode.id) {
        onNodeHover(nearestNode);
        handHoverIdRef.current = nearestNode.id;
      }
    } else if (handHoverIdRef.current !== null) {
      onNodeHover(null);
      handHoverIdRef.current = null;
    }

    // Get pinch activation state (with hysteresis from useHandLockAndGrab)
    const pinchActivated =
      handLock.mode === "locked" && handLock.pinchActivated;

    // Pinch selection (edge triggered: select on rising edge of pinchActivated)
    if (pinchActivated && !pinchWasActiveRef.current && nearestNode) {
      const nowMs = performance.now();
      // Debounce to prevent rapid double-selects
      if (nowMs - lastClickMsRef.current > 250) {
        lastClickMsRef.current = nowMs;
        onNodeSelect(nearestNode);
      }
    }
    pinchWasActiveRef.current = pinchActivated;
  });

  return (
    <>
      {/* Ambient lighting */}
      <ambientLight intensity={0.6} />
      <pointLight position={[100, 100, 100]} intensity={0.6} />
      <pointLight
        position={[-100, -100, -100]}
        intensity={0.3}
        color="#8B5CF6"
      />

      {/* Camera controls */}
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.05}
        minDistance={20}
        maxDistance={2500}
      />

      {/* Deep-space backdrop — world-space (outside the graph group) so it
          parallaxes as the camera orbits instead of riding the graph's rotation.
          Gated with the other postprocessing flourishes. */}
      {!performanceMode && (
        <Stars
          radius={900}
          depth={150}
          count={6000}
          factor={5}
          saturation={0}
          fade
          speed={0.4}
        />
      )}

      {/* Graph content */}
      <group ref={groupRef}>
        {/* Batched edges - single draw call for all edges */}
        {/* Cluster boundaries (rendered behind edges) */}
        <ClusterBoundaries
          clusters={displayClusters}
          // The nebulas are ADDITIVE point clouds — thousands of stacked dots
          // re-accumulate to full glow at any nonzero opacity, drowning the
          // search spotlight. Hide them while results own the scene (the
          // component animates its own fade via targetOpacity).
          visible={clusterConfig.showBoundaries && !spotlightActive}
          opacity={0.2}
          hoveredClusterId={hoveredClusterId}
        />
        <ClusterLabels
          groupRef={clusterLabelsRef}
          clusters={displayClusters}
          visible={clusterConfig.mode !== "none" && clusterConfig.showLabels}
          hoveredClusterId={hoveredClusterId}
          pointedClusterId={explicitHoveredClusterId}
        />

        {/* Batched edges - single draw call for all edges */}
        <BatchedEdges
          edges={edges}
          nodeById={nodeById}
          animatedPositions={animPositions}
          nodeIdToIdx={nodeIdToIdx}
          selectedNode={selectedNode}
          relationshipVisibility={relationshipVisibility}
          linkOpacity={displayConfig.linkOpacity}
          focusStates={focusStates}
          pathEdgeKeys={pathEdgeKeys}
          timeTravelActive={timeTravelActive}
          timeTravelVisibleNodes={timeTravelVisibleNodes}
          tagFilteredNodeIds={tagFilteredNodeIds}
          hasTagFilter={hasTagFilter}
          searchMatchingIds={matchingIds}
          spotlightActive={spotlightActive}
        />

        {/* Activity pulses — travelling dots for ripples, paths and live events */}
        <ActivityPulses
          nodes={layoutNodes}
          animatedPositions={animPositions}
          nodeIdToIdx={nodeIdToIdx}
          drawnPairs={drawnPairs}
        />

        {/* Instanced nodes - single draw call for all nodes */}
        <InstancedNodes
          nodes={layoutNodes}
          animatedPositions={animPositions}
          selectedNode={selectedNode}
          hoveredNode={hoveredNode}
          matchingIds={matchingIds}
          spotlightActive={spotlightActive}
          connectedIds={connectedIds}
          onNodeSelect={onNodeSelect}
          onNodeHover={onNodeHover}
          clusterLabelsRef={clusterLabelsRef}
          onClusterHover={handleClusterHover}
          onClusterClick={handleClusterClick}
          handHoverIdRef={handHoverIdRef}
          nodeSizeScale={displayConfig.nodeSizeScale}
          focusStates={focusStates}
          newNodeIds={newNodeIds}
          importanceScale={importanceScale}
          pathNodeIds={pathNodeIds}
          pathSourceId={pathSourceId}
          pathTargetId={pathTargetId}
          timeTravelActive={timeTravelActive}
          timeTravelVisibleNodes={timeTravelVisibleNodes}
          tagFilteredNodeIds={tagFilteredNodeIds}
          hasTagFilter={hasTagFilter}
        />

        {/* Selection highlight - glowing ring around selected node */}
        {selectedLayoutNode && isShown(selectedLayoutNode.id) && (
          <SelectionHighlight
            node={selectedLayoutNode}
            innerRadius={
              selectedLayoutNode.radius * selectedSizeFactor * displayConfig.nodeSizeScale * 1.3
            }
            outerRadius={
              selectedLayoutNode.radius * selectedSizeFactor * displayConfig.nodeSizeScale * 1.8
            }
            animatedPositions={animPositions}
            nodeIdToIdx={nodeIdToIdx}
          />
        )}

        {/* Expansion frontier — dashed "+N more" ring when the selected node
            still has unloaded neighbors (sits outside the selection ring). */}
        {selectedLayoutNode && isShown(selectedLayoutNode.id) && frontierCount > 0 && (
          <ExpansionFrontierRing
            node={selectedLayoutNode}
            count={frontierCount}
            radius={
              selectedLayoutNode.radius * selectedSizeFactor * displayConfig.nodeSizeScale * 2.4
            }
            animatedPositions={animPositions}
            nodeIdToIdx={nodeIdToIdx}
          />
        )}

        {/* Pinch pre-select highlight - tightening ring for "pick the berry" selection */}
        {handPoints && (
          <PinchPreSelectHighlight
            node={
              hoveredLayoutNode && isShown(hoveredLayoutNode.id)
                ? hoveredLayoutNode
                : null
            }
            pinchStrength={pinchStrength}
            importanceScale={importanceScale}
          />
        )}

        {/* LOD Labels - only for selected/hovered/nearby nodes */}
        {displayConfig.showLabels && (
          <LODLabels
            nodes={layoutNodes}
            selectedNode={selectedNode}
            hoveredNode={hoveredNode}
            labelFadeDistance={displayConfig.labelFadeDistance}
            matchingIds={matchingIds}
            recallOpen={recallOpen && spotlightActive}
            isShown={isShown}
            animatedPositions={animPositions}
            nodeIdToIdx={nodeIdToIdx}
          />
        )}
        {displayConfig.showLabels && (
          // Its font may still be loading. The scene does not wait for it.
          <Suspense fallback={null}>
            <RecallTitles
              nodes={layoutNodes}
              pinnedIds={recallOpen && spotlightActive ? matchingIds : null}
              labelledIds={[selectedNode?.id, hoveredNode?.id]}
              isShown={isShown}
              radiusOf={(node) =>
                node.radius *
                importanceSizeFactor(relativeImportance(node.importance, importanceScale)) *
                displayConfig.nodeSizeScale
              }
              animatedPositions={animPositions}
              nodeIdToIdx={nodeIdToIdx}
            />
          </Suspense>
        )}
      </group>

      {/* Post-processing effects - conditional based on performance mode */}
      {!performanceMode && (
        <EffectComposer>
          <Bloom
            luminanceThreshold={0.3}
            luminanceSmoothing={0.9}
            intensity={1.0}
            radius={0.8}
          />
          <Vignette eskil={false} offset={0.1} darkness={0.8} />
        </EffectComposer>
      )}
    </>
  );
}

/**
 * Batched edge rendering using LineSegments
 * All edges rendered in a single draw call with relationship-based styling
 */
interface BatchedEdgesProps {
  edges: GraphEdge[];
  nodeById: Map<string, SimulationNode>;
  animatedPositions: React.MutableRefObject<Float32Array>;
  nodeIdToIdx: Map<string, number>;
  selectedNode: GraphNode | null;
  relationshipVisibility: RelationshipVisibility;
  linkOpacity: number;
  focusStates: Map<string, NodeFocusState>;
  pathEdgeKeys?: Set<string>;
  timeTravelActive?: boolean;
  timeTravelVisibleNodes?: Set<string>;
  tagFilteredNodeIds?: Set<string>;
  hasTagFilter?: boolean;
  searchMatchingIds?: Set<string>;
  // The search spotlight owns the scene (results view). Off while a memory is
  // selected: the selection's own dimming must not be applied on top of it.
  spotlightActive?: boolean;
}

/** An edge that is on screen. Its place in the list is its slot in the buffers. */
interface DrawnEdge {
  srcIdx: number;
  tgtIdx: number;
  edge: GraphEdge;
}

interface LitLink {
  slot: number;
  source: string;
  target: string;
  rgb: [number, number, number];
}

/**
 * The links between memories of a live recall, lit while the rest of the scene
 * steps back. They glow in place, with nothing travelling along them: they say
 * that two of the results are linked, not that the recall went that way.
 *
 * Positions are copied from the edge buffer, so a lit link is always a drawn one
 * (toggles, time travel and the tag filter included) and lies on its curve.
 */
function useLitLinks() {
  const { geometry, material } = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const size = MAX_LIT_LINKS * EDGE_VERTS * 3;
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(size), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(size), 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return { geometry: geo, material: mat };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  // Which links each recall lights. Looked up again only when its memories or
  // the drawn edges change, not per frame. Weak, so a recall that is over takes
  // its links with it however long the next ones keep coming.
  const found = useRef(new WeakMap<Backdrop, { litAt: Backdrop["litAt"]; links: LitLink[] }>());
  const foundIn = useRef<DrawnEdge[] | null>(null);

  const update = useCallback(
    (drawn: DrawnEdge[], edgePositions: Float32Array, linkOpacity: number) => {
      const { backdrops } = activity;
      if (backdrops.length === 0 || linkOpacity <= 0) {
        if (geometry.drawRange.count !== 0) geometry.setDrawRange(0, 0);
        return;
      }
      if (foundIn.current !== drawn) {
        foundIn.current = drawn;
        found.current = new WeakMap();
      }
      const now = performance.now();
      const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
      const colorAttr = geometry.getAttribute("color") as THREE.BufferAttribute;
      const pos = posAttr.array as Float32Array;
      const col = colorAttr.array as Float32Array;
      const block = EDGE_VERTS * 3;
      let n = 0;
      for (const backdrop of backdrops) {
        let entry = found.current.get(backdrop);
        if (!entry || entry.litAt !== backdrop.litAt) {
          entry = { litAt: backdrop.litAt, links: linksBetween(backdrop.litAt, drawn) };
          found.current.set(backdrop, entry);
        }
        for (const link of entry.links) {
          if (n >= MAX_LIT_LINKS) break;
          // Lit once both of its ends are.
          const level =
            linkOpacity *
            Math.min(
              activity.litIn(backdrop, link.source, now),
              activity.litIn(backdrop, link.target, now),
            );
          if (level <= 0) continue;
          const from = link.slot * block;
          pos.set(edgePositions.subarray(from, from + block), n * block);
          for (let v = 0; v < EDGE_VERTS; v++) {
            col[n * block + v * 3] = link.rgb[0] * level;
            col[n * block + v * 3 + 1] = link.rgb[1] * level;
            col[n * block + v * 3 + 2] = link.rgb[2] * level;
          }
          n++;
        }
      }
      if (n > 0) {
        for (const attr of [posAttr, colorAttr]) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, n * block);
          attr.needsUpdate = true;
        }
      }
      geometry.setDrawRange(0, n * EDGE_VERTS);
    },
    [geometry],
  );

  return { geometry, material, update };
}

/** One link per pair: two memories can be joined by several, on the same curve. */
function linksBetween(ids: ReadonlyMap<string, number>, drawn: DrawnEdge[]): LitLink[] {
  const best = new Map<string, { weight: number; slot: number }>();
  drawn.forEach(({ edge }, slot) => {
    if (edge.source === edge.target || !ids.has(edge.source) || !ids.has(edge.target)) return;
    const key =
      edge.source < edge.target
        ? edgePairKey(edge.source, edge.target)
        : edgePairKey(edge.target, edge.source);
    const weight = getEdgeStyle(edge.type).opacity * (0.5 + (edge.strength ?? 0.5));
    const known = best.get(key);
    if (!known || weight > known.weight) best.set(key, { weight, slot });
  });
  const white = new THREE.Color(1, 1, 1);
  return Array.from(best.values(), ({ slot }) => {
    const { edge } = drawn[slot];
    const color = new THREE.Color(getEdgeStyle(edge.type).color)
      .lerp(white, LIT_LINK_WHITEN)
      .multiplyScalar(LIT_LINK_GLOW);
    return {
      slot,
      source: edge.source,
      target: edge.target,
      rgb: [color.r, color.g, color.b],
    };
  });
}

function BatchedEdges({
  edges,
  nodeById,
  animatedPositions,
  nodeIdToIdx,
  selectedNode,
  relationshipVisibility,
  linkOpacity,
  focusStates,
  pathEdgeKeys,
  timeTravelActive = false,
  timeTravelVisibleNodes,
  tagFilteredNodeIds,
  hasTagFilter = false,
  searchMatchingIds,
  spotlightActive = false,
}: BatchedEdgesProps) {
  const lineRef = useRef<THREE.LineSegments>(null);
  const litLinks = useLitLinks();

  // Max possible edges (stable across selection changes)
  const maxEdges = edges.length;

  // Ensure buffers are sized before color writes in the useMemo below.
  // EDGE_VERTS vertices per edge (each curved into EDGE_SEGMENTS sub-segments),
  // 3 floats each.
  const posBufferRef = useRef(new Float32Array(0));
  const colorBufferRef = useRef(new Float32Array(0));
  const neededEdgeBufferSize = maxEdges * EDGE_VERTS * 3;
  if (
    posBufferRef.current.length !== neededEdgeBufferSize ||
    colorBufferRef.current.length !== neededEdgeBufferSize
  ) {
    posBufferRef.current = new Float32Array(neededEdgeBufferSize);
    colorBufferRef.current = new Float32Array(neededEdgeBufferSize);
  }

  // Compute visible edges, their colors, and source/target node indices
  const { edgeIndices, visibleCount } = useMemo(() => {
    const edgeIndices: DrawnEdge[] = [];
    const colorBuf = colorBufferRef.current;
    let visibleCount = 0;

    edges.forEach((edge) => {
      if (!isRelationVisible(edge.type, relationshipVisibility)) return;

      const sourceNode = nodeById.get(edge.source);
      const targetNode = nodeById.get(edge.target);
      if (!sourceNode || !targetNode) return;

      const srcIdx = nodeIdToIdx.get(edge.source);
      const tgtIdx = nodeIdToIdx.get(edge.target);
      if (srcIdx === undefined || tgtIdx === undefined) return;

      if (timeTravelActive && timeTravelVisibleNodes) {
        if (
          !timeTravelVisibleNodes.has(edge.source) ||
          !timeTravelVisibleNodes.has(edge.target)
        )
          return;
      }

      if (hasTagFilter && tagFilteredNodeIds) {
        if (
          !tagFilteredNodeIds.has(edge.source) &&
          !tagFilteredNodeIds.has(edge.target)
        )
          return;
      }

      const slotIdx = visibleCount;
      visibleCount++;
      edgeIndices.push({ srcIdx, tgtIdx, edge });

      const edgeKey1 = `${edge.source}-${edge.target}`;
      const edgeKey2 = `${edge.target}-${edge.source}`;
      const isInPath =
        pathEdgeKeys?.has(edgeKey1) || pathEdgeKeys?.has(edgeKey2);
      const hasActivePath = pathEdgeKeys && pathEdgeKeys.size > 0;

      const isHighlighted =
        selectedNode &&
        (edge.source === selectedNode.id || edge.target === selectedNode.id);

      const isDimmed = hasActivePath && !isInPath;

      const style = getEdgeStyle(edge.type);

      const color = isInPath
        ? new THREE.Color(TRACE_PATH)
        : new THREE.Color(style.color);

      const sourceFocus = focusStates.get(edge.source)?.opacity ?? 1;
      const targetFocus = focusStates.get(edge.target)?.opacity ?? 1;
      const focusOpacity = Math.min(sourceFocus, targetFocus);

      const isSearchRelevant =
        spotlightActive &&
        searchMatchingIds &&
        searchMatchingIds.has(edge.source) &&
        searchMatchingIds.has(edge.target);

      // Relationship strength modulates brightness: strong links glow, weak links
      // recede into the web. Special states (path/highlight/search) override it.
      const strength = typeof edge.strength === "number" ? edge.strength : 0.5;
      const strengthBoost = 0.45 + 0.9 * Math.max(0, Math.min(1, strength));

      let alpha = style.opacity * linkOpacity * focusOpacity * strengthBoost;
      if (isInPath) {
        alpha = 1.0;
      } else if (isDimmed) {
        alpha *= 0.25;
      } else if (isHighlighted) {
        // Every authored type has an opacity of 0.6 or more and gets the full 0.9.
        // SIMILAR_TO sits lower because it is drawn twice: at 0.9 the pair would
        // outshine a selected RELATES_TO at the default link opacity.
        alpha = 0.9 * Math.min(1, style.opacity / 0.6);
      } else if (isSearchRelevant) {
        alpha = Math.min(1, alpha * 2.0);
      } else if (spotlightActive) {
        // Results view: the ~7k-edge web recedes with the non-matching nodes
        // so the spotlighted matches own the scene.
        alpha *= 0.3;
      }

      const r = color.r * alpha;
      const g = color.g * alpha;
      const b = color.b * alpha;
      // Same color across every vertex of this edge's tessellated arc.
      const off = slotIdx * EDGE_VERTS * 3;
      for (let v = 0; v < EDGE_VERTS; v++) {
        colorBuf[off + v * 3] = r;
        colorBuf[off + v * 3 + 1] = g;
        colorBuf[off + v * 3 + 2] = b;
      }
    });

    return { edgeIndices, visibleCount };
  }, [
    edges,
    nodeById,
    nodeIdToIdx,
    selectedNode,
    relationshipVisibility,
    linkOpacity,
    focusStates,
    pathEdgeKeys,
    timeTravelActive,
    timeTravelVisibleNodes,
    tagFilteredNodeIds,
    hasTagFilter,
    searchMatchingIds,
    spotlightActive,
  ]);

  // Set up geometry once with max-sized buffers, use setDrawRange for visibility
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!lineRef.current || maxEdges === 0) return;
    const geometry = lineRef.current.geometry;
    if (
      !initializedRef.current ||
      geometry.getAttribute("position")?.count !== maxEdges * EDGE_VERTS
    ) {
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(posBufferRef.current, 3),
      );
      geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(colorBufferRef.current, 3),
      );
      initializedRef.current = true;
    }
  }, [maxEdges]);

  // Colors are written in the useMemo above, only when its deps change — not per
  // frame. Flag the color attribute for a single GPU re-upload on that recompute.
  // `edgeIndices` is a fresh array on every color rewrite, so its identity change
  // is exactly the "colors changed" signal.
  useEffect(() => {
    const colorAttr = lineRef.current?.geometry.getAttribute("color") as
      | THREE.BufferAttribute
      | undefined;
    if (colorAttr) colorAttr.needsUpdate = true;
  }, [edgeIndices]);

  // Scratch arc points (EDGE_SEGMENTS+1 points × 3 floats), reused per edge so
  // the per-frame curve sampling allocates nothing.
  const arcPtsRef = useRef(new Float32Array((EDGE_SEGMENTS + 1) * 3));
  const ctrlRef = useRef(new Float32Array(3));

  // Update edge positions and colors from animated positions each frame. Each
  // edge is sampled as a quadratic bezier (source → outward control → target)
  // and emitted as EDGE_SEGMENTS lineSegments pairs.
  useFrame(() => {
    if (!lineRef.current) return;
    const ap = animatedPositions.current;
    if (visibleCount === 0 || ap.length === 0) {
      lineRef.current.geometry.setDrawRange(0, 0);
      lineRef.current.geometry.computeBoundingSphere();
      litLinks.update(edgeIndices, posBufferRef.current, 0);
      return;
    }

    // A live recall: the web steps back with the memories. The material's color
    // multiplies the vertex colors, so this costs no upload. Not on top of the
    // spotlight's own dimming, which has already done it.
    const receded = spotlightActive ? 0 : activity.recede(performance.now());
    (lineRef.current.material as THREE.LineBasicMaterial).color.setScalar(
      1 - (1 - BACKDROP_EDGE_LIGHT) * receded,
    );

    const posBuf = posBufferRef.current;
    const arc = arcPtsRef.current;
    const ctrl = ctrlRef.current;
    for (let i = 0; i < edgeIndices.length; i++) {
      const { srcIdx, tgtIdx } = edgeIndices[i];
      const off = i * EDGE_VERTS * 3;

      if (srcIdx * 3 + 2 >= ap.length || tgtIdx * 3 + 2 >= ap.length) {
        // Degenerate edge → collapse to a zero-length block (renders nothing).
        for (let k = 0; k < EDGE_VERTS * 3; k++) posBuf[off + k] = 0;
        continue;
      }

      const sx = ap[srcIdx * 3];
      const sy = ap[srcIdx * 3 + 1];
      const sz = ap[srcIdx * 3 + 2];
      const tx = ap[tgtIdx * 3];
      const ty = ap[tgtIdx * 3 + 1];
      const tz = ap[tgtIdx * 3 + 2];

      // Control point of this edge's arc — shared with ActivityPulses so a
      // pulse always rides the curve that is actually drawn.
      edgeControlPoint(sx, sy, sz, tx, ty, tz, ctrl);
      const cx = ctrl[0];
      const cy = ctrl[1];
      const cz = ctrl[2];

      // Sample the bezier at EDGE_SEGMENTS+1 points.
      for (let p = 0; p <= EDGE_SEGMENTS; p++) {
        const t = p / EDGE_SEGMENTS;
        const u = 1 - t;
        const w0 = u * u;
        const w1 = 2 * u * t;
        const w2 = t * t;
        arc[p * 3] = w0 * sx + w1 * cx + w2 * tx;
        arc[p * 3 + 1] = w0 * sy + w1 * cy + w2 * ty;
        arc[p * 3 + 2] = w0 * sz + w1 * cz + w2 * tz;
      }

      // Emit consecutive points as lineSegments pairs: (P0,P1),(P1,P2),…
      let w = off;
      for (let s = 0; s < EDGE_SEGMENTS; s++) {
        const a = s * 3;
        const b = (s + 1) * 3;
        posBuf[w++] = arc[a];
        posBuf[w++] = arc[a + 1];
        posBuf[w++] = arc[a + 2];
        posBuf[w++] = arc[b];
        posBuf[w++] = arc[b + 1];
        posBuf[w++] = arc[b + 2];
      }
    }

    const geometry = lineRef.current.geometry;
    const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
    // Positions are rewritten every frame (curve sampling) → flag them dirty here.
    // Colors are NOT — they're written only in the useMemo above, so their GPU
    // upload is flagged in a separate effect keyed on that recompute. Flagging the
    // color attribute every frame forced a full re-upload of the (unchanged,
    // 6x-larger curved-edge) color buffer every frame.
    if (posAttr) {
      posAttr.needsUpdate = true;
    }
    geometry.setDrawRange(0, visibleCount * EDGE_VERTS);
    geometry.computeBoundingSphere();
    litLinks.update(edgeIndices, posBuf, spotlightActive ? 0 : linkOpacity);
  });

  if (maxEdges === 0) return null;

  return (
    <>
      <lineSegments ref={lineRef}>
        <bufferGeometry />
        <lineBasicMaterial
          vertexColors
          transparent
          opacity={linkOpacity}
        />
      </lineSegments>
      <lineSegments
        geometry={litLinks.geometry}
        material={litLinks.material}
        frustumCulled={false}
        renderOrder={LIT_LINK_RENDER_ORDER}
      />
    </>
  );
}

type PointerTarget =
  | { node: SimulationNode; cluster: null }
  | { node: null; cluster: Cluster };

/**
 * Instanced node rendering
 * All nodes rendered in a single draw call using InstancedMesh
 */
interface InstancedNodesProps {
  nodes: SimulationNode[];
  animatedPositions: React.MutableRefObject<Float32Array>;
  selectedNode: GraphNode | null;
  hoveredNode: GraphNode | null;
  matchingIds: Set<string>;
  spotlightActive: boolean;
  connectedIds: Set<string>;
  onNodeSelect: (node: GraphNode | null) => void;
  onNodeHover: (node: GraphNode | null) => void;
  clusterLabelsRef: React.RefObject<THREE.Group>;
  onClusterHover: (cluster: Cluster | null) => void;
  onClusterClick: (cluster: Cluster) => void;
  handHoverIdRef: React.MutableRefObject<string | null>;
  nodeSizeScale?: number;
  focusStates: Map<string, NodeFocusState>;
  newNodeIds?: Set<string>;
  importanceScale?: ImportanceRange | null;
  pathNodeIds?: Set<string>;
  pathSourceId?: string | null;
  pathTargetId?: string | null;
  timeTravelActive?: boolean;
  timeTravelVisibleNodes?: Set<string>;
  tagFilteredNodeIds?: Set<string>;
  hasTagFilter?: boolean;
}

function InstancedNodes({
  nodes,
  animatedPositions,
  selectedNode,
  hoveredNode,
  matchingIds,
  spotlightActive,
  connectedIds,
  onNodeSelect,
  onNodeHover,
  clusterLabelsRef,
  onClusterHover,
  onClusterClick,
  handHoverIdRef,
  nodeSizeScale = 1.0,
  focusStates,
  newNodeIds,
  importanceScale,
  pathNodeIds,
  pathSourceId,
  pathTargetId,
  timeTravelActive = false,
  timeTravelVisibleNodes,
  tagFilteredNodeIds,
  hasTagFilter = false,
}: InstancedNodesProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { camera, raycaster, gl, invalidate } = useThree();
  // The mesh whose instance matrices have been written at least once. A mesh
  // remounted by a node-count change holds identity matrices until its first
  // frame: a pick before that would miss the hovered node and drop its hover.
  const drawnMeshRef = useRef<THREE.InstancedMesh | null>(null);
  // Whether the current hover was set by the pointer. Hand tracking also calls
  // onNodeHover; while a hand holds the hover the pointer leaves it alone.
  const pointerHoverRef = useRef(false);

  // Node lookup for raycasting - must be defined before useEffect that uses it
  const nodeIndexMap = useMemo(() => {
    const map = new Map<number, SimulationNode>();
    nodes.forEach((node, index) => {
      map.set(index, node);
    });
    return map;
  }, [nodes]);

  // Front-most thing under a DOM pointer event: a node or a cluster label,
  // whichever is nearer. null = nothing there, undefined = the mesh cannot be
  // tested yet. Hover and click share it, so what lights up is always what a
  // click acts on. The labels have no R3F handlers of their own: R3F fires those
  // later and without knowing about the nodes, so one click would do both.
  const pickTarget = useCallback(
    (e: PointerEvent): PointerTarget | null | undefined => {
      const mesh = meshRef.current;
      if (!mesh) return null;
      if (drawnMeshRef.current !== mesh) return undefined;
      const rect = gl.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      // The labels are only mounted while they are shown.
      const labels = clusterLabelsRef.current;
      const targets = labels ? [mesh, labels] : [mesh];
      targets.forEach((target) => target.updateMatrixWorld(true));
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(targets)[0];
      if (!hit) return null;
      if (hit.object !== mesh) {
        return { node: null, cluster: hit.object.userData.cluster };
      }
      const node = nodeIndexMap.get(hit.instanceId ?? -1);
      return node ? { node, cluster: null } : null;
    },
    [gl, camera, raycaster, nodeIndexMap, clusterLabelsRef],
  );

  // Track pointer for click detection (distinguish click vs drag)
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    time: number;
    button: number;
    // The label under the press, if any. The camera or the layout can carry
    // another one under the pointer before the release.
    clusterId: string | null;
  } | null>(null);

  // DOM-level click handling (bypasses R3F's event system which doesn't work with OrbitControls)
  useEffect(() => {
    const canvas = gl.domElement;

    const handlePointerDown = (e: PointerEvent) => {
      // A second finger makes it a pinch: neither release is a click.
      if (!e.isPrimary) {
        pointerDownRef.current = null;
        return;
      }
      if (e.button !== 0) return;
      pointerDownRef.current = {
        x: e.clientX,
        y: e.clientY,
        time: Date.now(),
        button: e.button,
        clusterId: pickTarget(e)?.cluster?.id ?? null,
      };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0) {
        pointerDownRef.current = null;
        return;
      }
      const pressed = pointerDownRef.current;
      if (!pressed) return;

      const dx = e.clientX - pressed.x;
      const dy = e.clientY - pressed.y;
      const dt = Date.now() - pressed.time;
      const distance = Math.sqrt(dx * dx + dy * dy);

      // Moved 5px or more: a drag, not a click.
      if (distance < 5) {
        const hit = pickTarget(e);
        if (hit?.cluster) {
          // A label works like a button: press and release on it, however long.
          if (hit.cluster.id === pressed.clusterId) onClusterClick(hit.cluster);
        } else if (hit && dt < 300) {
          // Toggle selection
          onNodeSelect(selectedNode?.id === hit.node.id ? null : hit.node);
        }
      }

      pointerDownRef.current = null;
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointerup", handlePointerUp);

    return () => {
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointerup", handlePointerUp);
    };
  }, [gl, pickTarget, onNodeSelect, onClusterClick, selectedNode]);

  // Hover, from the same DOM events. Not R3F's onPointerMove/onPointerOut: R3F
  // forgets a hovered object without firing "out" when it unmounts, and this
  // mesh remounts on every node-count change (each live arrival).
  useEffect(() => {
    const canvas = gl.domElement;
    const clearHover = () => {
      if (!pointerHoverRef.current) return;
      pointerHoverRef.current = false;
      onClusterHover(null);
      if (handHoverIdRef.current === null) onNodeHover(null);
    };
    const handlePointerMove = (e: PointerEvent) => {
      // A label hovered before the hand took over must not stay lit.
      if (handHoverIdRef.current !== null) {
        clearHover();
        return;
      }
      const hit = pickTarget(e);
      if (hit === undefined) return;
      if (hit === null) {
        clearHover();
        return;
      }
      pointerHoverRef.current = true;
      onClusterHover(hit.cluster);
      onNodeHover(hit.node);
    };
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", clearHover);
    return () => {
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", clearHover);
    };
  }, [gl, pickTarget, onNodeHover, onClusterHover, handHoverIdRef]);

  // Performance mode renders on demand, and a hover, path or focus change alone
  // touches no R3F prop, so ask for the frame that draws it. A relationship
  // toggle recomputes focusStates, so this covers hidden links too.
  useEffect(
    () => invalidate(),
    [
      hoveredNode,
      pathNodeIds,
      pathSourceId,
      pathTargetId,
      focusStates,
      invalidate,
    ],
  );

  // Refs to hold latest time travel state (needed for useFrame closure)
  const timeTravelActiveRef = useRef(timeTravelActive);
  const timeTravelVisibleNodesRef = useRef(timeTravelVisibleNodes);
  timeTravelActiveRef.current = timeTravelActive;
  timeTravelVisibleNodesRef.current = timeTravelVisibleNodes;

  // Like the hover above: a timeline step alone touches no R3F prop either. This
  // asks for the first frame; the frame loop below asks for the rest.
  useEffect(
    () => invalidate(),
    [timeTravelActive, timeTravelVisibleNodes, invalidate],
  );

  // Refs for tag filtering state (needed for useFrame closure)
  const hasTagFilterRef = useRef(hasTagFilter);
  const tagFilteredNodeIdsRef = useRef(tagFilteredNodeIds);
  hasTagFilterRef.current = hasTagFilter;
  tagFilteredNodeIdsRef.current = tagFilteredNodeIds;

  // Arrival animation: when an expansion merges nodes, stamp each new id with
  // its arrival time. For ARRIVAL_MS the node scales up from ~0.2x with an
  // emissive boost that catches the bloom pass — embers cooling into place —
  // so the user unmistakably sees WHERE the graph just grew.
  const ARRIVAL_MS = 1500;
  const arrivalsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    const now = performance.now();
    // Sweep expired entries first: useFrame only deletes an entry when its
    // node is still rendered, so an Undo that removes nodes mid-animation
    // would otherwise leave their ids in the map forever.
    arrivalsRef.current.forEach((startedAt, id) => {
      if (now - startedAt > ARRIVAL_MS) arrivalsRef.current.delete(id);
    });
    if (!newNodeIds || newNodeIds.size === 0) return;
    newNodeIds.forEach((id) => arrivalsRef.current.set(id, now));
  }, [newNodeIds]);

  // Shared geometry and material - created once
  const geometry = useMemo(
    () => new THREE.SphereGeometry(1, SPHERE_SEGMENTS, SPHERE_SEGMENTS),
    [],
  );
  const material = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      roughness: 0.35,
      metalness: 0.05,
      transparent: true,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.5,
    });
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "vec3 totalEmissiveRadiance = emissive;",
        "vec3 totalEmissiveRadiance = emissive * vColor;",
      );
    };
    mat.customProgramCacheKey = () => "instanced-emissive";
    return mat;
  }, []);

  // Animation state - recreate when node count changes
  const nodeCount = nodes.length;
  const scalesRef = useRef<Float32Array>(new Float32Array(0));
  const targetScalesRef = useRef<Float32Array>(new Float32Array(0));
  // Deep dive: z-offset for selected node (pulls toward camera)
  const zOffsetsRef = useRef<Float32Array>(new Float32Array(0));
  const targetZOffsetsRef = useRef<Float32Array>(new Float32Array(0));

  // Resize animation arrays when node count changes. The graph is append-only
  // (indices are stable), so the values of nodes that are still here carry
  // over: without that, every arrival — and live activity makes them arrive
  // unprompted — would reset all scales to 1 and all z-offsets to 0, popping
  // time-travel-hidden nodes back into view and replaying the selection dive.
  useEffect(() => {
    if (scalesRef.current.length !== nodeCount) {
      const resized = (prev: Float32Array, fill: number) => {
        const next = new Float32Array(nodeCount);
        next.fill(fill);
        next.set(prev.subarray(0, Math.min(prev.length, nodeCount)));
        return next;
      };
      scalesRef.current = resized(scalesRef.current, 1);
      targetScalesRef.current = resized(targetScalesRef.current, 1);
      zOffsetsRef.current = resized(zOffsetsRef.current, 0);
      targetZOffsetsRef.current = resized(targetZOffsetsRef.current, 0);
    }
  }, [nodeCount]);

  // Seed the per-instance color buffer BEFORE the first render. The material's
  // onBeforeCompile injects `emissive * vColor`, but `vColor` only exists once an
  // instanceColor buffer is present (USE_INSTANCING_COLOR). On a cold load the
  // material can otherwise compile before the first per-frame setColorAt runs,
  // producing "vColor: undeclared identifier" — and the constant customProgramCacheKey
  // then locks that broken program in, leaving the graph blank. useLayoutEffect runs
  // before paint (and before the rAF render loop), so the buffer always exists at
  // first compile. The real colors are written every frame in useFrame.
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || nodeCount === 0) return;
    const seed = new THREE.Color(1, 1, 1);
    for (let i = 0; i < nodeCount; i++) mesh.setColorAt(i, seed);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [nodeCount]);

  // Temp objects for matrix calculations (reused to avoid GC)
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempColor = useMemo(() => new THREE.Color(), []);
  const tempPosition = useMemo(() => new THREE.Vector3(), []);
  const tempQuaternion = useMemo(() => new THREE.Quaternion(), []);
  const tempScale = useMemo(() => new THREE.Vector3(), []);
  // Reused off-focus accent (allocate once, never per-node/per-frame): the
  // cold near-white (--accent) keeps off-focus search matches faintly visible.
  const accentColor = useMemo(() => new THREE.Color("#e8ecf4"), []);
  const fireWhite = useMemo(() => new THREE.Color(1, 1, 1), []);

  // Update instance matrices and colors each frame
  useFrame((state, delta) => {
    if (!meshRef.current) return;

    const mesh = meshRef.current;
    let resizing = false;
    // One clock read and one idle check per frame: when nothing is firing the
    // per-node activity lookup below is skipped entirely.
    const frameNow = performance.now();
    const activityLive = !activity.nodesIdle;
    const reducedMotion = activity.reducedMotion;
    // A live recall holds the scene. Not under the spotlight, which dims it already.
    const backdropUp = !spotlightActive && activity.backdrops.length > 0;

    nodes.forEach((node, i) => {
      const isSelected = selectedNode?.id === node.id;
      const isHovered = hoveredNode?.id === node.id;
      const isSearchMatch = matchingIds.has(node.id);
      // Detail view: a search match that isn't the selection or one of its
      // neighbors. Keep it faintly accent-lit so results aren't lost behind the
      // selection-focus dimming.
      const isOffFocusMatch =
        !!selectedNode && isSearchMatch && !connectedIds.has(node.id);

      // Pathfinding state
      const isPathSource = pathSourceId === node.id;
      const isPathTarget = pathTargetId === node.id;
      const isInPath = pathNodeIds?.has(node.id) ?? false;
      const hasActivePath = pathNodeIds && pathNodeIds.size > 0;

      // Time Travel visibility - hide nodes outside the time window (use refs for fresh values)
      const isVisibleInTimeTravel =
        !timeTravelActiveRef.current ||
        (timeTravelVisibleNodesRef.current?.has(node.id) ?? true);

      // Tag cloud filtering - use refs for fresh values
      const isMatchingTagFilter =
        !hasTagFilterRef.current ||
        (tagFilteredNodeIdsRef.current?.has(node.id) ?? true);

      // Search dimming only applies in the results view (spotlightActive). When a
      // node is selected, spotlightActive is false so selection-focus owns the
      // dimming — no double-dim. When there are zero matches, spotlightActive is
      // also false, so a non-matching search never dims the whole graph to black.
      const isDimmed = !!(
        (spotlightActive && !matchingIds.has(node.id)) ||
        (hasActivePath && !isInPath) ||
        (hasTagFilterRef.current && !isMatchingTagFilter)
      );

      const focusOpacity = focusStates.get(node.id)?.opacity ?? 1;

      // Target scale based on state - path nodes get a size boost
      // Time travel: nodes outside the time window scale to 0
      let targetScale: number;
      if (!isVisibleInTimeTravel) {
        targetScale = 0; // Hide node by scaling to 0
      } else {
        targetScale = isSelected ? 1.5 : isHovered ? 1.2 : 1;
        if (isPathSource || isPathTarget) {
          targetScale = Math.max(targetScale, 1.4);
        } else if (isInPath) {
          targetScale = Math.max(targetScale, 1.2);
        }
        // Spotlight: scale matched nodes up so they read as the focus of the view.
        if (spotlightActive && isSearchMatch) {
          targetScale = Math.max(targetScale, 1.3);
        }
      }
      targetScalesRef.current[i] = targetScale;

      // Smooth scale animation. `??`, not `||`: a node hidden by time travel
      // sits at exactly 0 (the clamp below lands on it), and reading that 0 as
      // "missing" restarted it from full size on the next frame (issue #34).
      const currentScale = scalesRef.current[i] ?? 1;
      const arrived = Math.abs(targetScale - currentScale) <= 0.01;
      if (!arrived) resizing = true;
      // It ends exactly on the target: a hidden memory left at 1% of its size
      // could still be clicked.
      // Factors are clamped to 1: in performance mode the first frame after an
      // idle stretch has a `delta` of whole seconds, and an unclamped lerp
      // would overshoot the target many times over for that frame.
      const newScale = arrived
        ? targetScale
        : THREE.MathUtils.lerp(
            currentScale,
            targetScale,
            Math.min(1, delta * 10),
          );
      scalesRef.current[i] = newScale;

      // Deep dive z-offset: selected node pops toward camera, connected nodes follow slightly
      // This creates a "focus" effect where the selected node comes forward
      const DEEP_DIVE_DISTANCE = 25; // How far forward selected node moves
      const CONNECTED_DIVE_DISTANCE = 10; // How far connected nodes follow
      let targetZOffset = 0;
      if (isSelected) {
        targetZOffset = DEEP_DIVE_DISTANCE;
      } else if (selectedNode && connectedIds.has(node.id)) {
        targetZOffset = CONNECTED_DIVE_DISTANCE;
      }
      targetZOffsetsRef.current[i] = targetZOffset;

      // Smooth z-offset animation (slightly slower for dramatic effect)
      const currentZOffset = zOffsetsRef.current[i] ?? 0;
      const newZOffset = THREE.MathUtils.lerp(
        currentZOffset,
        targetZOffset,
        Math.min(1, delta * 6),
      );
      zOffsetsRef.current[i] = newZOffset;

      // Apply pulsing for search matches and path nodes
      let finalScale = newScale;
      // Results view only: once a memory is selected the scene is its own, and
      // a hundred results breathing around it would drown the hop ripple.
      if (isSearchMatch && spotlightActive && !reducedMotion) {
        const pulse = 1 + Math.sin(performance.now() * 0.004) * 0.15;
        finalScale *= pulse;
      }
      if (isInPath && !isPathSource && !isPathTarget) {
        // Subtle pulse for intermediate path nodes
        const pulse = 1 + Math.sin(performance.now() * 0.003) * 0.08;
        finalScale *= pulse;
      }

      // Node breathing - ambient pulse based on importance
      // Phase offset based on node ID to prevent synchronized breathing
      const nodePhase =
        (node.id.charCodeAt(0) + node.id.charCodeAt(node.id.length - 1)) * 0.1;
      const breathingSpeed = 0.6 + node.importance * 0.2; // Faster for important nodes
      const breathingAmplitude = 0.015 + node.importance * 0.025; // Bigger pulse for important nodes
      const breathingTime = performance.now() * 0.001 * breathingSpeed;
      const breathing =
        1 + Math.sin(breathingTime + nodePhase) * breathingAmplitude;
      finalScale *= breathing;

      // Arrival: scale up from 0.2x and glow while the ember cools (≤1.5s).
      let arrivalGlow = 1;
      const arrivedAt = arrivalsRef.current.get(node.id);
      if (arrivedAt !== undefined) {
        const at = (performance.now() - arrivedAt) / ARRIVAL_MS;
        if (at >= 1) {
          arrivalsRef.current.delete(node.id);
        } else {
          const ease = 1 - Math.pow(1 - at, 3);
          finalScale *= 0.2 + 0.8 * ease;
          arrivalGlow = 1 + 2.5 * (1 - at);
        }
      }

      // Activity: how hard this memory is firing right now (0 when idle).
      const fire = activityLive ? activity.nodeLevel(node.id, frameNow) : 0;
      if (fire > 0 && !reducedMotion && isVisibleInTimeTravel) {
        finalScale *= 1 + FIRE_SWELL * fire;
      }

      // A live recall: one of its results stays lit, anything else steps back.
      const lit = backdropUp ? activity.litLevel(node.id, frameNow) : 0;
      if (lit > 0 && !reducedMotion) {
        finalScale *= 1 + LIT_SWELL * lit;
      }

      // Keep off-focus search matches readable as markers (not specks) in detail view.
      if (isOffFocusMatch) {
        finalScale = Math.max(finalScale, newScale * 1.1);
      }

      // Read from animated positions if available, else fall back to node coords
      const ap = animatedPositions.current;
      const px = ap.length > i * 3 ? ap[i * 3] : (node.x ?? 0);
      const py = ap.length > i * 3 + 1 ? ap[i * 3 + 1] : (node.y ?? 0);
      const pz = ap.length > i * 3 + 2 ? ap[i * 3 + 2] : (node.z ?? 0);
      // Where this memory sits in the loaded overview's importance range:
      // the one input for both its size and its resting light.
      const relImportance = relativeImportance(node.importance, importanceScale);
      const size =
        node.radius * importanceSizeFactor(relImportance) * finalScale * nodeSizeScale;
      if (Number.isFinite(px + py + pz + newZOffset + size)) {
        tempPosition.set(px, py, pz + newZOffset);
        tempScale.setScalar(size);
      } else {
        // Hide a node with a broken position or size. Written as is, one NaN in
        // the first slot makes the mesh's bounding sphere NaN, and every
        // raycast then misses every node.
        tempPosition.set(0, 0, 0);
        tempScale.setScalar(0);
      }
      tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
      mesh.setMatrixAt(i, tempMatrix);

      // Set color with special handling for path nodes
      if (isPathSource) {
        tempColor.set(TRACE_START);
      } else if (isPathTarget) {
        tempColor.set(TRACE_END);
      } else if (isInPath) {
        tempColor.set(TRACE_PATH);
      } else {
        // node.color is canonical — normalized from the resolved palette
        // (lib/palette.ts) so the scene, minimap, tag cloud, and inspector
        // all render the same hue per type.
        tempColor.set(node.color);
      }

      const resting = restingBrightness(relImportance);
      const ownLight = resting + (Math.max(SPOTLIT_BRIGHTNESS, resting) - resting) * lit;

      if (isDimmed && !isInPath) {
        if (spotlightActive && !matchingIds.has(node.id)) {
          // Results view: non-matches recede INTO the near-black void — keep
          // their hue (no gray lerp; that read as mud) and pull brightness way
          // down. Against this backdrop that's visually equivalent to lowering
          // opacity, without the depth-write holes true per-instance alpha
          // punches in the edge web behind translucent spheres.
          tempColor.multiplyScalar(0.15);
        } else {
          // Path / tag-filter dimming keeps its softer treatment. Half the
          // resting FLOOR, so even the least important undimmed node is twice
          // as bright as a dimmed one.
          tempColor.multiplyScalar(DIMMED_BRIGHTNESS);
        }
      } else if (
        isSelected ||
        isHovered ||
        isSearchMatch ||
        isInPath
      ) {
        // Brighten selected/hovered/path/match nodes. Spotlight matches get an
        // extra push so they cross the bloom threshold and visibly glow.
        let brightenFactor = isInPath ? 1.3 : 1.2;
        if (spotlightActive && isSearchMatch) brightenFactor = SPOTLIT_BRIGHTNESS;
        // Never below the node's own light, resting or lit by a recall: hovering
        // or selecting a memory must not make it dimmer.
        tempColor.multiplyScalar(Math.max(brightenFactor, ownLight));
      } else {
        // Resting light = importance, nothing else (see the glow grammar note
        // at the top of this file).
        tempColor.multiplyScalar(ownLight);
      }
      // Apply focus mode opacity (but don't dim path nodes)
      if (!isInPath) {
        let light = focusOpacity;
        if (backdropUp && !isHovered) {
          // Something happening to a memory right now (stored, linked) shows
          // through the dim of a recall it is not part of.
          const alive = Math.min(1, Math.max(fire, arrivalGlow - 1));
          const receded = activity.recede(frameNow, node.id) * (1 - alive);
          // The darker of the two, not both: the selection taking over from a
          // recall must not black the scene out on the way.
          light = Math.min(light, 1 - (1 - BACKDROP_NODE_LIGHT) * receded);
        }
        tempColor.multiplyScalar(light);
      }
      // Detail view: lift off-focus search matches back toward the accent so they
      // stay visible markers instead of sinking into the selection-focus dim.
      // Applied AFTER focusOpacity so the depth-dim can't swallow them.
      if (isOffFocusMatch) {
        tempColor.lerp(accentColor, 0.25);
      }
      // Arrival glow rides on top of everything — a just-merged node must read
      // as new even under selection-focus dimming.
      if (arrivalGlow > 1) {
        tempColor.multiplyScalar(arrivalGlow);
      }
      // Activity flash, last for the same reason: a memory that just fired must
      // read as lit whatever else is dimming it. Hot core (toward white) plus a
      // brightness push that clears the bloom threshold.
      if (fire > 0) {
        tempColor.lerp(fireWhite, Math.min(0.7, FIRE_WHITEN * fire));
        tempColor.multiplyScalar(1 + FIRE_GLOW * fire);
      }
      // The boosts above multiply (arrival × resting × fire); cap the result
      // so a birth can't hand the bloom pass a 14x-overbright core.
      if (fire > 0 || arrivalGlow > 1) {
        const peak = Math.max(tempColor.r, tempColor.g, tempColor.b);
        if (peak > MAX_NODE_GLOW) tempColor.multiplyScalar(MAX_NODE_GLOW / peak);
      }
      mesh.setColorAt(i, tempColor);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // three computes this once and keeps it for raycasts. The nodes keep moving,
    // so drop it or those that drift outside go dead. The next pick rebuilds it.
    mesh.boundingSphere = null;
    drawnMeshRef.current = mesh;
    // Performance mode draws on demand: without this, dragging the timeline left
    // the last memories it hid stuck partway, still visible and clickable.
    if (resizing) state.invalidate();
  });

  // Don't render the mesh with zero instances. Doing so makes the material's
  // emissive*vColor shader compile WITHOUT an instanceColor buffer (no vColor) —
  // and the constant customProgramCacheKey would then cache that broken program
  // for the lifetime of the GL context, leaving the graph blank even after data
  // arrives. The mesh remounts (keyed on nodeCount) once nodes exist and the
  // useLayoutEffect above has seeded instanceColor, so the first compile is valid.
  if (nodeCount === 0) return null;

  return (
    <instancedMesh
      key={`nodes-${nodeCount}`}
      ref={meshRef}
      args={[geometry, material, nodeCount]}
      // The graph is nearly always in view, and culling would rebuild the
      // bounding sphere on every frame.
      frustumCulled={false}
    />
  );
}

/**
 * LOD Labels - Only render labels for nearby/selected/hovered nodes
 * Uses distance-based culling and limits max visible labels
 */
interface LODLabelsProps {
  nodes: SimulationNode[];
  selectedNode: GraphNode | null;
  hoveredNode: GraphNode | null;
  matchingIds: Set<string>;
  isShown: (id: string) => boolean;
  labelFadeDistance?: number;
  recallOpen: boolean;
  animatedPositions: React.MutableRefObject<Float32Array>;
  nodeIdToIdx: Map<string, number>;
}

function LODLabels({
  nodes,
  selectedNode,
  hoveredNode,
  matchingIds,
  isShown,
  labelFadeDistance = LABEL_DISTANCE_THRESHOLD,
  recallOpen,
  animatedPositions,
  nodeIdToIdx,
}: LODLabelsProps) {
  const { camera } = useThree();
  const [visibleNodes, setVisibleNodes] = useState<SimulationNode[]>([]);
  const prevVisibleIdsRef = useRef<string[]>([]);

  // Update visible labels based on camera distance (uses animated positions)
  useFrame(() => {
    const cameraPos = camera.position;
    const ap = animatedPositions.current;
    // While a recall's results are named (RecallTitles), no others.
    const titled =
      activity.titles && (recallOpen || activity.recede(performance.now()) > 0);

    const priorityNodes: SimulationNode[] = [];
    const nearbyNodes: { node: SimulationNode; distance: number }[] = [];

    nodes.forEach((node, i) => {
      if (!isShown(node.id)) return;

      const isSelected = selectedNode?.id === node.id;
      const isHovered = hoveredNode?.id === node.id;
      const isSearchMatch = matchingIds.has(node.id);

      if (isSelected || isHovered) {
        priorityNodes.push(node);
        return;
      }
      if (titled) return;

      const px = ap.length > i * 3 ? ap[i * 3] : (node.x ?? 0);
      const py = ap.length > i * 3 + 1 ? ap[i * 3 + 1] : (node.y ?? 0);
      const pz = ap.length > i * 3 + 2 ? ap[i * 3 + 2] : (node.z ?? 0);
      const dx = px - cameraPos.x;
      const dy = py - cameraPos.y;
      const dz = pz - cameraPos.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (distance < labelFadeDistance || isSearchMatch) {
        nearbyNodes.push({ node, distance });
      }
    });

    nearbyNodes.sort((a, b) => a.distance - b.distance);
    const nearbyToShow = nearbyNodes
      .slice(0, MAX_VISIBLE_LABELS - priorityNodes.length)
      .map((n) => n.node);
    const nextVisibleNodes = [...priorityNodes, ...nearbyToShow];
    const nextVisibleIds = nextVisibleNodes.map((node) => node.id);
    const prevVisibleIds = prevVisibleIdsRef.current;
    const hasChanged =
      nextVisibleIds.length !== prevVisibleIds.length ||
      nextVisibleIds.some((id, index) => id !== prevVisibleIds[index]);

    if (hasChanged) {
      prevVisibleIdsRef.current = nextVisibleIds;
      setVisibleNodes(nextVisibleNodes);
    }
  });

  return (
    <>
      {visibleNodes.map((node) => (
        <NodeLabel
          key={node.id}
          node={node}
          isSelected={selectedNode?.id === node.id}
          isHovered={hoveredNode?.id === node.id}
          animatedPositions={animatedPositions}
          nodeIdToIdx={nodeIdToIdx}
        />
      ))}
    </>
  );
}

interface NodeLabelProps {
  node: SimulationNode;
  isSelected: boolean;
  isHovered: boolean;
  animatedPositions: React.MutableRefObject<Float32Array>;
  nodeIdToIdx: Map<string, number>;
}

function NodeLabel({
  node,
  isSelected,
  isHovered,
  animatedPositions,
  nodeIdToIdx,
}: NodeLabelProps) {
  const groupRef = useRef<THREE.Group>(null);

  const label = useMemo(() => {
    const text = node.content.slice(0, 30);
    return text.length < node.content.length ? text + "..." : text;
  }, [node.content]);

  // Track animated position each frame
  useFrame(() => {
    if (!groupRef.current) return;
    const idx = nodeIdToIdx.get(node.id);
    if (idx === undefined) return;
    const ap = animatedPositions.current;
    const off = idx * 3;
    if (off + 2 < ap.length) {
      groupRef.current.position.set(
        ap[off],
        ap[off + 1] + node.radius * 3 + 3,
        ap[off + 2],
      );
    }
  });

  return (
    <group
      ref={groupRef}
      position={[node.x ?? 0, (node.y ?? 0) + node.radius * 3 + 3, node.z ?? 0]}
    >
      <Billboard>
        <Text
          fontSize={2.5}
          maxWidth={30}
          color="#f1f5f9"
          anchorX="center"
          anchorY="bottom"
          outlineWidth={0.1}
          outlineColor="#000000"
        >
          {label}
        </Text>
        {(isSelected || isHovered) && (
          <Text
            position={[0, -1.5, 0]}
            fontSize={1.5}
            color="#94a3b8"
            anchorX="center"
            anchorY="top"
          >
            {node.type}
          </Text>
        )}
      </Billboard>
    </group>
  );
}
