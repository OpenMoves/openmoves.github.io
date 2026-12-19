// An account's saved games: what a load gets, keeps and goes on from. All data here is synthetic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAccount, removeAccount, savedState, SyncStoppedError, syncAccount, type Account } from '../src/practice/accountHistory'
import { historyEntries, historyKey, type HistoryData, type HistoryInfo } from '../src/practice/gameHistory'
import { reviewGames } from '../src/practice/reviewGames'
import { checkBackup, makeBackup, restoreBackup } from '../src/storage/backup'
import { guardStorage } from '../src/storage/generation'
import { memoryKV, StaleDataError, type KV } from '../src/storage/kv'
import { deleteAllData } from '../src/storage/reset'
import { repertoire } from './books'

const lichess: Account = { provider: 'lichess', username: 'Robin' }
const chesscom: Account = { provider: 'chesscom', username: 'Robin' }
const book = repertoire('1.e4 e5 *')
const jan = Date.parse('2024-01-01T03:00:00Z')
const feb = Date.parse('2024-02-29T23:59:59Z')
const mar = Date.parse('2024-03-01T00:00:00Z')
const api = 'https://api.chess.com/pub/player/robin/games/'
const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const urls = () => fetcher.mock.calls.map(([url]) => new URL(url))
const months = () => urls().map((url) => url.href.slice(api.length))
const param = (call: number, name: string) => urls()[call].searchParams.get(name)

