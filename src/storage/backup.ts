// Everything OpenMoves keeps in this browser, as one JSON file, and back. Browser storage
// belongs to one web address, so this is also how to take your files and progress along
// when the site moves (say from a github.io address to its own domain), or to another browser.
//
// Version 3 holds every entry and preference (see registry.ts), including saved games,
// usernames and Games choices, and restoring it replaces all of them. Versions 1 and 2 held
// repertoires, progress and settings: restoring one of those leaves the rest alone.

import { providers, usernameKey } from '../practice/gameSources'
import { isPgnFile } from '../practice/pgnFiles'
import { repertoireName, sideName, toolName } from '../ui/format'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY, randomId, type Part } from './keys'
import { StaleDataError, type KV } from './kv'
import { PreferenceError, replaceData } from './replace'
import {
  GENERATION_KEY,
  isOwnedLocalKey,
  isRepertoireEntry,
  LEGACY_PREF_KEYS,
  localCategory,
  ownedLocalItems,
  isStoredData,
  parseHistoryKey,
  parsePgnFileKey,
  prefAccounts,
  type LocalStore,
} from './registry'

// New backups name the app. Restoring ignores the name: earlier builds wrote "OpenUp", and the
// kind, version and data are what make a file a backup.
const APP = 'OpenMoves'
const KIND = 'backup'
export const BACKUP_VERSION = 3

export interface Backup {
  /** The app that wrote the file; any name restores. */
  app: string
  kind: typeof KIND
  version: number
  exportedAt: string
  data: Record<string, unknown>
  prefs: Record<string, string>
}

/** A backup after `checkBackup`: only what restoring it would write. */
export interface CheckedBackup extends Backup {
  /** `all` replaces everything saved here; `repertoires` (versions 1–2) keeps games, usernames and Games choices. */
  scope: 'all' | 'repertoires'
  /** Items restoring will leave out, and why. */
  skipped: string[]
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupError'
  }
}

/** A consistent copy of every OpenMoves entry and preference in this browser. */
export async function makeBackup(kv: KV, ls: LocalStore | null, now = new Date()): Promise<Backup> {
  const data: Record<string, unknown> = {}
  for (const [key, value] of await kv.entries()) {
    if (isStoredData(key) && value !== undefined) data[key] = value
  }
  const prefs = Object.fromEntries(ownedLocalItems(ls))
  return { app: APP, kind: KIND, version: BACKUP_VERSION, exportedAt: now.toISOString(), data, prefs }
}

export const backupIsEmpty = (b: Backup) => !Object.keys(b.data).length && !Object.keys(b.prefs).length

/** The file contents in pieces, so that large libraries never become one huge string. */
export function backupParts({ app, kind, version, exportedAt, data, prefs }: Backup): string[] {
  const parts = [JSON.stringify({ app, kind, version, exportedAt }).slice(0, -1), ',"data":{']
  let first = true
  for (const [key, value] of Object.entries(data)) {
    parts.push((first ? '' : ',') + JSON.stringify(key) + ':', JSON.stringify(value) ?? 'null')
    first = false
  }
  parts.push('},"prefs":', JSON.stringify(prefs), '}')
  return parts
}

export function backupFileName(b: Pick<Backup, 'exportedAt'>): string {
  return `openmoves-backup-${b.exportedAt.slice(0, 10)}.json`
}

// ---- reading a file ------------------------------------------------------------------------

const notBackup = 'This is not an OpenMoves backup file.'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const PART_NAMES: Record<Part, string> = {
  meta: 'name',
  text: 'PGN',
  original: 'original PGN',
  state: 'Reduce review',
  draft: 'unsaved Reduce changes',
  settings: 'settings',
  progress: 'progress',
  summary: 'progress counts',
}

const indexes = (v: unknown) => Array.isArray(v) && v.every(n => Number.isSafeInteger(n) && n >= 0)

