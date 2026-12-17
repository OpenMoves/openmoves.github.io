import type { Color } from '../pgn/types'
import type { Repertoire } from '../repertoire'
import { createLineChecker, readGameLine, playerIssue, type CheckedGame } from './gameCheck'
import { HistoryWriter, readHistory, type HistoryGame, type HistoryOptions } from './gameHistory'
import { RecentEncounters, type RecentSummary } from './recent'
import { failure, providers, publicRecords, validateQuery, type GameQuery } from './gameSources'

export const gameLimit = 500

export interface LoadProgress {
  stage: string
  received: number
  checked: number
}

export interface PublicSummary {
  query: GameQuery
  checked: number
  recent?: RecentSummary
  received: number
  skipped: Record<string, number>
  partial: string
  savedAt?: number
  openedLocally?: boolean
  cacheWarning?: string
}

export type PublicSnapshot = PublicSummary & { rows: CheckedGame[] }

/** Route downloaded and saved games through the same current-repertoire
 * comparison. Only fetch on explicit submit.
 * Snapshots are provisional. The return value always carries the final status. */
export async function loadPublicGames(
  query: GameQuery,
  rep: Repertoire,
  color: Color,
  signal: AbortSignal,
  onProgress?: (progress: LoadProgress) => void,
  mode: 'first' | 'recent' = 'first',
  onSnapshot?: (data: PublicSnapshot) => void,
  history?: HistoryOptions,
): Promise<PublicSnapshot> {
  const range = validateQuery(query, mode === 'recent')
  const recent = range.allHistory ? new RecentEncounters() : null
  const site = providers[range.provider]
  const check = createLineChecker(rep, color, range.allHistory)
  const local = history?.action === 'saved'
  const writer = history?.kv.persistent && !local ? new HistoryWriter() : null
  const seen = new Set<string>()
  const rows: CheckedGame[] = []
  const skipped: Record<string, number> = {}
  let checked = 0
  let received = 0
  let partial = ''
  let stage = local ? 'Comparing saved games' : range.provider === 'lichess' ? 'Loading Lichess games' : 'Finding Chess.com archives'
  const report = (message = stage) => {
    stage = message
    onProgress?.({ stage, received, checked })
  }
  function snapshot(): PublicSnapshot {
    return {
      query: { ...query, username: query.username.trim() },
      received, checked, skipped: { ...skipped }, partial, rows: rows.slice(),
      recent: recent?.summary(),
    }
  }

  // Show the first playable data immediately. Coalesce subsequent updates,
  // including the tail of a chunk when the next network read stalls.
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastSnapshot = -Infinity
  function publish() {
    timer = undefined
    if (signal.aborted) return
    lastSnapshot = performance.now()
    report()
    if (!signal.aborted) onSnapshot?.(snapshot())
  }
  function update() {
    if (local || !onSnapshot || !checked || timer !== undefined) return
    const remaining = 200 - (performance.now() - lastSnapshot)
    if (remaining <= 0) publish()
    else timer = setTimeout(publish, remaining)
  }

  async function compare(game: HistoryGame | null) {
    if (!game && recent) return 'Invalid or oversized game record'
    if (!game || !game.id || !Number.isSafeInteger(game.time)) return 'Missing or invalid game data'
    const { id, time, white, black, pgn } = game
    if (time < range.start || time >= range.end) return recent ? 'Invalid game date' : 'Outside date range'
    if (seen.has(id)) return 'Duplicate games'
    const reason = playerIssue(game, color, range.name)
    if (reason) return reason
    if (!pgn && !game.line) return 'Missing moves'
    if (pgn.length > 256_000) return 'Game over 256,000 characters'

    // Public player fields supply both sides even when the PGN has no
    // headers. Never use contradictory headers to attribute a departure.
    const line = game.line ?? await readGameLine(pgn, () => signal.throwIfAborted()).catch(() => null)
    signal.throwIfAborted()
    if (!line) return 'Invalid game or moves'
    if (
      (line.white && line.white.toLowerCase() !== white.toLowerCase()) ||
      (line.black && line.black.toLowerCase() !== black.toLowerCase())
    ) return 'Conflicting player names'
    if (writer) game.line = line
    const row = check(line)
    seen.add(id)
    const date = new Date(time).toISOString().slice(0, recent ? 19 : 16).replace('T', ' ')
    const validated = { number: ++checked, white, black, date, error: '', result: row.result }
    if (recent) recent.add({ ...validated, time, encounters: row.encounters }, time)
    else rows.push(validated)
    return ''
  }

  report()
  const prior = history && (local || writer) ? await readHistory(history, range, color) : undefined
  signal.throwIfAborted()
  let lastYield = performance.now()
  try {
    const records = local && prior ? prior.games : publicRecords(range, signal, report, color, prior)
    for await (const game of records) {
      signal.throwIfAborted()
      const reason = await compare(game)
      writer?.add(game)
      received++
      if (reason) skipped[reason] = (skipped[reason] ?? 0) + 1
      if (!recent && checked === gameLimit) {
        partial = `Reached the ${gameLimit}-game limit. There may be older games. Choose a shorter date range to check them.`
        break
      }
      update()
      // A batch of short games can block paint and Cancel even though no
      // individual game reaches the parser's time slice.
      if (performance.now() - lastYield > 40) {
        report()
        await new Promise((resolve) => setTimeout(resolve, 0))
        lastYield = performance.now()
      } else if (received === 1) report()
    }
    signal.throwIfAborted()
  } catch (err) {
    if (signal.aborted) {
      if (!received) signal.throwIfAborted()
      partial = 'Loading cancelled. Only games already processed are shown.'
    } else {
      const message = failure(err, site)
      if (!received) throw new Error(message)
      partial = `${stage} stopped. ${message}`
    }
  } finally {
    clearTimeout(timer)
  }
  const limited = !recent && checked === gameLimit
  const interrupted = !!partial && !limited
  if (recent && !partial) {
    const expected = new Set(['You played White', 'You played Black', 'Duplicate games', 'Non-standard games', 'Unfinished or aborted'])
    if (Object.keys(skipped).some((reason) => !expected.has(reason)))
      partial = 'Some game records could not be checked. See skipped games for details.'
  }
  report()
  const result = snapshot()
  if (local) return { ...result, savedAt: prior?.savedAt, openedLocally: true }
  if (!writer || !history) return result
  // A completed export can contain individual uncheckable games. Preserve
  // its skip counts on first save, but never downgrade a good previous scan.
  const badRecords = recent && partial && (prior || history.action === 'refresh' || !checked)
  if (signal.aborted || interrupted || badRecords)
    return { ...result, cacheWarning: 'Incomplete scan. Saved games are unchanged.' }
  if (!received) return history.action === 'refresh'
    ? { ...result, cacheWarning: 'Saved games are unchanged.' }
    : result
  return { ...result, ...await writer.save(history.kv, result.query, color, !!recent, limited) }
}
