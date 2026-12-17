// A small key-value store on top of one IndexedDB object store.
//
// A library of large repertoires can easily exceed localStorage’s ~5 MB. When the browser
// refuses IndexedDB (some private modes), the page keeps everything in memory and warns
// that the data will be forgotten.

export interface KV {
  get<T>(key: string): Promise<T | undefined>
  /** Writes several keys in one transaction (all or nothing); `undefined` deletes a key. */
  put(entries: Record<string, unknown>, options?: IDBTransactionOptions): Promise<void>
  keys(): Promise<string[]>
  /** False when the data only lives until the tab is closed. */
  readonly persistent: boolean
}

// Existing libraries live in this database across the rename to OpenMoves.
const DB_NAME = 'openup'
const STORE = 'kv'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => {
      const db = req.result
      // Another tab wants to upgrade the database: step aside, we reopen on the next call.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error ?? new Error('IndexedDB could not be opened'))
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'))
  })
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

export async function openIndexedDb(): Promise<KV> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available')
  let db = await openDb()

  const run = async <R>(
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore) => R,
    options?: IDBTransactionOptions,
  ): Promise<R> => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(STORE, mode, options)
    } catch {
      // The connection was closed (another tab upgraded it, or Safari dropped an idle one).
      db = await openDb()
      tx = db.transaction(STORE, mode, options)
    }
    const result = body(tx.objectStore(STORE))
    await finished(tx)
    return result
  }

  return {
    persistent: true,
    async get<T>(key: string) {
      const req = await run('readonly', (s) => s.get(key))
      return req.result as T | undefined
    },
    async put(entries, options) {
      await run('readwrite', (s) => {
        for (const [k, v] of Object.entries(entries)) {
          if (v === undefined) s.delete(k)
          else s.put(v, k)
        }
      }, options)
    },
    async keys() {
      const req = await run('readonly', (s) => s.getAllKeys())
      return req.result.map(String)
    },
  }
}

/** Same interface, kept in memory. Values are copied like IndexedDB does. */
export function memoryKV(persistent = false): KV {
  const map = new Map<string, unknown>()
  return {
    persistent,
    async get<T>(key: string) {
      return (map.has(key) ? structuredClone(map.get(key)) : undefined) as T | undefined
    },
    async put(entries) {
      const copy = structuredClone(entries)
      for (const [k, v] of Object.entries(copy)) {
        if (v === undefined) map.delete(k)
        else map.set(k, v)
      }
    },
    async keys() {
      return [...map.keys()]
    },
  }
}
