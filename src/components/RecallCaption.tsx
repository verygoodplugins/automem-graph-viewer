import type { OpenRecall } from '@/hooks/useOpenRecall'
import { recallInView } from '@/lib/streamEvents'

/**
 * Says what the scene shows of the recall that is open, and offers to load the
 * rest. It never shows the query: that is private text, and the ticker masks it.
 */
export function RecallCaption({ opened }: { opened: OpenRecall }) {
  const { recall, scene, loading, canLoad, gone, failed, loadMissing, close } = opened
  if (!recall || !scene) return null

  const inView = scene.lit.size
  const missing = scene.missing.length
  const button = 'h-6 px-2 rounded-pill bg-white/10 text-ink-2 transition-colors whitespace-nowrap'
  const loadLabel = loading
    ? `Loading ${missing}…`
    : missing === recall.ids.length
      ? `Load ${missing === 1 ? 'it' : `all ${missing}`}`
      : `Load the other ${missing}`

  return (
    <div
      className="glass rounded-2xl shadow-elev-2 px-3 py-1 min-h-8 max-w-full flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
      title="The memories this recall returned are lit. Only those that are loaded can be shown. They were found by the recall, not by following links."
    >
      <span className="flex flex-wrap items-center gap-x-2" role="status">
        <span className="text-ink">{recall.own ? 'Your search' : 'Recall'}</span>
        <span className="text-ink-2 tabular-nums">
          {recall.ids.length < recall.total
            ? recallInView(recall, inView)
            : `${inView} of ${recall.ids.length} in view`}
        </span>
        {scene.hidden > 0 && (
          <span className="text-ink-3 tabular-nums">{scene.hidden} hidden by filters</span>
        )}
        {gone > 0 && <span className="text-ink-3 tabular-nums">{gone} no longer in the store</span>}
        {failed > 0 && !loading && (
          <span className="text-danger tabular-nums">{failed} did not load</span>
        )}
      </span>
      {missing > 0 && (
        <button
          type="button"
          onClick={loadMissing}
          disabled={!canLoad}
          className={`${button} enabled:hover:bg-white/20 enabled:hover:text-ink disabled:opacity-60`}
        >
          {loadLabel}
        </button>
      )}
      <button type="button" onClick={close} className={`${button} hover:bg-white/20 hover:text-ink`}>
        Close
      </button>
    </div>
  )
}
