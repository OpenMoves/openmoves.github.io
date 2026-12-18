import { afterEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import type { GameQuery } from '../src/practice/gameSources'
import { historyInfo, historyKey, removeHistory } from '../src/practice/gameHistory'
import { makeBackup, parseBackup, restoreBackup } from '../src/storage/backup'
import { loadPublicGames, type LoadProgress } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'
import { memoryKV, type KV } from '../src/storage/kv'

const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 Nc6 *').games)
const lichess: GameQuery = { provider: 'lichess', username: 'Wren', from: '', to: '' }
const chesscom: GameQuery = { ...lichess, provider: 'chesscom' }
const base = 'https://api.chess.com/pub/player/wren/games/'
const old = Date.parse('2020-01-03T11:00:00Z')
const latest = Date.parse('2024-02-29T14:00:00Z')

function game(id: number, time: number, moves: string, white = 'Wren', black = 'Robin') {
  return {
    lichess: {
      id: String(id).padStart(8, '0'), createdAt: time, status: 'resign', variant: 'standard', moves,
      players: { white: { user: { name: white } }, black: { user: { name: black } } },
    },
    chesscom: {
      url: 'https://www.chess.com/game/live/' + id, end_time: time / 1000, rules: 'chess',
      white: { username: white }, black: { username: black }, pgn: moves + ' *',
    },
  }
}

type Game = ReturnType<typeof game>
function lichessExport(...games: Game[]) {
  const requests: URL[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(new URL(url))
    return new Response(games.map((g) => JSON.stringify(g.lichess)).join('\n'))
  })
  return requests
}

function chessArchives(archives: Record<string, Game[] | number>) {
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const month = url.slice(base.length)
    requests.push(month)
    if (month === 'archives') return Response.json({ archives: Object.keys(archives).map((m) => base + m) })
    const games = archives[month]
    if (typeof games === 'number') return new Response(null, { status: games })
    return Response.json({ games: games.map((g) => g.chesscom) })
  })
  return requests
}

function scan(kv: KV, query: GameQuery, action: 'saved' | 'update' | 'refresh', options: {
  color?: Color
  book?: typeof rep
  controller?: AbortController
  onProgress?: (progress: LoadProgress) => void
} = {}) {
  const { color = 'w', book = rep, controller = new AbortController(), onProgress } = options
  return loadPublicGames(query, book, color, controller.signal, onProgress, 'recent', undefined, { kv, action }, 5)
}

afterEach(() => vi.unstubAllGlobals())

it('compares saved moves to the current repertoire offline, isolating accounts, providers and Lichess sides', async () => {
  const kv = memoryKV(true)
  const lark = { ...lichess, username: 'Lark' }
  lichessExport(game(1, latest, 'd4'))
  await scan(kv, lichess, 'update')
  lichessExport(game(2, latest, 'g3', 'Lark'))
  await scan(kv, lark, 'update')
  const requests = lichessExport(game(3, latest, 'e4 c5', 'Robin', 'Wren'))
  await scan(kv, lichess, 'update', { color: 'b' })
  expect(requests[0].searchParams.get('color')).toBe('black')
  expect(requests[0].searchParams.has('since')).toBe(false)
  chessArchives({ '2024/02': [game(1, latest, 'c4'), game(4, latest + 1000, 'e4 d5', 'Robin', 'Wren')] })
  await scan(kv, chesscom, 'update')

  const offline = vi.fn().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', offline)
  async function savedMoves(query: GameQuery, color: Color = 'w', book = rep) {
    const result = await scan(kv, query, 'saved', { color, book })
    expect(result).toMatchObject({ checked: 1, partial: '' })
    return result.recent!.groups.flatMap((g) => g.moves.map((m) => m.san))
  }
  expect(await savedMoves({ ...lichess, username: '  WREN ' })).toEqual(['d4'])
  expect(await savedMoves(lichess, 'b')).toEqual(['c5'])
  expect(await savedMoves(lark)).toEqual(['g3'])
  expect(await savedMoves(chesscom)).toEqual(['c4'])
  expect(await savedMoves(chesscom, 'b')).toEqual(['d5'])
  expect(await savedMoves(lichess, 'w', buildRepertoire(parsePgn('1.d4 d5 *').games))).toEqual([])
  expect(offline).not.toHaveBeenCalled()
})

