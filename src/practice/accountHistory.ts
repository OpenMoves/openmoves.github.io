import type { Color } from '../pgn/types'
import { ConflictError, StaleDataError, type KV } from '../storage/kv'
import { plural } from '../ui/format'
import { conflictingNames, invalidMoves, readPublicLine } from './gameCheck'
import {
  historyEntries, historyInfo, historyKey, readHistory, SavedGamesChangedError,
  type Coverage, type HistoryData, type HistoryGame, type PartialScan,
} from './gameHistory'
import {
  failure, lichessById, lichessHistory, providers, publicRecords, validateQuery,
  type GameQuery, type MonthVisit, type Provider,
} from './gameSources'

export interface Account {
  provider: Provider
  username: string
}

export interface AccountHistory {
  account: Account
  games: HistoryGame[]
  /** Zero for an empty response or an unsaved preview. A partial history can be saved. */
  savedAt: number
  partial: string
}

/** The scan stopped early, after saving its valid games as a partial history. */
export class PartialSyncError extends Error {
  constructor(message: string, readonly saved: AccountHistory) {
    super(message)
    this.name = 'PartialSyncError'
  }
}

const colors: Color[] = ['w', 'b']
const day = 86_400_000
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
  /** The ledger of an earlier partial account scan. */
  scan?: PartialScan
  /** Each index entry as it was read (undefined: none), to save only over the same version. */
  read: Record<string, unknown>
}

// Neither the key name nor a count (even exactly 500) establishes completeness.
// Require the marker written with a finished account import, on both records.
function checkpoint(data: HistoryData, color: Color) {
  const c = data.coverage
  const scope = data.query.provider === 'lichess' ? color : 'both'
  if (!data.limited && data.partial === undefined && c?.version === 1 && c.scope === scope &&
      Number.isSafeInteger(c.checkedAt) && c.checkedAt > 0 && c.checkedAt <= data.savedAt &&
      Number.isSafeInteger(c.since) && c.since > 0 && c.since <= c.checkedAt &&
      Array.isArray(c.pending) && c.pending.every((id) => typeof id === 'string' && /^[a-z0-9]{1,12}$/i.test(id)) &&
      (scope !== 'both' || c.pending.length === 0)) return c
}

const archiveMonth = /^\d{4}\/(0[1-9]|1[0-2])$/
const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0

// A damaged ledger still marks the save as partial, but trusts no month.
function readScan(data: HistoryData, intact: boolean): PartialScan {
  const scan = data.partial as Partial<PartialScan>
  const skipped = scan?.skipped
  if (!intact || scan?.version !== 1 || !Number.isSafeInteger(scan.checkedAt) || scan.checkedAt! <= 0 ||
      scan.checkedAt! > data.savedAt || !count(scan.omitted) || typeof scan.stopped !== 'string' ||
      !skipped || typeof skipped !== 'object' || Array.isArray(skipped) || !Object.values(skipped).every(count) ||
      !Array.isArray(scan.months) || !scan.months.every((month) => typeof month === 'string' && archiveMonth.test(month))) {
    return { version: 1, checkedAt: 0, skipped: {}, omitted: 0, months: [], stopped: '' }
  }
  const months = data.query.provider === 'chesscom' ? [...scan.months] : []
  return { version: 1, checkedAt: scan.checkedAt!, skipped: { ...skipped }, omitted: scan.omitted!, months, stopped: scan.stopped }
}

/** The original per-repertoire flow stores both colors together for Chess.com
 * and separately for Lichess. Never use a 500-game range as an update cursor. */
