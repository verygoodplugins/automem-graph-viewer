import { useState, useMemo } from 'react'
import { X, Clock, Tag, ArrowRight, Sparkles, Edit2, Save, Trash2, Route, Plus, ChevronDown, ChevronUp, Network, Check } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useGraphNeighbors } from '@/hooks/useGraphData'
import { updateMemory, deleteMemory } from '@/api/client'
import { RelationshipBadge, type Direction } from '@/components/RelationshipBadge'
import { RecallBreakdown } from '@/components/RecallBreakdown'
import { getEdgeStyle, CATEGORY_COLORS, type EdgeStyle } from '@/lib/edgeStyles'
import type { ExpandPayload } from '@/hooks/useExpandableGraph'
import type { GraphNode, RelationType, RelationshipVisibility } from '@/lib/types'
import type { RecallExplain } from '@/lib/recallExplain'

interface InspectorProps {
  node: GraphNode | null
  onClose: () => void
  onNavigate: (node: GraphNode) => void
  onStartPathfinding?: (nodeId: string) => void
  isPathSelecting?: boolean
  onTagClick?: (tag: string) => void
  onRelationshipTypeClick?: (type: RelationType) => void
  relationshipVisibility?: RelationshipVisibility
  /** Merge this node's fetched neighbors into the live graph. */
  onExpand?: (payload: ExpandPayload) => void
  /** Ids currently rendered, so we can show "Expanded" when nothing is new. */
  existingNodeIds?: Set<string>
  /** When set (a search is active), show a "← Back to results" link in the header. */
  onBackToResults?: () => void
  /** The active search's explanation. A node in it gets a "Why it was recalled" section. */
  recallExplain?: RecallExplain | null
  /** The term that explanation answers. */
  recallTerm?: string
}

const CATEGORY_LABELS: Record<EdgeStyle['category'], string> = {
  causal: 'Causal / Flow',
  temporal: 'Temporal',
  associative: 'Associative',
  conflict: 'Conflict',
  hierarchical: 'Hierarchy',
  inferred: 'Inferred / Other',
}

const DEFAULT_NEIGHBOR_LIMIT = 5

