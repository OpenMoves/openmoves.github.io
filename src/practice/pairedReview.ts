import { uciOf } from '../repertoire'
import { changedSquares, comparisonKind, comparisonLimit, findConfusion } from './confusion'
import type { Exercise } from './deck'
import { questionsBeforeRetry, type Attempt, type Progress, type ScheduleSettings } from './srs'

/** The schedule still picks when a missed move is due. Insert its lookalike
 * around that retry, with at most one regular question between them. */
export interface ReviewPick {
  item: Exercise | null
  pending?: { first: Exercise; second: Exercise }
  compareWith?: Exercise
}

export function isPaired(pick: ReviewPick): boolean {
  return !!pick.compareWith || pick.pending?.first === pick.item
}

/** A chapter filter rebuilds the deck. Keep the live question, including any
 * hints or misses, only if its route through the current move still matches. */
export function keepReviewPick(deck: Exercise[], pick: ReviewPick): ReviewPick | null {
  const find = (item?: Exercise | null) => item && deck.find((p) => p.key === item.key)
  const item = find(pick.item)
  if (!item || !pick.item) return null
  const before = pick.item
  if (item.ply !== before.ply || item.line.start !== before.line.start) return null
  for (let i = 0; i <= item.ply; i++) {
    if (item.line.moves[i] !== before.line.moves[i]) return null
  }
  const first = find(pick.pending?.first)
  const second = find(pick.pending?.second)
  return {
    item,
    pending: first && second ? { first, second } : undefined,
    compareWith: find(pick.compareWith) ?? undefined,
  }
}

export function withinComparisonLimit(
  a: Exercise,
  b: Exercise,
  maxSquares?: number,
  compareMoveOrders = false,
): boolean {
  const distance = changedSquares(a, b).length
  if (!distance || distance > comparisonLimit(maxSquares)) return false
  const kind = comparisonKind(a, b)
  return kind === 'choice' || (compareMoveOrders && kind === 'order')
}

export function pairedReview(
  deck: Exercise[],
  progress: Progress,
  next: Exercise | null,
  previous: ReviewPick | null,
  otherFirst: boolean,
  maxSquares?: number,
  recent: readonly Attempt[] = [],
  settings: ScheduleSettings & { compareMoveOrders?: boolean } = {},
): ReviewPick {
  const pair = previous?.pending
  if (
    pair &&
    deck.includes(pair.first) &&
    deck.includes(pair.second) &&
    withinComparisonLimit(pair.first, pair.second, maxSquares, settings.compareMoveOrders)
  ) {
    const wait = questionsBeforeRetry(pair.second, recent, deck.length, settings)
    // The scheduler may already have picked the second move. Never queue it twice.
    if (
      wait <= 1 &&
      previous.item === pair.first &&
      next &&
      next !== pair.first &&
      next !== pair.second &&
      !progress[next.key]?.confusedWith
    )
      return { item: next, pending: pair }
    if (!wait || next === pair.second) return { item: pair.second, compareWith: pair.first }
  }

  if (!next || !progress[next.key]) return { item: next }
  const key = progress[next.key].confusedWith
  // If the scheduler found the familiar board first, use that review rather
  // than making the player repeat it straight after the missed position.
  const other = key ? deck.find((p) => p.key === key) : deck.find((p) => progress[p.key]?.confusedWith === next.key)
  if (!other) return { item: next }
  // The current question and at most one unrelated question can fill the gap.
  // Otherwise let the regular scheduler bring the missed move back later.
  const wait = questionsBeforeRetry(other, recent, deck.length, settings)
  if (wait > 2) return { item: next }
  // A new import can add an alternative or change the paths to either position.
  const move = uciOf(other.move)
  if (!move || !findConfusion([other], progress, next, move, maxSquares, settings.compareMoveOrders))
    return { item: next }

  // Respect manual selection on entry. In a tiny deck, avoid immediately
  // repeating the question we just finished.
  const swap = !wait && previous?.item && (previous.item === next || (key && previous.item !== other && otherFirst))
  const first = swap ? other : next
  const second = swap ? next : other
  return { item: first, pending: { first, second } }
}
