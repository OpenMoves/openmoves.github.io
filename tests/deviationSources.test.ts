// Opponent deviations in an uploaded PGN, and the links back to each game. Synthetic PGN only.

import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { gameLink, groupDeviations, isDeviationRow, scanCounts, type DeviationRow } from '../src/practice/opponentDeviations'
import { buildRepertoire } from '../src/repertoire'
import { reviewPgn } from './pgn'

const white = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 *').games)
const black = buildRepertoire(parsePgn('1.e4 c5 2.Nf3 d6 *').games)

function pgnGame(headers: Record<string, string>, moves: string) {
  return Object.entries(headers).map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n\n' + moves + ' *\n'
}

const PGN = [
  pgnGame({ Event: 'Synthetic 1', Site: 'https://lichess.org/abcd1234', White: 'Wren', Black: 'Pat', UTCDate: '2025.01.02', UTCTime: '10:00:00' },
    '1. e4 e5 2. Nf3 d6 3. d4 exd4 4. Qxd4 Nc6'),
  pgnGame({ Event: 'Synthetic 2', Site: 'https://www.chess.com/game/live/987654321', White: 'Wren', Black: 'Sam', Date: '2025.01.03' },
    '1. e4 e5 2. Nf3 d6 3. Bc4'),
  pgnGame({ Event: 'Synthetic 3', Link: 'https://www.chess.com/game/daily/555?tab=review', White: 'Wren', Black: 'Lee', Date: '2025.01.04' },
    '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O'),
  // The same Lichess game again: counted once.
  pgnGame({ Event: 'Synthetic 1 again', Site: 'https://lichess.org/abcd1234/black', White: 'Wren', Black: 'Pat', UTCDate: '2025.01.02' },
    '1. e4 e5 2. Nf3 d6 3. d4 exd4 4. Qxd4 Nc6'),
  pgnGame({ Event: 'No site', White: 'Wren', Black: 'Kim' }, '1. e4 e5 2. Nf3 d6 3. d4'),
  // A link that only looks like a game must not become a link.
  pgnGame({ Event: 'Odd site', Site: 'https://lichess.org.example.com/abcd1234', White: 'Wren', Black: 'Ola', Date: '2025.01.01' },
    '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6'),
  pgnGame({ Event: 'You left first', White: 'Wren', Black: 'Max', Date: '2025.01.05' }, '1. e4 e5 2. Bc4 d6'),
].join('\n')

describe('uploaded PGN', () => {
  it('finds deviations in every game, with dates, ids and each game once', async () => {
    const { rows, skipped } = await reviewPgn(PGN, white, 'w', 'wren', false, undefined, true)
    expect(skipped).toEqual({ 'Duplicate games': 1 })
    // Newest first: games with only a date count as played that day, undated games before all of them.
    expect(rows.map((r) => [r.black, r.sourceId])).toEqual([
      ['Max', 'pgn:0123456789abcdef:7'], ['Lee', 'chess.com:daily:555'], ['Sam', 'chess.com:live:987654321'],
      ['Pat', 'lichess:abcd1234'], ['Ola', 'pgn:0123456789abcdef:6'], ['Kim', 'pgn:0123456789abcdef:5'],
    ])
    expect(rows[3]).toMatchObject({ date: '2025-01-02 10:00:00', time: Date.parse('2025-01-02T10:00:00Z') })
    expect(rows[5]).toMatchObject({ black: 'Kim', date: 'Date unknown' })
    expect(scanCounts(rows)).toEqual({ games: 6, opponent: 5, episodes: 5, own: 1, end: 0, covered: 0, unrelated: 0 })

    const groups = groupDeviations(rows)
    const path = ({ row, deviation }: (typeof groups)[number]['episodes'][number]) => row.result.moves.slice(0, deviation.ply + 1).map((m) => m.san).join(' ')
    expect(groups.map((g) => [path(g.episodes[0]), g.episodes.length])).toEqual([
      ['e4 e5 Nf3 d6', 3], ['e4 e5 Nf3 Nc6 Bb5 Nf6', 2],
    ])
    expect(groups[0].episodes.map((e) => e.row.black)).toEqual(['Sam', 'Pat', 'Kim'])
    const first = groups[0].episodes[1].deviation
    expect(first.replies.map((r) => r.san)).toEqual(['d4', 'Qxd4'])
    expect(groups.flatMap((g) => g.episodes.map((e) => gameLink(e.row.sourceId)?.href ?? null))).toEqual([
      'https://www.chess.com/game/live/987654321', 'https://lichess.org/abcd1234', null,
      'https://www.chess.com/game/daily/555', null,
    ])
  })

  it('finds deviations as Black, with your moves after White’s surprise', async () => {
    const text = pgnGame({ White: 'Pat', Black: 'Wren', Date: '2025.02.01' }, '1. e4 c5 2. Nc3 Nc6 3. g3 g6 4. Bg2')
    const [row] = (await reviewPgn(text, black, 'b', 'wren', false, undefined, true)).rows
    expect(isDeviationRow(row)).toBe(true)
    const [deviation] = (row as DeviationRow).deviation.episodes
    expect(deviation.played).toMatchObject({ san: 'Nc3', color: 'w', moveNo: 2 })
    expect(deviation.replies.map((r) => [r.moveNo, r.san])).toEqual([[2, 'Nc6'], [3, 'g6']])
  })
})

describe('game links', () => {
  it('rebuilds links only from recognized game ids', () => {
    expect(gameLink('lichess:AbCd1234')).toEqual({ href: 'https://lichess.org/AbCd1234', site: 'Lichess' })
    expect(gameLink('chess.com:live:1')).toEqual({ href: 'https://www.chess.com/game/live/1', site: 'Chess.com' })
    expect(gameLink('chess.com:daily:42')?.href).toBe('https://www.chess.com/game/daily/42')
    // Saved Chess.com games keep the game URL as their id.
    expect(gameLink('chesscom:https://www.chess.com/game/live/123')?.href).toBe('https://www.chess.com/game/live/123')
    expect(gameLink('chesscom:http://chess.com/game/Daily/77/')?.href).toBe('https://www.chess.com/game/daily/77')
    for (const id of [
      undefined, '', 'lichess:abc', 'lichess:abcd12345', 'lichess:abcd1234/black', 'chess.com:live:12a',
      'chess.com:blitz:1', 'chesscom:https://evil.example/game/live/1', 'chesscom:https://www.chess.com/game/live/1?x=javascript:',
      'chesscom:javascript:alert(1)', 'chesscom:https://www.chess.com.evil.example/game/live/1', 'other:https://lichess.org/abcd1234',
    ]) {
      expect(gameLink(id)).toBeNull()
    }
  })
})
