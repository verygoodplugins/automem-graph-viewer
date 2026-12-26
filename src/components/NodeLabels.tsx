import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Billboard, Text } from "@react-three/drei";
import * as THREE from "three";
import { activity } from "@/lib/activity";
import {
  LABEL_ORDER,
  SELECTION_RING,
  overlapsAny,
  overlayTextMaterial,
  toScreen,
  type Box,
  type LabelBoxes,
  type LabelText,
} from "@/lib/overlayLabels";
import type { SimulationNode } from "@/lib/types";

/** Labels on screen at once. */
const MAX_LABELS = 10;
/** Memories considered for them. More, because in a dense cluster many have no room. */
const MAX_CANDIDATES = 20;

/**
 * Text height in world units, and the pixels it is kept between. Too small from
 * the overview it could not be read. Too large up close, the nearest label would
 * leave no room for any other.
 */
const LABEL_SIZE = 2.5;
const LABEL_MIN_PX = 12;
const LABEL_MAX_PX = 22;

// The rest of the label is in units of its text height.
const OUTLINE = 0.1;
const MAX_WIDTH = 12;
const TYPE_SIZE = 0.65;
/** What the title is raised by to make room for the line with the type. */
const TYPE_LINE = 0.8;
/** Half the width of the longest type, for a title that is shorter. */
const MIN_TYPED_REACH = 2.2;

/** Between a memory and its label, and between the edge of the canvas and a label. */
const GAP_PX = 5;
/** A little over the drawn radius: a hovered memory swells. */
const CLEARANCE = 1.25;
/** Room for "+N more" under the rings of the selected memory (ExpansionFrontierRing). */
const COUNT_PX = 32;

/**
 * A label that is up needs less room, and is taken for nearer, than one that is
 * not. Without that, two that are nearly level would take turns.
 */
const NEWCOMER_MARGIN_PX = 6;
const KEEP = 0.85;

interface Label {
  group: THREE.Group;
  body: THREE.Group;
  title: LabelText;
  /** Only the selected and the hovered memory have one. */
  type: RefObject<LabelText>;
}

/** A label measured where its memory is on screen. All but `perUnit` in pixels. */
interface Spot {
  label: Label;
  x: number;
  y: number;
  /** Pixels per world unit there. */
  perUnit: number;
  /** Text height. */
  em: number;
  /** Half the width, and the height. */
  w: number;
  h: number;
  /** What to stay clear of around the memory. */
  r: number;
}

interface NodeLabelsProps {
  nodes: SimulationNode[];
  selectedId: string | undefined;
  hoveredId: string | undefined;
  matchingIds: ReadonlySet<string>;
  isShown: (id: string) => boolean;
  /** Drawn radius of a memory at rest. */
  radiusOf: (node: SimulationNode) => number;
  labelFadeDistance: number;
  recallOpen: boolean;
  animatedPositions: MutableRefObject<Float32Array>;
  nodeIdToIdx: Map<string, number>;
  boxes: MutableRefObject<LabelBoxes>;
}

/**
 * Names the selected and the hovered memory, always, and those near the camera
 * (or found by a search) where there is room: nearest first, and one that would
 * lie over another label is left out.
 *
 * Placed once per frame through refs. React only renders when a memory becomes a
 * candidate or stops being one.
 */
