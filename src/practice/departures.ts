import type { CheckedGame } from './gameCheck'

/** One of your turns at a position in your repertoire, in prep or not. */
export type YourTurn = CheckedGame & { result: { kind: 'own' | 'prepared' } }

export interface DepartureGroup {
  key: string
  /** The turns where you left prep. */
  games: YourTurn[]
  moves: { san: string; count: number }[]
  /** Your latest turns here, newest first. */
  encounters: YourTurn[]
}

export interface Counted<T> {
  value: T
  count: number
}

/** The different items, as each key first appears, with how many there are: most first. */
export function mostFirst<T>(items: readonly T[], keyOf: (item: T) => string): Counted<T>[] {
  const counts = new Map<string, Counted<T>>()
  for (const value of items) {
    const key = keyOf(value)
    const same = counts.get(key)
    if (same) same.count++
    else counts.set(key, { value, count: 1 })
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)
}
