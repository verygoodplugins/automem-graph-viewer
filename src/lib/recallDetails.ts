/**
 * What a `memory.recall` event says about the request, for the tooltip of its
 * ticker row.
 *
 * Every line is marked private or not when the event arrives. While text is
 * hidden only numbers, yes/no values and known option names are shown. Anything
 * else waits for Show text. A parameter this file does not know follows the same
 * rule, so a new one can never bring text up unasked.
 */

interface RecallDetailLine {
  label: string
  value: string
  /** Free text, or possibly so: left out while text is hidden. */
  private: boolean
}

export interface RecallDetails {
  lines: RecallDetailLine[]
  /** The server sent its short fields only, not the full request. */
  summaryOnly: boolean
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

/** Longest value shown, in characters. */
const MAX_VALUE = 400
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
function tidy(text: string): string {
  const start = text.slice(0, MAX_VALUE * 4)
  const flat = start.replace(/\s+/g, ' ').trim()
  if (flat.length <= MAX_VALUE && start.length === text.length) return flat
  // Never half of a surrogate pair at the end.
  return `${flat.slice(0, MAX_VALUE).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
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
  // An unknown name is only shown if it can be a parameter name: it may be text too.
  if (!shape && !/^[a-z][a-z0-9_]*$/i.test(key)) return true
  if (isVector(key, value)) return false // shown as "sent", never its content
  if (shape === 'text') return true
  if (typeof value === 'number' || typeof value === 'boolean') return false
  if (typeof value !== 'string') return true
  if (shape === 'plain') return !/^(-?\d+(\.\d+)?|true|false)$/i.test(value)
  return !shape?.has(value)
}

/** Read what a recall event says. Takes any shape: the event comes off the network. */
export function describeRecall(data: Record<string, unknown>): RecallDetails {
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

  const lines: RecallDetailLine[] = []
  const add = (key: string) => {
    const raw = sent.get(key)
    const value = isVector(key, raw)
      ? NOT_SHOWN
      : Array.isArray(raw)
        ? listText(raw)
        : valueText(raw)
    if (!value) return
    lines.push({ label: KNOWN.get(key)?.[0] ?? readable(key), value, private: isPrivate(key, raw) })
  }
  KNOWN.forEach((_, key) => {
    if (sent.has(key)) add(key)
  })
  const unknown = Array.from(sent.keys()).filter((key) => !KNOWN.has(key))
  unknown.slice(0, MAX_UNKNOWN).forEach(add)
  if (unknown.length > MAX_UNKNOWN) {
    lines.push({ label: 'Other parameters', value: `${unknown.length - MAX_UNKNOWN} not listed`, private: false })
  }

  const fact = (label: string, value: unknown, unit = '') => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    lines.push({ label, value: `${Math.round(value).toLocaleString()}${unit}`, private: false })
  }
  fact('Returned', data.result_count)
  fact('Took', data.elapsed_ms, ' ms')
  return { lines, summaryOnly: params === null }
}

/** One parameter per line. While text is hidden the private ones are left out. */
export function recallTooltip({ lines, summaryOnly }: RecallDetails, showText: boolean): string {
  const shown = showText ? lines : lines.filter((line) => !line.private)
  const out = shown.map((line) => `${line.label}: ${line.value}`)
  if (shown.length < lines.length) out.push('Turn on Show text to see the rest.')
  if (summaryOnly) out.push('This server sends only a summary. Long queries and tag lists are cut.')
  return out.join('\n')
}