async function loadCache(kv: KV, query: GameQuery): Promise<Cache> {
  const full: Cache['full'] = {}
  const ranges: HistoryData[] = []
  const verified: Cache['verified'] = {}
  const scans: PartialScan[] = []
  const read: Cache['read'] = {}
  async function load(color: Color, all: boolean) {
    try {
      const key = historyKey(query, color, all)
      const info = await historyInfo(kv, key, color, all)
      read[key] = info
      if (!info) return
      const data = await readHistory({ kv, action: 'saved' }, validateQuery(info.query, all), color)
      if (!data || info.savedAt !== data.savedAt || info.count !== data.count) throw new Error()
      const same = JSON.stringify(info.partial) === JSON.stringify(data.partial)
      if (all && !info.limited && same && JSON.stringify(info.coverage) === JSON.stringify(data.coverage)) {
        verified[color] = checkpoint(data, color)
      }
      if (all && (info.partial !== undefined || data.partial !== undefined)) scans.push(readScan(data, same && !data.limited))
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
  // Both Lichess sides are written together. Trust a month only if every ledger does.
  const scan = scans.length ? { ...scans[0], months: scans[0].months.filter((m) => scans.every((s) => s.months.includes(m))) } : undefined
  return { full, ranges, verified, scan, read }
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

// Reasons read after a count, e.g. “2 with conflicting player names”.
const noData = 'without a valid game ID or date'
const future = 'dated after this device’s clock'
const notPlayer = 'not played by this account'
const conflict = 'with conflicting player names'
const changed = 'different from the saved copy'
const unreadableMoves = 'with unreadable moves'
const lichessId = 'with an invalid Lichess ID'
const repeated = 'repeated with different details'

/** “Chess.com returned 2 invalid game records (1 …, 1 …).”, or empty. */
function invalidRecords(site: string, skipped: Record<string, number>) {
  const reasons = Object.entries(skipped).filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
  const invalid = reasons.reduce((sum, [, n]) => sum + n, 0)
  if (!invalid) return ''
  const details = reasons.map(([reason, n]) => n.toLocaleString() + ' ' + reason).join(', ')
  return `${site} returned ${plural(invalid, 'invalid game record')} (${details}).`
}

/** A partial history never reads as complete, on reopening or after an update. */
function scanWarning(site: string, scan: PartialScan) {
  const parts = ['Partial history.', invalidRecords(site, scan.skipped)].filter(Boolean)
  if (scan.omitted) parts.push(`${site} omitted ${plural(scan.omitted, 'saved game')}.`)
  if (scan.stopped) parts.push('Loading stopped: ' + scan.stopped)
  parts.push('Valid games are saved. Update to ' + (scan.stopped ? 'continue.' : 'retry.'))
  return parts.join(' ')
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
  else if (cache.scan) partial = scanWarning(providers[account.provider], cache.scan)
  else if (!cache.verified.w || (account.provider === 'lichess' && !cache.verified.b))
    partial = 'History may be incomplete. Update to check all dates and both colors.'
  const pending = pendingGames(cache)
  return {
    account, games, savedAt: Math.min(...histories.map((h) => h.savedAt)),
    partial: [partial, pendingWarning(pending.size), moveWarning(games)].filter(Boolean).join(' '),
  }
}

/** Explicit removal covers both legacy date ranges and the full account, never other users,
 * including games another tab saved since this one read them. An update that started before
 * then can't save them back (see `syncAccount`). */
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
  pending: Map<string, Color>, recheck: Set<Color>, visit: MonthVisit, reuse?: ReadonlySet<string>,
) {
  const range = validateQuery(query, true)
  const { w, b } = cache.verified
  if (query.provider === 'chesscom') {
    // A partial save names its complete months. Fetch everything else again.
    const prior = reuse && cache.full.w ? { ...cache.full.w, months: reuse }
      : !recheck.size && w && cache.full.w ? { ...cache.full.w, checkedAt: w.checkedAt } : undefined
    yield* publicRecords(range, signal, report, undefined, prior, visit)
    return
  }
  // Check old unreadable exports by public game ID on an explicit update.
  // An omitted record remains flagged. Never lose its original text.
  const unresolved = new Set(pending.keys())
  if (!recheck.size) {
    for (const history of Object.values(cache.full)) {
      for (const game of history.games) {
        if (game.error === invalidMoves && /^[a-z0-9]{8}$/i.test(game.id)) unresolved.add(game.id)
      }
    }
  }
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
    report('Rechecking Lichess games')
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

function sameGame(record: HistoryGame, previous: HistoryGame | undefined) {
  if (!previous) return true
  return previous.time === record.time &&
    previous.white.toLowerCase() === record.white.toLowerCase() &&
    previous.black.toLowerCase() === record.black.toLowerCase()
}

/** Publish both side indexes and the corresponding games in a single transaction.
 * Without a coverage checkpoint, the partial ledger marks the save incomplete. */
function entriesFor(
  query: GameQuery, games: HistoryGame[], savedAt: number,
  marker: (color: Color) => { coverage: Coverage } | { partial: PartialScan },
) {
  const name = query.username.toLowerCase()
  const entries: Record<string, unknown> = {}
  const scopes: Color[] = query.provider === 'lichess' ? colors : ['w']
  for (const color of scopes) {
    const records = query.provider === 'lichess' ? games.filter((g) => side(g, name) === color) : games
    const info = { query, count: records.length, savedAt, limited: false, ...marker(color) }
    Object.assign(entries, historyEntries(historyKey(query, color, true), info, records))
  }
  return entries
}

function coverageFor(
  query: GameQuery, games: HistoryGame[], checkedAt: number, pending: Map<string, Color>,
) {
  // The export can take minutes. Anchor the next request before it began
  // and allow for Lichess's delayed ongoing records, even on a busy account.
  const since = Math.max(1, Math.min(games[0].time, checkedAt - 120_000))
  return (color: Color) => ({
    coverage: {
      version: 1, scope: query.provider === 'lichess' ? color : 'both', checkedAt, since,
      pending: [...pending].filter(([, side]) => side === color).map(([id]) => id),
    } satisfies Coverage,
  })
}

const storageFailure = 'Couldn’t save games. Check browser storage. Earlier saves are unchanged.'

// One transaction. Another tab's restore or deletion must win over this scan.
const changedElsewhere = 'Saved games for this account changed in another tab during this update. Nothing was saved here. Update again to include both.'

/** Saves only over the saved games this update started from (`read`, see `loadCache`):
 * another tab may have saved a newer update or removed them in the meantime. */
async function save(kv: KV, entries: Record<string, unknown>, read: Cache['read'], context = '') {
  const match = Object.fromEntries(Object.keys(entries).filter((key) => !key.endsWith('/games')).map((key) => [key, read[key]]))
  try {
    await kv.put(entries, { match })
  } catch (err) {
    if (err instanceof StaleDataError) throw err
    if (err instanceof ConflictError) throw new SavedGamesChangedError([context, changedElsewhere].filter(Boolean).join(' '))
    throw new Error([context, storageFailure].filter(Boolean).join(' '))
  }
}

export async function syncAccount(
  kv: KV,
  account: Account,
  signal: AbortSignal,
  progress: (message: string) => void,
  recheckAll = false,
  // New, validated records only. Nothing is saved until the scan ends.
  onBatch?: (games: HistoryGame[]) => void,
): Promise<AccountHistory> {
  const query = queryFor(account)
  const { name } = validateQuery(query, true)
  const chesscom = query.provider === 'chesscom'
  signal.throwIfAborted()
  progress('Reading saved games…')
  const cache = await loadCache(kv, query)
  signal.throwIfAborted()
  const records = savedGames(cache, name)
  const known = new Set(records.keys())
  const updating = records.size > 0
  const { scan } = cache
  // A complete checkpoint is never replaced by a partial save. A partial save
  // continues its first load: an unreadable new game is kept as a diagnostic.
  const complete = chesscom ? !!cache.verified.w : !!(cache.verified.w || cache.verified.b)
  const strict = updating && !scan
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
  // Only Chess.com archives say which month a record belongs to. Lichess
  // partial saves are scanned again in full.
  const reuse = chesscom && scan && !recheckAll && !cache.ranges.length ? new Set(scan.months) : undefined
  const mustConfirm = new Set<string>()
  for (const game of records.values()) {
    if (query.provider === 'chesscom' || recheck.has(side(game, name)!)) mustConfirm.add(game.id)
  }
  const received = new Set<string>()
  const site = providers[query.provider]
  let stage: string = site
  let invalid = 0
  const skipped: Record<string, number> = {}
  // An archive may repeat an ID with and without usable movetext.
  // A later verified copy can resolve a damaged copy of that same game.
  const damaged = new Map<string, HistoryGame>()
  let parsedSize = 0
  let lastYield = performance.now()
  // Track Chess.com months in scan order. A month is finished once the next
  // one starts, or once every month has been yielded.
  let month: string | null = null
  let indexed = false
  const visited = new Set<string>()
  const finished = new Set<string>()
  const failed = new Set<string>()
  const visit: MonthVisit = (next) => {
    if (month) finished.add(month)
    month = next
    if (next) visited.add(next)
    else indexed = true
  }
  const reject = (reason: string, at: string | null | undefined = month) => {
    invalid++
    skipped[reason] = (skipped[reason] ?? 0) + 1
    if (at) failed.add(at)
  }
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
  let stopped = ''
  report()
  try {
    if (updating && recheck.size) report('Checking missing history')
    for await (const game of updates(query, cache, signal, report, pending, recheck, visit, reuse)) {
      signal.throwIfAborted()
      if (performance.now() - lastYield > 40) {
        report()
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        lastYield = performance.now()
      }
      if (!game?.id || !Number.isSafeInteger(game.time) || game.time <= 0) {
        reject(noData, game?.month ?? month)
        continue
      }
      if (game.time > Date.now()) {
        reject(future, game.month ?? month)
        continue
      }
      const color = side(game, name)
      if (!color) {
        reject(notPlayer, game.month ?? month)
        continue
      }
      const previous = records.get(game.id)
      if (query.provider === 'lichess') {
        if (!/^[a-z0-9]{1,12}$/i.test(game.id) || (pending.has(game.id) && pending.get(game.id) !== color)) {
          reject(lichessId)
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
      if (game === previous) continue
      const record = await validated(game, query.provider, name, signal)
      const at = game.month ?? month
      if (!record) {
        reject(conflict, at)
        continue
      }
      const other = damaged.get(game.id)
      if (!sameGame(record, previous) || !sameGame(record, other)) {
        // A saved copy that changed, or two copies of one ID in this export.
        const copy = !sameGame(record, other) || received.has(game.id)
        reject(copy ? repeated : changed, at)
        continue
      }
      // Keep the diagnostic record until a usable replacement arrives.
      if (previous?.error === invalidMoves && record.error === invalidMoves) continue
      if (received.has(game.id) && previous?.error !== invalidMoves) continue
      // A complete history never takes in unreadable moves. A partial save
      // continues its first load, where an unreadable new game is a diagnostic.
      if (strict && record.error === invalidMoves) {
        damaged.set(game.id, record)
        continue
      }
      if (previous && !previous.error && record.error) {
        reject(changed, at)
        continue
      }
      if (!record.error) damaged.delete(game.id)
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
    // Keep what was validated before the provider failed. Saving it is decided below.
    stopped = failure(err, site)
  } finally {
    clearTimeout(timer)
    publish()
  }
  signal.throwIfAborted()
  // A damaged copy without a usable replacement is rejected like any other record.
  for (const record of damaged.values()) reject(unreadableMoves, record.month ?? null)
  const games = [...records.values()].sort(newestFirst)
  const unreadable = moveWarning(games)
  const good = games.some((game) => !game.error)
  // A shortened export must never upgrade a partial save or erase a month.
  // After a stop, only the months that were finished can confirm saved games.
  let omitted = 0
  for (const id of mustConfirm) {
    const at = records.get(id)?.month
    if (stopped && !(at && finished.has(at))) continue
    omitted++
    if (at) failed.add(at)
  }

  if (!stopped && !invalid && !omitted && (good || !unreadable)) {
    const partial = [pendingWarning(pending.size), unreadable].filter(Boolean).join(' ')
    if (!games.length) return { account, games, savedAt: 0, partial }
    const savedAt = Date.now()
    progress('Saving games…')
    signal.throwIfAborted()
    await save(kv, entriesFor(query, games, savedAt, coverageFor(query, games, checkedAt, pending)), cache.read)
    return { account, games, savedAt, partial }
  }

  // Months that can be reused next time: complete archives fetched after the
  // month closed, months reused from the last partial save, and months this
  // scan never reached. A month missing from a finished index is dropped.
  const months = new Set<string>()
  for (const at of scan?.months ?? []) if (!visited.has(at) && !indexed) months.add(at)
  for (const at of finished) {
    const [year, number] = at.split('/').map(Number)
    if (!failed.has(at) && (reuse?.has(at) || checkedAt >= Date.UTC(year, number, 1) + day)) months.add(at)
  }
  const ledger: PartialScan = {
    version: 1, checkedAt, skipped, omitted, stopped,
    months: chesscom ? [...months].sort() : [],
  }
  const added = games.some((game) => !known.has(game.id))
  const progressed = added || ledger.months.some((at) => !scan?.months.includes(at)) || (!!scan && !stopped)
  if (!complete && good && progressed) {
    const savedAt = Date.now()
    progress('Saving games…')
    signal.throwIfAborted()
    await save(kv, entriesFor(query, games, savedAt, () => ({ partial: ledger })), cache.read, stopped)
    const history = { account, games, savedAt, partial: [scanWarning(site, ledger), unreadable].filter(Boolean).join(' ') }
    if (stopped) throw new PartialSyncError(stopped, history)
    return history
  }
  if (stopped) throw new Error(stopped)
  if (invalid || (unreadable && !good)) {
    // Nothing usable to save, or a complete history that this scan cannot extend.
    const reasons = { ...skipped }
    if (!updating || !invalid) {
      const diagnostics = games.filter((game) => game.error === invalidMoves).length
      if (diagnostics) reasons[unreadableMoves] = (reasons[unreadableMoves] ?? 0) + diagnostics
    }
    throw new Error(invalidRecords(site, reasons) + (updating ? ' Saved games are unchanged.' : ' No games saved.'))
  }
  throw new Error(`${site} omitted ${plural(omitted, 'saved game')}. History may be incomplete. Saved games are unchanged.`)
}
