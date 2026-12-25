/**
 * Shared rules for the app shortcuts bound on `window`: App's own, node and
 * camera navigation, and time travel. The search box, tag cloud and help overlay
 * still handle their own keys.
 */

/** The help overlay (or any later modal dialog) is up. */
export function modalOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null
}

/**
 * True when no app shortcut may run for this key press: a focused control has
 * already used it (sliders and the panel resize handle call preventDefault),
 * the user is typing, or a modal dialog is open.
 */
export function shortcutsBlocked(event: KeyboardEvent): boolean {
  const target = event.target
  return (
    event.defaultPrevented ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    modalOpen()
  )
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
