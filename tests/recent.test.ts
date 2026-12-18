import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { buildRepertoire } from '../src/repertoire'
import { defaultEncounterLimit, RecentEncounters } from '../src/practice/recent'
import { checkGame, reviewPgn } from './pgn'

const book = '1.e4 e5 2.Nf3 (2.Nc3) Nc6 3.Bb5 *'
function pgn(moves: string, date: string, tags = '') {
  return `[White "Robin"]\n[Black "Pat"]\n[Date "${date}"]\n${tags}\n${moves} *`
}

const repertoire = (text: string) => buildRepertoire(parsePgn(text).games)

/** The last few encounters of a PGN's games. A game's number is its place among the checked games. */
async function recent(entries: string[], limit?: number, rep = book, side: Color = 'w') {
  const player = side === 'w' ? 'Robin' : 'Pat'
  return (await reviewPgn(entries.join('\n\n'), repertoire(rep), side, player, true, limit)).recent!
}

function dated(moves: string[]) {
  return moves.map((moves, i) => pgn(moves, '2024.01.' + String(i + 1).padStart(2, '0')))
}

it.each([0, 1, 2, 3, 4, 5, 6])('retains a departure followed by %i clean encounters exactly while in the last five', async (clean) => {
  const summary = await recent(dated(['1.d4', ...Array(clean).fill('1.e4')]), 5)
  expect(summary.positions).toBe(1)
  expect(summary.encounters).toBe(1 + clean)
  expect(summary.groups).toHaveLength(clean < 5 ? 1 : 0)
  if (clean < 5) {
    expect(summary.groups[0].games).toHaveLength(1)
    expect(summary.groups[0].encounters).toHaveLength(clean + 1)
  }
})

it('retains an old rare decision through unrelated games and counts every prepared alternative', async () => {
  const summary = await recent(dated([
    '1.e4 e5 2.Bc4', '1.e4 e5 2.Nc3', ...Array(7).fill('1.e4 c5'), '1.e4 e5 2.Nf3', '1.e4 e5',
  ]))
  expect(summary.groups).toHaveLength(1)
  expect(summary.groups[0].encounters?.map((g) => [g.date, g.result.kind])).toEqual([
    ['2024-01-10', 'prepared'], ['2024-01-02', 'prepared'], ['2024-01-01', 'own'],
  ])
  expect(summary.groups[0].moves).toEqual([{ san: 'Bc4', count: 1 }])
  expect(summary.encounters).toBe(14)
})

it('uses every eligible own turn across transpositions, including a departure later erased by rejoining', async () => {
  const rep = '1.Nf3 d5 2.d4 Nf6 3.c4 *'
  const entries = dated(['1.d4 d5 2.Nf3 Nf6 3.e3', '1.Nf3 d5 2.d4 Nf6 3.g3', '1.d4 d5 2.Nf3 Nf6 3.c4'])
  expect((await checkGame(entries[2], repertoire(rep), 'w')).kind).toBe('covered')
  const { groups } = await recent(entries, undefined, rep)
  expect(groups).toHaveLength(2)
  expect(groups.find((g) => g.moves[0].san === 'd4')?.games).toHaveLength(2)
  const transposed = groups.find((g) => g.moves[0].san === 'g3')!
  expect(transposed.encounters?.map((g) => g.result.kind)).toEqual(['prepared', 'own', 'own'])
  expect(transposed.moves).toEqual([{ san: 'g3', count: 1 }, { san: 'e3', count: 1 }])
  const narrow = (await recent(entries, 2, rep)).groups.find(g => g.key === transposed.key)!
  expect(narrow.encounters?.map(g => g.result.kind)).toEqual(['prepared', 'own'])
  expect(narrow.moves).toEqual([{ san: 'g3', count: 1 }])
})

it('counts repeated visits in ply order, including after a departure and return within the same game', async () => {
  const group = (await recent(dated(['1.Nf3 Nf6 2.Ng1 Ng8 3.e4']))).groups[0]
  expect(group.encounters).toMatchObject([
    { number: 1, result: { kind: 'prepared', ply: 4 } },
    { number: 1, result: { kind: 'own', ply: 0 } },
  ])
})

it('does not count an opponent move, line ending or unplayed turn as an encounter', async () => {
  const summary = await recent(dated(['1.e4', '1.d4 d5', '1.e4 c5', '1.e4 e5 2.Bc4 Bc5', '1.e4 e5 2.Nf3 Nc6']),
    undefined, '1.e4 e5 2.Nf3 *', 'b')
  expect(summary).toMatchObject({ positions: 1, encounters: 3 })
  expect(summary.groups[0].games.map((g) => g.number)).toEqual([3])
})

