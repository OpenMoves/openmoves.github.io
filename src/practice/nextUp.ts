// What Learn asks next. There are no rounds: the moves due come first, then new ones in the chosen
// order, and a missed move comes back until it is right. Only card progress is saved.

import { pathTo, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { follows, type Exercise } from './deck'
import { practiceLine } from './lines'
import { pairedReview, type ReviewPick } from './pairedReview'
import { MAX_RETRY_GAP, moveStatus, pickNext, type Attempt, type Progress } from './srs'

/** Every prepared reply to one position from a game, each with its actual source path, even outside
 * the current depth or chapter selection. The player's game never becomes part of the deck. */
export function positionReplies(prepared: RNode[]): Exercise[] {
  return prepared.map((move) => {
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
}

/** The cards that are new or due. */
export function stillToAsk(deck: Exercise[], progress: Progress, now: number): Set<string> {
  return new Set(deck.flatMap(({ key }) => (moveStatus(progress[key], now) === 'learned' ? [] : [key])))
}

/** Where Learn is on this visit. */
export interface Place {
  /** Every answer so far, newest first. */
  history: Attempt[]
  pick: ReviewPick
  /** The card of the last new move asked. Its line is learned to the end before anything else. */
  learning?: string
}

/** The line being learned, unless new moves come move by move. */
export const learningLine = (deck: Exercise[], { learning }: Pick<Place, 'learning'>, { learnOrder }: PracticeSettings) =>
  learnOrder === 'moves' ? undefined : deck.find(({ key }) => key === learning)?.line

/** The line's new moves are shown to its end. Then it is asked from memory, in order, until each was right. */
function nextInLine(deck: Exercise[], progress: Progress, place: Place, settings: PracticeSettings, now: number) {
  const line = learningLine(deck, place, settings)
  if (!line) return
  const own = deck.filter((item) => item.line === line).sort((a, b) => a.ply - b.ply)
  const left = own.filter(({ key }) => progress[key]?.stage === 0 && progress[key].due <= now)
  const last = own.find(({ key }) => key === place.history[0]?.item.key)
  return own.find(({ key }) => !progress[key]) ?? left.find(({ ply }) => last && ply > last.ply) ?? left[0]
}

/** The next move, on its own. */
export function nextMove(deck: Exercise[], progress: Progress, place: Place, settings: PracticeSettings, now: number): Exercise | null {
  return nextInLine(deck, progress, place, settings, now) ??
    pickNext(deck, progress, now, place.history.slice(0, MAX_RETRY_GAP), settings)
}

/** The next question: that move, or with it a similar position it was mixed up with. */
export function nextPick(
  deck: Exercise[], progress: Progress, place: Place, settings: PracticeSettings, now: number, otherFirst = Math.random() < 0.5,
): ReviewPick {
  const next = nextMove(deck, progress, place, settings, now)
  if (!next || settings.comparePositions === false) return { item: next }
  const { pending } = place.pick
  // A line isn't interrupted by a comparison, so one that is waiting comes before it.
  const line = settings.learnOrder !== 'moves' && !progress[next.key]
  const item = line && pending && deck.includes(pending.second) ? pending.second : next
  if (!pending && (item === nextInLine(deck, progress, place, settings, now) || follows(item, place.history[0]?.item ?? null))) return { item }

  // A comparison can explain a mistake without asking a move that isn't due.
  const asked = (other: Exercise) => moveStatus(progress[other.key], now) !== 'learned'
  const pick = pairedReview(
    deck, progress, item, place.pick, otherFirst, settings.compareSquares, place.history.slice(0, MAX_RETRY_GAP), settings,
  )
  if (pick.item && !asked(pick.item)) return pick.pending?.second === item ? { item, compareWith: pick.item } : { item }
  if (pick.pending && !asked(pick.pending.second)) return { item, compareWith: pick.pending.second }
  return pick
}
