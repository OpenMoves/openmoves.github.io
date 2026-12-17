import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { checkGame, checkGames, filterGames } from '../src/practice/gameCheck'
import { buildRepertoire } from '../src/repertoire'

const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 (2.Nc3) Nc6 *').games)
const game = (moves: string, white = 'Robin', black = 'Pat') =>
  `[White "${white}"]\n[Black "${black}"]\n\n${moves} *`

it.each(['w', 'b'] as const)('filters by the exact player and side for a %s repertoire', async (side) => {
  const text = [game('1.e4 c5'), game('1.e4 c5', 'Pat', ' ROBIN '), game('1.e4', 'Robin2', 'Sam')].join('\n\n')
  const rows = await checkGames(text, rep, side)
  expect(filterGames(rows, side, '', false).checked).toHaveLength(0)
  const { checked, skipped } = filterGames(rows, side, ' robin ', false)
  expect(checked.map((row) => row.number)).toEqual([side === 'w' ? 1 : 2])
  expect(checked[0].result).toMatchObject({ kind: side === 'w' ? 'opponent' : 'own', played: { san: 'c5' } })
  expect(skipped).toHaveLength(2)
  expect(skipped.every(({ reason }) => reason.trim())).toBe(true)
})

it('requires opt-in for unnamed games and never uses it to override conflicting or incomplete names', async () => {
  const rows = await checkGames(
    [
      '1.e4 *',
      game('1.d4', '?', '?'),
      '[White "Robin"]\n1.e4 *',
      game('1.e4', 'Robin', 'robin'),
      '[White "Other"]\n' + game('1.e4'),
      game('1.e4', 'Pat', 'Robin'),
      game('1.e4'),
    ].join('\n\n'),
    rep,
    'w',
  )
  const numbers = (name: string, include: boolean) => filterGames(rows, 'w', name, include).checked.map((r) => r.number)
  expect(numbers('Robin', false)).toEqual([7])
  expect(numbers('Robin', true)).toEqual([1, 2, 7])
  expect(numbers('', true)).toEqual([1, 2])
})

it('counts a game link once after verifying the selected side and moves', async () => {
  const site = '[Site "https://lichess.org/Xy1234ab"]\n'
  const rows = await checkGames([
    site + game('1.e4 Qz9'),
    site + game('1.d4', 'Pat', 'Robin'),
    site + game('1.d4'),
    '[Site "https://lichess.org/Xy1234ab/black#2"]\n' + game('1.d4'),
    '[Site "https://lichess.org/xy1234ab"]\n' + game('1.d4'),
    '[Link "https://www.chess.com/game/live/31415?ref=share"]\n' + game('1.c4'),
    '[Link "https://chess.com/game/live/31415/"]\n' + game('1.c4'),
    '[Link "https://www.chess.com/game/daily/31415"]\n' + game('1.c4'),
  ].join('\n\n'), rep, 'w')
  const { checked, skipped } = filterGames(rows, 'w', 'Robin', false)
  expect(checked.map((row) => row.number)).toEqual([3, 5, 6, 8])
  expect(skipped.map(({ game, reason }) => [game.number, reason])).toEqual([
    [1, expect.stringContaining('Qz9')],
    [2, 'You played Black'],
    [4, 'Duplicate game'],
    [7, 'Duplicate game'],
  ])
  expect(filterGames(rows, 'b', 'Robin', false).checked.map((row) => row.number)).toEqual([2])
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
  const rows = await checkGames(text, rep, 'w')
  const { checked, skipped } = filterGames(rows, 'w', 'Robin', false)
  expect(checked).toHaveLength(headers.length * 2)
  expect(skipped).toEqual([])
})

it('retains original game numbers and skips entire malformed games without losing adjacent valid games', async () => {
  const rows = await checkGames(
    [
      game('1.e4 e5 2.Bc4 Nc6'),
      '[Variant "Atomic"]\n' + game('1.e4'),
      game('1.e4 e5 2.Qz9'),
      game('1.e4 --'),
      game(''),
      game('1.e4 c5 2.Nf3'),
      game('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6'),
      game('1.e4 (1.d4 Qz9) e5 2.Nc3'),
    ].join('\n\n'),
    rep,
    'w',
  )
  const { checked, skipped } = filterGames(rows, 'w', 'Robin', false)
  expect(skipped.map(({ game }) => game.number)).toEqual([2, 3, 4, 5])
  expect(skipped.every(({ game, reason }) => game.result === null && game.error && reason)).toBe(true)
  expect(rows[2].error).toContain('Qz9')
  expect(checked).toMatchObject([
    { number: 1, result: { kind: 'own', ply: 2, played: { san: 'Bc4' }, prepared: [{ san: 'Nf3' }, { san: 'Nc3' }] } },
    { number: 6, result: { kind: 'opponent', ply: 1, played: { san: 'c5' } } },
    { number: 7, result: { kind: 'end', ply: 4, played: { san: 'Bb5' } } },
    { number: 8, result: { kind: 'covered' } },
  ])
})

it('uses the single-game rejoin rule independently for each game and leaves the book untouched', async () => {
  const book = buildRepertoire(parsePgn('1.Nf3 d5 2.d4 Nf6 3.c4 *').games)
  const text = game('1.d4 d5 2.Nf3 Nf6 3.e3')
  const rows = await checkGames(game('1.d4 d5 2.Nf3') + '\n\n' + text, book, 'w')
  expect(rows[0].result).toMatchObject({ kind: 'covered', rejoined: true })
  expect(rows[1].result).toMatchObject({ kind: 'own', rejoined: true, ply: 4, played: { san: 'e3' } })
  const single = await checkGame(text, book, 'w')
  if (single.kind !== 'own' || rows[1].result?.kind !== 'own') throw new Error('Expected a player departure')
  expect(rows[1].result.position).toBe(single.position)
  expect(rows[1].result.prepared).toEqual(single.prepared)
  expect(book.positions.every((p) => !p.reviewed)).toBe(true)
  expect(book.version).toBe(0)
})
