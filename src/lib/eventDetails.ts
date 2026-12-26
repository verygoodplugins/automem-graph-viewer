/**
 * What an activity event says, for the tooltip of its ticker row: what a recall
 * asked for and what it returned, what was stored, which memories were linked.
 *
 * Nothing is fetched for it. The text of a memory is the loaded one, looked up
 * when the tooltip is written, else the preview the event came with.
 *
 * Every line is marked private or not when the event arrives. While text is
 * hidden only numbers, yes/no values and known option names are shown. Anything
 * else waits for Show text: memory text always, and any field this file does not
 * know, so a new one can never bring text up unasked.
 */

interface DetailLine {
  label: string
  value: string
  /** Free text, or possibly so: left out while text is hidden. */
  private: boolean
}

/** The memories an event is about. */
interface DetailMemories {
  ids: readonly string[]
  /** One label for each. Without them, a list is numbered. */
  labels?: readonly string[]
  /** How many there were in all. The server does not name every one of a large set. */
  total: number
  /** The text the event came with, when it is about one memory. */
  preview?: string | null
  /** The text was changed: a loaded memory still has the one it was loaded with. */
  textChanged?: boolean
}

export interface EventDetails {
  /** Said before the memories: what a recall asked. */
  head?: DetailLine[]
  memories?: DetailMemories
  lines: DetailLine[]
  /** Something to know about the lines themselves. */
  note?: string
}

/** `text` is always private. A set lists the only values that are not. */
type Shape = 'text' | 'plain' | ReadonlySet<string>

/**
 * The parameters of `/recall`, in the order they are listed. A Map, so that a
 * parameter called "constructor" finds nothing.
 */
const KNOWN = new Map<string, readonly [label: string, shape: Shape]>([
  ['query', ['Query', 'text']],
  ['queries', ['Queries', 'text']],
  ['limit', ['Limit', 'plain']],
  ['per_query_limit', ['Limit per query', 'plain']],
  ['sort', ['Sort', new Set(['score', 'time_desc', 'time_asc', 'updated_desc', 'updated_asc'])]],
  ['time_query', ['Time range', 'text']],
  ['start', ['From', 'text']],
  ['end', ['Until', 'text']],
  ['tags', ['Tags', 'text']],
  ['tag_mode', ['Tag mode', new Set(['any', 'all'])]],
  ['tag_match', ['Tag match', new Set(['exact', 'prefix'])]],
  ['exclude_tags', ['Excluded tags', 'text']],
  ['min_score', ['Minimum score', 'plain']],
  ['adaptive_floor', ['Adaptive floor', 'plain']],
  ['scope_fallback', ['Scope fallback', 'plain']],
  ['expand_relations', ['Expand relations', 'plain']],
  ['expand_entities', ['Expand entities', 'plain']],
  ['expand_respect_tags', ['Expand within tags', 'plain']],
  ['expand_min_importance', ['Expand min importance', 'plain']],
  ['expand_min_strength', ['Expand min strength', 'plain']],
  ['relation_limit', ['Relation limit', 'plain']],
  ['expansion_limit', ['Expansion limit', 'plain']],
  ['context', ['Context', 'text']],
  ['language', ['Language', 'text']],
  ['active_path', ['Active path', 'text']],
  ['context_tags', ['Context tags', 'text']],
  ['context_types', ['Context types', 'text']],
  ['priority_ids', ['Priority IDs', 'text']],
  ['auto_decompose', ['Auto decompose', 'plain']],
  ['recency_bias', ['Recency bias', new Set(['auto', 'on', 'off'])]],
  ['state_mode', ['State mode', new Set(['current', 'history'])]],
  ['current_only', ['Current only', 'plain']],
  ['state_debug', ['State debug', 'plain']],
])

/** The request fields every server sends. `params`, when there is one, wins over them. */
const SHORT_FIELDS = ['query', 'limit', 'tags'] as const

/**
 * Longest tooltip, in characters. Chromium is known to cut a native one off at
 * 1,024, and what is lost would be its end. So it is made to fit: the memories
 * share the room the rest leaves them.
 */
const MAX_TOOLTIP = 1000
/** Room the facts of an event get before its memories. They also get what those leave over. */
const MAX_FACTS = 380
/** Longest value shown. */
const MAX_VALUE = 240
/** The text of one memory in a list: no longer than this, and not listed at all under the least. */
const MAX_CONTENT_IN_LIST = 110
const MIN_CONTENT_IN_LIST = 32
const MAX_LABEL = 40
/** Unknown parameters listed at most. */
const MAX_UNKNOWN = 20
/** More numbers in a row than this is an embedding, not a setting. */
const MAX_NUMBERS = 8
const NOT_SHOWN = 'sent, not shown'

