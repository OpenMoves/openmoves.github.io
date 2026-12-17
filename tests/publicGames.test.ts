import { afterEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { rankedDepartures } from '../src/practice/departures'
import { gameLimit, loadPublicGames } from '../src/practice/publicGames'
import { buildRepertoire } from '../src/repertoire'

const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 Nc6 *').games)
const day = '2024-02-29'
const start = Date.parse(day + 'T00:00:00Z')
const next = Date.parse('2024-03-01T00:00:00Z')
const lichess = { provider: 'lichess', username: 'robin', from: day, to: day } as const
const chesscom = { ...lichess, provider: 'chesscom', to: '2024-03-01' } as const
const base = 'https://api.chess.com/pub/player/robin/games/'
const archives = ['2024/01', '2024/02', '2024/03', '2024/04'].map((month) => base + month)

function liGame(id: number, createdAt: number, moves: string) {
  return {
    id: String(id).padStart(8, '0'),
    variant: 'standard',
    status: 'resign',
    createdAt,
    lastMoveAt: createdAt + 90_000,
    players: { white: { user: { name: 'Robin', id: 'robin' } }, black: { user: { name: 'Pat', id: 'pat' } } },
    moves,
  }
}

function ccGame(id: number, ended: number, moves: string, white = 'Pat', black = 'ROBIN') {
  return {
    url: 'https://www.chess.com/game/live/' + id,
    end_time: ended / 1000,
    rules: 'chess',
    white: { username: white },
    black: { username: black },
    // The PGN start date need not be the date the game ended.
    pgn: `[Date "2024.02.28"]\n[White "${white}"]\n[Black "${black}"]\n\n${moves} 0-1`,
  }
}

function ndjson(...games: unknown[]) {
  const text = games.map((game) => JSON.stringify(game)).join('\r\n')
  // Arbitrary chunk boundaries, a keep-alive, and no final newline.
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder()
      for (const chunk of ['\n', text.slice(0, 18), text.slice(18)]) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
}

function mockFetch(reply: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request)
    return reply(request)
  })
  return requests
}

afterEach(() => vi.unstubAllGlobals())

it.each([
  { ...lichess, username: '  ' },
  { ...chesscom, username: '../pat' },
  { ...lichess, username: 'robin?max=1' },
  { ...chesscom, from: '' },
  { ...lichess, to: '' },
  { ...lichess, to: '9999-12-31' },
  { ...chesscom, from: '2023-02-29' },
  { ...lichess, from: '2024-03-01' },
])('rejects invalid input before any request to $provider ($username, $from to $to)', async (query) => {
  const requests = mockFetch(() => new Response(null, { status: 404 }))
  await expect(loadPublicGames(query, rep, 'w', new AbortController().signal)).rejects.toThrow()
  expect(requests).toHaveLength(0)
})

it('keeps pre-2013 days selectable without sending unsupported Lichess timestamp filters', async () => {
  const time = Date.parse('2012-12-31T23:59:59.999Z')
  const requests = mockFetch(() => ndjson(liGame(1, time + 1, 'd4'), liGame(2, time, 'e4')))
  const query = { ...lichess, from: '2012-12-31', to: '2012-12-31' }
  const result = await loadPublicGames(query, rep, 'w', new AbortController().signal)
  const params = new URL(requests[0].url).searchParams
  expect(params.has('since')).toBe(false)
  expect(params.get('until')).toBe('1356998400070')
  expect(result.rows.map((row) => row.date)).toEqual(['2012-12-31 23:59'])
  expect(result.skipped['Outside date range']).toBe(1)
})

