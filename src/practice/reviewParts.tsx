// Pieces shared by Review's result pages: the board shown before there's a position, the label
// of one game in a list, and the parts that My deviations and Opponent deviations both use: the
// ranking, its keys and quiz order, the board with the card beside it, and the recent encounters.

import { Button } from '@mantine/core'
import type { Move } from 'chess.js'
import { cloneElement, useEffect, useEffectEvent, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react'
import type { EvalArea } from '../engine/evaluation'
import { START_FEN, type Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { TrainingBoard, type BoardProps } from '../board/TrainingBoard'
import { BoardEngine, BoardPanel, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import { useLookBack, type LineTo } from '../ui/LineNav'
import { plainKey, releaseFocus } from '../ui/NextButton'
import { MoveEntry, type KeyboardEntry } from './Continuation'
import type { CheckedGame, GameRow } from './gameCheck'
import { providers } from './gameSources'

export function gameLabel(row: GameRow) {
  const players = row.white || row.black ? ' · ' + (row.white || '?') + ' – ' + (row.black || '?') : ''
  const date = row.date === 'Date unknown' || /\d/.test(row.date) ? ' · ' + row.date : ''
  return (row.provider ? providers[row.provider] + ' · ' : '') + 'Game ' + row.number + players + date
}

export const gameDay = (row: CheckedGame) => (row.time == null ? 'Date unknown' : row.date.slice(0, 10))

/** The days of games listed newest first: one day, or oldest – newest. */
export function dateRange(rows: readonly CheckedGame[]) {
  const newest = gameDay(rows[0])
  const oldest = gameDay(rows[rows.length - 1])
  return newest === oldest ? newest : oldest + ' – ' + newest
}

/** What is loading, at the start of a status line. */
export function LoadingLabel({ loading }: { loading?: string }) {
  return loading ? <strong>{loading.startsWith('Loading') ? loading : 'Loading ' + loading}… </strong> : null
}

/** notices: warnings and errors, shown below the board. actions: controls after the status. */
export function StartingBoard({ area = 'analysis', color, settings, notices, actions, children }: {
  area?: EvalArea; color: Color; settings?: PracticeSettings; notices?: ReactNode; actions?: ReactNode; children: ReactNode
}) {
  return (
    <div className="review-placeholder">
      <EvalFrame area={area} fen={START_FEN} orientation={color}>
        <TrainingBoard fen={START_FEN} color={color} settings={settings}
          label={`Starting position · ${sideName(color)} at bottom`} />
      </EvalFrame>
      <BoardPanel area={area} fen={START_FEN} />
      {children && <div className="muted" role="status">{children}</div>}
      {actions}
      {notices}
    </div>
  )
}

/**
 * The board and its Evaluation, whose details go to `slot` on wide layouts, and the steps back
 * through the moves before it (`line`). A tap or key press on it starts audio (`onSound`).
 * `children`: what to say about that line.
 */
export function PositionDiagram({ area, fen: position, color, label, board, line, slot, onSound, children }: {
  area: EvalArea; fen: string; color: Color; label: string; board: ReactElement<BoardProps>; line: LineTo
  slot: HTMLElement | null; onSound(): void; children?: ReactNode
}) {
  // A wrong move or a replay on the board isn't the position in question.
  const { view, nav } = useLookBack(line, board.props.fen)
  const fen = view?.board.fen ?? position
  return (
    <div className="position-diagram" onPointerDownCapture={onSound} onKeyDownCapture={onSound}>
      <EvalFrame area={area} fen={fen} orientation={color}>
        <div role="group" aria-label={view?.label ?? label}>
          {view ? cloneElement(board, { ...view.board, arrows: board.props.arrows && [] }) : board}
        </div>
      </EvalFrame>
      <div className="drill-path">
        {view ? <span aria-live="polite">{view.label}</span> : children}
        {nav}
      </div>
      <BoardEngine area={area} fen={fen} slot={slot} />
    </div>
  )
}

function ArrowSwitch({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <Button size="sm" variant={on ? 'light' : 'default'} className="arrow-switch" aria-pressed={on} onClick={onToggle}>
      <span aria-hidden="true">↗</span> Arrows
    </Button>
  )
}

/**
 * The card beside the board: the position's tools with the arrows switch, the feedback on your
 * move, the move field (Play again once your move stands), then the details (`children`).
 */
export function PositionCard({ className, tools, arrows, feedback, done, doneNote, onReplay, entry, fen, busy, onPlay, children }: {
  className?: string
  tools: ReactNode
  /** The arrows switch, shown while your move isn't on the board. */
  arrows?: { on: boolean; onToggle(): void }
  feedback: ReactNode
  /** Your move stands: `doneNote`, then Play again. */
  done: boolean
  doneNote?: ReactNode
  onReplay(): void
  entry?: KeyboardEntry
  fen: string
  busy: boolean
  onPlay(move: Move): void
  children?: ReactNode
}) {
  return (
    <section className={'card study-panel departure-info' + (className ? ' ' + className : '')}>
      <div className="position-tools">
        {tools}
        {arrows && !busy && <ArrowSwitch on={arrows.on} onToggle={arrows.onToggle} />}
      </div>
      <div className="analysis-feedback" aria-live="polite">{feedback}</div>
      {done ? (
        <>
          {doneNote}
          <Button onClick={onReplay}>Play again</Button>
        </>
      ) : <MoveEntry entry={entry} fen={fen} busy={busy} onPlay={onPlay} />}
      {children}
    </section>
  )
}

/** A position in a ranking. */
export interface RankedRow {
  key: string
  /** The line to the position. */
  label: string
  /** The latest flagged turn: "Last deviation" or "Last mistake", and its day. */
  last: string
  day: string
  /** Flagged turns of those counted, such as "2 of 10". */
  count: string
}

/** The column right of the board: a place for the Evaluation on wide layouts (`slot`), then the ranked positions. */
export function RankingCard({ heading, loading, partial, order, slot, rows, index, pressed = true, activeRef, onSelect, children }: {
  heading: string; loading: boolean; partial?: string; order: string
  slot(element: HTMLDivElement | null): void
  rows: RankedRow[]
  /** The position on the board, or -1 when it is no longer ranked. */
  index: number
  /** Whether its row shows as pressed: not while something else covers the board. */
  pressed?: boolean
  activeRef: RefObject<HTMLButtonElement | null>
  onSelect(index: number): void
  children: ReactNode
}) {
  return (
    <div className="panel-col">
      <div className="engine-slot" ref={slot} />
      <section className="card position-ranking">
        <div className="game-summary">
          <h2>{heading}</h2>
          {loading ? <span className="live-label small">In progress</span> : partial
            ? <span className="partial-label small" title={partial}>Partial</span>
            : <span className="muted small">{order}</span>}
        </div>
        <div className="game-rows departure-groups" role="group" aria-label="Ranked positions"
          aria-description="Use the arrow keys to select a position, or Home and End to jump to the first or last.">
          {rows.map((row, i) => (
            <button key={row.key} type="button" className="game-row" ref={i === index ? activeRef : null}
              aria-pressed={i === index && pressed} tabIndex={i === Math.max(index, 0) ? 0 : -1}
              onClick={(e) => {
                onSelect(i)
                releaseFocus(e.currentTarget)
              }}>
              <span className="muted">{i + 1}.</span>
              <span>
                <span className="position-label">{row.label}</span>
                <span className="position-dates muted small"><span>{row.last} · </span><span>{row.day}</span></span>
              </span>
              <strong>{row.count}</strong>
            </button>
          ))}
        </div>
        {children}
      </section>
    </div>
  )
}

/**
 * Keys for the ranked positions. In the list, the arrow keys step from the focused row, and Home
 * and End jump (`keyboard`: focus moves to the new row). Escape leaves practice, unless something
 * else covers the board (`covered`).
 */
export function usePositionKeys({ index, total, covered, practicing, select }: {
  index: number
  total: number
  covered: boolean
  practicing: boolean
  select(next: number, keyboard: boolean): void
}) {
  const navigate = useEffectEvent((event: KeyboardEvent) => {
    if (!plainKey(event) || event.repeat) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const list = target?.closest('.departure-groups')
    if (target?.closest('input, textarea, select, summary, .promote, .context, .game-score, .checked-games, details') || target?.isContentEditable) return
    if (!list && (covered || (target && target !== document.body && !target.closest('.game-results')))) return
    if (practicing && event.key === 'Escape') {
      window.history.back()
      return
    }
    if (!list) return
    const row = Array.from(list.children).indexOf(target!.closest('.departure-groups > *')!)
    const from = row >= 0 ? row : index
    const positions = {
      ArrowUp: from - 1, ArrowLeft: from - 1, ArrowDown: from + 1, ArrowRight: from + 1,
      Home: 0, End: total - 1,
    }
    if (!Object.hasOwn(positions, event.key)) return
    event.preventDefault()
    select(positions[event.key as keyof typeof positions], true)
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => navigate(event)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}

/**
 * The quiz's questions in order. Ranks change while games load and Stockfish scores: questions
 * keep their place in `order` and new ones follow, so none can jump behind the current one.
 */
export function quizSequence<T>(items: readonly T[], order: readonly string[], keyOf: (item: T) => string): T[] {
  const remaining = new Map(items.map((item) => [keyOf(item), item]))
  const sequence: T[] = []
  for (const key of order) {
    const item = remaining.get(key)
    if (item) sequence.push(item)
    remaining.delete(key)
  }
  return sequence.concat([...remaining.values()])
}

/** The latest turns at the position on the board, newest first, one row each (`children`). */
export function RecentEncounters({ className, count, headingRef, label, children }: {
  className?: string; count: number; headingRef?: Ref<HTMLHeadingElement>; label: string; children: ReactNode
}) {
  return (
    <section className={'card checked-games' + (className ? ' ' + className : '')}>
      <div className="game-summary">
        <h2 ref={headingRef} tabIndex={-1}>Recent encounters ({count})</h2>
        <span className="muted small">Newest first</span>
      </div>
      <div className="game-rows" role="group" aria-label={label} onClick={(e) => {
        const row = (e.target as Element).closest('button')
        if (row) releaseFocus(row)
      }}>{children}</div>
    </section>
  )
}

/** Scrolls a list just enough to show its selected row; `sideways` also for the phone strip. */
export function showRow(row: HTMLElement | null, sideways = false) {
  const list = row?.parentElement
  if (!row || !list) return
  if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = row.offsetTop
  if (sideways && (row.offsetLeft < list.scrollLeft || row.offsetLeft + row.offsetWidth > list.scrollLeft + list.clientWidth))
    list.scrollLeft = row.offsetLeft
}
