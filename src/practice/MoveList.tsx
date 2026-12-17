import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Repertoire } from '../repertoire'
import { moveText, shortLineText } from '../ui/format'
import type { Exercise } from './deck'
import { chapterMove } from './notes'
import type { StartOverride } from './playback'
import type { Session } from './session'
import type { StudyView } from './StudyDialog'
import { moveStatus, type MoveStatus, type Progress } from './srs'

interface Props {
  deck: Exercise[]
  progress: Progress
  rep: Repertoire
  onStudy(view: StudyView): void
  onStart(session: Session): void
}

/** Row height in px; must match `.ll-row` in the stylesheet. Rows are virtualised. */
const ROW = 32
const OVERSCAN = 8

const LABEL: Record<MoveStatus, string> = { due: 'Due', new: 'New', learned: 'Up to date' }
const STARTS = [
  [undefined, 'Use settings'],
  ['skip', 'Direct'],
  ['play', 'Warm-up'],
] as const

export function MoveList({ deck, progress, rep, onStudy, onStart }: Props) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<StartOverride>()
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

  const viewMove = (item: Exercise) => {
    const node = chapterMove(item.move, item.chapter)
    onStudy(node ? { node, chapter: item.chapter } : { node: item.move, chapter: item.move.chapters[0] })
  }
  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN)
  const last = Math.min(deck.length, Math.ceil((scrollTop + viewHeight) / ROW) + OVERSCAN)

  return (
    <section className="card outline line-list">
      <div className="study-tools">
        {deck.length > 0 && (
          <button className="outline-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <span>
              Browse moves <span className="muted">({deck.length.toLocaleString()})</span>
            </span>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          </button>
        )}
        <button className="btn small" aria-haspopup="dialog" onClick={() => onStudy('explore')}>
          Explore lines
        </button>
      </div>
      {open && deck.length > 0 && (
        <>
          <div className="move-start" role="group" aria-label="How to start the selected move">
            <span>For this move only</span>
            {STARTS.map(([mode, label]) => (
              <button
                key={label}
                className={'chip' + (start === mode ? ' on' : '')}
                aria-pressed={start === mode}
                onClick={() => setStart(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="ol-scroll" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
            <ol style={{ height: deck.length * ROW }}>
              {deck.slice(first, last).map((item, k) => {
                const i = first + k
                const s = status[i]
                return (
                  <li key={i} className="ll-row" style={{ top: i * ROW }}>
                    <button
                      className="ll-item"
                      onClick={() => onStart({ mode: 'target', items: [item], startOverride: start })}
                      title={`Practice move ${i + 1}`}
                    >
                      <span className={`ll-dot ${s}`} aria-hidden="true" />
                      <span className="ll-no muted">{i + 1}</span>
                      <span className="ol-label">{shortLineText(item.line.moves.slice(0, item.ply + 1), 10)}</span>
                      {rep.titles.length > 1 && <span className="ll-chapter muted">{rep.titles[item.chapter]}</span>}
                      <span className={`ll-status ${s}`}>{LABEL[s]}</span>
                    </button>
                    <button
                      className="link"
                      aria-label={`View ${moveText(item.move)} and notes`}
                      aria-haspopup="dialog"
                      onClick={() => viewMove(item)}
                    >
                      View
                    </button>
                  </li>
                )
              })}
            </ol>
          </div>
        </>
      )}
    </section>
  )
}
