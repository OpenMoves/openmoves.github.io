import type { Color } from '../pgn/types'
import type { KV } from '../storage/kv'
import { plural } from '../ui/format'
import { conflictingNames, invalidMoves, readPublicLine } from './gameCheck'
import { historyEntries, historyInfo, historyKey, readHistory, type Coverage, type HistoryData, type HistoryGame } from './gameHistory'
import { failure, lichessById, lichessHistory, providers, publicRecords, validateQuery, type GameQuery, type Provider } from './gameSources'

export interface Account {
  provider: Provider
  username: string
}

export interface AccountHistory {
  account: Account
  games: HistoryGame[]
  /** Zero for an empty response or a partial, unsaved preview. */
  savedAt: number
  partial: string
}

const colors: Color[] = ['w', 'b']
const queryFor = (account: Account): GameQuery => ({ ...account, username: account.username.trim(), from: '', to: '' })

function side(game: HistoryGame, name: string): Color | undefined {
  const white = game.white.toLowerCase() === name
  const black = game.black.toLowerCase() === name
  return white === black ? undefined : white ? 'w' : 'b'
}

interface Cache {
  full: Partial<Record<Color, HistoryData>>
  ranges: HistoryData[]
  verified: Partial<Record<Color, Coverage>>
}

// Neither the key name nor a count (even exactly 500) establishes completeness.
// Require the marker written with a finished account import, on both records.
function checkpoint(data: HistoryData, color: Color) {
  const c = data.coverage
  const scope = data.query.provider === 'lichess' ? color : 'both'
  if (!data.limited && c?.version === 1 && c.scope === scope &&
      Number.isSafeInteger(c.checkedAt) && c.checkedAt > 0 && c.checkedAt <= data.savedAt &&
      Number.isSafeInteger(c.since) && c.since > 0 && c.since <= c.checkedAt &&
      Array.isArray(c.pending) && c.pending.every((id) => typeof id === 'string' && /^[a-z0-9]{1,12}$/i.test(id)) &&
      (scope !== 'both' || c.pending.length === 0)) return c
}

/** The original per-repertoire flow stores both colors together for Chess.com
 * and separately for Lichess. Never use a 500-game range as an update cursor. */
async function loadCache(kv: KV, query: GameQuery): Promise<Cache> {
  const full: Cache['full'] = {}
  const ranges: HistoryData[] = []
  const verified: Cache['verified'] = {}
  async function load(color: Color, all: boolean) {
    try {
      const info = await historyInfo(kv, historyKey(query, color, all), color, all)
      if (!info) return
      const data = await readHistory({ kv, action: 'saved' }, validateQuery(info.query, all), color)
      if (!data || info.savedAt !== data.savedAt || info.count !== data.count) throw new Error()
      if (all && !info.limited && JSON.stringify(info.coverage) === JSON.stringify(data.coverage)) {
        verified[color] = checkpoint(data, color)
      }
      return data
    } catch {
      throw new Error('Couldn’t read saved games. Retry or remove the saved copy.')
    }
  }
  for (const color of colors) {
    const data = await load(color, true)
    if (data) full[color] = data
    if (query.provider === 'chesscom') break
  }
  // A custom search can contain a game that did not exist at the last
  // checkpoint. An overlapping subset alone should never force a rescan.
  let known: Set<string> | undefined
  for (const color of colors) {
    const range = await load(color, false)
    if (!range) continue
    known ??= new Set(Object.values(full).flatMap((data) => data.games.map((game) => game.id)))
    if (range.games.some((game) => !known!.has(game.id))) ranges.push(range)
  }
  return { full, ranges, verified }
}

function savedGames(cache: Cache, name: string) {
  const records = new Map<string, HistoryGame>()
  const histories = [...Object.values(cache.full), ...cache.ranges].sort((a, b) => b.savedAt - a.savedAt)
  for (const { games } of histories) {
    for (const game of games) {
      if (!side(game, name)) continue
      if (!game.id || game.time <= 0 || game.time > Date.now()) throw new Error('Invalid saved game ID or date.')
      if (!records.has(game.id)) records.set(game.id, game)
    }
  }
  return records
}

const newestFirst = (a: HistoryGame, b: HistoryGame) => b.time - a.time || a.id.localeCompare(b.id)

function moveWarning(games: HistoryGame[]) {
  const invalid = games.filter((game) => game.error === invalidMoves).length
  return invalid ? `Skipped ${plural(invalid, 'game')} with unreadable moves.` : ''
}

