import { expect, it } from 'vitest'
import type { HistoryGame } from '../src/practice/gameHistory'
import { knownMoves, preparedMoves } from '../src/practice/knownMoves'
import type { ReviewSource } from '../src/practice/reviewGames'
import { applyAnswers, fromGames, moveStatus, type Answer } from '../src/practice/srs'
import { repertoire } from './books'

const day = 86_400_000
const time = Date.parse('2024-02-29T00:00:00Z')
let id = 0
/** Each call's games are later than the ones before. */
const games = (n: number, pgn: string, white = 'Wren', black = 'Pat'): HistoryGame[] =>
  Array.from({ length: n }, () => ({ id: String(++id), white, black, time: time + id, pgn, error: '' }))
const source = (list: HistoryGame[]): ReviewSource =>
  ({ account: { provider: 'lichess', username: 'wren' }, games: list, start: time, end: time + 1 })
const looked = (list: HistoryGame[], ...books: string[]) =>
  knownMoves([source(list)], preparedMoves(books.map(repertoire), 'w'), 'w', new AbortController().signal)
/** The known moves, as "ply san" of the side to move. */
async function known(list: HistoryGame[], ...books: string[]) {
  const { known } = await looked(list, ...books)
  return [...known].map((card) => card.split('|')[1]).sort()
}

it('knows a move after two games, whatever dates Review uses', async () => {
  expect(await known(games(1, '1. e4 e5 2. Nf3 Nc6'), '1. e4 e5 2. Nf3 *')).toEqual([])
  expect(await known(games(2, '1. e4 e5 2. Nf3 Nc6'), '1. e4 e5 2. Nf3 Nc6 3. Bb5 *')).toEqual(['Nf3', 'e4'])
  // Only your own side, and the opponent's moves are not yours.
  expect(await known(games(10, '1. e4 e5 2. Nf3 Nc6', 'Pat', 'Wren'), '1. e4 e5 2. Nf3 *')).toEqual([])
})

it('needs the move in 70% of the last 10 games, however often it was played before', async () => {
  // With fewer than ten, the share is of those.
  expect(await known([...games(2, '1. c4 e5'), ...games(4, '1. e4 e5')], '1. e4 *')).toEqual([])
  expect(await known([...games(2, '1. c4 e5'), ...games(5, '1. e4 e5')], '1. e4 *')).toEqual(['e4'])
  const often = games(40, '1. e4 e5')
  const three = games(3, '1. c4 e5')
  expect(await known([...three, ...often], '1. e4 *')).toEqual(['e4'])
  const four = [...three, ...games(1, '1. c4 e5')]
  expect(await known([...four, ...often], '1. e4 *')).toEqual([])
  // Old games no longer matter, in whatever order they are stored.
  expect(await known([...games(10, '1. e4 e5'), ...four, ...often].reverse(), '1. e4 *')).toEqual(['e4'])
})

it('leaves out games with a move from another repertoire', async () => {
  const played = [...games(10, '1. e4 e5'), ...games(40, '1. d4 d5')]
  expect(await known(played, '1. e4 *')).toEqual([])
  expect(await known(played, '1. e4 *', '1. d4 *')).toEqual(['d4', 'e4'])
  // Moves in no repertoire count against both.
  expect(await known([...played, ...games(5, '1. c4 e5')], '1. e4 *', '1. d4 *')).toEqual([])
})

it('counts a position reached by another move order, and the same game once', async () => {
  const [once] = games(1, '1. e4 e5 2. Nf3 Nc6')
  expect(await known(Array.from({ length: 10 }, () => once), '1. e4 *')).toEqual([])
  expect(await known(games(10, '1. Nf3 d5 2. d4 Nf6 3. c4'), '1. d4 d5 2. Nf3 Nf6 3. c4 *')).toEqual(['c4'])
})

it('counts how often you were in each position, and what you played there', async () => {
  const { met } = await looked([...games(3, '1. e4 e5 2. Nf3'), ...games(2, '1. e4 c5 2. Nf3'), ...games(1, '1. d4 d5')], '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *')
  const [start, , e5, c5] = repertoire('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *').positions
  const count = (key: string) => [...met].filter(([k]) => k === key).map(([, n]) => n)
  expect([count(start.key), count(start.key + '|e4'), count(start.key + '|d4')]).toEqual([[6], [5], [1]])
  expect([...met.entries()].filter(([k]) => !k.includes('|')).map(([, n]) => n).sort()).toEqual([2, 3, 6])
  expect(e5.key).not.toBe(c5.key)
})

it('skips learning, comes back in about a month and can be undone until it was asked', () => {
  const give = (card: string, outcome: Answer['outcome'], at = time): Answer => ({ card, outcome, at })
  const asked = applyAnswers({}, [give('old', 'wrong', 1)]).progress
  const { progress } = applyAnswers(asked, [give('a', 'known'), give('z', 'known'), give('old', 'known')])
  // A move studied before keeps its schedule.
  expect(progress.old).toEqual(asked.old)
  for (const card of [progress.a, progress.z]) {
    expect(fromGames(card)).toBe(true)
    expect(moveStatus(card, time)).toBe('learned')
    expect(card.due).toBeGreaterThanOrEqual(time + 23 * day)
    expect(card.due).toBeLessThanOrEqual(time + 36 * day)
  }
  expect(progress.a.due).not.toBe(progress.z.due)
  const reviewed = applyAnswers(progress, [give('z', 'right', progress.z.due)]).progress
  expect(reviewed.z).toMatchObject({ stage: 6, right: 1 })
  expect(Object.keys(applyAnswers(reviewed, [give('a', 'forget'), give('z', 'forget'), give('old', 'forget')]).progress)).toEqual(['old', 'z'])
})
