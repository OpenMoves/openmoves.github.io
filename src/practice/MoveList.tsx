import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { shortLineText } from '../ui/format'
import type { Exercise } from './deck'
import { moveStatus, type MoveStatus, type Progress } from './srs'

interface Props {
  deck: Exercise[]
  progress: Progress
  /** Chapter names, when the file has more than one chapter. */
  titles: string[] | null
  onPick(item: Exercise): void
}

/** Row height in px; must match `.ll-row` in the stylesheet. Rows are virtualised. */
const ROW = 32
const OVERSCAN = 8

const LABEL: Record<MoveStatus, string> = { due: 'Due', new: 'New', learned: 'Learned' }

export function MoveList({ deck, progress, titles, onPick }: Props) {
  const [open, setOpen] = useState(false)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewHeight, setViewHeight] = useState(360)
  const box = useRef<HTMLDivElement>(null)
  const status = useMemo(() => {
    const now = Date.now()
    return deck.map((item) => moveStatus(progress[item.key], now))
  }, [deck, progress])

  useLayoutEffect(() => {
    if (box.current) setViewHeight(box.current.clientHeight)
  }, [open, deck.length])
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0
    setScrollTop(0)
  }, [deck])

  if (!deck.length) return null
  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN)
  const last = Math.min(deck.length, Math.ceil((scrollTop + viewHeight) / ROW) + OVERSCAN)

  return (
    <section className="card outline line-list">
      <button className="outline-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>
          Browse moves <span className="muted">({deck.length.toLocaleString()})</span>
        </span>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="ol-scroll" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          <ol style={{ height: deck.length * ROW }}>
            {deck.slice(first, last).map((item, k) => {
              const i = first + k
              const s = status[i]
              return (
                <li key={i} className="ll-row" style={{ top: i * ROW }}>
                  <button className="ll-item" onClick={() => onPick(item)} title={`Practice move ${i + 1}`}>
                    <span className={`ll-dot ${s}`} aria-hidden="true" />
                    <span className="ll-no muted">{i + 1}</span>
                    <span className="ol-label">{shortLineText(item.line.moves.slice(0, item.ply + 1), 10)}</span>
                    {titles && <span className="ll-chapter muted">{titles[item.chapter]}</span>}
                    <span className={`ll-status ${s}`}>{LABEL[s]}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
