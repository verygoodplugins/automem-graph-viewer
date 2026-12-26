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

/** Straight pieces one curved link is drawn with. */
export const EDGE_SEGMENTS = 6

/**
 * Write an edge's curve as EDGE_SEGMENTS line pieces (two points each) into `out`
 * from `offset`, only the stretch between `from` and `to` (0..1, source to
 * target). The pieces are always cut from the same whole curve, so a link drawn
 * part of the way lies exactly on the one drawn whole. Allocation-free.
 */
export function writeEdgeArc(
  out: Float32Array,
  offset: number,
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
  from = 0,
  to = 1,
): void {
  edgeControlPoint(sx, sy, sz, tx, ty, tz, control)
  const [cx, cy, cz] = control
  for (let i = 0; i <= EDGE_SEGMENTS; i++) {
    const t = i / EDGE_SEGMENTS
    const u = 1 - t
    const w0 = u * u
    const w1 = 2 * u * t
    const w2 = t * t
    points[i * 3] = w0 * sx + w1 * cx + w2 * tx
    points[i * 3 + 1] = w0 * sy + w1 * cy + w2 * ty
    points[i * 3 + 2] = w0 * sz + w1 * cz + w2 * tz
  }
  let w = offset
  for (let i = 0; i < EDGE_SEGMENTS; i++) {
    // Outside the stretch a piece has no length, which draws nothing.
    const a = Math.min(Math.max(from * EDGE_SEGMENTS - i, 0), 1)
    const b = Math.min(Math.max(to * EDGE_SEGMENTS - i, 0), 1)
    for (let k = 0; k < 6; k++) {
      const p = points[i * 3 + (k % 3)]
      out[w++] = p + (points[i * 3 + 3 + (k % 3)] - p) * (k < 3 ? a : b)
    }
  }
}

const control = new Float32Array(3)
const points = new Float32Array((EDGE_SEGMENTS + 1) * 3)

/**
 * Key for "is there a drawn edge between these two nodes" lookups. Directed:
 * a caller that does not care about direction checks both orders.
 */
export function edgePairKey(a: string, b: string): string {
  return `${a}\n${b}`
}
