import * as THREE from 'three'

/**
 * The halo around a memory that is important, or that a search or a recall found.
 *
 * Drawn, and not left to the bloom pass: bloom starts at a level of luminance, so
 * the hue would decide who glows (an amber gets there at half the light an indigo
 * needs), and more light to make up for it clips a blue to cyan and a violet to
 * pink. A halo here has the memory's own colour, is equally strong in every hue,
 * and is there in performance mode too, where nothing blooms.
 *
 * One draw call. Each halo is a square that faces the camera through the middle of
 * its memory, which then hides all of it but the part around itself.
 */

/** How far a halo reaches, from the middle of the memory: its radius times this, plus a bit. */
const REACH = 1.9
/** The bit. A small memory gets relatively more, or its halo would be too small to see. */
const REACH_EXTRA = 2.6
/**
 * Below this radius the bit shrinks too. No memory rests there: one that small is
 * growing in or going away, and its halo has to come and go with it.
 */
const FULL_EXTRA_FROM = 0.4
/** Light right at the edge of the memory, for a strength of 1. */
const HALO_LIGHT = 0.6
/** Weaker than this is not worth drawing. */
const MIN_STRENGTH = 0.02
/** After the nodes, which it is hidden by. Before the links' light and the dots (4 and 5). */
const HALO_RENDER_ORDER = 2

const VERTEX_SHADER = /* glsl */ `
  attribute vec4 aAt;
  attribute vec4 aLight;
  varying vec2 vSpot;
  varying vec4 vLight;
  varying float vEdge;
  void main() {
    float reach = aAt.w * ${REACH.toFixed(2)}
      + ${REACH_EXTRA.toFixed(2)} * min(1.0, aAt.w / ${FULL_EXTRA_FROM.toFixed(2)});
    vSpot = position.xy;
    vLight = aLight;
    vEdge = aAt.w / reach;
    vec4 mv = modelViewMatrix * vec4(aAt.xyz, 1.0);
    mv.xy += position.xy * reach * length(modelViewMatrix[0].xyz);
    gl_Position = projectionMatrix * mv;
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vSpot;
  varying vec4 vLight;
  varying float vEdge;
  void main() {
    float away = clamp((length(vSpot) - vEdge) / (1.0 - vEdge), 0.0, 1.0);
    float fall = 1.0 - away;
    gl_FragColor = vec4(vLight.rgb, vLight.a * fall * fall * fall);
    #include <colorspace_fragment>
  }
`

export class NodeHalos {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private readonly at: THREE.InstancedBufferAttribute
  private readonly light: THREE.InstancedBufferAttribute
  private count = 0

  constructor(capacity: number) {
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
    )
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.light = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.at.setUsage(THREE.DynamicDrawUsage)
    this.light.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('aAt', this.at)
    geometry.setAttribute('aLight', this.light)
    geometry.instanceCount = 0
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.mesh.renderOrder = HALO_RENDER_ORDER
    this.mesh.frustumCulled = false
    // Light cannot be pointed at.
    this.mesh.raycast = () => {}
  }

  /** Start over. Call `add` for each memory after this, then `end`. */
  begin() {
    this.count = 0
  }

  /** `radius` is the memory's as it is drawn right now, `strength` 0..1. */
  add(at: THREE.Vector3, radius: number, color: THREE.Color, strength: number) {
    if (!(strength > MIN_STRENGTH) || !(radius > 0.01)) return
    const i = this.count++
    this.at.setXYZW(i, at.x, at.y, at.z, radius)
    this.light.setXYZW(i, color.r, color.g, color.b, HALO_LIGHT * Math.min(1, strength))
  }

  end() {
    this.mesh.geometry.instanceCount = this.count
    this.mesh.visible = this.count > 0
    for (const attribute of [this.at, this.light]) {
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, this.count * 4)
      attribute.needsUpdate = this.count > 0
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
