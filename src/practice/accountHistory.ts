import type { Color } from '../pgn/types'
import { ConflictError, StaleDataError, type KV } from '../storage/kv'
import { plural } from '../ui/format'
import { readPublicLine } from './gameCheck'
import {
  historyEntries, historyInfo, historyKey, readHistory, SavedGamesChangedError,
  type Coverage, type HistoryData, type HistoryGame, type PartialScan,
} from './gameHistory'
import {
  chessComMonths, failure, lichessById, lichessGames, providers, TryLaterError, unfinishedGame, validateQuery,
  type GameQuery, type Provider, type RecordData,
} from './gameSources'

export interface Account {
  provider: Provider
  username: string
}

export interface AccountHistory {
  account: Account
  games: HistoryGame[]
  /** Zero for an empty response or an unsaved preview. */
  savedAt: number
  /** Every game up to the last update is here. Otherwise the first load still has older ones to get. */
  complete: boolean
}

/** The load ended early. What it got until then is saved, and the next one goes on from there. */
export class SyncStoppedError extends Error {
  constructor(message: string, readonly saved: AccountHistory | null, readonly tryLater: boolean) {
    super(message)
    this.name = 'SyncStoppedError'
  }
}

export const unreadableSave = 'Couldn’t read saved games. Retry or erase the saved copy.'

const colors: Color[] = ['w', 'b']
const day = 86_400_000
const queryFor = (account: Account): GameQuery => ({ ...account, username: account.username.trim(), from: '', to: '' })
/** Chess.com's archives have both colors together. Lichess games are saved in a list for each. */
const scopes = (provider: Provider): Color[] => provider === 'chesscom' ? ['w'] : colors

function side(game: RecordData, name: string): Color | undefined {
  const white = game.white.toLowerCase() === name
  const black = game.black.toLowerCase() === name
  return white === black ? undefined : white ? 'w' : 'b'
}

/** A record that says which game it is, when it was and which side this account had. The sites
 * return a few that don't. They can't be used, and are nothing to worry about. */
const usable = (game: RecordData, name: string) =>
  !!game.id && Number.isSafeInteger(game.time) && game.time > 0 && game.time <= Date.now() && !!side(game, name)

const newestFirst = (a: HistoryGame, b: HistoryGame) => b.time - a.time || a.id.localeCompare(b.id)
const strings = (list: unknown, pattern: RegExp): string[] =>
  Array.isArray(list) ? list.filter((item) => typeof item === 'string' && pattern.test(item)) : []
const stamp = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : undefined
const lichessId = /^[a-z0-9]{1,12}$/i
const archiveMonth = /^\d{4}\/(0[1-9]|1[0-2])$/

// Neither the key name nor a count (even exactly 500) establishes completeness.
// Require the marker written with a finished account import.
function coverageOf({ coverage: c, limited, savedAt, query }: HistoryData, color: Color): Coverage | undefined {
  if (limited || c?.version !== 1 || c.scope !== (query.provider === 'lichess' ? color : 'both')) return
  const checkedAt = stamp(c.checkedAt)
  const since = stamp(c.since)
  if (!checkedAt || !since || checkedAt > savedAt || since > checkedAt) return
  return { ...c, pending: strings(c.pending, lichessId) }
}

function partialOf({ partial: p, limited, savedAt }: HistoryData): PartialScan | undefined {
  const checkedAt = stamp(p?.checkedAt)
  if (!p || limited || p.version !== 1 || !checkedAt || checkedAt > savedAt) return
  return {
    version: 1, checkedAt, months: strings(p.months, archiveMonth),
    reached: stamp(p.reached), since: stamp(p.since), pending: strings(p.pending, lichessId),
  }
}

interface Cache {
  games: Map<string, HistoryGame>
  savedAt: number
  coverage?: Coverage
  partial?: PartialScan
  /** Each index entry as it was read (undefined: none), to save only over the same version. */
  read: Record<string, unknown>
}

