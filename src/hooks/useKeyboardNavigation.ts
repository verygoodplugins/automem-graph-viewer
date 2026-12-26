import { useEffect, useCallback, useRef, type MutableRefObject } from 'react'
import type { GraphNode, SimulationNode } from '../lib/types'
import { hasCommandModifier, shortcutsBlocked } from '../lib/shortcuts'

interface UseKeyboardNavigationOptions {
  /** Every memory in the graph, in the order `[` and `]` step through. */
  nodes: GraphNode[]
  /**
   * The same memories where the layout has moved them, read at key press. For
   * positions only: after an edit these copies can still hold the old text.
   */
  layoutNodesRef: MutableRefObject<SimulationNode[]>
  /** Ids time travel shows, the only ones a key may land on. Null: all of them. */
  shownIds: Set<string> | null
  selectedNode: GraphNode | null
  onNodeSelect: (node: GraphNode | null) => void
  onReheat?: () => void
  onResetView?: () => void
  onToggleSettings?: () => void
  onToggleLabels?: () => void
  onStartPathfinding?: () => void
  onCancelPathfinding?: () => void
  onShowHelp?: () => void
  isPathSelecting?: boolean
  /** Time travel is on: the timeline owns the left and right arrows. */
  timelineActive?: boolean
  enabled?: boolean
}

interface KeyboardShortcuts {
  [key: string]: {
    description: string
    action: () => void
  }
}

/**
 * Keyboard navigation for graph viewer
 * Provides Obsidian-style keyboard shortcuts
 */
