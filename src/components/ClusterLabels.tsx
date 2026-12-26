import { useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Text, Billboard } from "@react-three/drei";
import type { Group } from "three";
import { activity } from "../lib/activity";
import type { Cluster } from "../hooks/useClusterDetection";

interface ClusterLabelsProps {
  // Hover and click come from the canvas pick in GraphCanvas (pickTarget), which
  // tests this group and reads `userData.cluster` from the text it hits.
  groupRef: RefObject<Group>;
  clusters: Cluster[];
  visible: boolean;
  // Pointed at, or the cluster of the hovered memory.
  hoveredClusterId?: string | null;
  // Pointed at itself.
  pointedClusterId?: string | null;
}

interface ClusterLabelProps {
  cluster: Cluster;
  isHovered: boolean;
  isPointed: boolean;
  anyHovered: boolean;
}

function ClusterLabel({
  cluster,
  isHovered,
  isPointed,
  anyHovered,
}: ClusterLabelProps) {
  // Position label above the cluster centroid
  const yOffset = cluster.radius + 8;

  // Growing also grows the area a click hits. A hovered memory only brightens its
  // cluster's title: grown, the title could cover the pointer and take the click.
  const titleSize = isPointed ? 4 : 3;
  const subtitleOpacity = isHovered ? 1.0 : anyHovered ? 0.4 : 0.7;
  const titleOpacity = isHovered ? 1.0 : anyHovered ? 0.5 : 1.0;

  return (
    <group
      position={[
        cluster.centroid.x,
        cluster.centroid.y + yOffset,
        cluster.centroid.z,
      ]}
    >
      <Billboard follow lockX={false} lockY={false} lockZ={false}>
        <Text
          fontSize={titleSize}
          color={cluster.color}
          anchorX="center"
          anchorY="bottom"
          outlineWidth={0.15}
          outlineColor="#000000"
          fillOpacity={titleOpacity}
          maxWidth={60}
          userData={{ cluster, opacity: titleOpacity }}
        >
          {cluster.label}
        </Text>
        <Text
          fontSize={1.8}
          color="#94A3B8"
          anchorX="center"
          anchorY="top"
          position={[0, -0.5, 0]}
          outlineWidth={0.1}
          outlineColor="#000000"
          fillOpacity={subtitleOpacity}
          userData={{ cluster, opacity: subtitleOpacity }}
        >
          {cluster.memberCount} grouped
          {cluster.taggedCount > cluster.memberCount
            ? ` · ${cluster.taggedCount} tagged`
            : ""}
          {cluster.topTags.length > 0
            ? ` · ${cluster.topTags.slice(0, 3).join(", ")}`
            : ""}
        </Text>
      </Billboard>
    </group>
  );
}

export function ClusterLabels({
  groupRef,
  clusters,
  visible,
  hoveredClusterId,
  pointedClusterId,
}: ClusterLabelsProps) {
  // They step back with the rest of the scene while a live recall plays.
  const faded = useRef(1);
  useFrame(() => {
    const fade = 1 - 0.8 * activity.recede(performance.now());
    if (fade === 1 && faded.current === 1) return;
    faded.current = fade;
    groupRef.current?.traverse((o) => {
      if (o.userData.opacity === undefined) return;
      Object.assign(o, { fillOpacity: o.userData.opacity * fade, outlineOpacity: fade });
    });
  });

  if (!visible || clusters.length === 0) return null;

  const anyHovered = hoveredClusterId != null;

  return (
    <group ref={groupRef}>
      {clusters.map((cluster) => (
        <ClusterLabel
          key={cluster.id}
          cluster={cluster}
          isHovered={hoveredClusterId === cluster.id}
          isPointed={pointedClusterId === cluster.id}
          anyHovered={anyHovered}
        />
      ))}
    </group>
  );
}
