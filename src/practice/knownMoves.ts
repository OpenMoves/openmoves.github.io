// What your own games say about your moves: the ones you already know, and how often you meet each.

import type { Color } from '../pgn/types'
import type { Repertoire } from '../repertoire'
import type { Met } from './lines'
import { countedLine, type ReviewSource } from './reviewGames'

/** A move is known when you played it in at least 70% of your last 10 encounters with the position
 * that count, and at least twice. */
const LAST = 10
const SHARE = 0.7
const TIMES = 2

/** Your moves in each position, over all your repertoires of one colour. */
export type Prepared = Map<string, Set<string>>

export function preparedMoves(reps: Repertoire[], color: Color): Prepared {
  const prepared: Prepared = new Map()
  for (const { positions } of reps) {
    for (const { key, moves } of positions) {
      const yours = moves.filter((move) => move.color === color && move.from && move.enabled)
      if (yours.length) prepared.set(key, new Set([...prepared.get(key) ?? [], ...yours.map(({ san }) => san)]))
    }
  }
  return prepared
}

export interface Played {
  /** The cards (see cardKey) of the moves your games show you know. */
  known: Set<string>
  met: Met
}

/**
 * Looks through your games. In a position, a game where you played another prepared move, perhaps
 * of another repertoire, says nothing about whether you know this one.
 * Every saved game is looked at, whatever dates Review uses: only the latest ones count anyway.
 * Runs while you study, so it takes its time in short turns.
 */
export async function knownMoves(
  sources: ReviewSource[], prepared: Prepared, color: Color, signal: AbortSignal,
): Promise<Played> {
  const games = sources.flatMap((source) => {
    const always = { ...source, start: 0, end: Infinity }
    return source.games.map((game) => ({ game, source: always }))
  }).sort((a, b) => b.game.time - a.game.time)
  /** What you played in each position, latest first. */
  const played = new Map<string, string[]>()
  const seen = new Set<string>()
  let resumed = performance.now()
  for (const { game, source } of games) {
    if (performance.now() - resumed > 10) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      resumed = performance.now()
    }
    signal.throwIfAborted()
    const line = await countedLine(game, source, color, seen, signal)
    if (!line || typeof line === 'string') continue
    const first = line.positions[0].includes(` ${color} `) ? 0 : 1
    for (let ply = first; ply < line.moves.length; ply += 2) {
      const position = line.positions[ply]
      if (!prepared.has(position)) continue
      const san = line.moves[ply].slice(4)
      const list = played.get(position)
      if (list) list.push(san)
      else played.set(position, [san])
    }
  }
  const known = new Set<string>()
  const met = new Map<string, number>()
  for (const [position, list] of played) {
    met.set(position, list.length)
    for (const san of list) met.set(`${position}|${san}`, (met.get(`${position}|${san}`) ?? 0) + 1)
    const yours = prepared.get(position)!
    for (const san of yours) {
      const last = list.filter((move) => move === san || !yours.has(move)).slice(0, LAST)
      const times = last.filter((move) => move === san).length
      if (times >= TIMES && times >= SHARE * last.length) known.add(`${position}|${san}`)
    }
  }
  return { known, met }
}
