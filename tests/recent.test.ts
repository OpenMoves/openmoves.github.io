import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { buildRepertoire } from '../src/repertoire'
import { checkGames, filterGames } from '../src/practice/gameCheck'
import { defaultEncounterLimit, recentPgn } from '../src/practice/recent'

const book = '1.e4 e5 2.Nf3 (2.Nc3) Nc6 3.Bb5 *'
function pgn(moves: string, date: string, tags = '') {
  return `[White "Robin"]\n[Black "Pat"]\n[Date "${date}"]\n${tags}\n${moves} *`
}

async function rows(entries: string[], repertoire = book, side: Color = 'w') {
  const rep = buildRepertoire(parsePgn(repertoire).games)
  const games = await checkGames(entries.join('\n\n'), rep, side, undefined, true)
  return filterGames(games, side, side === 'w' ? 'Robin' : 'Pat', true)
}

function dated(moves: string[]) {
  return moves.map((moves, i) => pgn(moves, '2024.01.' + String(i + 1).padStart(2, '0')))
}

it.each([0, 1, 2, 3, 4, 5, 6])('retains a departure followed by %i clean encounters exactly while in the last five', async (clean) => {
  const { checked } = await rows(dated(['1.d4', ...Array(clean).fill('1.e4')]))
  const { summary } = recentPgn(checked, undefined, 5)
  expect(summary?.positions).toBe(1)
  expect(summary?.encounters).toBe(1 + clean)
  expect(summary?.groups).toHaveLength(clean < 5 ? 1 : 0)
  if (clean < 5) {
    expect(summary?.groups[0].games).toHaveLength(1)
    expect(summary?.groups[0].encounters).toHaveLength(clean + 1)
  }
})

it('retains an old rare decision through unrelated games and counts every prepared alternative', async () => {
  const { checked } = await rows(dated([
    '1.e4 e5 2.Bc4', '1.e4 e5 2.Nc3', ...Array(7).fill('1.e4 c5'), '1.e4 e5 2.Nf3', '1.e4 e5',
  ]))
  const summary = recentPgn(checked).summary!
  expect(summary.groups).toHaveLength(1)
  expect(summary.groups[0].encounters?.map((g) => [g.date, g.result.kind])).toEqual([
    ['2024-01-10', 'prepared'], ['2024-01-02', 'prepared'], ['2024-01-01', 'own'],
  ])
  expect(summary.groups[0].moves).toEqual([{ san: 'Bc4', count: 1 }])
  expect(summary.encounters).toBe(14)
})

it('uses every eligible own turn across transpositions, including a departure later erased by rejoining', async () => {
  const { checked } = await rows(dated([
    '1.d4 d5 2.Nf3 Nf6 3.e3', '1.Nf3 d5 2.d4 Nf6 3.g3', '1.d4 d5 2.Nf3 Nf6 3.c4',
  ]), '1.Nf3 d5 2.d4 Nf6 3.c4 *')
  expect(checked[2].result.kind).toBe('covered')
  const { groups } = recentPgn(checked).summary!
  expect(groups).toHaveLength(2)
  expect(groups.find((g) => g.moves[0].san === 'd4')?.games).toHaveLength(2)
  const transposed = groups.find((g) => g.moves[0].san === 'g3')!
  expect(transposed.encounters?.map((g) => g.result.kind)).toEqual(['prepared', 'own', 'own'])
  expect(transposed.moves).toEqual([{ san: 'g3', count: 1 }, { san: 'e3', count: 1 }])
  const narrow = recentPgn(checked, undefined, 2).summary!.groups.find(g => g.key === transposed.key)!
  expect(narrow.encounters?.map(g => g.result.kind)).toEqual(['prepared', 'own'])
  expect(narrow.moves).toEqual([{ san: 'g3', count: 1 }])
})

it('counts repeated visits in ply order, including after a departure and return within the same game', async () => {
  const { checked } = await rows(dated(['1.Nf3 Nf6 2.Ng1 Ng8 3.e4']))
  const group = recentPgn(checked).summary!.groups[0]
  expect(group.encounters).toMatchObject([
    { number: 1, result: { kind: 'prepared', ply: 4 } },
    { number: 1, result: { kind: 'own', ply: 0 } },
  ])
})

it('does not count an opponent move, line ending or unplayed turn as an encounter', async () => {
  const { checked } = await rows(dated(['1.e4', '1.d4 d5', '1.e4 c5', '1.e4 e5 2.Bc4 Bc5', '1.e4 e5 2.Nf3 Nc6']),
    '1.e4 e5 2.Nf3 *', 'b')
  const summary = recentPgn(checked).summary!
  expect(summary).toMatchObject({ positions: 1, encounters: 3 })
  expect(summary.groups[0].games.map((g) => g.number)).toEqual([3])
})

