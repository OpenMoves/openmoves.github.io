// Pieces shared by Review's result pages: the board shown before there's a position, the label
// of one game in a list, and the parts that My deviations and Opponent deviations both use: the
// ranking, its keys and quiz order, the board with the card beside it, and the recent encounters.

import type { Move } from 'chess.js'
import { useEffect, useEffectEvent, type ReactNode, type Ref, type RefObject } from 'react'
import type { EvalArea } from '../engine/evaluation'
import { START_FEN, type Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { Arrow, Board, type BoardArrow } from '../ui/Board'
import { BoardEngine, BoardPanel, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import { NextButton, plainKey } from '../ui/NextButton'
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
export function StartingBoard({ color, settings, notices, actions, children }: {
  color: Color; settings?: PracticeSettings; notices?: ReactNode; actions?: ReactNode; children: ReactNode
}) {
  return (
    <div className="review-placeholder">
      <EvalFrame area="analysis" fen={START_FEN} orientation={color}>
        <Board fen={START_FEN} orientation={color} coordinates={settings?.coordinates}
          label={`Starting position · ${sideName(color)} at bottom`} />
      </EvalFrame>
      <BoardPanel area="analysis" fen={START_FEN} />
      {children && <div className="muted" role="status">{children}</div>}
      {actions}
      {notices}
    </div>
  )
}

/** Previous and Next above the board. `label` says where you are, such as "Position 2 of 5". */
export function PositionNav({ label, positionKey, index, last, onSelect }: {
  label: ReactNode; positionKey: string; index: number; last: boolean; onSelect(index: number): void
}) {
  return (
    <div className="position-nav">
      <button className="btn" aria-label="Previous position" aria-disabled={index <= 0} onClick={() => onSelect(index - 1)}>
        ← Prev
      </button>
      <strong aria-live="polite">{label}</strong>
      <NextButton positionKey={positionKey} className={last ? 'btn' : 'btn primary'} aria-label="Next position"
        aria-disabled={last} onClick={last ? undefined : () => onSelect(index + 1)}>
        Next →
      </NextButton>
    </div>
  )
}

/**
 * The board with its arrows (none drawn for null) and its Evaluation, whose details go to `slot`
 * on wide layouts. A tap or key press on it starts audio (`onSound`).
 */
export function PositionDiagram({ area, fen, color, label, board, arrows, slot, onSound, children }: {
  area: EvalArea; fen: string; color: Color; label: string; board: ReactNode; arrows: BoardArrow[] | null
  slot: HTMLElement | null; onSound(): void; children?: ReactNode
}) {
  return (
    <div className="position-diagram" onPointerDownCapture={onSound} onKeyDownCapture={onSound}>
      <EvalFrame area={area} fen={fen} orientation={color}>
        <div role="group" className="analysis-board" aria-label={label}>
          {board}
          {arrows && (
            <svg className="analysis-arrows" viewBox="0 0 800 800" aria-hidden="true">
              {arrows.map((a) => <Arrow key={a.key} a={a} orientation={color} />)}
            </svg>
          )}
        </div>
      </EvalFrame>
      <BoardEngine area={area} fen={fen} slot={slot} />
      {children}
    </div>
  )
}

function ArrowSwitch({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <button className="link arrow-switch" aria-pressed={on} onClick={onToggle}>
      <span aria-hidden="true">↗</span> Arrows
    </button>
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
          <button className="btn" onClick={onReplay}>Play again</button>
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
              aria-pressed={i === index && pressed} tabIndex={i === Math.max(index, 0) ? 0 : -1} onClick={() => onSelect(i)}>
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
 * and End jump (`keyboard`: focus moves to the new row). Elsewhere in the results, outside fields
 * and game lists, Up and Left go back and Home and End jump: the Next button takes Right and Down.
 * Nothing outside the list while something else covers the board (`covered`). Escape leaves practice.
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
    const inList = !!list
    if (target?.closest('input, textarea, select, summary, .promote, .context, .game-score, .checked-games, details') || target?.isContentEditable) return
    if (!inList && (covered || (target && target !== document.body && !target.closest('.game-results')))) return
    if (practicing && event.key === 'Escape') {
      window.history.back()
      return
    }
    if (!inList && (event.key === 'ArrowRight' || event.key === 'ArrowDown')) return
    const row = list ? Array.from(list.children).indexOf(target!.closest('.departure-groups > *')!) : -1
    const from = row >= 0 ? row : index
    const positions = {
      ArrowUp: from - 1, ArrowLeft: from - 1, ArrowDown: from + 1, ArrowRight: from + 1,
      Home: 0, End: total - 1,
    }
    if (!Object.hasOwn(positions, event.key)) return
    event.preventDefault()
    select(positions[event.key as keyof typeof positions], inList)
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
      <div className="game-rows" role="group" aria-label={label}>{children}</div>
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
