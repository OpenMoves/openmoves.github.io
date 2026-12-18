// Providers only receive public history filters. All repertoire comparisons stay local.
// https://lichess.org/api#tag/Games/operation/apiGamesUser
// https://www.chess.com/news/view/published-data-api
import { START_FEN, type Color } from '../pgn/types'
import { invalidMoves, noMovesPlayed } from './gameCheck'

export const providers = { lichess: 'Lichess', chesscom: 'Chess.com' }
export type Provider = keyof typeof providers

export interface GameDates {
  from: string
  to: string
}

export interface GameQuery extends GameDates {
  provider: Provider
  username: string
}

const day = 86_400_000
const minLichessTime = 1356998400070
const maxBytes = 32 * 1024 * 1024
const maxRecordChars = 1024 * 1024
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function midnight(date: string) {
  const ms = Date.parse(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01' || !Number.isFinite(ms) || utcDay(ms) !== date)
    return NaN
  return ms
}

// Both the slider and the import use inclusive UTC dates and an exclusive end timestamp.
function dateInterval(query: GameQuery, today: string, bounds?: GameDates): { error: string } | { start: number; end: number } {
  const start = midnight(query.from)
  const end = midnight(query.to) + day
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'Choose a valid start and end date.' }
  if (start >= end) return { error: 'The start date must be on or before the end date.' }
  if (query.to > today) return { error: 'Choose dates up to today (UTC).' }
  if (bounds && (query.from < bounds.from || query.to > bounds.to))
    return { error: 'Choose dates within the public game history.' }
  return { start, end }
}

// The handles share a timeline, but each controls just one inclusive endpoint.
export function gameRange(query: GameQuery, bounds?: GameDates, today = utcDay(Date.now())) {
  const interval = dateInterval(query, today, bounds)
  if ('error' in interval) return { error: interval.error, track: null }
  if (!bounds) return { error: '', track: null }
  const first = midnight(bounds.from)
  const max = (midnight(bounds.to) - first) / day
  const from = (interval.start - first) / day
  const to = (interval.end - first) / day - 1
  function at(field: keyof GameDates, offset: number) {
    if (!Number.isFinite(offset)) return query
    const minDay = field === 'from' ? 0 : from
    const maxDay = field === 'from' ? to : max
    const index = Math.min(maxDay, Math.max(minDay, Math.round(offset)))
    return { ...query, [field]: utcDay(first + index * day) }
  }
  return { error: '', track: { from, to, max, at } }
}

/** An account's name as saved and compared: both sites ignore its case. */
export const usernameKey = (username: string) => username.trim().toLowerCase()

/** Whether a name uses only the letters, numbers, underscores and hyphens both sites allow. */
export const validUsername = (name: string) => /^[a-z0-9_-]+$/i.test(name)

function accountName(username: string) {
  const name = usernameKey(username)
  if (!validUsername(name)) throw new Error('Enter a username using letters, numbers, underscores or hyphens.')
  return name
}

export function validateQuery(query: GameQuery, allHistory = false) {
  const name = accountName(query.username)
  // Retain edited dates for the range view, but never apply them to a full scan.
  if (allHistory) return { ...query, name, allHistory, start: 1, end: Date.now() + 1 }
  const interval = dateInterval(query, utcDay(Date.now()))
  if ('error' in interval) throw new Error(interval.error)
  return { ...query, name, allHistory, ...interval }
}

export type RequestRange = ReturnType<typeof validateQuery>

export interface RecordData {
  id: string
  time: number
  white: string
  black: string
  pgn: string
  month?: string
  /** Optional corroboration for records whose PGN and archive disagree. */
  chessCom?: { uuid: string; fen: string }
  ongoing?: true
  error: string
}

function field(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

async function request(url: string, provider: Provider, signal: AbortSignal, ids?: string[]) {
  signal.throwIfAborted()
  const site = providers[provider]
  const response = await fetch(url, {
    signal,
    ...(ids && { method: 'POST', body: ids.join(',') }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: provider === 'lichess' ? 'application/x-ndjson' : 'application/json' },
  })
  signal.throwIfAborted()
  if (response.status === 429) {
    const retry = response.headers.get('Retry-After') ?? ''
    const delay = /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry) - Date.now()) / 1000
    const minutes = Math.max(1, Math.ceil((delay || 0) / 60))
    throw new Error(`${site} rate limit. Wait at least ${minutes} minute${minutes === 1 ? '' : 's'} before trying again.`)
  }
  if ([401, 403, 404, 410].includes(response.status))
    throw new Error(`${site} account or public games unavailable. Check the username or upload a PGN.`)
  if (!response.ok) throw new Error(`${site} returned HTTP ${response.status}. Try again later.`)
  if (response.headers.get('Content-Type')?.includes('text/html'))
    throw new Error(`${site} returned a web page instead of games. Try later or upload a PGN.`)
  return response
}

