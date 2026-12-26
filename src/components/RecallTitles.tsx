import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Billboard, Text } from "@react-three/drei";
import * as THREE from "three";
import { activity } from "@/lib/activity";
import { memoryTitle } from "@/lib/memoryTitle";
import type { SimulationNode } from "@/lib/types";

/** Text height on screen, at any zoom: a live event is read from the overview. */
const TITLE_PX = 13;
const GAP_PX = 7;
/** Of the text height. */
const OUTLINE = 0.12;
/** A lit memory is drawn this much larger than at rest (swell and glow). */
const LIT_RADIUS = 1.4;
/** Over the scene, whatever is in front. */
const TITLE_RENDER_ORDER = 10;

/** The parts of troika's text used here. `blockBounds` is there once it is laid out. */
type TitleText = THREE.Mesh & {
  fillOpacity: number;
  outlineOpacity: number;
  textRenderInfo?: { blockBounds: [number, number, number, number] } | null;
};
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
  /** The memories of an opened recall, titled for as long as it is open (and text is shown). */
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
 * Names the memories a live event lights (a recall's results, a new memory, the
 * two ends of a link), as each one lights. Private text that
 * nobody asked for, so only while the ticker's text is revealed
 * (`activity.titles`).
 *
 * Read from the bus once per frame, like the light itself: only this component
 * renders for an event. Titles are placed in the order the event names them,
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
    // Before anything else: hiding the text must hold for the very next draw,
    // not from when React has taken the titles away.
    titles.current.forEach((title) => (title.group.visible = false));
    const next = new Set<string>();
    const titled = activity.backdrops.filter((b) => activity.isTitled(b));
    const pinned = activity.titles ? pinnedIds : null;
    pinned?.forEach((id) => next.add(id));
    for (const b of titled) b.litAt.forEach((_, id) => next.add(id));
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
    // What is playing names its memories first, in its own order. Those of an
    // opened recall come after, and step back with their memories meanwhile.
    const order = new Map<string, number>();
    for (let i = titled.length - 1; i >= 0; i--) {
      titled[i].litAt.forEach((_, id) => {
        const lit = activity.litIn(titled[i], id, now);
        if (lit > 0.01) order.set(id, Math.max(lit, order.get(id) ?? 0));
      });
    }
    pinned?.forEach((id) => {
      const level = 1 - activity.recede(now, id);
      if (level > Math.max(0.01, order.get(id) ?? 0)) order.set(id, level);
    });
    for (const [id, level] of order) {
      const title = titles.current.get(id);
      const idx = nodeIdToIdx.get(id);
      if (!title || idx === undefined || labelledIds.includes(id) || !isShown(id)) continue;
      const node = nodes[idx];
      const ap = animatedPositions.current;
      if (!node || idx * 3 + 2 >= ap.length) continue;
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
      const bounds = title.text.textRenderInfo?.blockBounds;
      if (!bounds) continue;
      const w = (Math.max(-bounds[0], bounds[2]) + OUTLINE) * TITLE_PX;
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
      const tries = [0, 1, 2, 3];
      if (kept !== undefined) tries.unshift(kept);
      for (const slot of tries) {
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
                  outlineWidth={OUTLINE}
                  outlineColor="#000000"
                  renderOrder={TITLE_RENDER_ORDER}
                  material={material}
                >
                  {memoryTitle(node.content)}
                </Text>
              </group>
            </Billboard>
          </group>
        );
      })}
    </group>
  );
}
