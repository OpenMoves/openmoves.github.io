// Everything the site remembers, as one JSON file, and back. Browser storage belongs to one
// web address, so this is also how to take your files and progress along when the site
// moves (say from a github.io address to its own domain), or to another browser.

import { parseSlotKey, PRACTICE_DEFAULTS_KEY } from './keys'
import type { KV } from './kv'

// Keep the original file identifier so both versions can read each other's backups.
const APP = 'OpenUp'
const KIND = 'backup'
const VERSION = 2

/** Small preferences kept in localStorage. */
const PREF_KEYS = ['openup.prefs.v1', 'openup.engine.v1']
const isBackupKey = (key: string) => key === PRACTICE_DEFAULTS_KEY || !!parseSlotKey(key)

export interface Backup {
  app: typeof APP
  kind: typeof KIND
  version: number
  exportedAt: string
  data: Record<string, unknown>
  prefs: Record<string, string>
}

type Prefs = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null

export async function makeBackup(kv: KV, prefs: Prefs, now = new Date()): Promise<Backup> {
  const data: Record<string, unknown> = {}
  for (const k of (await kv.keys()).sort()) {
    if (!isBackupKey(k)) continue
    const v = await kv.get(k)
    if (v !== undefined) data[k] = v
  }
  const p: Record<string, string> = {}
  for (const k of PREF_KEYS) {
    const v = prefs?.getItem(k)
    if (v != null) p[k] = v
  }
  return { app: APP, kind: KIND, version: VERSION, exportedAt: now.toISOString(), data, prefs: p }
}

/** Reads a backup file; throws with a readable message when it isn't one. */
export function parseBackup(text: string): Backup {
  let b: Partial<Backup>
  try {
    b = JSON.parse(text) as Partial<Backup>
  } catch {
    throw new Error('This is not an OpenMoves backup file.')
  }
  if (!b || b.app !== APP || b.kind !== KIND || typeof b.data !== 'object' || b.data === null) {
    throw new Error('This is not an OpenMoves backup file.')
  }
  if (typeof b.version !== 'number' || b.version > VERSION) {
    throw new Error('This backup was made by a newer version of OpenMoves. Reload the page and try again.')
  }
  return { ...b, prefs: b.prefs ?? {} } as Backup
}

/** What a backup holds, for the question before restoring it. */
export function describeBackup(b: Backup): string[] {
  const out: string[] = []
  for (const tool of ['reduce', 'practice'] as const) {
    for (const color of ['w', 'b'] as const) {
      for (const [key, value] of Object.entries(b.data)) {
        const entry = parseSlotKey(key)
        if (entry?.part !== 'meta' || entry.tool !== tool || entry.slot.color !== color) continue
        const meta = value as { fileName?: string } | undefined
        if (meta?.fileName)
          out.push(
            `${tool === 'reduce' ? 'Reduce' : 'Practice'}, ${color === 'w' ? 'White' : 'Black'}: ${meta.fileName}`,
          )
      }
    }
  }
  return out
}

/** Replaces everything saved in this browser with the backup. */
export async function restoreBackup(kv: KV, prefs: Prefs, b: Backup): Promise<void> {
  if (!kv.persistent) throw new Error('Restore requires browser storage.')
  const entries: Record<string, unknown> = {}
  for (const k of await kv.keys()) if (isBackupKey(k)) entries[k] = undefined
  for (const [k, v] of Object.entries(b.data)) if (isBackupKey(k)) entries[k] = v
  await kv.put(entries)
  for (const k of PREF_KEYS) {
    try {
      const v = b.prefs[k]
      if (typeof v === 'string') prefs?.setItem(k, v)
      else prefs?.removeItem(k)
    } catch {
      // preferences are optional
    }
  }
}
