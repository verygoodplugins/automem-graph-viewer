import { useEffect, useRef } from 'react'
import { Keyboard, X } from 'lucide-react'
import { useModalFocus } from '../hooks/useModalFocus'

interface ShortcutItem {
  key: string
  description: string
}

interface KeyboardShortcutsHelpProps {
  open: boolean
  onClose: () => void
  shortcuts: ShortcutItem[]
  modifierLabel: string
}

export function KeyboardShortcutsHelp({
  open,
  onClose,
  shortcuts,
  modifierLabel,
}: KeyboardShortcutsHelpProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalFocus(dialogRef, open)

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="keyboard-shortcuts-title"
      className="fixed inset-0 z-[90] outline-none flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-hairline bg-surface-1 shadow-elev-2">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <div className="flex items-center gap-2 text-ink-2">
            <Keyboard className="h-4 w-4 text-accent" />
            <h2 id="keyboard-shortcuts-title" className="font-display text-sm font-semibold">Keyboard Shortcuts</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-ink-3 transition-colors hover:bg-white/10 hover:text-ink"
            aria-label="Close keyboard shortcuts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {shortcuts.map((shortcut) => (
              <div
                key={shortcut.key}
                className="flex items-center justify-between rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2"
              >
                <span className="text-sm text-ink-2">{shortcut.description}</span>
                <kbd className="rounded border border-white/15 bg-black/30 px-2 py-0.5 font-mono text-xs text-ink-2">
                  {shortcut.key.replace(/Cmd/g, modifierLabel)}
                </kbd>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-lg border border-white/5 bg-white/[0.02] p-3 text-xs text-ink-3">
            Additional controls: press <kbd className="font-mono text-ink-2">T</kbd> for tag cloud.
          </div>
        </div>
      </div>
    </div>
  )
}
