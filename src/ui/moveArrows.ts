// The arrows of a position's moves, and of what Stockfish thinks of them, drawn like Lichess's.

import type { DrawShape } from '@lichess-org/chessground/draw'
import { arrow } from '../board/TrainingBoard'
import type { PositionAnalysis, PositionLines } from '../engine/analysis'
import { whiteShare } from '../engine/evaluation'
import { uciMove, type Score } from '../engine/uci'
import { turnOf, type Color } from '../pgn/types'
import { isDecided, preparedReplies, uciOf, type PNode, type RNode } from '../repertoire'

/** The mover's winning chances, in percent. */
const chances = (score: Score, turn: Color) => (turn === 'w' ? whiteShare(score) : 100 - whiteShare(score))

/** An arrow's width, down to 2 for a move that loses 20% of the winning chances. */
const widthFor = (lost: number, widest: number) => Math.round(widest - (widest - 2) * Math.min(lost, 20) / 20)

/**
 * Stockfish's best lines, as on Lichess (ui/analyse/src/autoShape.ts): the best move pale blue, the
 * others grey, and none that gives away 20% or more.
 */
export function engineArrows(fen: string, lines: PositionLines['lines']): DrawShape[] {
  const turn = turnOf(fen)
  return lines.flatMap(({ pv, score }, i): DrawShape[] => {
    if (!i) return [arrow(uciMove(pv[0]), 'paleBlue')]
    const lost = chances(lines[0].score, turn) - chances(score, turn)
    return lost < 20 ? [arrow(uciMove(pv[0]), 'paleGrey', widthFor(lost, 12))] : []
  })
}

/**
 * Reduce's moves in the file: blue, and thinner the more one gives away. The ones you chose
 * to keep are green. hover: the move pointed at in the list. The others go pale.
 */
export function moveArrows(node: PNode, result: PositionAnalysis | undefined, hover: number | null): DrawShape[] {
  const chosen = isDecided(node)
  const scores = node.moves.map((m) => {
    const found = result?.moves.get(uciOf(m) ?? '')
    return found ? chances(found.score, node.turn) : null
  })
  const best = Math.max(...scores.map((s) => s ?? 0))
  return node.moves.flatMap((m, i): DrawShape[] => {
    if (!m.from) return []
    const pale = hover !== null && hover !== m.id
    if (chosen && m.enabled) return [arrow(m, pale ? 'paleGreen' : 'green')]
    return [arrow(m, pale ? 'paleBlue' : 'blue', widthFor(best - (scores[i] ?? best), 10))]
  })
}

/** The move Study shows as the answer, in green, and the other moves you have prepared there, in blue. */
export const answerArrows = (move: RNode): DrawShape[] => [
  ...preparedReplies(move.parent!.pos).filter((m) => m.san !== move.san).map((m) => arrow(m, 'blue')),
  arrow(move, 'green'),
]
