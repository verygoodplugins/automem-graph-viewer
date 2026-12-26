import { useEffect, useMemo, useState } from 'react'
import { useLiveActivity } from '@/hooks/useLiveActivity'
import { usePersistentState } from '@/hooks/usePersistentState'
import type { ExpandableGraph } from '@/hooks/useExpandableGraph'
import { activity } from '@/lib/activity'
import { memoryTitle } from '@/lib/memoryTitle'
import type { RecallRef } from '@/lib/streamEvents'
import { ActivityTicker } from './ActivityTicker'

/**
 * Owns the live activity stream and its ticker.
 *
 * It is a component of its own (not a hook call in App) for one reason: the
 * stream updates state several times a second on a busy store, and App
 * re-rendering means the whole canvas tree re-renders with it. Here an event
 * re-renders the ticker and nothing else. The scene is driven through the
 * activity bus and the graph reducer, neither of which needs a React render
 * per event.
 *
 * Mounted only while live is switched on and the user is signed in; unmounting
 * closes the stream.
 */
interface LiveActivityPanelProps {
  graph: ExpandableGraph
  /** The overview snapshot object (see useLiveActivity). */
  snapshotKey: unknown
  minImportance: number
  types: readonly string[]
  /** Memories a ticker row may select: in view and not hidden. */
  selectableIds: ReadonlySet<string>
  onSelectNode: (id: string) => void
  /** Memories that are drawn and not dimmed: what "in view" counts for a recall. */
  drawnIds: ReadonlySet<string>
  /** `drawnIds` while a recall may flash them, null while a search or a path has the scene. */
  recallFlashIds: ReadonlySet<string> | null
  /** The memory or recall the user is looking into: a recall waits until they are idle. */
  recallFocusKey: unknown
  openRecall: RecallRef | null
  onToggleRecall: (recall: RecallRef) => void
}

export function LiveActivityPanel({
  graph,
  snapshotKey,
  minImportance,
  types,
  selectableIds,
  onSelectNode,
  drawnIds,
  recallFlashIds,
  recallFocusKey,
  openRecall,
  onToggleRecall,
}: LiveActivityPanelProps) {
  // Pause is a "hold on a second" control, so it does not survive a reload.
  const [paused, setPaused] = useState(false)
  // Neither does revealing memory text: a screen share next week must not
  // start with last week's reveal still on.
  const [showText, setShowText] = useState(false)
  const [collapsed, setCollapsed] = usePersistentState('automem_live_collapsed', false)

  // The same switch names a recall's results on the graph.
  useEffect(() => {
    activity.setTitles(showText)
    return () => activity.setTitles(false)
  }, [showText])
  const contentById = useMemo(
    () => (showText ? new Map(graph.nodes.map((n) => [n.id, n.content])) : null),
    [showText, graph.nodes],
  )
  const titleOf = (id: string) => {
    const content = contentById?.get(id)
    return content && memoryTitle(content)
  }

  const live = useLiveActivity({
    enabled: true,
    paused,
    graph,
    snapshotKey,
    minImportance,
    types,
    recallFlashIds,
    focusKey: recallFocusKey,
  })

  return (
    <ActivityTicker
      status={live.status}
      items={live.items}
      heldCount={live.heldCount}
      heldOverflow={live.heldOverflow}
      paused={paused}
      onTogglePaused={() => setPaused((p) => !p)}
      showText={showText}
      onToggleShowText={() => setShowText((v) => !v)}
      titleOf={titleOf}
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed((c) => !c)}
      nodeIds={selectableIds}
      onSelectNode={onSelectNode}
      drawnIds={drawnIds}
      openRecall={openRecall}
      onToggleRecall={onToggleRecall}
    />
  )
}
