import { Fragment, useEffect, useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Layers,
  Link2,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import type { StreamStatus } from '@/api/stream'
import { TYPE_COLORS } from '@/lib/palette'
import { recallInView, type ActivityItem, type ActivityKind, type RecallRef } from '@/lib/streamEvents'
import type { MemoryType } from '@/lib/types'

/**
 * Live activity ticker: what the memory store is doing right now, newest first.
 *
 * Two rules shape it:
 *  - PRIVATE TEXT IS MASKED BY DEFAULT. A row's facts (type, counts, timings)
 *    are always shown; memory text and search queries are a grey bar until the
 *    eye is opened. This viewer ends up on shared screens and in recordings.
 *    The same eye names a live recall's results on the graph (RecallTitles),
 *    since those come up unasked. Other node labels and the inspector show
 *    memory text exactly as they always have.
 *  - IT CAN BE PAUSED. Anything that moves on its own gets a pause control;
 *    while paused the scene holds still too, and events are replayed on resume.
 *
 * A recall row says how many of its results are in view and opens as a whole
 * (see useOpenRecall). Any other row selects the memory it names.
 *
 * Kind is carried by a monochrome icon plus a word. Colour stays reserved for
 * memory type, the same as everywhere else in the app.
 */

const KIND_ICON: Record<ActivityKind, LucideIcon> = {
  store: Plus,
  recall: Search,
  associate: Link2,
  update: Pencil,
  delete: Trash2,
  consolidate: Layers,
  other: Activity,
}

const STATUS_COPY: Record<StreamStatus, { label: string; tone: 'ok' | 'warn' | 'danger' | 'idle' }> = {
  off: { label: 'Off', tone: 'idle' },
  connecting: { label: 'Connecting', tone: 'idle' },
  live: { label: 'Live', tone: 'ok' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  unauthorized: { label: 'Not authorised', tone: 'danger' },
  unsupported: { label: 'Unavailable', tone: 'idle' },
}

const TONE_CLASS = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
  idle: 'bg-white/30',
} as const

// "Up to 30 seconds": AutoMem sends nothing, not even response headers, until
// the first event or its 30 s keepalive (see api/stream.ts). On a quiet store
// that wait is normal, and the copy says so rather than looking stuck.
const STATUS_HELP: Partial<Record<StreamStatus, string>> = {
  connecting:
    'Connecting to the activity stream. A quiet store can take up to 30 seconds to answer.',
  reconnecting:
    'Lost the activity stream. Reconnecting. A quiet store can take up to 30 seconds to answer.',
  unauthorized: 'This token is not allowed to read the activity stream.',
  unsupported: 'This server does not offer an activity stream.',
}

/** Keys that scroll the focused list and must not reach the app's shortcuts. */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
])

/** Results a recall row names while text is shown. The graph names the rest. */
const ROW_TITLES = 3

/** How often the "12s / 3m" ages are refreshed. */
const AGE_TICK_MS = 5000

