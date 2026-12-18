// Deletes everything OpenMoves saved in this browser, and nothing else: the entries of its own
// IndexedDB store (Stockfish's saved scores included) and its own localStorage keys. Other sites'
// data, other data on this web address and backup files you downloaded are not touched.

import { replaceData } from './replace'
import type { KV } from './kv'
import { GENERATION_KEY, isCacheEntry, isStoredData, ownedLocalKeys, type LocalStore } from './registry'

const deleted = (key: string) => isStoredData(key) || isCacheEntry(key)

export interface DeleteReport {
  /** Entries removed from IndexedDB (or temporary storage). */
  entries: number
  /** localStorage keys removed. */
  prefs: number
  /** What is still there afterwards. Empty when everything was deleted. */
  remainingEntries: string[]
  remainingPrefs: string[]
  /** False when the entries couldn't be read back afterwards. */
  verified: boolean
}

/** Invalidate this generation, remove only app data and check both stores afterwards. */
export async function deleteAllData(kv: KV, ls: LocalStore | null, afterEntries?: () => void): Promise<DeleteReport> {
  // A temporary store cannot lock or invalidate other tabs' shared preferences.
  if (!kv.persistent) ls = null
  const entries = (await kv.keys()).filter(deleted).length
  const prefs = await replaceData(kv, {}, key => key === GENERATION_KEY || deleted(key), ls, {})
  afterEntries?.()
  let remainingEntries: string[] = []
  let remainingPrefs: string[] = []
  let verified = true
  try {
    remainingEntries = (await kv.keys()).filter(deleted)
    remainingPrefs = ownedLocalKeys(ls)
  } catch {
    verified = false
  }
  return { entries: Math.max(0, entries - remainingEntries.length), prefs, remainingEntries, remainingPrefs, verified }
}
