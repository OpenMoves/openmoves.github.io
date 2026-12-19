import { utcDay, type GameDates } from './gameSources'
import type { AccountHistory } from './accountHistory'

const day = 86_400_000
/** The ranges to choose from, each ending with the last game. 0: the whole history. */
const ranges = [{ days: 0, label: 'All' }, { days: 365, label: '1 year' }, { days: 90, label: '90 days' }, { days: 30, label: '30 days' }]

/** The last `days` days of a history, or all of it. */
export function lastDays(days: number, { from, to }: GameDates): GameDates {
  const first = utcDay(Date.parse(to) - (days - 1) * day)
  return { from: days && first > from ? first : from, to }
}

/** The ranges shorter than this history, and all of it. */
export const rangesWithin = (bounds: GameDates) => ranges.filter(({ days }) => !days || lastDays(days, bounds).from > bounds.from)

/** The range these dates are. Undefined: two dates of your own. */
export function rangeOf({ from, to }: GameDates, bounds: GameDates) {
  return to === bounds.to ? ranges.find(({ days }) => lastDays(days, bounds).from === from)?.days : undefined
}

// Saved histories are sorted. Live batches can arrive in either order and
// a late finish can be older than the existing cache.
export function historyBounds(history: AccountHistory): GameDates | null {
  const { games } = history
  if (!games.length) return null
  let from = games[0].time
  let to = from
  for (const { time } of games) {
    from = Math.min(from, time)
    to = Math.max(to, time)
  }
  return { from: utcDay(from), to: utcDay(to) }
}
