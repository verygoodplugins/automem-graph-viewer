/**
 * How long the user has left the app alone. A click, a key or a scroll counts.
 * Moving the pointer does not: it moves when the desk is bumped.
 */

let lastAt = performance.now()

const note = () => {
  lastAt = performance.now()
}
for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
  window.addEventListener(type, note, { capture: true, passive: true })
}

/** Time since the user last did something here, ms. */
export function idleFor(): number {
  return performance.now() - lastAt
}
