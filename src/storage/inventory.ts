// What OpenMoves has saved in this browser, for the Your data page and the warning before
// deleting it. Reads only names and small indexes, never whole PGNs or game lists.

import type { Color } from '../pgn/types'
import type { Provider } from '../practice/gameSources'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY, slotKey, type Slot, type Tool } from './keys'
import type { KV } from './kv'
import { extraAccountsProvider, isCacheEntry, isStoredData, localCategory, ownedLocalItems, parseExtraAccounts, parseHistoryKey, USERNAME_PREFIX, type LocalStore } from './registry'

export interface SavedRepertoire {
  tool: Tool
  color: Color
  name: string
  /** Practice: has review history. */
  progress: boolean
}

export interface SavedAccount {
  provider: Provider
  username: string
  /** Null when the saved copy can't be read. */
  games: number | null
}

export interface Inventory {
  repertoires: SavedRepertoire[]
  games: SavedAccount[]
  usernames: { provider: Provider; username: string }[]
  settings: { defaults: boolean; order: boolean; engine: boolean; review: number }
  /** Stockfish's scores kept for Opponent deviations: deleted with the rest, never backed up. */
  scores: boolean
  /** A review saved by the first version, not yet moved to the library. */
  legacy: boolean
  /** Entries and keys this version doesn't use, such as parts of a repertoire without its name. */
  other: number
  /** Every saved entry and key a backup includes. Zero when there is nothing to back up. */
  total: number
}

const slotId = (tool: Tool, slot: Slot) => [tool, slot.color, slot.id ?? ''].join('/')

export async function readInventory(kv: KV, ls: LocalStore | null): Promise<Inventory> {
  const all = await kv.keys()
  const keys = all.filter(isStoredData)
  const scores = all.some(isCacheEntry)
  const inventory: Inventory = {
    repertoires: [],
    games: [],
    usernames: [],
    settings: { defaults: false, order: false, engine: false, review: 0 },
    scores,
    legacy: false,
    other: 0,
    total: keys.length,
  }

  const slots = new Map<string, { tool: Tool; slot: Slot; parts: Set<string> }>()
  const accounts = new Map<string, { provider: Provider; username: string; full: string[]; ranges: string[] }>()
  for (const key of keys) {
    const entry = parseSlotKey(key)
    if (entry) {
      const id = slotId(entry.tool, entry.slot)
      const group = slots.get(id) ?? { tool: entry.tool, slot: entry.slot, parts: new Set<string>() }
      group.parts.add(entry.part)
      slots.set(id, group)
      continue
    }
    if (key === PRACTICE_DEFAULTS_KEY) {
      inventory.settings.defaults = true
      continue
    }
    const history = parseHistoryKey(key)
    if (history) {
      const id = history.provider + '/' + history.username
      const account = accounts.get(id) ?? { ...history, full: [], ranges: [] }
      if (!history.games) (history.scope.startsWith('range-') ? account.ranges : account.full).push(key)
      accounts.set(id, account)
      continue
    }
    inventory.other++
  }

  for (const { tool, slot, parts } of slots.values()) {
    const meta = parts.has('meta') ? await kv.get<{ fileName?: unknown }>(slotKey(tool, slot, 'meta')) : undefined
    // Parts left without the name are invisible in the library.
    if (!meta || typeof meta !== 'object') {
      inventory.other += parts.size
      continue
    }
    const name = typeof meta.fileName === 'string' && meta.fileName.trim() ? meta.fileName : 'Untitled repertoire'
    inventory.repertoires.push({ tool, color: slot.color, name, progress: parts.has('progress') })
  }
  const order = (r: SavedRepertoire) => (r.tool === 'practice' ? 0 : 2) + (r.color === 'w' ? 0 : 1)
  inventory.repertoires.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))

  for (const { provider, username, full, ranges } of accounts.values()) {
    // Complete histories hold every game; a date range only adds a few. Without an index
    // entry (only a game list left behind), the count is unknown rather than zero.
    const counted = full.length ? full : ranges
    let games: number | null = counted.length ? 0 : null
    for (const key of counted) {
      const info = await kv.get<{ count?: unknown }>(key).catch(() => undefined)
      if (!info || !Number.isSafeInteger(info.count)) games = null
      else if (games !== null) games += info.count as number
    }
    inventory.games.push({ provider, username, games })
  }
  inventory.games.sort((a, b) => a.provider.localeCompare(b.provider) || a.username.localeCompare(b.username))

  for (const [key, value] of ownedLocalItems(ls)) {
    inventory.total++
    switch (localCategory(key)) {
      case 'order':
        inventory.settings.order = true
        break
      case 'engine':
        inventory.settings.engine = true
        break
      case 'legacy':
        inventory.legacy = true
        break
      case 'username':
        inventory.usernames.push({ provider: key.slice(USERNAME_PREFIX.length) as Provider, username: value })
        break
      case 'review': {
        inventory.settings.review++
        // Review → Advanced: more accounts per site.
        const provider = extraAccountsProvider(key)
        if (provider) for (const { username } of parseExtraAccounts(value)) inventory.usernames.push({ provider, username })
        break
      }
      default:
        inventory.other++
    }
  }
  // By site; within one, the first account comes first (stable sort of sorted keys).
  inventory.usernames.sort((a, b) => a.provider.localeCompare(b.provider))
  return inventory
}
