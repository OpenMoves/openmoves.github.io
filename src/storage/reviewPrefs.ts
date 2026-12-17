// Small, optional view preferences. Games, books and review schedules remain
// in IndexedDB. Storage failures here must not block an in-tab review.
import type { Account } from '../practice/accountHistory'
import type { GameDates } from '../practice/gameSources'
import { fullWindow, reviewInterval, type ReviewWindow } from '../practice/reviewWindow'
import { writePreference } from './generation'
import { REVIEW_PREFIX as prefix } from './registry'

export function preference(key: string) {
  try {
    return localStorage.getItem(prefix + key)
  } catch {
    return null
  }
}

export function remember(key: string, value: string | null) {
  return writePreference(() => {
    if (value === null) localStorage.removeItem(prefix + key)
    else localStorage.setItem(prefix + key, value)
  })
}

export const windowKey = ({ provider, username }: Account) => 'dates.' + provider + '.' + username.toLowerCase().trim()

export function readWindow(account: Account, bounds: GameDates): ReviewWindow {
  const raw = preference(windowKey(account))
  if (raw) {
    try {
      const { dates, times } = JSON.parse(raw)
      if (!reviewInterval({ ...account, ...dates }, times, bounds).error) return { dates, times }
    } catch {
      // An old or malformed filter should not hide an account's games.
    }
  }
  return fullWindow(bounds)
}

export function rememberWindow(account: Account, bounds: GameDates, window: ReviewWindow) {
  const { dates, times } = window
  if (reviewInterval({ ...account, ...dates }, times, bounds).error) return
  const full = dates.from === bounds.from && dates.to === bounds.to && times.from === '00:00' && times.to === '23:59'
  remember(windowKey(account), full ? null : JSON.stringify(window))
}
