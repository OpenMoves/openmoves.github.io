// Keep one exercise per decision, regardless of how many lines pass through it.
// A reference into the book supplies the move order and the opponent's last move.
import { moveChapters, type PNode, type RNode } from '../repertoire'
import { positionBefore, type Met, type PracticeLine } from './lines'

export interface Exercise {
  key: string
  position: PNode
  move: RNode
  line: PracticeLine
  ply: number
  chapter: number
  /** First fork of this route, used to alternate variations. */
  branch: number
  /** First playable reply at each opponent fork, shared across this deck. */
  opponentForks: ReadonlyMap<PNode, RNode>
  /** Learn the preceding move of our own before introducing this one. */
  prerequisite: string | null
}

/**
 * The order in which new moves are learned. `lines`: a line to its end, then back to the last
 * branch and on. `common`: the same, but the lines you meet most in your games first. `moves`:
 * your next move against every reply, then the one after it.
 */
export type LearnOrder = 'lines' | 'common' | 'moves'

/** `met`: how often you met each position, for the `common` order. */
export function buildDeck(lines: PracticeLine[], chapters: number[] | null, order: LearnOrder = 'moves', met?: Met): Exercise[] {
  const selected = chapters ? new Set(chapters) : null
  const seen = new Set<string>()
  const deck: Exercise[] = []
  const firstReplies = new Map<PNode, RNode>()
  const opponentForks = new Map<PNode, RNode>()
  for (const line of lines) {
    let branch = -1
    let next = 0
    for (let ply = 0; ply < line.moves.length; ply++) {
      const position = positionBefore(line, ply)
      const move = line.moves[ply]
      if (branch < 0 && position.moves.length > 1) branch = move.id
      if (ply !== line.mine[next]) continue
      // Count only replies that lead to a prompt in the selected lines. The
      // full position can include excluded chapters or unanswered sidelines.
      if (ply > 0) {
        const before = positionBefore(line, ply - 1)
        if (before.moves.length > 1) {
          const reply = line.moves[ply - 1]
          const first = firstReplies.get(before)
          if (!first) firstReplies.set(before, reply)
          else if (first !== reply) opponentForks.set(before, first)
        }
      }
      const key = line.cards[next]
      const prerequisite = line.cards[next - 1] ?? null
      next++
      if (seen.has(key)) continue
      seen.add(key)
      const chapter = moveChapters(move).find((c) => !selected || selected.has(c)) ?? line.chapter
      deck.push({ key, position, move, line, ply, chapter, branch, opponentForks, prerequisite })
    }
  }
  if (order === 'moves') return deck.sort((a, b) => a.ply - b.ply)
  const times = (item: Exercise) => met?.get(item.position.key) ?? 0
  return order === 'common' ? deck.sort((a, b) => times(b) - times(a)) : deck
}

/** Whether a question goes straight on from the last answer: the opponent replies, and it is your move. */
export const follows = (next: Exercise, solved: Exercise | null) =>
  !!solved && next.ply > 0 && positionBefore(next.line, next.ply - 1) === solved.move.pos

export function atDepth(deck: Exercise[], maxMove: number | null): Exercise[] {
  return maxMove == null ? deck : deck.filter((item) => item.move.moveNo <= maxMove)
}

/** Start a new variation at its root. If the position just played is on the
 * incoming route, continue from there, even across a transposition. */
export function replayStart(next: Exercise, solved: Exercise | null): number | null {
  if (next.ply === 0 || next.position === solved?.position) return null
  if (solved) {
    for (let i = next.ply - 1; i > 0; i--) {
      if (positionBefore(next.line, i) === solved.move.pos) return i
    }
  }
  return 0
}
