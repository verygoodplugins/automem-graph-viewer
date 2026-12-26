import { useRef, useLayoutEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { SimulationNode } from "@/lib/types";

interface PositionInterpolationConfig {
  lerpSpeed?: number;
  layoutTick?: number;
}

// World units per axis. A node this close to its target counts as arrived.
const ARRIVED = 0.01;

/**
 * Manages animated node positions with smooth interpolation.
 * Must be called inside a R3F Canvas context (uses useFrame).
 */
export function usePositionInterpolation(
  layoutNodes: SimulationNode[],
  config: PositionInterpolationConfig = {},
) {
  const { lerpSpeed = 5, layoutTick = 0 } = config;
  const nodeCount = layoutNodes.length;
  const invalidate = useThree((s) => s.invalidate);

  const currentPositions = useRef(new Float32Array(0));
  const targetPositions = useRef(new Float32Array(0));
  const basePositions = useRef(new Float32Array(0));

  // Node ID to array index mapping
  const nodeIdToIdx = useMemo(() => {
    const map = new Map<string, number>();
    layoutNodes.forEach((n, i) => {
      map.set(n.id, i);
    });
    return map;
  }, [layoutNodes]);

  // The id-to-index map the buffers are laid out by right now.
  const heldRef = useRef<Map<string, number>>(new Map());

  // Update base and target positions when layout changes or simulation ticks.
  // A layout effect, so that no frame is drawn with the new indices and the old
  // buffers.
  useLayoutEffect(() => {
    const held = heldRef.current;
    if (held !== nodeIdToIdx) {
      // The set of nodes changed. One that was here before goes on from where it
      // is drawn, wherever its slot is now, so that an arrival never makes the
      // rest of the graph jump. One that is new starts where the layout put it:
      // it grows in on the spot and does not fly in.
      const before = currentPositions.current;
      const current = new Float32Array(nodeCount * 3);
      layoutNodes.forEach((n, i) => {
        const from = held.get(n.id);
        if (from !== undefined) {
          current.set(before.subarray(from * 3, from * 3 + 3), i * 3);
        } else {
          current[i * 3] = n.x ?? 0;
          current[i * 3 + 1] = n.y ?? 0;
          current[i * 3 + 2] = n.z ?? 0;
        }
      });
      currentPositions.current = current;
      if (basePositions.current.length !== current.length) {
        targetPositions.current = new Float32Array(current.length);
        basePositions.current = new Float32Array(current.length);
      }
      heldRef.current = nodeIdToIdx;
    }

    for (let i = 0; i < layoutNodes.length; i++) {
      const n = layoutNodes[i];
      const offset = i * 3;
      basePositions.current[offset] = n.x ?? 0;
      basePositions.current[offset + 1] = n.y ?? 0;
      basePositions.current[offset + 2] = n.z ?? 0;
    }
    targetPositions.current.set(basePositions.current);
    // Performance mode draws on demand, and a layout tick alone asks for nothing:
    // without this the graph moves only when something else causes a frame.
    invalidate();
  }, [layoutNodes, layoutTick, nodeCount, nodeIdToIdx, invalidate]);

  // Lerp current positions toward targets each frame
  useFrame((state, delta) => {
    const cur = currentPositions.current;
    const tgt = targetPositions.current;
    if (cur.length === 0) return;

    const t = Math.min(1, delta * lerpSpeed);
    let moving = false;
    for (let i = 0; i < cur.length; i++) {
      const gap = tgt[i] - cur[i];
      if (Math.abs(gap) > ARRIVED) moving = true;
      cur[i] += gap * t;
    }
    // Nodes trail the layout, so keep drawing until the last one catches up. The
    // meshes may have read this frame's positions already, hence the gap BEFORE
    // the step: anything that moved gets one more frame to be drawn in.
    if (moving) state.invalidate();
  });

  return {
    currentPositions,
    targetPositions,
    basePositions,
    nodeIdToIdx,
  };
}

/**
 * Read the current animated position for a node by index.
 * Falls back to (0,0,0) if index is out of range.
 */
export function readAnimatedPosition(
  positions: Float32Array,
  idx: number,
  out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
) {
  const off = idx * 3;
  if (off + 2 < positions.length) {
    out.x = positions[off];
    out.y = positions[off + 1];
    out.z = positions[off + 2];
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}