it('sorts by UTC dates and clocks before truncation, deduplicates IDs and ignores malformed games', async () => {
  const entries = ['d4', 'c4', 'e4', 'e4', 'e4', 'e4'].map((move, i) =>
    pgn('1.' + move, '2011.12.31',
      `[Site "https://lichess.org/1234567${i}"]\n[UTCDate "2024.02.29"]\n[UTCTime "12:03:0${i}"]`))
  const text = [entries[5], entries[1], entries[2], entries[3], entries[5], entries[4], entries[0],
    pgn('1.e4 Qz9', '2024.03.01')].join('\n\n')
  const { recent, skipped } = await reviewPgn(text, repertoire(book), 'w', 'Robin', true, 5)
  expect(skipped).toEqual({ 'Duplicate games': 1, 'Invalid game or moves': 1 })
  expect(recent?.groups[0].encounters?.map((g) => g.number)).toEqual([1, 5, 4, 3, 2])
  expect(recent?.groups[0].games[0].date).toBe('2024-02-29 12:03:01')
})

it('counts undated games as older than every dated game and never invents a date', async () => {
  const entries = [...dated(Array(5).fill('1.e4')), pgn('1.d4', '2023.02.29')]
  expect((await recent(entries, 5)).groups).toEqual([])
  expect((await recent(entries, 6)).groups[0].games[0].date).toBe('Date unknown')
})

it('orders games on the same day without a time by their place in the file', async () => {
  const entries = [pgn('1.d4', '2024.01.01'), ...Array(4).fill(pgn('1.e4', '2024.01.01')),
    pgn('1.e4', '2023.12.31', '[UTCTime "23:59:59"]')]
  expect((await recent(entries, 5)).groups[0].encounters?.map((g) => g.number)).toEqual([5, 4, 3, 2, 1])
  expect((await recent(entries, 4)).groups).toEqual([])
})

it.each([1, 2, 3, 5, 8, 20])('drops a departure precisely after %i newer prepared visits', async limit => {
  const entries = dated(['1.d4', ...Array(limit).fill('1.e4')])
  const before = await recent(entries.slice(0, limit), limit)
  expect(before.groups[0].encounters).toHaveLength(limit)
  expect(before.groups[0].games.map(g => g.number)).toEqual([1])
  expect((await recent(entries, limit)).groups).toEqual([])
})

it('re-ranks each position on its own window, including the moves and dates of retained departures', async () => {
  const entries = dated(['1.d4', '1.c4', '1.d4', '1.e4 e5 2.Bc4', '1.e4 e5 2.d4', '1.e4 c5', '1.Nf3'])
  expect(await recent(entries, defaultEncounterLimit)).toEqual(await recent(entries))
  const narrow = await recent(entries, 3)
  expect(narrow.groups.map(g => [g.games.length, g.encounters!.length])).toEqual([[2, 2], [1, 3]])
  expect(narrow.groups[0].encounters!.map(g => g.number)).toEqual([5, 4])
  expect(narrow.groups[1].moves).toEqual([{ san: 'Nf3', count: 1 }])
  expect(narrow.groups[1].games[0].date).toBe('2024-01-07')
  const wide = await recent(entries, 10)
  expect(wide.groups.map(g => [g.games.length, g.encounters!.length])).toEqual([[4, 7], [2, 2]])
  expect(wide.groups[0].moves[0]).toEqual({ san: 'd4', count: 2 })
  expect(new RecentEncounters(1).summary()).toMatchObject({ positions: 0, encounters: 0, groups: [] })
})

it('takes any whole number from 1, uses the default for invalid limits and counts repeated visits in a single game', async () => {
  const entries = dated(['1.Nf3 Nf6 2.Ng1 Ng8 3.e4'])
  expect((await recent(entries, 1)).groups).toEqual([])
  expect((await recent(entries, 2)).groups[0].encounters).toHaveLength(2)
  for (const limit of [21, 1000]) expect((await recent(entries, limit)).limit).toBe(limit)
  for (const limit of [0, -1, 2.5, NaN, Infinity]) expect((await recent(entries, limit)).limit).toBe(defaultEncounterLimit)
  expect(defaultEncounterLimit).toBe(10)
})
