import type { StreamEvent } from '@/api/stream'
import { currentRelationType } from '@/lib/edgeStyles'
import { describeFields, describeRecall, isNoQuery, type EventDetails } from '@/lib/eventDetails'

/**
 * Turns raw activity-stream events into ticker rows.
 *
 * Every row separates FACTS (type, counts, timings — fine on a shared screen)
 * from TEXT (a content preview or a search query — private). The ticker masks
 * `text` until the user asks to see it; nothing private ever goes in `facts`.
 * A row's `details` hold both, each line marked (see lib/eventDetails).
 */

export type ActivityKind =
  | 'store'
  | 'recall'
  | 'associate'
  | 'update'
  | 'delete'
  | 'consolidate'
  | 'other'

/** A recall that can be opened on the graph. */
export interface RecallRef {
  /** Result ids in the order returned, without repeats. The server sends the first 25. */
  ids: string[]
  /** How many results the recall had. Can be more than `ids` names. */
  total: number
  /** One of the viewer's own searches, not an agent's recall. */
  own: boolean
  /** How long it took, ready to show ("41 ms"). */
  elapsed: string | null
}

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
  /**
   * The memories a recall returned, when the server names them. Kept apart from
   * `nodeIds`: a recall is opened as a whole, it does not select one memory.
   */
  recall?: RecallRef
  /** Everything the event says, for the row's tooltip. */
  details?: EventDetails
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

/**
 * The result ids of a `memory.recall` event, in the order returned. Null when
 * the server does not send them, which is not the same as a recall that found
 * nothing.
 */
export function recallResultIds(event: StreamEvent): string[] | null {
  const raw = event.data.result_ids
  if (!Array.isArray(raw)) return null
  return Array.from(new Set(strList(raw).filter((id) => id.length > 0)))
}

/** The memories an event is about, and the link it is about if it is one. */
export interface EventSubject {
  /** In the event's order, without repeats. The server names 25 of a recall and 5 of a batch at most. */
  ids: string[]
  link: { from: string; to: string } | null
}

/** Which memories an event is about. Null when it names none. */
export function eventSubject({ type, data }: StreamEvent): EventSubject | null {
  const one = (id: string | null) => (id ? { ids: [id], link: null } : null)
  switch (type) {
    case 'memory.store': {
      if (str(data.id)) return one(str(data.id))
      const ids = Array.from(new Set(strList(data.ids).filter(Boolean)))
      return ids.length > 0 ? { ids, link: null } : null
    }
    case 'memory.recall': {
      const ids = recallResultIds({ type, data, timestamp: '' })
      return ids?.length ? { ids, link: null } : null
    }
    case 'memory.associate': {
      const from = str(data.memory1_id)
      const to = str(data.memory2_id)
      return from && to && from !== to ? { ids: [from, to], link: { from, to } } : null
    }
    case 'memory.update':
    case 'memory.delete':
      return one(str(data.id))
    default:
      return null
  }
}

/**
 * How much of a recall the graph shows. Counts only what the server named: it
 * sends the first 25 ids of a larger recall.
 */
export function recallInView(recall: RecallRef, inView: number): string {
  const named = recall.ids.length
  return named < recall.total
    ? `${inView} of the first ${named} in view`
    : `${inView} in view`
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
 * `own` marks a recall as one of the viewer's own searches (see lib/ownRecalls).
 */
export function describeEvent(
  event: StreamEvent,
  key: number,
  receivedAt: number = Date.now(),
  own = false,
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
          details: describeFields(d, { ids: [id], total: 1, preview: str(d.content_preview) }),
          memoryType: str(d.type) ?? undefined,
        }
      }
      const ids = strList(d.ids)
      return {
        ...base,
        kind: 'store',
        label: 'Stored',
        facts: compact([plural(count, 'memory', 'memories'), ms(d.elapsed_ms)]),
        text: null,
        nodeIds: ids,
        details: describeFields(d, { ids, total: Math.max(count, ids.length) }),
      }
    }

    case 'memory.recall': {
      const results = num(d.result_count)
      // A recall by tag or time window has no query text; the server sends this
      // placeholder. It is not private text and must not be drawn as a mask.
      const query = str(d.query)
      const hasQuery = query !== null && !isNoQuery(query)
      // An older server does not say WHICH memories a recall returned, and a
      // recall can find nothing. Either way it is listed and cannot be opened.
      const ids = recallResultIds(event)
      const recall: RecallRef | undefined = ids?.length
        ? { ids, total: Math.max(results ?? 0, ids.length), own, elapsed: ms(d.elapsed_ms) }
        : undefined
      return {
        ...base,
        kind: 'recall',
        label: own ? 'Your search' : 'Recalled',
        facts: compact([
          !hasQuery && 'no query',
          results != null && plural(results, 'result', 'results'),
          // With `recall` set the row puts its in-view count before the time.
          !recall && ms(d.elapsed_ms),
        ]),
        text: hasQuery ? query : null,
        nodeIds: [],
        recall,
        details: describeRecall(d, ids ?? []),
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
          details: describeFields(
            { ...d, relation_type: str(d.relation_type) && relationLabel(str(d.relation_type)!) },
            { ids: [a, b], labels: ['From', 'To'], total: 2 },
          ),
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
        details: describeFields({
          relation_types: Array.from(new Set(strList(d.relation_types).map(relationLabel))),
          failed_count: d.failed_count,
        }),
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
        details: describeFields(
          d,
          id
            ? {
                ids: [id],
                total: 1,
                preview: str(d.content_preview),
                // Not said by an older server: then it may have been.
                textChanged: !Array.isArray(d.fields) || d.fields.includes('content'),
              }
            : undefined,
        ),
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
        // node stays in the scene until the next overview load. Its text is still
        // here too, so the tooltip can say what it was.
        nodeIds: [],
        details: describeFields(d, str(d.id) ? { ids: [str(d.id)!], total: 1 } : undefined),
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
        details: describeFields({
          steps: d.steps,
          next_scheduled: d.next_scheduled === 'unknown' ? null : d.next_scheduled,
        }),
      }
    }

    default:
      // Enrichment progress drives graph wiring (see useLiveActivity) but is
      // not a row: one "Stored" line per memory is the readable unit.
      if (event.type.startsWith('enrichment.')) return null
      return { ...base, kind: 'other', label: event.type, facts: [], text: null, nodeIds: [] }
  }
}
