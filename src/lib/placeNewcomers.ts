import type { GraphEdge, SimulationNode } from '@/lib/types'

/**
 * Finds a spot for memories that join a graph whose layout has already
 * settled, without moving anything that is already there.
 *
 * Running the simulation again would do it too, but every force in it acts on
 * every node: the whole cloud shifts under a camera that has not moved, and
 * 2,000 nodes of physics on the main thread is a visible stall. So the
 * newcomers are placed on their own, in one synchronous step. Each one starts
 * on the open side of the memory it belongs to, at the length its link would
 * have in the simulation, and then the newcomers alone are relaxed against
 * their links, the memories around them and each other.
 *
 * Pure, and the same input always gives the same output: whatever looks random
 * is derived from the memory's id.
 */

export interface Point {
  x: number
  y: number
  z: number
}

export interface PlaceNewcomersOptions {
  /** The settled memories. Only read. */
  placed: readonly SimulationNode[]
  newcomers: readonly { id: string }[]
  /** Every edge in view. Only the ones that touch a newcomer are used. */
  edges: readonly GraphEdge[]
  /**
   * newcomerId → id of the memory it was brought in from. A hint for where to
   * start: links to memories already in view say more, and win.
   */
  expansionAnchors?: ReadonlyMap<string, string>
  /** nodeId → anchor of its cluster, one shared object per cluster. */
  clusterAnchors?: ReadonlyMap<string, Point>
  /** Radius a memory is drawn with (lib/connectionScale). */
  radiusOf: (id: string) => number
  linkDistance: number
  collisionRadius: number
}

/** Length a link settles at when nothing else pulls on it. The simulation uses it too. */
export function linkRestLength(strength: number, linkDistance: number): number {
  return linkDistance + (1 - strength) * linkDistance
}

/** Two memories overlap when they are closer than the sum of these. The simulation uses it too. */
export function collideRadius(radius: number, collisionRadius: number): number {
  return radius * collisionRadius
}

// Room a newcomer likes to have around it, as a fraction of the link distance.
// 0.6 gives about 30 at the default 50, close to the spacing between
// neighbours that the full simulation settles at without clusters.
const ELBOW_ROOM = 0.6
// Directions tried around the starting memory, spread evenly over the sphere.
const DIRECTIONS = 32
const RELAX_STEPS = 24
// Who is close enough to push back is looked up once in this many steps. A
// newcomer moves little in between, and overlaps are settled exactly at the end.
const LOOKUP_EVERY = 6
const SEPARATE_STEPS = 12
// Kept between two memories on top of their collide radii, so that rounding
// never turns "just touching" into an overlap.
const SKIN = 0.05

const LATTICE: Point[] = Array.from({ length: DIRECTIONS }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / DIRECTIONS
  const ring = Math.sqrt(1 - z * z)
  const theta = Math.PI * (1 + Math.sqrt(5)) * i
  return { x: ring * Math.cos(theta), y: ring * Math.sin(theta), z }
})

/** Math.hypot guards against overflow at several times the cost. */
function norm(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z)
}

