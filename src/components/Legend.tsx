import { useEffect, useRef } from 'react'
import { ChevronUp, Info } from 'lucide-react'
import { TYPE_COLORS } from '@/lib/palette'

/**
 * What the scene's visual channels mean. Each channel carries one thing, and
 * this is the only place that says which:
 *
 *   colour      memory type
 *   size        how many other memories it links to (lib/connectionScale)
 *   brightness  importance (resting) — nothing else (lib/importanceScale)
 *   flash       activity, right now (stored, linked, updated, deleted, recalled, a
 *               hop ripple), or the best results of your own search as they arrive
 *   bright pulse  the direction something travelled along a link
 *   lit link    joins the selection, or two memories of a search or live event
 *   dim         outside the current search, recall, filter or selection, or not
 *               part of the live event that is playing (only while it plays)
 *
 * If GraphCanvas ever spends brightness on something else, this legend is
 * wrong. Change them together (see the glow grammar note in GraphCanvas.tsx).
 */

const TYPE_ENTRIES = Object.entries(TYPE_COLORS)

interface LegendProps {
  open: boolean
  onToggle: () => void
}

export function Legend({ open, onToggle }: LegendProps) {
  // Opening and closing swaps one toggle button for another. Hand focus to the
  // new one, or a keyboard user is dropped back at the top of the page.
  const toggleRef = useRef<HTMLButtonElement>(null)
  const toggledByUser = useRef(false)
  useEffect(() => {
    if (!toggledByUser.current) return
    toggledByUser.current = false
    toggleRef.current?.focus()
  }, [open])
  const toggle = () => {
    toggledByUser.current = true
    onToggle()
  }

  // Positioned by the parent (the overlay row in App), not here.
  if (!open) {
    return (
      <button
        ref={toggleRef}
        type="button"
        onClick={toggle}
        className="inline-flex items-center gap-1.5 h-9 px-3 glass rounded-lg shadow-elev-2 text-sm text-ink-3 hover:text-ink transition-colors"
        aria-expanded={false}
        title="What the colours, sizes and glows mean"
      >
        <Info className="w-3.5 h-3.5" />
        Legend
      </button>
    )
  }

  return (
    <section
      aria-label="Legend"
      className="w-[232px] max-w-full glass rounded-lg shadow-elev-2 text-sm select-none"
    >
      <header className="flex items-center gap-2 px-3 h-9">
        <span className="font-medium text-ink">Legend</span>
        <span className="flex-1" />
        <button
          ref={toggleRef}
          type="button"
          onClick={toggle}
          className="inline-flex items-center justify-center h-6 w-6 rounded text-ink-3 hover:text-ink hover:bg-white/10 transition-colors"
          aria-expanded={true}
          aria-label="Legend"
          title="Hide legend"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
      </header>

      <dl className="border-t border-hairline px-3 py-2 space-y-2">
        <Row
          term="Size"
          detail="Links to other memories"
          sample={
            <span className="flex items-center gap-1">
              <Dot size={4} glow={2} />
              <Dot size={7} glow={2} />
              <Dot size={12} glow={2} />
            </span>
          }
        />
        <Row
          term="Glow"
          detail="Importance in view"
          sample={
            <span className="flex items-center gap-1">
              <Dot size={8} glow={0} />
              <Dot size={8} glow={3} />
              <Dot size={8} glow={8} />
            </span>
          }
        />
        <Row
          term="Flash"
          detail="Active or found just now"
          sample={
            <span
              className="block rounded-full"
              style={{
                width: 10,
                height: 10,
                background: '#ffffff',
                boxShadow: '0 0 10px 3px rgba(255,255,255,0.75)',
              }}
            />
          }
        />
        <Row
          term="Bright pulse"
          detail="Direction of travel"
          sample={
            <span className="flex items-center gap-[3px]">
              <span className="block w-[3px] h-[3px] rounded-full bg-white/25" />
              <span className="block w-1 h-1 rounded-full bg-white/50" />
              <span className="block w-[6px] h-[6px] rounded-full bg-white" />
            </span>
          }
        />
        <Row
          term="Dimmed"
          detail="Outside the search, live event, filter or selection"
          sample={<span className="block w-2 h-2 rounded-full bg-white/20" />}
        />
      </dl>

      <div className="border-t border-hairline px-3 py-2">
        <div className="text-xs text-ink-3 mb-1.5">Colour is memory type</div>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
          {TYPE_ENTRIES.map(([type, color]) => (
            <li key={type} className="flex items-center gap-1.5 text-xs text-ink-2">
              <span
                className="w-2 h-2 rounded-full flex-shrink-0"
                style={{ background: color }}
                aria-hidden="true"
              />
              {type}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Row({ term, detail, sample }: { term: string; detail: string; sample: React.ReactNode }) {
  return (
    // A <div> group inside a <dl> may hold only <dt>/<dd>, so the sample
    // swatch lives inside the term.
    <div className="flex items-center gap-2">
      <dt className="flex items-center gap-2 text-ink text-xs whitespace-nowrap">
        <span className="w-9 flex items-center justify-center flex-shrink-0" aria-hidden="true">
          {sample}
        </span>
        {term}
      </dt>
      <dd className="text-ink-3 text-xs ml-auto text-right">{detail}</dd>
    </div>
  )
}

function Dot({ size, glow }: { size: number; glow: number }) {
  return (
    <span
      className="block rounded-full"
      style={{
        width: size,
        height: size,
        background: `rgba(232,236,244,${0.45 + glow * 0.065})`,
        boxShadow: glow > 0 ? `0 0 ${glow}px ${glow / 3}px rgba(232,236,244,0.4)` : undefined,
      }}
    />
  )
}
