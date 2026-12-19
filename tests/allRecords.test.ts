import { afterEach, expect, it, vi } from 'vitest'
import { chessComMonths, lichessGames, TryLaterError, validateQuery } from '../src/practice/gameSources'

const query = { username: ' Robin ', from: '2024-02-29', to: '2024-02-29' }
const encoder = new TextEncoder()
const base = 'https://api.chess.com/pub/player/robin/games/'

const lichess = (signal = new AbortController().signal) => lichessGames('robin', {}, signal)
const chessCom = (signal = new AbortController().signal, skip: string[] = [], stage = vi.fn()) =>
  chessComMonths('robin', new Set(skip), signal, stage)

function mockFetch(reply: (url: string) => Response) {
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    const request = new Request(input, options)
    requests.push(request)
    return reply(request.url)
  })
  return requests
}

afterEach(() => vi.unstubAllGlobals())

it.each(['lichess', 'chesscom'] as const)('validates the %s username independently of dates', (provider) => {
  const blank = { ...query, provider, from: '', to: '' }
  const scan = validateQuery(blank, true)
  expect(scan).toMatchObject({ allHistory: true, name: 'robin', start: 1 })
  expect(scan.end).toBeGreaterThan(Date.parse('2024-03-01'))
  expect(() => validateQuery({ ...blank, username: '../pat' }, true)).toThrow(/username/)
  expect(() => validateQuery(blank)).toThrow(/date/)
  expect(validateQuery({ ...query, provider }).allHistory).toBe(false)
})

it('streams a full Lichess export past both 500 records and 32 MiB in one anonymous request', async () => {
  const padding = 'x'.repeat(64 * 1024)
  let n = 0
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(encoder.encode(JSON.stringify({ id: String(++n), padding, moves: 'e4' }) + '\n'))
      if (n === 513) controller.close()
    },
  })
  const requests = mockFetch(() => new Response(stream))
  let count = 0
  for await (const game of lichess()) {
    if (!count) expect(n).toBeLessThan(10) // No buffering the full history before the first result.
    expect(game?.id).toBe(String(++count))
  }
  expect(count).toBe(513)
  expect(requests).toHaveLength(1)
  const url = new URL(requests[0].url)
  expect(url.origin + url.pathname).toBe('https://lichess.org/api/games/user/robin')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ moves: 'true', ongoing: 'true' })
  for (const key of ['since', 'until', 'max']) expect(url.searchParams.has(key)).toBe(false)
  expect(requests[0]).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' })
})

it('counts malformed and oversized Lichess lines once each while resuming on the next line', async () => {
  const block = 'x'.repeat(600_000)
  mockFetch(() => new Response(new ReadableStream({
    start(controller) {
      for (const part of ['{"id":"one"}\n\n{bad}\r\n', block, block, '\n{"id":"two"}\n', block, block]) {
        controller.enqueue(encoder.encode(part))
      }
      controller.close()
    },
  })))
  const ids = []
  for await (const game of lichess()) ids.push(game?.id ?? null)
  expect(ids).toEqual(['one', null, null, 'two', null])
})

it('aborts mid-chunk on a full Lichess scan without processing already buffered records', async () => {
  const controller = new AbortController()
  const cancel = vi.fn()
  mockFetch(() => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(encoder.encode('{"id":"one"}\n{"id":"two"}\n'))
    },
    cancel,
  })))
  const scan = lichess(controller.signal)
  expect(await scan.next()).toMatchObject({ value: { id: 'one' } })
  controller.abort()
  await expect(scan.next()).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
})

it('loads each indexed Chess.com month it wasn’t told to skip once, with progress and no prefetch', async () => {
  const archives = ['2014/01', '2024/02', '2014/01', '2024/06', '2024/11'].map((month) => base + month)
  const requests = mockFetch((url) => {
    if (url.endsWith('/archives')) return Response.json({ archives })
    return Response.json({ games: [{ url }, { url: url + '/b' }] })
  })
  const stage = vi.fn()
  const ids = []
  for await (const { month, games } of chessCom(undefined, ['2024/06'], stage)) {
    ids.push(...games.map((game) => game.id))
    expect(games.every((game) => game.month === month)).toBe(true)
    if (ids.length === 2) expect(requests.map((r) => r.url)).toEqual([base + 'archives', archives[4]])
  }
  const ordered = [archives[4], archives[1], archives[0]]
  expect(ids).toEqual(ordered.flatMap((id) => [id + '/b', id]))
  expect(requests.map((r) => r.url)).toEqual([base + 'archives', ...ordered])
  expect(stage.mock.calls.map(([text]) => text)).toEqual([
    'Chess.com · 2024/11 (1/3)', 'Chess.com · 2024/02 (2/3)', 'Chess.com · 2014/01 (3/3)',
  ])
})

it.each(['cancel', 'rate limit'])('propagates a %s after an earlier Chess.com month without starting other requests', async (mode) => {
  const controller = new AbortController()
  const archives = ['2014/01', '2024/02', '2024/11'].map((month) => base + month)
  const requests = mockFetch((url) => {
    if (url.endsWith('/archives')) return Response.json({ archives })
    if (url === archives[2]) return Response.json({ games: [{ url }] })
    return new Response(null, { status: 429 })
  })
  const scan = chessCom(controller.signal)
  expect(await scan.next()).toMatchObject({ value: { month: '2024/11', games: [{ id: archives[2] }] } })
  if (mode === 'cancel') {
    controller.abort()
    await expect(scan.next()).rejects.toMatchObject({ name: 'AbortError' })
    expect(requests).toHaveLength(2)
  } else {
    await expect(scan.next()).rejects.toThrow(TryLaterError)
    expect(requests).toHaveLength(3)
  }
})
