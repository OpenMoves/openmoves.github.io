import { moveCounts, type DepartureGroup } from './departures'
import type { CheckedGame, Encounter } from './gameCheck'

export const defaultEncounterLimit = 10

/** How many of the latest encounters of a position count: any whole number from 1. */
export function encounterLimit(value: number) {
  return Number.isSafeInteger(value) && value >= 1 ? value : defaultEncounterLimit
}

export interface RecentSummary {
  limit: number
  positions: number
  encounters: number
  groups: DepartureGroup[]
}

interface Visit extends Encounter {
  game: CheckedGame
  time: number
  order: number
}

function newestFirst(a: Visit, b: Visit) {
  return b.time - a.time || b.order - a.order || b.ply - a.ply
}

// Only materialize the board and move details for retained encounters. The
// original game's first departure may be in a completely different position.
function asGame({ game, position, ply }: Visit): CheckedGame {
  const { start, moves } = game.result
  const played = moves[ply]
  const prepared = position.moves.filter((move) => move.enabled && move.from)
  const kind = prepared.some((move) => move.san === played.san) ? 'prepared' : 'own'
  return { ...game, result: { start, moves, played, prepared, position, ply, kind } }
}

function groupFor(key: string, visits: Visit[]): DepartureGroup | null {
  const encounters = visits.map(asGame)
  const games = encounters.filter((game) => game.result.kind === 'own')
  if (!games.length) return null
  const counts = new Map<string, number>()
  for (const { result } of games) {
    if (result.kind !== 'own') continue
    const san = result.played.san
    counts.set(san, (counts.get(san) ?? 0) + 1)
  }
  return { key, games, moves: moveCounts(counts), encounters }
}

/** Both importers deduplicate before handing games to this accumulator.
 * Bound visits per position, independent of arrival order. */
export class RecentEncounters {
  private positions = new Map<string, { visits: Visit[]; group?: DepartureGroup | null }>()
  private encounters = 0
  private readonly limit: number

  constructor(limit = defaultEncounterLimit) {
    this.limit = encounterLimit(limit)
  }

  // Games arrive newest first, so of two at the same time, the first one counts as newer.
  add(game: CheckedGame, time: number) {
    const order = -game.number
    for (const { position, ply } of game.encounters ?? []) {
      this.encounters++
      const visits = this.positions.get(position.key)?.visits ?? []
      const visit = { game, time, order, position, ply }
      if (visits.length === this.limit && newestFirst(visit, visits[this.limit - 1]) >= 0) continue
      visits.push(visit)
      visits.sort(newestFirst)
      if (visits.length > this.limit) visits.pop()
      this.positions.set(position.key, { visits })
    }
  }

  summary(): RecentSummary {
    const groups: DepartureGroup[] = []
    for (const [key, entry] of this.positions) {
      // Older games often leave the retained visits unchanged. Reuse
      // these immutable groups rather than rebuilding every live snapshot.
      if (entry.group === undefined) entry.group = groupFor(key, entry.visits)
      if (entry.group) groups.push(entry.group)
    }
    groups.sort((a, b) => b.games.length - a.games.length)
    return { limit: this.limit, positions: this.positions.size, encounters: this.encounters, groups }
  }
}

