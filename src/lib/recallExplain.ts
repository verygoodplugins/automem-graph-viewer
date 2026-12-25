/**
 * Why a search returned what it returned.
 *
 * `/recall` sends, beside each memory, the score it ranked by and the signals
 * behind that score (`score_components`). The score is exactly
 *
 *   sum(weight x signal)  +  context  +  entity_expansion
 *
 * but the weights are server settings and are not in the response. So this
 * module never assumes them: a set of weights is used only when it reproduces
 * the scores the server sent, and it is called proven only when the response
 * could not have been produced by any other set. When no set fits, results are
 * explained with the signals alone and nothing is drawn as a share of a score.
 *
 * Pure: no React, no fetch, no module state, and it never throws on a
 * malformed response. See docs/superpowers/specs/2026-12-25-why-recalled-design.md.
 */

/** The part of a /recall result this module reads. */
export interface ScoredResult {
  id: string
  final_score?: number
  match_type?: string
  /** Present on a result the server scored itself; absent on a replacement whose score was copied. */
  original_score?: number
  score_components?: Record<string, unknown>
}

/** The part of a /recall response this module reads. */
export interface ScoredResponse {
  results: ScoredResult[]
  query?: string
  keywords?: string[]
  vector_search?: { enabled?: boolean; matched?: boolean }
  score_filter?: { filtered_count?: number }
  context_priority?: { language?: string | null; context?: string | null; injected?: boolean }
}

/** `match`: what in the search it matched. `memory`: about the memory. `boost`: added on top. */
export type SignalGroup = 'match' | 'memory' | 'boost'

interface SignalDef {
  key: string
  label: string
  group: SignalGroup
  /** False for signals the server adds as they are, already in score units. */
  weighted: boolean
  hint: string
}

/**
 * Every signal that is a term of the score. The labels say what the server
 * computes, which is not always what its field name suggests: `relevance` has
 * nothing to do with the search, and `confidence` is about the memory's type.
 */
export const SIGNALS: readonly SignalDef[] = [
  { key: 'vector', label: 'Similar meaning', group: 'match', weighted: true, hint: 'How close its meaning is to the whole search.' },
  { key: 'keyword', label: 'Words found', group: 'match', weighted: true, hint: 'Share of your words found in its text.' },
  { key: 'exact', label: 'Whole query', group: 'match', weighted: true, hint: 'Your entire search equals one of its stored details, or one word of one.' },
  { key: 'tag', label: 'Tag words', group: 'match', weighted: true, hint: 'Share of your words that are a whole tag, or a word in its stored details.' },
  { key: 'metadata', label: 'Details match', group: 'match', weighted: true, hint: 'Your words match a stored detail such as project, repo or tool.' },
  { key: 'importance', label: 'Importance', group: 'memory', weighted: true, hint: 'The importance set on the memory.' },
  { key: 'recency', label: 'Newness', group: 'memory', weighted: true, hint: 'How recently the memory was created.' },
  { key: 'confidence', label: 'Type confidence', group: 'memory', weighted: true, hint: 'How sure the store was of this memory’s type. Not confidence in the match.' },
  { key: 'relevance', label: 'Staying power', group: 'memory', weighted: true, hint: 'A housekeeping score from age, last use, links, importance and type confidence. It does not depend on the search.' },
  { key: 'relation', label: 'Linked', group: 'boost', weighted: true, hint: 'Strength of the link it was reached by.' },
  { key: 'temporal', label: 'Newest here', group: 'boost', weighted: true, hint: 'How new it is compared with the other results of this search.' },
  { key: 'context', label: 'Context boost', group: 'boost', weighted: false, hint: 'Fixed points: the search contains a language or style word, and this memory has a matching tag, type or detail.' },
  { key: 'entity_expansion', label: 'Shared entity', group: 'boost', weighted: false, hint: 'It mentions someone or something that another result mentions.' },
]

const WEIGHTED = SIGNALS.filter((s) => s.weighted)

