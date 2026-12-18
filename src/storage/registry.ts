// Everything OpenMoves keeps in this browser. Backups, the Your data page and deleting
// all data use these lists, and tests check them against every place that saves.
//
// IndexedDB, database `openup`, store `kv`:
//   practice|reduce/white|black/[<id>/]<part>   repertoires, progress, settings, reductions
//   practice/defaults                           settings for new repertoires
//   game-history/v1/<site>/<username>/<scope>   saved public games (+ /games)
//   pgn-files/v1/<id>                           a PGN uploaded on the Review page (+ /text)
//   engine-scores/v1                            Stockfish's scores from Opponent deviations, so
//                                               positions aren't scored again: a cache, deleted
//                                               with everything else but never backed up
//   openmoves/generation                        changes when data is restored or deleted
//
// localStorage, current keys and pre-rename compatibility keys:
//   openup.prefs.v1 · openup.engine.v1          Reduce order, Stockfish settings
//   openup.session.v1 · openup.pgn.v1           a review saved by the first version
//   openmoves.checkGames.username.<site>        public usernames
//   openmoves.review.v1.<…>                     side, books, providers, mode, encounter count, mistake check and date windows

import { providers, type Provider } from '../practice/gameSources'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY } from './keys'

/** Internal: lets a tab notice that another one restored or deleted the data. Never backed up. */
export const GENERATION_KEY = 'openmoves/generation'

/** Stockfish's scores kept between visits (see analysis.ts). Rebuilt when missing. */
export const SCORES_KEY = 'engine-scores/v1'

const HISTORY_KEY = new RegExp(
  `^game-history/v1/(${Object.keys(providers).join('|')})/([a-z0-9_-]+)/(all|w|b|range-w|range-b)(/games)?$`,
)

export interface HistoryKey {
  provider: Provider
  username: string
  scope: string
  games: boolean
}

export function parseHistoryKey(key: string): HistoryKey | null {
  const match = HISTORY_KEY.exec(key)
  if (!match) return null
  const [, provider, username, scope, games] = match
  return { provider: provider as Provider, username, scope, games: !!games }
}

export const PGN_FILE_PREFIX = 'pgn-files/v1/'
const PGN_FILE_KEY = /^pgn-files\/v1\/([a-f0-9]{16})(\/text)?$/

/** A PGN file's id, and whether the key holds its text or its name and choices. */
export function parsePgnFileKey(key: string): { id: string; text: boolean } | null {
  const match = PGN_FILE_KEY.exec(key)
  return match && { id: match[1], text: !!match[2] }
}

export type EntryCategory = 'repertoire' | 'defaults' | 'games' | 'cache' | 'internal' | 'unknown'

export function entryCategory(key: string): EntryCategory {
  if (key === GENERATION_KEY) return 'internal'
  if (key === SCORES_KEY) return 'cache'
  if (key === PRACTICE_DEFAULTS_KEY) return 'defaults'
  if (parseSlotKey(key)) return 'repertoire'
  if (parseHistoryKey(key) || parsePgnFileKey(key)) return 'games'
  return 'unknown'
}

/** What backups before version 3 contained: repertoires and the defaults for new ones. */
export const isRepertoireEntry = (key: string) => key === PRACTICE_DEFAULTS_KEY || !!parseSlotKey(key)

/** What backups hold, restoring replaces and other tabs hear about. */
export const isStoredData = (key: string) => !['internal', 'cache', 'unknown'].includes(entryCategory(key))

/** Kept only to save work: deleted with the data, never backed up or restored. */
export const isCacheEntry = (key: string) => entryCategory(key) === 'cache'

