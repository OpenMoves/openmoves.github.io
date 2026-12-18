// Partial-results warnings the player has closed. Only short fingerprints are
// kept: never a username, the warning's text or game IDs. A warning that
// changes in any way (another account, more skipped games, a new reason) has a
// new fingerprint and shows again. Errors are never stored here.
import { useEffect, useState } from 'react'
import type { AccountHistory } from '../practice/accountHistory'
import { invalidMoves } from '../practice/gameCheck'
import { usernameKey } from '../practice/gameSources'
import { REVIEW_PREFIX } from '../storage/registry'
import { preference, remember } from '../storage/reviewPrefs'

export const DISMISSED_KEY = 'dismissed'
const LIMIT = 24

/** cyrb53: a stable 53-bit hash. It tells identical warnings apart; it is not a secret. */
export function fingerprint(text: string) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** One account's warning: the same account, the same text and the same unreadable games. */
export function warningKey(history: AccountHistory) {
  const { provider, username } = history.account
  const unreadable = history.games.filter((game) => game.error === invalidMoves).map((game) => game.id).sort()
  return fingerprint(JSON.stringify([provider, usernameKey(username), history.partial, unreadable]))
}

export function readDismissed(raw: string | null): string[] {
  return raw ? raw.split(',').filter((key) => /^[0-9a-z]{1,12}$/.test(key)).slice(0, LIMIT) : []
}

export function addDismissed(keys: string[], added: string[]) {
  return [...new Set([...added, ...keys])].slice(0, LIMIT)
}

// Closed in this tab when the browser keeps no preferences. They last until a reload.
let unsaved: string[] = []

/** The closed warnings, kept in step with other tabs. */
export function useDismissed() {
  const [keys, setKeys] = useState(() => addDismissed(readDismissed(preference(DISMISSED_KEY)), unsaved))
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      // Null: another tab cleared this site's storage, e.g. Delete all data.
      if (event.key === null || event.key === REVIEW_PREFIX + DISMISSED_KEY)
        setKeys(addDismissed(readDismissed(preference(DISMISSED_KEY)), unsaved))
    }
    addEventListener('storage', sync)
    return () => removeEventListener('storage', sync)
  }, [])
  function dismiss(added: string[]) {
    const next = addDismissed(keys, added)
    setKeys(next)
    void Promise.resolve(remember(DISMISSED_KEY, next.join(','))).then((saved) => {
      unsaved = saved ? [] : next
    })
  }
  return { keys, dismiss }
}