function game(id: number | string, time: number, moves = 'e4 e5', white = 'Robin', black = 'Pat') {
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
const status = (sample: Sample, status: string) => ({ ...sample, li: { ...sample.li, status } })
const old = game(1, jan)
const newer = game(2, feb, 'd4 d5', 'Pat', 'Robin')
const latest = game(3, mar, 'c4 e5')
const ids = (games: { id: string }[]) => games.map((g) => g.id.split('/').pop())

const line = (sample: Sample) => JSON.stringify(sample.li) + '\n'
const exportGames = (...games: Sample[]) => new Response(games.map(line).join(''))
/** An export that ends with an error after these games. */
const cutOff = (...games: Sample[]) => {
  let sent = false
  return new Response(new ReadableStream({
    pull(c) {
      if (sent) return c.error(new TypeError('network error'))
      sent = true
      c.enqueue(new TextEncoder().encode(games.map(line).join('')))
    },
  }))
}
/** The archives, each a month's games (oldest first) or an HTTP error. */
function archives(byMonth: Record<string, Sample[] | number>) {
  fetcher.mockImplementation(async (url: string) => {
    if (url === api + 'archives') return Response.json({ archives: Object.keys(byMonth).map((month) => api + month) })
    const month = byMonth[url.slice(api.length)]
    if (typeof month === 'number') return new Response(null, { status: month })
    return Response.json({ games: month.map((g) => g.cc) })
  })
}

const sync = (kv: KV, account = lichess, signal = new AbortController().signal, recheckAll = false) =>
  syncAccount(kv, account, signal, () => {}, recheckAll)
const stored = (kv: KV, account: Account, color: 'w' | 'b' = 'w') =>
  kv.get<HistoryInfo>(historyKey({ ...account, from: '', to: '' }, color, true))
const snapshot = async (kv: KV) => JSON.stringify(await kv.entries())

/** A Lichess save by an earlier version: one side's history, or a date range, with no checkpoint. */
async function legacySave(kv: KV, samples: Sample[], range = { from: '', to: '' }) {
  const query = { ...lichess, ...range }
  const games = samples.map(({ li }) => ({
    id: li.id, time: li.createdAt, white: li.players.white.user.name, black: li.players.black.user.name, pgn: li.moves, error: '',
  }))
  await kv.put(historyEntries(historyKey(query, 'w', !range.from), { query, savedAt: Date.now(), count: games.length, limited: false }, games))
}

beforeEach(() => {
  fetcher.mockReset().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', fetcher)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('loading and updating', () => {
  it('loads both Lichess colors at once, reads them offline and then asks only for newer games', async () => {
    const kv = memoryKV(true)
    expect(await savedState(kv, lichess)).toBeNull()
    fetcher.mockResolvedValueOnce(exportGames(newer, old, newer))
    const first = await sync(kv)
    expect(ids(first.games)).toEqual(['2', '1'])
    expect(first.games.every((g) => g.line && !g.pgn)).toBe(true)
    expect(first.complete).toBe(true)
    expect(await savedState(kv, lichess)).toBe('complete')
    expect([param(0, 'color'), param(0, 'since'), param(0, 'until'), param(0, 'max')]).toEqual([null, null, null, null])
    expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
    for (const color of ['w', 'b'] as const) {
      const review = await reviewGames([{ account: lichess, games: first.games, start: 0, end: Infinity }], book, color, true, new AbortController().signal)
      expect(review).toMatchObject({ checked: 1 })
    }
    expect((await readAccount(kv, { ...lichess, username: '  rOBIN ' }))?.games).toEqual(first.games)

    fetcher.mockResolvedValueOnce(exportGames(latest, newer, latest))
    const second = await sync(kv)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(param(1, 'since')).toBe(String(feb - 1))
    expect(ids(second.games)).toEqual(['3', '2', '1'])
    expect(await readAccount(kv, lichess)).toEqual(second)
  })

  it.each([lichess, chesscom])('writes nothing when $provider has nothing new', async (account) => {
    const kv = memoryKV(true)
    const answer = () => account === lichess ? fetcher.mockResolvedValueOnce(exportGames(latest)) : archives({ '2024/03': [latest] })
    answer()
    const first = await sync(kv, account)
    const before = await snapshot(kv)
    answer()
    expect(await sync(kv, account)).toEqual(first)
    expect(await snapshot(kv)).toBe(before)
  })

  it('asks Chess.com only for new months and those that can still change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(mar + 60_000)
    const kv = memoryKV(true)
    archives({ '2024/01': [old], '2024/02': [newer] })
    await sync(kv, chesscom)
    expect(months()).toEqual(['archives', '2024/02', '2024/01'])
    // February ended a minute before: a late game can still join it.
    vi.setSystemTime(mar + 3 * 86_400_000)
    const daily = game(6, feb - 1000, 'c4 d5', 'Pat', 'Robin')
    archives({ '2024/01': 429, '2024/02': [daily, newer], '2024/03': [latest] })
    fetcher.mockClear()
    const updated = await sync(kv, chesscom)
    expect(months()).toEqual(['archives', '2024/03', '2024/02'])
    expect(ids(updated.games)).toEqual(['3', '2', '6', '1'])
    fetcher.mockClear()
    await sync(kv, chesscom)
    expect(months()).toEqual(['archives', '2024/03'])
  })

  it('gives all games so far, the saved ones first, as more arrive', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(old))
    await sync(kv)
    let input!: ReadableStreamDefaultController<Uint8Array>
    fetcher.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { input = c } })))
    const seen: (string | undefined)[][] = []
    const running = syncAccount(kv, lichess, new AbortController().signal, () => {}, false, (games) => seen.push(ids(games)))
    await vi.waitFor(() => expect(input).toBeDefined())
    input.enqueue(new TextEncoder().encode([latest, latest, newer, old].map(line).join('')))
    await vi.waitFor(() => expect(seen).toEqual([['1'], ['1', '3'], ['1', '3', '2']]))
    input.close()
    expect(ids((await running).games)).toEqual(['3', '2', '1'])
  })

  it('keeps saved games the site no longer returns, and looks at everything again on request', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(latest, old))
    await sync(kv)
    fetcher.mockResolvedValueOnce(exportGames(latest, newer))
    const result = await sync(kv, lichess, undefined, true)
    expect(param(1, 'since')).toBeNull()
    expect(ids(result.games)).toEqual(['3', '2', '1'])
    archives({ '2024/01': [old], '2024/03': [latest] })
    await sync(kv, chesscom)
    fetcher.mockClear()
    await sync(kv, chesscom, undefined, true)
    expect(months()).toEqual(['archives', '2024/03', '2024/01'])
  })

  it('keeps accounts and sites apart, and saves nothing for an account without games', async () => {
    const kv = memoryKV(true)
    const pat = { ...lichess, username: 'Pat' }
    fetcher.mockResolvedValueOnce(exportGames(old))
    await sync(kv)
    expect(await readAccount(kv, chesscom)).toBeNull()
    fetcher.mockResolvedValueOnce(exportGames(newer))
    const other = await sync(kv, pat)
    await removeAccount(kv, lichess)
    expect(await readAccount(kv, lichess)).toBeNull()
    expect(await readAccount(kv, pat)).toEqual(other)
    fetcher.mockResolvedValueOnce(exportGames())
    expect(await sync(kv)).toMatchObject({ games: [], savedAt: 0 })
    expect(await readAccount(kv, lichess)).toBeNull()
  })
})

