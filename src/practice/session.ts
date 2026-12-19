// A review or extra round has a fixed budget. Learning covers the selected
// unseen moves and their retries. Only card progress is persisted.
import { pathTo, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { plural, timeAgo } from '../ui/format'
import type { Exercise } from './deck'
import { practiceLine } from './lines'
import { pairedReview, type ReviewPick } from './pairedReview'
import { countMoves, MAX_RETRY_GAP, moveStatus, pickNext, summarize, type Attempt, type Progress } from './srs'

export interface Session {
  mode: 'review' | 'learn' | 'extra' | 'target'
  items: Exercise[]
  /** A single unscored position from a game. Any prepared answer counts. */
  replies?: Exercise[]
}

/** Use the actual source path of each reply, even outside the current depth
 * or chapter selection. The player's game never becomes part of the deck. */
export function positionSession(prepared: RNode[]): Session {
  const replies = prepared.map((move): Exercise => {
    const moves = pathTo(move)
    const chapter = move.chapters[0]
    const line = practiceLine(moves[0].parent!.pos, moves, move.color, chapter, null)
    return {
      move,
      line,
      chapter,
      ply: moves.length - 1,
      position: move.parent!.pos,
      key: line.cards.at(-1)!,
      branch: -1,
      prerequisite: null,
      opponentForks: new Map(),
    }
  })
  return { mode: 'target', items: [replies[0]], replies }
}

const REVIEW_SIZE = 10

/** Moves due now, most urgent first: moves just shown or missed (stage zero), then by due date. */
function dueMoves(deck: Exercise[], progress: Progress, now: number): Exercise[] {
  return deck
    .filter((item) => {
      const card = progress[item.key]
      return !!card && card.due <= now
    })
    .sort((a, b) => {
      const x = progress[a.key]
      const y = progress[b.key]
      return Number(y.stage === 0) - Number(x.stage === 0) || x.due - y.due
    })
}

/** Offer due and new material separately. Use the scheduler's priority for a
 * backlog and the deck's prerequisite-first order for new moves. */
export function sessionChoices(deck: Exercise[], progress: Progress, now: number) {
  const due = dueMoves(deck, progress, now)
  const fresh = deck.filter((item) => !progress[item.key])

  const choices: { session: Session; label: string }[] = []
  if (due.length) {
    const items = due.slice(0, REVIEW_SIZE)
    choices.push({
      session: { mode: 'review', items },
      label: 'Review ' + (items.length < due.length ? items.length + ' of ' : '') + plural(due.length, 'move'),
    })
  }
  if (fresh.length) {
    choices.push({ session: { mode: 'learn', items: fresh }, label: 'Learn ' + plural(fresh.length, 'new move') })
  }
  if (!choices.length && deck.length) {
    const items = [...deck]
      .sort((a, b) => {
        const x = progress[a.key]
        const y = progress[b.key]
        return x.stage - y.stage || x.last - y.last
      })
      .slice(0, REVIEW_SIZE)
    choices.push({ session: { mode: 'extra', items }, label: 'Extra review · ' + plural(items.length, 'move') })
  }
  return choices
}

/**
 * The next round of a review that has run out: moves due now that this review hasn't asked yet,
 * as many as a new review takes. A move missed here stays due for a later review instead of
 * coming back again and again, and new moves never join a review.
 */
export function moreReview(deck: Exercise[], progress: Progress, now: number, asked: ReadonlySet<string>): Exercise[] {
  return dueMoves(deck.filter((item) => !asked.has(item.key)), progress, now).slice(0, REVIEW_SIZE)
}

/** The status shown on the repertoire's page when a review has nothing left to ask. */
export function reviewFinished(session: Session, history: Attempt[], deck: Exercise[], progress: Progress, now: number): string {
  if (sessionProgress(session, history).completed < session.items.length) return 'No more reviews in this selection.'
  const { due, nextDue } = countMoves(summarize(deck, progress, now), now)
  if (due) return `Review finished. ${plural(due, 'missed move')} ${due === 1 ? 'is' : 'are'} due again.`
  return Number.isFinite(nextDue) ? `Review finished. Next review ${timeAgo(nextDue)}.` : 'Review finished.'
}

/** Which of the session's moves are left, and which come back once more. */
export function sessionProgress(session: Session, history: Attempt[]) {
  const remaining = new Set(session.items.map((item) => item.key))
  const retries = new Set<string>()
  for (const { item, outcome } of history) {
    if (remaining.delete(item.key)) {
      if (session.mode === 'learn' && outcome !== 'right') retries.add(item.key)
    } else retries.delete(item.key)
  }
  return { remaining, retries, completed: session.items.length - remaining.size }
}

/** The cards that are new or due, and those a session still has `remaining`. */
export function stillToAsk(deck: Exercise[], progress: Progress, now: number, remaining: Iterable<string> = []): Set<string> {
  const cards = new Set(remaining)
  for (const { key } of deck) if (moveStatus(progress[key], now) !== 'learned') cards.add(key)
  return cards
}

/** One pass for reviews and targeted practice. In learning, a demonstration or
 * miss gets at most one spaced recall. Further misses remain due for later. */
export function nextInSession(
  session: Session,
  deck: Exercise[],
  progress: Progress,
  history: Attempt[],
  previous: ReviewPick | null,
  settings: PracticeSettings,
  now: number,
): ReviewPick {
  if (session.replies) return { item: history.length ? null : session.items[0] }
  const { remaining, retries } = sessionProgress(session, history)
  const eligible = (item: Exercise) => remaining.has(item.key) || retries.has(item.key)
  const available = deck.filter(eligible)
  // Longer drills still only need the latest gap's worth of attempts for
  // spacing. Avoid scanning the full history for each unseen move.
  const recent = history.slice(0, MAX_RETRY_GAP)
  const next = pickNext(available, progress, now, recent, session.mode === 'extra', settings)
  // A targeted question may be early or have unseen prerequisites. A filter
  // change can also leave an eligible card without its original route.
  const target = next ?? available[0]
  if (!target) return { item: null }
  if (settings.comparePositions === false) return { item: target }

  // A comparison can explain a mistake without silently scheduling a second
  // question outside the batch. Preserve normal pairs within the batch.
  const pick = pairedReview(
    deck,
    progress,
    target,
    previous,
    Math.random() < 0.5,
    settings.compareSquares,
    recent,
    settings,
  )
  if (pick.item && !eligible(pick.item)) {
    return pick.pending?.second === target ? { item: target, compareWith: pick.item } : { item: target }
  }
  if (pick.pending && !eligible(pick.pending.second)) {
    return { item: target, compareWith: pick.pending.second }
  }
  return pick
}
