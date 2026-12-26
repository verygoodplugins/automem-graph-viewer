import { useEffect, useRef } from 'react'
import { X, RotateCcw, Zap, Volume2 } from 'lucide-react'
import { SettingsSection } from './SettingsSection'
import { SliderControl } from './SliderControl'
import { RangeSliderControl } from './RangeSliderControl'
import { ToggleControl } from './ToggleControl'
import { DEFAULT_OVERVIEW_SIZE, MAX_OVERVIEW_SIZE } from '../../api/client'
import { getEdgeStyle } from '../../lib/edgeStyles'
import type {
  ForceConfig,
  DisplayConfig,
  ClusterConfig,
  ClusterMode,
  RelationType,
  RelationshipVisibility,
  MemoryType,
  FilterState,
} from '../../lib/types'

const OVERVIEW_SIZES = [500, 1000, DEFAULT_OVERVIEW_SIZE, 5000, 10000, MAX_OVERVIEW_SIZE]

const MEMORY_TYPES: MemoryType[] = [
  'Decision', 'Pattern', 'Preference', 'Style',
  'Habit', 'Insight', 'Context', 'Memory',
]

const CLUSTER_MODES: { value: ClusterMode; label: string; description: string }[] = [
  { value: 'none', label: 'None', description: 'No grouping applied' },
  { value: 'type', label: 'By Type', description: 'Groups memories by type (Decision, Pattern, Insight, etc.)' },
  { value: 'tags', label: 'By Tags', description: 'Groups memories sharing the same primary tag' },
  { value: 'semantic', label: 'Semantic', description: 'Groups strongly-connected memories by relationship strength' },
  { value: 'entity', label: 'By Entity', description: 'Groups memories by referenced entities (people, places, etc.)' },
]

interface SettingsPanelProps {
  isOpen: boolean
  onClose: () => void
  // Filter state
  filters: FilterState
  onFiltersChange: (filters: Partial<FilterState>) => void
  /** Memories in the whole store, once known. */
  storeSize?: number
  typeColors?: Record<string, string>
  // Force configuration
  forceConfig: ForceConfig
  onForceConfigChange: (config: Partial<ForceConfig>) => void
  onReheat: () => void
  onResetForces: () => void
  // Display settings
  displayConfig: DisplayConfig
  onDisplayConfigChange: (config: Partial<DisplayConfig>) => void
  // Clustering
  clusterConfig: ClusterConfig
  onClusterConfigChange: (config: Partial<ClusterConfig>) => void
  // Relationship visibility
  relationshipVisibility: RelationshipVisibility
  onRelationshipVisibilityChange: (visibility: Partial<RelationshipVisibility>) => void
  // Store-wide edge counts per relationship type (from /graph/stats by_relationship).
  // Optional: absent while stats load or if the server omits the breakdown.
  relationshipCounts?: Record<string, number>
  // Relationship types of the links in the current graph.
  graphRelationshipTypes: string[]
  // Audio settings
  soundEnabled: boolean
  onSoundEnabledChange: (enabled: boolean) => void
  soundVolume: number
  onSoundVolumeChange: (volume: number) => void
  // Reset every persisted setting (forces, display, clustering, relationships)
  onResetAll?: () => void
  // Connection visibility: which server, which token, how to sign out
  connection?: {
    serverUrl: string
    token: string | null
    tokenFromUrl: boolean
    unusedLinkServer: string | null
  }
  // Bumped to bring the Connection section into view (it is the last one).
  revealConnection?: number
  onDisconnect?: () => void
}

function maskToken(token: string | null): string {
  if (!token) return '—'
  if (token.length <= 8) return '••••'
  return `${token.slice(0, 4)}••••${token.slice(-4)}`
}

