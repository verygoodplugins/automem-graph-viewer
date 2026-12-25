import type { CSSProperties } from 'react'
import {
  SIGNALS,
  channelSentence,
  formatScore,
  scoreSummary,
  type RecallExplain,
  type RecallExplanation,
  type SignalGroup,
} from '@/lib/recallExplain'

/**
 * Three tones, not three hues: colour in this app is memory type. Explicit
 * rgba, because Tailwind's /NN modifiers are dropped on the theme's
 * variable-backed colours.
 */
const TONE: Record<SignalGroup, CSSProperties> = {
  match: { background: 'rgba(232,236,244,0.92)' },
  memory: { background: 'rgba(232,236,244,0.42)' },
  boost: {
    background:
      'repeating-linear-gradient(135deg, rgba(232,236,244,0.9) 0 2px, rgba(232,236,244,0.28) 2px 4px)',
  },
}

const GROUPS: readonly SignalGroup[] = ['match', 'memory', 'boost']

export function ToneSwatch({ group }: { group: SignalGroup }) {
  return <span className="inline-block w-2.5 h-[5px] rounded-[1px] align-middle" style={TONE[group]} />
}

/**
 * One result's score as a bar. Its length is the score on the list's scale
 * (`barScale`: 1, or the best score when that is higher), so a weak search
 * looks weak. Its segments are the three tones the score is made of. A term
 * that took points away cannot be drawn, so the rest share the length. With
 * no proven breakdown the bar is one flat block: a length and nothing more.
 */
export function ScoreBar({
  explanation,
  barScale,
  className = '',
}: {
  explanation: RecallExplanation
  barScale: number
  className?: string
}) {
  const score = explanation.score ?? 0
  const length = barScale > 0 ? Math.min(1, Math.max(0, score / barScale)) : 0
  const byGroup = GROUPS.map((group) => ({
    group,
    points: (explanation.parts ?? []).reduce(
      (sum, part) => (part.group === group && part.points > 0 ? sum + part.points : sum),
      0,
    ),
  })).filter((segment) => segment.points > 0)
  // Grow factors that sum to less than 1 fill only that share of the space, so
  // they are given as shares of the drawn total (in percent, to sum to 100).
  const drawn = byGroup.reduce((sum, segment) => sum + segment.points, 0)
  return (
    <span
      className={`flex h-[5px] rounded-full bg-white/10 overflow-hidden ${className}`}
      aria-hidden="true"
    >
      {byGroup.length > 0 ? (
        <span className="flex h-full gap-px" style={{ width: `${length * 100}%` }}>
          {byGroup.map((segment) => (
            <span
              key={segment.group}
              className="h-full"
              style={{
                ...TONE[segment.group],
                flexGrow: (segment.points / drawn) * 100,
                flexBasis: 0,
                minWidth: 1,
              }}
            />
          ))}
        </span>
      ) : (
        <span
          className="block h-full"
          style={{ width: `${length * 100}%`, background: 'rgba(232,236,244,0.55)' }}
        />
      )}
    </span>
  )
}

/** Why there is no breakdown (see `gap` on RecallExplanation). */
const GAP_NOTE: Record<NonNullable<RecallExplanation['gap']>, string> = {
  signals: 'The server sent this score without the signals behind it.',
  weights:
    'These are the signals as the server sent them. Its weights could not be worked out from this search, so a long bar here is not necessarily a large part of the score.',
  sum: 'This result’s numbers do not add up to its score, so only its signals are shown.',
  split:
    'This result uses several signals that no other result here does, so their shares of the score cannot be told apart. Only its signals are shown.',
  slot: 'One of these numbers is a phrase match or an importance, and the server does not say which. Only its signals are shown.',
}

const SUBHEAD = 'text-[11px] text-ink-3 mb-1'

/**
 * The inspector's "Why it was recalled" section. Two questions, kept apart:
 * how the memory got into the list, and what its score is made of. The channel
 * that found it is not the reason for its rank.
 */
export function RecallBreakdown({
  explanation,
  explain,
  term,
}: {
  explanation: RecallExplanation
  explain: RecallExplain
  term: string
}) {
  const { parts, signals, score, matchType } = explanation
  const rows = parts ?? signals
  const widest = rows.reduce((max, part) => Math.max(max, part.points), 0)
  const used = new Set(rows.map((part) => part.key))
  const unused = SIGNALS.filter((signal) => signal.group !== 'boost' && !used.has(signal.key)).map(
    (signal) => signal.label.toLowerCase(),
  )
  const sentence = channelSentence(explanation)
  // Only the best-scoring copy of a memory is kept, so a result found another
  // way carries no similarity at all. That is "not scored", not "unlike".
  const unscoredMeaning =
    rows.length > 0 && !!matchType && matchType !== 'vector' && matchType !== 'state_replacement' && !used.has('vector')

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-xs font-medium text-ink-3 uppercase tracking-wider">Why it was recalled</h4>
        <span className="text-xs text-ink-3 font-mono tabular-nums whitespace-nowrap">
          #{explanation.rank} of {explain.order.length}
        </span>
      </div>
      <p className="text-[11px] text-ink-4 mt-0.5 mb-2 truncate">When you searched for “{term}”</p>

      {sentence && (
        <div className="mb-3">
          <h5 className={SUBHEAD}>How it got into the results</h5>
          <p className="text-xs text-ink-2 leading-relaxed">{sentence}</p>
          {unscoredMeaning && (
            <p className="text-[11px] text-ink-3 leading-snug mt-1">
              Closeness in meaning was not scored for this result. That is not the same as unlike.
            </p>
          )}
        </div>
      )}

      {score !== null && (
        <>
          <h5 className={SUBHEAD}>What its score is made of</h5>
          <div className="flex items-center gap-2 mb-2" title={scoreSummary(explanation)}>
            <ScoreBar explanation={explanation} barScale={explain.barScale} className="flex-1" />
            <span className="text-xs text-ink-2 font-mono tabular-nums">{formatScore(score)}</span>
          </div>
        </>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((part) => (
            // Two lines, so the panel can be narrow: the name and its points,
            // then a bar with the sum that gave those points.
            <div
              key={part.key}
              className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 text-xs"
              title={part.hint}
            >
              <span className="text-ink-2 truncate">{part.label}</span>
              <span className="font-mono tabular-nums text-ink-2 text-right">
                {formatScore(part.points)}
              </span>
              <span className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <span
                  className="block h-full rounded-full"
                  style={{
                    ...TONE[part.group],
                    width: `${widest > 0 ? Math.max(0, part.points / widest) * 100 : 0}%`,
                  }}
                />
              </span>
              <span className="font-mono tabular-nums text-[10px] text-ink-4 text-right">
                {parts && part.weight !== null
                  ? `${formatScore(part.signal)} × ${formatScore(part.weight)}`
                  : parts
                    ? 'added as is'
                    : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2 space-y-1 text-[11px] text-ink-3 leading-snug">
        {parts && <p>Under each number: the server’s signal × its weight. All rounded.</p>}
        {explanation.gated && (
          <p>
            Weak match, so the server counted importance, type confidence, newness, tag words and
            staying power at reduced strength.
          </p>
        )}
        {parts && unused.length > 0 && <p>Added nothing: {unused.join(', ')}.</p>}
        {parts && !explain.weightsProven && (
          <p>
            These results are too few, or too alike, to prove the server’s weights. These are
            weights that fit its scores.
          </p>
        )}
        {explanation.gap && score !== null && <p>{GAP_NOTE[explanation.gap]}</p>}
      </div>
    </div>
  )
}
