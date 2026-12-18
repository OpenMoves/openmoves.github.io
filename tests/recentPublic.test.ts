import { afterEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Provider } from '../src/practice/gameSources'
import { loadPublicGames, type LoadProgress, type PublicSnapshot } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'

const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 Nc6 *').games)
const base = 'https://api.chess.com/pub/player/wren/games/'
const feb = Date.parse('2024-02-29T10:00:00Z')
const old = Date.parse('2020-01-08T10:00:00Z')
const providers = ['lichess', 'chesscom'] as const

function sample(id: number, moves: string, time = feb + id * 1000, otherSide = false) {
  const white = otherSide ? 'Pat' : 'Wren'
  const black = otherSide ? 'Wren' : 'Pat'
  return {
    lichess: {
      id: String(id), createdAt: time, status: 'mate', variant: 'standard', moves,
      players: { white: { user: { name: white } }, black: { user: { name: black } } },
    },
    chesscom: {
      url: 'https://www.chess.com/game/live/' + id, end_time: time / 1000, rules: 'chess',
      white: { username: white }, black: { username: black },
      pgn: '[Date "2019.12.01"]\n\n' + moves + ' *',
    },
  }
}

type Sample = ReturnType<typeof sample>
function history(provider: Provider, latest: Sample[], earlier: Sample[] = []) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if (provider === 'lichess')
      return new Response([...latest, ...earlier].map((g) => JSON.stringify(g.lichess)).join('\n'))
    const url = new Request(input).url
    if (url === base + 'archives')
      return Response.json({ archives: [base + '2020/01', base + '2024/02'] })
    const games = url.endsWith('/2024/02') ? latest : earlier
    return Response.json({ games: games.map((g) => g.chesscom).reverse() })
  })
}

function scan(provider: Provider, controller = new AbortController(), onProgress?: (p: LoadProgress) => void) {
  // A range left over from the other view must never constrain a full-history check.
  const query = { provider, username: 'Wren', from: '2024-02-29', to: '2024-02-29' }
  return loadPublicGames(query, rep, 'w', controller.signal, onProgress, 'recent', undefined, undefined, 5)
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['recent', 'first'] as const)('streams immutable %s Lichess results through stalls and cancellation', async (mode) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const controller = new AbortController()
  let stream!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { stream = c } })
  vi.stubGlobal('fetch', async () => new Response(body))
  const snapshots: PublicSnapshot[] = []
  const query = { provider: 'lichess', username: 'Wren', from: '2024-02-29', to: '2024-02-29' } as const
  const pending = loadPublicGames(query, rep, 'w', controller.signal, undefined, mode, (s) => snapshots.push(s), undefined, 5)
  const send = (...games: Sample[]) => {
    const chunk = games.map((game) => JSON.stringify(game.lichess) + '\n').join('')
    stream.enqueue(new TextEncoder().encode(chunk))
  }

  send(sample(8, 'e4', feb, true), sample(7, 'd4'), sample(6, 'e4 e5 Bc4'), sample(6, 'e4 e5 Bc4'))
  await vi.advanceTimersByTimeAsync(0)
  expect(snapshots).toHaveLength(1)
  const first = snapshots[0]
  expect(first).toMatchObject({ checked: 1, received: 2, skipped: { 'You played Black': 1 } })
  // No further game arrives. The remainder of the burst must still appear.
  await vi.advanceTimersByTimeAsync(1000)
  expect(snapshots).toHaveLength(2)
  const next = snapshots[1]
  expect(next).toMatchObject({ checked: 2, received: 4, skipped: { 'Duplicate games': 1 } })
  send(sample(5, 'c4'), sample(4, 'e4'))
  await vi.advanceTimersByTimeAsync(5)
  controller.abort()
  const result = await pending
  expect(result).toMatchObject({ checked: 4, received: 6, partial: expect.stringMatching(/cancel/i) })
  expect(vi.getTimerCount()).toBe(0)
  const calls = snapshots.length
  await vi.advanceTimersByTimeAsync(1000)
  expect(snapshots).toHaveLength(calls)
  expect(first.skipped).toEqual({ 'You played Black': 1 })
  if (mode === 'recent') {
    expect(first.recent!.groups).toHaveLength(1)
    expect(first.recent!.groups[0].encounters).toHaveLength(1)
    expect(next.recent!.groups).toHaveLength(2)
    expect(next.recent!.groups[0].encounters).toHaveLength(2)
    expect(result.recent!.groups[0].encounters).toHaveLength(4)
    expect(result.recent!.groups[1]).toBe(next.recent!.groups[1])
  } else {
    expect(first.rows).toHaveLength(1)
    expect(next.rows).toHaveLength(2)
    expect(result.rows).toHaveLength(4)
  }
})

it('replaces provisional recent departures on successful completion with no late callbacks', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const snapshots: PublicSnapshot[] = []
  // A more recent run of prepared moves can arrive after an older departure.
  history('lichess', [sample(1, 'd4'), ...Array.from({ length: 5 }, (_, i) => sample(2 + i, 'e4'))])
  const query = { provider: 'lichess', username: 'Wren', from: '', to: '' } as const
  const result = await loadPublicGames(query, rep, 'w', new AbortController().signal, undefined, 'recent',
    (s) => snapshots.push(s), undefined, 5)
  expect(result).toMatchObject({ partial: '', checked: 6, recent: { encounters: 6, groups: [] } })
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(1000)
  expect(snapshots).toHaveLength(1)
  expect(snapshots[0].recent!.groups[0].moves).toEqual([{ san: 'd4', count: 1 }])
})