/** The account's saved games: the full history, and the date ranges earlier versions could save. */
async function loadCache(kv: KV, query: GameQuery, name: string): Promise<Cache> {
  const read: Cache['read'] = {}
  async function load(color: Color, all: boolean) {
    const key = historyKey(query, color, all)
    try {
      const info = await historyInfo(kv, key, color, all)
      read[key] = info
      if (!info) return
      const data = await readHistory(kv, validateQuery(info.query, all), color)
      if (info.savedAt !== data.savedAt || info.count !== data.count) throw new Error()
      return data
    } catch {
      throw new Error(unreadableSave)
    }
  }
  const lists: HistoryData[] = []
  const coverage: Coverage[] = []
  const partial: PartialScan[] = []
  const wanted = scopes(query.provider)
  for (const color of wanted) {
    const data = await load(color, true)
    if (!data) continue
    lists.push(data)
    const covered = coverageOf(data, color)
    const scanned = partialOf(data)
    if (covered) coverage.push(covered)
    else if (scanned) partial.push(scanned)
  }
  for (const color of colors) {
    const range = await load(color, false)
    if (range) lists.push(range)
  }
  const games = new Map<string, HistoryGame>()
  for (const list of [...lists].sort((a, b) => b.savedAt - a.savedAt)) {
    for (const game of list.games) if (usable(game, name) && !games.has(game.id)) games.set(game.id, game)
  }
  return {
    games, read,
    savedAt: lists.length ? Math.min(...lists.map((list) => list.savedAt)) : 0,
    coverage: coverage.length < wanted.length ? undefined : {
      ...coverage[0],
      checkedAt: Math.min(...coverage.map((c) => c.checkedAt)),
      since: Math.min(...coverage.map((c) => c.since)),
      pending: [...new Set(coverage.flatMap((c) => c.pending))],
    },
    // Both Lichess lists are always written together, with the same place to go on from.
    partial: partial.length < wanted.length ? undefined : partial[0],
  }
}

export async function readAccount(kv: KV, account: Account): Promise<AccountHistory | null> {
  const query = queryFor(account)
  const { games, savedAt, coverage } = await loadCache(kv, query, validateQuery(query, true).name)
  return savedAt ? { account, games: [...games.values()].sort(newestFirst), savedAt, complete: !!coverage } : null
}