it('updates from the newest Lichess game, keeping older records and deduplicating the overlap by ID', async () => {
  const kv = memoryKV(true)
  const overlap = game(2, latest, 'd4')
  lichessExport(overlap, game(1, old, 'e4'))
  await scan(kv, lichess, 'update')

  // Two different games with identical moves and times still count separately.
  const requests = lichessExport(game(4, latest + 1000, 'e4'), game(3, latest, 'd4'), overlap)
  const updated = await scan(kv, lichess, 'update')
  const since = Number(requests[0].searchParams.get('since'))
  expect(since).toBeGreaterThan(old)
  expect(since).toBeLessThanOrEqual(latest)
  expect(updated).toMatchObject({ checked: 4, partial: '', recent: { encounters: 4 } })
  expect(updated.recent!.groups[0].moves).toEqual([{ san: 'd4', count: 2 }])
  expect(await scan(kv, lichess, 'saved')).toMatchObject({ checked: 4, recent: { encounters: 4 } })

  const full = lichessExport(game(1, old, 'e4'))
  const refreshed = await scan(kv, lichess, 'refresh')
  expect(full[0].searchParams.has('since')).toBe(false)
  expect(refreshed).toMatchObject({ checked: 1, recent: { groups: [] } })
  expect(await scan(kv, lichess, 'saved')).toMatchObject({ checked: 1, recent: { groups: [] } })
})

it('rechecks the latest Chess.com archive and fills new gaps without downloading unchanged months', async () => {
  const kv = memoryKV(true)
  const first = game(1, old, 'd4')
  const second = game(2, latest, 'e4')
  chessArchives({ '2020/01': [first], '2024/02': [second] })
  await scan(kv, chesscom, 'update')
  const requests = chessArchives({
    '2020/01': [first],
    '2022/04': [game(3, Date.parse('2022-04-02T00:00:00Z'), 'd4')],
    '2024/02': [second, game(4, latest + 1000, 'e4')],
  })
  const updated = await scan(kv, chesscom, 'update')
  expect(requests.sort()).toEqual(['2022/04', '2024/02', 'archives'])
  expect(updated).toMatchObject({ checked: 4, partial: '', recent: { encounters: 4 } })
  expect(updated.recent!.groups[0].moves).toEqual([{ san: 'd4', count: 2 }])
  expect(await scan(kv, chesscom, 'saved')).toMatchObject({ checked: 4, recent: { encounters: 4 } })
})

it('keeps the last complete Lichess history when a full reload is cancelled mid-stream', async () => {
  const kv = memoryKV(true)
  lichessExport(game(2, latest, 'e4'), game(1, old, 'e4'))
  await scan(kv, lichess, 'update')
  const controller = new AbortController()
  lichessExport(game(3, latest + 1000, 'd4'), game(2, latest, 'e4'), game(1, old, 'e4'))
  const result = await scan(kv, lichess, 'refresh', {
    controller, onProgress: ({ checked }) => { if (checked === 1) controller.abort() },
  })
  expect(result.partial).toMatch(/cancel/i)
  expect(await scan(kv, lichess, 'saved')).toMatchObject({ checked: 2, partial: '', recent: { groups: [] } })
})

it('does not publish a rate-limited Chess.com refresh as a complete saved history', async () => {
  const kv = memoryKV(true)
  chessArchives({ '2020/01': [game(1, old, 'e4')], '2024/02': [game(2, latest, 'e4')] })
  await scan(kv, chesscom, 'update')
  chessArchives({ '2020/01': 429, '2024/02': [game(3, latest, 'c4')] })
  const partial = await scan(kv, chesscom, 'refresh')
  expect(partial.partial).toMatch(/rate limit/i)
  expect(await scan(kv, chesscom, 'saved')).toMatchObject({ checked: 2, partial: '', recent: { groups: [] } })
})

it('shows updated results even if storage is full and preserves the previous successful save', async () => {
  const kv = memoryKV(true)
  const first = game(1, latest, 'e4')
  lichessExport(first)
  await scan(kv, lichess, 'update')
  const full: KV = { ...kv, async put() { throw new DOMException('Storage full', 'QuotaExceededError') } }
  lichessExport(game(2, latest + 1000, 'd4'), first)
  const updated = await scan(full, lichess, 'update')
  expect(updated.checked).toBe(2)
  expect(updated.cacheWarning).toBeTruthy()
  expect(updated.recent!.groups[0].moves).toEqual([{ san: 'd4', count: 1 }])
  expect(await scan(kv, lichess, 'saved')).toMatchObject({ checked: 1, recent: { groups: [] } })
})

