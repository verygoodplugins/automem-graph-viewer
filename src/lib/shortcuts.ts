/**
 * Shared rules for the app shortcuts bound on `window`: App's own, node and
 * camera navigation, time travel, and the two that focus the search box. The tag
 * cloud and help overlay still handle their own Escape.
 */

/** A modal dialog is up: the help overlay, or the tag cloud (not while it fades out). */
export function modalOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null
}

/** The keys a native slider moves with. Nothing is typed into it, so the rest are free. */
const SLIDER_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/**
 * True when this key press belongs to the focused control: it has already used
 * it (the importance range thumbs and the panel resize handle call
 * preventDefault), it is a slider that moves with it, or the user is typing.
 */
export function keyTakenByFocus(event: KeyboardEvent): boolean {
  const target = event.target
  if (event.defaultPrevented) return true
  if (target instanceof HTMLInputElement) {
    return target.type !== 'range' || SLIDER_KEYS.has(event.key)
  }
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

/**
 * True when no app shortcut may run for this key press: the focused control
 * takes it, or a modal dialog is open.
 */
export function shortcutsBlocked(event: KeyboardEvent): boolean {
  return keyTakenByFocus(event) || modalOpen()
}

/** Space belongs to a focused button or link. Letters and arrows do not. */
export function spacePressesTarget(event: KeyboardEvent): boolean {
  return (
    event.target instanceof Element &&
    event.target.closest('button, a[href], summary, [role="button"]') !== null
  )
}

/**
 * Cmd or Ctrl is held. AltGr does not count: many layouts need it to type "["
 * and "]", and Windows can report it as Ctrl+Alt. For the same reason, never
 * test altKey in a shortcut (Option types them on some Mac layouts).
 */
export function hasCommandModifier(event: KeyboardEvent): boolean {
  return event.metaKey || (event.ctrlKey && !event.getModifierState('AltGraph'))
}