export function NodeLabels({
  nodes,
  selectedId,
  hoveredId,
  matchingIds,
  isShown,
  radiusOf,
  labelFadeDistance,
  recallOpen,
  animatedPositions,
  nodeIdToIdx,
  boxes,
}: NodeLabelsProps) {
  const { camera, size } = useThree();
  const [ids, setIds] = useState<string[]>([]);
  const mounted = useRef(ids);
  const root = useRef<THREE.Group>(null);
  const [labels] = useState(() => new Map<string, Label>());
  // Kept from frame to frame, so looking for the nearest allocates nothing.
  const near = useMemo(
    () => Array.from({ length: MAX_CANDIDATES }, () => ({ id: "", distance: 0 })),
    [],
  );
  const shown = useRef({ now: new Set<string>(), before: new Set<string>() });
  const v = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const own = boxes.current;
    return () => void (own.focus.length = 0);
  }, [boxes]);

  useFrame(() => {
    const { focus, clusters } = boxes.current;
    focus.length = 0;
    if (!root.current) return;
    camera.updateWorldMatrix(true, false);
    root.current.updateWorldMatrix(true, false);
    const toWorld = root.current.matrixWorld;
    const ap = animatedPositions.current;
    const { width, height } = size;
    const time = performance.now();

    const before = shown.current.now;
    const now = shown.current.before;
    now.clear();
    shown.current = { now, before };

    const isHere = (id: string | undefined): id is string =>
      id !== undefined && nodeIdToIdx.has(id) && isShown(id);
    const selected = isHere(selectedId) ? selectedId : null;
    const hovered = isHere(hoveredId) && hoveredId !== selected ? hoveredId : null;
    const named = (selected ? 1 : 0) + (hovered ? 1 : 0);

    // The nearest others, nearest first. None while RecallTitles names memories.
    const titled = (activity.titles && recallOpen) || activity.titlesUp(time);
    const last = titled ? 0 : Math.min(nodes.length, Math.floor(ap.length / 3));
    let found = 0;
    for (let i = 0; i < last; i++) {
      const id = nodes[i].id;
      if (id === selected || id === hovered) continue;
      v.set(ap[i * 3], ap[i * 3 + 1], ap[i * 3 + 2]).applyMatrix4(toWorld);
      let distance = v.distanceTo(camera.position);
      if (distance >= labelFadeDistance && !matchingIds.has(id)) continue;
      if (before.has(id)) distance *= KEEP;
      if (found === MAX_CANDIDATES && distance >= near[found - 1].distance) continue;
      if (toScreen(v, camera, size) === 0 || !isShown(id)) continue;
      if (v.x < 0 || v.x > width || v.y < 0 || v.y > height) continue;
      let place = found < MAX_CANDIDATES ? found++ : found - 1;
      const slot = near[place];
      for (; place > 0 && near[place - 1].distance > distance; place--) {
        near[place] = near[place - 1];
      }
      near[place] = slot;
      slot.id = id;
      slot.distance = distance;
    }

    const isWanted = (id: string) => {
      if (id === selected || id === hovered) return true;
      for (let i = 0; i < found; i++) if (near[i].id === id) return true;
      return false;
    };
    if (mounted.current.length !== found + named || !mounted.current.every(isWanted)) {
      const next = near.slice(0, found).map((candidate) => candidate.id);
      if (selected) next.push(selected);
      if (hovered) next.push(hovered);
      mounted.current = next;
      setIds(next);
    }

    labels.forEach((label) => (label.group.visible = false));

    // Null while its text is not laid out: nothing of it can be drawn yet.
    const measure = (id: string, clearance: number): Spot | null => {
      const idx = nodeIdToIdx.get(id);
      const label = labels.get(id);
      const bounds = label?.title.textRenderInfo?.blockBounds;
      if (idx === undefined || !label || !bounds || idx * 3 + 2 >= ap.length) return null;
      label.group.position.set(ap[idx * 3], ap[idx * 3 + 1], ap[idx * 3 + 2]);
      const perUnit = toScreen(v.copy(label.group.position).applyMatrix4(toWorld), camera, size);
      if (perUnit === 0) return null;
      const em = THREE.MathUtils.clamp(LABEL_SIZE * perUnit, LABEL_MIN_PX, LABEL_MAX_PX);
      const typed = id === selected || id === hovered;
      return {
        label,
        x: v.x,
        y: v.y,
        perUnit,
        em,
        w: (Math.max(bounds[2], typed ? MIN_TYPED_REACH : 0) + OUTLINE) * em,
        h: (bounds[3] + (typed ? TYPE_LINE : 0) + OUTLINE) * em,
        r: radiusOf(nodes[idx]) * clearance * perUnit,
      };
    };
    const above = ({ x, y, w, h, r }: Spot): Box => {
      const y0 = y + r + GAP_PX;
      return { x0: x - w, x1: x + w, y0, y1: y0 + h };
    };
    const below = ({ x, y, w, h, r }: Spot): Box => {
      const y1 = y - r - GAP_PX;
      return { x0: x - w, x1: x + w, y0: y1 - h, y1 };
    };
    // The whole label on the canvas, as long as its memory is there.
    const pullIn = (box: Box, { x, y }: Spot): Box => {
      if (x < 0 || x > width || y < 0 || y > height) return box;
      const dx = Math.max(GAP_PX - box.x0, 0) || Math.min(width - GAP_PX - box.x1, 0);
      const dy = Math.max(GAP_PX - box.y0, 0) || Math.min(height - GAP_PX - box.y1, 0);
      return { x0: box.x0 + dx, x1: box.x1 + dx, y0: box.y0 + dy, y1: box.y1 + dy };
    };
    const show = (id: string, { label, x, y, perUnit, em }: Spot, box: Box) => {
      label.body.position.set(
        ((box.x0 + box.x1) / 2 - x) / perUnit,
        (box.y0 - y) / perUnit,
        0,
      );
      label.body.scale.setScalar(em / perUnit);
      // It steps back with its memory while a live recall plays, and like the
      // memory not while it is pointed at.
      const light = id === hoveredId ? 1 : 1 - 0.8 * activity.recede(time, id);
      for (const text of [label.title, label.type.current]) {
        if (!text) continue;
        text.fillOpacity = light;
        text.outlineOpacity = light;
      }
      label.group.visible = true;
      now.add(id);
    };

    if (selected) {
      const spot = measure(selected, SELECTION_RING.frontier);
      if (spot) {
        const box = pullIn(above(spot), spot);
        show(selected, spot, box);
        const { x, y, r } = spot;
        // Its rings and "+N more" keep their place as well.
        focus.push(box, { x0: x - r, x1: x + r, y0: y - r - COUNT_PX, y1: y + r });
      }
    }
    if (hovered) {
      const spot = measure(hovered, CLEARANCE);
      if (spot) {
        // Below only if the selected memory is in the way above, and not there.
        const up = pullIn(above(spot), spot);
        const down = pullIn(below(spot), spot);
        const box = overlapsAny(up, focus) && !overlapsAny(down, focus) ? down : up;
        show(hovered, spot, box);
        focus.push(box);
      }
    }

    const taken = focus.concat(clusters);
    let room = MAX_LABELS - named;
    for (let i = 0; i < found && room > 0; i++) {
      const { id } = near[i];
      const spot = measure(id, CLEARANCE);
      if (!spot) continue;
      const box = above(spot);
      if (box.x0 < 0 || box.x1 > width || box.y1 > height) continue;
      if (overlapsAny(box, taken, before.has(id) ? 0 : NEWCOMER_MARGIN_PX)) continue;
      show(id, spot, box);
      taken.push(box);
      room--;
    }
  });

  return (
    <group ref={root}>
      {ids.map((id) => {
        const node = nodes[nodeIdToIdx.get(id) ?? -1];
        if (!node) return null;
        const isHovered = id === hoveredId;
        const isSelected = id === selectedId;
        return (
          <NodeLabel
            key={id}
            id={id}
            content={node.content}
            type={isSelected || isHovered ? node.type : null}
            order={
              isHovered
                ? LABEL_ORDER.hovered
                : isSelected
                  ? LABEL_ORDER.selected
                  : LABEL_ORDER.nearby
            }
            labels={labels}
          />
        );
      })}
    </group>
  );
}