function validPart(part: Part, value: unknown): boolean {
  if (part === 'text') return typeof value === 'string' && !!value.trim()
  if (!isRecord(value)) return false
  switch (part) {
    case 'meta':
      return typeof value.fileName === 'string' && typeof value.hash === 'string'
    case 'original':
      return typeof value.text === 'string' && !!value.text.trim() && (value.chapters == null || indexes(value.chapters))
        && (value.hiddenSelections == null || indexes(value.hiddenSelections))
    case 'state':
    case 'draft':
      return indexes(value.disabled) && indexes(value.reviewed) && (value.decided === undefined || indexes(value.decided))
        && (value.depth === undefined || (isRecord(value.depth) && Number.isSafeInteger(value.depth.max) && indexes(value.depth.cut)))
    case 'progress':
      return Object.values(value).every(card => isRecord(card) && Number.isFinite(card.due) && Number.isInteger(card.stage))
    case 'summary':
      return Array.isArray(value.moves) || Array.isArray(value.lines)
    case 'settings':
      return (value.chapters == null || indexes(value.chapters)) &&
        (value.autoNext === undefined || typeof value.autoNext === 'boolean') &&
        (value.advanceDelay === undefined || Number.isFinite(value.advanceDelay))
  }
}

function validHistory(key: string, value: unknown): boolean {
  const parsed = parseHistoryKey(key)!
  if (!isRecord(value) || !isRecord(value.query)) return false
  const { provider, username } = value.query
  if (provider !== parsed.provider || typeof username !== 'string') return false
  if (usernameKey(username) !== parsed.username) return false
  if (!Number.isSafeInteger(value.count) || !Number.isSafeInteger(value.savedAt)) return false
  return !parsed.games || (Array.isArray(value.games) && value.games.length === value.count &&
    value.games.every(game => isRecord(game) && typeof game.id === 'string' && typeof game.pgn === 'string' &&
      typeof game.white === 'string' && typeof game.black === 'string' && Number.isSafeInteger(game.time)))
}

/** Why an entry can't be restored, or null when it can. */
function entryProblem(key: string, value: unknown, scope: CheckedBackup['scope']): string | null {
  const slot = parseSlotKey(key)
  if (slot) {
    if (validPart(slot.part, value)) return null
    return `${toolName(slot.tool)} ${sideName(slot.slot.color)}: damaged ${PART_NAMES[slot.part]}`
  }
  if (key === PRACTICE_DEFAULTS_KEY) return validPart('settings', value) ? null : 'Damaged settings for new repertoires'
  const history = parseHistoryKey(key)
  if (history && scope === 'all') {
    if (validHistory(key, value)) return null
    return `Damaged saved games: ${providers[history.provider]} · ${history.username}`
  }
  const pgn = parsePgnFileKey(key)
  if (pgn && scope === 'all') {
    if (pgn.text ? typeof value === 'string' && !!value.trim() : isPgnFile(value)) return null
    return 'Damaged PGN file'
  }
  return `Unrecognized item: ${key.length > 60 ? key.slice(0, 57) + '…' : key}`
}

/** Checks a parsed backup without changing anything. Throws a BackupError with a readable message. */
export function checkBackup(input: unknown): CheckedBackup {
  if (!isRecord(input) || typeof input.app !== 'string' || input.kind !== KIND || !isRecord(input.data)) {
    throw new BackupError(notBackup)
  }
  const { version } = input
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new BackupError(notBackup)
  if (version > BACKUP_VERSION) {
    throw new BackupError('This backup was made by a newer version of OpenMoves. Reload the page and try again.')
  }
  const scope = version >= 3 ? 'all' : 'repertoires'
  if (scope === 'all' && !isRecord(input.prefs)) throw new BackupError(notBackup)
  const exportedAt = typeof input.exportedAt === 'string' ? input.exportedAt : ''

  const skipped: string[] = []
  const data: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input.data)) {
    // Absent values and another browser's generation were never data.
    if (value === null || value === undefined || key === GENERATION_KEY) continue
    const problem = entryProblem(key, value, scope)
    if (problem) skipped.push(problem)
    else data[key] = value
  }
  const prefs: Record<string, string> = {}
  for (const [key, value] of Object.entries(isRecord(input.prefs) ? input.prefs : {})) {
    const allowed = scope === 'all' ? isOwnedLocalKey(key) : (LEGACY_PREF_KEYS as readonly string[]).includes(key)
    if (allowed && typeof value === 'string') prefs[key] = value
    else if (isOwnedLocalKey(key) || scope === 'all') skipped.push(`Unrecognized preference: ${key.slice(0, 60)}`)
  }
  if (!Object.keys(data).length && !Object.keys(prefs).length) {
    throw new BackupError(
      skipped.length ? 'This backup is damaged. Nothing in it can be restored.' : 'This backup contains no OpenMoves data.',
    )
  }
  return { app: input.app, kind: KIND, version, exportedAt, data, prefs, scope, skipped }
}

