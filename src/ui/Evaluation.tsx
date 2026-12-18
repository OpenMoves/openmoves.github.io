// Lichess-style evaluation: a thin bar at the board's right edge, and at the top of the column
// right of the board a card with the switch, the score, the depth and Stockfish's best lines.
import { Chess } from 'chess.js'
import { useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { analysis, DEPTHS, UNLIMITED, useAnalysis } from '../engine/analysis'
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
import { uciMove } from '../engine/uci'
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

/** The frame itself, with the bar while `on`. */
export function EvalBoardFrame({ on, fen, orientation, children }: {
  on: boolean
  fen: string
  orientation: Color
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
    <div className="eval-frame" data-bar={on ? '' : undefined} ref={frame}>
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

/** The switch, then the position's score and the depth while it is on. */
function EngineHead({ area, on, view, hint }: { area: EvalArea; on: boolean; view: EvalView; hint?: string }) {
  const id = useId()
  return (
    <div className="engine-head">
      <EvalSwitch area={area} on={on} describedBy={on ? id : undefined} />
      {on ? (
        <>
          <span className="eval-readout" id={id} data-kind={view.kind}>
            <Readout view={view} />
          </span>
          <DepthSelect />
        </>
      ) : hint && <span className="engine-hint">{hint}</span>}
    </div>
  )
}

/** The evaluation under a board that has no column beside it. */
export function EvalLine({ area, fen }: { area: EvalArea; fen: string }) {
  const on = useEvaluationSwitch(area)
  return (
    <div className="eval-line">
      <EngineHead area={area} on={on} view={usePositionEval(fen, on)} />
    </div>
  )
}

/** How deep Stockfish searches the position on a board. One setting for every page. */
export function DepthSelect() {
  const { depth } = useAnalysis()
  const pointer = useRef(false)
  return (
    <label className="engine-depth" title="How deep Stockfish searches, on every page">
      Depth
      <select
        value={depth}
        onPointerDown={() => { pointer.current = true }}
        onBlur={() => { pointer.current = false }}
        onChange={(event) => {
          analysis.setDepth(Number(event.target.value))
          // After a choice by mouse or touch, the keyboard shortcuts go back to the page.
          if (pointer.current) event.target.blur()
        }}
      >
        {DEPTHS.map((d) => (
          <option key={d} value={d}>
            {d === UNLIMITED ? 'Unlimited' : d}
          </option>
        ))}
      </select>
    </label>
  )
}

export function EvalSwitch({ area, on, describedBy }: {
  /** The shared switch it flips. */
  area: EvalArea
  on: boolean
  describedBy?: string
}) {
  return (
    <button
      type="button"
      className="eval-toggle"
      role="switch"
      aria-checked={on}
      aria-describedby={describedBy}
      title={on ? 'Hide Stockfish’s evaluation' : 'Show Stockfish’s evaluation of the position on the board'}
      // Keep keyboard shortcuts with the page after a click; Tab still reaches the switch.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setEvaluation(area, !on)}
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
      moves.push({ san: chess.move(uciMove(uci)).san, color, moveNo })
    } catch {
      break
    }
  }
  if (!moves.length) return null
  return lineText(moves) + (pv.length > moves.length ? ' …' : '')
}

/**
 * A board's analysis, like Lichess's: the switch, the score and depth, then Stockfish's best
 * lines while it's on. It shares its area's switch with the bar beside the board, so one switch
 * shows both. While off, only the switch is left. `under`: the copy under the board (BoardEngine).
 */
function EngineCard({ area, fen, under }: { area: EvalArea; fen: string; under?: boolean }) {
  const on = useEvaluationSwitch(area)
  const view = usePositionEval(fen, on)
  const lines = useEngineLines(fen, on)?.lines
  const rows = useMemo(() => (lines ?? []).flatMap((line, i) => {
    const text = lineMoves(fen, line.pv)
    return text ? [{ key: i, score: line.score, text }] : []
  }), [fen, lines])
  const searching = on && view.kind !== 'over' && view.kind !== 'none' && view.kind !== 'failed'
  return (
    <section className={'card engine-card' + (under ? ' under' : '')} data-on={on ? '' : undefined} aria-label="Stockfish analysis">
      <EngineHead area={area} on={on} view={view} hint="Score and best lines" />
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
    </section>
  )
}

/** The column right of a board, the same on every page: the Evaluation, then the page's cards. */
export function BoardPanel({ area, fen, children }: { area: EvalArea; fen: string; children?: ReactNode }) {
  return (
    <div className="panel-col">
      <EngineCard area={area} fen={fen} />
      {children}
    </div>
  )
}

/**
 * The Evaluation of a board whose column on the right isn't next to it in the page: at the top
 * of that column on wide layouts (`slot`), and under the board on narrow ones, where the column
 * stacks below other parts. CSS shows one of the two.
 */
export function BoardEngine({ area, fen, slot }: { area: EvalArea; fen: string; slot?: HTMLElement | null }) {
  return (
    <>
      <EngineCard area={area} fen={fen} under />
      {slot && createPortal(<EngineCard area={area} fen={fen} />, slot)}
    </>
  )
}

/** Score and progress for one board. White's point of view, like Lichess. */
export function Readout({ view }: { view: EvalView }) {
  switch (view.kind) {
    case 'score':
      return (
        <>
          <strong className="eval-score" title={`Stockfish at depth ${view.depth}, from White’s perspective`}>
            {formatScore(view.score)}
          </strong>
          {!view.done && (
            <span className="eval-status" title="Depth reached so far">
              <span className="pulse" aria-hidden="true" />
              {view.target === UNLIMITED ? view.depth : `${view.depth}/${view.target}`}
            </span>
          )}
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
