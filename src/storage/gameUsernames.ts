import type { Provider } from '../practice/gameSources'
import { writePreference } from './generation'
import { USERNAME_PREFIX } from './registry'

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
