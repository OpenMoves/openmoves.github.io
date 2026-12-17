// Behaviour that exists only where the Review warnings work (itemised reasons,
// duplicate and damaged copies) meets partial-history persistence. Synthetic data.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PartialSyncError, readAccount, syncAccount, type Account } from '../src/practice/accountHistory'
import { historyKey } from '../src/practice/gameHistory'
import { memoryKV, type KV } from '../src/storage/kv'

const lichess: Account = { provider: 'lichess', username: 'Robin' }
const chesscom: Account = { provider: 'chesscom', username: 'Robin' }
const jan = Date.parse('2024-01-01T03:00:00Z')
const feb = Date.parse('2024-02-29T23:59:59Z')
const mar = Date.parse('2024-03-01T00:00:00Z')
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

function game(id: number, time: number, moves = 'e4 e5', white = 'Robin', black = 'Pat') {
  return {
    li: {
      id: String(id), createdAt: time, status: 'resign', variant: 'standard', moves,
      players: { white: { user: { name: white } }, black: { user: { name: black } } },
    },
    cc: {
      url: 'https://www.chess.com/game/live/' + id, end_time: time / 1000, rules: 'chess',
      white: { username: white }, black: { username: black }, pgn: moves + ' *',
    },
  }
}
type Sample = ReturnType<typeof game>
const exportGames = (...games: Sample[]) => new Response(games.map((g) => JSON.stringify(g.li)).join('\n'))

function archives(byMonth: Record<string, Sample[] | number>) {
  fetcher.mockImplementation(async (url: string) => {
    if (url === api + 'archives') return Response.json({ archives: Object.keys(byMonth).map((month) => api + month) })
    const month = byMonth[url.slice(api.length)]
    if (typeof month === 'number') return new Response(null, { status: month })
    return Response.json({ games: month.map((g) => g.cc) })
  })
}

const sync = (kv: KV, account = lichess) => syncAccount(kv, account, new AbortController().signal, () => {})
const stored = (kv: KV, account: Account) =>
  kv.get<{ coverage?: unknown; partial?: unknown }>(historyKey({ ...account, from: '', to: '' }, 'w', true))

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => vi.unstubAllGlobals())

it('names a repeated ID with different details, saves only a partial first load, and never changes a complete history', async () => {
  const kv = memoryKV(true)
  const clash = game(1, jan, 'e4', 'Robin', 'Other')
  fetcher.mockResolvedValueOnce(exportGames(game(2, feb), game(1, jan), clash))
  const first = await sync(kv)
  expect(first.savedAt).toBeGreaterThan(0)
  expect(first.games.map((g) => g.id)).toEqual(['2', '1'])
  expect(first.games.find((g) => g.id === '1')?.black).toBe('Pat')
  expect(first.partial).toBe('Partial history. Lichess returned 1 invalid game record (1 repeated with different details). ' +
    'Valid games are saved. Update to retry.')
  expect(await readAccount(kv, lichess)).toEqual(first)
  expect((await stored(kv, lichess))?.coverage).toBeUndefined()

  // The provider stops repeating the record. The partial save completes.
  fetcher.mockResolvedValueOnce(exportGames(game(2, feb), game(1, jan)))
  const complete = await sync(kv)
  expect(complete.partial).toBe('')
  expect((await stored(kv, lichess))?.partial).toBeUndefined()

  // A complete history is never replaced, and the message says why.
  fetcher.mockResolvedValueOnce(exportGames(game(3, mar), game(3, mar, 'e4', 'Robin', 'Other')))
  await expect(sync(kv)).rejects.toThrow(
    'Lichess returned 1 invalid game record (1 repeated with different details). Saved games are unchanged.')
  expect(await readAccount(kv, lichess)).toEqual(complete)
})

it('resolves a damaged Chess.com copy with a later verified copy, and rejects an unresolved one over a complete history', async () => {
  const kv = memoryKV(true)
  archives({ '2024/01': [game(1, jan)], '2024/03': [game(3, mar)] })
  const complete = await sync(kv, chesscom)
  expect(complete.partial).toBe('')
  // Each archive is read newest record first, so the damaged copy arrives before its verified twin.
  archives({ '2024/01': [game(1, jan)], '2024/03': [game(3, mar), game(4, mar), game(4, mar, 'e4 Qz9')] })
  const updated = await sync(kv, chesscom)
  expect(updated.partial).toBe('')
  expect(updated.games.find((g) => g.id.endsWith('/4'))?.error).toBe('')
  archives({ '2024/01': [game(1, jan)], '2024/03': [game(3, mar), game(4, mar), game(5, mar, 'e4 Qz9')] })
  await expect(sync(kv, chesscom)).rejects.toThrow(
    'Chess.com returned 1 invalid game record (1 with unreadable moves). Saved games are unchanged.')
  expect(await readAccount(kv, chesscom)).toEqual(updated)
})

it('reports a stop once: the saved partial names it, and the error carries the saved copy', async () => {
  const kv = memoryKV(true)
  // Months are read newest first: two finish, then the oldest one is rate limited.
  archives({ '2024/01': 429, '2024/02': [game(2, feb)], '2024/03': [game(3, mar)] })
  const stop = await sync(kv, chesscom).catch((err: unknown) => err)
  expect(stop).toBeInstanceOf(PartialSyncError)
  const saved = (stop as PartialSyncError).saved
  expect(saved.savedAt).toBeGreaterThan(0)
  expect(saved.partial.match(/rate limit/g)).toHaveLength(1)
  expect(saved.partial).toMatch(/^Partial history\. Loading stopped: Chess\.com rate limit\..* Update to continue\.$/)
  expect(await readAccount(kv, chesscom)).toEqual(saved)
})
