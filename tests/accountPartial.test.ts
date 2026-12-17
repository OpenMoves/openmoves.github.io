// Partial account histories: validated games from an incomplete scan are saved
// and reused, but never as a complete history. All data here is synthetic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { START_FEN } from '../src/pgn/types'
import { PartialSyncError, readAccount, removeAccount, syncAccount, type Account } from '../src/practice/accountHistory'
import { historyKey, type HistoryData, type HistoryInfo } from '../src/practice/gameHistory'
import { reviewGames } from '../src/practice/reviewGames'
import { buildRepertoire } from '../src/repertoire'
import { checkBackup, makeBackup, restoreBackup } from '../src/storage/backup'
import { guardStorage, type Guard } from '../src/storage/generation'
import { readInventory } from '../src/storage/inventory'
import { memoryKV, StaleDataError, type KV } from '../src/storage/kv'
import { deleteAllData } from '../src/storage/reset'

const robin: Account = { provider: 'chesscom', username: 'Robin' }
const now = Date.parse('2024-04-15T12:00:00Z')
const hour = 3_600_000
const rep = buildRepertoire(parsePgn('1.e4 e5 *').games)

function finalFen(moves: string) {
  const game = moves && parsePgn(moves + ' *').games[0]
  if (!game) return START_FEN
  let node = game.root
  while (node.children.length) node = node.children[0]
  return node.fen
}

interface Options {
  white?: string
  black?: string
  pgnWhite?: string
  pgnBlack?: string
  moves?: string
  url?: string | null
  end?: number
  player?: string
  opponent?: string
}

let serial = 0
/** An archive entry with the corroboration the released Chess.com fix uses. */
function cc(month: string, o: Options = {}) {
  const id = ++serial
  const [year, number] = month.split('/').map(Number)
  const uuid = '00000000-0000-4000-8000-' + String(id).padStart(12, '0')
  const player = o.player ?? 'Robin'
  const opponent = o.opponent ?? 'Pat'
  const white = o.white ?? (id % 2 ? player : opponent)
  const black = o.black ?? (id % 2 ? opponent : player)
  const moves = o.moves ?? '1. e4 e5 2. Nf3 Nc6'
  return {
    ...(o.url !== null && { url: o.url ?? 'https://www.chess.com/game/live/' + id }),
    uuid, rules: 'chess', end_time: (o.end ?? Date.UTC(year, number - 1, 1 + (id % 10), 12)) / 1000,
    white: { username: white }, black: { username: black },
    fen: finalFen(moves),
    pgn: `[White "${o.pgnWhite ?? white}"]\n[Black "${o.pgnBlack ?? black}"]\n[Result "1-0"]\n` +
      `[Link "https://www.chess.com/game/live/${uuid}"]\n\n${moves} 1-0`,
  }
}
type Record = ReturnType<typeof cc>
const good = (month: string, n: number, player?: string) =>
  Array.from({ length: n }, () => cc(month, player ? { player, opponent: 'Robin' } : {}))