describe('records that can’t be used', () => {
  it('skips them without losing any other game, on a first load and on an update', async () => {
    const kv = memoryKV(true)
    const noLink = game(11, jan)
    noLink.cc.url = ''
    const odd = [game(10, jan, 'e4', 'Finch', 'Pat'), noLink, game(12, 0), game(13, Date.now() + 3_600_000)]
    archives({ '2024/01': [old, ...odd, game(14, jan, 'e4 Qz9')] })
    const first = await sync(kv, chesscom)
    expect(first.complete).toBe(true)
    expect(ids(first.games).sort()).toEqual(['1', '14'])
    expect(first.games.find((g) => g.id.endsWith('/14'))?.error).toBe('Invalid game or moves')
    archives({ '2024/01': [old], '2024/02': [newer, ...odd], '2024/03': [latest] })
    const updated = await sync(kv, chesscom)
    expect(updated.complete).toBe(true)
    expect(ids(updated.games)).toHaveLength(4)
    expect(await readAccount(kv, chesscom)).toEqual(updated)
  })

  it('takes the names from the site, not from a PGN written before a player changed theirs', async () => {
    const kv = memoryKV(true)
    archives({ '2024/01': [game(1, jan, '[White "RobinOld"]\n[Black "Pat"]\n\n1. e4 e5'), game(2, jan, '[White "Robin"]\n[Black "PatOld"]\n\n1. d4 d5')] })
    const { games } = await sync(kv, chesscom)
    expect(games.map((g) => g.error)).toEqual(['', ''])
    expect(games.map((g) => g.line?.white)).toEqual(['Robin', 'Robin'])
  })

  it('keeps the first good copy of a game, and replaces one without usable moves', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(game(2, feb, 'Qz9'), old, game(1, jan, 'd4', 'Pat', 'Robin')))
    const first = await sync(kv)
    expect(first.games.map((g) => g.error)).toEqual(['Invalid game or moves', ''])
    expect(first.games[1].line?.moves).toEqual(['e2e4e4', 'e7e5e5'])
    fetcher.mockResolvedValueOnce(exportGames(game(2, feb, 'd4')))
    const second = await sync(kv)
    expect(second.games[0]).toMatchObject({ error: '', line: { moves: ['d2d4d4'] } })
  })

  it('tells games without moves, variants and unfinished games from unreadable ones', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(new Response([
      game(1, jan, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O').li,
      // Someone resigned before the first move.
      game(2, feb, '').li,
      { ...game(3, feb, 'Qz9').li, variant: 'atomic' },
      game(4, mar, 'e4 e5 Qz9').li,
      status(game(5, mar, ''), 'aborted').li,
    ].map((r) => JSON.stringify(r)).join('\n') + '\n{broken\n'))
    const { games } = await sync(kv)
    expect(Object.fromEntries(games.map((g) => [g.id, g.error]))).toEqual({
      1: '', 2: 'No moves played', 3: 'Non-standard games', 4: 'Invalid game or moves',
    })
    archives({ '2024/01': [game(1, jan, '[Result "1-0"]\n\n')] })
    expect((await sync(kv, chesscom)).games[0].error).toBe('No moves played')
  })
})

