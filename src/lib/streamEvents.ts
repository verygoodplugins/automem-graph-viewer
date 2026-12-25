import type { StreamEvent } from '@/api/stream'
import { currentRelationType } from '@/lib/edgeStyles'

/**
 * Turns raw activity-stream events into ticker rows.
 *
 * Every row separates FACTS (type, counts, timings — fine on a shared screen)
 * from TEXT (a content preview or a search query — private). The ticker masks
 * `text` until the user asks to see it; nothing private ever goes in `facts`.
 */

export type ActivityKind =
  | 'store'
  | 'recall'
  | 'associate'
  | 'update'
  | 'delete'
  | 'consolidate'
  | 'other'

export interface ActivityItem {
  key: number
  kind: ActivityKind
  /** Verb for the row: "Stored", "Recalled"… */
  label: string
  /** Safe-to-show details. */
  facts: string[]
  /** Private text (content preview / query); masked unless revealed. */
  text: string | null
  /** Memories this event names, primary first. Empty when it names none. */
  nodeIds: string[]
  /** Memory type, when the event carries one (drives the swatch). */
  memoryType?: string
  receivedAt: number
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function ms(value: unknown): string | null {
  const n = num(value)
  return n == null ? null : `${Math.round(n)} ms`
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`
}

function relationLabel(type: string): string {
  return currentRelationType(type).toLowerCase().replace(/_/g, ' ')
}

function compact<T>(values: (T | null | undefined | false)[]): T[] {
  return values.filter((v): v is T => v != null && v !== false)
}

/**
 * Describe an event for the ticker, or `null` for events that are plumbing
 * rather than something a person did (enrichment progress).
 *
 * `receivedAt` is when the event ARRIVED. Pass it for anything described
 * later than that (events held while paused), or a replayed row reads "now".
 */
export function describeEvent(
  event: StreamEvent,
  key: number,
  receivedAt: number = Date.now(),
): ActivityItem | null {
  const d = event.data
  const base = { key, receivedAt }

  switch (event.type) {
    case 'memory.store': {
      const id = str(d.id)
      const count = num(d.count) ?? 1
      if (id && count === 1) {
        const importance = num(d.importance)
        return {
          ...base,
          kind: 'store',
          label: 'Stored',
          facts: compact([
            str(d.type),
            importance != null && `importance ${importance.toFixed(2)}`,
            ms(d.elapsed_ms),
          ]),
          text: str(d.content_preview),
          nodeIds: [id],
          memoryType: str(d.type) ?? undefined,
        }
      }
      return {
        ...base,
        kind: 'store',
        label: 'Stored',
        facts: compact([plural(count, 'memory', 'memories'), ms(d.elapsed_ms)]),
        text: null,
        nodeIds: strList(d.ids),
      }
    }

    case 'memory.recall': {
      const results = num(d.result_count)
      // A recall by tag or time window has no query text; the server sends this
      // placeholder. It is not private text and must not be drawn as a mask.
      const query = str(d.query)
      const hasQuery = query !== null && query !== '(no query)'
      return {
        ...base,
        kind: 'recall',
        label: 'Recalled',
        facts: compact([
          !hasQuery && 'no query',
          results != null && plural(results, 'result', 'results'),
          ms(d.elapsed_ms),
        ]),
        text: hasQuery ? query : null,
        // The server does not say WHICH memories a recall returned, so a
        // recall can be listed but not lit on the graph.
        nodeIds: [],
      }
    }

    case 'memory.associate': {
      const a = str(d.memory1_id)
      const b = str(d.memory2_id)
      if (a && b) {
        const strength = num(d.strength)
        return {
          ...base,
          kind: 'associate',
          label: 'Linked',
          facts: compact([
            str(d.relation_type) && relationLabel(str(d.relation_type)!),
            strength != null && `strength ${strength.toFixed(2)}`,
          ]),
          text: null,
          nodeIds: [a, b],
        }
      }
      const count = num(d.count) ?? 0
      // A batch in which every link failed still emits the event, with count 0.
      if (count <= 0) return null
      return {
        ...base,
        kind: 'associate',
        label: 'Linked',
        facts: compact([
          plural(count, 'link', 'links'),
          Array.from(new Set(strList(d.relation_types).map(relationLabel))).join(', ') || null,
        ]),
        text: null,
        nodeIds: [],
      }
    }

    case 'memory.update': {
      const id = str(d.id)
      const fields = strList(d.fields)
      return {
        ...base,
        kind: 'update',
        label: 'Updated',
        facts: compact([str(d.type), fields.length > 0 && fields.join(', ')]),
        text: str(d.content_preview),
        nodeIds: id ? [id] : [],
        memoryType: str(d.type) ?? undefined,
      }
    }

    case 'memory.delete': {
      const count = num(d.count) ?? 1
      return {
        ...base,
        kind: 'delete',
        label: 'Deleted',
        facts: [plural(count, 'memory', 'memories')],
        text: null,
        // Not selectable: the memory is gone from the store, even though its
        // node stays in the scene until the next overview load.
        nodeIds: [],
      }
    }

    case 'consolidation.run': {
      return {
        ...base,
        kind: 'consolidate',
        label: d.success === false ? 'Consolidation failed' : 'Consolidated',
        // No timing or count: the server's `elapsed_ms` for this event times
        // its own bookkeeping, and `affected_count` is 0 for decay runs
        // (verygoodplugins/automem#328, #323). Not showing numbers known wrong.
        facts: compact([str(d.task_type) ?? str(d.mode) ?? str(d.task)]),
        text: null,
        nodeIds: [],
      }
    }

    default:
      // Enrichment progress drives graph wiring (see useLiveActivity) but is
      // not a row: one "Stored" line per memory is the readable unit.
      if (event.type.startsWith('enrichment.')) return null
      return { ...base, kind: 'other', label: event.type, facts: [], text: null, nodeIds: [] }
  }
}
