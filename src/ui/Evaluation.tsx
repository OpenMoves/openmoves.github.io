// Lichess-style evaluation: a thin bar at the board's right edge, and at the top of the panel
// right of the board a switch with the score, depth and Stockfish's best lines.
import { Chess } from 'chess.js'
import { useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { analysis } from '../engine/analysis'
import {
  setEvaluation,
  useEngineLines,
  usePositionEval,
  useEvaluationSwitch,
  whiteShare,
  type EvalArea,
  type EvalView,
} from '../engine/evaluation'
import { formatScore } from '../engine/score'
import type { Color } from '../pgn/types'
import { lineText } from './format'
import './evaluation.css'

/** Puts the bar beside a board while the evaluation is on. The board itself is never remounted. */
export function EvalFrame({ area, fen, orientation, children }: {
  area: EvalArea
  fen: string
  orientation: Color
  children: ReactNode
}) {
  return (
    <EvalBoardFrame on={useEvaluationSwitch(area)} fen={fen} orientation={orientation}>
      {children}
    </EvalBoardFrame>
  )
}

/**
 * The same frame for a board with a switch of its own, such as an opening preview.
 * `compact` draws a thinner bar for small boards.
 */
export function EvalBoardFrame({ on, fen, orientation, compact = false, children }: {
  on: boolean
  fen: string
  orientation: Color
  compact?: boolean
  children: ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  const board = useRef<HTMLDivElement>(null)
  // Chessground draws its board a few pixels smaller than its box (whole pixels per
  // square). Match the bar to the board actually drawn, including after a remount.
  useLayoutEffect(() => {
    const wrap = board.current
    const outer = frame.current
    if (!on || !wrap || !outer || typeof ResizeObserver === 'undefined') return
    let drawn: Element | null = null
    const measure = () => {
      const el = wrap.querySelector('cg-container, svg.board')
      if (el !== drawn) {
        if (drawn) observer.unobserve(drawn)
        if (el) observer.observe(el)
        drawn = el
      }
      const height = el?.getBoundingClientRect().height
      if (height) outer.style.setProperty('--eval-height', height + 'px')
      else outer.style.removeProperty('--eval-height')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    measure()
    return () => {
      observer.disconnect()
      outer.style.removeProperty('--eval-height')
    }
  }, [on])
  return (
    <div className="eval-frame" data-bar={on ? '' : undefined} data-compact={compact ? '' : undefined} ref={frame}>
      {on && <EvalBar fen={fen} orientation={orientation} />}
      <div className="eval-board" ref={board}>
        {children}
      </div>
    </div>
  )
}

function EvalBar({ fen, orientation }: { fen: string; orientation: Color }) {
  return <EvalBarView view={usePositionEval(fen, true)} orientation={orientation} />
}

export function EvalBarView({ view, orientation }: { view: EvalView; orientation: Color }) {
  const share = view.kind === 'score' ? whiteShare(view.score) : view.kind === 'over' ? view.share : 50
  const known = view.kind === 'score' || view.kind === 'over'
  return (
    <div
      className="eval-bar"
      data-orientation={orientation === 'w' ? 'white' : 'black'}
      data-pending={known ? undefined : ''}
      aria-hidden="true"
    >
      <div className="eval-fill" style={{ '--white': (share / 100).toFixed(4) } as CSSProperties} />
    </div>
  )
}

/** The switch, then the score of the position on the board while it is on. */
export function EvalLine({ area, fen }: { area: EvalArea; fen: string }) {
  const on = useEvaluationSwitch(area)
  const id = useId()
  return (
    <div className="eval-line">
      <EvalSwitch area={area} on={on} describedBy={on ? id : undefined} />
      {on && <EvalReadout id={id} fen={fen} />}
    </div>
  )
}

/**
 * The switch and score of one board that doesn't share an area's switch. `label` names the
 * board, so a list of them stays distinguishable. Unmounting releases the position.
 */
export function BoardEvalLine({ on, onToggle, fen, label, className }: {
  on: boolean
  onToggle(): void
  fen: string
  label: string
  className?: string
}) {
  const id = useId()
  return (
    <div className={className ? 'eval-line ' + className : 'eval-line'}>
      <EvalSwitch on={on} onToggle={onToggle} label={label} describedBy={on ? id : undefined} />
      {on && <EvalReadout id={id} fen={fen} />}
    </div>
  )
}

export function EvalSwitch({ area, on, describedBy, onToggle, label }: {
  /** The shared switch it flips. */
  area?: EvalArea
  on: boolean
  describedBy?: string
  /** Instead of an area: a board's own switch. */
  onToggle?(): void
  /** Accessible name, starting with the visible "Evaluation". */
  label?: string
}) {
  return (
    <button
      type="button"
      className="eval-toggle"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-describedby={describedBy}
      title={on ? 'Hide Stockfish’s evaluation' : 'Show Stockfish’s evaluation of the position on the board'}
      // Keep keyboard shortcuts with the page after a click; Tab still reaches the switch.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (onToggle) onToggle()
        else if (area) setEvaluation(area, !on)
      }}
    >
      <span className="switch" aria-hidden="true">
        <span />
      </span>
      Evaluation
    </button>
  )
}

/** Half-moves shown of each line. Longer lines end with "…". */
const PV_PLIES = 10

/**
 * A line's first moves in SAN with move numbers ("6.Nc3 Nf6 7.Bg5"), played from this
 * position. Null when its first move isn't legal here: then it belongs to another position.
 */
export function lineMoves(fen: string, pv: readonly string[], max = PV_PLIES): string | null {
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }
  const moves: { san: string; color: Color; moveNo: number }[] = []
  for (const uci of pv.slice(0, max)) {
    const color = chess.turn()
    const moveNo = chess.moveNumber()
    try {
      moves.push({ san: chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san, color, moveNo })
    } catch {
      break
    }
  }
  if (!moves.length) return null
  return lineText(moves) + (pv.length > moves.length ? ' …' : '')
}

