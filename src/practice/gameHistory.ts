import type { Color } from '../pgn/types'
import type { KV } from '../storage/kv'
import { isSavedLine, type SavedLine } from './gameCheck'
import { validateQuery, type GameQuery, type RecordData, type RequestRange } from './gameSources'

export type HistoryAction = 'saved' | 'update' | 'refresh'
export interface HistoryOptions {
  kv: KV
  action: HistoryAction
}

// Only an uncapped, completed Games import writes this checkpoint.
// Older scans (including custom searches) remain readable but unverified.
export interface Coverage {
  version: 1
  scope: Color | 'both'
  checkedAt: number
  since: number
  pending: string[]
}

export interface HistoryInfo {
  query: GameQuery
  savedAt: number
  count: number
  limited: boolean
  coverage?: Coverage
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
  const name = query.username.trim().toLowerCase()
  if (!/^[a-z0-9_-]+$/.test(name)) return ''
  const scope = recent ? (query.provider === 'chesscom' ? 'all' : color) : 'range-' + color
  return 'game-history/v1/' + query.provider + '/' + name + '/' + scope
}

const unreadable = 'Couldn’t read saved games. Retry or reload from scratch.'
const missing = 'No saved games for this search. Load games to save a copy.'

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

export function removeHistory(kv: KV, key: string) {
  return kv.put({ [key]: undefined, [key + '/games']: undefined })
}

/** Build one atomic write, even when a single download fills both side caches. */
export function historyEntries(key: string, info: HistoryInfo, games: HistoryGame[]) {
  return { [key]: info, [key + '/games']: { ...info, games } }
}

function validRecord(game: HistoryGame, chesscom: boolean) {
  return game && typeof game.id === 'string' && Number.isSafeInteger(game.time) &&
    typeof game.white === 'string' && typeof game.black === 'string' && typeof game.error === 'string' &&
    typeof game.pgn === 'string' && (!chesscom || /^\d{4}\/(0[1-9]|1[0-2])$/.test(game.month ?? '')) &&
    (game.line === undefined || isSavedLine(game.line))
}

export async function readHistory(options: HistoryOptions, range: RequestRange, color: Color) {
  const { kv, action } = options
  if (action === 'refresh') return
  const key = historyKey(range, color, range.allHistory)
  try {
    const data = await kv.get<HistoryData>(key + '/games')
    if (data !== undefined) {
      validate(data, key, color, range.allHistory)
      if (range.allHistory || (data.query.from === range.from && data.query.to === range.to)) {
        if (!Array.isArray(data.games) || data.games.length !== data.count ||
            !data.games.every((g) => validRecord(g, range.provider === 'chesscom'))) throw new Error(unreadable)
        return data
      }
    }
  } catch {
    throw new Error(unreadable)
  }
  if (action === 'saved') throw new Error(missing)
}

// Bound only the optional copy, never the comparison. Keep validated lines
// for fast replay, falling back to the original move text for large scans.
export class HistoryWriter {
  private games: HistoryGame[] = []
  private size = 0
  private warning = ''

  add(game: HistoryGame | null) {
    if (this.warning) return
    if (!game || !game.id || !Number.isSafeInteger(game.time)) {
      this.warning = 'Invalid records prevented saving this scan.'
    } else {
      const { line, ...raw } = game
      const record = line && (!game.pgn || this.size < 32 * 1024 * 1024) ? { ...game, pgn: '' } : raw
      this.size += JSON.stringify(record).length
      if (this.size <= 64 * 1024 * 1024) this.games.push(record)
      else this.warning = 'History too large to save locally. This comparison is still available here.'
    }
    if (this.warning) this.games = []
  }

  async save(kv: KV, query: GameQuery, color: Color, recent: boolean, limited: boolean) {
    if (this.warning) return { cacheWarning: this.warning }
    const key = historyKey(query, color, recent)
    const info: HistoryInfo = { query, count: this.games.length, savedAt: Date.now(), limited }
    try {
      await kv.put(historyEntries(key, info, this.games))
      return { savedAt: info.savedAt }
    } catch {
      return { cacheWarning: 'Couldn’t save these games. Check available browser storage. Earlier saves are unchanged.' }
    }
  }
}
