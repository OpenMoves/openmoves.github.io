// A review-page update never saves a shorter list over saved games the source left out. Chess.com
// can serve a monthly archive from its cache for hours (Published-Data API: endpoints refresh at
// most every 12-24 hours), without a game already saved from a fresher copy, by this tab or another.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { historyKey, type HistoryData } from '../src/practice/gameHistory'
import { loadPublicGames } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'
import { memoryKV, type KV } from '../src/storage/kv'

const book = buildRepertoire(parsePgn('1.e4 e5 *').games)
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

function cc(id: number, iso: string, moves = 'e4 e5') {
  return {
    url: 'https://www.chess.com/game/live/' + id, end_time: Date.parse(iso) / 1000, rules: 'chess',
    white: { username: 'Robin' }, black: { username: 'Pat' }, pgn: '1. ' + moves + ' *',
  }
}
const nov = cc(1, '2026-11-10T12:00:00Z')
const dec = cc(2, '2026-12-02T12:00:00Z')
const later = cc(3, '2026-12-05T12:00:00Z')
const newest = cc(4, '2026-12-06T12:00:00Z')

function chesscom(byMonth: Record<string, ReturnType<typeof cc>[]>) {
  fetcher.mockImplementation(async (url: string) => {
    if (url === api + 'archives') return Response.json({ archives: Object.keys(byMonth).map((m) => api + m) })
    return Response.json({ games: byMonth[url.slice(api.length)] })
  })
}

const query = { provider: 'chesscom' as const, username: 'Robin', from: '', to: '' }
const key = historyKey(query, 'w', true)
const load = (kv: KV, q: typeof query | { provider: 'lichess'; username: string; from: string; to: string } = query) =>
  loadPublicGames(q, book, 'w', new AbortController().signal, undefined, 'recent', undefined, { kv, action: 'update' })
const savedIds = async (kv: KV, k = key) => ((await kv.get<HistoryData>(k + '/games'))?.games ?? []).map((g) => g.id).sort()

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => vi.unstubAllGlobals())

it('refuses to save a stale Chess.com month over a saved game it leaves out, then saves the fresh one', async () => {
  const kv = memoryKV(true)
  chesscom({ '2026/11': [nov], '2026/12': [dec, later] })
  expect((await load(kv)).savedAt).toBeGreaterThan(0)
  const saved = await kv.get(key)
  expect(await savedIds(kv)).toEqual([nov, dec, later].map((g) => g.url).sort())

  // A cached December from before game 3: nothing is saved, and the page says why.
  chesscom({ '2026/11': [nov], '2026/12': [dec] })
  const stale = await load(kv)
  expect(stale.savedAt).toBeUndefined()
  expect(stale.cacheWarning).toBe('Chess.com omitted 1 saved game. Saved games are unchanged. Retry later or reload from scratch.')
  expect(await kv.get(key)).toEqual(saved)

  // Fresh again, with a newer game: saved, and nothing is lost.
  chesscom({ '2026/11': [nov], '2026/12': [dec, later, newest] })
  const fresh = await load(kv)
  expect(fresh.savedAt).toBeGreaterThan(0)
  expect(fresh.cacheWarning).toBeUndefined()
  expect(await savedIds(kv)).toEqual([nov, dec, later, newest].map((g) => g.url).sort())
})

it('still saves a Lichess update that does not return an older saved game again', async () => {
  const kv = memoryKV(true)
  const li = (id: string, time: number) => JSON.stringify({
    id, createdAt: time, status: 'resign', variant: 'standard', moves: 'e4 e5',
    players: { white: { user: { name: 'Robin' } }, black: { user: { name: 'Pat' } } },
  })
  const lichess = { provider: 'lichess' as const, username: 'Robin', from: '', to: '' }
  fetcher.mockImplementation(async () => new Response(li('a1', Date.parse('2026-12-01T00:00:00Z')) + '\n'))
  expect((await load(kv, lichess)).savedAt).toBeGreaterThan(0)
  fetcher.mockImplementation(async () => new Response(li('b2', Date.parse('2026-12-02T00:00:00Z')) + '\n'))
  const update = await load(kv, lichess)
  expect(update.cacheWarning).toBeUndefined()
  expect(update.savedAt).toBeGreaterThan(0)
  expect(await savedIds(kv, historyKey(lichess, 'w', true))).toEqual(['a1', 'b2'])
})
