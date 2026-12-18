import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { readAccount, removeAccount, syncAccount, type Account } from '../src/practice/accountHistory'
import { historyEntries, historyKey, type HistoryData } from '../src/practice/gameHistory'
import { reviewGames } from '../src/practice/reviewGames'
import { buildRepertoire } from '../src/repertoire'
import { memoryKV, type KV } from '../src/storage/kv'

const lichess: Account = { provider: 'lichess', username: 'Robin' }
const chesscom: Account = { provider: 'chesscom', username: 'Robin' }
const book = buildRepertoire(parsePgn('1.e4 e5 *').games)
const jan = Date.parse('2024-01-01T03:00:00Z')
const feb = Date.parse('2024-02-29T23:59:59Z')
const mar = Date.parse('2024-03-01T00:00:00Z')
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const urls = () => fetcher.mock.calls.map(([url]) => new URL(url))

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
const old = game(1, jan)
const newer = game(2, feb, 'd4 d5', 'Pat', 'ROBIN')
const latest = game(3, mar, 'e4 c5')

function exportGames(...games: Sample[]) {
  return new Response(games.map((g) => JSON.stringify(g.li)).join('\n'))
}

function archives(byMonth: Record<string, Sample[] | number>) {
  fetcher.mockImplementation(async (url: string) => {
    if (url === api + 'archives') return Response.json({ archives: Object.keys(byMonth).map((month) => api + month) })
    const month = byMonth[url.slice(api.length)]
    if (typeof month === 'number') return new Response(null, { status: month })
    return Response.json({ games: month.map((g) => g.cc) })
  })
}

const sync = (kv: KV, account = lichess, signal = new AbortController().signal, progress = (_message: string) => {}) =>
  syncAccount(kv, account, signal, progress)

/** A Lichess save by an earlier version: one side's history, or a date range, with no checkpoint. */
async function legacySave(kv: KV, samples: Sample[], range = { from: '', to: '' }) {
  const query = { ...lichess, ...range }
  const all = !range.from
  const games = samples.map(({ li }) => ({
    id: li.id, time: li.createdAt, white: li.players.white.user.name, black: li.players.black.user.name, pgn: li.moves, error: '',
  }))
  await kv.put(historyEntries(historyKey(query, 'w', all), { query, savedAt: Date.now(), count: games.length, limited: false }, games))
}

/** The saved games, reviewed for one side. */
const review = (games: HistoryData['games'], color: 'w' | 'b') =>
  reviewGames([{ account: lichess, games, start: 0, end: Infinity }], book, color, true, new AbortController().signal)

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => vi.unstubAllGlobals())

it('loads both Lichess colors once, reuses the per-side cache offline and updates from the newest boundary', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(newer, old, newer))
  const progress = vi.fn()
  const account = await sync(kv, lichess, undefined, progress)
  expect(account.games.map((g) => g.id)).toEqual(['2', '1'])
  expect(account.games.every((g) => g.line && !g.pgn)).toBe(true)
  expect(account.partial).toBe('')
  expect(progress).toHaveBeenCalledWith(expect.stringMatching(/1 games?/))
  expect(progress).toHaveBeenLastCalledWith('Saving games…')
  expect(urls()).toHaveLength(1)
  expect(urls()[0].searchParams.has('color')).toBe(false)
  expect(urls()[0].searchParams.has('since')).toBe(false)
  expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
  for (const color of ['w', 'b'] as const) expect(await review(account.games, color)).toMatchObject({ checked: 1 })
  expect((await readAccount(kv, { ...lichess, username: '  rOBIN ' }))?.games).toEqual(account.games)
  expect(fetcher).toHaveBeenCalledTimes(1)

  fetcher.mockResolvedValueOnce(exportGames(latest, newer, latest, game(4, feb)))
  const result = await sync(kv)
  expect(urls()).toHaveLength(2)
  expect(urls()[1].searchParams.get('since')).toBe(String(feb - 1))
  expect(urls()[1].searchParams.has('color')).toBe(false)
  expect(result.games.map((g) => g.id)).toEqual(['3', '2', '4', '1'])
  expect(await readAccount(kv, lichess)).toEqual(result)
})

