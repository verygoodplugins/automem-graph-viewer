import { useEffect, type RefObject } from 'react'

/**
 * Keeps keyboard focus inside an overlay while it is open: moves it in, wraps Tab
 * at both ends, and gives it back on close. The overlay needs tabIndex={-1}.
 */
export function useModalFocus(ref: RefObject<HTMLElement>, open: boolean): void {
  useEffect(() => {
    const overlay = ref.current
    if (!open || !overlay) return

    const opener = document.activeElement
    overlay.focus()

    const wrapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const stops = overlay.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), a[href]',
      )
      if (stops.length === 0) return
      const first = stops[0]
      const last = stops[stops.length - 1]
      const at = document.activeElement
      const leaving =
        !overlay.contains(at) ||
        (event.shiftKey ? at === first || at === overlay : at === last)
      if (!leaving) return
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
    }

    document.addEventListener('keydown', wrapTab)
    return () => {
      document.removeEventListener('keydown', wrapTab)
      if (opener instanceof HTMLElement) opener.focus()
      // Opened with nothing focused, there is no control to give focus back to.
      // An overlay that is still fading out must not keep it: its search box
      // would go on taking every key as typing.
      const kept = document.activeElement
      if (kept instanceof HTMLElement && overlay.contains(kept)) kept.blur()
    }
  }, [ref, open])
}