// Decode across chunk boundaries. Ending the loop (including reaching a limit)
// stops the download rather than leaving a large stream running in the background.
async function* chunks(response: Response, signal: AbortSignal, byteLimit = maxBytes) {
  if (!response.body) return
  const reader = response.body.getReader()
  const cancel = () => void reader.cancel().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  const decoder = new TextDecoder()
  let bytes = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      bytes += value.length
      if (bytes > byteLimit) throw new Error('Response exceeds the 32 MiB download limit. Try a PGN file.')
      yield decoder.decode(value, { stream: true })
    }
    yield decoder.decode()
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}

interface LichessPlayer {
  user?: { name?: string; id?: string }
  aiLevel?: number
}

interface LichessGame {
  id?: string
  createdAt?: number
  variant?: string
  status?: string
  initialFen?: string
  players?: { white?: LichessPlayer; black?: LichessPlayer }
  moves?: string
  turns?: number
  error?: string
}

function lichessName(player?: LichessPlayer) {
  return field(player?.user?.name) || field(player?.user?.id) || (player?.aiLevel ? 'Stockfish' : '')
}

function lichessGame(line: string): RecordData | null {
  let game: LichessGame
  try {
    game = JSON.parse(line)
  } catch {
    return null
  }
  if (!game || typeof game !== 'object') return null
  if (game.error) throw new Error('Lichess could not export these games. Check the username and dates.')
  const unfinished = ['created', 'started', 'aborted', 'noStart'].includes(field(game.status))
  // An absent move list alone cannot prove a zero-ply result.
  const empty = game.moves === '' && game.turns === 0 &&
    ['resign', 'timeout', 'outoftime', 'draw'].includes(field(game.status))
  const standard = game.variant === 'standard' && (!game.initialFen || game.initialFen === START_FEN)
  return {
    id: field(game.id),
    time: game.createdAt ?? NaN,
    ...(['created', 'started'].includes(field(game.status)) && { ongoing: true as const }),
    white: lichessName(game.players?.white),
    black: lichessName(game.players?.black),
    pgn: field(game.moves),
    error: unfinished ? 'Unfinished or aborted' : !standard ? 'Non-standard games' : empty ? noMovesPlayed : '',
  }
}

async function* lichess(range: RequestRange, signal: AbortSignal, color: Color | undefined, saved: RecordData[], stage: Stage, ongoing = false) {
  const url = new URL('https://lichess.org/api/games/user/' + range.name)
  // Recheck the newest hour, including ties and recent games that finished
  // out of order. Keep older games by ID, preferring fresh data on overlap.
  const newest = saved.reduce((time, g) => g.time < range.end ? Math.max(time, g.time) : time, 0)
  const start = Math.max(range.start, newest - 3_600_000)
  if (start > minLichessTime) url.searchParams.set('since', String(start - 1))
  if (!range.allHistory) {
    // Pad both boundaries to tolerate inclusive/exclusive API comparisons.
    // For early histories the API has a minimum timestamp for both filters.
    // Widen only the request and apply the exact requested days locally.
    url.searchParams.set('until', String(Math.max(range.end, minLichessTime)))
  } else if (color) {
    // The export is throttled per game. Avoid downloading the opposite side.
    url.searchParams.set('color', color === 'w' ? 'white' : 'black')
  }
  url.searchParams.set('moves', 'true')
  url.searchParams.set('ongoing', String(ongoing))
  const downloaded = new Set<string>()
  for await (const game of lichessRecords(url, signal, range.allHistory)) {
    if (saved.length && game?.id) downloaded.add(game.id)
    yield game
  }
  if (saved.length) {
    stage('Comparing saved games')
    for (const game of saved) if (!downloaded.has(game.id)) yield game
  }
}

// The all-account scan includes starts. Only IDs of games still in progress
// are retained. Lichess supports up to 300 IDs in one public export.
export function lichessHistory(range: RequestRange, signal: AbortSignal, stage: Stage, color?: Color) {
  return lichess(range, signal, color, [], stage, true)
}

export async function* lichessById(ids: string[], signal: AbortSignal) {
  const url = new URL('https://lichess.org/api/games/export/_ids')
  url.searchParams.set('moves', 'true')
  for (let i = 0; i < ids.length; i += 300) {
    const batch = ids.slice(i, i + 300)
    const expected = new Set(batch)
    for await (const game of lichessRecords(url, signal, true, batch)) {
      if (!game || !expected.has(game.id)) throw new Error('Invalid response checking individual Lichess games.')
      yield game
    }
  }
}

