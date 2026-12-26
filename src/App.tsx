import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { Keyboard, Radio, Settings } from 'lucide-react'

import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from 'react-resizable-panels'
import { useQueryClient } from '@tanstack/react-query'
import { useGraphSnapshot, useGraphNeighbors, useGraphStats, useRecall } from './hooks/useGraphData'
import { useExpandableGraph, type ExpandPayload } from './hooks/useExpandableGraph'
import { activity, LIVE_SPOTLIGHT_GROUP } from './lib/activity'
import {
  EXPAND_GROUP,
  PATH_GROUP,
  pulsePath,
  RIPPLE_GROUP,
  rippleFrom,
  stageExpansion,
  syncRipple,
} from './lib/choreography'
import { importanceRangeOf } from './lib/importanceScale'
import { connectionReferenceOf, countConnections } from './lib/connectionScale'
import { normalizeNode } from './lib/normalizeNode'
import { getDefaultHandBridgeUrl } from './lib/handBridge'
import {
  fetchGraphNeighbors,
  DEFAULT_OVERVIEW_SIZE,
  initialOverviewSize,
  saveOverviewSize,
  getConnectionInfo,
  isAuthErrorMessage,
} from './api/client'
import { useAuth } from './hooks/useAuth'
import { GraphCanvas } from './components/GraphCanvas'
import { Inspector } from './components/Inspector'
import { SearchResultsList } from './components/SearchResultsList'
import { SearchBar, type RecentSearch } from './components/SearchBar'
import { TokenPrompt } from './components/TokenPrompt'
import { StatsBar } from './components/StatsBar'
import { Breadcrumbs } from './components/Breadcrumbs'
import { GestureDebugOverlay } from './components/GestureDebugOverlay'
import { Hand2DOverlay } from './components/Hand2DOverlay'
import { HandControlOverlay } from './components/HandControlOverlay'
import { SettingsPanel } from './components/settings'
import { PathfindingOverlay } from './components/PathfindingOverlay'
import { TimelineBar } from './components/TimelineBar'
import { TagCloud } from './components/TagCloud'
import { KeyboardShortcutsHelp } from './components/KeyboardShortcutsHelp'
import { LiveActivityPanel } from './components/LiveActivityPanel'
import { RecallCaption } from './components/RecallCaption'
import { Legend } from './components/Legend'
import { usePersistentState } from './hooks/usePersistentState'
import { useHandLockAndGrab } from './hooks/useHandLockAndGrab'
import { useHandRecording, downloadRecording, listSavedRecordings, loadRecordingFromStorage } from './hooks/useHandRecording'
import { useHandPlayback } from './hooks/useHandPlayback'
import { useTagCloud } from './hooks/useTagCloud'
import { useFilterChips } from './hooks/useFilterChips'
import { useBreadcrumbs } from './hooks/useBreadcrumbs'
import { useOpenRecall } from './hooks/useOpenRecall'
import { useKeyboardNavigation } from './hooks/useKeyboardNavigation'
import { usePathfinding } from './hooks/usePathfinding'
import { useTimeTravel } from './hooks/useTimeTravel'
import { useSoundEffects } from './hooks/useSoundEffects'
import type {
  GraphEdge,
  GraphNode,
  RelationType,
  FilterState,
  ForceConfig,
  DisplayConfig,
  ClusterConfig,
  RelationshipVisibility,
  SimulationNode,
} from './lib/types'
import {
  DEFAULT_FORCE_CONFIG,
  DEFAULT_DISPLAY_CONFIG,
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_RELATIONSHIP_VISIBILITY,
} from './lib/types'
import type { GestureState } from './hooks/useHandGestures'
import type { RecallRef } from './lib/streamEvents'
import { isRelationVisible } from './lib/edgeStyles'
import { matchesSearch } from './lib/searchMatch'
import { hasCommandModifier, keyTakenByFocus, modalOpen, shortcutsBlocked } from './lib/shortcuts'

// Default gesture state for when not tracking
const DEFAULT_GESTURE_STATE: GestureState = {
  isTracking: false,
  handsDetected: 0,
  leftHand: null,
  rightHand: null,
  twoHandDistance: 0.5,
  twoHandRotation: 0,
  twoHandCenter: { x: 0.5, y: 0.5 },
  pointingHand: null,
  pointDirection: null,
  pinchStrength: 0,
  grabStrength: 0,
  pinchPoint: null,
  leftPinchRay: null,
  rightPinchRay: null,
  activePinchRay: null,
  zoomDelta: 0,
  rotateDelta: 0,
  panDelta: { x: 0, y: 0 },
}

// Hand icon SVG component
function HandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v0" />
      <path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v6" />
      <path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" />
      <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
    </svg>
  )
}

// Bug/Debug icon SVG component
function BugIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M8 2l1.88 1.88" />
      <path d="M14.12 3.88L16 2" />
      <path d="M9 7.13v-1a3.003 3.003 0 116 0v1" />
      <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 014-4h4a4 4 0 014 4v3c0 3.3-2.7 6-6 6" />
      <path d="M12 20v-9" />
      <path d="M6.53 9C4.6 8.8 3 7.1 3 5" />
      <path d="M6 13H2" />
      <path d="M3 21c0-2.1 1.7-3.9 3.8-4" />
      <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4" />
      <path d="M22 13h-4" />
      <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4" />
    </svg>
  )
}

// Bolt/Performance icon SVG component
function BoltIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
    </svg>
  )
}

const CLUSTER_MODE_LABELS: Record<string, string> = {
  none: 'Clustering off',
  type: 'Clustering by type',
  tags: 'Clustering by tags',
  semantic: 'Clustering by semantic similarity',
}

const EMPTY_NODES: GraphNode[] = []

// The rank-order flash of a search's results (see the effect in App).
const RECALL_GROUP = 'recall'
/** How many of the best results flash. More than this reads as one burst, not an order. */
const RECALL_FLASH_MAX = 12
/** Gap between one result's flash and the next. */
const RECALL_STEP_MS = 160
const EMPTY_EDGES: import('./lib/types').GraphEdge[] = []

