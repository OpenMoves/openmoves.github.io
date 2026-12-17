import { afterEach, expect, it, vi } from 'vitest'
import { findGameHistory, type Provider } from '../src/practice/gameSources'

const sites = ['lichess', 'chesscom'] as const
const base = 'https://api.chess.com/pub/player/robin/games/'
const index = (...months: string[]) => Response.json({ archives: months.map((month) => base + month) })
const history = (site: Provider, username = ' Robin ', signal = new AbortController().signal) =>
  findGameHistory(site, username, signal)

function lichessGame(createdAt: number, first = false) {
  const robin = { user: { name: 'Robin', id: 'robin' } }
  const pat = { user: { name: 'Pat', id: 'pat' } }
  return {
    id: first ? 'abcdefgh' : 'ijklmnop',
    createdAt,
    lastMoveAt: createdAt + 120000,
    status: 'resign',
    variant: first ? 'atomic' : 'standard',
    players: first ? { white: pat, black: robin } : { white: robin, black: pat },
  }
}

function stream(game: unknown) {
  return new Response('\n' + JSON.stringify(game) + '\r\n', { headers: { 'Content-Type': 'application/x-ndjson' } })
}

function game(ended: string) {
  const end = Date.parse(ended) / 1000
  const start = end - 86400
  const date = new Date(start * 1000).toISOString().slice(0, 10).replaceAll('-', '.')
  return {
    url: 'https://www.chess.com/game/daily/' + end,
    white: { username: 'Robin' },
    black: { username: 'Pat' },
    start_time: start,
    end_time: end,
    rules: 'chess',
    pgn: `[Date "${date}"]\n[White "Robin"]\n[Black "Pat"]\n\n1.e4 e5 1-0`,
  }
}

// No real network requests, including on failure paths.
function mockFetch(reply: (url: URL, count: number) => Response) {
  const requests: Request[] = []
  let active = false
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request)
    expect(active).toBe(false)
    active = true
    await Promise.resolve()
    active = false
    return reply(new URL(request.url), requests.length)
  })
  return requests
}

function checkPublicRequests(requests: Request[]) {
  for (const req of requests) {
    expect(req).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', body: null })
    expect(req.headers.has('Authorization')).toBe(false)
    expect(req.headers.has('Cookie')).toBe(false)
  }
}

afterEach(() => vi.unstubAllGlobals())

it('uses two single-game Lichess exports for the first and last game start times in UTC', async () => {
  const first = lichessGame(Date.parse('2020-02-29T23:59:59.999Z'), true)
  const last = lichessGame(Date.parse('2024-12-31T23:59:00.000Z'))
  const requests = mockFetch((url) => stream(url.searchParams.get('sort') === 'dateAsc' ? first : last))
  expect(await history('lichess')).toEqual({ from: '2020-02-29', to: '2024-12-31' })
  checkPublicRequests(requests)
  expect(requests.map((r) => new URL(r.url).searchParams.get('sort')).sort()).toEqual(['dateAsc', 'dateDesc'])
  for (const req of requests) {
    const url = new URL(req.url)
    expect(url.origin + url.pathname).toBe('https://lichess.org/api/games/user/robin')
    expect(req.headers.get('Accept')).toContain('application/x-ndjson')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ max: '1', moves: 'false', ongoing: 'false' })
    for (const key of ['since', 'until', 'color', 'perfType', 'rated']) expect(url.searchParams.has(key)).toBe(false)
  }
})

it('reads only the two outer Chess.com archives and uses end times, including leap day', async () => {
  const requests = mockFetch(({ href }) => {
    if (href === base + 'archives') return index('2024/02', '2021/01', '2020/06', '2024/02')
    if (href === base + '2020/06')
      return Response.json({ games: [game('2020-06-26T22:00:00Z'), game('2020-06-14T00:00:00Z')] })
    if (href === base + '2024/02')
      return Response.json({ games: [game('2024-02-29T23:59:59Z'), game('2024-02-03T23:55:00Z')] })
    throw new Error('Unexpected archive request')
  })
  expect(await history('chesscom')).toEqual({ from: '2020-06-14', to: '2024-02-29' })
  checkPublicRequests(requests)
  expect(requests.map((r) => r.url).sort()).toEqual([base + '2020/06', base + '2024/02', base + 'archives'])
})