export const LOCAL_PREFIXES = ['openmoves.', 'openup.'] as const
export const ORDER_KEY = 'openup.prefs.v1'
export const ENGINE_KEY = 'openup.engine.v1'
/** A review saved by the first version (see migrateLegacy). */
export const LEGACY_STATE_KEY = 'openup.session.v1'
export const LEGACY_TEXT_KEY = 'openup.pgn.v1'
export const LEGACY_KEYS = [LEGACY_STATE_KEY, LEGACY_TEXT_KEY] as const
export const USERNAME_PREFIX = 'openmoves.checkGames.username.'
export const REVIEW_PREFIX = 'openmoves.review.v1.'
/** Review → Advanced → Several accounts per site: more accounts after each site's first, in order. */
export const EXTRA_ACCOUNTS = 4
export interface ExtraAccount {
  username: string
  included: boolean
}
export const extraAccountsKey = (provider: Provider) => REVIEW_PREFIX + 'accounts.' + provider
export const extraAccountsProvider = (key: string) =>
  (Object.keys(providers) as Provider[]).find((provider) => key === extraAccountsKey(provider)) ?? null

/** The stored rows, without empty or malformed ones, at most EXTRA_ACCOUNTS. */
export function parseExtraAccounts(raw: string | null): ExtraAccount[] {
  if (!raw) return []
  try {
    const list: unknown = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list
      .filter((row): row is ExtraAccount => !!row && typeof row === 'object' && typeof row.username === 'string' &&
        !!row.username.trim() && typeof row.included === 'boolean')
      .slice(0, EXTRA_ACCOUNTS)
      .map(({ username, included }) => ({ username: username.trim(), included }))
  } catch {
    return []
  }
}

/** The only preferences in backups before version 3. */
export const LEGACY_PREF_KEYS = [ORDER_KEY, ENGINE_KEY] as const

export const isOwnedLocalKey = (key: string) => localCategory(key) !== null

export type LocalCategory = 'order' | 'engine' | 'legacy' | 'username' | 'review'

/** Null for keys that belong to something else on this web address. */
export function localCategory(key: string): LocalCategory | null {
  if (!LOCAL_PREFIXES.some(prefix => key.startsWith(prefix))) return null
  if (key === ORDER_KEY) return 'order'
  if (key === ENGINE_KEY) return 'engine'
  if ((LEGACY_KEYS as readonly string[]).includes(key)) return 'legacy'
  if (key.startsWith(USERNAME_PREFIX) && Object.hasOwn(providers, key.slice(USERNAME_PREFIX.length))) return 'username'
  if (key.startsWith(REVIEW_PREFIX)) {
    const name = key.slice(REVIEW_PREFIX.length)
    if (['side', 'comparison', 'encounters', 'replyWindow', 'scoreDepth', 'dismissed', 'books.w', 'books.b', 'several'].includes(name) ||
        Object.hasOwn(providers, name) || /^accounts\.(lichess|chesscom)$/.test(name) ||
        /^dates\.(lichess|chesscom)\.[a-z0-9_-]+$/i.test(name)) return 'review'
  }
  return null
}

/** The accounts a preference holds: a site's first username, or the accounts after it. */
export function prefAccounts(key: string, value: string): { provider: Provider; username: string }[] {
  const category = localCategory(key)
  if (category === 'username') return [{ provider: key.slice(USERNAME_PREFIX.length) as Provider, username: value }]
  const provider = category === 'review' ? extraAccountsProvider(key) : null
  return provider ? parseExtraAccounts(value).map(({ username }) => ({ provider, username })) : []
}

export type LocalStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** The page's localStorage, or null where the browser blocks it. */
export function browserLocalStore(): LocalStore | null {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null)
  } catch {
    return null
  }
}

/** Never interpret a read error during a backup or a replacement as an empty store. */
export function ownedLocalKeys(ls: LocalStore | null): string[] {
  const keys: string[] = []
  if (!ls) return keys
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i)
    if (key !== null && isOwnedLocalKey(key)) keys.push(key)
  }
  return keys.sort()
}

export function ownedLocalItems(ls: LocalStore | null): [string, string][] {
  const items: [string, string][] = []
  if (!ls) return items
  for (const key of ownedLocalKeys(ls)) {
    const value = ls.getItem(key)
    if (value !== null) items.push([key, value])
  }
  return items
}