/** The server's stand-in for a recall without query text. It is not private text. */
export function isNoQuery(value: unknown): boolean {
  return value === '(no query)'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Not set, however the server spells that. */
function isUnset(value: unknown): boolean {
  if (value == null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return isRecord(value) && Object.keys(value).length === 0
}

function isVector(key: string, value: unknown): boolean {
  if (typeof value !== 'string' && typeof value !== 'object') return false
  if (/embedding|vector/i.test(key)) return true
  return (
    Array.isArray(value) &&
    value.length > MAX_NUMBERS &&
    value.every((v) => typeof v === 'number')
  )
}

/** On one line, and no longer than is readable. */
function tidy(text: string, max = MAX_VALUE): string {
  const start = text.slice(0, max * 4)
  const flat = start.replace(/\s+/g, ' ').trim()
  if (flat.length <= max && start.length === text.length) return flat
  // Never half of a surrogate pair at the end.
  return `${flat.slice(0, max).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

function valueText(value: unknown): string {
  if (typeof value === 'string') return tidy(value)
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (value == null) return ''
  try {
    return tidy(JSON.stringify(value, (key, v) => (isVector(key, v) ? NOT_SHOWN : v)) ?? '')
  } catch {
    return NOT_SHOWN // nested too deep to write out
  }
}

function listText(values: readonly unknown[]): string {
  let out = ''
  for (let i = 0; i < values.length; i++) {
    const text = valueText(values[i])
    if (!text) continue
    const next = out ? `${out}, ${text}` : text
    if (out && next.length > MAX_VALUE) return `${out} and ${values.length - i} more`
    out = next
  }
  return out
}

/** "expandDepth" and "expand_depth" both read "Expand depth". */
function readable(key: string): string {
  const words = key
    .slice(0, MAX_LABEL)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[\s_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unnamed'
}

function isPrivate(key: string, value: unknown): boolean {
  const shape = KNOWN.get(key)?.[1]
  // Nobody has looked at what an unknown one can hold, its name included.
  if (!shape) return true
  if (isVector(key, value)) return false // shown as "sent", never its content
  if (shape === 'text') return true
  if (typeof value === 'number' || typeof value === 'boolean') return false
  if (typeof value !== 'string') return true
  if (shape === 'plain') return !/^(-?\d+(\.\d+)?|true|false)$/i.test(value)
  return !shape.has(value)
}

function numberLine(label: string, value: unknown, unit = ''): DetailLine[] {
  if (typeof value !== 'number' || !Number.isFinite(value)) return []
  return [{ label, value: `${Math.round(value).toLocaleString()}${unit}`, private: false }]
}

/** Read what a recall event says. Takes any shape: the event comes off the network. */
export function describeRecall(
  data: Record<string, unknown>,
  ids: readonly string[],
): EventDetails {
  const params = isRecord(data.params) && !isUnset(data.params) ? data.params : null
  const sent = new Map<string, unknown>()
  for (const key of SHORT_FIELDS) {
    if (!isUnset(data[key]) && !isNoQuery(data[key])) sent.set(key, data[key])
  }
  if (params) {
    // For several queries the short field is all of them run together.
    if (!isUnset(params.queries)) sent.delete('query')
    for (const key of Object.keys(params)) {
      if (!isUnset(params[key]) && !isNoQuery(params[key])) sent.set(key, params[key])
    }
  }

  const head: DetailLine[] = []
  const lines: DetailLine[] = [
    ...numberLine('Returned', data.result_count),
    ...numberLine('Took', data.elapsed_ms, ' ms'),
  ]
  const add = (key: string) => {
    const raw = sent.get(key)
    const value = isVector(key, raw)
      ? NOT_SHOWN
      : Array.isArray(raw)
        ? listText(raw)
        : valueText(raw)
    if (!value) return
    const line = { label: KNOWN.get(key)?.[0] ?? readable(key), value, private: isPrivate(key, raw) }
    ;(key === 'query' || key === 'queries' ? head : lines).push(line)
  }
  KNOWN.forEach((_, key) => {
    if (sent.has(key)) add(key)
  })
  const unknown = Array.from(sent.keys()).filter((key) => !KNOWN.has(key))
  unknown.slice(0, MAX_UNKNOWN).forEach(add)
  if (unknown.length > MAX_UNKNOWN) {
    lines.push({ label: 'Other parameters', value: `${unknown.length - MAX_UNKNOWN} not listed`, private: false })
  }
  const total = typeof data.result_count === 'number' ? data.result_count : 0
  return {
    head,
    memories: ids.length > 0 ? { ids, total: Math.max(total, ids.length) } : undefined,
    lines,
    note: params
      ? undefined
      : 'The server cuts long queries and tag lists.',
  }
}

/**
 * The fields of the other events, in the order they are listed. What an event
 * does not have is left out. Fields known to be wrong are not here on purpose
 * (see `consolidation.run` in lib/streamEvents).
 */
const FIELDS: readonly [key: string, label: string, private_: boolean][] = [
  ['relation_type', 'Relation', false],
  ['relation_types', 'Relations', false],
  ['strength', 'Strength', false],
  ['fields', 'Changed', false],
  ['type', 'Type', false],
  ['importance', 'Importance', false],
  ['tags', 'Tags', true],
  ['failed_count', 'Failed', false],
  ['task_type', 'Task', false],
  ['steps', 'Steps', false],
  ['next_scheduled', 'Next run, from then', false],
]

/** Read what a store, link, update, delete or consolidation event says. */
export function describeFields(
  data: Record<string, unknown>,
  memories?: DetailMemories,
): EventDetails {
  const lines: DetailLine[] = []
  for (const [key, label, isText] of FIELDS) {
    const raw = data[key]
    if (isUnset(raw)) continue
    const value = Array.isArray(raw) ? listText(raw) : valueText(raw)
    if (value) lines.push({ label, value, private: isText })
  }
  lines.push(...numberLine('Size', data.size_bytes, ' bytes'))
  if (memories) lines.push(...numberLine('Took', data.elapsed_ms, ' ms'))
  if (memories?.ids.length === 1) {
    lines.push({ label: 'ID', value: tidy(memories.ids[0]), private: false })
  }
  return { memories, lines }
}

/** As many of these as fit. The last line then says how many did not. */
function fit(lines: readonly string[], max: number): string[] {
  let used = 0
  const n = lines.findIndex((line) => (used += line.length + 1) > max)
  return n < 0 ? [...lines] : [...lines.slice(0, n), `${lines.length - n} more not listed here.`]
}

/** The memories, one per line, as far as their text is here and in this much room. */
function memoryLines(
  { ids, labels, total, preview, textChanged }: DetailMemories,
  contentOf: (id: string) => string | undefined,
  room: number,
): string[] {
  if (total === 1 && !labels) {
    const loaded = ids.length > 0 ? contentOf(ids[0]) : undefined
    const text = textChanged ? preview || loaded : loaded || preview
    return [text ? tidy(text, room - 1) : 'Not in the graph, so its text is not here.']
  }
  if (labels) {
    const each = Math.floor(room / ids.length) - MAX_LABEL
    return ids.map((id, i) => {
      const text = contentOf(id)
      return `${labels[i]}: ${text ? tidy(text, each) : 'not in the graph'}`
    })
  }
  const texts = ids.flatMap((id, i) => {
    const text = contentOf(id)
    return text ? { text, at: i + 1 } : []
  })
  const more = [
    [ids.length - texts.length, 'not in the graph'],
    [total - ids.length, 'not named by the server'],
  ] as const
  const rest = more.flatMap(([n, why]) => (n > 0 ? `${n.toLocaleString()} more ${why}.` : []))
  // "12. " before and "…" and a line break after each, and the lines below them.
  const left = room - rest.join('\n').length - MAX_LABEL
  const each = Math.min(MAX_CONTENT_IN_LIST, Math.floor(left / Math.max(1, texts.length)) - 6)
  const lines = texts.map(({ text, at }) => `${at}. ${tidy(text, Math.max(MIN_CONTENT_IN_LIST, each))}`)
  return [...fit(lines, left), ...rest]
}

/**
 * The whole tooltip. While text is hidden the private lines are left out, and so
 * are the memories. `contentOf` finds the text of a loaded memory. `hint` is what
 * a click on the row does.
 */
export function detailsTooltip(
  { head = [], memories, lines, note }: EventDetails,
  showText: boolean,
  contentOf: (id: string) => string | undefined,
  hint?: string,
): string {
  const write = (list: readonly DetailLine[]) =>
    list.filter((l) => showText || !l.private).map((l) => `${l.label}: ${l.value}`)
  const facts = write(lines)
  const hides = memories !== undefined || [...head, ...lines].some((l) => l.private)
  const notes = [!showText && hides ? 'Turn on Show text to see the rest.' : '', note ?? ''].filter(Boolean)
  const join = (blocks: readonly string[][]) =>
    blocks
      .filter((block) => block.length > 0)
      .map((block) => block.join('\n'))
      .join('\n\n')
  const asked = write(head)
  const all = (named: string[], factRoom: number) =>
    join([asked, named, [...fit(facts, factRoom), ...notes], hint ? [hint] : []])
  // What is left with this much of the facts in it, and a blank line and the
  // "more not listed" line still to come.
  const roomBeside = (named: string[], factRoom: number) =>
    MAX_TOOLTIP - all(named, factRoom).length - 2 - MAX_LABEL
  const named =
    memories && showText ? memoryLines(memories, contentOf, roomBeside([], MAX_FACTS)) : []
  const spare = Math.max(0, roomBeside(named, 0))
  return all(named, Math.max(MAX_FACTS, spare))
}
