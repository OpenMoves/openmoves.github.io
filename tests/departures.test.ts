import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { rankedDepartures } from '../src/practice/departures'
import { checkGames, filterGames } from '../src/practice/gameCheck'
import { buildRepertoire } from '../src/repertoire'

async function checkedRows(book: string, games: string[], side: 'w' | 'b' = 'w') {
  const rep = buildRepertoire(parsePgn(book).games)
  const rows = await checkGames(games.map((moves) => moves + ' *').join('\n\n'), rep, side)
  const { checked, skipped } = filterGames(rows, side, '', true)
  expect(skipped).toEqual([])
  expect(checked).toHaveLength(games.length)
  return checked
}

function gameNumbers(groups: ReturnType<typeof rankedDepartures>) {
  return groups.map((group) => group.games.map((game) => game.number))
}

it('ranks positions by distinct game count, including singletons and stable ties', async () => {
  const rows = await checkedRows('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 *', [
    '1.e4 e5 2.Bc4',
    '1.e4 e5 2.Nf3 Nc6 3.d4',
    '1.d4',
    '1.e4 e5 2.Nf3 Nc6 3.Bc4',
    '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6',
    '1.e4 e5 2.d4',
    '1.Nf3',
    '1.Nf3 d5',
  ])
  const groups = rankedDepartures([...rows, { ...rows[0] }, rows[0], rows[7]])
  expect(gameNumbers(groups)).toEqual([[3, 7, 8], [1, 6], [2, 4], [5]])
  expect(groups[0].moves).toEqual([{ san: 'Nf3', count: 2 }, { san: 'd4', count: 1 }])
  expect(groups[1].moves).toEqual([{ san: 'Bc4', count: 1 }, { san: 'd4', count: 1 }])
  expect(groups[3].moves).toEqual([{ san: 'Bxc6', count: 1 }])
})

it('includes only own first departures for the repertoire side', async () => {
  const rows = [
    '1.d4 d5 2.e4', '1.c4', '1.Nf3', '1.d4', '1.c4 e5', '1.c4 c5', '1.Nf3 d5', '1.b3',
    '1.e4 c5 2.Nf3', '1.e4 c5 2.d4', // opponent
    '1.e4 e5 2.Nf3', '1.e4 e5 2.Nf3 Nc6', // line end
    '1.e4', '1.e4', // covered
  ]
  const white = rankedDepartures(await checkedRows('1.e4 e5 *', rows))
  expect(gameNumbers(white)).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]])
  expect(white[0].moves).toEqual([
    { san: 'c4', count: 3 }, { san: 'd4', count: 2 }, { san: 'Nf3', count: 2 }, { san: 'b3', count: 1 },
  ])
  const black = rankedDepartures(await checkedRows('1.e4 e5 *', rows, 'b'))
  expect(gameNumbers(black)).toEqual([[9, 10]])
  expect(black[0].moves).toEqual([{ san: 'c5', count: 2 }])
})

it('returns an empty ranking for covered games, transpositions, opponent replies, and line endings', async () => {
  expect(rankedDepartures([])).toEqual([])
  const rows = await checkedRows('1.Nf3 d5 2.d4 Nf6 *', [
    '1.Nf3 d5', '1.d4 d5 2.Nf3 Nf6', '1.Nf3 e5', '1.Nf3 d5 2.d4 Nf6 3.c4',
  ])
  expect(rankedDepartures(rows)).toEqual([])
})

it('groups transpositions but separates the same move played in similar positions', async () => {
  const rows = [
    '1.Nf3 d5 2.d4 Nf6 3.e3',
    '1.d4 d5 2.Nf3 Nf6 3.e3',
    '1.Nf3 d5 2.d4 e6 3.e3',
    '1.Nf3 d5 2.d4 Nf6 3.g3',
  ]
  const groups = rankedDepartures(await checkedRows('1.Nf3 d5 2.d4 Nf6 (2...e6 3.c4) 3.c4 *', rows))
  expect(gameNumbers(groups)).toEqual([[1, 2, 4], [3]])
  expect(groups[0].moves).toEqual([{ san: 'e3', count: 2 }, { san: 'g3', count: 1 }])
  expect(groups[1].moves).toEqual([{ san: 'e3', count: 1 }])
})

it.each([
  ['4k3/8/8/8/8/8/8/4K2R', 'K -', 'Rh2'],
  ['4k3/8/8/3pP3/8/8/8/4K3', '- d6', 'e6'],
])('respects castling and en passant rights, ignoring move counters, for %s', async (board, rights, san) => {
  const setup = (flags: string, n = 1) => `[FEN "${board} w ${flags} 0 ${n}"]\n${n}.`
  const book = `${setup(rights)}Kd2 *\n\n${setup('- -')}Kd2 *`
  const rows = [setup(rights) + san, setup('- -') + san, setup(rights, 8) + san]
  expect(gameNumbers(rankedDepartures(await checkedRows(book, rows)))).toEqual([[1, 3], [2]])
})

it('distinguishes promotions to the same square within one position', async () => {
  const fen = '[FEN "4k3/P7/8/8/8/8/8/4K3 w - - 0 1"]\n1.'
  const rows = ['a8=Q+', 'a8=R+', 'a8=Q+'].map((move) => fen + move)
  const groups = rankedDepartures(await checkedRows(fen + 'a8=N *', rows))
  expect(gameNumbers(groups)).toEqual([[1, 2, 3]])
  expect(groups[0].moves).toEqual([{ san: 'a8=Q+', count: 2 }, { san: 'a8=R+', count: 1 }])
})
