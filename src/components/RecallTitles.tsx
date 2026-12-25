import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Billboard, Text } from "@react-three/drei";
import * as THREE from "three";
import { activity } from "@/lib/activity";
import { memoryTitle } from "@/lib/memoryTitle";
import type { SimulationNode } from "@/lib/types";

/** Text height on screen, at any zoom: a recall is read from the overview. */
const TITLE_PX = 13;
/** Average glyph width, as a share of the height. */
const GLYPH = 0.52;
const GAP_PX = 7;
/** A lit memory is drawn this much larger than at rest (swell and glow). */
const LIT_RADIUS = 1.4;
/** Over the scene, whatever is in front. */
const TITLE_RENDER_ORDER = 10;

/** Text with troika's opacities, which are written per frame. */
type TitleText = THREE.Mesh & { fillOpacity: number; outlineOpacity: number };
interface Title {
  group: THREE.Group;
  offset: THREE.Group;
  text: TitleText;
}
interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const overlaps = (a: Box, b: Box) =>
  a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

interface RecallTitlesProps {
  nodes: SimulationNode[];
  /** The memories of an opened recall, titled for as long as it is open. */
  pinnedIds: ReadonlySet<string> | null;
  /** These carry a full label already. */
  labelledIds: readonly (string | undefined)[];
  isShown: (id: string) => boolean;
  /** Drawn radius of a memory at rest. */
  radiusOf: (node: SimulationNode) => number;
  animatedPositions: MutableRefObject<Float32Array>;
  nodeIdToIdx: Map<string, number>;
}

/**
 * Names the memories a live recall lights, as each one lights. Private text that
 * nobody asked for, so only while the ticker's text is revealed
 * (`activity.titles`).
 *
 * Read from the bus once per frame, like the light itself: only this component
 * renders for a recall. Titles are placed in the order the results came back,
 * and one with no free spot beside its memory is left out, not stacked on
 * another.
 */
export function RecallTitles({
  nodes,
  pinnedIds,
  labelledIds,
  isShown,
  radiusOf,
  animatedPositions,
  nodeIdToIdx,
}: RecallTitlesProps) {
  const { camera, size } = useThree();
  const [ids, setIds] = useState<string[]>([]);
  const mounted = useRef(ids);
  const root = useRef<THREE.Group>(null);
  const titles = useRef(new Map<string, Title>());
  /** Which side each title is on, so it stays there while it can. */
  const slots = useRef(new Map<string, number>());
  const v = useMemo(
    () => ({ world: new THREE.Vector3(), dir: new THREE.Vector3(), scale: new THREE.Vector3() }),
    [],
  );
  // Given as the base, so the outline (a material of its own) gets it too.
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, side: THREE.DoubleSide }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useFrame(() => {
    const now = performance.now();
    const next = new Set<string>();
    if (activity.titles) {
      if (pinnedIds) pinnedIds.forEach((id) => next.add(id));
      else for (const b of activity.backdrops) b.litAt.forEach((_, id) => next.add(id));
    }
    const was = mounted.current;
    if (next.size !== was.length || was.some((id) => !next.has(id))) {
      mounted.current = Array.from(next);
      setIds(mounted.current);
    }
    if (next.size === 0 || !root.current) {
      slots.current.clear();
      return;
    }

    root.current.getWorldScale(v.scale);
    const parentScale = v.scale.x || 1;
    camera.getWorldDirection(v.dir);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 50;
    const perDepth = (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2))) / size.height;

    const placed: { id: string; title: Title; level: number; x: number; y: number; r: number }[] = [];
    const taken: Box[] = [];
    for (const id of mounted.current) {
      const title = titles.current.get(id);
      const idx = nodeIdToIdx.get(id);
      if (!title) continue;
      title.group.visible = false;
      if (idx === undefined || labelledIds.includes(id) || !isShown(id)) continue;
      const level = pinnedIds ? 1 : activity.litLevel(id, now);
      const node = nodes[idx];
      const ap = animatedPositions.current;
      if (level <= 0.01 || !node || idx * 3 + 2 >= ap.length) continue;
      title.group.position.set(ap[idx * 3], ap[idx * 3 + 1], ap[idx * 3 + 2]);
      v.world.copy(title.group.position).applyMatrix4(root.current.matrixWorld);
      const depth =
        (v.world.x - camera.position.x) * v.dir.x +
        (v.world.y - camera.position.y) * v.dir.y +
        (v.world.z - camera.position.z) * v.dir.z;
      if (!(depth > 0)) continue;
      const unitsPerPx = (depth * perDepth) / parentScale;
      v.world.project(camera);
      const x = ((v.world.x + 1) / 2) * size.width;
      const y = ((v.world.y + 1) / 2) * size.height;
      const r = (radiusOf(node) * LIT_RADIUS) / unitsPerPx;
      title.group.scale.setScalar(TITLE_PX * unitsPerPx);
      placed.push({ id, title, level, x, y, r });
      taken.push({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
    }

    for (const { id, title, level, x, y, r } of placed) {
      const w = ((title.text.userData.chars as number) * GLYPH * TITLE_PX) / 2;
      const h = TITLE_PX * 0.65;
      const side = r + GAP_PX + w;
      const up = r + GAP_PX + h;
      const spots = [
        [0, up],
        [0, -up],
        [side, 0],
        [-side, 0],
      ];
      const kept = slots.current.get(id);
      const order = [0, 1, 2, 3];
      if (kept !== undefined) order.unshift(kept);
      for (const slot of order) {
        const [dx, dy] = spots[slot];
        const box = { x0: x + dx - w, x1: x + dx + w, y0: y + dy - h, y1: y + dy + h };
        if (box.x0 < 0 || box.x1 > size.width || box.y0 < 0 || box.y1 > size.height) continue;
        if (taken.some((t) => overlaps(box, t))) continue;
        taken.push(box);
        slots.current.set(id, slot);
        title.offset.position.set(dx / TITLE_PX, dy / TITLE_PX, 0);
        title.text.fillOpacity = level;
        title.text.outlineOpacity = level;
        title.group.visible = true;
        break;
      }
    }
  });

  return (
    <group ref={root}>
      {ids.map((id) => {
        const node = nodes[nodeIdToIdx.get(id) ?? -1];
        if (!node) return null;
        const text = memoryTitle(node.content);
        return (
          <group
            key={id}
            visible={false}
            ref={(group) => {
              // By name: Billboard puts groups of its own in between.
              const offset = group?.getObjectByName("offset") as THREE.Group | undefined;
              const title = group?.getObjectByName("title") as TitleText | undefined;
              if (group && offset && title) titles.current.set(id, { group, offset, text: title });
              else titles.current.delete(id);
            }}
          >
            <Billboard>
              <group name="offset">
                <Text
                  name="title"
                  fontSize={1}
                  color="#f1f5f9"
                  anchorX="center"
                  anchorY="middle"
                  outlineWidth={0.12}
                  outlineColor="#000000"
                  renderOrder={TITLE_RENDER_ORDER}
                  material={material}
                  userData={{ chars: text.length }}
                >
                  {text}
                </Text>
              </group>
            </Billboard>
          </group>
        );
      })}
    </group>
  );
}