it('recognizes an all-games export with only one color, with no 500-game cap', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(...Array.from({ length: 501 }, (_, i) => game(i, jan + i))))
  expect((await sync(kv)).games).toHaveLength(501)
  expect(await readAccount(kv, lichess)).toMatchObject({ partial: '' })
  fetcher.mockResolvedValueOnce(exportGames())
  expect((await sync(kv)).games).toHaveLength(501)
  expect(urls()[1].searchParams.has('since')).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('verifies all dates and both colors once when a legacy single-color save lacks a checkpoint', async () => {
  const kv = memoryKV(true)
  await legacySave(kv, [old])
  const existing = await readAccount(kv, lichess)
  expect(existing).toMatchObject({ partial: expect.stringMatching(/White/), games: [{ id: '1' }] })
  fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }))
  await expect(sync(kv)).rejects.toThrow(/rate limit/)
  expect(await readAccount(kv, lichess)).toEqual(existing)
  fetcher.mockClear()
  fetcher.mockResolvedValueOnce(exportGames(latest, newer, old))
  expect((await sync(kv)).games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(urls().map((u) => [u.searchParams.get('color'), u.searchParams.get('since')]))
    .toEqual([[null, null]])
  expect((await readAccount(kv, lichess))?.partial).toBe('')
})

