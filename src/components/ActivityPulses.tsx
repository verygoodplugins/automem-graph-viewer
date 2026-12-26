/**
 * ActivityPulses — draws the travelling dots of the activity bus.
 *
 * Each pulse is a bright head with a short fading tail that runs ONE way along
 * an edge's arc (the same curve BatchedEdges draws) and lands on its target,
 * which the bus then lights. Nothing here moves unless something actually
 * happened: a click's hop ripple, a found path, or a live event from the store.
 *
 * One pooled THREE.Points draw call; positions are recomputed per frame from
 * the animated node positions so pulses stay glued to edges while the layout
 * is still settling.
 */

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { SimulationNode } from '@/lib/types'
import { activity, MAX_PULSES, travel } from '@/lib/activity'
import { edgeControlPoint, edgePairKey } from '@/lib/edgeArc'

/** Points per pulse: a head plus a fading tail. */
const TRAIL = 8
/**
 * How far each trail point is behind the one before, as a share of the travel
 * TIME: the trail bunches up while the dot is slow and stretches as it speeds up.
 */
const TRAIL_LAG = 0.018
/** The dot fades in as it leaves and out as it lands, over this share of its time. */
const LAUNCH = 0.12
const LANDING = 0.08
/** Head sprite diameter in world units (nodes are ~1–4 across). */
const HEAD_SIZE = 3.2
/** Pushes the head past the bloom threshold so it reads as light, not a dot. */
const BRIGHTNESS = 1.9
const MAX_POINTS = MAX_PULSES * TRAIL
const PULSE_RENDER_ORDER = 5

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uScale;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(0.001, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = 1.0 - smoothstep(0.0, 1.0, d);
    // Additive blending multiplies rgb by alpha, so alpha carries the whole
    // falloff. Squared: a tight hot core rather than a soft disc.
    gl_FragColor = vec4(vColor, a * a);
    #include <colorspace_fragment>
  }