export type ScoreWeights = Readonly<Record<string, number>>

/** `SEARCH_WEIGHT_*` defaults in automem's config.py. A starting guess, never trusted unchecked. */
export const DEFAULT_WEIGHTS: ScoreWeights = {
  vector: 0.35,
  keyword: 0.35,
  metadata: 0.35,
  relation: 0.25,
  tag: 0.2,
  exact: 0.2,
  importance: 0.1,
  recency: 0.1,
  confidence: 0.05,
  relevance: 0,
  temporal: 0.1,
}

/**
 * How far a recomputed score may sit from the server's. Real scores reproduce
 * to 1e-15; this leaves room for a server or proxy that rounds to six places.
 */
const SCORE_TOLERANCE = 1e-6
/**
 * Results needed beyond the number of weights being solved for. With none to
 * spare a solve reproduces any scores at all, so reproducing them proves nothing.
 */
const SPARE_RESULTS = 3
/** On unit-length columns: a pivot this small means two signals cannot be told apart. */
const PIVOT_FLOOR = 1e-8

export interface SignalPart {
  key: string
  label: string
  group: SignalGroup
  hint: string
  /** The signal as the server sent it (after its relevance gate, when that applied). */
  signal: number
  /** Null when the signal is added as it is. */
  weight: number | null
  /** What it added to the score. Can be negative. */
  points: number
}

export interface RecallExplanation {
  /** 1-based place in the server's order. */
  rank: number
  score: number | null
  matchType: string | null
  /**
   * The terms that add up to `score`, largest first. Null when they cannot be
   * told: see `gap`.
   */
  parts: SignalPart[] | null
  /**
   * Why `parts` is null. `signals`: the server sent none. `weights`: none fit
   * the response. `sum`: this result does not add up to its score. `split`: it
   * uses several signals no other result does, so the sum proves the total but
   * not each share. `slot`: one number is a phrase match or an importance, and
   * the response does not say which.
   */
  gap: 'signals' | 'weights' | 'sum' | 'split' | 'slot' | null
  /** Every signal the server sent that is not zero, unweighted (points = signal). */
  signals: SignalPart[]
  /** The server judged the match weak and scaled the memory's own signals down before scoring. */
  gated: boolean
  /** The words matched the memory's original wording, which the server does not send. */
  fromOriginal: boolean
  /**
   * A `trending` row the server added because it carries a tag it was
   * favouring for this search. Importance only chose among the tagged memories.
   */
  addedForTag: boolean
  /**
   * A newer version standing in for an older memory that matched. `copied`:
   * every number is the older memory's. `rescored`: the match numbers come
   * partly from the older memory, the rest are this memory's own.
   */
  replacement: 'copied' | 'rescored' | null
}

export interface RecallExplain {
  byId: Record<string, RecallExplanation>
  /** Result ids in rank order. */
  order: string[]
  /** The score a full-length bar stands for: 1, or the best score when that is higher. */
  barScale: number
  /** The weights the bars are drawn with. Null when none fit, or no scores were sent. */
  weights: ScoreWeights | null
  /** True when this response alone pins those weights down. */
  weightsProven: boolean
  /** True when the server sent scores. */
  scored: boolean
  /** True when it sent the signals behind them too. */
  hasSignals: boolean
  /** True when the results are enough, and different enough, to work the weights out. */
  determined: boolean
  /** Weights in play here that differ from the code defaults, in words. */
  customWeights: string[]
  /** The words the server counted for word and tag matches. */
  keywords: string[]
  /** Results the server dropped for scoring too far below the rest. */
  droppedCount: number
  /** `off`: the server has no vector search. `empty`: it ran and found nothing, or failed. */
  meaning: 'on' | 'off' | 'empty'
  /**
   * Set when the server added context points, or added memories for their
   * tags. `language` is the server's own name for the language it read into
   * the search, which need not be a word the user typed (`ts` gives typescript).
   */
  boost: { language: string | null; injected: boolean } | null
}

