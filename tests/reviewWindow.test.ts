import { afterEach, expect, it, vi } from 'vitest'
import { historyBounds, lastDays } from '../src/practice/reviewWindow'
import { readWindow, remember, rememberWindow, windowKey } from '../src/storage/reviewPrefs'

const account = { provider: 'lichess', username: 'Bird' } as const
const dates = { from: '2024-02-29', to: '2024-02-29' }
const bounds = { from: '2024-02-01', to: '2024-03-01' }

afterEach(() => vi.unstubAllGlobals())

it('keeps the dates of each account, and expands the whole history after updates', () => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  })
  rememberWindow(account, bounds, dates)
  expect(readWindow({ ...account, username: ' BIRD ' }, bounds)).toEqual(dates)
  expect(readWindow({ ...account, username: 'SomeoneElse' }, bounds)).toEqual(bounds)
  expect(readWindow({ ...account, provider: 'chesscom' }, bounds)).toEqual(bounds)
  expect(readWindow(account, { ...bounds, to: '2024-02-27' }).to).toBe('2024-02-27')
  // Dates saved when hours could be chosen too.
  remember(windowKey(account), JSON.stringify({ dates, times: { from: '12:00', to: '12:00' } }))
  expect(readWindow(account, bounds)).toEqual(dates)
  rememberWindow(account, bounds, lastDays(0, bounds))
  const extended = { ...bounds, to: '2024-03-28' }
  expect(readWindow(account, extended)).toEqual(extended)
})

it('does not invent dates for empty accounts', () => {
  expect(historyBounds({ account, games: [], savedAt: 0, complete: true })).toBeNull()
})
