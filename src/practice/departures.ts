import type { CheckedGame } from './gameCheck'

export interface DepartureGroup {
  key: string
  games: CheckedGame[]
  moves: { san: string; count: number }[]
  /** Your latest turns here, in prep or not, newest first. */
  encounters: CheckedGame[]
}

export function moveCounts(counts: Map<string, number>) {
  return [...counts].map(([san, count]) => ({ san, count })).sort((a, b) => b.count - a.count)
}