export function Inspector({
  node,
  onClose,
  onNavigate,
  onStartPathfinding,
  isPathSelecting,
  onTagClick,
  onRelationshipTypeClick,
  relationshipVisibility,
  onExpand,
  existingNodeIds,
  onBackToResults,
  recallExplain,
  recallTerm = '',
}: InspectorProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [editedImportance, setEditedImportance] = useState(0)
  const [showAllNeighbors, setShowAllNeighbors] = useState(false)
  const queryClient = useQueryClient()

  const { data: neighbors } = useGraphNeighbors(node?.id ?? null, {
    depth: 1,
    includeSemantic: true,
    semanticLimit: 5,
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: { importance?: number } }) =>
      updateMemory(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['graph'] })
      setIsEditing(false)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteMemory(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['graph'] })
      onClose()
    },
  })

  // Group neighbors by edge category
  const groupedNeighbors = useMemo(() => {
    if (!neighbors?.edges || !node) return null

    const groups = new Map<EdgeStyle['category'], {
      neighbors: Array<{
        neighbor: (typeof neighbors.graph_neighbors)[0]
        edge: (typeof neighbors.edges)[0]
        direction: Direction
      }>
    }>()

    for (const neighbor of neighbors.graph_neighbors) {
      const between = neighbors.edges.filter(
        (e) =>
          (e.source === node.id && e.target === neighbor.id) ||
          (e.target === node.id && e.source === neighbor.id)
      )
      // A pair often carries an inferred link as well as an authored one, in no
      // particular order. The authored one is what the row should name.
      const edge =
        between.find((e) => getEdgeStyle(e.type).category !== 'inferred') ?? between[0]
      if (!edge) continue

      const category = getEdgeStyle(edge.type).category

      // Determine direction
      const isOutgoing = edge.source === node.id
      // Bidirectional: the same relationship also runs the other way.
      const hasReverse = between.some((e) => e.type === edge.type && e.source === edge.target)
      const direction: Direction = (hasReverse)
        ? 'bidirectional'
        : isOutgoing
          ? 'outgoing'
          : 'incoming'

      if (!groups.has(category)) {
        groups.set(category, { neighbors: [] })
      }
      groups.get(category)!.neighbors.push({ neighbor, edge, direction })
    }

    // Inferred links go last, so they never push authored ones past the row limit.
    const inferred = groups.get('inferred')
    if (inferred) {
      groups.delete('inferred')
      groups.set('inferred', inferred)
    }
    return groups
  }, [neighbors, node])

  const handleStartEdit = () => {
    if (node) {
      setEditedImportance(node.importance)
      setIsEditing(true)
    }
  }

  const handleSave = () => {
    if (node) {
      updateMutation.mutate({
        id: node.id,
        updates: { importance: editedImportance },
      })
    }
  }

  const handleDelete = () => {
    if (node && confirm('Delete this memory? This cannot be undone.')) {
      deleteMutation.mutate(node.id)
    }
  }

  const handleTagClick = (tag: string) => {
    if (onTagClick) {
      onTagClick(tag)
    }
  }

  const handleExpandIntoGraph = () => {
    if (!node || !neighbors || !onExpand) return
    // Include the center so its edges never dangle and it always renders, even
    // when expanding a node reached by navigation that isn't in the graph yet.
    // Dedupe in the reducer makes this a no-op when the center is already present.
    onExpand({
      centerId: node.id,
      nodes: [neighbors.center, ...neighbors.graph_neighbors, ...neighbors.semantic_neighbors],
      edges: neighbors.edges,
    })
  }

  // Every type that links this node to a listed neighbor (for the filter strip),
  // inferred ones last. A pair can carry several links while its row names one,
  // and the canvas draws them all, so each needs its own toggle here.
  const uniqueEdgeTypes = useMemo(() => {
    if (!neighbors || !node) return []
    const listed = new Set(neighbors.graph_neighbors.map((n) => n.id))
    const types = new Set<RelationType>()
    for (const { source, target, type } of neighbors.edges) {
      const other = source === node.id ? target : target === node.id ? source : null
      if (other !== null && listed.has(other)) types.add(type)
    }
    const isInferred = (type: RelationType) => Number(getEdgeStyle(type).category === 'inferred')
    return Array.from(types).sort((a, b) => isInferred(a) - isInferred(b))
  }, [neighbors, node])

  const totalNeighborCount = neighbors?.graph_neighbors.length ?? 0

  // All fetched neighbor ids (graph + semantic) — the set that "Expand into graph"
  // would merge. Drives both the merge payload and the "already expanded" state.
  const neighborIds = useMemo(() => {
    if (!neighbors) return [] as string[]
    return [
      ...neighbors.graph_neighbors.map((n) => n.id),
      ...neighbors.semantic_neighbors.map((n) => n.id),
    ]
  }, [neighbors])

  // "Expanded" (button disabled) only when clicking would add nothing new — i.e.
  // the center itself and every neighbor are already on screen.
  const allExpanded = useMemo(() => {
    if (!node || neighborIds.length === 0 || !existingNodeIds) return false
    if (!existingNodeIds.has(node.id)) return false
    return neighborIds.every((id) => existingNodeIds.has(id))
  }, [node, neighborIds, existingNodeIds])

  // Pre-compute visible neighbor groups respecting the limit
  const visibleGroups = useMemo(() => {
    if (!groupedNeighbors) return []
    const limit = showAllNeighbors ? Infinity : DEFAULT_NEIGHBOR_LIMIT
    let rendered = 0
    const result: Array<{ category: EdgeStyle['category']; neighbors: Array<{ neighbor: GraphNode; edge: { type: RelationType; source: string; target: string; strength: number }; direction: Direction }> }> = []

    for (const [category, { neighbors: categoryNeighbors }] of groupedNeighbors) {
      if (rendered >= limit) break
      const remaining = limit - rendered
      const visible = categoryNeighbors.slice(0, remaining)
      rendered += visible.length
      result.push({ category, neighbors: visible })
    }
    return result
  }, [groupedNeighbors, showAllNeighbors])

  if (!node) {
    return (
      <div className="h-full glass flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center mb-4">
          <Sparkles className="w-8 h-8 text-ink-4" />
        </div>
        <h3 className="font-display text-lg font-medium text-ink-2 mb-2">No Memory Selected</h3>
        <p className="text-sm text-ink-3">
          Click a node in the graph to view its details
        </p>
      </div>
    )
  }

  const formattedDate = (() => {
    const date = new Date(node.timestamp)
    if (isNaN(date.getTime())) return 'Unknown'
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  })()

  return (
    <div className="h-full glass flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 p-4 border-b border-white/5">
        {onBackToResults && (
          <button
            onClick={onBackToResults}
            className="mb-2 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink-2 transition-colors"
          >
            ← Back to results
          </button>
        )}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <div
                className="w-3 h-3 rounded-full flex-shrink-0"
                style={{ backgroundColor: node.color }}
              />
              <span className="text-sm font-medium text-ink-2">{node.type}</span>
              <span className="text-xs text-ink-3">
                {(node.confidence * 100).toFixed(0)}% conf
              </span>
            </div>
            <div className="text-xs text-ink-3 font-mono truncate">{node.id}</div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close inspector"
            className="p-2.5 rounded-lg hover:bg-white/10 transition-colors text-ink-3 hover:text-ink-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Content */}
        <div>
          <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider mb-2">
            Content
          </h4>
          <p className="text-sm text-ink-2 leading-relaxed whitespace-pre-wrap">
            {node.content}
          </p>
        </div>

        {recallExplain?.byId[node.id] && (
          <RecallBreakdown
            explanation={recallExplain.byId[node.id]}
            explain={recallExplain}
            term={recallTerm}
          />
        )}

        {/* Tags — clickable */}
        {node.tags.length > 0 && (
          <div>
            <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider mb-2">
              Tags
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {node.tags.map((tag) => (
                onTagClick ? (
                  <button
                    key={tag}
                    onClick={() => handleTagClick(tag)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-white/5 rounded text-xs text-ink-2 hover:bg-white/15 hover:ring-1 hover:ring-white/20 transition-all cursor-pointer group"
                  >
                    <Tag className="w-3 h-3" />
                    {tag}
                    <Plus className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity text-ink-3" />
                  </button>
                ) : (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-white/5 rounded text-xs text-ink-2"
                  >
                    <Tag className="w-3 h-3" />
                    {tag}
                  </span>
                )
              ))}
            </div>
          </div>
        )}

        {/* Importance */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider">
              Importance
            </h4>
            {!isEditing ? (
              <button
                onClick={handleStartEdit}
                aria-label="Edit importance"
                className="p-2 rounded hover:bg-white/10 text-ink-3 hover:text-ink-2"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                onClick={handleSave}
                disabled={updateMutation.isPending}
                aria-label="Save importance"
                className="p-2 rounded hover:bg-white/10 text-accent hover:text-white"
              >
                <Save className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {isEditing ? (
            <div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={editedImportance}
                onChange={(e) => setEditedImportance(parseFloat(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
              <div className="text-right text-xs text-ink-3">
                {editedImportance.toFixed(2)}
              </div>
            </div>
          ) : (
            <div className="relative h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 rounded-full"
                style={{
                  width: `${node.importance * 100}%`,
                  backgroundColor: node.color,
                }}
              />
            </div>
          )}
          <div className="flex justify-between text-xs text-ink-3 mt-1">
            <span>Low</span>
            <span>{(node.importance * 100).toFixed(0)}%</span>
            <span>Critical</span>
          </div>
        </div>

        {/* Timestamp */}
        <div>
          <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider mb-2">
            Created
          </h4>
          <div className="flex items-center gap-2 text-sm text-ink-2">
            <Clock className="w-4 h-4 text-ink-3" />
            {formattedDate}
          </div>
        </div>

        {/* Graph Relationships — grouped by category with RelationshipBadge */}
        {groupedNeighbors && groupedNeighbors.size > 0 && (
          <div>
            <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider mb-2">
              Relationships ({totalNeighborCount})
            </h4>

            {/* Relationship type filter strip — standalone buttons, not nested */}
            {onRelationshipTypeClick && uniqueEdgeTypes.length > 1 && (
              <div className="flex flex-wrap gap-1 mb-2">
                {uniqueEdgeTypes.map((type) => {
                  const isVisible = relationshipVisibility
                    ? relationshipVisibility[type] !== false
                    : true
                  return (
                    <RelationshipBadge
                      key={type}
                      type={type}
                      direction="outgoing"
                      strength={1}
                      onClick={onRelationshipTypeClick}
                      isVisible={isVisible}
                    />
                  )
                })}
              </div>
            )}

            {visibleGroups.map(({ category, neighbors: visible }) => (
              <div key={category} className="mb-3">
                {/* Category header */}
                <div className="flex items-center gap-2 mb-1.5">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: CATEGORY_COLORS[category] }}
                  />
                  <span className="text-[10px] font-medium text-ink-3 uppercase tracking-wider">
                    {CATEGORY_LABELS[category]}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {visible.map(({ neighbor, edge, direction }) => {
                    const isVisible = relationshipVisibility
                      ? relationshipVisibility[edge.type] !== false
                      : true

                    return (
                      <div key={neighbor.id} className="flex items-start gap-1">
                        <button
                          type="button"
                          onClick={() => onNavigate(neighbor)}
                          className="flex-1 flex items-start gap-2 p-2 rounded-lg bg-white/5 hover:bg-white/10 transition-colors text-left group min-w-0"
                        >
                          <div
                            className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0"
                            style={{ backgroundColor: neighbor.color }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="mb-0.5">
                              {/* Render as span inside button to avoid nested buttons */}
                              <RelationshipBadge
                                type={edge.type}
                                direction={direction}
                                strength={edge.strength}
                                isVisible={isVisible}
                              />
                            </div>
                            <div className="text-sm text-ink-2 line-clamp-2">
                              {neighbor.content.slice(0, 80)}
                              {neighbor.content.length > 80 && '...'}
                            </div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-ink-4 group-hover:text-ink-3 flex-shrink-0" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}

            {/* Show more / less toggle */}
            {totalNeighborCount > DEFAULT_NEIGHBOR_LIMIT && (
              <button
                onClick={() => setShowAllNeighbors((prev) => !prev)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-ink-3 hover:text-ink-2 transition-colors"
              >
                {showAllNeighbors ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    Show fewer
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    Show all {totalNeighborCount}
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {/* Semantic Neighbors */}
        {neighbors?.semantic_neighbors && neighbors.semantic_neighbors.length > 0 && (
          <div>
            <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider mb-2">
              Similar Memories
            </h4>
            <div className="space-y-2">
              {neighbors.semantic_neighbors.map((neighbor) => (
                <button
                  key={neighbor.id}
                  onClick={() => onNavigate(neighbor)}
                  className="w-full flex items-start gap-2 p-2 rounded-lg bg-white/5 hover:bg-white/10 transition-colors text-left group"
                >
                  <div
                    className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0"
                    style={{ backgroundColor: neighbor.color }}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-xs text-ink-3">{neighbor.type}</span>
                      <span className="text-xs text-ok">
                        {(neighbor.similarity * 100).toFixed(0)}% similar
                      </span>
                    </div>
                    <div className="text-sm text-ink-2 line-clamp-2">
                      {neighbor.content.slice(0, 80)}
                      {neighbor.content.length > 80 && '...'}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-ink-4 group-hover:text-ink-3 flex-shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex-shrink-0 p-4 border-t border-white/5 space-y-2">
        {/* Expand into graph — merge this node's neighbors into the live graph */}
        {onExpand && neighborIds.length > 0 && (
          <button
            onClick={handleExpandIntoGraph}
            disabled={allExpanded}
            className={`w-full flex items-center justify-center gap-2 py-2 text-sm rounded-lg transition-colors ${
              allExpanded
                ? 'text-ink-3 bg-white/5 cursor-default'
                : 'text-accent hover:text-white hover:bg-white/10'
            }`}
          >
            {allExpanded ? (
              <>
                <Check className="w-4 h-4" />
                Expanded
              </>
            ) : (
              <>
                <Network className="w-4 h-4" />
                Expand into graph ({neighborIds.length})
              </>
            )}
          </button>
        )}

        {/* Find Path Button */}
        {onStartPathfinding && (
          <button
            onClick={() => onStartPathfinding(node.id)}
            disabled={isPathSelecting}
            className={`w-full flex items-center justify-center gap-2 py-2 text-sm rounded-lg transition-colors ${
              isPathSelecting
                ? 'text-cyan-400 bg-cyan-500/20 cursor-not-allowed'
                : 'text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10'
            }`}
          >
            <Route className="w-4 h-4" />
            {isPathSelecting ? 'Click destination node...' : 'Find Path To...'}
          </button>
        )}

        <button
          onClick={handleDelete}
          disabled={deleteMutation.isPending}
          className="w-full flex items-center justify-center gap-2 py-2 text-sm text-danger hover:bg-red-500/10 rounded-lg transition-colors"
        >
          <Trash2 className="w-4 h-4" />
          {deleteMutation.isPending ? 'Deleting...' : 'Delete Memory'}
        </button>
      </div>
    </div>
  )
}
