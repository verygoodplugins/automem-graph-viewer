/**
 * Light: how important a memory is, relative to what is loaded.
 *
 * Resting light is meant to rank memories against each other (size is how
 * connected they are, see lib/connectionScale). The raw 0..1 importance cannot
 * do that on a real store: the overview is the top slice by importance, so 2,000
 * memories out of 15,000 can all sit between 0.90 and 1.00 and every node comes
 * out equally bright.
 *
 * So the scale is the overview's own range. The lowest importance the
 * overview loaded maps to 0, the highest to 1, linearly, and anything merged
 * in later (an expansion, a live arrival) is placed on that same scale and
 * clamped. The range only changes when the overview does, or when the
 * max-importance filter cuts its top off (App.tsx), so exploring never
 * rescales what is already on screen.
 */

/** [lowest, highest] importance in the overview the graph was loaded from. */
export type ImportanceRange = readonly [number, number]

/** A range narrower than this has no contrast worth drawing. */
const MIN_SPAN = 0.02

export function importanceRangeOf(
  nodes: readonly { importance: number }[] | null | undefined,
): ImportanceRange | null {
  if (!nodes || nodes.length === 0) return null
  let lo = Infinity
  let hi = -Infinity
  for (const n of nodes) {
    const v = n.importance
    if (!Number.isFinite(v)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi >= lo ? [lo, hi] : null
}

/**
 * Where `importance` sits in `range`, 0..1. With no range (nothing loaded
 * yet) it is the raw importance; with a flat one, everything is mid-scale.
 */
export function relativeImportance(
  importance: number,
  range: ImportanceRange | null | undefined,
): number {
  const v = importance > 1 ? 1 : importance > 0 ? importance : 0
  if (!range) return v
  const span = range[1] - range[0]
  // The tolerance keeps a span of exactly 0.02 on the contrast side whichever
  // way its subtraction rounds (0.94 - 0.92 is 0.0199999...).
  if (span < MIN_SPAN - 1e-9) return 0.5
  const t = (v - range[0]) / span
  return t < 0 ? 0 : t > 1 ? 1 : t
}

/** Resting light of the least important memory in view. Dimming goes below it. */
export const RESTING_BRIGHTNESS_FLOOR = 0.5
/** And of the most important one. Below a search match (2.6), which must stand out. */
const RESTING_BRIGHTNESS_TOP = 2.3
/** Below 1: more of the contrast goes to the lower half, where most of an overview sits. */
const RESTING_CURVE = 0.8

/**
 * Resting light for a `relativeImportance()`. The eye compares light by ratio, so
 * the scale is one of ratios: a real overview holds a few round importances (0.90,
 * 0.92, 0.95, 1.00), and each is drawn at least 1.4 times as bright as the one
 * below it. Adding light instead (a square law, before) left the lower ones alike.
 */
export function restingBrightness(relative: number): number {
  const i = relative > 1 ? 1 : relative > 0 ? relative : 0
  return (
    RESTING_BRIGHTNESS_FLOOR *
    Math.pow(RESTING_BRIGHTNESS_TOP / RESTING_BRIGHTNESS_FLOOR, Math.pow(i, RESTING_CURVE))
  )
}

/** Linear luminance a colour needs to glow at full light. A little over amber's, the lightest type. */
const HALO_LUMINANCE = 0.48

/**
 * A halo is light over a threshold of LUMINANCE, and at the same light an indigo
 * has less than half the luminance of an amber. Left alone, the hue would decide
 * who glows: the most important Decision would and the most important Memory
 * would not. This is how much white evens a colour out, 0..1. White and not more
 * light, because more light clips a blue to cyan and a violet to pink, and hue
 * says which type a memory is.
 */
export function haloTint(luminance: number): number {
  if (!(luminance >= 0) || luminance >= HALO_LUMINANCE) return 0
  return (HALO_LUMINANCE - luminance) / (1 - luminance)
}