it('checks a single UTC day by Lichess creation time, once per game ID, as the selected player', async () => {
  const first = liGame(1, start, 'd4')
  const requests = mockFetch(() =>
    ndjson(
      liGame(2, next, 'e4'),
      liGame(3, next - 1, 'e4 c5'),
      { ...liGame(4, start, 'd4'), players: { white: first.players.black, black: first.players.white } },
      { ...liGame(5, start, 'd4'), variant: 'atomic' },
      liGame(6, start, 'e4 Qz9'),
      { ...liGame(9, start, 'e4'), status: 'started' },
      first,
      first,
      liGame(7, start, 'd4'),
      liGame(8, start - 1, 'e4'),
    ),
  )
  const progress = vi.fn()
  const result = await loadPublicGames(lichess, rep, 'w', new AbortController().signal, progress)
  expect(requests).toHaveLength(1)
  const [request] = requests
  expect(request).toMatchObject({ credentials: 'omit', method: 'GET', referrerPolicy: 'no-referrer' })
  expect(request.headers.has('Authorization')).toBe(false)
  expect(request.cache).toBe('no-store')
  expect(request.headers.get('Accept')).toContain('application/x-ndjson')
  const url = new URL(request.url)
  expect(url.origin + url.pathname).toBe('https://lichess.org/api/games/user/robin')
  expect(url.searchParams.get('since')).toBe(String(start - 1))
  expect(url.searchParams.get('until')).toBe(String(next))
  expect(url.searchParams.get('ongoing')).toBe('false')
  expect(result.rows.map((row) => row.result?.kind).sort()).toEqual(['opponent', 'own', 'own'])
  expect(result.rows.map((row) => row.date).sort()).toEqual([day + ' 00:00', day + ' 00:00', day + ' 23:59'])
  expect(rankedDepartures(result.rows).map((group) => group.games.length)).toEqual([2])
  expect(result.received).toBe(10)
  expect(Object.values(result.skipped).reduce((sum, n) => sum + n, 0)).toBe(7)
  expect(result.partial).toBe('')
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ checked: 3, received: 10 }))
})

it('loads only overlapping Chess.com months in series and filters by UTC end seconds and side', async () => {
  const first = ccGame(1, start, '1.e4 c5')
  const end = Date.parse('2024-03-02T00:00:00Z')
  let active = 0
  let peak = 0
  const requests = mockFetch(async ({ url }) => {
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    if (url === base + 'archives') return Response.json({ archives })
    if (url === base + '2024/02') {
      const duplicate = { ...first, url: first.url + '/?tab=analysis' }
      return Response.json({ games: [ccGame(2, start - 1000, '1.e4'), first, duplicate] })
    }
    return Response.json({
      games: [
        ccGame(3, next, '1.d4'),
        ccGame(4, next, '1.e4', 'Robin', 'Pat'),
        ccGame(5, next, '1.e4', 'Pat', 'Robin2'),
        ccGame(6, next, '1.e4 e5 2.Qz9'),
        { ...ccGame(7, next, '1.e4'), rules: 'chess960' },
        { ...ccGame(10, next, '1.e4'), pgn: ccGame(10, next, '1.e4', 'ROBIN', 'Pat').pgn },
        ccGame(8, end - 1000, '1.e4 e5 2.Nf3 Nc6 3.Bb5'),
        ccGame(9, end, '1.e4'),
      ],
    })
  })
  const result = await loadPublicGames(chesscom, rep, 'b', new AbortController().signal)
  expect(peak).toBe(1)
  expect(requests.map((r) => r.url)).toEqual([base + 'archives', base + '2024/03', base + '2024/02'])
  for (const request of requests) {
    expect(request).toMatchObject({ credentials: 'omit', method: 'GET', referrerPolicy: 'no-referrer' })
    expect(request.headers.has('Authorization')).toBe(false)
  }
  expect(result.rows.map((row) => row.result?.kind).sort()).toEqual(['end', 'opponent', 'own'])
  expect(result.rows.map((row) => row.date).sort()).toEqual([
    day + ' 00:00', chesscom.to + ' 00:00', chesscom.to + ' 23:59',
  ])
  expect(result.received).toBe(11)
  expect(Object.values(result.skipped).reduce((sum, n) => sum + n, 0)).toBe(8)
  expect(result.partial).toBe('')
})

