import type { RefObject } from "react";
import { Text, Billboard } from "@react-three/drei";
import type { Group } from "three";
import type { Cluster } from "../hooks/useClusterDetection";

interface ClusterLabelsProps {
  // Hover and click come from the canvas pick in GraphCanvas (pickTarget), which
  // tests this group and reads `userData.cluster` from the text it hits.
  groupRef: RefObject<Group>;
  clusters: Cluster[];
  visible: boolean;
  hoveredClusterId?: string | null;
}

interface ClusterLabelProps {
  cluster: Cluster;
  isHovered: boolean;
  anyHovered: boolean;
}

function ClusterLabel({ cluster, isHovered, anyHovered }: ClusterLabelProps) {
  // Position label above the cluster centroid
  const yOffset = cluster.radius + 8;

  const titleSize = isHovered ? 4 : 3;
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
          userData={{ cluster }}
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
          userData={{ cluster }}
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
}: ClusterLabelsProps) {
  if (!visible || clusters.length === 0) return null;

  const anyHovered = hoveredClusterId != null;

  return (
    <group ref={groupRef}>
      {clusters.map((cluster) => (
        <ClusterLabel
          key={cluster.id}
          cluster={cluster}
          isHovered={hoveredClusterId === cluster.id}
          anyHovered={anyHovered}
        />
      ))}
    </group>
  );
}
