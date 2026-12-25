import type { RelationType, RelationshipVisibility } from './types'

export interface EdgeStyle {
  color: string           // Hex color
  opacity: number         // 0-1
  category: 'causal' | 'temporal' | 'associative' | 'conflict' | 'hierarchical' | 'inferred'
  label: string           // Human-readable name
}

/**
 * Edge styles by relationship type
 * Organized by semantic category for visual coherence
 */
export const EDGE_STYLES: Record<RelationType, EdgeStyle> = {
  // Causal/Flow relationships
  LEADS_TO: {
    color: '#3B82F6',      // Blue
    opacity: 0.8,
    category: 'causal',
    label: 'Leads To',
  },
  EVOLVED_INTO: {
    color: '#06B6D4',      // Cyan
    opacity: 0.7,
    category: 'causal',
    label: 'Evolved Into',
  },
  DERIVED_FROM: {
    color: '#A855F7',      // Purple
    opacity: 0.7,
    category: 'causal',
    label: 'Derived From',
  },

  // Temporal relationships
  OCCURRED_BEFORE: {
    color: '#6B7280',      // Gray
    opacity: 0.6,
    category: 'temporal',
    label: 'Occurred Before',
  },
  INVALIDATED_BY: {
    color: '#F97316',      // Orange
    opacity: 0.6,
    category: 'temporal',
    label: 'Invalidated By',
  },

  // Associative relationships
  RELATES_TO: {
    color: '#94A3B8',      // Slate
    opacity: 0.6,
    category: 'associative',
    label: 'Relates To',
  },
  EXEMPLIFIES: {
    color: '#10B981',      // Emerald
    opacity: 0.6,
    category: 'associative',
    label: 'Exemplifies',
  },
  REINFORCES: {
    color: '#22C55E',      // Green
    opacity: 0.6,
    category: 'associative',
    label: 'Reinforces',
  },

  // Conflict relationships
  CONTRADICTS: {
    color: '#EF4444',      // Red
    opacity: 0.7,
    category: 'conflict',
    label: 'Contradicts',
  },

  // Preference/Hierarchy
  PREFERS_OVER: {
    color: '#8B5CF6',      // Violet
    opacity: 0.6,
    category: 'hierarchical',
    label: 'Prefers Over',
  },
  PART_OF: {
    color: '#64748B',      // Slate darker
    opacity: 0.6,
    category: 'hierarchical',
    label: 'Part Of',
  },

  // Inferred: types the server writes on its own. Muted earth tones, to read apart
  // from the brighter authored colours. At rest each one stays dimmer than a
  // RELATES_TO of the same strength (the darkest authored types, like PART_OF,
  // can still be dimmer).
  SIMILAR_TO: {
    color: '#808858',      // Olive
    // Stored once in each direction, so two lines blend on the same arc. Half the
    // usual opacity keeps the pair below one RELATES_TO line, at rest and selected.
    opacity: 0.3,
    category: 'inferred',
    label: 'Similar To',
  },
  PRECEDED_BY: {
    color: '#8A5A52',      // Clay
    opacity: 0.6,
    category: 'inferred',
    label: 'Preceded By',
  },
  DISCOVERED: {
    color: '#B88098',      // Dusty rose
    opacity: 0.6,
    category: 'inferred',
    label: 'Discovered',
  },
}

// Old names of DISCOVERED. AutoMem renames them on links since 0.15, but its stats
// still count them under these names. Every type off the wire goes through this,
// so all surfaces agree.
const LEGACY_DISCOVERED = new Set(['EXPLAINS', 'SHARES_THEME', 'PARALLEL_CONTEXT'])

export function currentRelationType(type: string): RelationType {
  return LEGACY_DISCOVERED.has(type) ? 'DISCOVERED' : (type as RelationType)
}

/**
 * Get style for a relationship type. A type this build does not know (the server
 * also writes SUMMARIZES, for one) gets a neutral style under its own name, so it
 * never poses as RELATES_TO.
 */
export function getEdgeStyle(type: string): EdgeStyle {
  return (
    EDGE_STYLES[type as RelationType] ?? {
      color: '#8C8478',    // Warm gray
      opacity: 0.6,
      category: 'inferred',
      label: type
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' '),
    }
  )
}

/**
 * Whether links of this type are shown: the toggles in Settings -> Relationships.
 * A type this build does not know has no key until it is toggled, so a missing
 * key means shown: new server types must not silently vanish.
 */
export function isRelationVisible(type: string, visibility: RelationshipVisibility): boolean {
  return visibility[type as RelationType] !== false
}

/**
 * Category colors for grouping in UI
 */
export const CATEGORY_COLORS: Record<EdgeStyle['category'], string> = {
  causal: '#3B82F6',
  temporal: '#F97316',
  associative: '#10B981',
  conflict: '#EF4444',
  hierarchical: '#8B5CF6',
  inferred: '#808858',
}