it('cancels a stalled first stream without creating an incomplete checkpoint', async () => {
  const kv = memoryKV(true)
  const controller = new AbortController()
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify(old.li) + '\n')) },
    cancel,
  })
  fetcher.mockResolvedValueOnce(new Response(body))
  await expect(sync(kv, lichess, controller.signal, (message) => {
    if (message.endsWith('1 game')) controller.abort()
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalled()
  expect(await kv.keys()).toEqual([])
})

it('shows an existing range as partial and never uses its newest date to skip older games', async () => {
  const kv = memoryKV(true)
  await legacySave(kv, [latest], { from: '2024-03-01', to: '2024-03-01' })
  const partial = await readAccount(kv, lichess)
  expect(partial).toMatchObject({ partial: expect.stringMatching(/range/), games: [{ id: '3' }] })
  await expect(sync(kv)).rejects.toThrow(/connection/)
  expect(await readAccount(kv, lichess)).toEqual(partial)
  fetcher.mockResolvedValueOnce(exportGames())
  await expect(sync(kv)).rejects.toThrow(/omitted/)
  expect(await readAccount(kv, lichess)).toEqual(partial)
  fetcher.mockResolvedValueOnce(exportGames(latest, newer, old))
  expect((await sync(kv)).games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(urls().at(-1)!.searchParams.has('since')).toBe(false)
})

it('uses only new and latest Chess.com archives, merges by game URL, and preserves every earlier month', async () => {
  const kv = memoryKV(true)
  archives({ '2024/01': [old], '2024/02': [newer] })
  const first = await sync(kv, chesscom)
  expect(first.games).toHaveLength(2)
  fetcher.mockClear()
  const duplicate = { ...latest, cc: { ...latest.cc, url: latest.cc.url + '/?tab=analysis' } }
  archives({ '2024/01': 429, '2024/02': [newer], '2024/03': [latest, duplicate] })
  const updated = await sync(kv, chesscom)
  expect(updated.games.map((g) => g.time)).toEqual([mar, feb, jan])
  expect(await readAccount(kv, chesscom)).toEqual(updated)
  expect(urls().map((u) => u.href.slice(api.length))).toEqual(['archives', '2024/03', '2024/02'])
  archives({ '2024/01': [old], '2024/02': 429, '2024/03': [latest], '2024/04': 429 })
  await expect(sync(kv, chesscom)).rejects.toThrow(/rate limit/)
  expect(await readAccount(kv, chesscom)).toEqual(updated)
})

it('isolates usernames and providers, including explicit removal and an empty account', async () => {
  const kv = memoryKV(true)
  const pat = { ...lichess, username: 'Pat' }
  fetcher.mockResolvedValueOnce(exportGames(old))
  const robin = await sync(kv)
  expect(await readAccount(kv, chesscom)).toBeNull()
  expect(await readAccount(kv, pat)).toBeNull()
  archives({ '2024/01': [old] })
  const otherSite = await sync(kv, chesscom)
  fetcher.mockResolvedValueOnce(exportGames(newer))
  const otherName = await sync(kv, pat)
  expect(await readAccount(kv, lichess)).toEqual(robin)
  await removeAccount(kv, lichess)
  expect(await readAccount(kv, lichess)).toBeNull()
  expect(await readAccount(kv, pat)).toEqual(otherName)
  expect(await readAccount(kv, chesscom)).toEqual(otherSite)
  fetcher.mockResolvedValueOnce(exportGames())
  expect(await sync(kv)).toMatchObject({ games: [], savedAt: 0 })
  expect(await readAccount(kv, lichess)).toBeNull()
})

it.each([lichess, chesscom])('protects existing $provider cache on cancellation, network errors, quota and invalid data', async (account) => {
  const kv = memoryKV(true)
  const response = (...games: Sample[]) => account.provider === 'lichess'
    ? fetcher.mockResolvedValueOnce(exportGames(...games))
    : archives(games[0] === old ? { '2024/01': [old] } : { '2024/01': [old], '2024/02': games })
  response(old)
  const prior = await sync(kv, account)
  const abort = new AbortController()
  response(newer)
  await expect(sync(kv, account, abort.signal, (message) => {
    if (message.includes('2 games')) abort.abort()
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(await readAccount(kv, account)).toEqual(prior)
  fetcher.mockRejectedValueOnce(new TypeError('offline'))
  await expect(sync(kv, account)).rejects.toThrow(/connection/)
  fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(sync(kv, account)).rejects.toThrow(/unavailable/)
  response(newer)
  const broken = { ...kv, async put() { throw new Error('Disk full') } }
  await expect(sync(broken, account)).rejects.toThrow(/storage/)
  response(game(2, feb, 'e4 Qz9'))
  await expect(sync(kv, account)).rejects.toThrow(/unchanged/)
  expect(await readAccount(kv, account)).toEqual(prior)
})

it('saves an incomplete first load without a checkpoint, including mixed users and malformed games', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(old, game(2, feb, 'Qz9'), game(3, mar, 'e4', 'Finch', 'Pat')))
  const first = await sync(kv)
  expect(first).toMatchObject({ games: [{ id: '2', error: 'Invalid game or moves' }, { id: '1', error: '' }] })
  expect(first.savedAt).toBeGreaterThan(0)
  expect(first.partial).toBe('Partial history. Lichess returned 1 invalid game record (1 not played by this account). ' +
    'Valid games are saved. Update to retry. Skipped 1 game with unreadable moves.')
  expect(await readAccount(kv, lichess)).toEqual(first)
  fetcher.mockResolvedValueOnce(exportGames(latest))
  const short = await sync(kv)
  expect(urls()[1].searchParams.has('since')).toBe(false)
  expect(short.games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(short.partial).toMatch(/^Partial history\. Lichess omitted 2 saved games\./)
  fetcher.mockResolvedValueOnce(exportGames(latest, game(2, feb, 'Qz9'), old))
  const done = await sync(kv)
  expect(urls()[2].searchParams.has('since')).toBe(false)
  expect(done).toMatchObject({ partial: 'Skipped 1 game with unreadable moves.' })
  expect(await readAccount(kv, lichess)).toEqual(done)
})

it('saves a complete export with an isolated bad PGN, remembers the warning, and excludes that game', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(old, game(2, feb, 'e4 Qz9')))
  const first = await sync(kv)
  expect(first.savedAt).toBeGreaterThan(0)
  expect(first.partial).toMatch(/Skipped 1 game/)
  expect(first.games[0]).toMatchObject({ pgn: 'e4 Qz9', error: 'Invalid game or moves' })
  expect(await readAccount(kv, lichess)).toEqual(first)
  expect(await review(first.games, 'w')).toMatchObject({ received: 2, checked: 1, skipped: { 'Invalid game or moves': 1 } })
  fetcher.mockResolvedValueOnce(exportGames(latest, game(2, feb, 'e4 Qz9')))
  expect((await sync(kv)).games).toHaveLength(3)
  expect(urls().at(-1)!.searchParams.get('since')).toBe(String(feb - 1))
})

it('rejects an all-malformed export or a contradictory update for the same game ID', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(game(1, jan, 'Qz9')))
  await expect(sync(kv)).rejects.toThrow(/invalid/)
  expect(await readAccount(kv, lichess)).toBeNull()
  fetcher.mockResolvedValueOnce(exportGames(old))
  const prior = await sync(kv)
  for (const conflict of [game(1, jan, 'd4', 'Pat', 'Robin'), game(1, jan, '[White "Pat"]\n\n1.e4 *')]) {
    fetcher.mockResolvedValueOnce(exportGames(latest, conflict))
    await expect(sync(kv)).rejects.toThrow(/unchanged/)
    expect(await readAccount(kv, lichess)).toEqual(prior)
  }
})

