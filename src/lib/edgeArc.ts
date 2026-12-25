/**
 * Shared geometry for the curved edges.
 *
 * Every edge is drawn as a shallow quadratic bezier (source → control → target)
 * bowed radially outward from the origin. Both the batched edge renderer and
 * the activity pulses that travel along edges sample this same curve — keeping
 * the math in one place is what keeps a pulse ON its edge.
 */

/** Arc depth as a fraction of edge length. */
export const EDGE_BOW = 0.12

/**
 * Write the bezier control point for the edge (s → t) into `out[0..2]`.
 * Allocation-free; callers pass a reused scratch array.
 */
export function edgeControlPoint(
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
  out: Float32Array | number[],
): void {
  // Midpoint + normalized edge direction.
  const mx = (sx + tx) * 0.5
  const my = (sy + ty) * 0.5
  const mz = (sz + tz) * 0.5
  let abx = tx - sx
  let aby = ty - sy
  let abz = tz - sz
  const len = Math.hypot(abx, aby, abz) || 1
  abx /= len
  aby /= len
  abz /= len

  // Bow the arc outward from the origin: the component of the radial
  // (midpoint) direction perpendicular to the edge. Fall back to a stable
  // perpendicular when the edge passes through / near the origin.
  const dot = mx * abx + my * aby + mz * abz
  let px = mx - abx * dot
  let py = my - aby * dot
  let pz = mz - abz * dot
  let plen = Math.hypot(px, py, pz)
  if (plen < 1e-3) {
    // The fallbacks are cross products with `ab`, so they flip when the edge
    // is read the other way round. Canonicalise the direction first: a pulse
    // travelling target → source must bow the same way as the drawn edge.
    const flip = abx < 0 || (abx === 0 && (aby < 0 || (aby === 0 && abz < 0))) ? -1 : 1
    const cbx = abx * flip
    const cby = aby * flip
    const cbz = abz * flip
    // cross(ab, worldUp)
    px = -cbz
    py = 0
    pz = cbx
    plen = Math.hypot(px, py, pz)
    if (plen < 1e-3) {
      // edge parallel to up → cross(ab, worldRight)
      px = 0
      py = cbz
      pz = -cby
      plen = Math.hypot(px, py, pz) || 1
    }
  }
  const bow = EDGE_BOW * len
  out[0] = mx + (px / plen) * bow
  out[1] = my + (py / plen) * bow
  out[2] = mz + (pz / plen) * bow
}

/**
 * Key for "is there a drawn edge between these two nodes" lookups. Directed:
 * a caller that does not care about direction checks both orders.
 */
export function edgePairKey(a: string, b: string): string {
  return `${a}\n${b}`
}
