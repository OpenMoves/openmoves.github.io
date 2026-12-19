// Providers only receive public history filters. All repertoire comparisons stay local.
// https://lichess.org/api#tag/Games/operation/apiGamesUser
// https://www.chess.com/news/view/published-data-api
import { START_FEN } from '../pgn/types'
import { noMovesPlayed } from './gameCheck'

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

/** In milliseconds. */
export const day = 86_400_000
/** A month of Chess.com games, such as "2025/06". */
export const archiveMonth = /^\d{4}\/(0[1-9]|1[0-2])$/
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

// Inclusive UTC dates, and an exclusive end timestamp.
export function dateInterval(query: GameDates, bounds?: GameDates, today = utcDay(Date.now())): { error: string } | { start: number; end: number } {
  const start = midnight(query.from)
  const end = midnight(query.to) + day
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'Choose a valid start and end date.' }
  if (start >= end) return { error: 'The start date must be on or before the end date.' }
  if (query.to > today) return { error: 'Choose dates up to today (UTC).' }
  if (bounds && (query.from < bounds.from || query.to > bounds.to))
    return { error: 'Choose dates within the public game history.' }
  return { start, end }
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
  const interval = dateInterval(query)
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
  ongoing?: true
  error: string
}

/** The site can't be reached, or won't answer now. Nothing is wrong with the account: try later. */
export class TryLaterError extends Error {}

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
    throw new TryLaterError(`${site} rate limit. Wait at least ${minutes} minute${minutes === 1 ? '' : 's'} before trying again.`)
  }
  if ([401, 403, 404, 410].includes(response.status))
    throw new Error(`${site} account or public games unavailable. Check the username or upload a PGN.`)
  if (!response.ok) throw new TryLaterError(`${site} returned HTTP ${response.status}. Try again later.`)
  if (response.headers.get('Content-Type')?.includes('text/html'))
    throw new TryLaterError(`${site} returned a web page instead of games. Try later or upload a PGN.`)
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
  error?: string
}

function lichessName(player?: LichessPlayer) {
  return field(player?.user?.name) || field(player?.user?.id) || (player?.aiLevel ? 'Stockfish' : '')
}

export const unfinishedGame = 'Unfinished or aborted'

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
  const standard = game.variant === 'standard' && (!game.initialFen || game.initialFen === START_FEN)
  return {
    id: field(game.id),
    time: game.createdAt ?? NaN,
    ...(['created', 'started'].includes(field(game.status)) && { ongoing: true as const }),
    white: lichessName(game.players?.white),
    black: lichessName(game.players?.black),
    pgn: field(game.moves),
    // Someone can resign or run out of time before the first move.
    error: unfinished ? unfinishedGame : !standard ? 'Non-standard games' : game.moves === '' ? noMovesPlayed : '',
  }
}

/** A player's games, latest first, with those still being played. since, until: only the games that
 * started between these times. Both are a little wider than asked: the API's own ends are unclear. */
export function lichessGames(name: string, { since = 0, until }: { since?: number; until?: number }, signal: AbortSignal) {
  const url = new URL('https://lichess.org/api/games/user/' + name)
  if (since > minLichessTime) url.searchParams.set('since', String(since - 1))
  if (until !== undefined) url.searchParams.set('until', String(Math.max(until + 1, minLichessTime)))
  url.searchParams.set('moves', 'true')
  url.searchParams.set('ongoing', 'true')
  return lichessRecords(url, signal)
}

/** Lichess gives up to 300 games by ID in one request, and leaves out those it no longer has. */
export async function* lichessById(ids: string[], signal: AbortSignal) {
  const url = new URL('https://lichess.org/api/games/export/_ids')
  url.searchParams.set('moves', 'true')
  for (let i = 0; i < ids.length; i += 300) yield* lichessRecords(url, signal, ids.slice(i, i + 300))
}

async function* lichessRecords(url: URL, signal: AbortSignal, ids?: string[]) {
  const response = await request(url.href, 'lichess', signal, ids)
  // Full exports can span many MiB. Bound the unfinished record instead of
  // the entire stream. Null discards an oversized record up to its newline.
  let pending: string | null = ''
  for await (const chunk of chunks(response, signal, Infinity)) {
    let at = 0
    for (let i = chunk.indexOf('\n'); i >= 0; i = chunk.indexOf('\n', at)) {
      signal.throwIfAborted()
      if (pending === null || pending.length + i - at > maxRecordChars) yield null
      else {
        const line = pending + chunk.slice(at, i)
        if (line.trim()) yield lichessGame(line)
      }
      pending = ''
      at = i + 1
    }
    if (pending !== null && pending.length + chunk.length - at <= maxRecordChars) pending += chunk.slice(at)
    else pending = null
  }
  if (pending === null) yield null
  else if (pending.trim()) yield lichessGame(pending)
}

interface ChessComGame {
  url?: string
  rules?: string
  end_time?: number
  white?: { username?: string }
  black?: { username?: string }
  pgn?: string
}

function chessComGame(game: ChessComGame): RecordData | null {
  if (!game || typeof game !== 'object') return null
  return {
    // Keep live and daily IDs distinct. A query string or trailing slash isn't a new game.
    id: field(game.url).split(/[?#]/)[0].replace(/\/$/, ''),
    time: typeof game.end_time === 'number' ? game.end_time * 1000 : NaN,
    white: field(game.white?.username),
    black: field(game.black?.username),
    pgn: field(game.pgn),
    error: game.rules === 'chess' ? '' : 'Non-standard games',
  }
}

async function archive(url: string, signal: AbortSignal, key: 'archives' | 'games') {
  const response = await request(url, 'chesscom', signal)
  let body = ''
  for await (const chunk of chunks(response, signal)) body += chunk
  const records: unknown = JSON.parse(body)?.[key]
  if (!Array.isArray(records)) throw new TryLaterError('Chess.com returned an unreadable archive. Try again later.')
  return records
}

/** An account's monthly archives, latest first, without those `skip` names. */
export async function* chessComMonths(
  name: string, skip: ReadonlySet<string>, signal: AbortSignal, stage: (message: string) => void,
) {
  const base = 'https://api.chess.com/pub/player/' + name + '/games/'
  const months = new Set<string>()
  for (const entry of await archive(base + 'archives', signal, 'archives')) {
    // Never follow URLs supplied by an archive. Only extract months for this account.
    const url = field(entry).toLowerCase()
    const month = url.slice(base.length)
    if (url.startsWith(base) && archiveMonth.test(month) && !skip.has(month)) months.add(month)
  }
  let n = 0
  for (const month of [...months].sort().reverse()) {
    signal.throwIfAborted()
    stage(`Chess.com · ${month} (${++n}/${months.size})`)
    const games: ChessComGame[] = await archive(base + month, signal, 'games')
    // An archive has its oldest game first.
    yield { month, games: games.reverse().flatMap((entry) => {
      const game = chessComGame(entry)
      return game ? [{ ...game, month }] : []
    }) }
  }
}

export function failure(err: unknown, site: string): Error {
  if (err instanceof TypeError) return new TryLaterError(`Couldn’t reach ${site}. Check your connection, or use a PGN file.`)
  if (err instanceof SyntaxError) return new TryLaterError(`${site} returned unreadable data. Try again later.`)
  return err instanceof Error ? err : new Error(`Couldn’t load games from ${site}.`)
}