function ageOf(receivedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - receivedAt) / 1000))
  if (seconds < 8) return 'now'
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h`
}

interface ActivityTickerProps {
  status: StreamStatus
  items: ActivityItem[]
  /** Events waiting while paused. */
  heldCount: number
  /** More arrived than are kept; the count is a floor ("200+"). */
  heldOverflow: boolean
  paused: boolean
  onTogglePaused: () => void
  /** Show memory text and search queries (masked when false). */
  showText: boolean
  onToggleShowText: () => void
  /** Short name of a loaded memory. Nothing while text is hidden. */
  titleOf: (id: string) => string | undefined
  collapsed: boolean
  onToggleCollapsed: () => void
  /** Memories currently in view; rows naming one of them are clickable. */
  nodeIds: ReadonlySet<string>
  onSelectNode: (id: string) => void
  /** Memories drawn and not dimmed by a filter; a recall row counts its results in here. */
  drawnIds: ReadonlySet<string>
  /** The recall that is open on the graph. Its row is pressed. */
  openRecall: RecallRef | null
  onToggleRecall: (recall: RecallRef) => void
}

export function ActivityTicker({
  status,
  items,
  heldCount,
  heldOverflow,
  paused,
  onTogglePaused,
  showText,
  onToggleShowText,
  titleOf,
  collapsed,
  onToggleCollapsed,
  nodeIds,
  onSelectNode,
  drawnIds,
  openRecall,
  onToggleRecall,
}: ActivityTickerProps) {
  const { label, tone } = STATUS_COPY[status]
  // Row ages ("12s", "3m"). Only ticks while there are rows on screen.
  const [now, setNow] = useState(() => Date.now())
  const ticking = !collapsed && items.length > 0
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), AGE_TICK_MS)
    return () => window.clearInterval(timer)
  }, [ticking, items])
  const statusLabel = paused ? 'Paused' : label
  const help = STATUS_HELP[status]
  const iconButton =
    'inline-flex items-center justify-center h-6 w-6 rounded hover:text-ink hover:bg-white/10 transition-colors'
  const pressed = (on: boolean) => `${iconButton} ${on ? 'text-ink bg-white/10' : 'text-ink-3'}`

  return (
    <section
      aria-label="Live activity"
      className="w-[300px] max-w-full glass rounded-lg shadow-elev-2 text-sm select-none"
    >
      <header className="flex items-center gap-2 px-3 h-9">
        <span
          className={`w-2 h-2 rounded-full flex-shrink-0 ${TONE_CLASS[paused ? 'idle' : tone]} ${
            status === 'live' && !paused ? 'motion-safe:animate-pulse' : ''
          }`}
          aria-hidden="true"
        />
        <span className="font-medium text-ink">Activity</span>
        <span className="text-ink-3 text-xs" role="status">
          {statusLabel}
        </span>
        {/* Outside the status region: a count that ticks up is not an announcement. */}
        {paused && heldCount > 0 && (
          <span className="text-ink-3 text-xs tabular-nums whitespace-nowrap">
            {heldCount.toLocaleString()}
            {heldOverflow ? '+' : ''} waiting
          </span>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={onToggleShowText}
          className={
            showText
              ? pressed(true)
              : 'inline-flex items-center gap-1 h-6 px-1.5 rounded text-xs whitespace-nowrap text-ink-2 hover:text-ink hover:bg-white/10 transition-colors'
          }
          title={
            showText
              ? 'Hide memory text and search queries'
              : 'Show memory text and search queries'
          }
          aria-label="Show memory text and search queries"
          aria-pressed={showText}
        >
          {showText ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          {/* Named while it is off: a bare icon left no hint that the grey bars can be read. */}
          {!showText && !(paused && heldCount > 0) && 'Show text'}
        </button>
        <button
          type="button"
          onClick={onTogglePaused}
          className={pressed(paused)}
          title={paused ? 'Resume live activity' : 'Pause live activity'}
          aria-label="Pause live activity"
          aria-pressed={paused}
        >
          {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          onClick={onToggleCollapsed}
          className={pressed(false)}
          title={collapsed ? 'Show activity' : 'Hide activity'}
          aria-label="Activity list"
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>
      </header>

      {!collapsed && (
        <div className="border-t border-hairline">
          {help && <p className="px-3 py-2 text-xs text-ink-3">{help}</p>}
          {items.length === 0 && !help && (
            <p className="px-3 py-2 text-xs text-ink-3">
              Nothing yet. Stores, recalls and new links show up here as they happen.
            </p>
          )}
          {items.length > 0 && (
            // A log, but not announced: a busy store would talk over everything.
            // The role sits on a wrapper so the list keeps its list semantics,
            // and the wrapper is focusable so it can be scrolled by keyboard.
            <div
              role="log"
              aria-live="off"
              aria-label="Recent activity"
              tabIndex={0}
              // The app binds arrows (node navigation) and Space (time-travel
              // playback) on `window`. In here they scroll the list instead.
              onKeyDown={(e) => {
                if (SCROLL_KEYS.has(e.key)) e.stopPropagation()
              }}
              className="max-h-[min(248px,30vh)] overflow-y-auto py-1"
            >
              <ol>
                {items.map((item) => (
                  <TickerRow
                    key={item.key}
                    item={item}
                    now={now}
                    showText={showText}
                    titleOf={titleOf}
                    targetId={item.nodeIds.find((id) => nodeIds.has(id))}
                    onSelectNode={onSelectNode}
                    recallFact={item.recall && recallFact(item.recall, drawnIds)}
                    recallOpen={!!item.recall && item.recall === openRecall}
                    onToggleRecall={onToggleRecall}
                  />
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** "6 in view", counted against the scene as it is now: loading the rest raises it. */
function recallFact(recall: RecallRef, drawnIds: ReadonlySet<string>): string {
  return recallInView(recall, recall.ids.filter((id) => drawnIds.has(id)).length)
}

function TickerRow({
  item,
  now,
  showText,
  titleOf,
  targetId,
  onSelectNode,
  recallFact,
  recallOpen,
  onToggleRecall,
}: {
  item: ActivityItem
  now: number
  showText: boolean
  titleOf: (id: string) => string | undefined
  targetId: string | undefined
  onSelectNode: (id: string) => void
  recallFact: string | undefined
  recallOpen: boolean
  onToggleRecall: (recall: RecallRef) => void
}) {
  const { recall } = item
  // A recall's count is why the row can be opened, so its facts wrap (between
  // facts, not inside one) where other rows cut them short.
  const facts = recall
    ? [...item.facts, recallFact, recall.elapsed].filter(Boolean)
    : item.facts
  const titles =
    recall && showText
      ? recall.ids.flatMap((id) => titleOf(id) || []).slice(0, ROW_TITLES)
      : []
  const Icon = KIND_ICON[item.kind]
  const swatch = item.memoryType ? TYPE_COLORS[item.memoryType as MemoryType] : undefined

  const body = (
    <>
      <Icon className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-ink-3" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={recall ? 'block' : 'flex items-baseline gap-1.5'}>
          <span className="text-ink whitespace-nowrap">{item.label}</span>
          {swatch && (
            <span
              className="w-1.5 h-1.5 rounded-full flex-shrink-0 self-center"
              style={{ background: swatch }}
              aria-hidden="true"
            />
          )}
          {recall ? (
            <span className="ml-1.5 text-ink-3 text-xs">
              {facts.map((fact, i) => (
                <Fragment key={i}>
                  {i > 0 && ' · '}
                  <span className="whitespace-nowrap">{fact}</span>
                </Fragment>
              ))}
            </span>
          ) : (
            <span className="text-ink-3 text-xs truncate">{facts.join(' · ')}</span>
          )}
        </span>
        {item.text &&
          (showText ? (
            <span className="text-xs text-ink-2 line-clamp-2 break-words">{item.text}</span>
          ) : (
            <span
              className="block h-1.5 mt-1.5 mb-0.5 w-3/5 rounded-full bg-white/10"
              role="img"
              aria-label="Text hidden"
            />
          ))}
        {recall && titles.length > 0 && (
          <span className="block mt-1 pl-2 border-l border-hairline text-xs text-ink-3">
            {titles.map((title, i) => (
              <span key={i} className="block truncate">
                {title}
              </span>
            ))}
            {recall.total > titles.length && (
              <span className="block">+{(recall.total - titles.length).toLocaleString()} more</span>
            )}
          </span>
        )}
      </span>
      <time
        className="text-[10px] tabular-nums text-ink-3 mt-0.5 flex-shrink-0"
        dateTime={new Date(item.receivedAt).toISOString()}
        title={new Date(item.receivedAt).toLocaleTimeString()}
      >
        {ageOf(item.receivedAt, now)}
      </time>
    </>
  )

  const rowClass = 'flex items-start gap-2 w-full px-3 py-1.5 text-left'
  return (
    <li>
      {recall ? (
        <button
          type="button"
          onClick={() => onToggleRecall(recall)}
          className={`${rowClass} transition-colors ${recallOpen ? 'bg-white/10' : 'hover:bg-white/5'}`}
          title={recallOpen ? 'Close this recall' : 'Show the memories this recall returned'}
          aria-pressed={recallOpen}
        >
          {body}
        </button>
      ) : targetId ? (
        <button
          type="button"
          onClick={() => onSelectNode(targetId)}
          className={`${rowClass} hover:bg-white/5 transition-colors`}
          title="Show this memory"
        >
          {body}
        </button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  )
}