export async function readAccount(kv: KV, account: Account): Promise<AccountHistory | null> {
  const query = queryFor(account)
  const { name } = validateQuery(query, true)
  const cache = await loadCache(kv, query)
  const { full, ranges } = cache
  const histories = [...Object.values(full), ...ranges]
  if (!histories.length) return null
  const games = [...savedGames(cache, name).values()].sort(newestFirst)
  let partial = ''
  if (ranges.length) partial = 'Includes a saved date range. Update to load the full history.'
  else if (account.provider === 'lichess' && (!full.w || !full.b))
    partial = `Only ${full.w ? 'White' : 'Black'} history saved. Update to load both colors.`
  else if (!cache.verified.w || (account.provider === 'lichess' && !cache.verified.b))
    partial = 'History may be incomplete. Update to check all dates and both colors.'
  const pending = pendingGames(cache)
  return {
    account, games, savedAt: Math.min(...histories.map((h) => h.savedAt)),
    partial: [partial, pendingWarning(pending.size), moveWarning(games)].filter(Boolean).join(' '),
  }
}

/** Explicit removal covers both legacy date ranges and the full account, never other users. */
export async function removeAccount(kv: KV, account: Account) {
  const query = queryFor(account)
  validateQuery(query, true)
  const entries: Record<string, undefined> = {}
  for (const color of colors) {
    for (const all of [true, false]) {
      const key = historyKey(query, color, all)
      entries[key] = entries[key + '/games'] = undefined
    }
  }
  await kv.put(entries)
}

function pendingGames(cache: Cache) {
  const ids = new Map<string, Color>()
  for (const color of colors) {
    for (const id of cache.verified[color]?.pending ?? []) ids.set(id, color)
  }
  return ids
}

function pendingWarning(n: number) {
  return n ? `${plural(n, 'unfinished or unavailable game')}. Update to check again.` : ''
}

// A verified pair can share one export. A missing or capped side requires
// a complete scan of that side. Old saves without checkpoints need one
// full pass to recover missing starts, including games that finished late.
async function* updates(
  query: GameQuery, cache: Cache, signal: AbortSignal, report: (stage: string) => void,
  pending: Map<string, Color>, recheck: Set<Color>,
) {
  const range = validateQuery(query, true)
  const { w, b } = cache.verified
  if (query.provider === 'chesscom') {
    const prior = !recheck.size && w && cache.full.w ? { ...cache.full.w, checkedAt: w.checkedAt } : undefined
    yield* publicRecords(range, signal, report, undefined, prior)
    return
  }
  const unresolved = new Set(pending.keys())
  const scopes = recheck.size === 1 ? colors : [undefined]
  for (const color of scopes) {
    const all = color ? recheck.has(color) : recheck.size > 0
    const since = all ? 1 : color ? cache.verified[color]!.since : Math.min(w!.since, b!.since)
    const label = color ? color === 'w' ? 'White' : 'Black' : 'both colors'
    report(`Lichess · ${label}${all ? ' · all dates' : ''}`)
    for await (const game of lichessHistory({ ...range, start: since }, signal, report, color)) {
      if (game) unresolved.delete(game.id)
      yield game
    }
  }
  if (unresolved.size) {
    report('Checking unfinished Lichess games')
    yield* lichessById([...unresolved], signal)
  }
}

/** An isolated bad PGN in an otherwise complete initial download can be
 * kept for diagnostics. Unresolved player conflicts invalidate the batch. */
async function validated(game: HistoryGame, provider: Provider, name: string, signal: AbortSignal) {
  if (game.error || game.line) return game
  const line = await readPublicLine(game, provider, name, signal)
  if (line === conflictingNames) return null
  return typeof line === 'string' ? { ...game, error: line } : { ...game, line }
}

function canMerge(record: HistoryGame, previous: HistoryGame | undefined, updating: boolean) {
  if (updating && record.error === invalidMoves && previous?.error !== invalidMoves) return false
  if (!previous) return true
  if (!previous.error && record.error) return false
  return previous.time === record.time &&
    previous.white.toLowerCase() === record.white.toLowerCase() &&
    previous.black.toLowerCase() === record.black.toLowerCase()
}

/** Publish both side indexes and the corresponding games in a single transaction. */
function entriesFor(
  query: GameQuery, games: HistoryGame[], savedAt: number, checkedAt: number, pending: Map<string, Color>,
) {
  // The export can take minutes. Anchor the next request before it began
  // and allow for Lichess's delayed ongoing records, even on a busy account.
  const since = Math.max(1, Math.min(games[0].time, checkedAt - 120_000))
  const name = query.username.toLowerCase()
  const entries: Record<string, unknown> = {}
  const scopes: Color[] = query.provider === 'lichess' ? colors : ['w']
  for (const color of scopes) {
    const records = query.provider === 'lichess' ? games.filter((g) => side(g, name) === color) : games
    const coverage: Coverage = {
      version: 1, scope: query.provider === 'lichess' ? color : 'both', checkedAt, since,
      pending: [...pending].filter(([, side]) => side === color).map(([id]) => id),
    }
    const info = { query, count: records.length, savedAt, limited: false, coverage }
    Object.assign(entries, historyEntries(historyKey(query, color, true), info, records))
  }
  return entries
}

