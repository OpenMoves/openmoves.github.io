// After "Delete all data" in another tab, this tab's guarded store refuses every write with a
// StaleDataError. Saving games then has to say that, not blame browser storage, and never call
// games "unchanged" or "kept" when another tab deleted them. Synthetic data only, in memory.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { syncAccount } from '../src/practice/accountHistory'
import { historyKey, replacedElsewhere, type HistoryData } from '../src/practice/gameHistory'
import { loadPublicGames } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'
import { guardStorage } from '../src/storage/generation'
import { memoryKV, StaleDataError } from '../src/storage/kv'
import { deleteAllData } from '../src/storage/reset'

const book = buildRepertoire(parsePgn('1.e4 e5 *').games)
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

function cc(id: number, iso: string) {
  return {
    url: 'https://www.chess.com/game/live/' + id, end_time: Date.parse(iso) / 1000, rules: 'chess',
    white: { username: 'Robin' }, black: { username: 'Pat' }, pgn: '[White "Robin"]\n[Black "Pat"]\n\n1. e4 e5 *',
  }
}
const nov = cc(1, '2026-11-10T12:00:00Z')
const dec = cc(2, '2026-12-02T12:00:00Z')
const later = cc(3, '2026-12-05T12:00:00Z')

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

/** This tab and another one, each with its own guard over the same stored data. */
async function twoTabs() {
  const raw = memoryKV(true)
  const here = await guardStorage(raw, { listen: false })
  const there = await guardStorage(raw, { listen: false })
  const savedKeys = async () => (await raw.keys()).filter((k) => k.startsWith('game-history/'))
  return { raw, here, there, savedKeys }
}

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => vi.unstubAllGlobals())

it('review page: after a deletion in another tab, keeps the results on screen, saves nothing and says why', async () => {
  const { here, there, raw, savedKeys } = await twoTabs()
  chesscom({ '2026/11': [nov], '2026/12': [dec] })
  const load = () => loadPublicGames(query, book, 'w', signal(), undefined, 'recent', undefined, { kv: here.kv, action: 'update' })
  expect((await load()).savedAt).toBeGreaterThan(0)
  expect(((await raw.get<HistoryData>(key + '/games'))?.games ?? []).length).toBe(2)

  await deleteAllData(there.changes, null)
  chesscom({ '2026/11': [nov], '2026/12': [dec, later] })
  const after = await load()
  expect(after.savedAt).toBeUndefined()
  expect(after.cacheWarning).toBe(replacedElsewhere + ' These results weren’t saved. Reload this page to continue.')
  expect(after.cacheWarning).not.toMatch(/browser storage|unchanged/)
  // The comparison is still shown in this tab.
  expect(after.checked).toBe(3)
  // The deletion stands, and this tab now knows it is out of date.
  expect(await savedKeys()).toEqual([])
  expect(here.stale()).not.toBeNull()
})

it('account card: an update after a deletion in another tab is refused as out of date, and saves nothing', async () => {
  const { here, there, savedKeys } = await twoTabs()
  chesscom({ '2026/11': [nov], '2026/12': [dec] })
  expect((await syncAccount(here.kv, account, signal(), () => {})).savedAt).toBeGreaterThan(0)

  await deleteAllData(there.changes, null)
  chesscom({ '2026/11': [nov], '2026/12': [dec, later] })
  // The card turns this into its own message (GameAccount); the error must reach it as is.
  await expect(syncAccount(here.kv, account, signal(), () => {})).rejects.toBeInstanceOf(StaleDataError)
  expect(await savedKeys()).toEqual([])
})