`

interface ActivityPulsesProps {
  nodes: SimulationNode[]
  animatedPositions: React.MutableRefObject<Float32Array>
  nodeIdToIdx: Map<string, number>
  /**
   * `edgePairKey(source, target)` for every edge on screen right now. A pulse
   * only draws its dot along a link the user can see: not one hidden by a
   * relationship toggle, time travel or the tag filter. (Its target still
   * lights; a dot through empty space is the thing to avoid.)
   */
  drawnPairs: ReadonlySet<string>
}

export function ActivityPulses({
  nodes,
  animatedPositions,
  nodeIdToIdx,
  drawnPairs,
}: ActivityPulsesProps) {
  const pointsRef = useRef<THREE.Points>(null)
  const invalidate = useThree((s) => s.invalidate)
  const lastSweepRef = useRef(0)

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 3), 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 3), 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_POINTS), 1))
    geo.setDrawRange(0, 0)
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: { uScale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    return { geometry: geo, material: mat }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  // In performance mode the canvas renders on demand — a new fire has to wake
  // it, and useFrame below keeps it awake until the bus goes idle again.
  useEffect(() => activity.subscribe(() => invalidate()), [invalidate])

  const scratch = useMemo(
    () => ({ ctrl: new Float32Array(3), color: new THREE.Color(), white: new THREE.Color(1, 1, 1) }),
    [],
  )

  useFrame((state) => {
    const points = pointsRef.current
    if (!points) return
    const now = performance.now()

    if (now - lastSweepRef.current > 1000) {
      activity.sweep(now)
      lastSweepRef.current = now
    }

    const pulses = activity.pulses
    if (pulses.length === 0) {
      if (geometry.drawRange.count !== 0) geometry.setDrawRange(0, 0)
      if (activity.animating) state.invalidate()
      return
    }

    // World-unit point sizing: px = worldSize * uScale / distance.
    const camera = state.camera as THREE.PerspectiveCamera
    const fov = camera.isPerspectiveCamera ? camera.fov : 60
    material.uniforms.uScale.value =
      (state.size.height * state.viewport.dpr * 0.5) / Math.tan((fov * Math.PI) / 360)

    const ap = animatedPositions.current
    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute
    const colorAttr = geometry.getAttribute('aColor') as THREE.BufferAttribute
    const sizeAttr = geometry.getAttribute('aSize') as THREE.BufferAttribute
    const pos = posAttr.array as Float32Array
    const col = colorAttr.array as Float32Array
    const size = sizeAttr.array as Float32Array
    const { ctrl, color, white } = scratch

    let n = 0
    let finished = false
    for (let i = 0; i < pulses.length && n + TRAIL <= MAX_POINTS; i++) {
      const pulse = pulses[i]
      // The pulse's own clock: a held group (Pause) stops where it is.
      const elapsed = activity.timeFor(pulse.group, now) - pulse.at
      if (elapsed < 0) continue // staged for later
      const t = elapsed / pulse.duration
      if (t >= 1) {
        finished = true
        continue
      }

      const si = nodeIdToIdx.get(pulse.source)
      const ti = nodeIdToIdx.get(pulse.target)
      // An endpoint may not be laid out yet (just merged) or may have left the
      // scene — skip this frame rather than draw a pulse through the origin.
      if (si === undefined || ti === undefined) continue
      if (si * 3 + 2 >= ap.length || ti * 3 + 2 >= ap.length) continue
      // Only along a link that is on screen (either direction).
      const keys = (pulse.pairKeys ??= [
        edgePairKey(pulse.source, pulse.target),
        edgePairKey(pulse.target, pulse.source),
      ])
      if (!drawnPairs.has(keys[0]) && !drawnPairs.has(keys[1])) continue

      const sx = ap[si * 3]
      const sy = ap[si * 3 + 1]
      const sz = ap[si * 3 + 2]
      const tx = ap[ti * 3]
      const ty = ap[ti * 3 + 1]
      const tz = ap[ti * 3 + 2]
      edgeControlPoint(sx, sy, sz, tx, ty, tz, ctrl)

      if (!pulse.rgb) {
        // Default hue: the source memory's own color lifted toward white, so a
        // pulse reads as light leaving THAT node rather than a generic spark.
        color.set(pulse.color ?? nodes[si]?.color ?? '#e8ecf4')
        if (!pulse.color) color.lerp(white, 0.45)
        pulse.rgb = [color.r, color.g, color.b]
      }
      const [r, g, b] = pulse.rgb
      const fade = Math.min(1, t / LAUNCH, (1 - t) / LANDING)

      for (let k = 0; k < TRAIL; k++) {
        const behind = t - k * TRAIL_LAG
        if (behind <= 0) break
        const tk = travel(behind)
        const u = 1 - tk
        const w0 = u * u
        const w1 = 2 * u * tk
        const w2 = tk * tk
        const o = n * 3
        pos[o] = w0 * sx + w1 * ctrl[0] + w2 * tx
        pos[o + 1] = w0 * sy + w1 * ctrl[1] + w2 * ty
        pos[o + 2] = w0 * sz + w1 * ctrl[2] + w2 * tz
        const tail = 1 - k / TRAIL
        const brightness = pulse.intensity * BRIGHTNESS * fade * tail * tail
        col[o] = r * brightness
        col[o + 1] = g * brightness
        col[o + 2] = b * brightness
        size[n] = HEAD_SIZE * (0.4 + 0.6 * tail)
        n++
      }
    }

    // Upload only what is drawn, and nothing at all while every pulse is still
    // staged for later.
    if (n > 0) {
      posAttr.clearUpdateRanges()
      posAttr.addUpdateRange(0, n * 3)
      posAttr.needsUpdate = true
      colorAttr.clearUpdateRanges()
      colorAttr.addUpdateRange(0, n * 3)
      colorAttr.needsUpdate = true
      sizeAttr.clearUpdateRanges()
      sizeAttr.addUpdateRange(0, n)
      sizeAttr.needsUpdate = true
    }
    geometry.setDrawRange(0, n)
    if (finished) activity.sweep(now)
    if (activity.animating) state.invalidate()
  })

  // Drawn after the nodes: pulses don't write depth, so if they went first a
  // node BEHIND a dot would paint over it. Depth-testing still hides a dot
  // that really is behind a node.
  return (
    <points
      ref={pointsRef}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={PULSE_RENDER_ORDER}
    />
  )
}
