import { gameRange, utcDay, type GameDates, type GameQuery } from './gameSources'
import type { AccountHistory } from './accountHistory'

export interface ReviewWindow {
  dates: GameDates
  times: GameDates
}

export function fullWindow(bounds: GameDates): ReviewWindow {
  return { dates: bounds, times: { from: '00:00', to: '23:59' } }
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

export function reviewInterval(query: GameQuery, times: GameDates, bounds: GameDates) {
  const range = gameRange(query, bounds)
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  const start = Date.parse(query.from + 'T' + times.from + ':00Z')
  const end = Date.parse(query.to + 'T' + times.to + ':00Z') + 60_000
  const error = range.error || (!clock.test(times.from) || !clock.test(times.to)
    ? 'Choose a start and end time.'
    : !(start < end) ? 'The start must be at or before the end.' : '')
  return { range, error, start, end }
}
