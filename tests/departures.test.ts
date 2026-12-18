import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { DepartureGroup } from '../src/practice/departures'
import { checkGames, filterGames } from '../src/practice/gameCheck'
import { recentPgn } from '../src/practice/recent'
import { buildRepertoire } from '../src/repertoire'

/** My deviations in undated games, in file order (oldest first), counting every encounter. */
async function deviations(book: string, games: string[], side: 'w' | 'b' = 'w') {
  const rep = buildRepertoire(parsePgn(book).games)
  const rows = await checkGames(games.map((moves) => moves + ' *').join('\n\n'), rep, side, undefined, true)
  const { checked, skipped } = filterGames(rows, side, '', true)
  expect(skipped).toEqual([])
  expect(checked).toHaveLength(games.length)
  return recentPgn(checked, 'oldest', games.length).summary!.groups
}

function gameNumbers(groups: DepartureGroup[]) {
  return groups.map((group) => group.games.map((game) => game.number))
}

it('ranks positions by deviations, newest game first, with stable ties', async () => {
  const groups = await deviations('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 *', [
    '1.e4 e5 2.Bc4',
    '1.e4 e5 2.Nf3 Nc6 3.d4',
    '1.d4',
    '1.e4 e5 2.Nf3 Nc6 3.Bc4',
    '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6',
    '1.e4 e5 2.d4',
    '1.Nf3',
    '1.Nf3 d5',
  ])
  expect(gameNumbers(groups)).toEqual([[8, 7, 3], [6, 1], [4, 2], [5]])
  expect(groups.map((group) => group.encounters.length)).toEqual([8, 5, 3, 1])
  expect(groups[0].moves).toEqual([{ san: 'Nf3', count: 2 }, { san: 'd4', count: 1 }])
  expect(groups[1].moves).toEqual([{ san: 'd4', count: 1 }, { san: 'Bc4', count: 1 }])
  expect(groups[3].moves).toEqual([{ san: 'Bxc6', count: 1 }])
})

it('counts only your own turns, for the repertoire side', async () => {
  const rows = [
    '1.d4 d5 2.e4', '1.c4', '1.Nf3', '1.d4', '1.c4 e5', '1.c4 c5', '1.Nf3 d5', '1.b3',
    '1.e4 c5 2.Nf3', '1.e4 c5 2.d4', // opponent
    '1.e4 e5 2.Nf3', '1.e4 e5 2.Nf3 Nc6', // line end
    '1.e4', '1.e4', // covered
  ]
  const white = await deviations('1.e4 e5 *', rows)
  expect(gameNumbers(white)).toEqual([[8, 7, 6, 5, 4, 3, 2, 1]])
  expect(white[0].encounters).toHaveLength(14)
  expect(white[0].moves).toEqual([
    { san: 'c4', count: 3 }, { san: 'Nf3', count: 2 }, { san: 'd4', count: 2 }, { san: 'b3', count: 1 },
  ])
  const black = await deviations('1.e4 e5 *', rows, 'b')
  expect(gameNumbers(black)).toEqual([[10, 9]])
  expect(black[0].encounters.map((game) => game.number)).toEqual([12, 11, 10, 9])
  expect(black[0].moves).toEqual([{ san: 'c5', count: 2 }])
})

it('finds nothing in covered games, opponent replies and line endings', async () => {
  expect(await deviations('1.Nf3 d5 2.d4 Nf6 *', ['1.Nf3 d5', '1.Nf3 e5', '1.Nf3 d5 2.d4 Nf6 3.c4'])).toEqual([])
})

it('groups transpositions but separates the same move played in similar positions', async () => {
  const rows = [
    '1.Nf3 d5 2.d4 Nf6 3.e3',
    '1.d4 d5 2.Nf3 Nf6 3.e3',
    '1.Nf3 d5 2.d4 e6 3.e3',
    '1.Nf3 d5 2.d4 Nf6 3.g3',
  ]
  const groups = await deviations('1.Nf3 d5 2.d4 Nf6 (2...e6 3.c4) 3.c4 *', rows)
  // The second game also left prep at once, with 1.d4.
  expect(gameNumbers(groups)).toEqual([[4, 2, 1], [2], [3]])
  expect(groups[0].moves).toEqual([{ san: 'e3', count: 2 }, { san: 'g3', count: 1 }])
  expect(groups[1].moves).toEqual([{ san: 'd4', count: 1 }])
  expect(groups[2].moves).toEqual([{ san: 'e3', count: 1 }])
})

it.each([
  ['4k3/8/8/8/8/8/8/4K2R', 'K -', 'Rh2'],
  ['4k3/8/8/3pP3/8/8/8/4K3', '- d6', 'e6'],
])('respects castling and en passant rights, ignoring move counters, for %s', async (board, rights, san) => {
  const setup = (flags: string, n = 1) => `[FEN "${board} w ${flags} 0 ${n}"]\n${n}.`
  const book = `${setup(rights)}Kd2 *\n\n${setup('- -')}Kd2 *`
  const rows = [setup(rights) + san, setup('- -') + san, setup(rights, 8) + san]
  expect(gameNumbers(await deviations(book, rows))).toEqual([[3, 1], [2]])
})

it('distinguishes promotions to the same square within one position', async () => {
  const fen = '[FEN "4k3/P7/8/8/8/8/8/4K3 w - - 0 1"]\n1.'
  const rows = ['a8=Q+', 'a8=R+', 'a8=Q+'].map((move) => fen + move)
  const groups = await deviations(fen + 'a8=N *', rows)
  expect(gameNumbers(groups)).toEqual([[3, 2, 1]])
  expect(groups[0].moves).toEqual([{ san: 'a8=Q+', count: 2 }, { san: 'a8=R+', count: 1 }])
})
