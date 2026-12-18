// Evaluation bars: Stockfish's view of the position a board shows, like Lichess's
// analysis board. Off by default, except in Reduce, where it also scores the moves to
// choose from, and in Opponent deviations, which is about what Stockfish thinks of your moves. The switches only live in memory, so a test board never starts
// revealing scores after a reload.

import { Chess } from 'chess.js'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { analysis, type Analysis, type PositionLines } from './analysis'
import type { Score } from './uci'

/**
 * Boards that share a switch. Study (`practice`), the Practice quiz (`quiz`) and
 * Games drills are tests, so turning the evaluation on in one of them, or while
 * analysing, never reveals scores in another.
 * `openings` is the position behind an opening-list preview, opened on request.
 */
export type EvalArea = 'practice' | 'quiz' | 'drill' | 'analysis' | 'opponent' | 'reduce' | 'openings'

const switches: Record<EvalArea, boolean> = {
  practice: false,
  quiz: false,
  drill: false,
  analysis: false,
  opponent: true,
  reduce: true,
  openings: false,
}
const switchListeners = new Set<() => void>()

function subscribeSwitches(fn: () => void) {
  switchListeners.add(fn)
  return () => {
    switchListeners.delete(fn)
  }
}

export function evaluationOn(area: EvalArea): boolean {
  return switches[area]
}

export function setEvaluation(area: EvalArea, on: boolean): void {
  if (switches[area] === on) return
  switches[area] = on
  for (const fn of switchListeners) fn()
}

export function useEvaluationSwitch(area: EvalArea): boolean {
  const get = () => switches[area]
  return useSyncExternalStore(subscribeSwitches, get, get)
}

/** White's share of the bar, 0–100: Lichess's winning chances, mates at either end. */
export function whiteShare(score: Score): number {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0
  const cp = Math.max(-1000, Math.min(1000, score.cp))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

export interface GameOver {
  kind: 'over'
  result: '1–0' | '0–1' | '½–½'
  reason: string
  /** White's share of the bar. */
  share: number
}

type Position = GameOver | { kind: 'play' } | { kind: 'invalid' }

/** Finished games need no engine. A position chess.js can't read never reaches it. */
export function inspectPosition(fen: string): Position {
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return { kind: 'invalid' }
  }
  if (chess.isCheckmate())
    return chess.turn() === 'w'
      ? { kind: 'over', result: '0–1', reason: 'Checkmate', share: 0 }
      : { kind: 'over', result: '1–0', reason: 'Checkmate', share: 100 }
  if (chess.isStalemate()) return { kind: 'over', result: '½–½', reason: 'Stalemate', share: 50 }
  if (chess.isInsufficientMaterial()) return { kind: 'over', result: '½–½', reason: 'Insufficient material', share: 50 }
  return { kind: 'play' }
}

export type EvalView =
  | { kind: 'off' }
  | GameOver
  /** No score for this position, e.g. one that isn't legal. */
  | { kind: 'none' }
  | { kind: 'failed' }
  | { kind: 'loading' }
  | { kind: 'pending' }
  | { kind: 'score'; score: Score; depth: number; target: number; done: boolean }

const OFF: EvalView = { kind: 'off' }
const NONE: EvalView = { kind: 'none' }

/** What the engine knows about exactly this position. Never another position's result. */
export function engineView(engine: Pick<Analysis, 'evalOf' | 'evalDone' | 'depth' | 'status'>, fen: string): EvalView {
  const e = engine.evalOf(fen)
  const done = !!e && engine.evalDone(e)
  if (e?.score && (done || engine.status !== 'failed'))
    return { kind: 'score', score: e.score, depth: e.depth, target: engine.depth, done }
  if (done) return NONE
  if (engine.status === 'failed') return { kind: 'failed' }
  return engine.status === 'ready' ? { kind: 'pending' } : { kind: 'loading' }
}

/** Quick navigation only searches where the player stops. */
export const WATCH_DELAY = 120

/**
 * Re-renders with Stockfish's output, and while `on` searches a playable position once the board
 * rests on it: its top `count` lines, or without a count its evaluation.
 */
function useWatched(fen: string, on: boolean, count?: number) {
  useSyncExternalStore(analysis.subscribe, analysis.getVersion, analysis.getVersion)
  const position = useMemo(() => inspectPosition(fen), [fen])
  const search = on && position.kind === 'play'
  useEffect(() => {
    if (!search) return
    let release: (() => void) | null = null
    const timer = setTimeout(() => {
      release = count === undefined ? analysis.watch(fen) : analysis.watchLines(fen, count)
    }, WATCH_DELAY)
    return () => {
      clearTimeout(timer)
      release?.()
    }
  }, [fen, search, count])
  return { position, search }
}

/** Lines an analysis board shows, like Lichess's top few. */
export const LINE_COUNT = 3

/**
 * Stockfish's top lines of the position on a board, while its switch is on. Only ever this
 * position's lines; none for a finished game or a position chess.js can't read.
 */
export function useEngineLines(fen: string, on: boolean, count = LINE_COUNT): PositionLines | undefined {
  const { search } = useWatched(fen, on, count)
  return search ? analysis.linesOf(fen, count) : undefined
}

/** Stockfish's evaluation of the position on a board, while its switch is on. */
export function usePositionEval(fen: string, on: boolean): EvalView {
  const { position } = useWatched(fen, on)
  if (!on) return OFF
  if (position.kind === 'over') return position
  if (position.kind === 'invalid') return NONE
  return engineView(analysis, fen)
}