it('never fetches or overwrites after validation or read errors', async () => {
  const kv = memoryKV(true)
  await expect(sync(kv, { ...chesscom, username: 'a/b' })).rejects.toThrow(/username/)
  const query = { ...lichess, from: '', to: '' }
  const key = historyKey(query, 'w', true)
  await kv.put({ [key]: { query, count: 1, savedAt: 1, limited: false } })
  await expect(sync(kv)).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
  expect(await kv.keys()).toEqual([key])
})

async function changeSave(kv: KV, account: Account, color: 'w' | 'b', alter: (data: HistoryData) => void) {
  const key = historyKey({ ...account, from: '', to: '' }, color, true)
  const data = (await kv.get<HistoryData>(key + '/games'))!
  alter(data)
  const { games, ...info } = data
  await kv.put(historyEntries(key, { ...info, count: games.length }, games))
}

it('repairs a capped full Lichess key without trusting the opposite side as its cursor', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(latest, newer))
  await sync(kv)
  await changeSave(kv, lichess, 'w', (data) => { data.limited = true })
  const partial = await readAccount(kv, lichess)
  expect(partial?.partial).toMatch(/incomplete/)
  fetcher.mockResolvedValueOnce(exportGames(latest, old)).mockResolvedValueOnce(new Response(null, { status: 429 }))
  await expect(sync(kv)).rejects.toThrow(/rate limit/)
  expect(await readAccount(kv, lichess)).toEqual(partial)
  fetcher.mockClear()
  fetcher.mockResolvedValueOnce(exportGames(latest, old, old)).mockResolvedValueOnce(exportGames(newer))
  const result = await sync(kv)
  expect(result.games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(result.partial).toBe('')
  expect(urls().map((u) => [u.searchParams.get('color'), u.searchParams.get('since')]))
    .toEqual([['white', null], ['black', String(mar - 1)]])
  fetcher.mockResolvedValueOnce(exportGames(latest))
  expect((await sync(kv)).games).toEqual(result.games)
  expect(urls().at(-1)!.searchParams.has('color')).toBe(false)
})

it('backfills older games on both legacy sides even with equal timestamps, and never completes from a short export', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(latest, newer))
  await sync(kv)
  for (const side of ['w', 'b'] as const) await changeSave(kv, lichess, side, (data) => { delete data.coverage })
  const partial = await readAccount(kv, lichess)
  expect(partial?.partial).toMatch(/incomplete/)
  fetcher.mockResolvedValueOnce(exportGames(newer))
  await expect(sync(kv)).rejects.toThrow(/omitted 1 saved game/)
  expect(await readAccount(kv, lichess)).toEqual(partial)
  // New games are kept with the omitted one, without a checkpoint.
  fetcher.mockResolvedValueOnce(exportGames(newer, old))
  const short = await sync(kv)
  expect(short.games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(short.partial).toBe('Partial history. Lichess omitted 1 saved game. Valid games are saved. Update to retry.')
  expect(await readAccount(kv, lichess)).toEqual(short)
  fetcher.mockResolvedValueOnce(exportGames(newer, old, latest))
  const result = await sync(kv)
  expect(result.games.map((g) => g.id)).toEqual(['3', '2', '1'])
  expect(result.partial).toBe('')
  expect(urls().every((url) => !url.searchParams.has('since'))).toBe(true)
})

