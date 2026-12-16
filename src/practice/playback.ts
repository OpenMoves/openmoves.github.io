import type { Exercise } from './deck'
import { positionBefore } from './lines'

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.5, 2]

export function playbackSpeed(saved?: number): number {
  return saved != null && PLAYBACK_SPEEDS.includes(saved) ? saved : 1
}

/** Pause before the first move and after the final animation. Run long
 * replays a bit faster until the last two half-moves. */
export function playbackDelay(played: number, target: number, speed: number): number {
  if (played === 0 || played === target) return 260 / speed
  if (target - played <= 2) return 440 / speed
  return Math.max(280, Math.min(420, 4000 / target)) / speed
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

/** Reviews ask for just the scheduled move. To introduce a new move,
 * first require every earlier move of our own in this exact variation. */
export function planTurns(item: Exercise, firstTime: boolean, replayFrom: number | null): Turn[] {
  if (!firstTime) {
    return [{ ...item, playback: replayFrom == null ? null : { kind: 'replay', ply: replayFrom } }]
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