/** What an account has saved, without reading the games: all of them, or a load to go on with. */
export async function savedState(kv: KV, account: Account): Promise<'complete' | 'partial' | null> {
  const query = queryFor(account)
  const infos = await Promise.all(scopes(account.provider).map((color) => historyInfo(kv, historyKey(query, color, true), color, true)))
  return infos.every((info) => info?.coverage) ? 'complete' : infos.some(Boolean) ? 'partial' : null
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

/** One transaction, and only over the saved games this load started from or saved itself (`read`):
 * another tab may have saved a newer update, removed them or restored a backup in the meantime. */
async function write(kv: KV, entries: Record<string, unknown>, read: Cache['read']) {
  const infos = Object.keys(entries).filter((key) => !key.endsWith('/games'))
  try {
    await kv.put(entries, { match: Object.fromEntries(infos.map((key) => [key, read[key]])) })
  } catch (err) {
    if (err instanceof StaleDataError) throw err
    if (err instanceof ConflictError) throw new SavedGamesChangedError()
    throw new Error('Couldn’t save games. Check browser storage. Earlier saves are unchanged.')
  }
  for (const key of infos) read[key] = entries[key]
}

/** A month's archive can still change for a while after the month ended. */
function closed(month: string, at: number) {
  const [year, number] = month.split('/').map(Number)
  return at >= Date.UTC(year, number, 1) + day
}

/**
 * Gets every game of an account that isn't saved yet, whatever dates are chosen: the new ones, and
 * on a first load all others, latest first. They are saved every few seconds, so a load that ends
 * early (the page closes, the site stops answering) goes on from there the next time.
 * `onGames` gets all games so far: first the saved ones, then again as more arrive.
 */
export async function syncAccount(
  kv: KV,
  account: Account,
  signal: AbortSignal,
  progress: (message: string) => void,
  recheckAll = false,
  onGames?: (games: HistoryGame[]) => void,
): Promise<AccountHistory> {
  const query = queryFor(account)
  const { provider } = query
  const { name } = validateQuery(query, true)
  signal.throwIfAborted()
  progress('Reading saved games…')
  const cache = await loadCache(kv, query, name)
  signal.throwIfAborted()
  const { games: records, coverage } = cache
  const partial = coverage ? undefined : cache.partial
  const checkedAt = Date.now()
  const sorted = () => [...records.values()].sort(newestFirst)

  // ---- where the scan is, for the next one to go on from
  const pending = new Set((coverage ?? partial)?.pending)
  const months = new Set(partial?.months)
  if (coverage) for (const { month } of records.values()) if (month && closed(month, coverage.checkedAt)) months.add(month)
  const settled = months.size
  if (recheckAll) months.clear()
  let { reached, since } = partial ?? {}
  /** Where the next update starts: before this one began, for a game that was listed a little late. */
  const anchor = () => {
    const newest = [...records.values()].reduce((time, game) => Math.max(time, game.time), 1)
    return Math.min(newest, checkedAt - 120_000)
  }

  async function* lichess() {
    const playing = [...pending]
    const from = recheckAll ? undefined : coverage?.since ?? (reached && since)
    if (from) {
      yield* lichessGames(name, { since: from }, signal)
      since = anchor()
    }
    if (!from || !coverage) {
      for await (const game of lichessGames(name, from ? { until: reached } : {}, signal)) {
        yield game
        if (!game || !usable(game, name)) continue
        since ??= anchor()
        reached = Math.min(reached ?? Infinity, game.time)
      }
    }
    // Games that were being played. Lichess no longer has those that were aborted.
    const asked = playing.filter((id) => pending.has(id))
    const found = new Set<string>()
    for await (const game of lichessById(asked, signal)) {
      if (game) found.add(game.id)
      yield game
    }
    for (const id of asked) if (!found.has(id) && pending.delete(id)) dirty = true
  }
  async function* chessCom() {
    for await (const { month, games } of chessComMonths(name, months, signal, report)) {
      yield* games
      if (closed(month, checkedAt)) months.add(month)
    }
  }

  // ---- saving
  let dirty = false
  let savedAt = cache.savedAt
  let saveError: unknown
  async function save(done: boolean) {
    const at = Date.now()
    const games = sorted()
    const entries: Record<string, unknown> = {}
    for (const color of scopes(provider)) {
      const list = provider === 'lichess' ? games.filter((game) => side(game, name) === color) : games
      const scope = provider === 'lichess' ? color : 'both'
      const marker: { coverage: Coverage } | { partial: PartialScan } =
        done ? { coverage: { version: 1, scope, checkedAt, since: anchor(), pending: [...pending] } }
        // A complete history stays one. The next update asks for this one's games again.
        : coverage ? { coverage: { ...coverage, scope, pending: [...pending] } }
        : { partial: { version: 1, checkedAt, months: [...months].sort(), reached, since, pending: [...pending] } }
      Object.assign(entries, historyEntries(historyKey(query, color, true),
        { query, count: list.length, savedAt: at, limited: false, ...marker }, list))
    }
    await write(kv, entries, cache.read).catch((err: unknown) => {
      saveError = err
      throw err
    })
    savedAt = at
    dirty = false
  }

  // ---- showing
  let stage: string = providers[provider]
  function report(message = stage) {
    stage = message
    progress(stage + ' · ' + plural(records.size, 'game'))
  }
  // In the order they came, so a comparison can go on with the new ones only.
  const shown = sorted()
  const before = shown.length
  let timer: ReturnType<typeof setTimeout> | undefined
  function publish() {
    timer = undefined
    if (signal.aborted) return
    report()
    onGames?.(shown.slice())
  }
  onGames?.(shown.slice())

  let parsedSize = 0
  let resumed = performance.now()
  let saveAt = resumed + 3000
  report()
  try {
    for await (const game of provider === 'lichess' ? lichess() : chessCom()) {
      signal.throwIfAborted()
      if (performance.now() - resumed > 40) {
        report()
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        resumed = performance.now()
      }
      if (dirty && performance.now() > saveAt) {
        const started = performance.now()
        await save(false)
        // A long history takes a moment to write. Spend little of the load on it.
        saveAt = performance.now() + Math.max(5000, 20 * (performance.now() - started))
      }
      if (!game || !usable(game, name)) continue
      const previous = records.get(game.id)
      if (game.ongoing) {
        if (previous || pending.has(game.id)) continue
        pending.add(game.id)
        dirty = true
        continue
      }
      if (pending.delete(game.id)) dirty = true
      // A good copy stays as it is. Only one without usable moves waits for a better one.
      if (game.error === unfinishedGame || (previous && !previous.error)) continue
      const line = game.error || await readPublicLine(game, signal)
      if (typeof line === 'string' && previous) continue
      const record: HistoryGame = typeof line === 'string' ? { ...game, error: line } : { ...game, line }
      // Fall back to the original move text instead of truncating large histories.
      if (record.line) {
        if (parsedSize < 32 * 1024 * 1024) {
          parsedSize += JSON.stringify(record.line).length
          record.pgn = ''
        } else delete record.line
      }
      records.set(record.id, record)
      dirty = true
      if (previous) continue
      // The first new game at once, then bursts together. The timer also covers a wait for the next month.
      if (shown.push(record) === before + 1) publish()
      else timer ??= setTimeout(publish, 350)
    }
    signal.throwIfAborted()
    if (!records.size) return { account, games: [], savedAt: 0, complete: true }
    if (dirty || !coverage || recheckAll || months.size > settled) {
      progress('Saving games…')
      await save(true)
    }
    return { account, games: sorted(), savedAt, complete: true }
  } catch (err) {
    if (saveError) throw saveError
    const reason = signal.aborted ? new Error('Stopped.') : failure(err, providers[provider])
    if (dirty) await save(false)
    const saved = savedAt ? { account, games: sorted(), savedAt, complete: !!coverage } : null
    throw new SyncStoppedError(reason.message, saved, reason instanceof TryLaterError)
  } finally {
    clearTimeout(timer)
  }
}