interface Row {
  values: Record<string, number>
  score: number
  replacement: boolean
}

const finite = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

const scoreOf = (result: ScoredResult): number | null =>
  typeof result.final_score === 'number' && Number.isFinite(result.final_score) ? result.final_score : null

function toRow(result: ScoredResult): Row | null {
  const components = result.score_components
  if (!components || typeof components !== 'object') return null
  const score = scoreOf(result)
  if (score === null) return null
  const values: Record<string, number> = {}
  for (const signal of SIGNALS) values[signal.key] = finite(components[signal.key])
  return { values, score, replacement: result.match_type === 'state_replacement' }
}

function scoreWith(weights: ScoreWeights, row: Row): number {
  let total = 0
  for (const signal of SIGNALS) {
    total += (signal.weighted ? weights[signal.key] : 1) * row.values[signal.key]
  }
  return total
}

const reproduces = (weights: ScoreWeights, row: Row): boolean =>
  Math.abs(scoreWith(weights, row) - row.score) <= SCORE_TOLERANCE

/** Solve `A x = b`. Null when it has no single answer. `A` has a unit diagonal. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row
    }
    if (Math.abs(M[pivot][col]) < PIVOT_FLOOR) return null
    ;[M[col], M[pivot]] = [M[pivot], M[col]]
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / M[col][col]
      if (factor === 0) continue
      for (let k = col; k <= n; k++) M[row][k] -= factor * M[col][k]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let row = n - 1; row >= 0; row--) {
    let rest = M[row][n]
    for (let k = row + 1; k < n; k++) rest -= M[row][k] * x[k]
    x[row] = rest / M[row][row]
  }
  return x
}

/**
 * Work the weights out of the scores, as a least-squares correction to the
 * defaults. A signal that is zero in every row keeps its default: the rows say
 * nothing about it and it adds nothing to any of them.
 *
 * `determined` is the question that matters to the caller: do these rows allow
 * only one answer? That needs results to spare and no signal that is a mix of
 * the others across the whole list (two that are always equal, say). Columns
 * are scaled to unit length first, so a small signal is not mistaken for a
 * dependent one.
 */
function solveWeights(rows: Row[]): { active: string[]; determined: boolean; solved: ScoreWeights | null } {
  const active = WEIGHTED.filter((s) => rows.some((row) => row.values[s.key] !== 0)).map((s) => s.key)
  const n = active.length
  if (n === 0) return { active, determined: rows.length > 0, solved: DEFAULT_WEIGHTS }
  if (rows.length < n + SPARE_RESULTS) return { active, determined: false, solved: null }

  const length = active.map((key) => Math.sqrt(rows.reduce((sum, row) => sum + row.values[key] ** 2, 0)))
  const A = active.map(() => new Array<number>(n).fill(0))
  const b = new Array<number>(n).fill(0)
  for (const row of rows) {
    const unexplained = row.score - scoreWith(DEFAULT_WEIGHTS, row)
    for (let i = 0; i < n; i++) {
      const vi = row.values[active[i]] / length[i]
      if (vi === 0) continue
      b[i] += vi * unexplained
      for (let j = 0; j < n; j++) A[i][j] += (vi * row.values[active[j]]) / length[j]
    }
  }
  const correction = solve(A, b)
  if (!correction) return { active, determined: false, solved: null }

  const solved: Record<string, number> = { ...DEFAULT_WEIGHTS }
  const rounded: Record<string, number> = { ...DEFAULT_WEIGHTS }
  active.forEach((key, i) => {
    solved[key] = DEFAULT_WEIGHTS[key] + correction[i] / length[i]
    rounded[key] = Math.round(solved[key] * 1e4) / 1e4
  })
  // Settings are usually short decimals. Prefer those when they fit as well.
  return { active, determined: true, solved: rows.every((row) => reproduces(rounded, row)) ? rounded : solved }
}

interface Proof {
  weights: ScoreWeights | null
  proven: boolean
  determined: boolean
  active: string[]
}

