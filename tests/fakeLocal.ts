import type { LocalStore } from '../src/storage/registry'

/** localStorage stand-in that can refuse chosen writes. */
export function fakeLocal(items: Record<string, string> = {}) {
  const map = new Map(Object.entries(items))
  const fail = { set: (_key: string) => false, remove: (_key: string) => false }
  const store: LocalStore & { map: Map<string, string>; fail: typeof fail } = {
    map,
    fail,
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) {
      if (fail.set(key)) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      map.set(key, value)
    },
    removeItem(key) {
      if (fail.remove(key)) throw new DOMException('Blocked', 'SecurityError')
      map.delete(key)
    },
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
  return store
}