async function* lichessRecords(url: URL, signal: AbortSignal, allHistory = false, ids?: string[]) {
  const response = await request(url.href, 'lichess', signal, ids)
  // Full exports can span many MiB. Bound the unfinished record instead of
  // the entire stream. Null discards an oversized record up to its newline.
  const lineLimit = allHistory ? maxRecordChars : Infinity
  let pending: string | null = ''
  for await (const chunk of chunks(response, signal, allHistory ? Infinity : maxBytes)) {
    let at = 0
    for (let i = chunk.indexOf('\n'); i >= 0; i = chunk.indexOf('\n', at)) {
      signal.throwIfAborted()
      if (pending === null || pending.length + i - at > lineLimit) yield null
      else {
        const line = pending + chunk.slice(at, i)
        if (line.trim()) yield lichessGame(line)
      }
      pending = ''
      at = i + 1
    }
    if (pending !== null && pending.length + chunk.length - at <= lineLimit) pending += chunk.slice(at)
    else pending = null
  }
  if (pending === null) yield null
  else if (pending.trim()) yield lichessGame(pending)
}

interface ChessComGame {
  url?: string
  uuid?: string
  fen?: string
  rules?: string
  end_time?: number
  white?: { username?: string }
  black?: { username?: string }
  pgn?: string
}

