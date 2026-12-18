import { afterEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { readGameLine } from '../src/practice/gameCheck'
import type { HistoryGame } from '../src/practice/gameHistory'
import { combineBooks, createReview, reviewGames, type ReviewSource } from '../src/practice/reviewGames'
import { buildRepertoire, moveComments, setMove } from '../src/repertoire'

const start = Date.parse('2024-02-29T00:00:00Z')
const end = Date.parse('2024-03-01T00:00:00Z')
const lichess = { provider: 'lichess', username: ' Wren ' } as const
const chesscom = { provider: 'chesscom', username: 'Robin' } as const
const signal = new AbortController().signal

function book(pgn: string) {
  const { games, warnings } = parsePgn(pgn)
  expect(warnings).toEqual([])
  return buildRepertoire(games)
}

function game(id: string, pgn: string, time = start, white = 'wren', black = 'Pat'): HistoryGame {
  return { id, white, black, time, pgn, error: '' }
}

function source(...games: HistoryGame[]): ReviewSource {
  return { account: lichess, games, start, end }
}

afterEach(() => vi.unstubAllGlobals())

it('accepts a move from any selected repertoire and keeps every prepared reply and note for review', async () => {
  const a = book('[Event "A"]\n1.e4 {A note} e5 2.Nf3 *')
  const b = book('[Event "B"]\n1.e4 {B note} e5 2.Bc4 *\n\n[Event "C"]\n1.d4 d5 *')
  const inputs = [source(game('1', 'e4 e5 Bc4'), game('2', 'e4 e5 d4'), game('3', 'd4 d5'))]
  const combined = combineBooks([a, b])
  expect(combined.titles).toEqual(['A', 'B', 'C'])
  expect(combined.games.map(g => g.index)).toEqual([0, 1, 2])
  expect(moveComments(combined.roots[0].pos.moves[0])).toEqual(['A note', 'B note'])
  const batch = await reviewGames(inputs, combined, 'w', false, signal)
  expect(batch.rows.map(r => r.result.kind)).toEqual(['covered', 'own', 'covered'])
  expect(batch.rows[1].result).toMatchObject({ prepared: [{ san: 'Nf3' }, { san: 'Bc4' }] })
  const single = await reviewGames(inputs, combineBooks([a]), 'w', false, signal)
  expect(single.rows.map(r => r.result.kind)).toEqual(['own', 'own', 'own'])
  expect(b.games.map(g => g.index)).toEqual([0, 1])
  expect(moveComments(a.roots[0].pos.moves[0])).toEqual(['A note'])
})

it('merges transpositions and continues past a line ending when another selected book has a continuation', async () => {
  const a = book('1.d4 d5 2.Nf3 Nf6 *')
  const b = book('1.Nf3 d5 2.d4 Nf6 3.c4 *')
  const games = [source(game('1', 'd4 d5 Nf3 Nf6 c4'), game('2', 'd4 d5 Nf3 Nf6 g3'), game('3', 'Nf3 d5 d4 Nf6 e3'))]
  const first = await reviewGames(games, a, 'w', false, signal)
  expect(first.rows[0].result.kind).toBe('end')
  const both = await reviewGames(games, combineBooks([a, b]), 'w', false, signal)
  expect(both.rows[0].result.kind).toBe('covered')
  // My deviations: the transposed games meet at one position.
  const departures = (await reviewGames(games, combineBooks([a, b]), 'w', true, signal)).recent!.groups
  expect(departures).toHaveLength(1)
  expect(departures[0].moves).toEqual([{ san: 'g3', count: 1 }, { san: 'e3', count: 1 }])
  const rejoin = await reviewGames(games, b, 'w', false, signal)
  expect(rejoin.rows[0].result).toMatchObject({ kind: 'covered' })
})

it('keeps disabled continuations out unless another selected book independently allows them', async () => {
  const a = book('1.e4 e5 (1...c5 2.Nf3) 2.Nf3 *')
  const b = book('1.e4 c5 2.c3 *')
  const c = book('1.e4 c5 2.Nf3 *')
  const games = [source(game('1', 'e4 c5 Nf3'))]
  setMove(a, a.positions[1].moves[1], false)
  const hidden = await reviewGames(games, combineBooks([a]), 'w', false, signal)
  expect(hidden.rows[0].result.kind).toBe('opponent')
  const other = await reviewGames(games, combineBooks([a, b]), 'w', false, signal)
  expect(other.rows[0].result).toMatchObject({ kind: 'own', prepared: [{ san: 'c3' }] })
  const restored = await reviewGames(games, combineBooks([a, b, c]), 'w', false, signal)
  expect(restored.rows[0].result.kind).toBe('covered')
  expect(a.positions[1].moves[1].enabled).toBe(false)
})

it('filters each source by its own UTC window and username, with independent game IDs and no downloads', async () => {
  const fetch = vi.fn(() => { throw new Error('Network access') })
  vi.stubGlobal('fetch', fetch)
  const a = source(game('early', 'e4', start - 1), game('1', 'd4', start), game('2', 'e4', end - 1), game('late', 'c4', end))
  const b = {
    account: chesscom, start: end, end: end + 1000,
    games: [
      game('early', 'e4', end - 1, 'Robin'), game('1', 'd4', end, 'roBIN'), game('1', 'd4', end, 'roBIN'),
      game('2', 'e4 c5', end + 500, 'Pat', 'Robin'), game('3', 'd4', end + 750, 'Wren'),
      game('late', 'd4', end + 1000, 'Robin'),
    ],
  }
  const rep = book('1.e4 e5 *')
  const result = await reviewGames([a, b], rep, 'w', false, signal)
  expect(result).toMatchObject({ checked: 3, received: 6, skipped: {
    'Duplicate games': 1, 'You played Black': 1, 'Different players': 1,
  } })
  expect(result.rows.map(r => [r.number, r.provider, r.date])).toEqual([
    [1, 'chesscom', '2024-03-01 00:00:00'], [2, 'lichess', '2024-02-29 23:59:59'],
    [3, 'lichess', '2024-02-29 00:00:00'],
  ])
  expect(result.rows.map(r => r.result.kind === 'own' ? r.result.played.san : r.result.kind)).toEqual(['d4', 'covered', 'd4'])
  expect((await reviewGames([a], rep, 'w', false, signal)).checked).toBe(2)
  expect((await reviewGames([b], rep, 'w', false, signal)).checked).toBe(1)
  const black = await reviewGames([a, b], rep, 'b', false, signal)
  expect(black.checked).toBe(1)
  expect(black.rows[0].result).toMatchObject({ kind: 'own', played: { san: 'c5' } })
  expect(fetch).not.toHaveBeenCalled()
})

it('uses the latest five encounters across providers, with on-prep alternatives counted, even in unsorted caches', async () => {
  const a = source(game('1', 'g3', start), game('5', 'e4', start + 4), game('3', 'e4', start + 2))
  const b = {
    account: chesscom, start, end,
    games: [game('4', 'd4', start + 3, 'Robin'), game('2', 'd4', start + 1, 'Robin'), game('6', 'd4', start + 5, 'Robin')],
  }
  const prep = combineBooks([book('1.e4 *'), book('1.d4 *')])
  const all = await reviewGames([a, b], prep, 'w', true, signal, undefined, 5)
  expect(all).toMatchObject({ checked: 6, recent: { positions: 1, encounters: 6, groups: [] } })
  const wide = await reviewGames([a, b], prep, 'w', true, signal, undefined, 6)
  expect(wide.recent!.groups[0].encounters).toHaveLength(6)
  expect(wide.recent!.groups[0].games[0].provider).toBe('lichess')
  const short = await reviewGames([a, { ...b, end: start + 5 }], prep, 'w', true, signal, undefined, 4)
  expect(short.recent!.groups).toEqual([])
  const narrowed = await reviewGames([a, { ...b, end: start + 5 }], prep, 'w', true, signal, undefined, 5)
  const group = narrowed.recent!.groups[0]
  expect(group.moves).toEqual([{ san: 'g3', count: 1 }])
  expect(group.encounters!.map(g => g.provider)).toEqual(['lichess', 'chesscom', 'lichess', 'chesscom', 'lichess'])
  expect(group.encounters!.map(g => g.result.kind)).toEqual(['prepared', 'prepared', 'prepared', 'prepared', 'own'])
})

it('skips bad records without attributing a partial or conflicting game', async () => {
  const broken = source(
    game('1', '1.e4 e5 2.Qz9 *'), game('2', '[White "SomeoneElse"]\n1.e4 *'), game('3', '', NaN),
    game('4', 'e4', start, 'Wren', 'Wren'), game('5', 'd4'), game('', 'c4'),
  )
  const result = await reviewGames([broken], book('1.e4 *'), 'w', true, signal)
  expect(result).toMatchObject({ checked: 1, received: 6, skipped: {
    'Invalid game or moves': 1, 'Conflicting player names': 1, 'Invalid game date': 1,
    'Same name on both sides': 1, 'Missing game ID': 1,
  } })
  expect(result.recent!.groups[0].moves).toEqual([{ san: 'd4', count: 1 }])
  await expect(reviewGames([{ ...broken, end: start }], book('1.e4 *'), 'w', false, signal)).rejects.toThrow(/range/)
})

it('compares all saved lines without the online range limit and honours cancellation', async () => {
  const line = (await readGameLine('1.d4 *'))!
  const games = source(...Array.from({ length: 503 }, (_, i) => ({ ...game(String(i), ''), line })))
  const progress = vi.fn()
  const rep = book('1.e4 *')
  const result = await reviewGames([games], rep, 'w', false, signal, progress)
  expect(result.checked).toBe(503)
  expect(result.rows).toHaveLength(503)
  expect(progress).toHaveBeenLastCalledWith(503, 503)
  const controller = new AbortController()
  await expect(reviewGames([games], rep, 'w', false, controller.signal, () => controller.abort()))
    .rejects.toMatchObject({ name: 'AbortError' })
})

it.each([true, false])('extends simultaneous sources, discarding changed prefixes and resetting filters (recent=%s)', async recent => {
  const rep = book('1.e4 e5 2.Nf3 *')
  const compare = createReview(rep, 'w', recent, 2)
  const a = game('1', 'd4', start + 1)
  const b = game('1', 'e4 e5 Nc3', start + 2, 'Robin')
  const c = game('2', 'e4 e5 Nf3', start + 3, 'Robin')
  const d = game('3', 'e4 e5 d4', start + 4)
  const other = (...games: HistoryGame[]) => ({ account: chesscom, start, end, games })
  const first = await compare([source(a), other(b)], signal)
  const progress = vi.fn()
  const batch = [source(a, d, d), other(b, c)]
  const updated = await compare(batch, signal, progress)
  expect(progress).toHaveBeenNthCalledWith(1, 2, 5)
  expect(updated).toMatchObject({ received: 5, checked: 4, skipped: { 'Duplicate games': 1 } })
  expect(first.checked).toBe(2)
  expect(first.skipped).toEqual({})
  const replacement = [source(a), { ...other(b, c), start: start + 3 }]
  expect(await compare(replacement, signal)).toEqual(await reviewGames(replacement, rep, 'w', recent, signal, undefined, 2))
  const ctrl = new AbortController()
  await expect(compare([source(d)], ctrl.signal, () => ctrl.abort())).rejects.toMatchObject({ name: 'AbortError' })
  expect(await compare(batch, signal)).toEqual(await reviewGames(batch, rep, 'w', recent, signal, undefined, 2))
})