it('tracks older ongoing Lichess games independently of the cursor until finished or aborted', async () => {
  const kv = memoryKV(true)
  const started = { ...old, li: { ...old.li, moves: 'e4', status: 'started' } }
  const aborted = { ...newer, li: { ...newer.li, status: 'aborted' } }
  const created = { ...newer, li: { ...newer.li, status: 'created' } }
  fetcher.mockResolvedValueOnce(exportGames(latest, created, started, started))
  const prior = await sync(kv)
  expect(urls()[0].searchParams.get('ongoing')).toBe('true')
  expect(prior.games.map((game) => game.id)).toEqual(['3'])
  expect(prior.partial).toMatch(/2 unfinished/)
  expect(await readAccount(kv, lichess)).toEqual(prior)
  // A missing ID must not disappear on reload. Aborted games can be retired.
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(aborted))
  const missing = await sync(kv)
  expect(missing.partial).toMatch(/1 unfinished/)
  expect(await readAccount(kv, lichess)).toEqual(missing)
  expect(urls()[1].searchParams.get('since')).toBe(String(mar - 1))
  expect(urls()[2].pathname).toBe('/api/games/export/_ids')
  expect(fetcher.mock.calls[2][1]).toMatchObject({ method: 'POST', credentials: 'omit' })
  expect(String(fetcher.mock.calls[2][1].body).split(',').sort()).toEqual(['1', '2'])
  fetcher.mockResolvedValueOnce(exportGames(game(4, mar + 1000))).mockResolvedValueOnce(new Response(null, { status: 429 }))
  await expect(sync(kv)).rejects.toThrow(/rate limit/)
  expect(await readAccount(kv, lichess)).toEqual(missing)
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(old, old))
  const updated = await sync(kv)
  expect(fetcher.mock.calls.at(-1)![1].body).toBe('1')
  expect(updated.games.map((g) => g.id)).toEqual(['3', '1'])
  expect(updated.partial).toBe('')
  expect(await readAccount(kv, lichess)).toEqual(updated)
  fetcher.mockClear()
  fetcher.mockResolvedValueOnce(exportGames())
  await sync(kv)
  expect(urls()).toHaveLength(1)
})

it('overlaps a slow export start and avoids re-fetching a pending ID resolved by the incremental stream', async () => {
  const kv = memoryKV(true)
  const now = Date.now()
  const started = game(7, now - 45_000)
  const finished = game(8, now - 2000)
  fetcher.mockResolvedValueOnce(exportGames(finished, { ...started, li: { ...started.li, status: 'started' } }))
  await sync(kv)
  fetcher.mockResolvedValueOnce(exportGames(started, finished, started))
  const updated = await sync(kv)
  expect(Number(urls()[1].searchParams.get('since'))).toBeLessThan(now - 60_000)
  expect(urls()).toHaveLength(2)
  expect(updated.partial).toBe('')
  expect(updated.games).toHaveLength(2)
})

it('chunks 301 unfinished IDs, and cancellation during the last lookup preserves the entire checkpoint', async () => {
  const kv = memoryKV(true)
  const active = Array.from({ length: 301 }, (_, i) => game(100 + i, jan + i))
  fetcher.mockResolvedValueOnce(exportGames(latest, ...active.map((g) => ({ ...g, li: { ...g.li, status: 'started' } }))))
  const prior = await sync(kv)
  const abort = new AbortController()
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(...active.slice(0, 300)))
    .mockImplementationOnce(async () => { abort.abort(); return exportGames(active[300]) })
  await expect(sync(kv, lichess, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetcher.mock.calls.slice(-2).map(([, init]) => String(init.body).split(',').length)).toEqual([300, 1])
  expect(await readAccount(kv, lichess)).toEqual(prior)
})