/** A small random source seeded from an id (FNV-1a into mulberry32). */
function randomFrom(id: string): () => number {
  let state = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    state = Math.imul(state ^ id.charCodeAt(i), 0x01000193)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The lattice turned to a random orientation, so siblings do not line up. */
function turnedLattice(random: () => number): Point[] {
  const w = random() * 2 - 1
  const ring = Math.sqrt(1 - w * w)
  const theta = random() * Math.PI * 2
  const spin = random() * Math.PI * 2
  const axis = { x: ring * Math.cos(theta), y: ring * Math.sin(theta), z: w }
  // Two vectors that complete a basis with `axis`.
  const len = norm(axis.x, axis.y, 0)
  const u = len > 1e-6 ? { x: -axis.y / len, y: axis.x / len, z: 0 } : { x: 1, y: 0, z: 0 }
  const v = {
    x: axis.y * u.z - axis.z * u.y,
    y: axis.z * u.x - axis.x * u.z,
    z: axis.x * u.y - axis.y * u.x,
  }
  const cos = Math.cos(spin)
  const sin = Math.sin(spin)
  return LATTICE.map((d) => {
    const a = d.x * cos - d.y * sin
    const b = d.x * sin + d.y * cos
    return {
      x: a * u.x + b * v.x + d.z * axis.x,
      y: a * u.y + b * v.y + d.z * axis.y,
      z: a * u.z + b * v.z + d.z * axis.z,
    }
  })
}

/** Points by coordinate, shared by the grids below. */
interface Bodies {
  x: Float64Array
  y: Float64Array
  z: Float64Array
  /** Collide radius. */
  r: Float64Array
}

/**
 * Spatial hash over some of the bodies. `near` returns every one within a cell
 * size of the point (and some that are further away).
 */
class Grid {
  private readonly heads: Int32Array
  private readonly next: Int32Array
  private readonly cells: Int32Array
  private readonly mask: number

  constructor(
    private readonly bodies: Bodies,
    private readonly cell: number,
    /** First body index this grid may hold, and how many there are from there. */
    private readonly first: number,
    count: number,
  ) {
    let size = 16
    while (size < count * 2) size *= 2
    this.mask = size - 1
    this.heads = new Int32Array(size).fill(-1)
    this.next = new Int32Array(count)
    this.cells = new Int32Array(count * 3)
  }

  clear() {
    this.heads.fill(-1)
  }

  private slot(cx: number, cy: number, cz: number): number {
    return (
      (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & this.mask
    )
  }

  add(index: number) {
    const { x, y, z } = this.bodies
    const i = index - this.first
    const cx = Math.floor(x[index] / this.cell)
    const cy = Math.floor(y[index] / this.cell)
    const cz = Math.floor(z[index] / this.cell)
    this.cells[i * 3] = cx
    this.cells[i * 3 + 1] = cy
    this.cells[i * 3 + 2] = cz
    const slot = this.slot(cx, cy, cz)
    this.next[i] = this.heads[slot]
    this.heads[slot] = i
  }

  /** Appends the body indices around a point to `out`. */
  near(px: number, py: number, pz: number, out: number[]) {
    const { cells, heads, next } = this
    const cx = Math.floor(px / this.cell)
    const cy = Math.floor(py / this.cell)
    const cz = Math.floor(pz / this.cell)
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iy = cy - 1; iy <= cy + 1; iy++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          for (let i = heads[this.slot(ix, iy, iz)]; i !== -1; i = next[i]) {
            // Different cells can share a slot. Without this check a body
            // could be returned twice.
            if (cells[i * 3] === ix && cells[i * 3 + 1] === iy && cells[i * 3 + 2] === iz) {
              out.push(i + this.first)
            }
          }
        }
      }
    }
  }
}

interface Tie {
  /** Body index of the other end. */
  to: number
  rest: number
  weight: number
}

