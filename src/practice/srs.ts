// Spaced repetition for opening moves.
//
// Every move you are asked to play (a position plus your move there) has a card. A move
// you recall when it is due climbs one rung of a ladder of waiting times; a move you get
// wrong, or need a hint for, goes back to the bottom and is asked again soon (Leitner boxes).
// Cards are keyed by position, so progress carries over between move orders, between
// depth settings, and to a new version of the same file.

import type { PNode, RNode } from '../repertoire'
import type { Exercise } from './deck'

export interface MoveCard {
  /** Rung on the ladder: 0 = just learned or just missed (asked again soon), 1… = recalled. */
  stage: number
  /** When to ask again (ms since 1970). */
  due: number
  /** Times played right and wrong. */
  right: number
  wrong: number
  /** Last time it came up (ms since 1970). */
  last: number
}

export type Progress = Record<string, MoveCard>

const HOUR = 3_600_000

/** Waiting time after a correct, due answer at each rung: 4 h, 1 d, 3 d, 1 w, 2 w, 1 mo, 3 mo, 6 mo. */
export const INTERVALS = [4, 24, 72, 168, 336, 720, 2160, 4320].map((h) => h * HOUR)
export const MAX_STAGE = INTERVALS.length

/** A card's key: the position (without move counters) and your move there. */
export function cardKey(from: PNode, move: RNode): string {
  return `${from.key}|${move.san}`
}

/**
 * `learned`: a new move, shown before you played it.
 * `right`: played from memory, first try, no hint.
 * `wrong`: a wrong move, or a hint was needed.
 */
export type Outcome = 'learned' | 'right' | 'wrong'

export function answer(card: MoveCard | undefined, outcome: Outcome, now: number): MoveCard {
  if (outcome === 'wrong') {
    return { stage: 0, due: now, right: card?.right ?? 0, wrong: (card?.wrong ?? 0) + 1, last: now }
  }
  if (!card) {
    // Shown first: ask again soon. Known without being shown: straight to the first rung.
    return outcome === 'learned'
      ? { stage: 0, due: now, right: 0, wrong: 0, last: now }
      : { stage: 1, due: now + INTERVALS[0], right: 1, wrong: 0, last: now }
  }
  if (card.due > now) return { ...card, right: card.right + 1, last: now } // early: no promotion
  const stage = Math.min(card.stage + 1, MAX_STAGE)
  return { stage, due: now + INTERVALS[stage - 1], right: card.right + 1, wrong: card.wrong, last: now }
}

export type MoveStatus = 'new' | 'due' | 'learned'

export function moveStatus(card: MoveCard | undefined, now: number): MoveStatus {
  return !card ? 'new' : card.due <= now ? 'due' : 'learned'
}

export interface Attempt {
  item: Exercise
  outcome: Outcome
}

/**
 * Pick a single decision. `recent` is newest first. Leave two intervening questions
 * after a miss and three after a demonstration. Shorten that gap for small decks.
 * A clean recall is already spaced by the card's due date.
 */
export function pickNext(
  deck: Exercise[],
  progress: Progress,
  now: number,
  recent: Attempt[] = [],
  extra = false,
): Exercise | null {
  let review: Exercise | null = null
  let fresh: Exercise | null = null
  let waiting: Exercise | null = null
  let waitingGap = -1
  let weakest: Exercise | null = null
  const previous = recent[0]?.item
  const avoid = new Set(recent.slice(0, Math.min(3, deck.length - 1)).map((a) => a.item.key))

  for (const item of deck) {
    const card = progress[item.key]
    if (card && card.due > now) {
      if (avoid.has(item.key)) continue
      const best = weakest && progress[weakest.key]
      if (!best || card.stage < best.stage || (card.stage === best.stage && card.last < best.last)) weakest = item
      continue
    }

    const gap = recent.findIndex((a) => a.item.key === item.key)
    if (gap >= 0 && gap < (recent[gap].outcome === 'wrong' ? 2 : 3)) {
      if (gap > waitingGap) {
        waiting = item
        waitingGap = gap
      }
      continue
    }

    if (card) {
      // Re-test recent misses as soon as the gap is up. Otherwise respect the due date.
      const best = review && progress[review.key]
      const samePriority = best && (card.stage === 0) === (best.stage === 0)
      if (!best || (samePriority ? card.due < best.due : card.stage === 0)) review = item
    } else if (!item.prerequisite || progress[item.prerequisite]) {
      // The deck is shallowest first. At the same depth, vary the reply we face.
      if (!fresh || (fresh.ply === item.ply && fresh.branch === previous?.branch && item.branch !== previous.branch)) {
        fresh = item
      }
    }
  }

  if (review || fresh) return review ?? fresh
  // Near the end of a session, mix in weak known moves so the last difficult
  // question still tests recall. Early correct answers don't advance their dates.
  if (waiting) return weakest ?? waiting
  return extra ? weakest : null
}

/** Older backups contain line counts. The next practice save replaces them with move due dates. */
export type PracticeSummary =
  { savedAt: number; moves: (number | null)[] } | { savedAt: number; lines: [number, 0 | 1][] }

export function summarize(deck: Exercise[], progress: Progress, now: number) {
  return { savedAt: now, moves: deck.map(({ key }) => progress[key]?.due ?? null) }
}

export function countMoves(summary: PracticeSummary, now: number) {
  const dates = 'moves' in summary ? summary.moves : summary.lines.map(([due, unseen]) => (unseen ? null : due))
  const out = { total: dates.length, due: 0, fresh: 0, learned: 0, nextDue: Infinity }
  for (const due of dates) {
    if (due == null) out.fresh++
    else if (due <= now) out.due++
    else {
      out.learned++
      if (due < out.nextDue) out.nextDue = due
    }
  }
  return out
}
