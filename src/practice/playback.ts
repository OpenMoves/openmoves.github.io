import { uciOf } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { follows, replayStart, type Exercise } from './deck'
import { positionBefore } from './lines'

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.5, 2]

export function playbackSpeed(saved?: number): number {
  return saved != null && PLAYBACK_SPEEDS.includes(saved) ? saved : 1
}

export type ReplayScope = 'full' | 'last' | 'two' | 'play' | 'skip'

export const PAUSES = [170, 340, 700, 1100]
export const ADVANCE_DELAYS = [500, 1000, 2000, 3000, 5000]

/** Automatic timing waits for Next on text notes. A chosen duration always wins. */
export function nextDelay(saved: number | undefined, correct: boolean, explanation = ''): number | null {
  if (saved != null && ADVANCE_DELAYS.includes(saved)) return saved
  if (/\p{L}/u.test(explanation)) return null
  return correct ? 800 : 1350
}

export function revealAfterMiss(mode: PracticeSettings['revealMove'], isNew: boolean, attempts: number) {
  if (mode === 'manual') return false
  if (mode === 'first') return true
  return attempts >= 2 || (isNew && mode !== 'second')
}

/** Start just before the opponent chose the variation. Our own alternatives
 * don't count. If we can keep playing from the last answer, avoid a jump. */
export function reviewStart(next: Exercise, solved: Exercise | null, scope: ReplayScope = 'two'): number | null {
  if (scope === 'skip' || scope === 'play') return null
  const from = replayStart(next, solved)
  if (from !== 0 || scope === 'full') return from
  let remaining = scope === 'last' ? 1 : 2
  for (let ply = next.ply - 1; ply >= 0; ply -= 2) {
    if (next.opponentForks.has(positionBefore(next.line, ply)) && --remaining === 0) return ply
  }
  return 0
}

/** Zero-based move indices where the opponent changed replies. On a fork's
 * first appearance compare with the main playable reply in the file. */
export function deviationPlies(item: Exercise, previousReplies: ReadonlyMap<string, string>): Set<number> {
  const changed = new Set<number>()
  for (let ply = 0; ply < item.ply; ply++) {
    const position = positionBefore(item.line, ply)
    const primary = item.opponentForks.get(position)
    if (!primary) continue
    const expected = previousReplies.get(position.key) ?? uciOf(primary)
    if (uciOf(item.line.moves[ply]) !== expected) changed.add(ply)
  }
  return changed
}

/** Each delay covers the 220ms animation. Slow down near the target and
 * pause on changed replies, including a reply immediately before our turn. */
export function playbackDelay(
  played: number,
  target: number,
  speed: number,
  start = 0,
  deviation = false,
  pauseMs = 340,
): number {
  if (played === start) return 260 / speed
  const pause = deviation ? (PAUSES.includes(pauseMs) ? pauseMs : 340) : 0
  if (played === target) return (260 + pause) / speed
  if (target - played <= 2) return (440 + pause) / speed
  return (Math.max(260, Math.min(360, 3400 / (target - start))) + pause) / speed
}

/** Number of half-moves already on the board. A reply plays just the
 * opponent's move, while a replay can run through both sides' moves. */
interface Playback {
  kind: 'reply' | 'replay'
  ply: number
}

interface Turn extends Pick<Exercise, 'key' | 'position' | 'move' | 'ply'> {
  playback: Playback | null
}

/** Freeze the route for this question. Edits apply from the next position so
 * changing a preference never jumps past a move the player is solving.
 * `solved`: the question before. When this one goes straight on from it, only the reply is played. */
export function planTurns(
  item: Exercise,
  firstTime: boolean,
  replayFrom: number | null,
  settings: Pick<PracticeSettings, 'newMoveStart' | 'replayScope'> = {},
  solved: Exercise | null = null,
): Turn[] {
  if (follows(item, solved)) return [{ ...item, playback: { kind: 'reply', ply: item.ply - 1 } }]
  const mode = firstTime ? (settings.newMoveStart ?? 'play') : settings.replayScope
  if (mode !== 'play') {
    const from = mode === 'skip' || item.ply === 0 ? null : firstTime ? 0 : replayFrom
    return [{ ...item, playback: from == null ? null : { kind: 'replay', ply: from } }]
  }

  const turns: Turn[] = []
  const { line } = item
  for (const [i, ply] of line.mine.entries()) {
    if (ply > item.ply) break
    turns.push({
      key: line.cards[i],
      position: positionBefore(line, ply),
      move: line.moves[ply],
      ply,
      playback: ply === 0 ? null : { kind: 'reply', ply: ply - 1 },
    })
  }
  return turns
}
