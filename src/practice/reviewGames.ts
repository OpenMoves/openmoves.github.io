import { exportPgn } from '../export'
import { parsePgn } from '../pgn/parse'
import type { Color } from '../pgn/types'
import { buildRepertoire, type Repertoire } from '../repertoire'
import type { Account } from './accountHistory'
import { accountId } from './accountRows'
import { createLineChecker, playerIssue, readPublicLine, type CheckedGame, type SavedLine } from './gameCheck'
import type { HistoryGame } from './gameHistory'
import { usernameKey } from './gameSources'
import { RecentEncounters, type RecentSummary } from './recent'

/** Where a review's games come from: a Lichess or Chess.com account, or a PGN file uploaded on
 * the Review page, with your name in its games as the username. */
export type GameSource = Account | { provider: 'pgn'; username: string; id: string; name: string }

export const sourceKey = (source: GameSource) => source.provider === 'pgn' ? 'pgn/' + source.id : accountId(source)

/** date: when it was played, as the PGN says, for a game without an exact time. */
export type ReviewGame = HistoryGame & { date?: string }

export interface ReviewSource {
  account: GameSource
  games: ReviewGame[]
  /** Appended batches can be in arrival order until the account load finishes. */
  live?: boolean
  /** Inclusive start and exclusive end in UTC milliseconds. */
  start: number
  end: number
}

export interface ReviewResult {
  rows: CheckedGame[]
  checked: number
  received: number
  skipped: Record<string, number>
  recent?: RecentSummary
}

/** Merge at the position level before checking any game. An end of one book
 * may be a decision in another, including after a transposition. */
export function combineBooks(books: Repertoire[]): Repertoire {
  const games = books.flatMap((book) => {
    // Practice already stores the playable chapters. For a book with live
    // switches, use Reduce's transposition-aware export to omit hidden moves.
    if (book.nodes.every((node) => node.enabled)) return book.games
    const output = exportPgn(book, { mode: 'chapters', comments: true, nags: true }, '')
    const parsed = parsePgn(output.text)
    if (parsed.warnings.length) throw new Error(parsed.warnings[0].message)
    return parsed.games
  })
  return buildRepertoire(games.map((game, index) => ({ ...game, index })))
}

// Large histories store some games as raw moves. Reuse recent parses while
// allowing the browser to reclaim their position strings under memory pressure.
const parsed = new WeakMap<HistoryGame, { pgn: string; line: WeakRef<SavedLine> }>()

async function readLine(game: HistoryGame, signal: AbortSignal) {
  const { pgn } = game
  const previous = parsed.get(game)
  const saved = previous?.pgn === pgn && previous.line.deref()
  if (saved) return saved
  const line = await readPublicLine(game, signal)
  if (typeof line !== 'string') parsed.set(game, { pgn, line: new WeakRef(line) })
  return line
}

const gameId = ({ provider }: GameSource, id: string) => provider === 'pgn' ? id : provider + ':' + id

/** A game's moves, or why it doesn't count. Undefined when it was played outside the dates.
 * `seen` collects the ids of the games that count, over all sources. */
export async function countedLine(
  game: ReviewGame, { account, start, end }: ReviewSource, color: Color, seen: Set<string>, signal: AbortSignal,
): Promise<SavedLine | string | undefined> {
  const { id, time } = game
  if (!Number.isSafeInteger(time) || time <= 0 || time > Date.now()) return 'Invalid game date'
  if (time < start || time >= end) return undefined
  // A PGN game's id is already its Lichess or Chess.com link, or unique to its file.
  const sourceId = gameId(account, id)
  const issue = !id ? 'Missing game ID' : seen.has(sourceId) ? 'Duplicate games' : playerIssue(game, color, usernameKey(account.username))
  if (issue) return issue
  const line = game.line ?? await readLine(game, signal)
  if (typeof line !== 'string') seen.add(sourceId)
  return line
}

/** Compare cached games only. Account attribution happens per source, but
 * the most recent encounters are shared across all selected sources. */
