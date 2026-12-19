// Small, optional view preferences. Games, books and review schedules remain
// in IndexedDB. Storage failures here must not block an in-tab review.
import type { Account } from '../practice/accountHistory'
import { dateInterval, usernameKey, type GameDates } from '../practice/gameSources'
import { lastDays, rangeOf } from '../practice/reviewWindow'
import { readLocal, writeLocal } from './generation'
import { REVIEW_PREFIX as prefix } from './registry'

export const preference = (key: string) => readLocal(prefix + key)
export const remember = (key: string, value: string | null) => writeLocal(prefix + key, value)

export const windowKey = ({ provider, username }: Account) => 'dates.' + provider + '.' + usernameKey(username)

/** The dates that count of an account's games. */
export function readWindow(account: Account, bounds: GameDates): GameDates {
  const raw = preference(windowKey(account))
  if (raw) {
    try {
      const { dates } = JSON.parse(raw)
      if (!('error' in dateInterval(dates, bounds))) return { from: dates.from, to: dates.to }
    } catch {
      // An old or malformed filter should not hide an account's games.
    }
  }
  return lastDays(0, bounds)
}

export function rememberWindow(account: Account, bounds: GameDates, dates: GameDates) {
  if ('error' in dateInterval(dates, bounds)) return
  remember(windowKey(account), rangeOf(dates, bounds) === 0 ? null : JSON.stringify({ dates }))
}