function chessComGame(game: ChessComGame): RecordData | null {
  if (!game || typeof game !== 'object') return null
  const uuid = field(game.uuid)
  const fen = field(game.fen)
  return {
    // Keep live and daily IDs distinct. A query string or trailing slash isn't a new game.
    id: field(game.url).split(/[?#]/)[0].replace(/\/$/, ''),
    time: typeof game.end_time === 'number' ? game.end_time * 1000 : NaN,
    white: field(game.white?.username),
    black: field(game.black?.username),
    pgn: field(game.pgn),
    ...(uuid && fen && { chessCom: { uuid, fen } }),
    error: game.rules === 'chess' ? '' : 'Non-standard games',
  }
}

async function archive(url: string, signal: AbortSignal, key: 'archives' | 'games') {
  const response = await request(url, 'chesscom', signal)
  let body = ''
  for await (const chunk of chunks(response, signal)) body += chunk
  const records: unknown = JSON.parse(body)?.[key]
  if (!Array.isArray(records)) throw new Error('Chess.com returned an unreadable archive.')
  return records
}

async function archiveIndex(name: string, signal: AbortSignal) {
  const base = 'https://api.chess.com/pub/player/' + name + '/games/'
  const index = await archive(base + 'archives', signal, 'archives')
  const months = new Set<string>()
  let invalid = 0
  for (const entry of index) {
    // Never follow URLs supplied by an archive. Only extract months for this account.
    const url = field(entry).toLowerCase()
    const month = url.slice(base.length)
    if (!url.startsWith(base) || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(month)) {
      invalid++
      continue
    }
    months.add(month)
  }
  return { base, months: [...months].sort(), invalid }
}

type Stage = (message: string) => void

/** Called before each selected month, saved or fetched, then with null once
 * every month has been yielded and before the final consistency checks. */
export type MonthVisit = (month: string | null) => void

export interface SavedRecords {
  games: RecordData[]
  limited: boolean
  checkedAt?: number
  /** Months known to be complete. When given, only these are reused. */
  months?: ReadonlySet<string>
}

async function* chessCom(
  range: RequestRange, signal: AbortSignal, stage: Stage, saved: RecordData[], limited: boolean,
  checkedAt?: number, complete?: ReadonlySet<string>, visit?: MonthVisit,
) {
  const { base, months, invalid } = await archiveIndex(range.name, signal)
  const selected = range.allHistory ? months : months.filter((month) => {
    const date = month.replace('/', '-')
    return date >= range.from.slice(0, 7) && date <= range.to.slice(0, 7)
  })
  const cached = new Map<string, RecordData[]>()
  for (const game of saved) {
    if (!game.month) continue
    if (!cached.has(game.month)) cached.set(game.month, [])
    cached.get(game.month)!.push(game)
  }
  // Recheck the last open archive even across a month rollover. Newly
  // indexed months are fetched regardless of where they fall in the list.
  const latest = saved[0]?.month
  // A date-limited scan may have stopped partway through its oldest month.
  // Never use that incomplete month to fill gaps after an archive changes.
  const oldest = limited ? saved.at(-1)?.month : undefined
  let n = 0
  for (const month of selected.reverse()) {
    signal.throwIfAborted()
    // A recent archive can still be cached by Chess.com after UTC month
    // rollover. Revisit it until a check at least a day after closing.
    const [year, monthNumber] = month.split('/').map(Number)
    // A partial save names the months it finished; only those count as settled.
    const settled = complete ? complete.has(month) : !checkedAt || checkedAt >= Date.UTC(year, monthNumber, 1) + day
    // Revisit a damaged month on an explicit update, without redownloading
    // the other closed archives or treating unsupported variants as damage.
    const prior = cached.get(month)
    const reuse = settled && month !== latest && month !== oldest && prior && !prior.some(g => g.error === invalidMoves)
    stage(`Chess.com · ${month} (${++n}/${selected.length})${reuse ? ' · saved' : ''}`)
    visit?.(month)
    if (reuse) {
      yield* prior
      continue
    }
    const games: ChessComGame[] = await archive(base + month, signal, 'games')
    if (!games.length && cached.has(month))
      throw new Error('Chess.com returned an empty month that previously contained games. Retry or reload from scratch.')
    // Monthly archives are ascending by end time. Process recent games first.
    for (let i = games.length - 1; i >= 0; i--) {
      signal.throwIfAborted()
      const game = chessComGame(games[i])
      if (game) game.month = month
      yield game
    }
  }
  visit?.(null)
  if (saved.length && [...cached.keys()].some((month) => !selected.includes(month)))
    throw new Error('Saved months are missing from the Chess.com index. Retry or reload from scratch.')
  if (invalid) throw new Error(`Invalid Chess.com archive links (${invalid}). Some months could not be checked.`)
}

export function publicRecords(
  range: RequestRange,
  signal: AbortSignal,
  stage: Stage,
  color?: Color,
  saved?: SavedRecords,
  visit?: MonthVisit,
) {
  const games = saved?.games ?? []
  return range.provider === 'lichess'
    ? lichess(range, signal, color, games, stage)
    : chessCom(range, signal, stage, games, !!saved?.limited, saved?.checkedAt, saved?.months, visit)
}

export function failure(err: unknown, site: string) {
  if (err instanceof TypeError)
    return `Couldn’t reach ${site}. Check your connection, or use a PGN file.`
  if (err instanceof SyntaxError) return `${site} returned unreadable data. Try again later.`
  return err instanceof Error ? err.message : `Couldn’t load games from ${site}.`
}

const unknownDates = 'Couldn’t verify the first and last public game dates.'

function gameTime(time: number) {
  if (!Number.isSafeInteger(time) || time <= 0 || time > Date.now()) throw new Error(unknownDates)
  return time
}

// No color or variant filter here. The range describes public play, while
// the separate import checks only standard games for the repertoire side.
async function lichessEdge(name: string, sort: 'dateAsc' | 'dateDesc', signal: AbortSignal) {
  const url = new URL('https://lichess.org/api/games/user/' + name)
  url.search = new URLSearchParams({ max: '1', sort, moves: 'false', ongoing: 'false' }).toString()
  for await (const game of lichessRecords(url, signal)) {
    if (!game || game.error === 'Unfinished or aborted') throw new Error(unknownDates)
    return gameTime(game.time)
  }
  return null
}

async function chessComHistory(name: string, signal: AbortSignal) {
  const { base, months, invalid } = await archiveIndex(name, signal)
  if (invalid) throw new Error(unknownDates)
  // Chess.com supplies month URLs, not game dates. Read the outer archives
  // once each, looking inward only for empty months. Bound work on stale indexes.
  let requests = 0
  async function readMonth(month: string) {
    if (++requests > 6) throw new Error('Too many empty Chess.com archives to verify the dates.')
    const games: ChessComGame[] = await archive(base + month, signal, 'games')
    if (!games.length) return null
    let first = Infinity
    let last = -Infinity
    for (const game of games) {
      const time = gameTime(typeof game?.end_time === 'number' ? game.end_time * 1000 : NaN)
      if (!utcDay(time).startsWith(month.replace('/', '-'))) throw new Error(unknownDates)
      first = Math.min(first, time)
      last = Math.max(last, time)
    }
    return { from: utcDay(first), to: utcDay(last) }
  }
  let oldest = null
  while (!oldest && months.length) oldest = await readMonth(months.shift()!)
  if (!oldest) return null
  while (months.length) {
    const newest = await readMonth(months.pop()!)
    if (newest) return { from: oldest.from, to: newest.to }
  }
  return oldest
}

export async function findGameHistory(
  provider: Provider,
  username: string,
  signal: AbortSignal,
): Promise<GameDates | null> {
  const name = accountName(username)
  try {
    if (provider === 'chesscom') return await chessComHistory(name, signal)
    const first = await lichessEdge(name, 'dateAsc', signal)
    if (first == null) return null
    const last = await lichessEdge(name, 'dateDesc', signal)
    if (last == null || first > last) throw new Error(unknownDates)
    return { from: utcDay(first), to: utcDay(last) }
  } catch (err) {
    signal.throwIfAborted()
    throw new Error(failure(err, providers[provider]))
  }
}