it.each(['limited', 'legacy'])('repairs a %s Chess.com cache including missing months and truncated older months once', async (kind) => {
  const kv = memoryKV(true)
  const extra = game(4, jan + 1000, 'c4', 'Pat', 'Robin')
  archives({ '2024/01': [old], '2024/03': [latest] })
  await sync(kv, chesscom)
  await changeSave(kv, chesscom, 'w', (data) => {
    if (kind === 'limited') data.limited = true
    else delete data.coverage
  })
  const previous = await readAccount(kv, chesscom)
  expect(previous?.partial).toMatch(/incomplete/)
  // A short month is kept and retried. Only the complete new month is trusted.
  archives({ '2024/01': [extra], '2024/02': [newer], '2024/03': [latest] })
  const short = await sync(kv, chesscom)
  expect(short.games).toHaveLength(4)
  expect(short.partial).toMatch(/^Partial history\. Chess\.com omitted 1 saved game\./)
  expect(await readAccount(kv, chesscom)).toEqual(short)
  fetcher.mockClear()
  archives({ '2024/01': [old, extra, extra], '2024/02': [newer], '2024/03': [latest] })
  const updated = await sync(kv, chesscom)
  expect(updated.partial).toBe('')
  expect(updated.games).toHaveLength(4)
  expect(urls().map((u) => u.href.slice(api.length))).toEqual(['archives', '2024/03', '2024/01'])
  fetcher.mockClear()
  await sync(kv, chesscom)
  expect(urls().map((u) => u.href.slice(api.length))).toEqual(['archives', '2024/03'])
})

it('revisits an unsettled Chess.com month after rollover and counts a late finish once by end time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const kv = memoryKV(true)
    vi.setSystemTime(mar + 60_000)
    archives({ '2024/01': [old], '2024/02': [newer], '2024/03': [latest] })
    await sync(kv, chesscom)
    vi.setSystemTime(mar + 2 * 86400_000)
    const daily = game(6, feb - 1000, 'c4 d5', 'Pat', 'Robin')
    Object.assign(daily.cc, { start_time: jan / 1000, url: 'https://www.chess.com/game/daily/6' })
    archives({ '2024/01': 429, '2024/02': [newer, daily], '2024/03': [latest] })
    fetcher.mockClear()
    const result = await sync(kv, chesscom)
    expect(urls().map((u) => u.href.slice(api.length))).toEqual(['archives', '2024/03', '2024/02'])
    expect(result.games.map((g) => g.time)).toEqual([mar, feb, feb - 1000, jan])
    fetcher.mockClear()
    expect((await sync(kv, chesscom)).games).toEqual(result.games)
    expect(urls().map((u) => u.href.slice(api.length))).toEqual(['archives', '2024/03'])
  } finally {
    vi.useRealTimers()
  }
})

it.each([lichess, chesscom])('allows an explicit full recheck for older provider corrections on $provider', async (account) => {
  const kv = memoryKV(true)
  if (account === lichess) fetcher.mockResolvedValueOnce(exportGames(latest, old))
  else archives({ '2024/01': [old], '2024/03': [latest] })
  await sync(kv, account)
  const corrected = game(5, jan + 1000)
  if (account === lichess) fetcher.mockResolvedValueOnce(exportGames(latest, old, corrected))
  else archives({ '2024/01': [old, corrected], '2024/03': [latest] })
  fetcher.mockClear()
  const result = await syncAccount(kv, account, new AbortController().signal, () => {}, true)
  expect(result.games).toHaveLength(3)
  expect(urls().at(-1)!.searchParams.has('since')).toBe(false)
  if (account === chesscom) expect(urls().at(-1)!.pathname.endsWith('2024/01')).toBe(true)
})

it('delivers distinct games before the Lichess response ends and never saves a cancelled stream', async () => {
  const kv = memoryKV(true)
  const controller = new AbortController()
  let input!: ReadableStreamDefaultController<Uint8Array>
  fetcher.mockResolvedValue(new Response(new ReadableStream({ start(c) { input = c } })))
  const batches: string[][] = []
  const running = syncAccount(kv, lichess, controller.signal, () => {}, false,
    games => batches.push(games.map(g => g.id)))
  const send = (...items: Sample[]) => input.enqueue(new TextEncoder().encode(
    items.map(item => JSON.stringify(item.li) + '\n').join('')))
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  send(old, old, latest, newer)
  await vi.waitFor(() => expect(batches).toEqual([['1'], ['3', '2']]))
  expect(await kv.keys()).toEqual([])
  send(game(4, jan))
  controller.abort()
  await expect(running).rejects.toMatchObject({ name: 'AbortError' })
  expect(await kv.keys()).toEqual([])
  expect(batches).toHaveLength(2)
})