export default function App() {
  const { setToken, clearAuth, isAuthenticated } = useAuth()
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null)
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  // Id of an off-graph search result currently being fetched + injected (the row
  // shows a spinner and is disabled until the neighborhood merges in).
  const [loadingResultId, setLoadingResultId] = useState<string | null>(null)
  const [gestureControlEnabled, setGestureControlEnabled] = useState(false)
  const [debugOverlayVisible, setDebugOverlayVisible] = useState(false)
  const [performanceMode, setPerformanceMode] = useState(false)
  // Live activity (the server's event stream). On by default. The stream and
  // the ticker's own state (pause, reveal text, collapse) live in
  // LiveActivityPanel, so a stream event never re-renders this component.
  const [liveEnabled, setLiveEnabled] = usePersistentState('automem_live_enabled', true)
  const [legendOpen, setLegendOpen] = usePersistentState('automem_legend_open', true)
  const [settingsPanelOpen, setSettingsPanelOpen] = useState(false)
  // Bumped by the connection toast's "Details" to scroll Settings to Connection.
  const [revealConnection, setRevealConnection] = useState(0)
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{
    text: string
    action?: { label: string; onClick: () => void }
  } | null>(null)
  const statusTimeoutRef = useRef<number | null>(null)

  const canvasContainerRef = useRef<HTMLDivElement>(null)

  // Tag cloud state
  const [tagCloudVisible, setTagCloudVisible] = useState(false)
  const keyboardModifierLabel = useMemo(() => {
    return navigator.platform.toLowerCase().includes('mac') ? 'Cmd' : 'Ctrl'
  }, [])

  useEffect(() => {
    return () => {
      if (statusTimeoutRef.current !== null) {
        window.clearTimeout(statusTimeoutRef.current)
      }
    }
  }, [])

  const [gestureState, setGestureState] = useState<GestureState>(DEFAULT_GESTURE_STATE)

  // Test mode - check URL param for automated testing
  const [isTestMode] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('test') === 'true'
  })

  // Hand recording/playback for automated testing
  const recording = useHandRecording({ autoDownload: false })
  const playback = useHandPlayback({
    logEvents: true,
    exposeGlobal: true,
    onGestureChange: (state) => {
      // When playing back, use the playback gesture state
      if (playback.isPlaying) {
        setGestureState(state)
      }
    },
  })

  // Expose recording controls globally for automation
  useEffect(() => {
    if (isTestMode) {
      const api = {
        // Recording
        startRecording: recording.startRecording,
        stopRecording: () => {
          const rec = recording.stopRecording()
          if (rec) downloadRecording(rec)
          return rec
        },
        isRecording: () => recording.isRecording,
        // Playback
        loadRecording: playback.loadRecording,
        play: playback.play,
        pause: playback.pause,
        stop: playback.stop,
        seek: playback.seek,
        setSpeed: playback.setSpeed,
        // Utilities
        listRecordings: listSavedRecordings,
        loadFromStorage: loadRecordingFromStorage,
        getGestureState: () => gestureState,
      }
      ;(window as unknown as Record<string, unknown>).__handTest = api
    }
  }, [isTestMode, recording, playback, gestureState])

  // Tracking source - check URL param on mount, then allow UI toggle
  const [trackingSource, setTrackingSource] = useState<'mediapipe' | 'iphone'>(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('iphone') === 'true' ? 'iphone' : 'mediapipe'
  })

  const [trackingInfo, setTrackingInfo] = useState<{
    source: 'mediapipe' | 'iphone'
    iphoneUrl: string
    iphoneConnected: boolean
    hasLiDAR: boolean
    phoneConnected: boolean
    bridgeIps: string[]
    phonePort: number | null
  }>({
    source: trackingSource,
    iphoneUrl: getDefaultHandBridgeUrl(),
    iphoneConnected: false,
    hasLiDAR: false,
    phoneConnected: false,
    bridgeIps: [],
    phonePort: null,
  })

  const handleSourceChange = useCallback((source: 'mediapipe' | 'iphone') => {
    setTrackingSource(source)
  }, [])

  // Filter state
  const [filters, setFilters] = useState<FilterState>({
    types: [],
    importanceRange: [0.3, 1],
    maxNodes: initialOverviewSize(),
  })
  const [hasSetDefaultImportance, setHasSetDefaultImportance] = useState(false)

  // Tuning configs persist across sessions (localStorage write-through) so the
  // workspace looks the same tomorrow morning as it did last night.
  const [forceConfig, setForceConfig] = usePersistentState<ForceConfig>(
    'automem_settings_forces',
    DEFAULT_FORCE_CONFIG
  )
  const [displayConfig, setDisplayConfig] = usePersistentState<DisplayConfig>(
    'automem_settings_display',
    DEFAULT_DISPLAY_CONFIG
  )
  const [clusterConfig, setClusterConfig] = usePersistentState<ClusterConfig>(
    'automem_settings_cluster',
    DEFAULT_CLUSTER_CONFIG
  )
  const [relationshipVisibility, setRelationshipVisibility] =
    usePersistentState<RelationshipVisibility>(
      'automem_settings_relationships',
      DEFAULT_RELATIONSHIP_VISIBILITY
    )

  // Imperative handles filled in by GraphCanvas. Refs, not state: a state setter
  // treats a function as an updater, calls it, and stores what it returns.
  const reheatRef = useRef<(() => void) | null>(null)
  const resetViewRef = useRef<(() => void) | null>(null)
  const handleReheatReady = useCallback((fn: () => void) => { reheatRef.current = fn }, [])
  const handleResetViewReady = useCallback((fn: () => void) => { resetViewRef.current = fn }, [])
  // The nodes as the layout moves them, in place, for the arrow keys. Also a ref:
  // positions change on every layout tick and must not re-render App.
  const layoutNodesRef = useRef<SimulationNode[]>([])
  const handleLayoutNodesChange = useCallback((layoutNodes: SimulationNode[]) => { layoutNodesRef.current = layoutNodes }, [])
  const handleReheat = useCallback(() => reheatRef.current?.(), [])
  const handleResetView = useCallback(() => resetViewRef.current?.(), [])

  /** Set below, where the opened recall is: signing out closes it too. */
  const closeRecallRef = useRef(() => {})

  // Signing out unmounts the panel but not App. A selection that survived it
  // would sit behind a closed inspector, and picking it again would not reopen it.
  // Runs on sign-in too, for a pick that landed while the connect screen was up.
  useEffect(() => {
    setSelectedNode(null)
    setSearchTerm('')
    closeRecallRef.current()
  }, [isAuthenticated])

  // Imperative camera-navigation handle, populated by GraphCanvas. Used by the
  // inspector "navigate" action, breadcrumb jumps, and the select-to-focus effect.
  const navigateForBookmarksRef = useRef<
    ((nodeId: string, frame?: boolean) => void) | null
  >(null)
  const inspectorPanelRef = useRef<ImperativePanelHandle>(null)
  const [isInspectorOpen, setIsInspectorOpen] = useState(false)
  // Width to open at: 25%, then whatever it had when last closed from here. Read
  // at close rather than on resize, because dragging the panel shut passes
  // through minSize, which is not a width anyone chose.
  const inspectorSizeRef = useRef(25)
  // Id we last flew the camera to, so search-box edits (which also retrigger the
  // effect below via searchTerm) don't re-fly to an already-centered node.
  const lastNavigatedIdRef = useRef<string | null>(null)
  // Set just before a search-result click changes the selection, so that path
  // gets the dramatic fly-in + frame while direct clicks / keyboard nav keep the
  // gentle re-target.
  const pendingFlyRef = useRef(false)

  // Open the sidebar for a selected node OR an active search; collapse otherwise.
  // This effect is the SINGLE navigator on selection — it flies + frames the node
  // (passing its radius) only when the selected node actually changes. Every
  // selection path funnels through here, so we don't fire a competing animation.
  useEffect(() => {
    if (selectedNode || searchTerm.trim()) {
      if (inspectorPanelRef.current?.isCollapsed()) inspectorPanelRef.current.resize(inspectorSizeRef.current)
    } else {
      const size = inspectorPanelRef.current?.getSize() ?? 0
      if (size > 0) inspectorSizeRef.current = size
      inspectorPanelRef.current?.collapse()
    }
    if (!selectedNode) {
      lastNavigatedIdRef.current = null
      return
    }
    if (selectedNode.id !== lastNavigatedIdRef.current) {
      lastNavigatedIdRef.current = selectedNode.id
      // Pass the id; GraphCanvas resolves the node's live simulated position.
      // Only search-result clicks fly in + frame; everything else (direct graph
      // clicks, keyboard nav, breadcrumb/inspector jumps) keeps the gentle re-target.
      const frame = pendingFlyRef.current
      pendingFlyRef.current = false
      navigateForBookmarksRef.current?.(selectedNode.id, frame)
    } else {
      pendingFlyRef.current = false
    }
  }, [selectedNode, searchTerm])

  const [isInspectorDragging, setIsInspectorDragging] = useState(false)
  const inspectorHasContent = selectedNode !== null || searchTerm.trim() !== ''
  // Open, or closed with something in it to pull back out.
  const inspectorUsable = isInspectorOpen || inspectorHasContent

  const handleGestureStateChange = useCallback((state: GestureState) => {
    setGestureState(state)
    // Record frame if recording is active
    if (recording.isRecording) {
      recording.recordFrame(state, trackingInfo.hasLiDAR)
    }
  }, [recording.isRecording, recording.recordFrame, trackingInfo.hasLiDAR])

  const { lock: handLock } = useHandLockAndGrab(gestureState, gestureControlEnabled)

  const { data, isLoading, error, refetch } = useGraphSnapshot({
    limit: filters.maxNodes,
    minImportance: filters.importanceRange[0],
    types: filters.types.length > 0 ? filters.types : undefined,
    enabled: isAuthenticated,
  })

  // Store-wide stats (every memory on the server, not just the loaded snapshot).
  // Fires once, cached. Used for the Settings → Relationships per-type counts so
  // the typing distribution reflects the whole store, not the in-view sample.
  const { data: graphStats } = useGraphStats(isAuthenticated)
  const relationshipCounts = graphStats?.by_relationship

  // The live, growing graph: seeded/reset from the immutable snapshot, grown by
  // expanding a node's neighborhood. This is the source of truth for what renders.
  const graph = useExpandableGraph(data)

  const queryClient = useQueryClient()

  // Whole-store search via /recall (debounced upstream by the SearchBar). This is
  // what makes search find memories that aren't in the loaded snapshot — the fix
  // for "search only sees ~2k of ~120k". Disabled until the term is non-empty.
  const recall = useRecall(searchTerm, data?.meta?.type_colors)
  // Only the answer to the term on screen counts. While a new term is loading
  // there is none, so an old result set never lights the scene, fills the list
  // or explains a memory for a search it does not belong to.
  const recallTerm = searchTerm.trim()
  const recallData = recallTerm && recall.data?.term === recallTerm ? recall.data : undefined
  const recallExplain = recallData?.explain
  const searchPending = !!recallTerm && !recallData && recall.isLoading

  // Search type refinement (the pills in the results sidebar). Owned here so
  // the graph spotlight can follow it: narrowing the list narrows the scene.
  // Reset when the term changes — a stale refinement must never silently
  // filter a new query.
  // Reset during render, not in an effect: a cached search answers at once, and
  // its results must not be drawn or flashed through the old term's pills.
  const [searchTypeFilter, setSearchTypeFilter] = useState<Set<string>>(new Set())
  const [typeFilterTerm, setTypeFilterTerm] = useState(searchTerm)
  if (typeFilterTerm !== searchTerm) {
    setTypeFilterTerm(searchTerm)
    if (searchTypeFilter.size > 0) setSearchTypeFilter(new Set())
  }

  // Recent searches: a query is "real" once it has results AND survives a
  // 2.5s dwell (typing intermediates like "groo" → "groover cur" cancel the
  // timer, so prefixes never pollute the list). Last 5, most recent first.
  const [recentSearches, setRecentSearches] = usePersistentState<RecentSearch[]>(
    'automem_recent_searches',
    []
  )
  useEffect(() => {
    const term = searchTerm.trim()
    if (!term || !recall.data) return
    const { count, capped } = recall.data
    // A zero-result query isn't worth offering as a shortcut.
    if (count === 0) return
    const timer = window.setTimeout(() => {
      setRecentSearches((prev) => {
        const rest = prev.filter((r) => r.term.toLowerCase() !== term.toLowerCase())
        return [{ term, count, capped }, ...rest].slice(0, 5)
      })
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [searchTerm, recall.data, setRecentSearches])

  // Stable data references. Once the snapshot has seeded the expandable graph,
  // read from it (so expansions are visible); fall back to the raw snapshot for
  // the one render between data arriving and the reset effect firing (identical
  // ids/order → no realloc, seamless handoff), and to EMPTY constants before load.
  const hasGraph = graph.nodes.length > 0
  const rawNodes = hasGraph ? graph.nodes : (data?.nodes ?? EMPTY_NODES)
  const edges = hasGraph ? graph.edges : (data?.edges ?? EMPTY_EDGES)
  const graphRelationshipTypes = useMemo(
    () => Array.from(new Set<string>(edges.map((e) => e.type))),
    [edges],
  )

  // The importance range resting light is drawn on (lib/importanceScale): the
  // loaded overview's own range, with its top cut at the max-importance filter.
  // That filter is applied here, not by the server, so it never resets the
  // reducer; without the cut, lowering it would leave everything still in view
  // at the bottom of the scale. For the one render before the reducer resets
  // onto a fresh snapshot, the snapshot's own range.
  const maxImportanceFilter = filters.importanceRange[1]
  const importanceScale = useMemo(() => {
    const loaded = hasGraph ? graph.overviewImportance : importanceRangeOf(data?.nodes)
    if (!loaded) return null
    return maxImportanceFilter < loaded[1] ? ([loaded[0], maxImportanceFilter] as const) : loaded
  }, [hasGraph, graph.overviewImportance, data, maxImportanceFilter])

  // How connected each loaded memory is, which is its size (lib/connectionScale).
  // Counted over everything loaded, before any filter: hiding memories or links
  // must not resize the rest. The nodes matter as well as the edges, because an
  // expansion can load the missing end of a link that was already here.
  const connectionScale = useMemo(() => {
    const counts = countConnections(rawNodes, edges)
    const frozen = hasGraph ? graph.overviewConnections : null
    return { counts, reference: frozen ?? connectionReferenceOf(counts) }
  }, [rawNodes, edges, hasGraph, graph.overviewConnections])

  // Apply archive threshold default on first successful load
  useEffect(() => {
    if (data?.meta?.archive_threshold != null && !hasSetDefaultImportance) {
      setFilters(prev => {
        const threshold = data.meta.archive_threshold!
        const upperBound = prev.importanceRange[1]
        const normalized = Number.isFinite(threshold)
          ? Math.min(1, Math.max(0, threshold))
          : 0
        const lowerBound = Math.min(normalized, upperBound)
        return {
          ...prev,
          importanceRange: [lowerBound, upperBound],
        }
      })
      setHasSetDefaultImportance(true)
    }
  }, [data?.meta?.archive_threshold, hasSetDefaultImportance])

  // Client-side max importance filtering (API only supports min)
  const nodes = useMemo(() => {
    const maxImportance = filters.importanceRange[1]
    if (maxImportance >= 1) return rawNodes
    return rawNodes.filter(n => n.importance <= maxImportance)
  }, [rawNodes, filters.importanceRange])

  // Build a set of visible node IDs for fast edge membership checks
  const visibleNodeIds = useMemo(() => new Set(nodes.map(n => n.id)), [nodes])

  // Filter edges to only include those where BOTH endpoints are in the visible set.
  // The API can return edges referencing nodes outside the current snapshot (e.g. when
  // sampling limits the node count, or when the importance filter trims endpoints).
  // Dangling edges cause nodes to appear orphaned (no visible connections) even though
  // they have relationships — fixing this makes connected nodes always show their edges.
  const filteredEdges = useMemo(() => {
    if (edges === EMPTY_EDGES || visibleNodeIds.size === 0) return EMPTY_EDGES
    const filtered = edges.filter(
      e => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
    )
    return filtered.length === edges.length ? edges : filtered
  }, [edges, visibleNodeIds])

  // Tag Cloud
  const tagCloud = useTagCloud({
    nodes,
    typeColors: data?.meta?.type_colors,
  })

  // Breadcrumbs (node selection history)
  const breadcrumbs = useBreadcrumbs()

  // Tag color map for filter chips (tag → color from dominant type)
  const tagColorMap = useMemo(() => {
    const map = new Map<string, string>()
    const typeColors = data?.meta?.type_colors
    if (!typeColors) return map
    for (const tagData of tagCloud.tags) {
      map.set(tagData.tag, typeColors[tagData.dominantType] ?? '#94A3B8')
    }
    return map
  }, [tagCloud.tags, data?.meta?.type_colors])

  // Filter chip callbacks (extracted to top level per Rules of Hooks)
  const { deselectTag, clearSelection } = tagCloud
  const handleClearSearch = useCallback(() => setSearchTerm(''), [])
  const handleClearAllFilters = useCallback(() => {
    clearSelection()
    setSearchTerm('')
  }, [clearSelection])

  // Filter chips (derived from search + tags)
  const filterChips = useFilterChips({
    searchTerm,
    selectedTags: tagCloud.selectedTags,
    tagColorMap,
    onDeselectTag: deselectTag,
    onClearSearch: handleClearSearch,
    onClearAll: handleClearAllFilters,
  })

  // Client-visible node count (intersection of tag filter + search filter)
  const clientVisibleNodeCount = useMemo(() => {
    if (!filterChips.hasActiveFilters) return nodes.length
    let filtered = nodes
    // Apply tag filter
    if (tagCloud.hasActiveFilter) {
      filtered = filtered.filter((n) => tagCloud.filteredNodeIds.has(n.id))
    }
    // Apply search filter
    if (searchTerm.trim()) {
      const lower = searchTerm.trim().toLowerCase()
      filtered = filtered.filter((n) => matchesSearch(n, lower))
    }
    return filtered.length
  }, [nodes, tagCloud.hasActiveFilter, tagCloud.filteredNodeIds, searchTerm, filterChips.hasActiveFilters])

  // Loaded nodes passing the TAG filter only. The StatsBar ("of loaded scene") is
  // about what's rendered, so it keys off tag filtering — which is genuinely
  // client-side over loaded nodes. Text search is whole-store and reports its count
  // separately in the SearchBar, so it must NOT shrink this "loaded" number (that's
  // exactly the "2 of 2,000 reads as exhaustive" bug).
  const tagVisibleNodeCount = useMemo(() => {
    if (!tagCloud.hasActiveFilter) return nodes.length
    return nodes.filter((n) => tagCloud.filteredNodeIds.has(n.id)).length
  }, [nodes, tagCloud.hasActiveFilter, tagCloud.filteredNodeIds])

  const searchActive = searchTerm.trim().length > 0

  // Sound Effects
  const sound = useSoundEffects()

  // One-click escape hatch from any persisted-settings tangle. Covers EVERY
  // setting the panel exposes — physics, display, clustering, relationship
  // visibility, audio, the tag AND/OR mode and how many memories to show, so
  // "Reset all" means all.
  // (Filters are view state, not settings, and are deliberately untouched.)
  const { setEnabled: setSoundEnabled, setMasterVolume: setSoundVolume } = sound
  const { setFilterMode: setTagFilterMode } = tagCloud
  const handleResetAllSettings = useCallback(() => {
    setForceConfig(DEFAULT_FORCE_CONFIG)
    setDisplayConfig(DEFAULT_DISPLAY_CONFIG)
    setClusterConfig(DEFAULT_CLUSTER_CONFIG)
    setRelationshipVisibility(DEFAULT_RELATIONSHIP_VISIBILITY)
    // Audio defaults mirror DEFAULT_SETTINGS in lib/sounds.ts.
    setSoundEnabled(false)
    setSoundVolume(0.3)
    setTagFilterMode('OR')
    setFilters(prev => ({ ...prev, maxNodes: DEFAULT_OVERVIEW_SIZE }))
    saveOverviewSize(DEFAULT_OVERVIEW_SIZE)
  }, [
    setForceConfig,
    setDisplayConfig,
    setClusterConfig,
    setRelationshipVisibility,
    setSoundEnabled,
    setSoundVolume,
    setTagFilterMode,
  ])

  // Pathfinding
  const pathfinding = usePathfinding({
    nodes: nodes as any,
    edges: filteredEdges,
    relationshipVisibility,
  })

  // Time Travel
  const timeTravel = useTimeTravel({
    nodes,
    enabled: isAuthenticated,
  })

  // Play sound when time travel is activated
  const prevTimeTravelActive = useRef(timeTravel.isActive)
  useEffect(() => {
    if (timeTravel.isActive !== prevTimeTravelActive.current) {
      if (timeTravel.isActive) {
        sound.playTimeTravel()
      }
      prevTimeTravelActive.current = timeTravel.isActive
    }
  }, [timeTravel.isActive, sound.playTimeTravel])

  // Get source and target nodes for pathfinding overlay
  const pathSourceNode = useMemo(() => {
    if (!pathfinding.sourceId || nodes.length === 0) return null
    return nodes.find(n => n.id === pathfinding.sourceId) ?? null
  }, [pathfinding.sourceId, nodes])

  const pathTargetNode = useMemo(() => {
    if (!pathfinding.targetId || nodes.length === 0) return null
    return nodes.find(n => n.id === pathfinding.targetId) ?? null
  }, [pathfinding.targetId, nodes])

  const showStatus = useCallback(
    (
      message: string,
      opts?: { actionLabel: string; onAction: () => void; durationMs?: number }
    ) => {
      setStatusMessage(
        opts
          ? { text: message, action: { label: opts.actionLabel, onClick: opts.onAction } }
          : { text: message }
      )
      if (statusTimeoutRef.current !== null) {
        window.clearTimeout(statusTimeoutRef.current)
      }
      statusTimeoutRef.current = window.setTimeout(() => {
        setStatusMessage(null)
        statusTimeoutRef.current = null
      }, opts?.durationMs ?? 1800)
    },
    []
  )

  // Acknowledge the silent URL-token handshake. A shared /viewer/#token= link
  // auto-authenticates with zero feedback — confirm which server answered, once,
  // on the first successful load. Standalone (typed-in) auth already had its
  // explicit Connect step, so it stays quiet.
  const connectionToastShownRef = useRef(false)
  useEffect(() => {
    if (!data || connectionToastShownRef.current) return
    connectionToastShownRef.current = true
    const info = getConnectionInfo()
    if (info.embedded || info.tokenFromUrl || info.unusedLinkServer) {
      let host = info.serverUrl
      try {
        host = new URL(info.serverUrl).host
      } catch {
        // Relative base — keep as-is.
      }
      if (info.unusedLinkServer) {
        // The link named a server that was not used (no token with it, or not
        // a full http(s) URL). Say which server answered. Settings → Connection
        // has the why, so Details opens the panel and brings that section up.
        // The full server here, not just its host: the link's server can differ
        // from it by scheme or path alone.
        showStatus(`Connected to ${info.serverUrl}. This link's server was not used.`, {
          actionLabel: 'Details',
          onAction: () => {
            setSettingsPanelOpen(true)
            setRevealConnection((n) => n + 1)
          },
          durationMs: 8000,
        })
      } else {
        showStatus(`Connected to ${host}`)
      }
    }
  }, [data, showStatus])

  // Sign out / re-enter credentials: URL-borne tokens (?token=, #token=) outrank
  // localStorage in the auth chain, so clearing storage alone wouldn't sign a
  // shared-link session out — strip them from the URL too, then TokenPrompt
  // renders naturally via isAuthenticated. The link's ?server= stays: without
  // a token it selects nothing, and the connect form names it.
  const handleReenterCredentials = useCallback(() => {
    const url = new URL(window.location.href)
    url.searchParams.delete('token')
    url.searchParams.delete('api_token')
    if (url.hash) {
      const hashParams = new URLSearchParams(url.hash.slice(1))
      hashParams.delete('token')
      hashParams.delete('api_token')
      const rest = hashParams.toString()
      url.hash = rest ? `#${rest}` : ''
    }
    window.history.replaceState(null, '', url.toString())
    setRevealConnection(0)
    clearAuth()
  }, [clearAuth])

  // Settings → Connection section. Recomputed when the panel opens (token /
  // server state lives in localStorage + URL, both cheap reads).
  const connectionInfo = useMemo(() => {
    if (!settingsPanelOpen) return undefined
    const info = getConnectionInfo()
    return {
      serverUrl: info.serverUrl,
      token: info.token,
      tokenFromUrl: info.tokenFromUrl,
      unusedLinkServer: info.unusedLinkServer,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsPanelOpen, isAuthenticated])

  // Auth rejections deserve their own story: a bad shared-link token used to
  // surface as a generic "Connection Error" + Retry, a dead end that retries
  // into the same 401 forever.
  const isAuthError = useMemo(
    () => !!error && isAuthErrorMessage((error as Error).message ?? ''),
    [error]
  )

  // When a load fails while the link names a server that was not used, the
  // error card says which server was tried, so the failure is not read as the
  // link's server failing.
  const unusedLinkNote = useMemo(() => {
    if (!error) return null
    const info = getConnectionInfo()
    if (!info.unusedLinkServer) return null
    return { tried: info.serverUrl, named: info.unusedLinkServer }
  }, [error])

  const { push: breadcrumbPush } = breadcrumbs
  const handleNodeSelect = useCallback((node: GraphNode | null) => {
    // If we're in path selection mode and a node is clicked, complete the path
    if (pathfinding.isSelectingTarget && node) {
      pathfinding.completePathSelection(node.id)
      sound.playPathFound()
      // A caller may have queued a dramatic frame-fly (pendingFlyRef) before
      // calling us; path selection consumes the click without selecting, so
      // clear it here or the flag leaks onto the NEXT normal selection.
      pendingFlyRef.current = false
      return
    }
    if (node) {
      sound.playSelect(node.importance ?? 0.5)
      breadcrumbPush(node)
    }
    setSelectedNode(node)
  }, [pathfinding.isSelectingTarget, pathfinding.completePathSelection, sound.playPathFound, sound.playSelect, breadcrumbPush])

  const handleInspectorNavigate = useCallback((node: GraphNode | null) => {
    if (!node) return
    // handleNodeSelect sets selectedNode; the select-to-focus effect then gently
    // re-targets the node. Path-selection is handled inside handleNodeSelect (it
    // returns early without selecting), so no camera move there.
    handleNodeSelect(node)
  }, [handleNodeSelect])

  // Clicking a search result should fly in + frame the node (it may be far
  // off-screen), unlike a direct graph click which keeps the gentle re-target.
  const handleResultSelect = useCallback((node: GraphNode) => {
    pendingFlyRef.current = true
    handleNodeSelect(node)
  }, [handleNodeSelect])

  // Clicking ANY search result, including one not in the loaded scene. In-graph →
  // the gentle fly + frame above. Off-graph → fetch its neighborhood and merge the
  // center + neighbors as a connected cluster (not a lone dot), then fly to it. The
  // neighbors fetch reuses the exact query key + params the Inspector's
  // useGraphNeighbors uses, so the cache dedupes and the Inspector won't refetch.
  const NEIGHBOR_PARAMS = useMemo(
    () => ({ depth: 1, includeSemantic: true, semanticLimit: 5 }),
    [],
  )
  const handleRemoteResultSelect = useCallback(
    async (node: GraphNode) => {
      if (visibleNodeIds.has(node.id)) {
        // Already loaded — select the REAL graph node, not the degraded recall
        // node (whose type is the generic "Memory" + fallback color), so the
        // Inspector header shows the true type/color.
        const real = nodes.find((n) => n.id === node.id) ?? node
        handleResultSelect(real)
        return
      }
      const typeColors = data?.meta?.type_colors ?? {}
      setLoadingResultId(node.id)
      try {
        const neighbors = await queryClient.fetchQuery({
          queryKey: ['graph', 'neighbors', node.id, NEIGHBOR_PARAMS],
          queryFn: () => fetchGraphNeighbors(node.id, NEIGHBOR_PARAMS),
        })
        graph.expand({
          centerId: node.id,
          nodes: [neighbors.center, ...neighbors.graph_neighbors, ...neighbors.semantic_neighbors],
          edges: neighbors.edges,
        })
        // Select the normalized center (real type/color from the graph) so the
        // Inspector header is correct and the select-to-focus effect flies to it.
        pendingFlyRef.current = true
        handleNodeSelect(normalizeNode(neighbors.center, typeColors))
      } catch {
        // Fetch failed — inject the bare result so the click never dead-ends.
        graph.expand({ centerId: node.id, nodes: [node], edges: [] })
        pendingFlyRef.current = true
        handleNodeSelect(node)
      } finally {
        // Only the request that set the id clears it. A later off-graph click
        // can replace loadingResultId with its own id while this fetch is still
        // in flight; an unconditional clear would re-enable that newer row
        // mid-load (loadingResultId is global, one row at a time).
        setLoadingResultId((current) => (current === node.id ? null : current))
      }
    },
    [visibleNodeIds, nodes, handleResultSelect, handleNodeSelect, graph, queryClient, data?.meta?.type_colors, NEIGHBOR_PARAMS],
  )

  // Expansion frontier: how many of the selected node's neighbors are NOT yet
  // in view. Shares the Inspector's exact query key, so the two dedupe to a
  // single request when both mount; the hook can still fetch on its own when
  // the cache is cold or stale. Drives the dashed "+N more" ring on the canvas.
  const selectedNeighbors = useGraphNeighbors(selectedNode?.id ?? null, NEIGHBOR_PARAMS)
  const frontierCount = useMemo(() => {
    const d = selectedNeighbors.data
    if (!d || !selectedNode) return 0
    const seen = new Set<string>()
    let count = 0
    for (const n of [...d.graph_neighbors, ...d.semantic_neighbors]) {
      if (!n.id || seen.has(n.id) || n.id === selectedNode.id) continue
      seen.add(n.id)
      if (!visibleNodeIds.has(n.id)) count++
    }
    return count
  }, [selectedNeighbors.data, visibleNodeIds, selectedNode])

  // Announce arrivals: every expansion (inspector "Expand into graph" or an
  // off-graph search-result injection) gets a toast naming the anchor, with a
  // single-level Undo (tail-only removal — see useExpandableGraph invariants).
  // Keyed on lastExpansion identity (not newNodeIds) so an edges-only
  // expansion — all neighbor nodes already in view, new connections discovered
  // — announces itself too instead of merging silently.
  const prevLastExpansionRef = useRef(graph.lastExpansion)
  const undoToastTextRef = useRef<string | null>(null)
  const { undoLastExpansion } = graph
  useEffect(() => {
    const last = graph.lastExpansion
    if (last === prevLastExpansionRef.current) return
    prevLastExpansionRef.current = last
    if (!last) {
      // Reset, undo, or a live arrival retired the undo (see `append` in
      // useExpandableGraph). Nothing to announce, and an Undo button still on
      // screen would now do nothing: take the toast down with it.
      const stale = undoToastTextRef.current
      undoToastTextRef.current = null
      if (stale !== null) {
        setStatusMessage((prev) => (prev?.action && prev.text === stale ? null : prev))
      }
      return
    }
    const nodeCount = last.nodeIds.length
    const edgeCount = last.edgeIds.length
    if (nodeCount === 0 && edgeCount === 0) return
    const center = rawNodes.find((n) => n.id === last.centerId)
    const title = center
      ? `"${center.content.slice(0, 28)}${center.content.length > 28 ? '…' : ''}"`
      : 'the selection'
    const message =
      nodeCount > 0
        ? `+${nodeCount} ${nodeCount === 1 ? 'memory' : 'memories'} connected to ${title}`
        : `+${edgeCount} new ${edgeCount === 1 ? 'connection' : 'connections'} to ${title}`
    const removedIds = new Set(last.nodeIds)
    undoToastTextRef.current = message
    showStatus(message, {
      actionLabel: 'Undo',
      onAction: () => {
        // Only if this expansion is still the undoable one. Otherwise the
        // undo is a no-op and nothing was removed.
        if (prevLastExpansionRef.current !== last) return
        activity.cancelGroup(EXPAND_GROUP)
        undoLastExpansion()
        // Don't leave a removed node selected — it no longer exists in view.
        setSelectedNode((prev) => (prev && removedIds.has(prev.id) ? null : prev))
      },
      durationMs: 6000,
    })
  }, [graph.lastExpansion, undoLastExpansion, rawNodes, showStatus])

  // Called on every pointer move, and by hand tracking: act on changes only.
  const hoveredIdRef = useRef<string | null>(null)
  const handleNodeHover = useCallback((node: GraphNode | null) => {
    const id = node?.id ?? null
    if (id === hoveredIdRef.current) return
    hoveredIdRef.current = id
    if (node) {
      sound.playHover()
    }
    setHoveredNode(node)
  }, [sound.playHover])

  const handleSearch = useCallback((term: string) => {
    // Play search sound on typing (only if term changed and is not empty)
    if (term.length > 0) {
      sound.playSearch()
      // Starting/changing a search shows the results list — clear any open node so
      // the sidebar switches from single-node detail back to the results view.
      setSelectedNode(null)
      closeRecallRef.current()
    }
    setSearchTerm(term)
  }, [sound.playSearch])

  // Inspector tag click: add tag filter + close inspector
  const { selectTag } = tagCloud
  const handleInspectorTagClick = useCallback((tag: string) => {
    selectTag(tag)
    setSelectedNode(null) // auto-close inspector to show filtered graph
    showStatus(`Filter: ${tag}`)
  }, [selectTag, showStatus])

  // Inspector relationship type toggle
  const handleRelationshipTypeClick = useCallback((type: RelationType) => {
    setRelationshipVisibility((prev) => ({ ...prev, [type]: prev[type] === false }))
  }, [setRelationshipVisibility])

  const handleFilterChange = useCallback((newFilters: Partial<FilterState>) => {
    setFilters(prev => ({ ...prev, ...newFilters }))
    if (newFilters.maxNodes !== undefined) saveOverviewSize(newFilters.maxNodes)
  }, [])

  const handleForceConfigChange = useCallback((config: Partial<ForceConfig>) => {
    setForceConfig(prev => ({ ...prev, ...config }))
  }, [setForceConfig])

  const handleDisplayConfigChange = useCallback((config: Partial<DisplayConfig>) => {
    setDisplayConfig(prev => ({ ...prev, ...config }))
  }, [setDisplayConfig])

  const prevClusterModeRef = useRef<ClusterConfig['mode']>(DEFAULT_CLUSTER_CONFIG.mode)

  const handleClusterConfigChange = useCallback((config: Partial<ClusterConfig>) => {
    setClusterConfig(prev => ({ ...prev, ...config }))
    if (config.mode && config.mode !== prevClusterModeRef.current) {
      prevClusterModeRef.current = config.mode
      showStatus(CLUSTER_MODE_LABELS[config.mode] || `Cluster mode: ${config.mode}`)
    }
  }, [setClusterConfig, showStatus])

  const handleRelationshipVisibilityChange = useCallback((visibility: Partial<RelationshipVisibility>) => {
    setRelationshipVisibility(prev => ({ ...prev, ...visibility }))
  }, [setRelationshipVisibility])

  const handleResetForces = useCallback(() => {
    setForceConfig(DEFAULT_FORCE_CONFIG)
  }, [setForceConfig])

  const handleToggleLabels = useCallback(() => {
    setDisplayConfig(prev => ({ ...prev, showLabels: !prev.showLabels }))
  }, [setDisplayConfig])

  // Keyboard navigation. These hooks run above the connect screen's early return,
  // so each window listener checks isAuthenticated itself.
  const handleStartPathfindingFromKeyboard = useCallback(() => {
    if (selectedNode) {
      pathfinding.startPathSelection(selectedNode.id)
    }
  }, [selectedNode, pathfinding.startPathSelection])

  const { shortcuts } = useKeyboardNavigation({
    nodes,
    layoutNodesRef,
    shownIds: timeTravel.isActive ? timeTravel.visibleNodes : null,
    selectedNode,
    onNodeSelect: handleNodeSelect,
    onReheat: handleReheat,
    onResetView: handleResetView,
    onToggleSettings: () => setSettingsPanelOpen(prev => !prev),
    onToggleLabels: handleToggleLabels,
    onStartPathfinding: handleStartPathfindingFromKeyboard,
    onCancelPathfinding: pathfinding.cancelPathSelection,
    onShowHelp: () => setShortcutsHelpOpen(true),
    isPathSelecting: pathfinding.isSelectingTarget,
    timelineActive: timeTravel.isActive,
    enabled: isAuthenticated && !shortcutsHelpOpen,
  })

  // Toggle tag cloud with 'T' key. The open cloud is a modal dialog itself, so
  // closing it only asks that the T is not being typed into its search box.
  useEffect(() => {
    if (!isAuthenticated) return

    const handleKeyDown = (e: KeyboardEvent) => {
      const blocked = tagCloudVisible ? keyTakenByFocus(e) : shortcutsBlocked(e)
      if (blocked || hasCommandModifier(e)) return
      if (e.key === 't' || e.key === 'T') {
        setTagCloudVisible(prev => !prev)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isAuthenticated, tagCloudVisible])

  // Shared breadcrumb navigation callback (used by keyboard + Breadcrumbs component)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  const breadcrumbNavigate = useCallback((node: GraphNode) => {
    // The select-to-focus effect flies + frames the node once selectedNode is set.
    setSelectedNode(node)
  }, [])

  const handleBreadcrumbBack = useCallback(() => {
    breadcrumbs.goBack(nodesRef.current, breadcrumbNavigate)
  }, [breadcrumbs.goBack, breadcrumbNavigate])

  const handleBreadcrumbForward = useCallback(() => {
    breadcrumbs.goForward(nodesRef.current, breadcrumbNavigate)
  }, [breadcrumbs.goForward, breadcrumbNavigate])

  const handleBreadcrumbJumpTo = useCallback((index: number) => {
    breadcrumbs.jumpTo(index, nodesRef.current, breadcrumbNavigate)
  }, [breadcrumbs.jumpTo, breadcrumbNavigate])

  // Breadcrumb keyboard shortcuts: Cmd+[ back, Cmd+] forward
  useEffect(() => {
    if (!isAuthenticated) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!hasCommandModifier(e) || (e.key !== '[' && e.key !== ']')) return
      // Nothing moves behind a modal dialog (the help overlay lists these keys), but
      // the browser must not take them as its own Back / Forward and leave the app.
      if (modalOpen()) {
        e.preventDefault()
        return
      }
      if (shortcutsBlocked(e)) return

      e.preventDefault()
      if (e.key === '[') handleBreadcrumbBack()
      else handleBreadcrumbForward()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isAuthenticated, handleBreadcrumbBack, handleBreadcrumbForward])

  // --- Live pulse ---------------------------------------------------------
  // Four things drive the activity bus (lib/activity): the server's event
  // stream (LiveActivityPanel: stores, links, updates, recalls), a hop ripple
  // when a memory is selected, a pulse down a found path, and a flash of a
  // search's results in rank order.
  // GraphCanvas only reads the bus; nothing here re-renders the scene.

  // A ticker row may only select a memory that is actually drawn: in view,
  // and not hidden by time travel.
  const timeTravelVisible = timeTravel.isActive ? timeTravel.visibleNodes : null
  const tickerSelectableIds = useMemo(() => {
    if (!timeTravelVisible) return visibleNodeIds
    const shown = new Set<string>()
    visibleNodeIds.forEach((id) => {
      if (timeTravelVisible.has(id)) shown.add(id)
    })
    return shown
  }, [visibleNodeIds, timeTravelVisible])

  // Drawn and not dimmed by the tag filter: what a search or a live event may light.
  const tagVisible = tagCloud.hasActiveFilter ? tagCloud.filteredNodeIds : null
  const drawnIds = useMemo(() => {
    if (!tagVisible) return tickerSelectableIds
    const drawn = new Set<string>()
    tickerSelectableIds.forEach((id) => {
      if (tagVisible.has(id)) drawn.add(id)
    })
    return drawn
  }, [tickerSelectableIds, tagVisible])
  // Loaded, whether or not the max-importance filter draws it.
  const loadedIds = useMemo(
    () => (nodes === rawNodes ? visibleNodeIds : new Set(rawNodes.map((n) => n.id))),
    [nodes, rawNodes, visibleNodeIds],
  )

  // A recall opened from its ticker row. It takes the scene the way a search
  // does, so only one of them has it: opening a recall clears the search, the
  // selection and the path, and starting a search or a path closes the recall.
  // Selecting a memory is a look inside it: deselecting comes back.
  const openedRecall = useOpenRecall({ graph, loadedIds, drawnIds })
  const { recall: openRecall, open: showRecall, close: closeRecall } = openedRecall
  closeRecallRef.current = closeRecall
  const { cancelPathSelection } = pathfinding
  const handleToggleRecall = useCallback(
    (recall: RecallRef) => {
      if (recall === openRecall) {
        closeRecall()
        return
      }
      setSelectedNode(null)
      setSearchTerm('')
      cancelPathSelection()
      showRecall(recall)
    },
    [openRecall, closeRecall, showRecall, cancelPathSelection],
  )
  const pathActive = pathfinding.isSelectingTarget || pathfinding.targetId !== null
  useEffect(() => {
    if (pathActive) closeRecall()
  }, [pathActive, closeRecall])
  // Escape deselects first (useKeyboardNavigation), then closes the recall.
  const recallHasScene = openRecall !== null && !selectedNode
  useEffect(() => {
    if (!isAuthenticated || !recallHasScene) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || shortcutsBlocked(e) || hasCommandModifier(e)) return
      closeRecall()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isAuthenticated, recallHasScene, closeRecall])

  // A live event dims the scene unless a search or a path has it. It also does so
  // over a memory or a recall the user is looking into, once they have left it
  // alone for a while: then the viewer is being watched, not used.
  const liveSceneTaken = searchActive || pathActive
  const liveFocusKey = selectedNode?.id ?? openRecall

  // Goes up each time an activity row brings a memory up, also one that is
  // selected already: what a selection plays then plays again.
  const [selectionReplay, setSelectionReplay] = useState(0)
  const handleActivitySelect = useCallback(
    (id: string | null) => {
      if (id === null) {
        setSelectedNode(null)
        return
      }
      // Gentle re-target, like a direct click. The search-result "fly in and
      // frame" is far too close for a memory that only just landed.
      const node = nodesRef.current.find((n) => n.id === id)
      if (!node) return
      handleNodeSelect(node)
      // While a path is being picked the click was its far end, not a selection.
      if (pathfinding.isSelectingTarget) return
      // Unlike a click in the graph, which looks inside an open recall: only one
      // row can be pressed, so the recall's row lets go.
      closeRecall()
      setSelectionReplay((n) => n + 1)
    },
    [handleNodeSelect, pathfinding.isSelectingTarget, closeRecall],
  )
  // The selection effect does not run for a memory that is selected already, so
  // reopen the inspector (it can be dragged shut) and return the camera here. On
  // a new selection both have just been done, and doing them again changes nothing.
  useEffect(() => {
    const id = lastNavigatedIdRef.current
    if (selectionReplay === 0 || !id) return
    if (inspectorPanelRef.current?.isCollapsed()) inspectorPanelRef.current.resize(inspectorSizeRef.current)
    navigateForBookmarksRef.current?.(id)
  }, [selectionReplay])

  // prefers-reduced-motion: no travelling dots, no swell. Activity still shows
  // as a soft fade on the memory itself.
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => {
      activity.reducedMotion = query.matches
    }
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  // Hop ripple: selecting a memory sends a wave out along the links that are
  // actually drawn (same visibility rules as the edge renderer), one hop at a
  // time, and leaves them lit for as long as the memory is selected. The caption
  // says what it is: the graph neighbourhood. Recall does not work like this, and
  // nothing on screen may suggest it does. A path has its own light, so the
  // ripple's goes while there is one.
  const rippleId = selectedNode && !pathActive ? selectedNode.id : null
  const drawnLinksRef = useRef<() => GraphEdge[]>(() => [])
  drawnLinksRef.current = () =>
    filteredEdges.filter((e) => {
      if (!isRelationVisible(e.type, relationshipVisibility)) return false
      if (
        timeTravelVisible &&
        !(timeTravelVisible.has(e.source) && timeTravelVisible.has(e.target))
      )
        return false
      // The edge renderer keeps a link if EITHER end matches the tag filter.
      if (tagVisible && !tagVisible.has(e.source) && !tagVisible.has(e.target)) return false
      return true
    })
  const [rippleHops, setRippleHops] = useState<number[] | null>(null)
  useEffect(() => {
    // Whatever was being expanded belonged to the memory selected before.
    activity.cancelGroup(EXPAND_GROUP)
    if (!rippleId) {
      activity.cancelGroup(RIPPLE_GROUP)
      setRippleHops(null)
      return
    }
    const { hops, durationMs } = rippleFrom(rippleId, drawnLinksRef.current())
    setRippleHops(hops.length > 0 ? hops : null)
    const timer = window.setTimeout(() => setRippleHops(null), durationMs + 2500)
    return () => window.clearTimeout(timer)
  }, [rippleId, selectionReplay])

  // Memories joining from the inspector's "Expand into graph" play one after
  // another (lib/choreography). Set up before the graph has them.
  const expansionInAt = useRef(0)
  const { expand: expandGraph, nodeIds: graphNodeIds, edges: graphEdges } = graph
  const handleExpand = useCallback(
    (payload: ExpandPayload) => {
      // One thing lit at a time. The user is here: the live event gives way.
      activity.cancelGroup(LIVE_SPOTLIGHT_GROUP)
      const shown = (e: GraphEdge) => isRelationVisible(e.type, relationshipVisibility)
      const lastInMs = stageExpansion(payload.centerId, payload.nodes, payload.edges.filter(shown), {
        nodeIds: graphNodeIds,
        links: graphEdges.filter(shown),
      })
      expansionInAt.current = performance.now() + lastInMs
      expandGraph(payload)
    },
    [expandGraph, graphNodeIds, graphEdges, relationshipVisibility],
  )
  // Its memories may be in a new overview, where they are simply there.
  useEffect(() => activity.cancelGroup(EXPAND_GROUP), [data])

  // The links in view changed under a selection. Light the ones the memory has
  // now, once an expansion has drawn its own. Playing the timeline changes them
  // on every frame: a wait that is running is left to run and then reads the
  // latest, or it would start over each time and never get there.
  const rippleIdRef = useRef(rippleId)
  rippleIdRef.current = rippleId
  const rippleSyncTimer = useRef(0)
  useEffect(() => {
    if (rippleSyncTimer.current) return
    const sync = () => {
      const left = expansionInAt.current - performance.now()
      if (left > 0) {
        rippleSyncTimer.current = window.setTimeout(sync, left)
        return
      }
      rippleSyncTimer.current = 0
      if (rippleIdRef.current) syncRipple(rippleIdRef.current, drawnLinksRef.current())
    }
    rippleSyncTimer.current = window.setTimeout(sync, 150)
  }, [filteredEdges, relationshipVisibility, timeTravelVisible, tagVisible])
  useEffect(
    () => () => {
      window.clearTimeout(rippleSyncTimer.current)
      rippleSyncTimer.current = 0
    },
    [],
  )

  // Found path: one pulse runs it from source to target, so the direction of
  // the trace is visible. Keyed on the memories, not the path object, which is
  // new on every live link: re-runs only when another path is shown (stepping to
  // an alternative, or a hidden or new link rerouting it).
  const pathKey = pathfinding.currentPath?.path.map((step) => step.nodeId).join('\n') ?? ''
  useEffect(() => {
    if (!pathKey) {
      activity.cancelGroup(PATH_GROUP)
      return
    }
    pulsePath(pathKey.split('\n'))
  }, [pathKey])

  // Search results in the scene. `drawn` is every result that is on screen:
  // loaded, inside the timeline window and passing the tag filter. `lit` is
  // `drawn` narrowed by the list's type pills, using the type each list row
  // shows, so the list and the scene always narrow the same way. Null while
  // there is no answer (loading or failed): the scene then falls back to
  // loaded memories whose text contains the term.
  const searchScene = useMemo(() => {
    if (!recallData) return null
    const typeGate = searchTypeFilter.size > 0 ? searchTypeFilter : null
    const typeById = typeGate ? new Map(recallData.results.map((r) => [r.id, r.type])) : null
    const drawn: string[] = []
    const lit = new Set<string>()
    let hidden = 0
    for (const id of recallData.explain.order) {
      if (!loadedIds.has(id)) continue
      if (!drawnIds.has(id)) {
        hidden++
        continue
      }
      drawn.push(id)
      if (!typeGate || typeGate.has(typeById?.get(id) ?? '')) lit.add(id)
    }
    return { drawn, lit, hidden, total: recallData.explain.order.length }
  }, [recallData, searchTypeFilter, loadedIds, drawnIds])
  // Nothing to light, yet the scene stays dimmed: a search is loading, or the
  // type pills leave none of the drawn results. Without this the scene would
  // return to full brightness, as if every memory matched.
  const searchDimHold =
    searchPending || (!!searchScene && searchScene.drawn.length > 0 && searchScene.lit.size === 0)

  // When a search's results arrive, the best few that are lit flash once in
  // the server's order. It shows where the top answers sit. All flash equally
  // (brightness is not rank), no dots travel (nothing moved along a link), and
  // it plays once per search: not on a refetch, a type pill or a loaded result.
  const flashTerm = recallData ? recallTerm : ''
  const selectedId = selectedNode?.id ?? null
  const flashScope = useRef({ scene: searchScene, selectedId })
  flashScope.current = { scene: searchScene, selectedId }
  const flashIds = useRef<string[]>([])
  const [flashCount, setFlashCount] = useState(0)
  useEffect(() => {
    activity.cancelGroup(RECALL_GROUP)
    setFlashCount(0)
    flashIds.current = []
    const { scene, selectedId: selected } = flashScope.current
    // Reduced motion: the steady spotlight already marks the results.
    if (!flashTerm || !scene || selected || activity.reducedMotion) return
    const top = scene.drawn.filter((id) => scene.lit.has(id)).slice(0, RECALL_FLASH_MAX)
    if (top.length === 0) return
    flashIds.current = top
    top.forEach((id, i) => activity.fireNode(id, { delayMs: i * RECALL_STEP_MS, group: RECALL_GROUP }))
    setFlashCount(top.length)
    const timer = window.setTimeout(() => setFlashCount(0), top.length * RECALL_STEP_MS + 2500)
    return () => window.clearTimeout(timer)
  }, [flashTerm])
  // A filter that takes a flashing result out of the light ends the sequence.
  // The rest is not replayed: it plays once per search.
  useEffect(() => {
    if (!searchScene || flashIds.current.every((id) => searchScene.lit.has(id))) return
    // The ones still lit are fading: a later filter can take them out too.
    flashIds.current = flashIds.current.filter((id) => searchScene.lit.has(id))
    activity.cancelGroup(RECALL_GROUP, (id) => !searchScene.lit.has(id))
    setFlashCount(0)
  }, [searchScene])
  // Selecting a memory hands the scene to the hop ripple.
  useEffect(() => {
    if (!selectedId) return
    activity.cancelGroup(RECALL_GROUP)
    setFlashCount(0)
  }, [selectedId])

  if (!isAuthenticated) {
    return <TokenPrompt onSubmit={setToken} />
  }

  return (
    <div className="h-screen w-screen text-ink flex flex-col overflow-hidden">
      {/* Atmosphere — fixed gradient-mesh + contour grid + grain behind the
          transparent WebGL canvas and translucent glass rails (zero GPU cost).
          NOTE: this root div deliberately carries NO bg-* — an opaque full-bleed
          background here paints at stacking step 3 (in-flow block bg) and would
          occlude the z-index:-1 atmosphere at step 2. The base color sits on
          <html> (index.html); the atmosphere supplies the rest. */}
      <div className="atmosphere" aria-hidden="true" />

      {/* Top Bar */}
      <header className="reveal h-14 flex-shrink-0 glass border-b border-hairline flex items-center px-4 gap-4 z-50 overflow-x-auto overflow-y-hidden">
        <div className="flex items-center gap-2.5 pr-1 select-none">
          <span className="text-accent text-lg leading-none drop-shadow-[0_0_8px_var(--accent-glow)]" aria-hidden>
            ✦
          </span>
          <h1 className="font-display text-[1.15rem] font-medium tracking-tight text-ink">
            AutoMem
          </h1>
        </div>

        <SearchBar
          value={searchTerm}
          onChange={handleSearch}
          className="flex-1 max-w-xl min-w-[220px]"
          shortcutsEnabled={!shortcutsHelpOpen}
          clearOn={openRecall}
          chips={filterChips.chips}
          onRemoveChip={filterChips.removeChip}
          onClearAll={filterChips.clearAll}
          matchingCount={clientVisibleNodeCount}
          totalCount={nodes.length}
          searchActive={searchActive}
          searchResultCount={recall.data?.count}
          searchResultCapped={recall.data?.capped}
          searchLoading={recall.isLoading}
          recentSearches={recentSearches}
        />

        <StatsBar
          stats={data?.stats}
          isLoading={isLoading}
          inViewNodeCount={nodes.length}
          inViewEdgeCount={filteredEdges.length}
          clientVisibleCount={tagVisibleNodeCount}
          hasClientFilter={tagCloud.hasActiveFilter}
        />

        {/* Live activity toggle */}
        <button
          onClick={() => setLiveEnabled(!liveEnabled)}
          className={`
            inline-flex items-center justify-center h-9 w-9 rounded-lg transition-all duration-200
            ${liveEnabled
              ? 'bg-surface-2 text-accent shadow-elev-focus'
              : 'bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink'
            }
          `}
          title={liveEnabled ? 'Live activity ON. Click to stop following the store' : 'Follow the store live: new memories and links appear as they happen'}
          aria-label="Toggle live activity"
          aria-pressed={liveEnabled}
        >
          <Radio className="w-5 h-5" />
        </button>

        {/* Performance Mode Toggle */}
        <button
          onClick={() => setPerformanceMode(!performanceMode)}
          className={`
            inline-flex items-center justify-center h-9 w-9 rounded-lg transition-all duration-200
            ${performanceMode
              ? 'bg-surface-2 text-accent shadow-elev-focus'
              : 'bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink'
            }
          `}
          title={performanceMode ? 'Performance mode ON — click to enable effects' : 'Performance mode — disable bloom/vignette for faster rendering'}
          aria-label="Toggle performance mode"
          aria-pressed={performanceMode}
        >
          <BoltIcon className="w-5 h-5" />
        </button>

        {/* Gesture controls */}
        <button
          onClick={() => setGestureControlEnabled(!gestureControlEnabled)}
            className={`
              inline-flex items-center justify-center h-9 w-9 rounded-lg transition-all duration-200
              ${gestureControlEnabled
                ? 'bg-surface-2 text-accent shadow-elev-focus'
                : 'bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink'
              }
            `}
            title={gestureControlEnabled ? 'Hand gestures ON — click to disable' : 'Enable hand gestures (requires camera)'}
            aria-label="Toggle hand gestures"
            aria-pressed={gestureControlEnabled}
          >
            <HandIcon className="w-5 h-5" />
        </button>

        {/* Debug Overlay Toggle (only show when gestures are enabled) */}
        {gestureControlEnabled && (
          <button
            onClick={() => setDebugOverlayVisible(!debugOverlayVisible)}
            className={`
              inline-flex items-center justify-center h-9 w-9 rounded-lg transition-all duration-200
              ${debugOverlayVisible
                ? 'bg-surface-2 text-accent shadow-elev-focus'
                : 'bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink'
              }
            `}
            title={debugOverlayVisible ? 'Hide gesture debug overlay' : 'Show gesture debug overlay'}
            aria-label="Toggle gesture debug overlay"
            aria-pressed={debugOverlayVisible}
          >
            <BugIcon className="w-5 h-5" />
          </button>
        )}

        {/* Recording Indicator (when recording) */}
        {recording.isRecording && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-500/20 border border-red-500/50">
            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-red-400 text-sm font-medium">
              REC {Math.floor(recording.duration / 1000)}s ({recording.frameCount})
            </span>
          </div>
        )}

        {/* Playback Indicator (when playing) */}
        {playback.isPlaying && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-green-500/20 border border-green-500/50">
            <div className="w-2 h-2 rounded-full bg-green-500" />
            <span className="text-green-400 text-sm font-medium">
              PLAY {Math.floor(playback.currentTime / 1000)}s / {Math.floor(playback.duration / 1000)}s
            </span>
          </div>
        )}

        {/* Test Mode Indicator */}
        {isTestMode && !recording.isRecording && !playback.isPlaying && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-yellow-500/20 border border-yellow-500/50">
            <span className="text-yellow-400 text-sm font-medium">TEST MODE</span>
          </div>
        )}

        {/* Divider — separates interaction/dev toggles from utility actions */}
        <div className="w-px h-5 bg-hairline flex-shrink-0" aria-hidden="true" />

        <button
          onClick={() => setShortcutsHelpOpen(true)}
          className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink transition-all duration-200"
          title="Keyboard shortcuts (?)"
          aria-label="Open keyboard shortcuts help"
        >
          <Keyboard className="w-5 h-5" />
        </button>

        {/* Settings Panel Toggle */}
        <button
          onClick={() => setSettingsPanelOpen(!settingsPanelOpen)}
          className={`
            inline-flex items-center justify-center h-9 w-9 rounded-lg transition-all duration-200
            ${settingsPanelOpen
              ? 'bg-surface-2 text-accent shadow-elev-focus'
              : 'bg-white/5 hover:bg-white/10 text-ink-3 hover:text-ink'
            }
          `}
          title={settingsPanelOpen ? 'Hide settings' : 'Show graph settings'}
          aria-label="Toggle settings panel"
          aria-pressed={settingsPanelOpen}
        >
          <Settings className="w-5 h-5" />
        </button>
      </header>

      {/* Breadcrumbs (node selection history) */}
      <Breadcrumbs
        history={breadcrumbs.history}
        currentIndex={breadcrumbs.currentIndex}
        nodes={nodes}
        canGoBack={breadcrumbs.canGoBack}
        canGoForward={breadcrumbs.canGoForward}
        onGoBack={handleBreadcrumbBack}
        onGoForward={handleBreadcrumbForward}
        onJumpTo={handleBreadcrumbJumpTo}
      />

      {/* Main Content */}
      <div className="reveal flex-1 flex overflow-hidden" style={{ animationDelay: '90ms' }}>
        <PanelGroup direction="horizontal" className="flex-1">
          {/* Graph Canvas */}
          <Panel defaultSize={100} minSize={40}>
            <div ref={canvasContainerRef} className="h-full relative">
              {isLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-12 h-12 border-4 border-white/10 border-t-accent rounded-full animate-spin" />
                    <span className="text-ink-3">Loading memories...</span>
                  </div>
                </div>
              )}

              {error && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10">
                  <div className="glass p-6 rounded-xl max-w-md text-center">
                    {isAuthError ? (
                      <>
                        <div className="text-danger text-lg mb-2">Access denied</div>
                        <div className="text-ink-3 text-sm mb-4">
                          The server rejected this token. If you followed a shared
                          viewer link, ask for a new one — or enter credentials
                          yourself.
                        </div>
                        <div className="flex items-center justify-center gap-3">
                          <button
                            onClick={handleReenterCredentials}
                            className="px-4 py-2 bg-accent text-void hover:bg-white rounded-lg transition-colors"
                          >
                            Enter credentials
                          </button>
                          <button
                            onClick={() => refetch()}
                            className="px-4 py-2 bg-white/10 hover:bg-white/20 text-ink-2 rounded-lg transition-colors"
                          >
                            Retry
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-danger text-lg mb-2">Connection Error</div>
                        <div className="text-ink-3 text-sm mb-4">{(error as Error).message}</div>
                        <div className="flex items-center justify-center gap-3">
                          <button
                            onClick={() => refetch()}
                            className="px-4 py-2 bg-accent text-void hover:bg-white rounded-lg transition-colors"
                          >
                            Retry
                          </button>
                          {unusedLinkNote && (
                            <button
                              onClick={handleReenterCredentials}
                              className="px-4 py-2 bg-white/10 hover:bg-white/20 text-ink-2 rounded-lg transition-colors"
                            >
                              Enter credentials
                            </button>
                          )}
                        </div>
                      </>
                    )}
                    {unusedLinkNote && (
                      <div className="mt-4 text-ink-3 text-xs break-words">
                        Tried <span className="font-mono break-all">{unusedLinkNote.tried}</span>.
                        This link names{' '}
                        <span className="font-mono break-all">{unusedLinkNote.named}</span>, which
                        was not used.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Empty state — a successful load with zero nodes used to leave a
                  silent black canvas, indistinguishable from a crash. For brand-new
                  AutoMem deployments (empty store) this was the literal first
                  impression. */}
              {!isLoading && !error && data && nodes.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center z-10">
                  <div className="glass p-8 rounded-xl max-w-md text-center">
                    <span className="text-accent text-3xl leading-none" aria-hidden>
                      ✦
                    </span>
                    {data.stats.total_nodes === 0 ? (
                      <>
                        <div className="font-display text-lg text-ink mt-3 mb-2">
                          No memories yet
                        </div>
                        <div className="text-ink-3 text-sm mb-5">
                          Once your agent starts storing memories, they'll appear
                          here as a living graph.
                        </div>
                        <div className="flex items-center justify-center gap-3">
                          <button
                            onClick={() => refetch()}
                            className="px-4 py-2 bg-accent text-void hover:bg-white rounded-lg text-sm transition-colors"
                          >
                            Refresh
                          </button>
                          <a
                            href="https://github.com/verygoodplugins/automem"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-4 py-2 bg-white/10 hover:bg-white/20 text-ink-2 rounded-lg text-sm transition-colors"
                          >
                            Wire up an agent
                          </a>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-display text-lg text-ink mt-3 mb-2">
                          No memories match your filters
                        </div>
                        <div className="text-ink-3 text-sm mb-5">
                          {data.stats.total_nodes.toLocaleString()} memories are in
                          your store, but the current type and importance filters
                          exclude all of them.
                        </div>
                        <button
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              types: [],
                              importanceRange: [0, 1],
                            }))
                          }
                          className="px-4 py-2 bg-accent text-void hover:bg-white rounded-lg text-sm transition-colors"
                        >
                          Reset filters
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <GraphCanvas
                nodes={nodes}
                edges={filteredEdges}
                selectedNode={selectedNode}
                hoveredNode={hoveredNode}
                searchTerm={searchTerm}
                spotlightIds={(searchActive ? searchScene?.lit : openedRecall.scene?.lit) ?? null}
                searchDimHold={searchDimHold}
                recallOpen={recallHasScene}
                onNodeSelect={handleNodeSelect}
                onNodeHover={handleNodeHover}
                gestureControlEnabled={gestureControlEnabled}
                trackingSource={trackingSource}
                onGestureStateChange={handleGestureStateChange}
                onTrackingInfoChange={setTrackingInfo}
                performanceMode={performanceMode}
                forceConfig={forceConfig}
                displayConfig={displayConfig}
                clusterConfig={clusterConfig}
                relationshipVisibility={relationshipVisibility}
                typeColors={data?.meta?.type_colors}
                expansionAnchors={graph.expansionAnchors}
                newNodeIds={graph.newNodeIds}
                importanceScale={importanceScale}
                connectionScale={connectionScale}
                frontierCount={frontierCount}
                searchTypeFilter={searchTypeFilter}
                onReheatReady={handleReheatReady}
                onResetViewReady={handleResetViewReady}
                onLayoutNodesChange={handleLayoutNodesChange}
                onNavigateForBookmarks={(fn) => { navigateForBookmarksRef.current = fn }}
                pathNodeIds={pathfinding.pathNodeIds}
                pathEdgeKeys={pathfinding.pathEdgeKeys}
                pathSourceId={pathfinding.sourceId}
                pathTargetId={pathfinding.targetId}
                isPathSelecting={pathfinding.isSelectingTarget}
                timeTravelActive={timeTravel.isActive}
                timeTravelVisibleNodes={timeTravel.visibleNodes}
                tagFilteredNodeIds={tagCloud.filteredNodeIds}
                hasTagFilter={tagCloud.hasActiveFilter}
              />

              {/* Overlay row along the top of the canvas. Left: the live
                  activity ticker, then the hop-ripple caption. Right: the
                  legend, which wraps underneath when the canvas is too narrow
                  for both (inspector open on a small window). */}
              <div className="absolute top-4 left-4 right-4 z-40 flex flex-wrap items-start gap-2 pointer-events-none">
              <div className="flex flex-col items-start gap-2 max-w-full pointer-events-none [&>*]:pointer-events-auto">
              {liveEnabled && (
                <LiveActivityPanel
                  graph={graph}
                  snapshotKey={data}
                  minImportance={filters.importanceRange[0]}
                  types={filters.types}
                  overviewSize={filters.maxNodes}
                  selectableIds={tickerSelectableIds}
                  selectedId={selectedId}
                  onSelectNode={handleActivitySelect}
                  drawnIds={drawnIds}
                  sceneTaken={liveSceneTaken}
                  focusKey={liveFocusKey}
                  openRecall={openRecall}
                  onToggleRecall={handleToggleRecall}
                />
              )}

              {/* Hop-ripple caption (while a ripple plays) */}
              {rippleHops && (
                <div
                  className="glass rounded-pill shadow-elev-2 px-3 h-8 flex items-center gap-2 text-xs whitespace-nowrap"
                  title="Memories reached by following the links in view, one hop at a time. This is the graph neighbourhood. It is not how recall ranks results."
                  role="status"
                >
                  <span className="text-ink">Links from here</span>
                  {rippleHops.map((count, i) => (
                    <span key={i} className="text-ink-3 tabular-nums">
                      hop {i + 1}: <span className="text-ink-2">{count.toLocaleString()}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Opened recall: how much of it is in view, and a way to load the rest */}
              {!selectedNode && <RecallCaption opened={openedRecall} />}

              {/* Search caption: how much of the result set the scene shows */}
              {searchScene && !selectedNode && searchScene.total > 0 && (
                <div
                  className="glass rounded-2xl shadow-elev-2 px-3 py-1 min-h-8 max-w-full flex flex-wrap items-center gap-x-2 text-xs"
                  title="The search results that are loaded and drawn are lit. When results arrive, the best few of those flash once in the order the server ranked them. The order is the ranking, not a path: nothing travelled between them."
                  role="status"
                >
                  <span className="text-ink tabular-nums">
                    {searchScene.drawn.length.toLocaleString()} of {searchScene.total.toLocaleString()}{' '}
                    results in the graph
                  </span>
                  {searchScene.drawn.length === 0 && searchScene.hidden === 0 && (
                    <span className="text-ink-3">click one to load it</span>
                  )}
                  {searchScene.hidden > 0 && (
                    <span className="text-ink-3 tabular-nums">
                      {searchScene.hidden.toLocaleString()} hidden by filters
                    </span>
                  )}
                  {searchScene.lit.size < searchScene.drawn.length && (
                    <span className="text-ink-3 tabular-nums">
                      {searchScene.lit.size.toLocaleString()} of the chosen type
                    </span>
                  )}
                  {flashCount > 0 && (
                    <span className="text-ink-3 tabular-nums">
                      best {flashCount} in view flash in rank order
                    </span>
                  )}
                </div>
              )}
              </div>

              {/* Legend (top-right) */}
              <div className="ml-auto max-w-full pointer-events-auto">
                <Legend open={legendOpen} onToggle={() => setLegendOpen((o) => !o)} />
              </div>
              </div>

              {/* 2D Hand Overlay (on top of canvas, life-size) */}
              <Hand2DOverlay
                gestureState={gestureState}
                enabled={gestureControlEnabled}
                lock={handLock}
              />

              {/* Gesture Debug Overlay */}
              <GestureDebugOverlay
                gestureState={gestureState}
                visible={debugOverlayVisible && gestureControlEnabled}
              />

              {/* Hand Control Overlay (lock/grab metrics) */}
              <HandControlOverlay
                enabled={gestureControlEnabled}
                lock={handLock}
                source={trackingSource}
                onSourceChange={handleSourceChange}
                onResetView={handleResetView}
                iphoneConnected={trackingInfo.iphoneConnected}
                hasLiDAR={trackingInfo.hasLiDAR}
                iphoneUrl={trackingInfo.iphoneUrl}
                phoneConnected={trackingInfo.phoneConnected}
                bridgeIps={trackingInfo.bridgeIps}
                phonePort={trackingInfo.phonePort}
              />

              {/* Pathfinding Overlay */}
              <PathfindingOverlay
                isSelectingTarget={pathfinding.isSelectingTarget}
                sourceNode={pathSourceNode}
                targetNode={pathTargetNode}
                currentPath={pathfinding.currentPath}
                pathCount={pathfinding.pathCount}
                activePath={pathfinding.activePath}
                onNextPath={pathfinding.nextPath}
                onPreviousPath={pathfinding.previousPath}
                onCancel={pathfinding.cancelPathSelection}
                onClear={pathfinding.clearPath}
                hasHiddenTypes={Object.values(relationshipVisibility).includes(false)}
                visible={
                  pathfinding.isSelectingTarget ||
                  pathfinding.hasPath ||
                  // targetId set with no paths = search ran and found nothing
                  // among loaded memories — show the honest no-path card.
                  (pathfinding.targetId != null && !pathfinding.hasPath)
                }
              />

              {/* Time Travel Timeline */}
              <TimelineBar
                isActive={timeTravel.isActive}
                isPlaying={timeTravel.isPlaying}
                currentTime={timeTravel.currentTime}
                minTime={timeTravel.minTime}
                maxTime={timeTravel.maxTime}
                progress={timeTravel.progress}
                playbackSpeed={timeTravel.playbackSpeed}
                visibleCount={timeTravel.visibleCount}
                totalCount={timeTravel.totalCount}
                onToggleActive={timeTravel.toggleActive}
                onTogglePlay={timeTravel.togglePlay}
                onSetProgress={timeTravel.setProgress}
                onStepForward={timeTravel.stepForward}
                onStepBackward={timeTravel.stepBackward}
                onCycleSpeed={timeTravel.cycleSpeed}
                onGoToStart={timeTravel.goToStart}
                onGoToEnd={timeTravel.goToEnd}
              />

            </div>
          </Panel>

          {/* Resize Handle. The library finds it by its own hit test on the document,
              so pointer-events-none does not stop a grab at the window edge: disabled
              does. Only while there is nothing to show, because a memory whose panel
              was dragged shut can be pulled back out this way. And never mid-drag:
              the library would miss the release and ignore the next grab. So a panel
              that lost its memory mid-drag is closed on release instead. */}
          <PanelResizeHandle
            disabled={!inspectorUsable && !isInspectorDragging}
            tabIndex={inspectorUsable ? 0 : -1}
            onDragging={(dragging) => {
              setIsInspectorDragging(dragging)
              if (!dragging && !inspectorHasContent) inspectorPanelRef.current?.collapse()
            }}
            className={`w-1 bg-white/5 hover:bg-white/20 transition-colors cursor-col-resize ${!isInspectorOpen ? 'opacity-0 pointer-events-none focus-visible:opacity-100' : ''}`}
          />

          {/* Inspector Panel */}
          <Panel
            ref={inspectorPanelRef}
            collapsible
            collapsedSize={0}
            // Closed from the first render: the effect that opens it cannot close
            // it for us, because it first runs while the connect screen is up.
            defaultSize={0}
            minSize={15}
            maxSize={40}
            onExpand={() => setIsInspectorOpen(true)}
            onCollapse={() => setIsInspectorOpen(false)}
            // Keeps what is clipped inside the closed panel out of the Tab order.
            // Spread, because React 18's types do not know the attribute.
            {...(isInspectorOpen ? {} : { inert: '' })}
          >
            {/* Sidebar view derived from (selectedNode, searchTerm):
                 selected node → detail; else active search → results list; else empty. */}
            {!selectedNode && searchTerm.trim() ? (
              <SearchResultsList
                nodes={nodes}
                results={recallData?.results ?? EMPTY_NODES}
                count={recallData?.count}
                capped={recallData?.capped}
                explain={recallExplain}
                isLoading={recall.isLoading}
                isError={recall.isError}
                loadingId={loadingResultId}
                inGraphIds={visibleNodeIds}
                searchTerm={searchTerm}
                typeFilter={searchTypeFilter}
                onTypeFilterChange={setSearchTypeFilter}
                onSelect={handleRemoteResultSelect}
              />
            ) : (
              <Inspector
                key={selectedNode?.id ?? 'none'}
                node={selectedNode}
                onClose={() => setSelectedNode(null)}
                onNavigate={handleInspectorNavigate}
                onBackToResults={
                  selectedNode && searchTerm.trim()
                    ? () => setSelectedNode(null)
                    : undefined
                }
                onStartPathfinding={pathfinding.startPathSelection}
                isPathSelecting={pathfinding.isSelectingTarget}
                onTagClick={handleInspectorTagClick}
                onRelationshipTypeClick={handleRelationshipTypeClick}
                relationshipVisibility={relationshipVisibility}
                onExpand={handleExpand}
                existingNodeIds={visibleNodeIds}
                recallExplain={recallExplain}
                recallTerm={recallTerm}
              />
            )}
          </Panel>
        </PanelGroup>

        {/* Settings Panel (right-docked) */}
        <SettingsPanel
          isOpen={settingsPanelOpen}
          onClose={() => setSettingsPanelOpen(false)}
          filters={filters}
          onFiltersChange={handleFilterChange}
          storeSize={data?.stats.total_nodes}
          typeColors={data?.meta?.type_colors}
          forceConfig={forceConfig}
          onForceConfigChange={handleForceConfigChange}
          onReheat={handleReheat}
          onResetForces={handleResetForces}
          displayConfig={displayConfig}
          onDisplayConfigChange={handleDisplayConfigChange}
          clusterConfig={clusterConfig}
          onClusterConfigChange={handleClusterConfigChange}
          relationshipVisibility={relationshipVisibility}
          onRelationshipVisibilityChange={handleRelationshipVisibilityChange}
          relationshipCounts={relationshipCounts}
          graphRelationshipTypes={graphRelationshipTypes}
          soundEnabled={sound.settings.enabled}
          onSoundEnabledChange={sound.setEnabled}
          soundVolume={sound.settings.masterVolume}
          onSoundVolumeChange={sound.setMasterVolume}
          onResetAll={handleResetAllSettings}
          connection={connectionInfo}
          revealConnection={revealConnection}
          onDisconnect={handleReenterCredentials}
        />
      </div>

      {/* Tag Cloud (press 'T' to toggle) */}
      <TagCloud
        tags={tagCloud.tags}
        filteredTags={tagCloud.filteredTags}
        selectedTags={tagCloud.selectedTags}
        filterMode={tagCloud.filterMode}
        filteredCount={tagCloud.filteredNodeIds.size}
        totalCount={nodes.length}
        onToggleTag={tagCloud.toggleTag}
        onClearSelection={tagCloud.clearSelection}
        onToggleFilterMode={tagCloud.toggleFilterMode}
        onSearchChange={tagCloud.setSearchTerm}
        searchTerm={tagCloud.searchTerm}
        typeColors={data?.meta?.type_colors}
        visible={tagCloudVisible}
        onClose={() => setTagCloudVisible(false)}
      />

      <KeyboardShortcutsHelp
        open={shortcutsHelpOpen}
        onClose={() => setShortcutsHelpOpen(false)}
        shortcuts={shortcuts}
        modifierLabel={keyboardModifierLabel}
      />

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="fixed bottom-5 right-5 z-[95] flex items-center gap-3 rounded-lg border border-hairline bg-surface-1 px-3 py-2 text-sm text-ink shadow-xl"
        >
          <span>{statusMessage.text}</span>
          {statusMessage.action && (
            <button
              type="button"
              onClick={() => {
                // Cancel the auto-dismiss so it can't clear a LATER toast.
                if (statusTimeoutRef.current !== null) {
                  window.clearTimeout(statusTimeoutRef.current)
                  statusTimeoutRef.current = null
                }
                statusMessage.action!.onClick()
                setStatusMessage(null)
              }}
              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-accent text-xs font-medium transition-colors"
            >
              {statusMessage.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