/**
 * The weights that fit this response. `known` is a set proven by an earlier
 * response from the same server: a hint, checked like any other. Every result
 * the server scored for itself has to reproduce; one that does not means the
 * formula is not the one assumed here, and then nothing is drawn.
 */
function fitWeights(rows: Row[], known: ScoreWeights | null): Proof {
  // This response proves only the weights it uses. The others keep what an
  // earlier search proved, so remembering this set never forgets that one.
  const keepKnown = (weights: ScoreWeights): ScoreWeights =>
    known ? { ...known, ...Object.fromEntries(active.map((key) => [key, weights[key]])) } : weights
  // A replacement can carry another memory's signals, so it never decides the
  // weights. Each is checked against them afterwards, on its own.
  const judges = rows.filter((row) => !row.replacement)
  const pool = judges.length > 0 ? judges : rows
  const { active, determined, solved } = solveWeights(pool)
  for (const candidate of [known, DEFAULT_WEIGHTS]) {
    if (candidate && pool.every((row) => reproduces(candidate, row))) {
      return { weights: determined ? keepKnown(candidate) : candidate, proven: determined, determined, active }
    }
  }
  if (determined && solved && pool.every((row) => reproduces(solved, row))) {
    return { weights: keepKnown(solved), proven: true, determined, active }
  }
  return { weights: null, proven: false, determined, active }
}

/**
 * What the keyword slot of a replacement holds when the search had no words to
 * count. The server puts importance there when it had nothing to match at all
 * (`*`, or under three characters). Otherwise it still looks for the whole
 * phrase ("the"), and the slot is that match, or the importance of an older
 * memory added for its tag.
 */
type ReplacementSlot = 'words' | 'importance' | 'unclear'

function replacementSlot(response: ScoredResponse, result: ScoredResult, noKeywords: boolean): ReplacementSlot {
  // A match in the original wording is a word match, whatever was counted.
  if (!noKeywords || result.score_components?.original_text) return 'words'
  if (typeof response.query !== 'string') return 'unclear'
  const query = response.query.trim()
  return query === '*' || query.length < 3 ? 'importance' : 'unclear'
}

const trim = (value: number): string => String(Math.round(value * 1e3) / 1e3)

function partsOf(
  result: ScoredResult,
  row: Row,
  weights: ScoreWeights | null,
  slot: ReplacementSlot,
): SignalPart[] {
  const trending = result.match_type === 'trending'
  const replacement = result.match_type === 'state_replacement'
  const fromOriginal = !!result.score_components?.original_text
  // With nothing to match the server puts importance in the keyword slot, and
  // a replacement inherits that slot from the older memory.
  const importanceSlot = trending || (replacement && slot === 'importance')
  const parts: SignalPart[] = []
  for (const def of SIGNALS) {
    const signal = row.values[def.key]
    if (signal === 0) continue
    const weight = def.weighted && weights ? weights[def.key] : null
    const points = weight === null ? signal : weight * signal
    if (weights && points === 0) continue
    let { label, group, hint } = def
    if (def.key === 'keyword' && importanceSlot) {
      label = 'Importance, again'
      group = 'memory'
      hint = trending
        ? 'No words were matched for this result, so the server counts its importance a second time here.'
        : 'No words were matched for the older memory, so the server counted its importance a second time here.'
    } else if (def.key === 'keyword' && replacement && slot === 'unclear') {
      label = 'Phrase or importance'
      hint = 'The older memory’s match with your whole phrase, or its importance. The response does not say which.'
    } else if (def.key === 'keyword' && replacement) {
      hint = 'How well your words matched this memory’s text or the older memory it replaced, whichever scored higher.'
    } else if (def.key === 'keyword' && fromOriginal) {
      hint = 'Share of your words found in this memory’s original wording, which the server does not send.'
    } else if (def.key === 'keyword' && result.match_type === 'keyword') {
      // The graph word search scores text, tags and the whole phrase together.
      hint = 'How strongly your words, or the whole phrase, appear in its text and tags.'
    }
    parts.push({ key: def.key, label, group, hint, signal, weight, points })
  }
  return parts
}

