import { exportPgn } from '../export'
import { parsePgn } from '../pgn/parse'
import type { Color } from '../pgn/types'
import { buildRepertoire, type Repertoire } from '../repertoire'
import type { Account } from './accountHistory'
import { createLineChecker, playerIssue, readGameLine, type CheckedGame, type SavedLine } from './gameCheck'
import type { HistoryGame } from './gameHistory'
import { RecentEncounters, type RecentSummary } from './recent'

export interface ReviewSource {
  account: Account
  games: HistoryGame[]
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
  const saved = previous && previous.pgn === pgn && previous.line.deref()
  if (saved) return saved
  const line = await readGameLine(pgn, () => signal.throwIfAborted()).catch(() => null)
  signal.throwIfAborted()
  if (line) parsed.set(game, { pgn, line: new WeakRef(line) })
  return line
}

/** Compare cached games only. Account attribution happens per source, but
 * the five latest encounters are shared across all selected sources. */
export async function reviewGames(
  sources: ReviewSource[],
  rep: Repertoire,
  color: Color,
  recent: boolean,
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<ReviewResult> {
  signal.throwIfAborted()
  const check = createLineChecker(rep, color, recent)
  const visits = recent ? new RecentEncounters() : null
  const rows: (CheckedGame & { time: number })[] = []
  const seen = new Set<string>()
  const skipped: Record<string, number> = Object.create(null)
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1
  }
  const total = sources.reduce((n, source) => n + source.games.length, 0)
  let done = 0
  let received = 0
  let checked = 0
  let lastYield = performance.now()
  onProgress?.(done, total)
  signal.throwIfAborted()
  for (const { account, games, start, end } of sources) {
    if (!(start < end)) throw new Error('Choose a valid game date range.')
    const name = account.username.trim().toLowerCase()
    const { provider } = account
    for (const game of games) {
      if (performance.now() - lastYield > 32) {
        onProgress?.(done, total)
        await new Promise((resolve) => setTimeout(resolve, 0))
        lastYield = performance.now()
      }
      signal.throwIfAborted()
      done++
      const { id, time, white, black } = game
      if (!Number.isSafeInteger(time) || time <= 0 || time > Date.now()) {
        received++
        skip('Invalid game date')
        continue
      }
      if (time < start || time >= end) continue
      received++
      const sourceId = provider + ':' + id
      const issue = !id ? 'Missing game ID' : seen.has(sourceId) ? 'Duplicate games' : playerIssue(game, color, name)
      if (issue) {
        skip(issue)
        continue
      }
      const line = game.line ?? await readLine(game, signal)
      if (!line) {
        skip('Invalid game or moves')
        continue
      }
      if ((line.white && line.white.toLowerCase() !== white.toLowerCase()) ||
          (line.black && line.black.toLowerCase() !== black.toLowerCase())) {
        skip('Conflicting player names')
        continue
      }
      seen.add(sourceId)
      const date = new Date(time).toISOString().slice(0, 19).replace('T', ' ')
      const row = { number: ++checked, provider, sourceId, time, date, white, black, error: '', ...check(line) }
      if (visits) visits.add(row, time)
      else rows.push(row)
    }
  }
  rows.sort((a, b) => b.time - a.time)
  rows.forEach((row, i) => { row.number = i + 1 })
  onProgress?.(done, total)
  signal.throwIfAborted()
  return { rows, checked, received, skipped, recent: visits?.summary() }
}
