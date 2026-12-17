import { afterEach, expect, it, vi } from 'vitest'
import { fullWindow, historyBounds, reviewInterval } from '../src/practice/reviewWindow'
import { readWindow, rememberWindow } from '../src/storage/reviewPrefs'

const account = { provider: 'lichess', username: 'Bird' } as const
const dates = { from: '2024-02-29', to: '2024-02-29' }
const query = { ...account, ...dates }
const times = { from: '12:00', to: '12:00' }
const bounds = { from: '2024-02-01', to: '2024-03-01' }

afterEach(() => vi.unstubAllGlobals())

it('uses both full UTC minutes, including leap day, with an exclusive upper bound', () => {
  const midday = Date.parse('2024-02-29T12:00:00Z')
  expect(reviewInterval(query, times, dates)).toMatchObject({ start: midday, end: midday + 60_000, error: '' })
  expect(reviewInterval(query, fullWindow(dates).times, dates)).toMatchObject({
    start: Date.parse('2024-02-29T00:00:00Z'), end: Date.parse('2024-03-01T00:00:00Z'), error: '',
  })
  expect(reviewInterval(query, { from: '00:00', to: '24:00' }, dates).error).toBeTruthy()
  expect(reviewInterval(query, { from: '12:01', to: '12:00' }, dates).error).toBeTruthy()
  expect(reviewInterval({ ...query, from: '2024-02-30' }, times, bounds).error).toBeTruthy()
  expect(reviewInterval({ ...query, to: '2024-03-02' }, times, bounds).error).toBeTruthy()
})

it('keeps filters specific to each account and expands a full window after updates', () => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  })
  const range = { dates, times }
  rememberWindow(account, bounds, range)
  expect(readWindow({ ...account, username: ' BIRD ' }, bounds)).toEqual(range)
  expect(readWindow({ ...account, username: 'SomeoneElse' }, bounds)).toEqual(fullWindow(bounds))
  expect(readWindow({ ...account, provider: 'chesscom' }, bounds)).toEqual(fullWindow(bounds))
  expect(readWindow(account, { ...bounds, to: '2024-02-27' }).dates.to).toBe('2024-02-27')
  rememberWindow(account, bounds, fullWindow(bounds))
  const extended = { ...bounds, to: '2024-03-28' }
  expect(readWindow(account, extended)).toEqual(fullWindow(extended))
})

it('does not invent dates for empty accounts', () => {
  expect(historyBounds({ account, games: [], partial: '', savedAt: 0 })).toBeNull()
})