interface NodeLabelProps {
  id: string;
  content: string;
  /** Named under the title, for the selected and the hovered memory. */
  type: string | null;
  order: number;
  labels: Map<string, Label>;
}

const NodeLabel = memo(function NodeLabel({ id, content, type, order, labels }: NodeLabelProps) {
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const title = useRef<LabelText>(null);
  const typeLine = useRef<LabelText>(null);
  const [material] = useState(() => overlayTextMaterial.clone());
  useLayoutEffect(() => {
    if (!group.current || !body.current || !title.current) return;
    labels.set(id, { group: group.current, body: body.current, title: title.current, type: typeLine });
    return () => void labels.delete(id);
  }, [id, labels]);

  return (
    <group ref={group} visible={false}>
      <Billboard>
        <group ref={body}>
          <Text
            ref={title}
            position={[0, type ? TYPE_LINE : 0, 0]}
            fontSize={1}
            maxWidth={MAX_WIDTH}
            color="#f1f5f9"
            anchorX="center"
            anchorY="bottom"
            outlineWidth={OUTLINE}
            outlineColor="#000000"
            renderOrder={order}
            material={material}
          >
            {content.length > 30 ? `${content.slice(0, 30)}...` : content}
          </Text>
          {type && (
            <Text
              ref={typeLine}
              fontSize={TYPE_SIZE}
              color="#94a3b8"
              anchorX="center"
              anchorY="bottom"
              outlineWidth={OUTLINE * TYPE_SIZE}
              outlineColor="#000000"
              renderOrder={order}
              material={material}
            >
              {type}
            </Text>
          )}
        </group>
      </Billboard>
    </group>
  );
});