it.each(['lichess', 'chesscom'] as const)('reopens and updates an exact %s date range without leaking records into other dates', async (provider) => {
  const kv = memoryKV(true)
  const day = '2024-02-29'
  const first = game(1, latest, 'd4')
  const second = game(2, latest + 1000, 'e4')
  function compare(date: string, action: 'update' | 'saved') {
    const query = { provider, username: 'Wren', from: date, to: date }
    return loadPublicGames(query, rep, 'w', new AbortController().signal, undefined, 'first', undefined, { kv, action })
  }
  if (provider === 'lichess') lichessExport(first)
  else chessArchives({ '2024/02': [first] })
  await compare(day, 'update')
  const offline = vi.fn().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', offline)
  const saved = await compare(day, 'saved')
  expect(saved.rows).toMatchObject([{ date: day + ' 14:00', result: { kind: 'own' } }])
  expect(offline).not.toHaveBeenCalled()

  if (provider === 'lichess') lichessExport(second, first)
  else chessArchives({ '2024/02': [first, second] })
  const update = await compare(day, 'update')
  expect(update.rows.map((row) => row.result.kind).sort()).toEqual(['covered', 'own'])
  expect((await compare(day, 'saved')).rows).toHaveLength(2)

  const earlier = game(3, old, 'e4 c5')
  if (provider === 'lichess') lichessExport(earlier)
  else chessArchives({ '2020/01': [earlier], '2024/02': [first, second] })
  const other = await compare('2020-01-03', 'update')
  expect(other.rows).toMatchObject([{ date: '2020-01-03 11:00', result: { kind: 'opponent' } }])
})

it('recomputes the last five with fresh encounters, including corrections to matching IDs', async () => {
  const kv = memoryKV(true)
  lichessExport(game(1, latest, 'd4'), game(0, old, 'c4'))
  await scan(kv, lichess, 'update')
  const clean = Array.from({ length: 5 }, (_, i) => game(5 - i, latest + (4 - i) * 1000, 'e4'))
  lichessExport(...clean, clean[0])
  const updated = await scan(kv, lichess, 'update')
  expect(updated).toMatchObject({ checked: 6, recent: { groups: [], encounters: 6 }, skipped: { 'Duplicate games': 1 } })
  expect(await scan(kv, lichess, 'saved')).toMatchObject({ checked: 6, recent: { groups: [] } })
})

it('keeps a capped range separate and can reopen it without silently dropping the limit', async () => {
  const kv = memoryKV(true)
  const range = { ...lichess, from: '2024-02-29', to: '2024-02-29' }
  const games = Array.from({ length: 501 }, (_, i) => game(i + 1, latest - i * 1000, 'd4'))
  lichessExport(...games)
  await scan(kv, lichess, 'update')
  for (const action of ['update', 'saved'] as const) {
    const result = await loadPublicGames(range, rep, 'w', new AbortController().signal, undefined, 'first', undefined, { kv, action })
    expect(result.checked).toBe(500)
    expect(result.partial).toContain('500-game limit')
    expect(result.savedAt).toBeDefined()
  }
  expect((await scan(kv, lichess, 'saved')).checked).toBe(501)
})

it('never uses an interrupted initial scan as a checkpoint', async () => {
  const kv = memoryKV(true)
  const controller = new AbortController()
  const requests = lichessExport(game(2, latest, 'd4'), game(1, old, 'e4'))
  await scan(kv, lichess, 'update', { controller, onProgress: ({ checked }) => { if (checked) controller.abort() } })
  expect(await kv.keys()).toEqual([])
  await expect(scan(kv, lichess, 'saved')).rejects.toThrow(/no saved/i)
  expect((await scan(kv, lichess, 'update')).checked).toBe(2)
  expect(requests).toHaveLength(2)
  expect(requests[1].searchParams.has('since')).toBe(false)
})