it('publishes Chess.com months while loading, guarding a prior cache on late failure', async () => {
  const kv = memoryKV(true)
  archives({ '2024/01': [old] })
  await sync(kv, chesscom)
  const before = await kv.entries()
  const batches: number[] = []
  let finish!: (r: Response) => void
  fetcher.mockImplementation(async url => {
    if (url.endsWith('archives')) return Response.json({ archives: [api + '2024/01', api + '2024/03'] })
    if (url.endsWith('03')) return Response.json({ games: [latest.cc, latest.cc] })
    return new Promise(r => { finish = r })
  })
  const scan = syncAccount(kv, chesscom, new AbortController().signal, () => {}, false,
    games => batches.push(...games.map(g => g.time)))
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect(batches).toEqual([mar])
  expect(await kv.entries()).toEqual(before)
  finish(new Response(null, { status: 429 }))
  await expect(scan).rejects.toThrow('rate limit')
  expect(await kv.entries()).toEqual(before)
})

it.each([lichess, chesscom])('delivers fresh games once during an update for $provider', async account => {
  const kv = memoryKV(true)
  if (account === lichess) fetcher.mockResolvedValue(exportGames(old))
  else archives({ '2024/01': [old] })
  await sync(kv, account)
  if (account === lichess) fetcher.mockResolvedValue(exportGames(latest, latest, newer, old))
  else archives({ '2024/01': [old], '2024/02': [newer], '2024/03': [latest, latest] })
  const fresh: number[] = []
  const result = await syncAccount(kv, account, new AbortController().signal, () => {}, false,
    games => fresh.push(...games.map(g => g.time)))
  expect(fresh).toEqual([mar, feb])
  expect(result.games.map(g => g.time)).toEqual([mar, feb, jan])
  expect(await readAccount(kv, account)).toEqual(result)
})