it('keeps already checked games and marks results as partial if a later archive fails', async () => {
  mockFetch(({ url }) => {
    if (url === base + 'archives') return Response.json({ archives })
    if (url.endsWith('/02')) throw new TypeError('Failed to fetch')
    return Response.json({ games: [ccGame(1, next, '1.e4 c5')] })
  })
  const result = await loadPublicGames(chesscom, rep, 'b', new AbortController().signal)
  expect(result.rows).toMatchObject([{ result: { kind: 'own' } }])
  expect(result.partial).toBeTruthy()
})

it.each([lichess, chesscom])('treats an empty $provider account as an empty result', async (query) => {
  const requests = mockFetch(() => (query.provider === 'lichess' ? ndjson() : Response.json({ archives: [] })))
  const result = await loadPublicGames(query, rep, 'w', new AbortController().signal)
  expect(result).toMatchObject({ rows: [], received: 0, partial: '' })
  expect(requests).toHaveLength(1)
})

it('cancels the in-flight archive request and starts no more', async () => {
  const controller = new AbortController()
  const requests = mockFetch(({ signal }) => {
    controller.abort()
    signal.throwIfAborted()
    return Response.json({ archives })
  })
  await expect(loadPublicGames(chesscom, rep, 'b', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(requests).toHaveLength(1)
  expect(requests[0].signal.aborted).toBe(true)
})

it.each([lichess, chesscom])('distinguishes account, network and rate-limit errors for $provider', async (query) => {
  const load = () => loadPublicGames(query, rep, 'w', new AbortController().signal)
  mockFetch(() => new Response(null, { status: 404 }))
  await expect(load()).rejects.toThrow(/account|user|available|404|found/i)
  mockFetch(() => {
    throw new TypeError('Failed to fetch')
  })
  await expect(load()).rejects.toThrow(/connection|network|browser|reach|CORS/i)
  const requests = mockFetch(() => new Response(null, { status: 429, headers: { 'Retry-After': '90' } }))
  await expect(load()).rejects.toThrow(/limit|429|wait|minute/i)
  expect(requests).toHaveLength(1)
})

it('stops at the disclosed limit without fetching the next month', async () => {
  const requests = mockFetch(({ url }) => {
    if (url.endsWith('/archives')) return Response.json({ archives })
    const games = Array.from({ length: gameLimit }, (_, i) => ccGame(i, next + i * 1000, '1.e4 c5'))
    return Response.json({ games })
  })
  const result = await loadPublicGames(chesscom, rep, 'b', new AbortController().signal)
  expect(requests.map((r) => r.url)).toEqual([base + 'archives', base + '2024/03'])
  expect(result.rows).toHaveLength(gameLimit)
  expect(result.partial).toContain(String(gameLimit))
})

it('uses only months from the requested player and warns about invalid archive references', async () => {
  const requests = mockFetch(({ url }) => {
    if (url.endsWith('/archives')) return Response.json({
      archives: [archives[1], archives[1], base + '../2024/02', 'https://other.test/2024/02', base + '2024/13'],
    })
    const game = ccGame(1, start, '1.e4 c5')
    return Response.json({ games: [
      { ...game, url: game.url + '?view=1' },
      game,
      { ...ccGame(2, start, '1.e4 c5'), pgn: '[White "Robin"]\n[Black "Pat"]\n1.e4 c5 *' },
      { ...ccGame(3, start, '1.e4 c5'), pgn: '1.e4 c5 *\n1.d4 *' },
      { ...ccGame(4, start, '1.e4 c5'), pgn: '' },
    ] })
  })
  const result = await loadPublicGames(chesscom, rep, 'b', new AbortController().signal)
  expect(requests.map((r) => r.url)).toEqual([base + 'archives', archives[1]])
  expect(result.rows).toHaveLength(1)
  expect(Object.keys(result.skipped)).toHaveLength(4)
  expect(result.partial).toMatch(/archive/i)
})

it('skips invalid NDJSON, unfinished games, missing identities and oversized moves without losing adjacent games', async () => {
  const valid = liGame(1, start, 'e4')
  const body = [
    JSON.stringify(valid),
    'broken JSON',
    JSON.stringify({ ...valid, id: 'other', status: 'started' }),
    JSON.stringify({ ...valid, id: 'absent', players: {} }),
    JSON.stringify(liGame(2, start, 'e4'.repeat(140000))),
    JSON.stringify(liGame(3, start, 'd4')),
  ].join('\n')
  mockFetch(() => new Response(body))
  const result = await loadPublicGames(lichess, rep, 'w', new AbortController().signal)
  expect(result.rows.map((row) => row.result.kind)).toEqual(['covered', 'own'])
  expect(Object.values(result.skipped)).toEqual([1, 1, 1, 1])
  expect(result.received).toBe(6)
})

it.each(['cancel', 'disconnect'])('retains completed Lichess comparisons on %s during the stream', async (mode) => {
  const abort = new AbortController()
  let stream!: ReadableStreamDefaultController<Uint8Array>
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller
      controller.enqueue(new TextEncoder().encode(JSON.stringify(liGame(1, start, 'd4')) + '\n'))
    },
    cancel,
  })
  mockFetch(() => new Response(body))
  let interrupted = false
  const result = await loadPublicGames(lichess, rep, 'w', abort.signal, ({ checked }) => {
    if (checked && !interrupted) {
      interrupted = true
      if (mode === 'cancel') abort.abort()
      else stream.error(new TypeError('disconnected'))
    }
  })
  expect(result.rows).toMatchObject([{ result: { kind: 'own' } }])
  expect(result.partial).toMatch(mode === 'cancel' ? /cancel/i : /connection/i)
  if (mode === 'cancel') expect(cancel).toHaveBeenCalledOnce()
})

