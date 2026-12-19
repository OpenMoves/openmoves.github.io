import { expect, it } from 'vitest'
import { dateInterval, validateQuery, type GameQuery } from '../src/practice/gameSources'
import { lastDays, rangeOf, rangesWithin } from '../src/practice/reviewWindow'

const today = '2024-04-01'
const bounds = { from: '2023-12-31', to: '2024-03-01' }
const query: GameQuery = { ...bounds, provider: 'lichess', username: 'Robin' }

it('counts the last days up to the last game, across a leap day, and never before the first game', () => {
  expect(lastDays(0, bounds)).toEqual(bounds)
  expect(lastDays(30, bounds)).toEqual({ from: '2024-02-01', to: '2024-03-01' })
  expect(lastDays(365, bounds)).toEqual(bounds)
  expect(rangesWithin(bounds).map(({ days }) => days)).toEqual([0, 30])
  expect(rangesWithin({ from: today, to: today }).map(({ days }) => days)).toEqual([0])
})

it('tells a range from two dates of your own, so that only a range follows new games', () => {
  for (const days of [0, 30]) expect(rangeOf(lastDays(days, bounds), bounds)).toBe(days)
  expect(rangeOf({ from: '2024-02-02', to: bounds.to }, bounds)).toBeUndefined()
  expect(rangeOf({ ...bounds, to: '2024-02-29' }, bounds)).toBeUndefined()
})

it.each(['lichess', 'chesscom'] as const)('imports both whole days of a %s range, even the same one', (provider) => {
  expect(validateQuery({ ...query, provider, from: '2024-02-29', to: '2024-02-29' })).toMatchObject({
    start: Date.parse('2024-02-29T00:00:00Z'),
    end: Date.parse('2024-03-01T00:00:00Z'),
  })
})

it.each([
  { from: '', to: today },
  { from: today, to: '' },
  { from: '2023-02-29', to: today },
  { from: today, to: '2024-03-31' },
  { from: today, to: '2024-04-02' },
  { from: '2023-12-30', to: bounds.to },
  { from: bounds.from, to: '2024-03-02' },
])('rejects invalid or out-of-history dates from $from to $to', (dates) => {
  expect(dateInterval(dates, bounds, today)).toHaveProperty('error')
})
