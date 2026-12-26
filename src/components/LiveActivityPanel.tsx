import { useEffect, useMemo, useState } from 'react'
import { getConnectionInfo } from '@/api/client'
import { SHOW_TEXT_KEY } from '@/hooks/useAuth'
import { useLiveActivity } from '@/hooks/useLiveActivity'
import { usePersistentState } from '@/hooks/usePersistentState'
import type { ExpandableGraph } from '@/hooks/useExpandableGraph'
import { activity } from '@/lib/activity'
import { memoryTitle } from '@/lib/memoryTitle'
import type { RecallRef } from '@/lib/streamEvents'
import { ActivityTicker, type PressedRow } from './ActivityTicker'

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
  /** The selected memory, however it was selected. */
  selectedId: string | null
  /** Select a memory and bring it up, also when it is selected already. Null deselects. */
  onSelectNode: (id: string | null) => void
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
  selectedId,
  onSelectNode,
  drawnIds,
  recallFlashIds,
  recallFocusKey,
  openRecall,
  onToggleRecall,
}: LiveActivityPanelProps) {
  // Pause is a "hold on a second" control, so it does not survive a reload.
  const [paused, setPaused] = useState(false)
  // Showing text does: this list is meant to be left open and read. What is kept
  // is the server it was switched on for, not just "on", because a link can open
  // the viewer on another store without a sign-out. That one starts hidden.
  const [shownFor, setShownFor] = usePersistentState<string | null>(SHOW_TEXT_KEY, null)
  const { serverUrl } = getConnectionInfo()
  const showText = shownFor === serverUrl
  const [collapsed, setCollapsed] = usePersistentState('automem_live_collapsed', false)

  // The row whose memory is selected. Known by its key, since two rows can name
  // the same memory. It lives here and not in App because keys start over when
  // this panel mounts again.
  const [pressed, setPressed] = useState<(PressedRow & { snapshotKey: unknown }) | null>(null)
  // Let go as soon as something else is selected, or nothing, or the overview is
  // replaced. Dropped for good, not just hidden: selecting the memory again some
  // other way must not press the row.
  if (pressed && (pressed.id !== selectedId || pressed.snapshotKey !== snapshotKey)) {
    setPressed(null)
  }
  const toggleMemory = (row: PressedRow) => {
    if (pressed?.key === row.key) {
      onSelectNode(null) // the press goes with the selection
      return
    }
    onSelectNode(row.id)
    setPressed({ ...row, snapshotKey })
  }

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
      onToggleShowText={() => setShownFor(showText ? null : serverUrl)}
      titleOf={titleOf}
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed((c) => !c)}
      nodeIds={selectableIds}
      pressed={pressed}
      onToggleMemory={toggleMemory}
      drawnIds={drawnIds}
      openRecall={openRecall}
      onToggleRecall={onToggleRecall}
    />
  )
}
