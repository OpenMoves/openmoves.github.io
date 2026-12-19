import { Chess, type Square } from 'chess.js'
import { boardKey, similarDecisions, SIMILAR_SQUARES, uciOf, type PNode } from '../repertoire'
import type { Exercise } from './deck'
import type { Progress } from './srs'

export function comparisonLimit(maxSquares?: number) {
  return maxSquares === 2 || maxSquares === 6 ? maxSquares : SIMILAR_SQUARES
}

/** The two boards before the answers, in a8 to h1 order, independent of orientation. */
export function changedSquares(a: Exercise, b: Exercise): string[] {
  const left = boardKey(a.position.fen)
  const right = boardKey(b.position.fen)
  const squares: string[] = []
  for (let i = 0; i < 64; i++) {
    if (left[i] !== right[i]) squares.push('abcdefgh'[i % 8] + (8 - Math.floor(i / 8)))
  }
  return squares
}

/** Check the exact move, including the origin, promotion, pins and special rights. */
function canPlay(board: Chess, source: Chess, answer: Exercise) {
  const square = answer.move.from as Square
  const uci = uciOf(answer.move)
  return (
    !!uci &&
    board.get(square)?.type === source.get(square)?.type &&
    board.moves({ square, verbose: true }).some((move) => move.lan === uci)
  )
}

function playedEarlier(item: Exercise, answer: Exercise) {
  const uci = uciOf(answer.move)
  return item.line.moves.some((m, i) => i < item.ply && m.color === answer.move.color && uciOf(m) === uci)
}

/** A move order is only a useful exception when the unavailable move actually
 * occurred earlier in the other line. A blocked or pinned piece alone isn't enough. */
export function comparisonKind(a: Exercise, b: Exercise): 'choice' | 'order' | null {
  if (a.position.turn !== b.position.turn || uciOf(a.move) === uciOf(b.move)) return null
  const left = new Chess(a.position.fen)
  const right = new Chess(b.position.fen)
  const aOnB = canPlay(right, left, a)
  const bOnA = canPlay(left, right, b)
  if (aOnB && bOnA) return 'choice'
  if ((bOnA && playedEarlier(b, a)) || (aOnB && playedEarlier(a, b))) return 'order'
  return null
}

/**
 * Is this legal move from another line the player has already seen? Search only
 * active cards, but respect all the repertoire's alternative replies on both boards.
 */
export function findConfusion(
  deck: readonly Exercise[],
  progress: Progress,
  target: Exercise,
  playedUci: string,
  maxSquares?: number,
  compareMoveOrders = false,
): Exercise | null {
  const expected = uciOf(target.move)
  if (!expected || target.position.moves.some((move) => uciOf(move) === playedUci)) return null

  // A position has at most one card for this exact move (including promotion).
  const candidates = new Map<PNode, Exercise>()
  for (const item of deck) {
    if (item.position.turn !== target.position.turn || !progress[item.key]) continue
    if (uciOf(item.move) !== playedUci || item.position.moves.some((move) => uciOf(move) === expected)) continue
    candidates.set(item.position, item)
  }
  if (!candidates.size) return null

  // Reuse Reduce's search to exclude ancestors and descendants, even through transpositions.
  const choices = Array.from(candidates, ([pos, item]) => ({ pos, move: item.move }))
  const found = similarDecisions(target.position, choices, comparisonLimit(maxSquares)).flatMap(({ pos, distance }) => {
    const item = candidates.get(pos)!
    const kind = distance ? comparisonKind(target, item) : null
    return kind === 'choice' || (kind === 'order' && compareMoveOrders) ? [{ item, kind, distance, card: progress[item.key] }] : []
  })
  // A genuine choice between two legal moves takes priority over a move order. Then the
  // closest position counts, and then the move you know best.
  found.sort((a, b) => Number(a.kind === 'order') - Number(b.kind === 'order') || a.distance - b.distance ||
    b.card.stage - a.card.stage || b.card.right - a.card.right || b.card.last - a.card.last)
  return found[0]?.item ?? null
}
