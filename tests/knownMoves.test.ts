import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { HistoryGame } from '../src/practice/gameHistory'
import { knownMoves, preparedMoves } from '../src/practice/knownMoves'
import type { ReviewSource } from '../src/practice/reviewGames'
import { applyAnswers, fromGames, moveStatus, type Answer } from '../src/practice/srs'
import { buildRepertoire } from '../src/repertoire'

const book = (pgn: string) => buildRepertoire(parsePgn(pgn).games)
const day = 86_400_000
const time = Date.parse('2024-02-29T00:00:00Z')
let id = 0
/** Each call's games are later than the ones before. */
const games = (n: number, pgn: string, white = 'Wren', black = 'Pat'): HistoryGame[] =>
  Array.from({ length: n }, () => ({ id: String(++id), white, black, time: time + id, pgn, error: '' }))
const source = (list: HistoryGame[]): ReviewSource =>
  ({ account: { provider: 'lichess', username: 'wren' }, games: list, start: time, end: time + 1 })
/** The known moves, as "ply san" of the side to move. */
async function known(list: HistoryGame[], ...books: string[]) {
  const cards = await knownMoves([source(list)], preparedMoves(books.map(book), 'w'), 'w', new AbortController().signal)
  return [...cards].map((card) => card.split('|')[1]).sort()
}

it('knows a move after five games, whatever dates Review uses', async () => {
  expect(await known(games(4, '1. e4 e5 2. Nf3 Nc6'), '1. e4 e5 2. Nf3 *')).toEqual([])
  expect(await known(games(5, '1. e4 e5 2. Nf3 Nc6'), '1. e4 e5 2. Nf3 Nc6 3. Bb5 *')).toEqual(['Nf3', 'e4'])
  // Only your own side, and the opponent's moves are not yours.
  expect(await known(games(10, '1. e4 e5 2. Nf3 Nc6', 'Pat', 'Wren'), '1. e4 e5 2. Nf3 *')).toEqual([])
})

it('needs the move in 90% of the last 10 games, however often it was played before', async () => {
  // With fewer than ten, one other move is already too many.
  expect(await known([...games(1, '1. c4 e5'), ...games(8, '1. e4 e5')], '1. e4 *')).toEqual([])
  expect(await known([...games(1, '1. c4 e5'), ...games(9, '1. e4 e5')], '1. e4 *')).toEqual(['e4'])
  const often = games(40, '1. e4 e5')
  const once = games(1, '1. c4 e5')
  expect(await known([...once, ...often], '1. e4 *')).toEqual(['e4'])
  const twice = [...once, ...games(1, '1. c4 e5')]
  expect(await known([...twice, ...often], '1. e4 *')).toEqual([])
  // Old games no longer matter, in whatever order they are stored.
  expect(await known([...games(10, '1. e4 e5'), ...twice, ...often].reverse(), '1. e4 *')).toEqual(['e4'])
})

it('leaves out games with a move from another repertoire', async () => {
  const played = [...games(10, '1. e4 e5'), ...games(40, '1. d4 d5')]
  expect(await known(played, '1. e4 *')).toEqual([])
  expect(await known(played, '1. e4 *', '1. d4 *')).toEqual(['d4', 'e4'])
  // Moves in no repertoire count against both.
  expect(await known([...played, ...games(2, '1. c4 e5')], '1. e4 *', '1. d4 *')).toEqual([])
})

it('counts a position reached by another move order, and the same game once', async () => {
  const [once] = games(1, '1. e4 e5 2. Nf3 Nc6')
  expect(await known(Array.from({ length: 10 }, () => once), '1. e4 *')).toEqual([])
  expect(await known(games(10, '1. Nf3 d5 2. d4 Nf6 3. c4'), '1. d4 d5 2. Nf3 Nf6 3. c4 *')).toEqual(['c4'])
})

it('skips learning, comes back in about a month and can be undone until it was asked', () => {
  const give = (card: string, outcome: Answer['outcome'], at = time): Answer => ({ card, outcome, at })
  const asked = applyAnswers({}, [give('old', 'wrong', 1)]).progress
  const { progress } = applyAnswers(asked, [give('a', 'known'), give('b', 'known'), give('old', 'known')])
  // A move studied before keeps its schedule.
  expect(progress.old).toEqual(asked.old)
  for (const card of [progress.a, progress.b]) {
    expect(fromGames(card)).toBe(true)
    expect(moveStatus(card, time)).toBe('learned')
    expect(card.due).toBeGreaterThanOrEqual(time + 24 * day)
    expect(card.due).toBeLessThanOrEqual(time + 36 * day)
  }
  expect(progress.a.due).not.toBe(progress.b.due)
  const reviewed = applyAnswers(progress, [give('b', 'right', progress.b.due)]).progress
  expect(reviewed.b).toMatchObject({ stage: 7, right: 1 })
  expect(Object.keys(applyAnswers(reviewed, [give('a', 'forget'), give('b', 'forget'), give('old', 'forget')]).progress)).toEqual(['old', 'b'])
})