it('reports a rate limit after a completed month and keeps that month available', async () => {
  const requests = mockFetch(({ url }) => {
    if (url.endsWith('/archives')) return Response.json({ archives })
    if (url.endsWith('/03')) return Response.json({ games: [ccGame(1, next, '1.e4 c5')] })
    return new Response(null, { status: 429, headers: { 'Retry-After': '95' } })
  })
  const result = await loadPublicGames(chesscom, rep, 'b', new AbortController().signal)
  expect(result.partial).toMatch(/2024\/02.*rate limit.*2 minutes/i)
  expect(result.rows).toHaveLength(1)
  expect(requests).toHaveLength(3)
})

it('refuses unexpected web pages and invalid archive data instead of claiming no games', async () => {
  mockFetch(() => new Response('<html>Access denied</html>', { headers: { 'Content-Type': 'text/html' } }))
  await expect(loadPublicGames(lichess, rep, 'w', new AbortController().signal)).rejects.toThrow(/web page/)
  mockFetch(() => Response.json({ error: 'maintenance' }))
  await expect(loadPublicGames(chesscom, rep, 'w', new AbortController().signal)).rejects.toThrow(/archive/)
})

it('stops reading a large Lichess stream at the cap and marks possible missing games', async () => {
  const cancel = vi.fn()
  let i = 0
  const stream = new ReadableStream({
    pull(controller) {
      const record = liGame(++i, start, 'd4')
      controller.enqueue(new TextEncoder().encode(JSON.stringify(record) + '\n'))
    },
    cancel,
  })
  mockFetch(() => new Response(stream))
  const result = await loadPublicGames(lichess, rep, 'w', new AbortController().signal)
  expect(result.received).toBe(gameLimit)
  expect(result.partial).toContain(String(gameLimit))
  expect(cancel).toHaveBeenCalledOnce()
})

it('rejects oversized archives before trying to parse them', async () => {
  const large = new Uint8Array(32 * 1024 * 1024 + 1)
  mockFetch(() => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(large)
      controller.close()
    },
  })))
  await expect(loadPublicGames(chesscom, rep, 'w', new AbortController().signal)).rejects.toThrow(/32 MiB/)
})
