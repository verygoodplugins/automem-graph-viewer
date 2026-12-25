import { useState } from 'react'
import { useLiveActivity } from '@/hooks/useLiveActivity'
import { usePersistentState } from '@/hooks/usePersistentState'
import type { ExpandableGraph } from '@/hooks/useExpandableGraph'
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
}

export function LiveActivityPanel({
  graph,
  snapshotKey,
  minImportance,
  types,
  selectableIds,
  onSelectNode,
}: LiveActivityPanelProps) {
  // Pause is a "hold on a second" control, so it does not survive a reload.
  const [paused, setPaused] = useState(false)
  // Neither does revealing memory text: a screen share next week must not
  // start with last week's reveal still on.
  const [showText, setShowText] = useState(false)
  const [collapsed, setCollapsed] = usePersistentState('automem_live_collapsed', false)

  const live = useLiveActivity({
    enabled: true,
    paused,
    graph,
    snapshotKey,
    minImportance,
    types,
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
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed((c) => !c)}
      nodeIds={selectableIds}
      onSelectNode={onSelectNode}
    />
  )
}