const NOTHING: RecallExplain = {
  byId: {},
  order: [],
  barScale: 1,
  weights: null,
  weightsProven: false,
  scored: false,
  hasSignals: false,
  determined: false,
  customWeights: [],
  keywords: [],
  droppedCount: 0,
  meaning: 'on',
  boost: null,
}

/** Why this row cannot be broken down, or null when it can. */
function gapOf(row: Row | null, proof: Proof, unclearSlot: boolean): RecallExplanation['gap'] {
  if (!row) return 'signals'
  if (!proof.weights) return 'weights'
  if (!reproduces(proof.weights, row)) return 'sum'
  // Only a replacement can use a signal that the results the weights were
  // worked out from do not. One such signal is settled by the sum. Two could
  // trade points with each other and still reach the same total.
  if (proof.proven) {
    const untested = WEIGHTED.filter((s) => row.values[s.key] !== 0 && !proof.active.includes(s.key))
    if (untested.length > 1) return 'split'
  }
  if (unclearSlot && row.values.keyword !== 0) return 'slot'
  return null
}

function explain(response: ScoredResponse, known: ScoreWeights | null): RecallExplain {
  const results = (Array.isArray(response?.results) ? response.results : []).filter(
    (result) => !!result && typeof result.id === 'string' && result.id !== '',
  )
  const rows = results.map(toRow)
  const scored = rows.filter((row): row is Row => row !== null)
  const proof: Proof =
    scored.length > 0 ? fitWeights(scored, known) : { weights: null, proven: false, determined: false, active: [] }
  const { weights } = proof

  const keywords = Array.isArray(response.keywords)
    ? response.keywords.filter((k): k is string => typeof k === 'string')
    : []
  const priority = response.context_priority
  const injected = priority?.injected === true

  const byId: Record<string, RecallExplanation> = {}
  const order: string[] = []
  let topScore = 0
  let anyScore = false
  let boosted = false
  results.forEach((result, index) => {
    if (byId[result.id]) return
    const row = rows[index]
    const slot = replacementSlot(response, result, keywords.length === 0)
    order.push(result.id)
    const score = scoreOf(result)
    if (score !== null) {
      anyScore = true
      if (score > topScore) topScore = score
    }
    if (row && row.values.context !== 0) boosted = true
    const isReplacement = result.match_type === 'state_replacement'
    const gap = gapOf(row, proof, isReplacement && slot === 'unclear')
    byId[result.id] = {
      rank: order.length,
      score,
      matchType: typeof result.match_type === 'string' ? result.match_type : null,
      parts:
        row && gap === null ? partsOf(result, row, weights, slot).sort((a, b) => b.points - a.points) : null,
      gap,
      signals: row ? partsOf(result, row, null, slot) : [],
      gated: result.score_components?.relevance_gated === true,
      fromOriginal: !!result.score_components?.original_text,
      // The server adds memories for a favoured tag through its "trending"
      // query, so they arrive marked trending. The context points show the tag.
      addedForTag: result.match_type === 'trending' && injected && !!row && row.values.context > 0,
      replacement: !isReplacement ? null : typeof result.original_score === 'number' ? 'rescored' : 'copied',
    }
  })

  // Only weights this response actually exercises are reported: a remembered
  // weight for a signal that is zero everywhere here is not this response's news.
  const customWeights = weights
    ? WEIGHTED.filter(
        (s) => proof.active.includes(s.key) && Math.abs(weights[s.key] - DEFAULT_WEIGHTS[s.key]) >= 1e-9,
      ).map((s) => `${s.label} ${trim(weights[s.key])} (default ${trim(DEFAULT_WEIGHTS[s.key])})`)
    : []
  const search = response.vector_search

  return {
    byId,
    order,
    barScale: Math.max(1, topScore),
    weights,
    weightsProven: proof.proven,
    scored: anyScore,
    hasSignals: scored.length > 0,
    determined: proof.determined,
    customWeights,
    keywords,
    droppedCount: finite(response.score_filter?.filtered_count),
    meaning: search?.enabled === false ? 'off' : search?.matched === false ? 'empty' : 'on',
    boost:
      boosted || injected
        ? { language: typeof priority?.language === 'string' && priority.language ? priority.language : null, injected }
        : null,
  }
}