export function SettingsPanel({
  isOpen,
  onClose,
  filters,
  onFiltersChange,
  storeSize,
  typeColors = {},
  forceConfig,
  onForceConfigChange,
  onReheat,
  onResetForces,
  displayConfig,
  onDisplayConfigChange,
  clusterConfig,
  onClusterConfigChange,
  relationshipVisibility,
  onRelationshipVisibilityChange,
  relationshipCounts,
  graphRelationshipTypes,
  soundEnabled,
  onSoundEnabledChange,
  soundVolume,
  onSoundVolumeChange,
  onResetAll,
  connection,
  revealConnection = 0,
  onDisconnect,
}: SettingsPanelProps) {
  // Connection sits below six other sections. When the parent asks for it
  // (the "Details" action on the connection toast), open it and scroll it into
  // view once it is rendered. The section is keyed on the request count, so a
  // new request remounts it open even if the user had collapsed it.
  const connectionRef = useRef<HTMLDivElement>(null)
  const handledReveal = useRef(0)
  const connectionShown = isOpen && !!connection
  useEffect(() => {
    if (connectionShown && revealConnection !== handledReveal.current) {
      handledReveal.current = revealConnection
      connectionRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [revealConnection, connectionShown])

  if (!isOpen) return null

  const toggleType = (type: MemoryType) => {
    const types = filters.types.includes(type)
      ? filters.types.filter((t) => t !== type)
      : [...filters.types, type]
    onFiltersChange({ types })
  }

  return (
    <div className="h-full w-72 glass flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 flex items-center justify-between px-4 py-3 border-b border-white/5">
        <h2 className="font-display text-sm font-semibold text-ink">Graph Settings</h2>
        <div className="flex items-center gap-1">
          {onResetAll && (
            <button
              onClick={onResetAll}
              title="Reset every setting in this panel — physics, display, clustering, relationships, audio, tag mode — to defaults (settings persist across sessions). Filters are not affected."
              className="flex items-center gap-1 px-2 py-1.5 rounded text-xs text-ink-3 hover:text-ink hover:bg-white/10 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset all
            </button>
          )}
          <button
            onClick={onClose}
            aria-label="Close settings"
            className="p-2.5 rounded hover:bg-white/10 text-ink-3 hover:text-ink transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto">
        {/* Filters Section */}
        <SettingsSection title="Filters" defaultOpen={true}>
          {/* Memory Types */}
          <div className="space-y-1.5">
            <label className="text-xs text-ink-3">Memory Types</label>
            <div className="flex flex-wrap gap-1">
              {MEMORY_TYPES.map((type) => {
                const isSelected = filters.types.length === 0 || filters.types.includes(type)
                const color = typeColors[type] || '#94A3B8'
                return (
                  <button
                    key={type}
                    onClick={() => toggleType(type)}
                    className={`
                      flex items-center gap-1.5 px-2 py-1 rounded text-xs transition-all
                      ${isSelected
                        ? 'bg-white/10 text-ink-2'
                        : 'bg-white/5 text-ink-3 opacity-50'
                      }
                    `}
                  >
                    <div
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    {type}
                  </button>
                )
              })}
            </div>
            {filters.types.length > 0 && (
              <button
                onClick={() => onFiltersChange({ types: [] })}
                className="text-xs text-ink-3 hover:text-ink-2"
              >
                Clear filter
              </button>
            )}
          </div>

          <RangeSliderControl
            label="Importance Range"
            value={filters.importanceRange}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => onFiltersChange({ importanceRange: v })}
            formatValue={(v) => v.toFixed(2)}
          />

          <div className="space-y-1.5">
            <div id="overview-size" className="text-xs text-ink-3">
              Memories to show
            </div>
            <div role="group" aria-labelledby="overview-size" className="grid grid-cols-3 gap-1">
              {/* A size from `?cap=` gets a button too, so it can be picked again. */}
              {Array.from(new Set([...OVERVIEW_SIZES, filters.maxNodes]))
                .sort((a, b) => a - b)
                .map((n) => (
                <button
                  key={n}
                  onClick={() => onFiltersChange({ maxNodes: n })}
                  aria-pressed={filters.maxNodes === n}
                  className={`
                    py-1 text-xs rounded transition-colors
                    ${filters.maxNodes === n
                      ? 'bg-accent text-void'
                      : 'bg-white/5 text-ink-3 hover:bg-white/10'
                    }
                  `}
                >
                  {n === MAX_OVERVIEW_SIZE && !(storeSize && storeSize > n) ? 'All' : n.toLocaleString()}
                </button>
              ))}
            </div>
            <p className="text-[10px] leading-tight text-ink-3">
              Loads the most important memories first. Click any node to expand
              its full neighborhood.
              {filters.maxNodes > DEFAULT_OVERVIEW_SIZE &&
                ' A bigger graph takes longer to settle and wants a fast machine.'}
            </p>
          </div>
        </SettingsSection>

        {/* Display Section */}
        <SettingsSection title="Display" defaultOpen={true}>
          <ToggleControl
            label="Show Labels"
            checked={displayConfig.showLabels}
            onChange={(v) => onDisplayConfigChange({ showLabels: v })}
          />

          {displayConfig.showLabels && (
            <SliderControl
              label="Label Fade Distance"
              value={displayConfig.labelFadeDistance}
              min={20}
              max={200}
              step={10}
              onChange={(v) => onDisplayConfigChange({ labelFadeDistance: v })}
              formatValue={(v) => v.toFixed(0)}
            />
          )}

          <SliderControl
            label="Node Size"
            value={displayConfig.nodeSizeScale}
            min={0.5}
            max={2}
            step={0.1}
            onChange={(v) => onDisplayConfigChange({ nodeSizeScale: v })}
            formatValue={(v) => `${v.toFixed(1)}x`}
          />

          <SliderControl
            label="Link Opacity"
            value={displayConfig.linkOpacity}
            min={0.1}
            max={1}
            step={0.1}
            onChange={(v) => onDisplayConfigChange({ linkOpacity: v })}
            formatValue={(v) => `${Math.round(v * 100)}%`}
          />
        </SettingsSection>

        {/* Advanced — power-user controls below the fold */}
        <div className="px-4 pt-3 pb-1 border-t border-white/5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-4">
            Advanced
          </span>
        </div>

        {/* Relationships Section */}
        <SettingsSection title="Relationships" defaultOpen={false}>
          <div className="space-y-1">
            {/* Sort by store-wide count, most-used first, so the typing imbalance
                is obvious. Array.sort is stable, so a missing/empty counts map
                leaves the canonical RelationType order untouched (no flash-reorder
                while stats load). The graph can hold types this build does not know,
                so those get a row too. Such a type has no visibility key until it is
                toggled, and the canvas draws it until then, so missing means visible. */}
            {([
              ...new Set([
                ...Object.keys(relationshipVisibility),
                ...graphRelationshipTypes,
              ]),
            ] as RelationType[])
              .sort(
                (a, b) =>
                  (relationshipCounts?.[b] ?? 0) - (relationshipCounts?.[a] ?? 0),
              )
              .map((rel) => {
              const info = getEdgeStyle(rel)
              const isVisible = relationshipVisibility[rel] !== false
              const count = relationshipCounts?.[rel]
              return (
                <button
                  key={rel}
                  onClick={() => onRelationshipVisibilityChange({ [rel]: !isVisible })}
                  className={`
                    w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs transition-all
                    ${isVisible
                      ? 'bg-white/5 text-ink-2'
                      : 'text-ink-4'
                    }
                  `}
                >
                  <div className="w-4 h-0.5" style={{ backgroundColor: info.color }} />
                  <span className="flex-1 text-left">{info.label}</span>
                  {count != null && (
                    <span
                      className="font-mono tabular-nums text-ink-4"
                      title="Total relationships of this type in the store"
                    >
                      {count.toLocaleString()}
                    </span>
                  )}
                  <div
                    className={`w-3 h-3 rounded border transition-colors ${
                      isVisible
                        ? 'bg-accent border-accent'
                        : 'border-white/20'
                    }`}
                  >
                    {isVisible && (
                      <svg className="w-full h-full text-void" viewBox="0 0 12 12">
                        <path
                          d="M2 6l3 3 5-5"
                          stroke="currentColor"
                          strokeWidth="2"
                          fill="none"
                        />
                      </svg>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        </SettingsSection>

        {/* Clustering Section */}
        <SettingsSection title="Clustering" defaultOpen={false}>
          <div className="space-y-1.5">
            <label className="text-xs text-ink-3">Cluster Mode</label>
            <div className="grid grid-cols-2 gap-1">
              {CLUSTER_MODES.map(({ value, label }) => (
                <button
                  key={value}
                  onClick={() => onClusterConfigChange({ mode: value })}
                  className={`
                    py-1.5 text-xs rounded transition-colors
                    ${clusterConfig.mode === value
                      ? 'bg-accent text-void'
                      : 'bg-white/5 text-ink-3 hover:bg-white/10'
                    }
                  `}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[10px] text-ink-3 leading-relaxed">
            {CLUSTER_MODES.find(m => m.value === clusterConfig.mode)?.description}
          </p>

          {clusterConfig.mode !== 'none' && (
            <>
              <ToggleControl
                label="Show Boundaries"
                checked={clusterConfig.showBoundaries}
                onChange={(v) => onClusterConfigChange({ showBoundaries: v })}
                description="Nebula-style point clouds around clusters"
              />

              <ToggleControl
                label="Show Labels"
                checked={clusterConfig.showLabels}
                onChange={(v) => onClusterConfigChange({ showLabels: v })}
                description="Cluster names in the 3D scene"
              />

              <SliderControl
                label="Cluster Strength"
                value={clusterConfig.clusterStrength}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => onClusterConfigChange({ clusterStrength: v })}
                formatValue={(v) => v.toFixed(2)}
              />
            </>
          )}
        </SettingsSection>

        {/* Forces Section */}
        <SettingsSection title="Forces" defaultOpen={false}>
          <SliderControl
            label="Center Force"
            value={forceConfig.centerStrength}
            min={0.01}
            max={0.2}
            step={0.01}
            onChange={(v) => onForceConfigChange({ centerStrength: v })}
          />

          <SliderControl
            label="Repel Force"
            value={forceConfig.chargeStrength}
            min={-200}
            max={-20}
            step={10}
            onChange={(v) => onForceConfigChange({ chargeStrength: v })}
            formatValue={(v) => v.toFixed(0)}
          />

          <SliderControl
            label="Link Force"
            value={forceConfig.linkStrength}
            min={0.1}
            max={1}
            step={0.05}
            onChange={(v) => onForceConfigChange({ linkStrength: v })}
          />

          <SliderControl
            label="Link Distance"
            value={forceConfig.linkDistance}
            min={20}
            max={100}
            step={5}
            onChange={(v) => onForceConfigChange({ linkDistance: v })}
            formatValue={(v) => v.toFixed(0)}
          />

          <SliderControl
            label="Collision Radius"
            value={forceConfig.collisionRadius}
            min={1}
            max={4}
            step={0.25}
            onChange={(v) => onForceConfigChange({ collisionRadius: v })}
          />

          <div className="flex gap-2 pt-2">
            <button
              onClick={onReheat}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-accent hover:bg-white text-void text-xs rounded transition-colors"
            >
              <Zap className="w-3 h-3" />
              Reheat
            </button>
            <button
              onClick={onResetForces}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-white/10 hover:bg-white/20 text-ink-2 text-xs rounded transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </SettingsSection>

        {/* Audio Section */}
        <SettingsSection title="Audio" defaultOpen={false}>
          <div className="space-y-3">
            <ToggleControl
              label="Sound Effects"
              checked={soundEnabled}
              onChange={onSoundEnabledChange}
              description="Play sounds for interactions"
            />

            {soundEnabled && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-ink-3" />
                  <SliderControl
                    label="Master Volume"
                    value={soundVolume}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={onSoundVolumeChange}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                  />
                </div>

                <p className="text-[10px] text-ink-3 leading-relaxed">
                  Sounds include: node select, hover, zoom, search typing, and more.
                </p>
              </div>
            )}
          </div>
        </SettingsSection>

        {/* Connection Section — which server this session talks to, with which
            token, and how to sign out. Previously invisible: embedded sessions
            had no indication they were authenticated at all. */}
        {connection && (
          <SettingsSection
            key={revealConnection}
            title="Connection"
            defaultOpen={!!connection.unusedLinkServer || revealConnection > 0}
          >
            <div ref={connectionRef} className="space-y-2">
              <div className="space-y-1">
                <label className="text-xs text-ink-3">Server</label>
                <div className="font-mono text-xs text-ink-2 break-all bg-black/30 border border-white/10 rounded px-2 py-1.5">
                  {connection.serverUrl}
                </div>
                {connection.unusedLinkServer && (
                  <p className="text-[10px] text-ink-3 leading-relaxed break-words">
                    This link names{' '}
                    <span className="font-mono break-all">{connection.unusedLinkServer}</span>, which
                    was not used. A link's server has to be a full http(s) URL and come with a
                    token in the same link (<span className="font-mono">#token=</span>). A saved
                    token is sent only to the server shown above.
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label className="text-xs text-ink-3">API token</label>
                <div className="font-mono text-xs text-ink-2 bg-black/30 border border-white/10 rounded px-2 py-1.5">
                  {maskToken(connection.token)}
                </div>
                {connection.tokenFromUrl && (
                  <p className="text-[10px] text-ink-3 leading-relaxed">
                    Token provided by this page's URL (shared viewer link).
                  </p>
                )}
              </div>
              {onDisconnect && (
                <button
                  onClick={onDisconnect}
                  className="w-full py-2 bg-white/10 hover:bg-red-500/20 hover:text-red-400 text-ink-2 text-xs rounded transition-colors"
                >
                  Disconnect
                </button>
              )}
            </div>
          </SettingsSection>
        )}
      </div>
    </div>
  )
}