/** Reads a backup file; throws with a readable message when it isn't one. */
export function parseBackup(text: string): CheckedBackup {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BackupError(notBackup)
  }
  return checkBackup(parsed)
}

/** Repertoires in a backup, for the question before restoring it. */
export function describeBackup(b: Backup): string[] {
  const out: string[] = []
  for (const tool of ['reduce', 'practice'] as const) {
    for (const color of ['w', 'b'] as const) {
      for (const [key, value] of Object.entries(b.data)) {
        const entry = parseSlotKey(key)
        if (entry?.part !== 'meta' || entry.tool !== tool || entry.slot.color !== color) continue
        // The name shown everywhere else ("1.e4" for sample-1e4-white.pgn).
        const meta = value as { fileName?: unknown } | undefined
        const name = typeof meta?.fileName === 'string' && meta.fileName ? repertoireName(meta.fileName) : 'Untitled repertoire'
        out.push(`${toolName(tool)}, ${sideName(color)}: ${name}`)
      }
    }
  }
  return out
}

export interface BackupSummary {
  /** Accounts with saved games, as “Lichess · name”. */
  games: string[]
  /** Names of the PGN files uploaded on the Review page. */
  pgns: string[]
  usernames: string[]
  settings: boolean
}

/** Everything else in a backup, by kind. */
export function summarizeBackup(b: Backup): BackupSummary {
  const accounts = new Set<string>()
  const pgns: string[] = []
  let settings = false
  for (const [key, value] of Object.entries(b.data)) {
    if (key === PRACTICE_DEFAULTS_KEY) settings = true
    const history = parseHistoryKey(key)
    if (history) accounts.add(`${providers[history.provider]} · ${history.username}`)
    if (!parsePgnFileKey(key)?.text && isPgnFile(value)) pgns.push(value.name)
  }
  const usernames: string[] = []
  for (const [key, value] of Object.entries(b.prefs)) {
    const category = localCategory(key)
    if (category && category !== 'legacy' && category !== 'username') settings = true
    // Usernames, and Review → Advanced: more accounts per site.
    for (const { provider, username } of prefAccounts(key, value)) usernames.push(`${providers[provider]} · ${username}`)
  }
  return { games: [...accounts].sort(), pgns: pgns.sort(), usernames: usernames.sort(), settings }
}

// ---- restoring -----------------------------------------------------------------------------

export interface RestoreReport {
  entries: number
  prefs: number
  /** Preferences in the backup that couldn't be written here (no localStorage). */
  prefsNotRestored: number
}

/** Restore a checked backup. Older backups only replace repertoires and their two preferences. */
export async function restoreBackup(kv: KV, ls: LocalStore | null, b: Backup): Promise<RestoreReport> {
  if (!kv.persistent) throw new BackupError('Restore requires browser storage.')
  const plan = checkBackup(b)
  const legacy = plan.scope === 'repertoires'
  try {
    await replaceData(kv, { ...plan.data, [GENERATION_KEY]: randomId() },
      legacy ? isRepertoireEntry : isStoredData, ls, plan.prefs, legacy)
  } catch (error) {
    if (error instanceof StaleDataError || error instanceof PreferenceError) throw error
    throw new BackupError('Couldn’t restore the backup. Check available browser storage. Nothing was changed.')
  }
  const count = Object.keys(plan.prefs).length
  return { entries: Object.keys(plan.data).length, prefs: ls ? count : 0, prefsNotRestored: ls ? 0 : count }
}