export function useKeyboardNavigation({
  nodes,
  layoutNodesRef,
  shownIds,
  selectedNode,
  onNodeSelect,
  onReheat,
  onResetView,
  onToggleSettings,
  onToggleLabels,
  onStartPathfinding,
  onCancelPathfinding,
  onShowHelp,
  isPathSelecting,
  timelineActive = false,
  enabled = true,
}: UseKeyboardNavigationOptions) {
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  // Playback makes a new set every frame, so the key handler reads the latest.
  const shownIdsRef = useRef(shownIds)
  shownIdsRef.current = shownIds
  const isShown = useCallback((node: GraphNode) => shownIdsRef.current?.has(node.id) ?? true, [])

  const selectedRef = useRef(selectedNode)
  selectedRef.current = selectedNode

  // Find nearest node in a direction from the selected node
  const findNodeInDirection = useCallback(
    (direction: 'up' | 'down' | 'left' | 'right' | 'forward' | 'backward') => {
      const current = selectedRef.current

      if (!current) {
        // If no selection, select first node
        return nodesRef.current.find(isShown) ?? null
      }

      // From the full list: the selected memory may itself be hidden.
      const layoutNodes = layoutNodesRef.current
      const currentNode = layoutNodes.find((n) => n.id === current.id)
      if (!currentNode) return null

      const cx = currentNode.x ?? 0
      const cy = currentNode.y ?? 0
      const cz = currentNode.z ?? 0

      // Filter candidates based on direction
      const candidates = layoutNodes.filter((n) => {
        if (n.id === current.id || !isShown(n)) return false

        const nx = n.x ?? 0
        const ny = n.y ?? 0
        const nz = n.z ?? 0

        switch (direction) {
          case 'up':
            return ny > cy
          case 'down':
            return ny < cy
          case 'left':
            return nx < cx
          case 'right':
            return nx > cx
          case 'forward':
            return nz < cz
          case 'backward':
            return nz > cz
          default:
            return false
        }
      })

      if (candidates.length === 0) return null

      // Find nearest candidate
      let nearest = candidates[0]
      let minDist = Infinity

      for (const n of candidates) {
        const dx = (n.x ?? 0) - cx
        const dy = (n.y ?? 0) - cy
        const dz = (n.z ?? 0) - cz
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (dist < minDist) {
          minDist = dist
          nearest = n
        }
      }

      return nodesRef.current.find((n) => n.id === nearest.id) ?? null
    },
    [layoutNodesRef, isShown]
  )

  // Navigate to next/previous node in list order
  const navigateSequential = useCallback((direction: 'next' | 'previous') => {
    const allNodes = nodesRef.current
    const current = selectedRef.current

    if (!current) {
      const shown = allNodes.filter(isShown)
      return shown[direction === 'next' ? 0 : shown.length - 1] ?? null
    }

    // The index counts hidden memories too, so a selection that is hidden
    // itself still steps to its neighbours instead of starting over.
    const currentIndex = allNodes.findIndex((n) => n.id === current.id)
    if (currentIndex === -1) return allNodes.find(isShown) ?? null

    const step = direction === 'next' ? 1 : -1
    for (let i = 1; i <= allNodes.length; i++) {
      const node = allNodes[(currentIndex + i * step + allNodes.length) % allNodes.length]
      if (isShown(node)) return node
    }
    return null
  }, [isShown])

  // Keyboard event handler
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!enabled) return

      // Cmd/Ctrl+[ and ] are the breadcrumb shortcuts (App.tsx).
      if (shortcutsBlocked(event) || hasCommandModifier(event)) return

      // CapsLock flips the case of event.key, so letters are matched in lower
      // case and Shift is read from shiftKey.
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      if (timelineActive && (key === 'ArrowLeft' || key === 'ArrowRight')) return

      const shortcuts: KeyboardShortcuts = {
        // Navigation
        ArrowUp: {
          description: 'Navigate up',
          action: () => {
            const node = event.shiftKey
              ? findNodeInDirection('backward')
              : findNodeInDirection('up')
            if (node) onNodeSelect(node)
          },
        },
        ArrowDown: {
          description: 'Navigate down',
          action: () => {
            const node = event.shiftKey
              ? findNodeInDirection('forward')
              : findNodeInDirection('down')
            if (node) onNodeSelect(node)
          },
        },
        ArrowLeft: {
          description: 'Navigate left',
          action: () => {
            const node = findNodeInDirection('left')
            if (node) onNodeSelect(node)
          },
        },
        ArrowRight: {
          description: 'Navigate right',
          action: () => {
            const node = findNodeInDirection('right')
            if (node) onNodeSelect(node)
          },
        },
        '[': {
          description: 'Previous node',
          action: () => {
            const node = navigateSequential('previous')
            if (node) onNodeSelect(node)
          },
        },
        ']': {
          description: 'Next node',
          action: () => {
            const node = navigateSequential('next')
            if (node) onNodeSelect(node)
          },
        },

        // Selection
        Escape: {
          description: 'Deselect / Cancel pathfinding / Close recall',
          action: () => {
            // If pathfinding is in progress, cancel it first
            if (isPathSelecting) {
              onCancelPathfinding?.()
              return
            }
            onNodeSelect(null)
          },
        },

        // Pathfinding
        p: {
          description: 'Start pathfinding from selected node',
          action: () => {
            if (selectedRef.current) {
              onStartPathfinding?.()
            }
          },
        },

        // Actions
        r: {
          description: 'Reheat simulation / Shift: reset view',
          action: () => {
            if (event.shiftKey) {
              onResetView?.()
            } else {
              onReheat?.()
            }
          },
        },
        ',': {
          description: 'Toggle settings',
          action: () => {
            onToggleSettings?.()
          },
        },
        l: {
          description: 'Toggle labels',
          action: () => {
            onToggleLabels?.()
          },
        },

        // Help
        '?': {
          description: 'Show help',
          action: () => {
            onShowHelp?.()
          },
        },
      }

      const shortcut = shortcuts[key]
      if (shortcut) {
        shortcut.action()
      }
    },
    [enabled, findNodeInDirection, navigateSequential, onNodeSelect, onReheat, onResetView, onToggleSettings, onToggleLabels, onStartPathfinding, onCancelPathfinding, onShowHelp, isPathSelecting, timelineActive]
  )

  // Attach event listener
  useEffect(() => {
    if (!enabled) return

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [enabled, handleKeyDown])

  // Return shortcuts info for help display
  return {
    shortcuts: [
      { key: '↑↓←→', description: 'Navigate between nodes' },
      { key: 'Shift+↑↓', description: 'Navigate in Z axis' },
      { key: ']', description: 'Next node' },
      { key: '[', description: 'Previous node' },
      { key: 'Cmd+[', description: 'Back in selection history' },
      { key: 'Cmd+]', description: 'Forward in selection history' },
      { key: 'Esc', description: 'Deselect / Cancel pathfinding / Close recall' },
      { key: 'P', description: 'Find path from selected node' },
      { key: 'R', description: 'Reheat simulation' },
      { key: 'Shift+R', description: 'Reset view' },
      { key: ',', description: 'Toggle settings' },
      { key: 'L', description: 'Toggle labels' },
      { key: '?', description: 'Show help' },
    ],
  }
}