it('sorts by UTC dates and clocks before truncation, deduplicates IDs and ignores malformed games', async () => {
  const entries = ['d4', 'c4', 'e4', 'e4', 'e4', 'e4'].map((move, i) =>
    pgn('1.' + move, '2011.12.31',
      `[Site "https://lichess.org/1234567${i}"]\n[UTCDate "2024.02.29"]\n[UTCTime "12:03:0${i}"]`))
  const { checked, skipped } = await rows([entries[5], entries[1], entries[2], entries[3], entries[5], entries[4], entries[0],
    pgn('1.e4 Qz9', '2024.03.01')])
  expect(skipped).toHaveLength(2)
  const { summary, tied } = recentPgn(checked, undefined, 5)
  expect(tied).toBe(false)
  expect(summary?.groups[0].encounters?.map((g) => g.number)).toEqual([1, 6, 4, 3, 2])
  expect(summary?.groups[0].games[0].date).toBe('2024-02-29 12:03:01')
})

it('requires a file order for mixed missing dates and never invents a date', async () => {
  const { checked } = await rows([pgn('1.d4', '2023.02.29'), ...dated(Array(5).fill('1.e4'))])
  expect(recentPgn(checked)).toMatchObject({ missing: true, summary: null })
  expect(recentPgn(checked, 'oldest', 5).summary?.groups).toEqual([])
  expect(recentPgn(checked, 'newest', 5).summary?.groups[0].games[0].date).toBe('Date unknown')
})

it('uses selectable file order only within tied dates when timestamps are incomplete', async () => {
  const { checked } = await rows([pgn('1.d4', '2023.01.01'), pgn('1.e4', '2024.01.01'),
    ...Array(4).fill(pgn('1.e4', '2023.01.01', '[UTCTime "02:00:00"]'))])
  expect(recentPgn(checked, undefined, 5)).toMatchObject({ tied: true, missing: false, summary: { groups: [] } })
  const group = recentPgn(checked, 'newest', 5).summary!.groups[0]
  expect(group.encounters?.map((g) => g.number)).toEqual([2, 1, 3, 4, 5])
})

it.each([1, 2, 3, 5, 8, 20])('drops a departure precisely after %i newer prepared visits', async limit => {
  const { checked } = await rows(dated(['1.d4', ...Array(limit).fill('1.e4')]))
  const before = recentPgn(checked.slice(0, limit), undefined, limit).summary!
  expect(before.groups[0].encounters).toHaveLength(limit)
  expect(before.groups[0].games.map(g => g.number)).toEqual([1])
  expect(recentPgn(checked, undefined, limit).summary!.groups).toEqual([])
})

it('re-ranks each position on its own window, including the moves and dates of retained departures', async () => {
  const { checked } = await rows(dated([
    '1.d4', '1.c4', '1.d4', '1.e4 e5 2.Bc4', '1.e4 e5 2.d4', '1.e4 c5', '1.Nf3',
  ]))
  const compare = (limit?: number) => recentPgn(checked, undefined, limit).summary!
  expect(compare(defaultEncounterLimit)).toEqual(compare())
  const narrow = compare(3)
  expect(narrow.groups.map(g => [g.games.length, g.encounters!.length])).toEqual([[2, 2], [1, 3]])
  expect(narrow.groups[0].encounters!.map(g => g.number)).toEqual([5, 4])
  expect(narrow.groups[1].moves).toEqual([{ san: 'Nf3', count: 1 }])
  expect(narrow.groups[1].games[0].date).toBe('2024-01-07')
  const wide = compare(10)
  expect(wide.groups.map(g => [g.games.length, g.encounters!.length])).toEqual([[4, 7], [2, 2]])
  expect(wide.groups[0].moves[0]).toEqual({ san: 'd4', count: 2 })
  expect(recentPgn([], 'oldest', 1).summary).toMatchObject({ positions: 0, encounters: 0, groups: [] })
})

it('takes any whole number from 1, uses the default for invalid limits and counts repeated visits in a single game', async () => {
  const { checked } = await rows(dated(['1.Nf3 Nf6 2.Ng1 Ng8 3.e4']))
  expect(recentPgn(checked, undefined, 1).summary!.groups).toEqual([])
  expect(recentPgn(checked, undefined, 2).summary!.groups[0].encounters).toHaveLength(2)
  for (const limit of [21, 1000]) expect(recentPgn(checked, undefined, limit).summary!.limit).toBe(limit)
  for (const limit of [0, -1, 2.5, NaN, Infinity])
    expect(recentPgn(checked, undefined, limit).summary!.limit).toBe(defaultEncounterLimit)
  expect(defaultEncounterLimit).toBe(10)
})