/**
 * A board's analysis, like Lichess's: the switch, the score and depth, then Stockfish's best
 * lines while it's on. Off by default. It shares its area's switch with the bar beside the
 * board, so one switch shows both. While off, only the switch is left. Every page shows it at
 * the top of the panel right of the board, which follows the board when the page stacks.
 * `place`: `top`, first in that panel and always shown; `side` and `under`, the two copies of a
 * board whose panel can sit away from it (see BoardEngine); `only`, under a board without one.
 */
export function EngineArea({ area, fen, place }: {
  area: EvalArea
  fen: string
  place: 'top' | 'side' | 'under' | 'only'
}) {
  const on = useEvaluationSwitch(area)
  const view = usePositionEval(fen, on)
  const result = useEngineLines(fen, on)
  const id = useId()
  const lines = result?.lines
  const rows = useMemo(() => (lines ?? []).flatMap((line, i) => {
    const text = lineMoves(fen, line.pv)
    return text ? [{ key: i, score: line.score, text }] : []
  }), [fen, lines])
  const searching = on && view.kind !== 'over' && view.kind !== 'none' && view.kind !== 'failed'
  return (
    // Never announced: some panels it heads are live regions, and the score changes constantly.
    <div className="engine-area" role="region" data-place={place} data-on={on ? '' : undefined} aria-label="Stockfish analysis" aria-live="off">
      <div className="engine-head">
        <EvalSwitch area={area} on={on} describedBy={on ? id : undefined} />
        {on ? (
          <span className="eval-readout" id={id} data-kind={view.kind}>
            <Readout view={view} />
          </span>
        ) : (
          <span className="engine-hint">Score and best lines</span>
        )}
      </div>
      {searching && (
        <ol className="engine-lines" aria-label="Stockfish’s best lines">
          {rows.map((row) => (
            <li key={row.key}>
              <span className="eval">{formatScore(row.score)}</span>
              <span className="engine-pv">{row.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/**
 * The analysis of a board whose panel on the right isn't next to it in the page: at the top of
 * that panel on wide layouts (`slot`), and under the board on narrow ones, where the panels
 * stack below other parts. CSS shows one of the two.
 */
export function BoardEngine({ area, fen, slot }: { area: EvalArea; fen: string; slot?: HTMLElement | null }) {
  return (
    <>
      <EngineArea area={area} fen={fen} place={slot ? 'under' : 'only'} />
      {slot && createPortal(<EngineArea area={area} fen={fen} place="side" />, slot)}
    </>
  )
}

/** Score and progress for one board. White's point of view, like Lichess. */
export function EvalReadout({ fen, id }: { fen: string; id?: string }) {
  const view = usePositionEval(fen, true)
  return (
    <span className="eval-readout" id={id} data-kind={view.kind}>
      <Readout view={view} />
    </span>
  )
}

export function Readout({ view }: { view: EvalView }) {
  switch (view.kind) {
    case 'score':
      return (
        <>
          <strong className="eval-score" title="Stockfish, from White’s perspective">
            {formatScore(view.score)}
          </strong>
          <span className="eval-status">
            {!view.done && <span className="pulse" aria-hidden="true" />}
            {view.done ? `Depth ${view.depth}` : `Depth ${view.depth}/${view.target}`}
          </span>
        </>
      )
    case 'over':
      return (
        <>
          <strong className="eval-score">{view.result}</strong>
          <span className="eval-status">{view.reason}</span>
        </>
      )
    case 'failed':
      return (
        <span className="eval-status">
          Stockfish is unavailable.
          <button type="button" className="link" onClick={() => analysis.retry()}>
            Try again
          </button>
        </span>
      )
    case 'none':
      return <span className="eval-status">No evaluation</span>
    case 'off':
      return null
    default:
      return (
        <span className="eval-status">
          <span className="pulse" aria-hidden="true" />
          {view.kind === 'loading' ? 'Loading Stockfish…' : 'Analyzing…'}
        </span>
      )
  }
}