/** Explaining a search must never be the reason the search fails. */
export function explainRecall(response: ScoredResponse, known: ScoreWeights | null = null): RecallExplain {
  try {
    return explain(response, known)
  } catch {
    return NOTHING
  }
}

/** What each tone of a score bar stands for. */
export const GROUP_LABEL: Record<SignalGroup, string> = {
  match: 'matched the search',
  memory: 'about the memory',
  boost: 'boost',
}

export const formatScore = (value: number): string => value.toFixed(2)

/**
 * The whole breakdown in one line, for a tooltip or a screen reader. A list,
 * not an equation: each number is rounded on its own, so they need not add up
 * to the rounded score.
 */
export function scoreSummary(explanation: RecallExplanation): string {
  if (explanation.score === null) return ''
  const head = `Score ${formatScore(explanation.score)}`
  if (!explanation.parts) return head
  return `${head}, made of ${explanation.parts
    .map((part) => `${part.label.toLowerCase()} ${formatScore(part.points)}`)
    .join(', ')} (rounded)`
}

/** How a result got into the list, in a few words. Null for the ordinary case (meaning). */
export function channelChip(explanation: RecallExplanation): string | null {
  switch (explanation.matchType) {
    case 'keyword':
      return 'word match'
    case 'metadata':
      return 'details match'
    case 'state_replacement':
      return 'replaces a result'
    case 'trending':
      return explanation.addedForTag ? 'favoured tag' : 'for importance'
    case 'tag':
      return 'favoured tag'
    case 'relation':
      return 'linked'
    case 'entity_expansion':
      return 'shared entity'
    case 'priority_id':
      return 'asked for'
    default:
      return null
  }
}

/**
 * How a result got into the list, as a sentence. This is the channel that
 * found the copy the server kept. It is not the reason for the rank, and it
 * need not be the only channel that found the memory.
 */
export function channelSentence(explanation: RecallExplanation): string | null {
  switch (explanation.matchType) {
    case 'vector':
      return 'Among the closest memories in meaning to your search.'
    case 'keyword':
      return explanation.fromOriginal
        ? 'Your words appear in this memory’s original wording, which the server does not send. They may not be in the text shown here.'
        : 'Your words, or parts of them, appear in its text or tags.'
    case 'metadata':
      return 'Your words match one of its stored details, such as project, repo or tool.'
    case 'state_replacement':
      // "Picked", not "matched": the older memory may have been added for its
      // importance or a tag, with no words matched at all.
      return explanation.replacement === 'rescored'
        ? 'The server picked an older memory for these results. This is the version that replaced it. The match numbers come partly from the older memory. The rest are this memory’s own.'
        : `The server picked an older memory for these results. This is the version that replaced it. ${
            // Added after the copy, from this memory's own date.
            explanation.signals.some((part) => part.key === 'temporal')
              ? 'Apart from “Newest here”, all the numbers here, including importance and newness, are the older memory’s.'
              : 'All the numbers here, including importance and newness, are the older memory’s.'
          }`
    case 'trending':
      return explanation.addedForTag
        ? 'Added because it carries a tag the server was favouring for this search. Importance decided which of the tagged memories were added.'
        : 'Added for its importance, not because it matched your words.'
    case 'tag':
      return 'Added because it carries a tag the server was favouring for this search.'
    case 'relation':
      return 'Reached over a link from another result.'
    case 'entity_expansion':
      return 'Added because another result mentions the same person or thing.'
    case 'priority_id':
      return 'Asked for by id.'
    default:
      return null
  }
}