describe('a load that ends early', () => {
  it('keeps the finished Chess.com months and gets only the others next time', async () => {
    const kv = memoryKV(true)
    archives({ '2024/01': [old], '2024/02': 429, '2024/03': [latest] })
    const error = await sync(kv, chesscom).catch((err: unknown) => err) as SyncStoppedError
    expect(error).toBeInstanceOf(SyncStoppedError)
    expect(error).toMatchObject({ message: 'Chess.com rate limit. Wait at least 1 minute before trying again.', tryLater: true })
    expect(error.saved).toMatchObject({ complete: false })
    expect(await readAccount(kv, chesscom)).toEqual(error.saved)
    expect(await savedState(kv, chesscom)).toBe('partial')
    fetcher.mockClear()
    archives({ '2024/01': [old], '2024/02': [newer], '2024/03': 500 })
    const done = await sync(kv, chesscom)
    expect(months()).toEqual(['archives', '2024/02', '2024/01'])
    expect(done.complete).toBe(true)
    expect(ids(done.games)).toEqual(['3', '2', '1'])
    expect((await stored(kv, chesscom))?.partial).toBeUndefined()
  })

  it('goes on with the older Lichess games, after the ones played since', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(cutOff(newer, game(4, feb - 1000)))
    const error = await sync(kv).catch((err: unknown) => err) as SyncStoppedError
    expect(error.message).toMatch(/^Couldn’t reach Lichess/)
    expect(ids(error.saved!.games)).toEqual(['2', '4'])
    expect((await stored(kv, lichess))?.partial).toEqual((await stored(kv, lichess, 'b'))?.partial)
    // Stopped again, among the older ones: both ends are kept.
    fetcher.mockResolvedValueOnce(exportGames(latest, newer)).mockResolvedValueOnce(cutOff(game(4, feb - 1000), game(5, jan + 1000)))
    await expect(sync(kv)).rejects.toThrow(/reach/)
    expect([param(1, 'since'), param(1, 'until')]).toEqual([String(feb - 1), null])
    expect([param(2, 'since'), param(2, 'until')]).toEqual([null, String(feb - 1000 + 1)])
    fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(game(5, jan + 1000), old))
    const done = await sync(kv)
    expect([param(3, 'since'), param(4, 'until')]).toEqual([String(mar - 1), String(jan + 1000 + 1)])
    expect(done.complete).toBe(true)
    expect(ids(done.games)).toEqual(['3', '2', '4', '5', '1'])
  })

  it('saves while it goes, for a page that closes in the middle', async () => {
    const kv = memoryKV(true)
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    let input!: ReadableStreamDefaultController<Uint8Array>
    fetcher.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { input = c } })))
    const abort = new AbortController()
    const running = sync(kv, lichess, abort.signal).catch(() => {})
    const send = (...games: Sample[]) => input.enqueue(new TextEncoder().encode(games.map(line).join('')))
    await vi.waitFor(() => expect(input).toBeDefined())
    send(latest)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await readAccount(kv, lichess)).toBeNull()
    clock = 4000
    send(newer)
    await vi.waitFor(async () => expect(await readAccount(kv, lichess)).toMatchObject({ complete: false, games: [{ id: '3' }] }))
    expect((await stored(kv, lichess))?.partial).toMatchObject({ reached: mar, since: mar })
    abort.abort()
    await running
  })

  it('keeps a complete history complete, with the new games it got', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(old))
    await sync(kv)
    fetcher.mockResolvedValueOnce(cutOff(latest))
    const error = await sync(kv).catch((err: unknown) => err) as SyncStoppedError
    expect(error.saved).toMatchObject({ complete: true, games: [{ id: '3' }, { id: '1' }] })
    expect(await readAccount(kv, lichess)).toEqual(error.saved)
    // Asked again from before the gap.
    fetcher.mockResolvedValueOnce(exportGames(latest, newer))
    expect(ids((await sync(kv)).games)).toEqual(['3', '2', '1'])
    expect(param(2, 'since')).toBe(String(jan - 1))
  })

  it('keeps what it got when you stop it, and what was saved when it gets nothing', async () => {
    const kv = memoryKV(true)
    const abort = new AbortController()
    archives({})
    fetcher.mockImplementation(async (url) => {
      if (url.endsWith('archives')) return Response.json({ archives: [api + '2024/01', api + '2024/03'] })
      if (url.endsWith('03')) return Response.json({ games: [latest.cc] })
      abort.abort()
      return Response.json({ games: [old.cc] })
    })
    await expect(sync(kv, chesscom, abort.signal)).rejects.toThrow('Stopped.')
    const saved = await readAccount(kv, chesscom)
    expect(saved).toMatchObject({ complete: false })
    expect(ids(saved!.games)).toEqual(['3'])
    const before = await snapshot(kv)
    for (const [answer, tryLater] of [[404, false], [503, true]] as const) {
      fetcher.mockImplementation(async () => new Response(null, { status: answer }))
      await expect(sync(kv, chesscom)).rejects.toMatchObject({ tryLater })
      expect(await snapshot(kv)).toBe(before)
    }
  })

  it('reports a storage failure, and leaves the earlier save in place', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(old))
    await sync(kv)
    const before = await snapshot(kv)
    fetcher.mockResolvedValueOnce(exportGames(latest))
    await expect(sync({ ...kv, put: async () => { throw new Error('QuotaExceededError') } })).rejects.toThrow(/browser storage/)
    expect(await snapshot(kv)).toBe(before)
  })
})

