import type { Provider } from '../practice/gameSources'
import { writePreference } from './generation'
import { EXTRA_ACCOUNTS, extraAccountsKey, parseExtraAccounts, USERNAME_PREFIX, type ExtraAccount } from './registry'

// Local to this browser. Full backups from Your data include them.
const key = (provider: Provider) => USERNAME_PREFIX + provider
const unsaved = new Map<Provider, string>()

export function readGameUsername(provider: Provider): string {
  // A failed edit or clear takes precedence over an older value still on disk.
  const pending = unsaved.get(provider)
  if (pending !== undefined) return pending
  try {
    return localStorage.getItem(key(provider)) ?? ''
  } catch {
    return ''
  }
}

export function saveGameUsername(provider: Provider, input: string, report?: (failed: boolean) => void) {
  const name = input.trim()
  unsaved.set(provider, name)
  const write = writePreference(() => {
    if (name) localStorage.setItem(key(provider), name)
    else localStorage.removeItem(key(provider))
  })
  const finish = (ok: boolean) => {
    // A newer edit or clear may already be queued.
    if (unsaved.get(provider) === name) {
      if (ok) unsaved.delete(provider)
      report?.(!ok)
    }
    return ok
  }
  return typeof write === 'boolean' ? finish(write) : write.then(finish)
}

// Several accounts per site (Review → Advanced). The first account of each site is the one above,
// also used by the custom search; the others are listed in order, each with its own checkbox.
// Saved games are kept per account, so editing, unchecking or removing a row never removes them.
export { EXTRA_ACCOUNTS, extraAccountsKey, parseExtraAccounts, type ExtraAccount }
/** Rows in this tab, by position. A null position is free; an empty name is a row not filled in yet. */
const extraRows = new Map<Provider, (ExtraAccount | null)[]>()
const unsavedRows = new Set<Provider>()

/** Reads the rows again, filled from the first position. A failed write keeps this tab's rows. */
export function readExtraAccounts(provider: Provider): (ExtraAccount | null)[] {
  if (!unsavedRows.has(provider)) {
    let raw: string | null = null
    try {
      raw = localStorage.getItem(extraAccountsKey(provider))
    } catch {
      // Blocked storage: no extra rows.
    }
    const rows: (ExtraAccount | null)[] = parseExtraAccounts(raw)
    while (rows.length < EXTRA_ACCOUNTS) rows.push(null)
    extraRows.set(provider, rows)
  }
  return extraRows.get(provider)!.slice()
}

export function extraAccount(provider: Provider, index: number): ExtraAccount | null {
  return (extraRows.get(provider) ?? readExtraAccounts(provider))[index] ?? null
}

/** Sets or frees one position. Rows without a name are kept in this tab only. */
export function saveExtraAccount(provider: Provider, index: number, row: ExtraAccount | null, report?: (failed: boolean) => void) {
  const rows = (extraRows.get(provider) ?? readExtraAccounts(provider)).slice()
  rows[index] = row && { username: row.username.trim(), included: row.included }
  extraRows.set(provider, rows)
  const kept = rows.filter((r): r is ExtraAccount => !!r?.username)
  const value = kept.length ? JSON.stringify(kept) : null
  const write = writePreference(() => {
    if (value) localStorage.setItem(extraAccountsKey(provider), value)
    else localStorage.removeItem(extraAccountsKey(provider))
  })
  const finish = (ok: boolean) => {
    // Only the newest rows decide whether this tab still differs from storage.
    if (extraRows.get(provider) === rows) {
      if (ok) unsavedRows.delete(provider)
      else unsavedRows.add(provider)
      report?.(!ok)
    }
    return ok
  }
  return typeof write === 'boolean' ? finish(write) : write.then(finish)
}
