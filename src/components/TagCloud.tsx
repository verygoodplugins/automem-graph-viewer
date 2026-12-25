/**
 * TagCloud - Interactive floating tag cloud for filtering memories
 *
 * Features:
 * - Tags sized by frequency
 * - Colored by dominant memory type
 * - Click to select/deselect tags
 * - AND/OR filter mode toggle
 * - Search to filter visible tags
 * - Floating animation effect
 */

import { useState, useEffect, useMemo, useRef } from 'react'
import { X, Search, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react'
import { useModalFocus } from '../hooks/useModalFocus'
import type { TagData } from '../hooks/useTagCloud'
import { TYPE_COLORS } from '../lib/palette'

interface TagCloudProps {
  tags: TagData[]
  filteredTags: TagData[]
  selectedTags: Set<string>
  filterMode: 'AND' | 'OR'
  filteredCount: number
  totalCount: number
  onToggleTag: (tag: string) => void
  onClearSelection: () => void
  onToggleFilterMode: () => void
  onSearchChange: (term: string) => void
  searchTerm: string
  typeColors?: Record<string, string>
  visible: boolean
  onClose: () => void
}

export function TagCloud({
  filteredTags,
  selectedTags,
  filterMode,
  filteredCount,
  totalCount,
  onToggleTag,
  onClearSelection,
  onToggleFilterMode,
  onSearchChange,
  searchTerm,
  typeColors = {},
  visible,
  onClose,
}: TagCloudProps) {
  const [isAnimating, setIsAnimating] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // typeColors is the resolved canonical palette from the API chokepoint;
  // TYPE_COLORS backstops it before the first snapshot arrives.
  const colors = useMemo<Record<string, string>>(
    () => ({ ...TYPE_COLORS, ...typeColors }),
    [typeColors]
  )

  // Animate in/out
  useEffect(() => {
    if (visible) {
      setIsAnimating(true)
    }
  }, [visible])

  useModalFocus(containerRef, visible)

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && visible) {
        // Closing can drop aria-modal before the next window listener runs, and
        // that one would then take the same Escape as "deselect".
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [visible, onClose])

  if (!visible && !isAnimating) return null

  return (
    <div
      className={`
        fixed inset-0 z-50 flex items-center justify-center
        transition-all duration-300
        ${visible ? 'bg-black/50 backdrop-blur-sm' : 'bg-transparent pointer-events-none'}
      `}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        role="dialog"
        // Off while it fades out, so the shortcuts are back as soon as it closes.
        aria-modal={visible}
        aria-label="Tag cloud"
        className={`
          relative outline-none max-w-3xl w-full mx-4 max-h-[80vh]
          bg-surface-1 backdrop-blur-lg rounded-2xl
          border border-hairline shadow-2xl
          transition-all duration-300 ease-out
          ${visible ? 'opacity-100 scale-100' : 'opacity-0 scale-95'}
        `}
        onTransitionEnd={() => {
          if (!visible) setIsAnimating(false)
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-hairline">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-semibold text-ink">Tag Cloud</h2>
            {selectedTags.size > 0 && (
              <span className="px-2 py-0.5 bg-white/10 text-accent rounded-full text-sm">
                {selectedTags.size} selected
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Filter Mode Toggle */}
            <button
              onClick={onToggleFilterMode}
              className={`
                flex items-center gap-2 px-3 py-1.5 rounded-lg
                transition-colors text-sm font-medium
                ${filterMode === 'AND'
                  ? 'bg-white/10 text-accent border border-white/20'
                  : 'bg-white/10 text-ink-2 border border-white/10'}
              `}
              title={filterMode === 'AND' ? 'Nodes must have ALL selected tags' : 'Nodes must have ANY selected tag'}
            >
              {filterMode === 'AND' ? (
                <ToggleRight className="w-4 h-4" />
              ) : (
                <ToggleLeft className="w-4 h-4" />
              )}
              {filterMode}
            </button>

            {/* Clear Selection */}
            {selectedTags.size > 0 && (
              <button
                onClick={onClearSelection}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 text-ink-3 hover:text-ink transition-colors text-sm"
              >
                <Trash2 className="w-4 h-4" />
                Clear
              </button>
            )}

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-surface-2 text-ink-3 hover:text-ink transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="p-4 border-b border-hairline">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-3" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search tags..."
              className="w-full pl-10 pr-4 py-2 bg-surface-2 border border-hairline rounded-lg text-ink placeholder-ink-3 focus:outline-none focus:border-accent transition-colors"
            />
          </div>
        </div>

        {/* Tags */}
        <div className="p-4 overflow-y-auto max-h-[50vh]">
          {filteredTags.length === 0 ? (
            <div className="text-center text-ink-3 py-8">
              No tags found
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 justify-center">
              {filteredTags.map((tagData, index) => {
                const isSelected = selectedTags.has(tagData.tag)
                const color = colors[tagData.dominantType] || colors.Memory

                // Calculate font size based on frequency (0.75rem to 1.5rem)
                const fontSize = 0.75 + tagData.frequency * 0.75

                // Slight animation delay for staggered appearance
                const animationDelay = `${index * 20}ms`

                return (
                  <button
                    key={tagData.tag}
                    onClick={() => onToggleTag(tagData.tag)}
                    className={`
                      relative px-3 py-1.5 rounded-lg
                      transition-all duration-200 ease-out
                      hover:scale-105 hover:shadow-lg
                      ${isSelected
                        ? 'ring-2 ring-white/50 shadow-lg'
                        : 'hover:ring-1 hover:ring-white/20'}
                    `}
                    style={{
                      fontSize: `${fontSize}rem`,
                      backgroundColor: isSelected
                        ? color
                        : `${color}30`,
                      color: isSelected ? 'white' : color,
                      animationDelay,
                    }}
                    title={`${tagData.count} memor${tagData.count === 1 ? 'y' : 'ies'} • ${tagData.dominantType}`}
                  >
                    <span className="relative z-10">{tagData.tag}</span>
                    {/* Count badge */}
                    <span
                      className={`
                        absolute -top-1 -right-1 min-w-[1.25rem] h-5
                        flex items-center justify-center
                        text-xs font-medium rounded-full
                        ${isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-surface-2 text-ink-3'}
                      `}
                    >
                      {tagData.count}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer - Results count */}
        <div className="p-4 border-t border-hairline">
          <div className="flex items-center justify-between text-sm text-ink-3">
            <span>
              {filteredTags.length} tag{filteredTags.length !== 1 ? 's' : ''} shown
            </span>
            {selectedTags.size > 0 && (
              <span className="text-accent">
                {filteredCount} of {totalCount} memories match
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