export async function syncAccount(
  kv: KV,
  account: Account,
  signal: AbortSignal,
  progress: (message: string) => void,
  recheckAll = false,
  // New, validated records only. Saving still requires the whole export to succeed.
  onBatch?: (games: HistoryGame[]) => void,
): Promise<AccountHistory> {
  const query = queryFor(account)
  const { name } = validateQuery(query, true)
  signal.throwIfAborted()
  progress('Reading saved games…')
  const cache = await loadCache(kv, query)
  signal.throwIfAborted()
  const records = savedGames(cache, name)
  const updating = records.size > 0
  const pending = pendingGames(cache)
  const checkedAt = Date.now()
  const recheck = new Set(colors.filter((color) =>
    recheckAll || !cache.verified[query.provider === 'lichess' ? color : 'w']))
  // A newer range might contain a previously missing old finish. Check
  // that side again so that the range never becomes an incremental cursor.
  for (const range of cache.ranges) {
    for (const game of range.games) {
      const color = side(game, name)
      if (color) recheck.add(color)
    }
  }
  const mustConfirm = new Set<string>()
  for (const game of records.values()) {
    if (query.provider === 'chesscom' || recheck.has(side(game, name)!)) mustConfirm.add(game.id)
  }
  const received = new Set<string>()
  const site = providers[query.provider]
  let stage: string = site
  let invalid = 0
  let parsedSize = 0
  let lastYield = performance.now()
  const report = (message = stage) => {
    stage = message
    progress(stage + ' · ' + plural(records.size, 'game'))
  }
  // Publish the first game promptly, then coalesce bursts. A timer also
  // flushes small chunks while waiting for the next line or monthly archive.
  let batch: HistoryGame[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let published = false
  const publish = () => {
    timer = undefined
    if (!batch.length || signal.aborted) return
    report()
    onBatch?.(batch)
    batch = []
    published = true
  }
  report()
  try {
    if (updating && recheck.size) report('Checking missing history')
    for await (const game of updates(query, cache, signal, report, pending, recheck)) {
      signal.throwIfAborted()
      if (performance.now() - lastYield > 40) {
        report()
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        lastYield = performance.now()
      }
      if (!game?.id || !Number.isSafeInteger(game.time) || game.time <= 0 || game.time > Date.now() || !side(game, name)) {
        invalid++
        continue
      }
      const previous = records.get(game.id)
      if (query.provider === 'lichess') {
        const color = side(game, name)!
        if (!/^[a-z0-9]{1,12}$/i.test(game.id) || (pending.has(game.id) && pending.get(game.id) !== color)) {
          invalid++
          continue
        }
        if (game.ongoing) {
          if (!previous) pending.set(game.id, color)
          continue
        }
        pending.delete(game.id)
        if (game.error === 'Unfinished or aborted') continue
      }
      // Older Chess.com archives are yielded by reference from the local cache.
      mustConfirm.delete(game.id)
      if (game === previous || received.has(game.id)) continue
      const record = await validated(game, query.provider, name, signal)
      if (!record || !canMerge(record, previous, updating)) {
        invalid++
        continue
      }
      received.add(game.id)
      // Fall back to the original move text instead of truncating large histories.
      if (record.line && record.pgn) {
        if (parsedSize < 32 * 1024 * 1024) {
          parsedSize += JSON.stringify(record.line).length
          record.pgn = ''
          delete record.chessCom
        } else delete record.line
      }
      records.set(record.id, record)
      if (received.size === 1) report()
      if (onBatch && !previous) {
        batch.push(record)
        if (!published) publish()
        else timer ??= setTimeout(publish, 350)
      }
    }
  } catch (err) {
    signal.throwIfAborted()
    throw new Error(failure(err, site))
  } finally {
    clearTimeout(timer)
    publish()
  }
  signal.throwIfAborted()
  const games = [...records.values()].sort(newestFirst)
  const unreadable = moveWarning(games)
  const partial = [pendingWarning(pending.size), unreadable].filter(Boolean).join(' ')
  if (invalid || (unreadable && !games.some((game) => !game.error))) {
    const usable = games.filter((g) => g.error !== invalidMoves)
    if (!updating) invalid += games.length - usable.length
    const warning = `${site} returned ${plural(invalid, 'invalid game record')}.`
    if (updating || !usable.some((game) => !game.error)) throw new Error(warning + ' Saved games are unchanged.')
    return { account, games: usable, savedAt: 0, partial: warning + ' Partial results were not saved.' }
  }
  // A shortened export must never upgrade a partial save or erase a month.
  if (mustConfirm.size)
    throw new Error(`${site} omitted ${plural(mustConfirm.size, 'saved game')}. History may be incomplete. Saved games are unchanged.`)
  if (!games.length) return { account, games, savedAt: 0, partial }
  const savedAt = Date.now()
  progress('Saving games…')
  signal.throwIfAborted()
  try {
    await kv.put(entriesFor(query, games, savedAt, checkedAt, pending))
  } catch {
    throw new Error('Couldn’t save games. Check browser storage. Earlier saves are unchanged.')
  }
  return { account, games, savedAt, partial }
}