describe('games being played', () => {
  it('asks for them again until they end or are gone', async () => {
    const kv = memoryKV(true)
    fetcher.mockResolvedValueOnce(exportGames(latest, status(newer, 'created'), status(old, 'started')))
    const first = await sync(kv)
    expect(param(0, 'ongoing')).toBe('true')
    expect(ids(first.games)).toEqual(['3'])
    fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(status(old, 'started'), status(newer, 'aborted')))
    await sync(kv)
    expect(urls()[2].pathname).toBe('/api/games/export/_ids')
    expect(fetcher.mock.calls[2][1]).toMatchObject({ method: 'POST', credentials: 'omit', body: '2,1' })
    fetcher.mockResolvedValueOnce(exportGames(latest)).mockResolvedValueOnce(exportGames(old))
    expect(ids((await sync(kv)).games)).toEqual(['3', '1'])
    expect(fetcher.mock.calls[4][1].body).toBe('1')
    fetcher.mockClear()
    fetcher.mockResolvedValueOnce(exportGames(status(game(9, mar + 1000), 'started')))
    await sync(kv)
    // Lichess deletes an aborted game: nothing to ask for any more.
    fetcher.mockResolvedValueOnce(exportGames()).mockResolvedValueOnce(exportGames())
    await sync(kv)
    fetcher.mockResolvedValueOnce(exportGames())
    await sync(kv)
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('asks for 300 at a time, and starts the next update before this one began', async () => {
    const kv = memoryKV(true)
    const now = Date.now()
    const active = Array.from({ length: 301 }, (_, i) => status(game(100 + i, jan + i), 'started'))
    fetcher.mockResolvedValueOnce(exportGames(game(8, now - 2000), ...active))
    await sync(kv)
    fetcher.mockResolvedValueOnce(exportGames()).mockResolvedValueOnce(exportGames(...active.slice(0, 300))).mockResolvedValueOnce(exportGames(active[300]))
    await sync(kv)
    expect(Number(param(1, 'since'))).toBeLessThan(now - 60_000)
    expect(fetcher.mock.calls.slice(2).map(([, init]) => String(init.body).split(',').length)).toEqual([300, 1])
  })
})

describe('saved data', () => {
  it.each([['one side', undefined], ['a date range', { from: '2024-01-01', to: '2024-01-01' }]])(
    'loads the whole history once over an earlier save of %s', async (_, range) => {
      const kv = memoryKV(true)
      await legacySave(kv, [old], range)
      expect(await readAccount(kv, lichess)).toMatchObject({ complete: false, games: [{ id: '1' }] })
      fetcher.mockResolvedValueOnce(exportGames(latest, newer))
      const done = await sync(kv)
      expect(ids(done.games)).toEqual(['3', '2', '1'])
      expect(done.complete).toBe(true)
      expect(param(0, 'since')).toBeNull()
    })

  it('goes on from a partial save of an earlier version, trusting only the months it names', async () => {
    const kv = memoryKV(true)
    archives({ '2024/01': 429, '2024/02': [newer], '2024/03': [latest] })
    await sync(kv, chesscom).catch(() => {})
    const key = historyKey({ ...chesscom, from: '', to: '' }, 'w', true)
    const { games, ...info } = (await kv.get<HistoryData>(key + '/games'))!
    const partial = { version: 1 as const, checkedAt: info.savedAt, skipped: { 'not played by this account': 2 }, omitted: 1, stopped: '', months: ['2024/03', 'not a month'] }
    await kv.put(historyEntries(key, { ...info, partial }, games))
    fetcher.mockClear()
    archives({ '2024/01': [old], '2024/02': [newer], '2024/03': 500 })
    expect((await sync(kv, chesscom)).complete).toBe(true)
    expect(months()).toEqual(['archives', '2024/02', '2024/01'])
  })

  it('never fetches or overwrites after a bad name or unreadable saved games', async () => {
    const kv = memoryKV(true)
    await expect(sync(kv, { ...chesscom, username: 'a/b' })).rejects.toThrow(/username/)
    const query = { ...lichess, from: '', to: '' }
    const key = historyKey(query, 'w', true)
    await kv.put({ [key]: { query, count: 1, savedAt: 1, limited: false } })
    await expect(sync(kv)).rejects.toThrow(/Retry or erase/)
    expect(fetcher).not.toHaveBeenCalled()
    expect(await kv.keys()).toEqual([key])
  })

  it('backs up and restores a load that can go on', async () => {
    const kv = memoryKV(true)
    archives({ '2024/01': 429, '2024/03': [latest] })
    await sync(kv, chesscom).catch(() => {})
    const backup = checkBackup(JSON.parse(JSON.stringify(await makeBackup(kv, null))))
    expect(backup.skipped).toEqual([])
    const other = memoryKV(true)
    await restoreBackup(other, null, backup)
    expect(await readAccount(other, chesscom)).toEqual(await readAccount(kv, chesscom))
    expect(await savedState(other, chesscom)).toBe('partial')
  })

  /** This tab and another one, each with its own guard over the same stored data. */
  async function twoTabs() {
    const raw = memoryKV(true)
    return { raw, here: await guardStorage(raw, { listen: false }), there: await guardStorage(raw, { listen: false }) }
  }

  it('can’t save after another tab deleted everything', async () => {
    const { raw, here, there } = await twoTabs()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    fetcher.mockImplementation(async () => { await gate; return exportGames(latest, old) })
    const scan = sync(here.kv)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalled())
    await deleteAllData(there.changes, null)
    release()
    await expect(scan).rejects.toThrow(StaleDataError)
    expect(await readAccount(raw, lichess)).toBeNull()
    here.close()
    there.close()
  })

  it('refuses an update after a deletion in another tab as out of date, and saves nothing', async () => {
    const { raw, here, there } = await twoTabs()
    archives({ '2024/01': [old], '2024/02': [newer] })
    expect((await sync(here.kv, chesscom)).savedAt).toBeGreaterThan(0)

    await deleteAllData(there.changes, null)
    archives({ '2024/01': [old], '2024/02': [newer], '2024/03': [latest] })
    // The account's card turns this into its own message (GameAccount); the error must reach it as is.
    await expect(sync(here.kv, chesscom)).rejects.toBeInstanceOf(StaleDataError)
    expect((await raw.keys()).filter((k) => k.startsWith('game-history/'))).toEqual([])
  })
})
