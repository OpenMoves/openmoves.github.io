// Pieces shared by Review's result pages: the board shown before there's a position, the label
// of one game in a list, and the parts of Last few encounters that Opponent deviations reuses.

import type { ReactNode } from 'react'
import type { EvalArea } from '../engine/evaluation'
import { START_FEN, type Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { Arrow, Board, type BoardArrow } from '../ui/Board'
import { BoardEngine, EngineArea, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import { NextButton } from '../ui/NextButton'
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
      <section className="card engine-card">
        <EngineArea area="analysis" fen={START_FEN} place="top" />
      </section>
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

export function ArrowSwitch({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <button className="link arrow-switch" aria-pressed={on} onClick={onToggle}>
      <span aria-hidden="true">↗</span> Arrows
    </button>
  )
}

/** The ranked positions, with a place at the top for the Evaluation on wide layouts (`slot`). */
export function RankingCard({ heading, loading, partial, order, slot, rows, children }: {
  heading: string; loading: boolean; partial?: string; order: string
  slot(element: HTMLDivElement | null): void; rows: ReactNode; children: ReactNode
}) {
  return (
    <section className="card position-ranking">
      <div className="engine-slot" ref={slot} />
      <div className="game-summary">
        <h2>{heading}</h2>
        {loading ? <span className="live-label small">In progress</span> : partial
          ? <span className="partial-label small" title={partial}>Partial</span>
          : <span className="muted small">{order}</span>}
      </div>
      <div className="game-rows departure-groups" role="group" aria-label="Ranked positions"
        aria-description="Use the arrow keys to select a position, or Home and End to jump to the first or last.">
        {rows}
      </div>
      {children}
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
