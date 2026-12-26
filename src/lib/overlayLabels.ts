import * as THREE from 'three'

/**
 * Text that is read over the scene, whatever is in front of it.
 *
 * Seen through the depth test, a name in a dense cluster is cut to pieces by the
 * nodes before it. So names are drawn on top instead, and what then has to be
 * settled is which of them gets a place on screen: names over each other are no
 * easier to read. That is worked out here in canvas pixels, y up.
 */

/**
 * Base material for drei's `Text`. Given as the base, so that the outline (a
 * material of its own) gets it too. Colour and opacity are the text's own: troika
 * derives a material from this one for each text, and this one holds on to every
 * material derived from it. So whatever owns a text takes a `clone()`, never this one.
 */
export const overlayTextMaterial = new THREE.MeshBasicMaterial({
  transparent: true,
  depthTest: false,
  side: THREE.DoubleSide,
})

/** What is drawn over what. All of it above the links' light and the pulses (4 and 5). */
export const LABEL_ORDER = {
  cluster: 6,
  nearby: 8,
  // 10 is the names of what a live event lights (RecallTitles).
  more: 11,
  selected: 12,
  hovered: 13,
} as const

/** Rings around the selected memory, as multiples of its drawn radius. */
export const SELECTION_RING = { inner: 1.3, outer: 1.8, frontier: 2.4 } as const

/** The parts of troika's text used here. `blockBounds` is there once it is laid out. */
export type LabelText = THREE.Mesh & {
  fontSize: number
  fillOpacity: number
  outlineOpacity: number
  textRenderInfo?: {
    blockBounds: [number, number, number, number]
    /** x0, y0, x1, y1 of one glyph after the other. */
    glyphBounds?: ArrayLike<number>
  } | null
}

export interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

/** Places on screen that labels leave to each other. Each owner rewrites its own every frame. */
export interface LabelBoxes {
  /** The selected and the hovered memory: their names, and the rings around the selected one. */
  focus: Box[]
  /** Cluster names. */
  clusters: Box[]
}

export function overlapsAny(box: Box, others: readonly Box[], margin = 0): boolean {
  for (const o of others) {
    if (
      box.x0 - margin < o.x1 &&
      box.x1 + margin > o.x0 &&
      box.y0 - margin < o.y1 &&
      box.y1 + margin > o.y0
    ) {
      return true
    }
  }
  return false
}

/**
 * Turns a world position into canvas pixels in place (y up) and returns how many
 * pixels one world unit is there. 0 when it is behind the camera. The camera's
 * matrices must be current: `camera.updateWorldMatrix(true, false)` once a frame.
 */
export function toScreen(
  at: THREE.Vector3,
  camera: THREE.Camera,
  size: { width: number; height: number },
): number {
  at.applyMatrix4(camera.matrixWorldInverse)
  const depth = -at.z
  if (!(depth > 0)) return 0
  at.applyMatrix4(camera.projectionMatrix)
  at.x = ((at.x + 1) / 2) * size.width
  at.y = ((at.y + 1) / 2) * size.height
  return (camera.projectionMatrix.elements[5] * size.height) / (2 * depth)
}

const center = new THREE.Vector3()

/**
 * Whether a point on a text's plane, in world space, is on its letters or right
 * next to them. A raycast hits the whole block, and what is behind a gap in it can
 * be seen, so it can be pointed at too.
 */
export function isOnLetters(text: LabelText, point: THREE.Vector3): boolean {
  const glyphs = text.textRenderInfo?.glyphBounds
  if (!glyphs) return true
  const { x, y } = text.worldToLocal(center.copy(point))
  const near = text.fontSize * 0.15
  for (let i = 0; i + 3 < glyphs.length; i += 4) {
    if (
      x > glyphs[i] - near &&
      x < glyphs[i + 2] + near &&
      y > glyphs[i + 1] - near &&
      y < glyphs[i + 3] + near
    ) {
      return true
    }
  }
  return false
}

/** Where a text that faces the camera is on screen. Null while it is not laid out, or behind. */
export function textBox(
  text: LabelText,
  camera: THREE.Camera,
  size: { width: number; height: number },
): Box | null {
  const bounds = text.textRenderInfo?.blockBounds
  if (!bounds) return null
  const perUnit = toScreen(center.setFromMatrixPosition(text.matrixWorld), camera, size)
  if (perUnit === 0) return null
  return {
    x0: center.x + bounds[0] * perUnit,
    x1: center.x + bounds[2] * perUnit,
    y0: center.y + bounds[1] * perUnit,
    y1: center.y + bounds[3] * perUnit,
  }
}
