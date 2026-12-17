import type { Provider } from '../practice/gameSources'

// Local to this browser. Public usernames are separate from repertoire backups.
const key = (provider: Provider) => 'openmoves.checkGames.username.' + provider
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

export function saveGameUsername(provider: Provider, input: string): boolean {
  const name = input.trim()
  try {
    if (name) localStorage.setItem(key(provider), name)
    else localStorage.removeItem(key(provider))
    unsaved.delete(provider)
    return true
  } catch {
    unsaved.set(provider, name)
    return false
  }
}
