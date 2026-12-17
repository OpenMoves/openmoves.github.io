import type { CheckedGame } from './gameCheck'

export interface DepartureGroup {
  key: string
  games: CheckedGame[]
  moves: { san: string; count: number }[]
  /** Recent mode includes both prepared moves and departures, newest first. */
  encounters?: CheckedGame[]
}

export function moveCounts(counts: Map<string, number>) {
  return [...counts].map(([san, count]) => ({ san, count })).sort((a, b) => b.count - a.count)
}

/** The checker resolves transpositions and picks one result per game. Each
 * checked row contributes once to its position and once to a move there. */
export function rankedDepartures(checked: CheckedGame[]): DepartureGroup[] {
  const groups = new Map<string, { games: CheckedGame[]; counts: Map<string, number> }>()
  const seen = new Set<number>()
  for (const game of checked) {
    const { result } = game
    if (result.kind !== 'own' || seen.has(game.number)) continue
    seen.add(game.number)
    const key = result.position.key
    let group = groups.get(key)
    if (!group) {
      group = { games: [], counts: new Map() }
      groups.set(key, group)
    }
    group.games.push(game)
    const { san } = result.played
    group.counts.set(san, (group.counts.get(san) ?? 0) + 1)
  }
  // Stable sorts preserve game order for ties in both rankings.
  return [...groups]
    .map(([key, { games, counts }]) => ({
      key,
      games,
      moves: moveCounts(counts),
    }))
    .sort((a, b) => b.games.length - a.games.length)
}