it('separates eligible games, nonstandard games, proven zero turns and unreadable Lichess data', async () => {
  const kv = memoryKV(true)
  const records = [
    game(1, jan, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O').li,
    { ...game(2, feb, '').li, turns: 0 },
    { ...game(3, feb, 'Qz9').li, variant: 'atomic' },
    { ...game(4, mar).li, moves: undefined },
    game(5, mar, 'e4 e5 Qz9').li,
    game(6, mar, 'e4 e4').li,
    game(7, mar, '').li,
    { ...game(8, mar, '').li, status: 'aborted' },
  ]
  fetcher.mockResolvedValueOnce(new Response(records.map(r => JSON.stringify(r)).join('\n')))
  const result = await sync(kv)
  expect(result.partial).toMatch(/Skipped 4 games with unreadable moves/)
  expect(result.games).toHaveLength(7)
  expect(result.games.find(g => g.id === '1')?.line?.moves.at(-1)).toBe('e1g1O-O')
  expect(result.games.find(g => g.id === '2')?.error).toBe('No moves played')
  expect(result.games.find(g => g.id === '3')?.error).toBe('Non-standard games')
  expect(result.games.filter(g => g.error).every(g => !g.line)).toBe(true)
  expect(await readAccount(kv, lichess)).toEqual(result)
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('checks only older damaged IDs on explicit Lichess updates and keeps unresolved ones flagged', async () => {
  const kv = memoryKV(true)
  const unreadable = game(12345678, jan, 'e4 e5 Qz9')
  fetcher.mockResolvedValueOnce(exportGames(unreadable, latest))
  const first = await sync(kv)
  expect(await readAccount(kv, lichess)).toEqual(first)
  expect(fetcher).toHaveBeenCalledTimes(1)
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames())
  expect((await sync(kv)).partial).toMatch(/Skipped 1 game/)
  expect(urls()[2].pathname).toBe('/api/games/export/_ids')
  expect(fetcher.mock.calls[2][1].body).toBe('12345678')
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(game(12345678, jan)))
  const fixed = await sync(kv)
  expect(fixed.partial).toBe('')
  expect(fixed.games).toHaveLength(2)
  expect(fixed.games.every(g => !!g.line)).toBe(true)
  fetcher.mockResolvedValueOnce(exportGames(latest))
  await sync(kv)
  expect(fetcher).toHaveBeenCalledTimes(6)
})

it('keeps the previous cache when rechecking a damaged game fails', async () => {
  const kv = memoryKV(true)
  fetcher.mockResolvedValueOnce(exportGames(game(12345678, jan, 'Qz9'), latest))
  const first = await sync(kv)
  fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(new Response('', { status: 429 }))
  await expect(sync(kv)).rejects.toThrow(/rate limit/)
  expect(await readAccount(kv, lichess)).toEqual(first)
})

it('revisits an older unreadable Chess.com month but reuses healthy closed archives', async () => {
  const kv = memoryKV(true)
  archives({ '2024/01': [game(1, jan, 'e4 Qz9')], '2024/02': [newer], '2024/03': [latest] })
  expect((await sync(kv, chesscom)).partial).toMatch(/Skipped 1/)
  fetcher.mockClear()
  archives({ '2024/01': [old], '2024/02': [newer], '2024/03': [latest] })
  const result = await sync(kv, chesscom)
  expect(result.partial).toBe('')
  expect(result.games).toHaveLength(3)
  expect(urls().map(u => u.href)).toEqual([api + 'archives', api + '2024/03', api + '2024/01'])
  expect(await readAccount(kv, chesscom)).toEqual(result)
})

it.each([lichess, chesscom])('uses a matching valid duplicate without counting an unreadable copy twice on $provider', async account => {
  const kv = memoryKV(true)
  const broken = game(1, jan, 'd4 Qz9')
  const send = (rows: Sample[]) => {
    if (account.provider === 'lichess') fetcher.mockResolvedValueOnce(exportGames(...rows))
    else archives({ '2024/01': rows.slice().reverse() })
  }
  send([broken, old])
  const saved = await sync(kv, account)
  expect(saved.partial).toBe('')
  expect(saved.games).toHaveLength(1)
  expect(saved.games[0].line?.moves).toEqual(['e2e4e4', 'e7e5e5'])
  send([broken, old])
  expect((await sync(kv, account)).games).toEqual(saved.games)
  send([old, broken])
  const prior = await sync(kv, account)
  expect(prior.games).toEqual(saved.games)
  send([old, game(1, jan, 'e4', 'Robin', 'Other')])
  await expect(sync(kv, account)).rejects.toThrow(/unchanged/)
  expect(await readAccount(kv, account)).toEqual(prior)
})

// Reconciled with partial-history persistence: a first load saves its usable
// games as a partial history, never with a completeness checkpoint.
it('keeps five broken archive rows separate from usable games and never checkpoints their partial save', async () => {
  const kv = memoryKV(true)
  const stored = () => kv.get<{ coverage?: unknown; partial?: unknown }>(historyKey({ ...chesscom, from: '', to: '' }, 'w', true))
  const wrongNames = game(10, jan, '[White "Other"]\n1.e4')
  const badFields = [game(11, jan, 'd4', 'Other', 'Finch'), game(12, 0), game(13, jan)]
  badFields[2].cc.url = ''
  const rows = [old, wrongNames, ...badFields, game(14, jan, 'e4 Qz9'), game(7, jan)]
  archives({ '2024/01': rows })
  const partial = await sync(kv, chesscom)
  expect(partial.savedAt).toBeGreaterThan(0)
  expect(partial.partial).toBe('Partial history. Chess.com returned 4 invalid game records (2 without a valid game ID or date, ' +
    '1 not played by this account, 1 with conflicting player names). Valid games are saved. Update to retry. ' +
    'Skipped 1 game with unreadable moves.')
  // Only the usable games and the unreadable diagnostic, never the four broken rows.
  expect(partial.games.map(g => g.id.split('/').pop()).sort()).toEqual(['1', '14', '7'])
  expect(partial.games.find(g => g.id.endsWith('/14'))?.error).toBe('Invalid game or moves')
  expect((await stored())?.coverage).toBeUndefined()
  expect(await readAccount(kv, chesscom)).toEqual(partial)
  archives({ '2024/01': [old, game(14, jan), game(7, jan)] })
  const good = await sync(kv, chesscom)
  expect(good.partial).toBe('')
  expect((await stored())?.partial).toBeUndefined()
  archives({ '2024/01': rows })
  await expect(sync(kv, chesscom)).rejects.toThrow('Chess.com returned 5 invalid game records (2 without a valid game ID or date, ' +
    '1 not played by this account, 1 with conflicting player names, 1 with unreadable moves). Saved games are unchanged.')
  expect(await readAccount(kv, chesscom)).toEqual(good)
})