type Entry = Record[] | number | (() => Promise<Response>)
const sites: { [name: string]: { [month: string]: Entry } } = {}
const index: { [name: string]: number | undefined } = {}
const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
  const match = /^https:\/\/api\.chess\.com\/pub\/player\/([a-z0-9_-]+)\/games\/(.+)$/.exec(url)
  if (!match) throw new Error('Unexpected request ' + url)
  const [, name, path] = match
  const months = sites[name] ?? {}
  if (path === 'archives') {
    if (index[name]) return new Response(null, { status: index[name] })
    return Response.json({ archives: Object.keys(months).map((m) => `https://api.chess.com/pub/player/${name}/games/${m}`) })
  }
  const entry = months[path]
  if (entry === undefined) throw new Error('Unexpected month ' + url)
  if (typeof entry === 'number') return new Response(null, { status: entry })
  if (typeof entry === 'function') return entry()
  return Response.json({ games: entry })
})
const requested = () => fetcher.mock.calls.map(([url]) => url.replace(/^.*\/games\//, ''))
const sync = (kv: KV, account = robin, signal = new AbortController().signal, recheckAll = false) =>
  syncAccount(kv, account, signal, () => {}, recheckAll)
const stored = (kv: KV, account = robin, color: 'w' | 'b' = 'w') =>
  kv.get<HistoryInfo>(historyKey({ ...account, from: '', to: '' }, color, true))
const snapshot = async (kv: KV) => JSON.stringify(await kv.entries())

beforeEach(() => {
  serial = 0
  for (const key of Object.keys(sites)) delete sites[key]
  for (const key of Object.keys(index)) delete index[key]
  fetcher.mockClear()
  vi.stubGlobal('fetch', fetcher)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Six games a month, plus records with different problems. */
function userHistory() {
  const bad = {
    // The account's own former name is still in the PGN. Nothing proves it is the same player.
    ownRename: cc('2024/01', { pgnWhite: 'RobinOld', white: 'Robin', black: 'Pat' }),
    missingUrl: cc('2024/02', { url: null }),
    otherAccount: cc('2024/02', { white: 'Finch', black: 'Pat' }),
    unreadable: cc('2024/03', { moves: '1. e4 Qz9' }),
    future: cc('2024/04', { end: now + hour }),
  }
  // Covered by the released provider classification fix, so never invalid.
  const renamedOpponent = cc('2024/03', { white: 'Robin', black: 'Wren2', pgnBlack: 'Wren' })
  const noMoves = cc('2024/04', { moves: '' })
  sites.robin = {
    '2024/01': [...good('2024/01', 6), bad.ownRename],
    '2024/02': [...good('2024/02', 6), bad.missingUrl, bad.otherAccount],
    '2024/03': [...good('2024/03', 6), bad.unreadable, renamedOpponent],
    '2024/04': [...good('2024/04', 6), bad.future, noMoves],
  }
  return { bad, renamedOpponent, noMoves }
}

const firstWarning = 'Partial history. Chess.com returned 4 invalid game records (1 dated after this device’s clock, ' +
  '1 not played by this account, 1 with conflicting player names, 1 without a valid game ID or date). ' +
  'Valid games are saved. Update to retry. Skipped 1 game with unreadable moves.'

describe('a first load with invalid records', () => {
  it('saves the validated games, survives reopening and never reads as complete', async () => {
    const kv = memoryKV(true)
    const { bad, renamedOpponent, noMoves } = userHistory()
    const first = await sync(kv)
    expect(first.partial).toBe(firstWarning)
    expect(first.savedAt).toBeGreaterThan(0)
    const ids = first.games.map((g) => g.id)
    // 24 good games, the verified opponent rename, a game without moves and the unreadable diagnostic.
    expect(first.games).toHaveLength(27)
    expect(ids).toContain(renamedOpponent.url)
    expect(first.games.find((g) => g.id === noMoves.url)?.error).toBe('No moves played')
    expect(first.games.find((g) => g.id === bad.unreadable.url)?.error).toBe('Invalid game or moves')
    for (const record of [bad.ownRename, bad.otherAccount, bad.future]) expect(ids).not.toContain(record.url)
    expect(first.games.filter((g) => !g.error).every((g) => g.line)).toBe(true)

    // Reopening the page reads the same partial history.
    expect(await readAccount(kv, robin)).toEqual(first)
    const info = await stored(kv)
    expect(info?.coverage).toBeUndefined()
    expect(info?.partial).toEqual({
      version: 1, checkedAt: now, omitted: 0, stopped: '', months: ['2024/03'],
      skipped: {
        'dated after this device’s clock': 1, 'not played by this account': 1,
        'with conflicting player names': 1, 'without a valid game ID or date': 1,
      },
    })
    const review = await reviewGames([{ account: robin, games: first.games, start: 0, end: Date.now() }],
      rep, 'w', false, new AbortController().signal)
    expect(review.skipped).toMatchObject({ 'Invalid game or moves': 1, 'No moves played': 1 })
    expect(review.checked).toBe(first.games.filter((g) => !g.error && g.white === 'Robin').length)
  })

  it('retries only unsaved and open months, keeps the status partial, then completes once the provider is fixed', async () => {
    const kv = memoryKV(true)
    const { bad } = userHistory()
    const first = await sync(kv)
    fetcher.mockClear()

    // Two hours later the late record is valid. The other three still are not.
    vi.setSystemTime(now + 2 * hour)
    const retry = await sync(kv)
    // Reconciled: 2024/03 holds the unreadable diagnostic, so it is revisited (Review warnings rule).
    expect(requested()).toEqual(['archives', '2024/04', '2024/03', '2024/02', '2024/01'])
    expect(retry.games).toHaveLength(28)
    expect(retry.games.map((g) => g.id)).toContain(bad.future.url)
    expect(retry.partial).toBe('Partial history. Chess.com returned 3 invalid game records (1 not played by this account, ' +
      '1 with conflicting player names, 1 without a valid game ID or date). Valid games are saved. Update to retry. ' +
      'Skipped 1 game with unreadable moves.')
    expect(retry.savedAt).toBeGreaterThan(first.savedAt)
    expect(await readAccount(kv, robin)).toEqual(retry)
    expect((await stored(kv))?.partial?.months).toEqual(['2024/03'])

    // The provider corrects its records. Nothing about the saved months is assumed.
    const months = sites.robin as { [month: string]: Record[] }
    months['2024/01'] = months['2024/01'].map((g) => g === bad.ownRename ? { ...g, pgn: g.pgn.replace('RobinOld', 'Robin') } : g)
    months['2024/02'] = months['2024/02'].filter((g) => g !== bad.missingUrl && g !== bad.otherAccount)
      .concat({ ...bad.missingUrl, url: 'https://www.chess.com/game/live/9001' })
    fetcher.mockClear()
    const fixed = await sync(kv)
    expect(requested()).toEqual(['archives', '2024/04', '2024/03', '2024/02', '2024/01'])
    expect(fixed.games).toHaveLength(30)
    expect(fixed.partial).toBe('Skipped 1 game with unreadable moves.')
    expect((await stored(kv))?.coverage).toMatchObject({ version: 1, scope: 'both' })
    expect((await stored(kv))?.partial).toBeUndefined()
    expect(await readAccount(kv, robin)).toEqual(fixed)

    // A complete history updates incrementally as before.
    fetcher.mockClear()
    expect((await sync(kv)).games).toEqual(fixed.games)
    expect(requested()).toEqual(['archives', '2024/04', '2024/03'])
  })

  it('rechecks every month on request and still never upgrades with failures', async () => {
    const kv = memoryKV(true)
    userHistory()
    await sync(kv)
    fetcher.mockClear()
    const result = await sync(kv, robin, undefined, true)
    expect(requested()).toEqual(['archives', '2024/04', '2024/03', '2024/02', '2024/01'])
    expect(result.partial).toBe(firstWarning)
    expect((await stored(kv))?.coverage).toBeUndefined()
  })

  it('does not trust a month that closed less than a day before it was fetched', async () => {
    const kv = memoryKV(true)
    vi.setSystemTime(Date.parse('2024-03-31T23:00:00Z'))
    sites.robin = {
      '2024/02': [...good('2024/02', 2), cc('2024/02', { white: 'Finch', black: 'Pat' })],
      '2024/03': good('2024/03', 2),
    }
    await sync(kv)
    // 2024/03 was still open: it is not in the ledger even though it was clean.
    expect((await stored(kv))?.partial?.months).toEqual([])
    sites.robin['2024/04'] = [cc('2024/04', { end: Date.parse('2024-04-01T06:00:00Z') })]
    vi.setSystemTime(Date.parse('2024-04-01T12:00:00Z'))
    fetcher.mockClear()
    await sync(kv)
    expect(requested()).toEqual(['archives', '2024/04', '2024/03', '2024/02'])
    expect((await stored(kv))?.partial?.months).toEqual([])
    vi.setSystemTime(Date.parse('2024-04-03T12:00:00Z'))
    fetcher.mockClear()
    await sync(kv)
    expect(requested()).toEqual(['archives', '2024/04', '2024/03', '2024/02'])
    expect((await stored(kv))?.partial?.months).toEqual(['2024/03'])
    fetcher.mockClear()
    await sync(kv)
    expect(requested()).toEqual(['archives', '2024/04', '2024/02'])
  })

  it('keeps an unreadable first-load game when every other problem is resolved', async () => {
    const kv = memoryKV(true)
    const otherAccount = cc('2024/02', { white: 'Finch', black: 'Pat' })
    const unreadable = cc('2024/03', { moves: '1. e4 Qz9' })
    sites.robin = { '2024/02': [...good('2024/02', 2), otherAccount], '2024/03': [...good('2024/03', 2), unreadable] }
    expect((await sync(kv)).partial).toMatch(/^Partial history\..* Skipped 1 game with unreadable moves\.$/)
    sites.robin['2024/02'] = (sites.robin['2024/02'] as Record[]).filter((g) => g !== otherAccount)
    const done = await sync(kv)
    expect(done.partial).toBe('Skipped 1 game with unreadable moves.')
    expect((await stored(kv))?.coverage).toBeDefined()
  })

  it('still rejects a load without any usable game', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/02': [cc('2024/02', { white: 'Finch', black: 'Pat' }), cc('2024/02', { moves: '1. Qz9' })] }
    await expect(sync(kv)).rejects.toThrow('Chess.com returned 2 invalid game records (1 not played by this account, 1 with unreadable moves). No games saved.')
    expect(await kv.keys()).toEqual([])
  })
})

describe('interruptions', () => {
  it('saves the finished months when the provider stops, then continues from there', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/01': good('2024/01', 2), '2024/02': 429, '2024/03': good('2024/03', 2), '2024/04': good('2024/04', 2) }
    const error = await sync(kv).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(PartialSyncError)
    const { message, saved } = error as PartialSyncError
    expect(message).toBe('Chess.com rate limit. Wait at least 1 minute before trying again.')
    expect(saved.games).toHaveLength(4)
    expect(saved.partial).toBe('Partial history. Loading stopped: Chess.com rate limit. Wait at least 1 minute before trying again. ' +
      'Valid games are saved. Update to continue.')
    expect(await readAccount(kv, robin)).toEqual(saved)
    expect((await stored(kv))?.partial?.months).toEqual(['2024/03'])

    // A failure before anything new leaves the partial save as it was.
    const before = await snapshot(kv)
    index.robin = 503
    await expect(sync(kv)).rejects.toThrow('Chess.com returned HTTP 503. Try again later.')
    expect(await snapshot(kv)).toBe(before)
    delete index.robin

    sites.robin['2024/02'] = good('2024/02', 2)
    fetcher.mockClear()
    const done = await sync(kv)
    expect(requested()).toEqual(['archives', '2024/04', '2024/02', '2024/01'])
    expect(done).toMatchObject({ partial: '' })
    expect(done.games).toHaveLength(8)
  })

  it('never writes after cancellation, on a first load or a retry', async () => {
    const kv = memoryKV(true)
    const abort = new AbortController()
    sites.robin = {
      '2024/03': [...good('2024/03', 2), cc('2024/03', { url: null })],
      '2024/04': async () => { abort.abort(); return Response.json({ games: good('2024/04', 2) }) },
    }
    await expect(sync(kv, robin, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await kv.keys()).toEqual([])
    sites.robin['2024/04'] = good('2024/04', 2)
    const partial = await sync(kv)
    expect(partial.partial).toMatch(/^Partial history\./)
    const before = await snapshot(kv)
    const retry = new AbortController()
    sites.robin['2024/05'] = async () => { retry.abort(); return Response.json({ games: good('2024/05', 1) }) }
    vi.setSystemTime(Date.parse('2024-05-20T00:00:00Z'))
    await expect(sync(kv, robin, retry.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await snapshot(kv)).toBe(before)
    expect(await readAccount(kv, robin)).toEqual(partial)
  })

  it('reports a storage failure and leaves the earlier save in place', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/03': [...good('2024/03', 2), cc('2024/03', { url: null })] }
    const broken: KV = { ...kv, put: async () => { throw new Error('QuotaExceededError') } }
    await expect(sync(broken)).rejects.toThrow('Couldn’t save games. Check browser storage. Earlier saves are unchanged.')
    expect(await kv.keys()).toEqual([])
    const partial = await sync(kv)
    // A new month is finished before the provider stops: worth saving, but the write fails.
    sites.robin['2024/04'] = good('2024/04', 1)
    sites.robin['2024/03'] = 429
    vi.setSystemTime(Date.parse('2024-04-20T00:00:00Z'))
    const before = await snapshot(kv)
    // The stop reason and the storage failure are both reported.
    await expect(sync({ ...kv, put: broken.put })).rejects.toThrow(
      'Chess.com rate limit. Wait at least 1 minute before trying again. Couldn’t save games. Check browser storage. Earlier saves are unchanged.')
    expect(await snapshot(kv)).toBe(before)
    expect(await readAccount(kv, robin)).toEqual(partial)
  })
})

describe('earlier saves', () => {
  it('never replaces a complete history with a partial scan', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/03': good('2024/03', 2) }
    const complete = await sync(kv)
    expect(complete.partial).toBe('')
    sites.robin['2024/04'] = [...good('2024/04', 2), cc('2024/04', { white: 'Finch', black: 'Pat' })]
    const before = await snapshot(kv)
    await expect(sync(kv)).rejects.toThrow('Chess.com returned 1 invalid game record (1 not played by this account). Saved games are unchanged.')
    sites.robin['2024/04'] = 429
    await expect(sync(kv)).rejects.toThrow(/rate limit/)
    expect(await snapshot(kv)).toBe(before)
    expect(await readAccount(kv, robin)).toEqual(complete)
  })

  it('keeps saved games that a retried month no longer returns, and rejects a changed record', async () => {
    const kv = memoryKV(true)
    const kept = cc('2024/02')
    const changed = cc('2024/02')
    sites.robin = { '2024/02': [kept, changed, cc('2024/02', { url: null })], '2024/03': good('2024/03', 1) }
    const first = await sync(kv)
    expect(first.games).toHaveLength(3)
    sites.robin['2024/02'] = [{ ...changed, end_time: changed.end_time + 60 }, ...good('2024/02', 1)]
    const retry = await sync(kv)
    expect(retry.games.map((g) => g.id)).toEqual(expect.arrayContaining([kept.url, changed.url]))
    expect(retry.games).toHaveLength(4)
    expect(retry.games.find((g) => g.id === changed.url)?.time).toBe(changed.end_time * 1000)
    expect(retry.partial).toBe('Partial history. Chess.com returned 1 invalid game record (1 different from the saved copy). ' +
      'Chess.com omitted 1 saved game. Valid games are saved. Update to retry.')
    expect((await stored(kv))?.partial?.months).toEqual(['2024/03'])
  })

  it('treats a damaged ledger as partial with no trusted month', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/02': [...good('2024/02', 2), cc('2024/02', { url: null })], '2024/03': good('2024/03', 2) }
    await sync(kv)
    const key = historyKey({ ...robin, from: '', to: '' }, 'w', true)
    const data = (await kv.get<HistoryData>(key + '/games'))!
    const partial = { ...data.partial!, months: ['2024/02', 'not a month'] }
    const { games, ...info } = data
    await kv.put({ [key]: { ...info, partial }, [key + '/games']: { ...info, partial, games } })
    expect((await readAccount(kv, robin))?.partial).toBe('Partial history. Valid games are saved. Update to retry.')
    fetcher.mockClear()
    await sync(kv)
    expect(requested()).toEqual(['archives', '2024/03', '2024/02'])
  })

  it('writes no completeness checkpoint with a partial save', async () => {
    // Without coverage, any version treats the save as unverified: a full scan and no cursor.
    const kv = memoryKV(true)
    sites.robin = { '2024/02': [...good('2024/02', 2), cc('2024/02', { url: null })] }
    await sync(kv)
    const info = await stored(kv)
    expect(info).toMatchObject({ limited: false, count: 2 })
    expect(info && 'coverage' in info).toBe(false)
  })
})

describe('boundaries, backups and other tabs', () => {
  it('keeps accounts and sites apart, and removal only affects one account', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/03': [...good('2024/03', 2), cc('2024/03', { url: null })] }
    sites.pat = { '2024/03': good('2024/03', 3, 'pat') }
    const pat = { provider: 'chesscom', username: 'pat' } as const
    const robinPartial = await sync(kv)
    const patFull = await sync(kv, pat)
    expect(patFull.partial).toBe('')
    expect(await readAccount(kv, { ...robin, provider: 'lichess' })).toBeNull()
    expect(await readAccount(kv, robin)).toEqual(robinPartial)
    await removeAccount(kv, robin)
    expect(await readAccount(kv, robin)).toBeNull()
    expect(await readAccount(kv, pat)).toEqual(patFull)
  })

  it('saves a Lichess partial on both sides and scans it again in full', async () => {
    const kv = memoryKV(true)
    const lichess = { provider: 'lichess', username: 'Robin' } as const
    const line = (id: string, time: number, white: string, black: string) => JSON.stringify({
      id, createdAt: time, status: 'resign', variant: 'standard', moves: 'e4 e5',
      players: { white: { user: { name: white } }, black: { user: { name: black } } },
    })
    const body = [line('aaaa1111', now - 3 * hour, 'Robin', 'Pat'), line('bbbb2222', now - 2 * hour, 'Pat', 'Robin'),
      line('cccc3333', now - hour, 'Finch', 'Pat')].join('\n')
    fetcher.mockImplementationOnce(async () => new Response(body)).mockImplementationOnce(async () => new Response(body))
    const first = await sync(kv, lichess)
    expect(first.partial).toBe('Partial history. Lichess returned 1 invalid game record (1 not played by this account). ' +
      'Valid games are saved. Update to retry.')
    expect((await stored(kv, lichess, 'w'))?.partial).toEqual((await stored(kv, lichess, 'b'))?.partial)
    expect((await stored(kv, lichess, 'b'))?.partial?.months).toEqual([])
    expect(await readAccount(kv, lichess)).toEqual(first)
    expect(await readAccount(kv, robin)).toBeNull()
    fetcher.mockClear()
    await sync(kv, lichess)
    const url = new URL(fetcher.mock.calls[0][0])
    expect([url.searchParams.get('since'), url.searchParams.get('color')]).toEqual([null, null])
  })

  it('backs up, restores, lists and deletes a partial history', async () => {
    const kv = memoryKV(true)
    sites.robin = { '2024/03': [...good('2024/03', 2), cc('2024/03', { url: null })] }
    const partial = await sync(kv)
    const backup = checkBackup(JSON.parse(JSON.stringify(await makeBackup(kv, null))))
    expect(backup.skipped).toEqual([])
    const other = memoryKV(true)
    await restoreBackup(other, null, backup)
    expect(await readAccount(other, robin)).toEqual(partial)
    expect((await readInventory(other, null)).games).toEqual([{ provider: 'chesscom', username: 'robin', games: 2 }])
    await deleteAllData(other, null)
    expect(await readAccount(other, robin)).toBeNull()
  })

  describe('generation fencing', () => {
    const guards: Guard[] = []
    let n = 0
    const tab = async (raw: KV) => {
      const guard = await guardStorage(raw, { channel: 'openmoves-partial-test-' + n })
      guards.push(guard)
      return guard
    }
    afterEach(() => {
      for (const guard of guards.splice(0)) guard.close()
      n++
    })

    it.each(['deleted', 'restored'] as const)('a scan that started before data was %s cannot save', async (reason) => {
      const raw = memoryKV(true)
      const here = await tab(raw)
      const other = await tab(raw)
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      sites.robin = {
        '2024/03': async () => { await gate; return Response.json({ games: [...good('2024/03', 2), cc('2024/03', { url: null })] }) },
      }
      const scan = sync(here.kv)
      await vi.waitFor(() => expect(requested()).toContain('2024/03'))
      let restored = ''
      if (reason === 'deleted') {
        await deleteAllData(other.changes, null, () => other.announce('deleted'))
      } else {
        const source = memoryKV(true)
        sites.pat = { '2024/03': good('2024/03', 1, 'pat') }
        await sync(source, { provider: 'chesscom', username: 'pat' })
        await restoreBackup(other.changes, null, checkBackup(JSON.parse(JSON.stringify(await makeBackup(source, null)))))
        other.announce('restored')
        restored = await snapshot(raw)
      }
      release()
      await expect(scan).rejects.toThrow(StaleDataError)
      expect(await readAccount(raw, robin)).toBeNull()
      if (restored) expect(await snapshot(raw)).toBe(restored)
      else expect((await raw.keys()).filter((key) => key.startsWith('game-history/'))).toEqual([])
    })
  })
})
