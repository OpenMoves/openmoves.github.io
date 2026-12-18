// Opponent deviations from a pasted PGN and from a custom Lichess or Chess.com search, and
// the links back to each game. Synthetic PGN and synthetic site responses only.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { checkGames, filterGames } from '../src/practice/gameCheck'
import { gameLink, groupDeviations, isDeviationRow, scanCounts, type DeviationRow } from '../src/practice/opponentDeviations'
import { loadPublicGames } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'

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

describe('pasted PGN', () => {
  it('finds deviations in every game, with dates, ids and each game once', async () => {
    const rows = await checkGames(PGN, white, 'w', undefined, false, true)
    const { checked, skipped } = filterGames(rows, 'w', 'wren', false)
    expect(skipped.map((s) => s.reason)).toEqual(['Duplicate game'])
    expect(checked.map((r) => r.sourceId)).toEqual([
      'lichess:abcd1234', 'chess.com:live:987654321', 'chess.com:daily:555', undefined, undefined, undefined,
    ])
    expect(checked[0]).toMatchObject({ date: '2025-01-02 10:00:00', time: Date.parse('2025-01-02T10:00:00Z') })
    expect(checked[3]).toMatchObject({ black: 'Kim', date: 'Date unknown' })
    expect(checked[3].time).toBeUndefined()
    expect(scanCounts(checked)).toEqual({ games: 6, opponent: 5, episodes: 5, own: 1, end: 0, covered: 0, unrelated: 0 })

    const groups = groupDeviations(checked)
    const path = ({ row, deviation }: (typeof groups)[number]['episodes'][number]) => row.result.moves.slice(0, deviation.ply + 1).map((m) => m.san).join(' ')
    expect(groups.map((g) => [path(g.episodes[0]), g.episodes.length])).toEqual([
      ['e4 e5 Nf3 d6', 3], ['e4 e5 Nf3 Nc6 Bb5 Nf6', 2],
    ])
    // Newest first; a game without a date last.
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
    const [row] = filterGames(await checkGames(text, black, 'b', undefined, false, true), 'b', 'wren', false).checked
    expect(isDeviationRow(row)).toBe(true)
    const [deviation] = (row as DeviationRow).deviation.episodes
    expect(deviation.played).toMatchObject({ san: 'Nc3', color: 'w', moveNo: 2 })
    expect(deviation.replies.map((r) => [r.moveNo, r.san])).toEqual([[2, 'Nc6'], [3, 'g6']])
  })

  it('leaves the other comparisons as they were', async () => {
    const rows = await checkGames(PGN, white, 'w')
    expect(rows.every((r) => r.deviation === undefined)).toBe(true)
    expect(rows[0]).toMatchObject({ date: '', sourceId: 'lichess:abcd1234' })
    expect(rows[1]).toMatchObject({ date: '2025.01.03' })
    expect(rows[1].time).toBeUndefined()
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

// ---- custom searches ---------------------------------------------------------------------

const day = '2024-02-29'
const start = Date.parse(day + 'T00:00:00Z')
const base = 'https://api.chess.com/pub/player/wren/games/'

function liGame(id: string, createdAt: number, moves: string) {
  return {
    id, variant: 'standard', status: 'resign', createdAt, lastMoveAt: createdAt + 90_000, moves,
    players: { white: { user: { name: 'Wren', id: 'wren' } }, black: { user: { name: 'Pat', id: 'pat' } } },
  }
}

function ccGame(id: number, ended: number, moves: string) {
  return {
    url: 'https://www.chess.com/game/live/' + id, end_time: ended / 1000, rules: 'chess',
    white: { username: 'Wren' }, black: { username: 'Pat' },
    pgn: `[Date "2024.02.29"]\n[White "Wren"]\n[Black "Pat"]\n\n${moves} 1-0`,
  }
}

function mockFetch(reply: (url: string) => Response) {
  const urls: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { url } = new Request(input, init)
    urls.push(url)
    return reply(url)
  })
  return urls
}

afterEach(() => vi.unstubAllGlobals())

describe('custom searches', () => {
  const lichess = { provider: 'lichess', username: 'wren', from: day, to: day } as const
  const chesscom = { ...lichess, provider: 'chesscom' } as const

  it('marks each Lichess game with its site, id, time and deviations', async () => {
    mockFetch(() => new Response([
      liGame('lich0001', start + 1000, 'e4 e5 Nf3 d6 d4 exd4 Qxd4'),
      liGame('lich0002', start + 2000, 'e4 e5 Nf3 Nc6 Bb5 a6'),
    ].map((g) => JSON.stringify(g)).join('\n')))
    const result = await loadPublicGames(lichess, white, 'w', new AbortController().signal, undefined, 'first', undefined, undefined, undefined, true)
    expect(result.rows.map((r) => [r.provider, r.sourceId, r.time, r.deviation?.kind])).toEqual([
      ['lichess', 'lichess:lich0001', start + 1000, 'opponent'],
      ['lichess', 'lichess:lich0002', start + 2000, 'covered'],
    ])
    expect(gameLink(result.rows[0].sourceId)?.href).toBe('https://lichess.org/lich0001')
    const groups = groupDeviations(result.rows.filter(isDeviationRow))
    expect(groups[0].episodes[0].deviation.replies.map((r) => r.san)).toEqual(['d4', 'Qxd4'])
  })

  it('marks each Chess.com game with a canonical link', async () => {
    const urls = mockFetch((url) => url === base + 'archives'
      ? Response.json({ archives: [base + '2024/02'] })
      : Response.json({ games: [ccGame(31337, start + 5000, '1. e4 e5 2. Nf3 d6 3. Bc4 h6 4. d3')] }))
    const result = await loadPublicGames(chesscom, white, 'w', new AbortController().signal, undefined, 'first', undefined, undefined, undefined, true)
    expect(urls).toEqual([base + 'archives', base + '2024/02'])
    const [row] = result.rows
    expect(row).toMatchObject({ provider: 'chesscom', sourceId: 'chesscom:https://www.chess.com/game/live/31337', time: start + 5000 })
    expect(gameLink(row.sourceId)).toEqual({ href: 'https://www.chess.com/game/live/31337', site: 'Chess.com' })
    expect(isDeviationRow(row) && row.deviation.episodes[0].replies.map((r) => r.san)).toEqual(['Bc4', 'd3'])
  })

  it('leaves searches without the mode as they were', async () => {
    mockFetch(() => new Response(JSON.stringify(liGame('lich0001', start + 1000, 'e4 e5 Nf3 d6 d4'))))
    const result = await loadPublicGames(lichess, white, 'w', new AbortController().signal)
    expect(Object.keys(result.rows[0]).sort()).toEqual(['black', 'date', 'error', 'number', 'result', 'white'])
  })
})
