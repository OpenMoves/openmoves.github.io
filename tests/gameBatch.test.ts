import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { readPgnGames } from '../src/practice/gameCheck'
import { buildRepertoire } from '../src/repertoire'
import { checkGame, checkGames, reviewPgn } from './pgn'

const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 (2.Nc3) Nc6 *').games)
const game = (moves: string, white = 'Robin', black = 'Pat') =>
  `[White "${white}"]\n[Black "${black}"]\n\n${moves} *`

/** The checked games in file order, numbered as in the file: undated games count as played in
 * file order, one millisecond apart. */
async function review(text: string, color: Color, player = 'Robin') {
  const { rows, skipped } = await reviewPgn(text, rep, color, player)
  return { rows: rows.map((row) => ({ ...row, number: row.time })).reverse(), skipped }
}
const numbers = (rows: { number?: number }[]) => rows.map((row) => row.number)

it.each(['w', 'b'] as const)('filters by the exact player and side for a %s repertoire', async (side) => {
  const text = [game('1.e4 c5'), game('1.e4 c5', 'Pat', ' ROBIN '), game('1.e4', 'Robin2', 'Sam')].join('\n\n')
  expect((await review(text, side, '')).rows).toEqual([])
  const { rows, skipped } = await review(text, side, ' robin ')
  expect(numbers(rows)).toEqual([side === 'w' ? 1 : 2])
  expect(rows[0].result).toMatchObject({ kind: side === 'w' ? 'opponent' : 'own', played: { san: 'c5' } })
  expect(skipped).toEqual({ ['You played ' + (side === 'w' ? 'Black' : 'White')]: 1, 'Different players': 1 })
})

it('skips unnamed games and games with conflicting or incomplete names', async () => {
  const { rows, skipped } = await review([
    '1.e4 *',
    game('1.d4', '?', '?'),
    '[White "Robin"]\n1.e4 *',
    game('1.e4', 'Robin', 'robin'),
    '[White "Other"]\n' + game('1.e4'),
    game('1.e4', 'Pat', 'Robin'),
    game('1.e4'),
  ].join('\n\n'), 'w')
  expect(numbers(rows)).toEqual([7])
  expect(skipped).toEqual({
    'Missing player names': 2,
    'Missing a player name': 1,
    'Same name on both sides': 1,
    'Invalid game or moves': 1,
    'You played Black': 1,
  })
})

it('counts a game link once after verifying the selected side and moves', async () => {
  const site = '[Site "https://lichess.org/Xy1234ab"]\n'
  const text = [
    site + game('1.e4 Qz9'),
    site + game('1.d4', 'Pat', 'Robin'),
    site + game('1.d4'),
    '[Site "https://lichess.org/Xy1234ab/black#2"]\n' + game('1.d4'),
    '[Site "https://lichess.org/xy1234ab"]\n' + game('1.d4'),
    '[Link "https://www.chess.com/game/live/31415?ref=share"]\n' + game('1.c4'),
    '[Link "https://chess.com/game/live/31415/"]\n' + game('1.c4'),
    '[Link "https://www.chess.com/game/daily/31415"]\n' + game('1.c4'),
  ].join('\n\n')
  const { rows, skipped } = await review(text, 'w')
  expect(numbers(rows)).toEqual([3, 5, 6, 8])
  expect(skipped).toEqual({ 'Invalid game or moves': 1, 'You played Black': 1, 'Duplicate games': 2 })
  expect(numbers((await review(text, 'b')).rows)).toEqual([2])
})

it('keeps separate PGN entries when game links are absent, generic or ambiguous', async () => {
  const headers = [
    '',
    '[Event "Blitz"]\n[Site "Chess.com"]\n[Date "2024.02.29"]\n',
    '[Site "https://lichess.org/analysis"]\n',
    '[Site "https://lichess.org/study/Xy1234ab"]\n',
    '[Site "https://example.org/Xy1234ab"]\n',
    '[Site "https://lichess.org/Xy1234ab"]\n[Link "https://www.chess.com/game/live/123"]\n',
  ]
  const text = headers.flatMap((header) => [header + game('1.d4'), header + game('1.d4')]).join('\n\n')
  const { rows, skipped } = await review(text, 'w')
  expect(rows).toHaveLength(headers.length * 2)
  expect(skipped).toEqual({})
})

it('retains original game numbers and skips entire malformed games without losing adjacent valid games', async () => {
  const text = [
    game('1.e4 e5 2.Bc4 Nc6'),
    '[Variant "Atomic"]\n' + game('1.e4'),
    game('1.e4 e5 2.Qz9'),
    game('1.e4 --'),
    game(''),
    game('1.e4 c5 2.Nf3'),
    game('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6'),
    game('1.e4 (1.d4 Qz9) e5 2.Nc3'),
  ].join('\n\n')
  const { rows, skipped } = await review(text, 'w')
  expect(skipped).toEqual({ 'Invalid game or moves': 4 })
  expect((await readPgnGames(text))[2].line).toContain('Qz9')
  expect(rows).toMatchObject([
    { number: 1, result: { kind: 'own', ply: 2, played: { san: 'Bc4' }, prepared: [{ san: 'Nf3' }, { san: 'Nc3' }] } },
    { number: 6, result: { kind: 'opponent', ply: 1, played: { san: 'c5' } } },
    { number: 7, result: { kind: 'end', ply: 4, played: { san: 'Bb5' } } },
    { number: 8, result: { kind: 'covered' } },
  ])
})

it('uses the single-game transposition rule independently for each game and leaves the book untouched', async () => {
  const book = buildRepertoire(parsePgn('1.Nf3 d5 2.d4 Nf6 3.c4 *').games)
  const text = game('1.d4 d5 2.Nf3 Nf6 3.e3')
  const rows = await checkGames(game('1.d4 d5 2.Nf3') + '\n\n' + text, book, 'w')
  expect(rows[0].result).toMatchObject({ kind: 'covered' })
  expect(rows[1].result).toMatchObject({ kind: 'own', ply: 4, played: { san: 'e3' } })
  const single = await checkGame(text, book, 'w')
  if (single.kind !== 'own' || rows[1].result?.kind !== 'own') throw new Error('Expected a player departure')
  expect(rows[1].result.position).toBe(single.position)
  expect(rows[1].result.prepared).toEqual(single.prepared)
  expect(book.positions.every((p) => !p.reviewed)).toBe(true)
  expect(book.version).toBe(0)
})