it.each(sites)('keeps a single-day %s history and avoids duplicate month downloads', async (site) => {
  const timestamp = '2024-02-29T00:00:00Z'
  const requests = mockFetch(({ href }) => {
    if (site === 'lichess') return stream(lichessGame(Date.parse(timestamp)))
    if (href === base + 'archives') return index('2024/02')
    return Response.json({ games: [game(timestamp)] })
  })
  expect(await history(site)).toEqual({ from: '2024-02-29', to: '2024-02-29' })
  expect(requests).toHaveLength(2)
})

it('looks past empty archive months without converting month labels to dates', async () => {
  const requests = mockFetch(({ href }) => {
    if (href === base + 'archives') return index('2023/11', '2024/02', '2024/03')
    const games = href === base + '2024/02' ? [game('2024-02-11T00:00:00Z'), game('2024-02-27T23:59:59Z')] : []
    return Response.json({ games })
  })
  expect(await history('chesscom')).toEqual({ from: '2024-02-11', to: '2024-02-27' })
  expect(requests).toHaveLength(4)
})

it('stops after six empty Chess.com archives without reporting the entire history as empty', async () => {
  const requests = mockFetch(({ href }) =>
    href === base + 'archives'
      ? index(...Array.from({ length: 12 }, (_, i) => '2024/' + String(i + 1).padStart(2, '0')))
      : Response.json({ games: [] }),
  )
  await expect(history('chesscom')).rejects.toThrow(/empty.*archives/i)
  expect(requests).toHaveLength(7)
})

it('rejects games outside the archive month and reversed Lichess bounds', async () => {
  mockFetch(({ href }) =>
    href === base + 'archives' ? index('2024/02') : Response.json({ games: [game('2024-03-01T00:00:00Z')] }),
  )
  await expect(history('chesscom')).rejects.toThrow()
  mockFetch((url) => {
    const date = url.searchParams.get('sort') === 'dateAsc' ? '2024-03-01' : '2024-02-29'
    return stream(lichessGame(Date.parse(date)))
  })
  await expect(history('lichess')).rejects.toThrow()
})

it('never follows an untrusted Chess.com archive URL', async () => {
  const requests = mockFetch(() => Response.json({ archives: ['https://other.test/pub/player/robin/games/2024/02'] }))
  await expect(history('chesscom')).rejects.toThrow()
  expect(requests.map((r) => r.url)).toEqual([base + 'archives'])
})

it.each(sites)('rejects invalid %s usernames before looking up any data', async (site) => {
  const requests = mockFetch(() => new Response(null, { status: 404 }))
  for (const name of ['', '  ', '../other', 'Robin?token=abc']) await expect(history(site, name)).rejects.toThrow()
  expect(requests).toHaveLength(0)
})

it.each(sites)('distinguishes empty %s histories from inaccessible accounts and broken timestamps', async (site) => {
  mockFetch(() => site === 'lichess' ? new Response('\n') : index())
  expect(await history(site)).toBeNull()
  for (const status of [403, 404]) {
    mockFetch(() => new Response(null, { status }))
    await expect(history(site)).rejects.toThrow()
  }
  mockFetch(({ href }) => {
    if (site === 'lichess') return stream({ ...lichessGame(0), createdAt: undefined })
    if (href === base + 'archives') return index('2024/02')
    return Response.json({ games: [{ ...game('2024-02-29T12:00:00Z'), end_time: null }] })
  })
  await expect(history(site)).rejects.toThrow()
})

it.each(sites)('rejects incomplete %s bounds after a rate limit or network failure', async (site) => {
  for (const reason of ['rate limit', 'network']) {
    const requests = mockFetch((_, count) => {
      if (count === 1) return site === 'lichess' ? stream(lichessGame(Date.parse('2024-02-29'))) : index('2024/02')
      if (reason === 'network') throw new TypeError('Failed to fetch')
      return new Response(null, { status: 429, headers: { 'Retry-After': '90' } })
    })
    await expect(history(site)).rejects.toThrow(reason === 'network' ? /network|CORS|fetch|connection|reach/i : /rate|429/i)
    expect(requests).toHaveLength(2)
  }
})

it.each(sites)('honors cancellation even if the first %s response arrives late', async (site) => {
  const controller = new AbortController()
  const requests = mockFetch(() => {
    controller.abort()
    return site === 'lichess' ? stream(lichessGame(Date.parse('2024-02-29'))) : index('2024/02')
  })
  await expect(history(site, 'Robin', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(requests).toHaveLength(1)
  expect(requests[0].signal.aborted).toBe(true)
})