it('reports damaged copies and read errors without fetching or overwriting, and permits explicit recovery', async () => {
  const kv = memoryKV(true)
  const key = historyKey(lichess, 'w', true)
  const requests = lichessExport(game(1, latest, 'e4'))
  await scan(kv, lichess, 'update')
  const broken: KV = { ...kv, async get() { throw new Error('Read failed') } }
  await expect(scan(broken, lichess, 'update')).rejects.toThrow(/read saved games/i)
  const info = await historyInfo(kv, key, 'w', true)
  await kv.put({ [key + '/games']: { ...info, games: [] } })
  await expect(scan(kv, lichess, 'saved')).rejects.toThrow(/reload from scratch/i)
  expect(requests).toHaveLength(1)
  await scan(kv, lichess, 'refresh')
  expect((await scan(kv, lichess, 'saved')).checked).toBe(1)
  expect(requests).toHaveLength(2)
})

it('isolates saved games from removal and temporary sessions, and takes them along in backups', async () => {
  const kv = memoryKV(true)
  const key = historyKey(lichess, 'w', true)
  lichessExport(game(1, latest, 'e4'))
  await scan(kv, lichess, 'update')
  const temp = memoryKV()
  expect((await scan(temp, lichess, 'update')).savedAt).toBeUndefined()
  expect(await temp.keys()).toEqual([])
  chessArchives({ '2024/02': [game(1, latest, 'd4')] })
  await scan(kv, chesscom, 'update')
  const backup = parseBackup(JSON.stringify(await makeBackup(kv, null)))
  const chesscomKey = historyKey(chesscom, 'w', true)
  expect(Object.keys(backup.data).sort()).toEqual([chesscomKey, chesscomKey + '/games', key, key + '/games'])
  const copy = memoryKV(true)
  await restoreBackup(copy, null, backup)
  expect((await scan(copy, lichess, 'saved')).checked).toBe(1)
  expect((await scan(copy, chesscom, 'saved')).checked).toBe(1)
  await removeHistory(kv, key)
  expect(await historyInfo(kv, key, 'w', true)).toBeUndefined()
  await expect(scan(kv, lichess, 'saved')).rejects.toThrow(/no saved/i)
  expect((await scan(kv, chesscom, 'saved')).checked).toBe(1)
})

it('preserves completed Chess.com data on a failed archive index or an unexpectedly empty archive', async () => {
  const kv = memoryKV(true)
  chessArchives({ '2020/01': [game(1, old, 'e4')], '2024/02': [game(2, latest, 'd4')] })
  await scan(kv, chesscom, 'update')
  vi.stubGlobal('fetch', async () => { throw new TypeError('Offline') })
  await expect(scan(kv, chesscom, 'update')).rejects.toThrow(/connection/i)
  chessArchives({ '2024/02': [] })
  await expect(scan(kv, chesscom, 'update')).rejects.toThrow(/empty month/i)
  expect((await scan(kv, chesscom, 'saved')).checked).toBe(2)
})

it.each([lichess, chesscom])('streams the chosen limit and reuses every cached game with a new limit ($provider)', async query => {
  const kv = memoryKV(true)
  const games = ['d4', 'e4', 'c4', 'e4'].map((moves, i) => game(i + 1, latest + i * 1000, moves))
  if (query.provider === 'lichess') lichessExport(...games.slice().reverse())
  else chessArchives({ '2024/02': games })
  const signal = new AbortController().signal
  const limits: number[] = []
  const scan = (limit: number, action: 'update' | 'saved') =>
    loadPublicGames(query, rep, 'w', signal, undefined, 'recent', s => limits.push(s.recent!.limit), { kv, action }, limit)
  const initial = await scan(2, 'update')
  expect(limits.length).toBeGreaterThan(0)
  expect(limits.every(limit => limit === 2)).toBe(true)
  expect(initial.recent!.groups[0].encounters).toHaveLength(2)
  expect(initial.recent!.groups[0].moves).toEqual([{ san: 'c4', count: 1 }])
  const offline = vi.fn()
  vi.stubGlobal('fetch', offline)
  expect((await scan(1, 'saved')).recent!.groups).toEqual([])
  const expanded = await scan(10, 'saved')
  expect(expanded.checked).toBe(4)
  expect(expanded.recent!.groups[0].encounters).toHaveLength(4)
  expect(expanded.recent!.groups[0].games).toHaveLength(2)
  expect(offline).not.toHaveBeenCalled()
})
