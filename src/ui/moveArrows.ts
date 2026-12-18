// Reduce's arrows for one position, drawn like Lichess's: blue, and the better Stockfish scores
// the move, the darker and thicker. The moves you chose to keep are green.

import type { MoveArrow } from '../board/TrainingBoard'
import { engineChoice, uciOf, type PositionAnalysis } from '../engine/analysis'
import { whiteShare } from '../engine/evaluation'
import type { Score } from '../engine/uci'
import { isDecided, type PNode } from '../repertoire'

const BLUE = '#003088'
const GREEN = '#15781b'
const GREY = '#4a4a4a'

/** An arrow is faintest once its move gives away this much of the winning chances (percent): about a pawn. */
const FAINTEST = 10

/** hover: the move pointed at in the list. Its arrow stands out from the others. */
export function moveArrows(node: PNode, result: PositionAnalysis | undefined, hover: number | null): MoveArrow[] {
  const chances = (score: Score) => (node.turn === 'w' ? whiteShare(score) : 100 - whiteShare(score))
  const chosen = isDecided(node)
  // Stockfish's own favourite, when it is not one of the file's moves.
  const favourite = result ? engineChoice(node) : null
  const scores = node.moves.map((m) => {
    const found = result?.moves.get(uciOf(m) ?? '')
    return found ? chances(found.score) : null
  })
  const best = Math.max(favourite ? chances(favourite.score) : 0, ...scores.map((s) => s ?? 0))
  const shade = (opacity: number, id?: number) => (hover === null ? opacity : hover === id ? 0.95 : opacity * 0.3)

  const arrows = node.moves.flatMap((m, i): MoveArrow[] => {
    if (!m.from) return []
    const { from, to } = m
    if (chosen && m.enabled) return [{ from, to, color: GREEN, opacity: shade(0.8, m.id), width: 12 }]
    const score = scores[i]
    // 1 for the best move, halfway until it is scored.
    const strength = score === null ? 0.5 : Math.max(0, 1 - (best - score) / FAINTEST)
    return [{ from, to, color: BLUE, opacity: shade(0.25 + 0.6 * strength, m.id), width: 5 + 8 * strength }]
  })
  if (favourite) {
    const { uci } = favourite
    arrows.unshift({ from: uci.slice(0, 2), to: uci.slice(2, 4), color: GREY, opacity: shade(0.5), width: 8 })
  }
  return arrows
}
