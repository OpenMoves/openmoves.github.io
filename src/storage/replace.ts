import { StaleDataError, type KV } from './kv'
import { LEGACY_PREF_KEYS, ownedLocalKeys, type LocalStore } from './registry'

// A preference change participates in the generation-checked transaction.
// IndexedDB cannot undo localStorage after an abort, so keep the original
// values until commit. Release quota before adding values in either direction.
export async function replaceData(
  kv: KV,
  entries: Record<string, unknown>,
  replace: (key: string) => boolean,
  ls: LocalStore | null,
  prefs: Record<string, string>,
  legacy = false,
) {
  const changes: { key: string; before: string | null; after: string | null }[] = []
  let localFailed = false
  let count = 0
  try {
    await kv.put(entries, {
      durability: 'strict',
      replace,
      local() {
        if (!ls) return
        localFailed = true
        const keys = legacy ? LEGACY_PREF_KEYS : [...new Set([...ownedLocalKeys(ls), ...Object.keys(prefs)])]
        for (const key of keys) {
          const before = ls.getItem(key)
          const after = prefs[key] ?? null
          if (before === after) continue
          changes.push({ key, before, after })
        }
        for (const { key, before } of changes) if (before !== null) ls.removeItem(key)
        for (const { key, after } of changes) {
          if (after !== null) ls.setItem(key, after)
          if (ls.getItem(key) !== after) throw new Error('Preference change was not saved.')
        }
        count = changes.length
        localFailed = false
      },
    })
  } catch (error) {
    if (error instanceof StaleDataError) throw error
    let restored = true
    if (ls && changes.length) {
      // A different tab may have completed a replacement after this transaction
      // aborted. Reacquire the lock and check the original generation before
      // compensating so a late rollback cannot resurrect deleted preferences.
      try {
        await kv.put({}, { local() {
          for (const { key, before, after } of changes) {
            try {
              const value = ls.getItem(key)
              if (value !== before && value === after && after !== null) ls.removeItem(key)
            } catch { restored = false }
          }
          for (const { key, before } of changes) {
            try {
              if (before !== null && ls.getItem(key) === null) ls.setItem(key, before)
              if (ls.getItem(key) !== before) restored = false
            } catch { restored = false }
          }
        } })
      } catch (failure) {
        if (failure instanceof StaleDataError) throw failure
        restored = false
      }
    }
    if (!restored) throw new PreferenceError('Saved entries are unchanged, but some preferences may have changed.')
    if (localFailed) throw new PreferenceError('Couldn’t update preferences in this browser. Nothing was changed.')
    throw error
  }
  return count
}

export class PreferenceError extends Error {}
