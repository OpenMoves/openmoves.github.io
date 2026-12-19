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
  /** A move recalled from a similar position. Cleared on the next attempt. */
  confusedWith?: string
}

export type Progress = Record<string, MoveCard>

/** Orders due cards: moves just shown or missed (stage zero), then by due date. */
export const byUrgency = (a: MoveCard, b: MoveCard) => Number(b.stage === 0) - Number(a.stage === 0) || a.due - b.due
/** Orders known cards: the lowest rung, then the one not asked for longest. */
export const weakestFirst = (a: MoveCard, b: MoveCard) => a.stage - b.stage || a.last - b.last

export interface ScheduleSettings {
  /** Intervening questions before retrying a miss or a guided move. */
  retryGap?: number
  shownGap?: number
  /** Affects only new intervals scheduled after a successful recall. */
  reviewPace?: 'frequent' | 'standard' | 'relaxed'
}

export const MAX_RETRY_GAP = 10

function validGap(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isInteger(value) && value >= 0 && value <= MAX_RETRY_GAP ? value : fallback
}

const HOUR = 3_600_000

/** Waiting time after a correct, due answer at each rung: 4 h, 1 d, 3 d, 1 w, 2 w, 1 mo, 3 mo, 6 mo. */
export const INTERVALS = [4, 24, 72, 168, 336, 720, 2160, 4320].map((h) => h * HOUR)
export const MAX_STAGE = INTERVALS.length

const wait = (stage: number, pace: ScheduleSettings['reviewPace']) =>
  INTERVALS[stage - 1] * (pace === 'frequent' ? 0.5 : pace === 'relaxed' ? 2 : 1)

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

export function answer(
  card: MoveCard | undefined,
  outcome: Outcome,
  now: number,
  confusedWith?: string,
  settings: ScheduleSettings = {},
): MoveCard {
  if (outcome === 'wrong') {
    const missed = { stage: 0, due: now, right: card?.right ?? 0, wrong: (card?.wrong ?? 0) + 1, last: now }
    return confusedWith ? { ...missed, confusedWith } : missed
  }
  if (!card && outcome === 'learned') return { stage: 0, due: now, right: 0, wrong: 0, last: now }
  if (card && card.due > now) return { ...card, right: card.right + 1, last: now } // early: no promotion
  const stage = Math.min((card?.stage ?? 0) + 1, MAX_STAGE)
  return {
    stage,
    due: now + wait(stage, settings.reviewPace),
    right: (card?.right ?? 0) + 1,
    wrong: card?.wrong ?? 0,
    last: now,
  }
}

/** A move your games show you know starts at the one-month rung, as if you had recalled it before.
 * Moves marked together come back over some three to five weeks, not all on one day. */
const KNOWN_STAGE = 6

function knownCard({ card, at, reviewPace }: Answer): MoveCard {
  let spread = 0
  for (let i = 0; i < card.length; i++) spread = (spread * 31 + card.charCodeAt(i)) % 101
  return { stage: KNOWN_STAGE, due: at + Math.round(wait(KNOWN_STAGE, reviewPace) * (0.8 + spread * 0.004)), right: 0, wrong: 0, last: at }
}

/** Learned from your games, and not asked since. No answer leaves a card like that. */
export const fromGames = (card: MoveCard | undefined) => !!card && card.stage > 0 && !card.right && !card.wrong

/**
 * One answer given in a tab, kept until it is saved. Saving applies it to the progress stored
 * at that moment, which may include answers saved by another tab since this one read it.
 */
export interface Answer {
  card: string
  /** `known`: a new move, learned from your games. `forget`: new again, unless it was asked since. */
  outcome: Outcome | 'known' | 'forget'
  /** When it was given (ms since 1970). */
  at: number
  confusedWith?: string
  reviewPace?: ScheduleSettings['reviewPace']
}

/**
 * Applies answers given in one tab, oldest first, to the progress stored now. Answers given
 * at or before `resetAt` were cleared by a reset in another tab and are dropped. When another
 * tab answered a move later than an answer given here, its schedule stays and this answer is
 * only counted: every answer counts, and the latest one decides when the move comes back.
 */
export function applyAnswers(
  stored: Progress,
  answers: readonly Answer[],
  resetAt = 0,
): { progress: Progress; dropped: number } {
  const progress = { ...stored }
  let dropped = 0
  for (const a of answers) {
    if (a.at <= resetAt) {
      dropped++
      continue
    }
    const card = progress[a.card]
    if (a.outcome === 'known') progress[a.card] = card ?? knownCard(a)
    else if (a.outcome === 'forget') {
      if (fromGames(card)) delete progress[a.card]
    } else progress[a.card] = card && card.last > a.at
      ? { ...card, right: card.right + (a.outcome === 'right' ? 1 : 0), wrong: card.wrong + (a.outcome === 'wrong' ? 1 : 0) }
      : answer(card, a.outcome, a.at, a.confusedWith, { reviewPace: a.reviewPace })
  }
  return { progress, dropped }
}

export type MoveStatus = 'new' | 'due' | 'learned'

export function moveStatus(card: MoveCard | undefined, now: number): MoveStatus {
  return !card ? 'new' : card.due <= now ? 'due' : 'learned'
}

export interface Attempt {
  item: Exercise
  outcome: Outcome
}

function questionGaps(settings: ScheduleSettings) {
  return { wrong: validGap(settings.retryGap, 2), learned: validGap(settings.shownGap, 3), right: 3 }
}

/** Extra questions inserted by a paired review must respect retries too.
 * A known, correctly recalled move can still be used for an early comparison. */
export function questionsBeforeRetry(
  item: Exercise,
  recent: readonly Attempt[],
  deckSize: number,
  settings: ScheduleSettings,
): number {
  const gap = recent.findIndex((a) => a.item.key === item.key)
  if (gap < 0 || recent[gap].outcome === 'right') return 0
  const required = questionGaps(settings)[recent[gap].outcome]
  return Math.max(0, Math.min(required, deckSize - 1) - gap)
}

/**
 * Pick a single decision. `recent` is newest first. By default leave two questions
 * after a miss and three after a demonstration. Shorten the gap for small decks.
 * A clean recall is already spaced by the card's due date.
 */
export function pickNext(
  deck: Exercise[],
  progress: Progress,
  now: number,
  recent: Attempt[] = [],
  extra = false,
  settings: ScheduleSettings = {},
): Exercise | null {
  let review: Exercise | null = null
  let fresh: Exercise | null = null
  let waiting: Exercise | null = null
  let waitingGap = -1
  let weakest: Exercise | null = null
  const previous = recent[0]?.item
  const gaps = questionGaps(settings)
  // Avoid cycling through the same few known moves when spacing a longer retry.
  const avoidCount = Math.min(Math.max(gaps.wrong, gaps.learned, gaps.right), deck.length - 1)
  const avoid = new Set(recent.slice(0, avoidCount).map((a) => a.item.key))

  for (const item of deck) {
    const card = progress[item.key]
    if (card && card.due > now) {
      if (avoid.has(item.key)) continue
      if (!weakest || weakestFirst(card, progress[weakest.key]) < 0) weakest = item
      continue
    }

    const gap = recent.findIndex((a) => a.item.key === item.key)
    if (gap >= 0 && gap < gaps[recent[gap].outcome]) {
      if (gap > waitingGap) {
        waiting = item
        waitingGap = gap
      }
      continue
    }

    if (card) {
      // Re-test recent misses as soon as the gap is up. Otherwise respect the due date.
      if (!review || byUrgency(card, progress[review.key]) < 0) review = item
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
