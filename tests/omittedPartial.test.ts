// The review page's refusal to save over omitted Chess.com games (v4cc) together with partial
// account histories (the cache delta): a stale month never drops a game or the partial ledger,
// and a later review-page save never makes a partial history look complete. Synthetic data only.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { readAccount, syncAccount } from '../src/practice/accountHistory'
import { historyKey, type HistoryData } from '../src/practice/gameHistory'
import { loadPublicGames } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'
import { memoryKV } from '../src/storage/kv'

const book = buildRepertoire(parsePgn('1.e4 e5 *').games)
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

function cc(id: number, iso: string, white = 'Robin', black = 'Pat') {
  return {
    url: 'https://www.chess.com/game/live/' + id, end_time: Date.parse(iso) / 1000, rules: 'chess',
    white: { username: white }, black: { username: black },
    pgn: `[White "${white}"]\n[Black "${black}"]\n\n1. e4 e5 2. Nf3 Nc6 *`,
  }
}
const g1 = cc(1, '2026-11-10T12:00:00Z')
const g2 = cc(2, '2026-12-02T12:00:00Z')
const g3 = cc(3, '2026-12-03T12:00:00Z')
const g4 = cc(4, '2026-12-04T12:00:00Z')
/** Not played by this account: the account scan saves a partial history around it. */
const other = cc(5, '2026-12-03T18:00:00Z', 'Finch', 'Pat')

function chesscom(byMonth: Record<string, ReturnType<typeof cc>[]>) {
  fetcher.mockImplementation(async (url: string) => {
    if (url === api + 'archives') return Response.json({ archives: Object.keys(byMonth).map((m) => api + m) })
    return Response.json({ games: byMonth[url.slice(api.length)] })
  })
}

const account = { provider: 'chesscom' as const, username: 'Robin' }
const query = { ...account, from: '', to: '' }
const key = historyKey(query, 'w', true)
const signal = () => new AbortController().signal
const review = (kv: ReturnType<typeof memoryKV>) =>
  loadPublicGames(query, book, 'w', signal(), undefined, 'recent', undefined, { kv, action: 'update' })
const ids = async (kv: ReturnType<typeof memoryKV>) => ((await kv.get<HistoryData>(key + '/games'))?.games ?? []).map((g) => g.id).sort()

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => vi.unstubAllGlobals())

it('keeps a partial account history and its ledger when the review page gets a stale month, then completes it', async () => {
  const kv = memoryKV(true)
  // 1. The account card saves the valid games around an invalid record, as a partial history.
  chesscom({ '2026/11': [g1], '2026/12': [g2, g3, other] })
  const first = await syncAccount(kv, account, signal(), () => {})
  expect(first.partial).toMatch(/^Partial history\./)
  const partial = await kv.get<HistoryData>(key)
  expect(partial?.partial).toBeDefined()
  expect(partial?.coverage).toBeUndefined()
  expect(await ids(kv)).toEqual([g1, g2, g3].map((g) => g.url).sort())
  const before = JSON.stringify(await kv.entries())

  // 2. The review page gets a cached December from before game 3: refused, nothing changes,
  // the ledger included.
  chesscom({ '2026/11': [g1], '2026/12': [g2] })
  const stale = await review(kv)
  expect(stale.savedAt).toBeUndefined()
  expect(stale.cacheWarning).toBe('Chess.com omitted 1 saved game. Saved games are unchanged. Retry later or reload from scratch.')
  expect(JSON.stringify(await kv.entries())).toBe(before)

  // 3. Fresh again, but the invalid record is still there: the review page doesn't save either.
  chesscom({ '2026/11': [g1], '2026/12': [g2, g3, other] })
  const unchecked = await review(kv)
  expect(unchecked.savedAt).toBeUndefined()
  expect(unchecked.cacheWarning).toBe('Incomplete scan. Saved games are unchanged.')
  expect(JSON.stringify(await kv.entries())).toBe(before)

  // 4. Chess.com fixed the record and a new game finished: the review page saves every game.
  // Its save carries neither a ledger nor a checkpoint, so it can't pass for a complete history.
  chesscom({ '2026/11': [g1], '2026/12': [g2, g3, g4] })
  const saved = await review(kv)
  expect(saved.savedAt).toBeGreaterThan(0)
  expect(await ids(kv)).toEqual([g1, g2, g3, g4].map((g) => g.url).sort())
  const unverified = await kv.get<HistoryData>(key)
  expect(unverified?.partial).toBeUndefined()
  expect(unverified?.coverage).toBeUndefined()
  expect((await readAccount(kv, account))?.partial).toMatch(/History may be incomplete/)

  // 5. The account card then checks every month again and completes the history. Nothing is lost.
  fetcher.mockClear()
  const complete = await syncAccount(kv, account, signal(), () => {})
  expect(fetcher.mock.calls.map(([url]) => url.slice(api.length))).toEqual(['archives', '2026/12', '2026/11'])
  expect(complete.partial).toBe('')
  expect(await ids(kv)).toEqual([g1, g2, g3, g4].map((g) => g.url).sort())
  expect((await kv.get<HistoryData>(key))?.coverage).toBeDefined()
})
