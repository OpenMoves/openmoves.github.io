// Practice: random positions or whole lines from the selected repertoire and scope.
// It reads the same deck as Study but never touches the spaced-repetition schedule.

import { preparedReplies, uciOf, type PNode, type RNode } from '../repertoire'
import type { Exercise } from './deck'
import type { PracticeLine } from './lines'

export interface QuizPosition {
  /** Position key (FEN without move counters). Unique within a quiz. */
  key: string
  position: PNode
  /** The shallowest exercise for this position. It supplies the move order shown. */
  item: Exercise
  /** Exercises in scope at this position, one per prepared move. */
  items: Exercise[]
  /** Every enabled repertoire move here, scoped moves first. Any of them is correct. */
  accepted: RNode[]
}

export type QuizResult = 'correct' | 'missed'

/** One question per position where you have to move. A position with several
 * prepared moves is asked once, and each of those moves counts as correct. */
export function quizPositions(deck: readonly Exercise[]): QuizPosition[] {
  const found = new Map<PNode, QuizPosition>()
  for (const item of deck) {
    const known = found.get(item.position)
    if (!known) {
      found.set(item.position, { key: item.position.key, position: item.position, item, items: [item], accepted: [] })
      continue
    }
    known.items.push(item)
    if (item.ply < known.item.ply) known.item = item
  }
  for (const quiz of found.values()) {
    const scoped = quiz.items.map((item) => item.move)
    const moves = new Set(scoped.map(uciOf))
    // Moves from other chapters are still prepared replies here.
    const others = preparedReplies(quiz.position).filter((m) => !moves.has(uciOf(m)))
    quiz.accepted = [...scoped, ...others]
  }
  return [...found.values()]
}

/** The repertoire move matching a played move, or null when it isn't prepared. */
export function quizAnswer(quiz: QuizPosition, lan: string): RNode | null {
  return quiz.accepted.find((move) => uciOf(move) === lan) ?? null
}

export type Random = () => number

export function shuffled<T>(items: readonly T[], random: Random = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * The opponent's move in a random line: the line's own while you are in it, and otherwise any that
 * leads to a position to `ask`. Null at the end of the line.
 */
export function lineReply(
  position: PNode, line: PracticeLine, movesFrom: (position: PNode) => RNode[], ask: (position: PNode) => boolean,
  random: Random = Math.random,
): RNode | null {
  const replies = movesFrom(position).filter((move) => ask(move.pos))
  return replies.find((move) => line.moves.includes(move)) ?? shuffled(replies, random)[0] ?? null
}

/** A round asks every given position once, in random order. A new round
 * doesn't open with the position that ended the previous one. */
export function quizRound(keys: readonly string[], random: Random = Math.random, after?: string): string[] {
  const order = shuffled(keys, random)
  if (after !== undefined && order.length > 1 && order[0] === after) {
    const j = 1 + Math.min(order.length - 2, Math.floor(random() * (order.length - 1)))
    ;[order[0], order[j]] = [order[j], order[0]]
  }
  return order
}

/** First-try results of a round. A position counts once, even after retries. */
export function quizTally(order: readonly string[], results: Readonly<Record<string, QuizResult>>) {
  const correct = order.filter((key) => results[key] === 'correct').length
  const missed = missedKeys(order, results).length
  return { correct, missed, left: order.length - correct - missed }
}

export function missedKeys(order: readonly string[], results: Readonly<Record<string, QuizResult>>): string[] {
  return order.filter((key) => results[key] === 'missed')
}
