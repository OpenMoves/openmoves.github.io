import { expect, it } from 'vitest'
import { gameRange, validateQuery, type GameQuery } from '../src/practice/gameSources'

const today = '2024-04-01'
const bounds = { from: '2023-12-31', to: '2024-03-01' }
const query: GameQuery = { ...bounds, provider: 'lichess', username: 'Robin' }

function rangeFor(dates: GameQuery, limits = bounds) {
  const { track, error } = gameRange(dates, limits, today)
  if (!track) throw new Error(error)
  return track
}

it.each(['lichess', 'chesscom'] as const)('uses the entire %s history, moving just one endpoint at a time', (provider) => {
  const all = { ...query, provider }
  const range = rangeFor(all)
  expect(range).toMatchObject({ from: 0, to: 61, max: 61 })
  expect(range.at('from', -1)).toEqual(all)
  expect(range.at('to', 62)).toEqual(all)
  const jan = range.at('from', 1)
  expect(jan).toEqual({ ...all, from: '2024-01-01' })
  const leap = rangeFor(jan).at('to', 60)
  expect(leap).toEqual({ ...jan, to: '2024-02-29' })
  expect(rangeFor(leap).at('from', 59.6)).toEqual({ ...leap, from: '2024-02-29' })
  expect(validateQuery(leap)).toMatchObject({
    start: Date.parse('2024-01-01T00:00:00Z'),
    end: Date.parse('2024-03-01T00:00:00Z'),
  })
})

it('recalculates offsets after edits, clamps crossing handles and can expand either side of a single day', () => {
  const track = rangeFor({ ...query, from: '2024-02-28', to: '2024-02-29' })
  expect(track).toMatchObject({ from: 59, to: 60, max: 61 })
  expect(track.at('to', -1)).toMatchObject({ from: '2024-02-28', to: '2024-02-28' })
  const leap = track.at('from', 99)
  expect(leap).toMatchObject({ from: '2024-02-29', to: '2024-02-29' })
  expect(rangeFor(leap).at('from', 0)).toEqual({ ...leap, from: bounds.from })
  expect(rangeFor(leap).at('to', 61)).toEqual({ ...leap, to: bounds.to })
})

it('can import a player’s entire one-day history', () => {
  const single = { ...query, from: '2024-02-29', to: '2024-02-29' }
  const track = rangeFor(single, single)
  expect(track).toMatchObject({ from: 0, to: 0, max: 0 })
  expect(track.at('from', 50)).toEqual(single)
  expect(track.at('to', -50)).toEqual(single)
  expect(validateQuery(single)).toMatchObject({
    start: Date.parse('2024-02-29T00:00:00Z'),
    end: Date.parse('2024-03-01T00:00:00Z'),
  })
})

it('does not invent a scale when manual dates are needed', () => {
  expect(gameRange(query, undefined, today)).toEqual({ error: '', track: null })
  expect(gameRange({ ...query, from: '' }, undefined, today).error).toBeTruthy()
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
  const result = gameRange({ ...query, ...dates }, bounds, today)
  expect(result.track).toBeNull()
  expect(result.error).toBeTruthy()
})
