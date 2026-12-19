import type { Color } from '../pgn/types'
import { type KV } from '../storage/kv'
import { isSavedLine, type SavedLine } from './gameCheck'
import {
  archiveMonth, usernameKey, validateQuery, validUsername, type GameQuery, type RecordData, type RequestRange,
} from './gameSources'

// Only an uncapped, completed Games import writes this checkpoint.
// Older scans (including custom searches) remain readable but unverified.
export interface Coverage {
  version: 1
  scope: Color | 'both'
  checkedAt: number
  since: number
  pending: string[]
}

/** A first load that hasn't reached the account's oldest games yet, and where it goes on from. */
export interface PartialScan {
  version: 1
  /** When the scan that last wrote this save started. */
  checkedAt: number
  /** Chess.com months whose complete archive was saved after the month had
   * closed. Only these may be reused; anything else is fetched again. */
  months: string[]
  /** Lichess, latest games first: those that started after `reached` are saved. Games newer than
   * the scan are asked for from `since`. */
  reached?: number
  since?: number
  /** Lichess games that were still being played. */
  pending?: string[]
}

export interface HistoryInfo {
  query: GameQuery
  savedAt: number
  count: number
  limited: boolean
  coverage?: Coverage
  partial?: PartialScan
}

export type HistoryGame = RecordData & { line?: SavedLine }
export interface HistoryData extends HistoryInfo {
  games: HistoryGame[]
}

// Full Your data backups include the index and game list. These records stay
// separate from repertoire slots and schedules. The all-history Chess.com
// archives contain both sides. A capped date search ends at a side-specific
// cutoff, so keep only the last requested range for each side, separately.
export function historyKey(query: GameQuery, color: Color, recent: boolean) {
  const name = usernameKey(query.username)
  if (!validUsername(name)) return ''
  const scope = recent ? (query.provider === 'chesscom' ? 'all' : color) : 'range-' + color
  return 'game-history/v1/' + query.provider + '/' + name + '/' + scope
}

const unreadable = 'Couldn’t read saved games. Retry or reload from scratch.'

function validate(info: HistoryInfo, key: string, color: Color, recent: boolean) {
  // An all-account Lichess export can legitimately have no games on one
  // side. Remember that we fetched both, even for a player with one game.
  const minimum = recent && info.query.provider === 'lichess' ? 0 : 1
  if (historyKey(info.query, color, recent) !== key || !Number.isSafeInteger(info.savedAt) ||
      !Number.isSafeInteger(info.count) || info.count < minimum || typeof info.limited !== 'boolean') throw new Error(unreadable)
  validateQuery(info.query, recent)
}

// Only read the small index while typing. Check the data and its own scope
// again on open in case another tab replaced the last range in the meantime.
export async function historyInfo(kv: KV, key: string, color: Color, recent: boolean) {
  const info = await kv.get<HistoryInfo>(key)
  if (info) validate(info, key, color, recent)
  return info
}

/** Another tab restored a backup or deleted all data, so this tab can't save any more (a
 * `StaleDataError`). Saved games may be gone, so nothing is "unchanged"; the page's reload
 * banner says which of the two happened. */
export const replacedElsewhere = 'OpenMoves data was replaced or deleted in another tab.'

/** Another tab saved or removed these games after this one read them. Nothing was saved. */
export class SavedGamesChangedError extends Error {
  constructor(message = 'Saved games changed in another tab while these loaded. Nothing was saved here. Update again to include both.') {
    super(message)
    this.name = 'SavedGamesChangedError'
  }
}

/** Build one atomic write, even when a single download fills both side caches. */
export function historyEntries(key: string, info: HistoryInfo, games: HistoryGame[]) {
  return { [key]: info, [key + '/games']: { ...info, games } }
}

function validRecord(game: HistoryGame, chesscom: boolean) {
  return game && typeof game.id === 'string' && Number.isSafeInteger(game.time) &&
    typeof game.white === 'string' && typeof game.black === 'string' && typeof game.error === 'string' &&
    typeof game.pgn === 'string' && (!chesscom || archiveMonth.test(game.month ?? '')) &&
    (game.line === undefined || isSavedLine(game.line))
}

/** One saved list. Throws when there is none, or when it can't be read. */
export async function readHistory(kv: KV, range: RequestRange, color: Color): Promise<HistoryData> {
  const key = historyKey(range, color, range.allHistory)
  const data = await kv.get<HistoryData>(key + '/games')
  if (data === undefined) throw new Error(unreadable)
  validate(data, key, color, range.allHistory)
  if ((!range.allHistory && (data.query.from !== range.from || data.query.to !== range.to)) ||
      !Array.isArray(data.games) || data.games.length !== data.count ||
      !data.games.every((g) => validRecord(g, range.provider === 'chesscom'))) throw new Error(unreadable)
  return data
}