/** One position per newcomer, in the order given. */
export function placeNewcomers({
  placed,
  newcomers,
  edges,
  expansionAnchors,
  clusterAnchors,
  radiusOf,
  linkDistance,
  collisionRadius,
}: PlaceNewcomersOptions): Point[] {
  const count = newcomers.length
  if (count === 0) return []

  // Bodies 0..first-1 are the settled memories, the newcomers follow.
  const first = placed.length
  const total = first + count
  const bodies: Bodies = {
    x: new Float64Array(total),
    y: new Float64Array(total),
    z: new Float64Array(total),
    r: new Float64Array(total),
  }
  const { x, y, z, r } = bodies
  let largest = 0
  const setRadius = (i: number, id: string) => {
    r[i] = collideRadius(radiusOf(id), collisionRadius)
    if (r[i] > largest) largest = r[i]
  }

  // `ready` = has a position. A settled memory without a usable one is left
  // out of everything, so it cannot pull a newcomer to NaN.
  const ready = new Uint8Array(total)
  let centerX = 0
  let centerY = 0
  let centerZ = 0
  let settled = 0
  for (let i = 0; i < first; i++) {
    const n = placed[i]
    setRadius(i, n.id)
    x[i] = n.x ?? NaN
    y[i] = n.y ?? NaN
    z[i] = n.z ?? NaN
    if (!Number.isFinite(x[i] + y[i] + z[i])) continue
    ready[i] = 1
    settled++
    centerX += x[i]
    centerY += y[i]
    centerZ += z[i]
  }
  if (settled > 0) {
    centerX /= settled
    centerY /= settled
    centerZ /= settled
  }

  const newcomerIndex = new Map<string, number>()
  newcomers.forEach((n, i) => {
    newcomerIndex.set(n.id, first + i)
    setRadius(first + i, n.id)
  })

  // --- Ties: what each newcomer wants to be near ---------------------------
  const touching = edges.filter(
    (e) => e.source !== e.target && (newcomerIndex.has(e.source) || newcomerIndex.has(e.target)),
  )
  const wanted = new Set<string>()
  for (const e of touching) wanted.add(e.source).add(e.target)
  for (const n of newcomers) {
    const anchorId = expansionAnchors?.get(n.id)
    if (anchorId) wanted.add(anchorId)
  }
  const indexOf = new Map(newcomerIndex)
  for (let i = 0; i < first; i++) {
    if (ready[i] && wanted.has(placed[i].id)) indexOf.set(placed[i].id, i)
  }

  const ties: Tie[][] = newcomers.map(() => [])
  for (const e of touching) {
    const a = indexOf.get(e.source)
    const b = indexOf.get(e.target)
    if (a === undefined || b === undefined) continue
    const strength = Number.isFinite(e.strength) ? Math.min(1, Math.max(0, e.strength)) : 0.5
    const rest = linkRestLength(strength, linkDistance)
    // Never zero: a weak link is still the best clue to where this belongs.
    const weight = Math.max(0.05, strength)
    if (a >= first) ties[a - first].push({ to: b, rest, weight })
    if (b >= first) ties[b - first].push({ to: a, rest, weight })
  }
  newcomers.forEach((n, i) => {
    if (ties[i].some((t) => t.to < first)) return
    const anchorId = expansionAnchors?.get(n.id)
    const to = anchorId === undefined ? undefined : indexOf.get(anchorId)
    // A search result from outside the view is its own anchor: no clue there.
    if (to === undefined || to === first + i || ties[i].some((t) => t.to === to)) return
    ties[i].push({ to, rest: linkRestLength(0.5, linkDistance), weight: 0.5 })
  })

  // --- Neighbour lookup ------------------------------------------------------
  const room = Math.max(1, linkDistance * ELBOW_ROOM)
  // One cell covers the longest distance anything below asks about.
  const cell = room + 2 * largest + SKIN
  const settledGrid = new Grid(bodies, cell, 0, first)
  for (let i = 0; i < first; i++) if (ready[i]) settledGrid.add(i)
  const newcomerGrid = new Grid(bodies, cell, first, count)
  const regrid = () => {
    newcomerGrid.clear()
    for (let i = first; i < total; i++) if (ready[i]) newcomerGrid.add(i)
  }
  const found: number[] = []
  const lookAround = (px: number, py: number, pz: number) => {
    found.length = 0
    settledGrid.near(px, py, pz, found)
    newcomerGrid.near(px, py, pz, found)
    return found
  }
  /** Free distance between body `self`, if it stood here, and its nearest neighbour, up to `room`. */
  const clearance = (self: number, px: number, py: number, pz: number) => {
    let least = room
    for (const j of lookAround(px, py, pz)) {
      if (j === self) continue
      const gap = norm(px - x[j], py - y[j], pz - z[j]) - r[self] - r[j]
      if (gap < least) least = gap
    }
    return least
  }
  /** Nearest spot to the given one with at least `gap` free around it. */
  const findRoom = (self: number, from: Point, gap: number, directions: Point[]): Point => {
    if (clearance(self, from.x, from.y, from.z) >= gap) return from
    // The graph is finite, so a ring far enough out is always clear.
    const step = Math.max(r[self], cell / 4)
    for (let ring = step; ; ring += step) {
      for (const d of directions) {
        const px = from.x + d.x * ring
        const py = from.y + d.y * ring
        const pz = from.z + d.z * ring
        if (clearance(self, px, py, pz) >= gap) return { x: px, y: py, z: pz }
      }
    }
  }

  // --- Which way to go -------------------------------------------------------
  // Where each cluster really is. Its anchor will not do: anchors are worked
  // out again on every append and can shift, while the settled members stay.
  let lobes: Map<Point, Point & { size: number }> | null = null
  const lobeOf = (anchor: Point): Point => {
    if (!lobes) {
      lobes = new Map()
      for (let i = 0; i < first; i++) {
        const a = ready[i] ? clusterAnchors?.get(placed[i].id) : undefined
        if (!a) continue
        const lobe = lobes.get(a)
        if (lobe) {
          lobe.x += x[i]
          lobe.y += y[i]
          lobe.z += z[i]
          lobe.size++
        } else {
          lobes.set(a, { x: x[i], y: y[i], z: z[i], size: 1 })
        }
      }
      lobes.forEach((lobe) => {
        lobe.x /= lobe.size
        lobe.y /= lobe.size
        lobe.z /= lobe.size
      })
    }
    return lobes.get(anchor) ?? anchor
  }

  // The open side of a memory: away from the crowd, nearer memories counting
  // for more. Its length says how lopsided the crowd is, from 0 (surrounded,
  // any side will do) to 1 (out on the rim).
  const openSides = new Map<number, Point>()
  const openSide = (index: number): Point => {
    const known = openSides.get(index)
    if (known) return known
    const soft = linkDistance * linkDistance
    let sx = 0
    let sy = 0
    let sz = 0
    let sum = 0
    for (let j = 0; j < first; j++) {
      if (j === index || !ready[j]) continue
      const dx = x[index] - x[j]
      const dy = y[index] - y[j]
      const dz = z[index] - z[j]
      const d2 = dx * dx + dy * dy + dz * dz
      const pull = 1 / ((d2 + soft) * Math.sqrt(d2 + soft))
      sx += dx * pull
      sy += dy * pull
      sz += dz * pull
      sum += Math.sqrt(d2) * pull
    }
    const side = { x: 0, y: 0, z: 0 }
    const length = norm(sx, sy, sz)
    if (length > 1e-12) {
      const lean = Math.min(1, (2 * length) / sum) / length
      side.x = sx * lean
      side.y = sy * lean
      side.z = sz * lean
    }
    openSides.set(index, side)
    return side
  }

  // --- First guess, working outwards from what is already on screen ---------
  const settle = (self: number, at: Point) => {
    x[self] = at.x
    y[self] = at.y
    z[self] = at.z
    ready[self] = 1
    newcomerGrid.add(self)
  }

  /** Beside the memory it is tied to most strongly. */
  const placeTied = (self: number, own: Tie[]) => {
    const id = newcomers[self - first].id
    const random = randomFrom(id)
    const base = own.reduce((best, t) => (t.weight > best.weight ? t : best))
    // Links of equal strength would otherwise all end on one perfect sphere.
    const reach = base.rest * (0.88 + 0.24 * random())

    let side = openSide(base.to)
    const anchor = clusterAnchors?.get(id)
    const baseId = base.to < first ? placed[base.to].id : newcomers[base.to - first].id
    if (anchor && clusterAnchors?.get(baseId) !== anchor) {
      // It belongs to another cluster than its neighbour: sit on that side.
      const lobe = lobeOf(anchor)
      const dx = lobe.x - x[base.to]
      const dy = lobe.y - y[base.to]
      const dz = lobe.z - z[base.to]
      const length = norm(dx, dy, dz)
      if (length > 1e-6) side = { x: dx / length, y: dy / length, z: dz / length }
    }

    let best: Point | null = null
    let bestScore = -Infinity
    for (const d of turnedLattice(random)) {
      const px = x[base.to] + d.x * reach
      const py = y[base.to] + d.y * reach
      const pz = z[base.to] + d.z * reach
      let strain = 0
      let weights = 0
      for (const t of own) {
        const length = norm(px - x[t.to], py - y[t.to], pz - z[t.to])
        strain += (t.weight * Math.abs(length - t.rest)) / t.rest
        weights += t.weight
      }
      const lean =
        0.8 * (d.x * side.x + d.y * side.y + d.z * side.z) - 0.5 * (strain / weights)
      // Free space adds at most 1. Looking it up is the slow part, so skip it
      // for a direction that could not win anyway.
      if (lean + 1 <= bestScore) continue
      const free = clearance(self, px, py, pz) / room
      const score = lean + (free < 0 ? free * 4 : free)
      if (score > bestScore) {
        bestScore = score
        best = { x: px, y: py, z: pz }
      }
    }
    settle(self, best!)
  }

  /** Nothing in view to go by: join its cluster, or the body of the cloud. */
  const placeLoose = (self: number) => {
    const id = newcomers[self - first].id
    const random = randomFrom(id)
    const directions = turnedLattice(random)
    const anchor = clusterAnchors?.get(id)
    let from: Point
    if (anchor) {
      from = lobeOf(anchor)
    } else {
      let distance = 0
      for (let i = 0; i < first; i++) {
        if (ready[i]) distance += norm(x[i] - centerX, y[i] - centerY, z[i] - centerZ)
      }
      distance /= Math.max(1, settled)
      from = {
        x: centerX + directions[0].x * distance,
        y: centerY + directions[0].y * distance,
        z: centerZ + directions[0].z * distance,
      }
    }
    settle(self, findRoom(self, from, room / 2, directions))
  }

  const queue: number[] = []
  const queued = new Uint8Array(count)
  const enqueue = (i: number) => {
    if (queued[i]) return
    queued[i] = 1
    queue.push(i)
  }
  ties.forEach((own, i) => {
    if (own.some((t) => ready[t.to])) enqueue(i)
  })
  // Who can go once a newcomer has its spot. Read off the ties and not the
  // links, because an expansion anchor ties one way only.
  const followers: number[][] = newcomers.map(() => [])
  ties.forEach((own, i) => {
    for (const t of own) if (t.to >= first) followers[t.to - first].push(i)
  })
  let nextLoose = 0
  for (let done = 0; done < count; done++) {
    if (done === queue.length) {
      while (queued[nextLoose]) nextLoose++
      enqueue(nextLoose)
    }
    const i = queue[done]
    const own = ties[i].filter((t) => ready[t.to])
    if (own.length > 0) placeTied(first + i, own)
    else placeLoose(first + i)
    followers[i].forEach(enqueue)
  }

  // --- Relax the newcomers, and nothing else --------------------------------
  const close: number[][] = newcomers.map(() => [])
  for (let step = 0; step < RELAX_STEPS; step++) {
    const longest = room * 0.5 * (1 - step / RELAX_STEPS)
    if (step % LOOKUP_EVERY === 0) {
      regrid()
      for (let i = 0; i < count; i++) {
        const self = first + i
        close[i] = lookAround(x[self], y[self], z[self]).filter((j) => {
          const reach = room * 1.25 + r[self] + r[j]
          return j !== self && norm(x[self] - x[j], y[self] - y[j], z[self] - z[j]) < reach
        })
      }
    }
    for (let i = 0; i < count; i++) {
      const self = first + i
      let mx = 0
      let my = 0
      let mz = 0

      let weights = 0
      for (const t of ties[i]) {
        const dx = x[t.to] - x[self]
        const dy = y[t.to] - y[self]
        const dz = z[t.to] - z[self]
        const length = norm(dx, dy, dz)
        weights += t.weight
        if (length < 1e-6) continue
        const pull = (t.weight * (length - t.rest)) / length
        mx += dx * pull
        my += dy * pull
        mz += dz * pull
      }
      if (weights > 0) {
        const ease = 0.4 / weights
        mx *= ease
        my *= ease
        mz *= ease
      }

      for (const j of close[i]) {
        const dx = x[self] - x[j]
        const dy = y[self] - y[j]
        const dz = z[self] - z[j]
        const length = norm(dx, dy, dz)
        const reach = room + r[self] + r[j]
        if (length >= reach || length < 1e-6) continue
        const crowding = 1 - length / reach
        const push = (crowding * crowding * room * 0.4) / length
        mx += dx * push
        my += dy * push
        mz += dz * push
      }

      const move = norm(mx, my, mz)
      const scale = move > longest ? longest / move : 1
      x[self] += mx * scale
      y[self] += my * scale
      z[self] += mz * scale
    }
  }

  // --- No overlaps, whatever the forces above agreed on ----------------------
  let clear = false
  for (let step = 0; step < SEPARATE_STEPS && !clear; step++) {
    clear = true
    regrid()
    for (let self = first; self < total; self++) {
      for (const j of lookAround(x[self], y[self], z[self])) {
        if (j === self) continue
        let dx = x[self] - x[j]
        let dy = y[self] - y[j]
        let dz = z[self] - z[j]
        let length = norm(dx, dy, dz)
        const least = r[self] + r[j] + SKIN
        if (length >= least) continue
        clear = false
        let push = least - length
        if (length < 1e-6) {
          // On the very same spot: any direction will do.
          const d = LATTICE[self % DIRECTIONS]
          dx = d.x
          dy = d.y
          dz = d.z
          length = 1
        }
        // The other one, if it is a newcomer, moves its share on its own turn.
        push *= (j < first ? 1 : 0.55) / length
        x[self] += dx * push
        y[self] += dy * push
        z[self] += dz * push
      }
    }
  }
  if (!clear) {
    // Wedged between memories that will not move. Look for the nearest gap
    // that fits instead.
    regrid()
    for (let self = first; self < total; self++) {
      const at = { x: x[self], y: y[self], z: z[self] }
      const to = findRoom(self, at, SKIN, turnedLattice(randomFrom(newcomers[self - first].id)))
      if (to === at) continue
      x[self] = to.x
      y[self] = to.y
      z[self] = to.z
      regrid()
    }
  }

  return newcomers.map((_, i) => ({ x: x[first + i], y: y[first + i], z: z[first + i] }))
}