it('shows black positions between Chess.com archives and preserves them through a 429', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const snapshots: PublicSnapshot[] = []
  let release!: (response: Response) => void
  const older = new Promise<Response>((resolve) => { release = resolve })
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === base + 'archives') return Response.json({ archives: [base + '2020/01', base + '2024/02'] })
    if (url.endsWith('2024/02')) return Response.json({
      games: [sample(1, 'e4 e5 Nf3 d6', feb, true).chesscom, sample(2, 'e4 c5', feb + 1000, true).chesscom],
    })
    return older
  })
  const query = { provider: 'chesscom', username: 'Wren', from: '', to: '' } as const
  const pending = loadPublicGames(query, rep, 'b', new AbortController().signal, undefined, 'recent', (s) => snapshots.push(s), undefined, 5)
  await vi.advanceTimersByTimeAsync(1000)
  expect(snapshots.map((s) => s.checked)).toEqual([1, 2])
  expect(snapshots[1].recent!.groups.map((group) => group.moves[0].san)).toEqual(['c5', 'd6'])
  release(new Response(null, { status: 429 }))
  const result = await pending
  expect(result.partial).toMatch(/rate limit/i)
  expect(result.recent).toEqual(snapshots[1].recent)
  expect(snapshots[1].partial).toBe('')
})

it.each(providers)('keeps a rare %s position beyond game 500 while a common position becomes clean', async (site) => {
  const latest = Array.from({ length: 500 }, (_, i) => sample(500 - i, 'e4'))
  history(site, latest, [
    sample(501, 'e4 e5 Nf3', old + 2000),
    sample(502, 'e4 e5 Bc4', old + 1000),
    sample(503, 'd4', old),
  ])
  const progress = vi.fn()
  const result = await scan(site, undefined, progress)
  expect(result).toMatchObject({ checked: 503, received: 503, skipped: {}, partial: '', rows: [] })
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ checked: 503, received: 503 }))
  expect(result.recent).toMatchObject({ positions: 2, encounters: 505 })
  const groups = result.recent!.groups
  expect(groups).toHaveLength(1)
  expect(groups[0].moves).toEqual([{ san: 'Bc4', count: 1 }])
  expect(groups[0].games).toHaveLength(1)
  expect(groups[0].encounters).toMatchObject([
    { date: expect.stringContaining('2020-01-08'), result: { kind: 'prepared', played: { san: 'Nf3' } } },
    { date: expect.stringContaining('2020-01-08'), result: { kind: 'own', played: { san: 'Bc4' } } },
  ])
})

it.each(providers)('uses precise %s timestamps and skips duplicates, invalid moves and the other side', async (site) => {
  // All six encounters fall in a single minute, delivered out of order. Duplicating
  // the newest match would push the d4 deviation out of the five.
  const games = ['g3', 'd4', 'e4', 'c4', 'e4', 'e4'].map((moves, i) => sample(i + 1, moves))
  history(site, [...[5, 0, 3, 5, 1, 4, 2].map((i) => games[i]), sample(7, 'e4 Qz9'), sample(8, 'b3', feb + 8000, true)])
  const result = await scan(site)
  expect(result).toMatchObject({ received: 9, checked: 6, recent: { positions: 1, encounters: 6 } })
  expect(Object.values(result.skipped)).toEqual([1, 1, 1])
  expect(result.partial).toMatch(/skipped/i)
  const [group] = result.recent!.groups
  expect(group.encounters?.map(({ result }) => 'played' in result && result.played.san))
    .toEqual(['e4', 'e4', 'c4', 'e4', 'd4'])
  expect(group.games).toHaveLength(2)
  expect(group.moves).toEqual(expect.arrayContaining([{ san: 'c4', count: 1 }, { san: 'd4', count: 1 }]))
})

it.each(providers)('marks interrupted %s scans partial and keeps only completed encounters', async (site) => {
  history(site, [sample(2, 'd4'), sample(1, 'e4')], [sample(3, 'e4', old)])
  const controller = new AbortController()
  const result = await scan(site, controller, ({ checked }) => {
    if (checked === 1) controller.abort()
  })
  expect(result.partial).toMatch(/cancel/i)
  expect(result).toMatchObject({ checked: 1, received: 1, recent: { encounters: 1 } })
  expect(result.recent!.groups[0].moves).toEqual([{ san: 'd4', count: 1 }])
})

it('preserves completed encounters and reports an archive rate limit', async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new Request(input).url
    if (url === base + 'archives') return Response.json({ archives: [base + '2020/01', base + '2024/02'] })
    if (url.endsWith('2024/02')) return Response.json({ games: [sample(1, 'e4 e5 Bc4').chesscom] })
    return new Response(null, { status: 429 })
  })
  const result = await scan('chesscom')
  expect(result.partial).toMatch(/rate limit/i)
  expect(result).toMatchObject({ checked: 1, received: 1, recent: { positions: 2, encounters: 2 } })
  expect(result.recent!.groups[0].moves).toEqual([{ san: 'Bc4', count: 1 }])
})