export async function reviewGames(
  sources: ReviewSource[],
  rep: Repertoire,
  color: Color,
  recent: boolean,
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
  limit?: number,
): Promise<ReviewResult> {
  return createReview(rep, color, recent, limit)(sources, signal, onProgress)
}

function extendsSource(next: ReviewSource | undefined, previous: ReviewSource) {
  return !!next && next.account.provider === previous.account.provider &&
    next.account.username === previous.account.username && next.start === previous.start && next.end === previous.end &&
    next.games.length >= previous.games.length &&
    (next.games === previous.games || previous.games.every((game, i) => next.games[i] === game))
}

export function extendsReview(next: ReviewSource[], previous: ReviewSource[]) {
  return previous.every((source, i) => extendsSource(next[i], source))
}

// Live account snapshots append immutable records. Reuse the book index and
// retained encounters, but rebuild on replacement, removal, or a filter change.
// Never continue a partially mutated accumulator after cancellation.
export function createReview(rep: Repertoire, color: Color, recent: boolean, limit?: number, deviations = false) {
  let check: ReturnType<typeof createLineChecker> | undefined
  function initial() {
    return {
      sources: [] as ReviewSource[],
      seen: new Set<string>(),
      skipped: Object.create(null) as Record<string, number>,
      visits: recent ? new RecentEncounters(limit) : null,
      rows: [] as (CheckedGame & { time: number })[],
      received: 0, checked: 0,
    }
  }
  let previous = initial()
  return async (sources: ReviewSource[], signal: AbortSignal,
    onProgress?: (done: number, total: number) => void): Promise<ReviewResult> => {
    signal.throwIfAborted()
    check ??= createLineChecker(rep, color, recent, deviations)
    // One canonical pass after overlapping streams settle gives tied timestamps
    // the same provider order and game numbers as reopening the saved histories.
    const settled = sources.length > 1 && previous.sources.some(s => s.live) && !sources.some(s => s.live)
    const state = !settled && extendsReview(sources, previous.sources) ? previous : initial()
    previous = initial()
    const { seen, skipped, rows, visits } = state
    const skip = (reason: string) => {
      skipped[reason] = (skipped[reason] ?? 0) + 1
    }
    const total = sources.reduce((n, source) => n + source.games.length, 0)
    let done = state.sources.reduce((n, source) => n + source.games.length, 0)
    let { received, checked } = state
    let lastYield = performance.now()
    onProgress?.(done, total)
    signal.throwIfAborted()
    for (const [index, source] of sources.entries()) {
      const { account, games, start, end } = source
      if (!(start < end)) throw new Error('Choose a valid game date range.')
      const { provider } = account
      for (let i = state.sources[index]?.games.length ?? 0; i < games.length; i++) {
        const game = games[i]
        if (performance.now() - lastYield > 32) {
          onProgress?.(done, total)
          await new Promise((resolve) => setTimeout(resolve, 0))
          lastYield = performance.now()
        }
        signal.throwIfAborted()
        done++
        const line = await countedLine(game, source, color, seen, signal)
        if (line === undefined) continue
        received++
        if (typeof line === 'string') {
          skip(line)
          continue
        }
        const { id, time, white, black } = game
        const date = game.date ?? new Date(time).toISOString().slice(0, 19).replace('T', ' ')
        const row = {
          number: ++checked, provider: provider === 'pgn' ? undefined : provider, sourceId: gameId(account, id), time, date, white, black, error: '',
          ...check(line),
        }
        if (visits) visits.add(row, time)
        else rows.push(row)
      }
    }
    onProgress?.(done, total)
    signal.throwIfAborted()
    previous = { ...state, sources, checked, received }
    // Rows already visible in an earlier snapshot must retain their numbering.
    const sorted = rows.slice().sort((a, b) => b.time - a.time).map((row, i) => ({ ...row, number: i + 1 }))
    return { rows: sorted, checked, received, skipped: { ...skipped }, recent: visits?.summary() }
  }
}
