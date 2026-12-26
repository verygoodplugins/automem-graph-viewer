/**
 * How long the user has left the app alone. A click, a key or a scroll counts.
 * Moving the pointer does not: it moves when the desk is bumped.
 */

let lastAt = performance.now()
const listeners = new Set<(event: Event) => void>()

const note = (event: Event) => {
  lastAt = performance.now()
  listeners.forEach((listener) => listener(event))
}
for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
  window.addEventListener(type, note, { capture: true, passive: true })
}

/** Hear of everything the user does here. Returns what stops it. */
export function onUserAction(listener: (event: Event) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Time since the user last did something here, ms. */
export function idleFor(): number {
  return performance.now() - lastAt
}
