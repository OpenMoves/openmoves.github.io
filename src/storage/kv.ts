// A small key-value store on top of one IndexedDB object store.
//
// A library of large repertoires can easily exceed localStorage’s ~5 MB. When the browser
// refuses IndexedDB (some private modes), the page keeps everything in memory and warns
// that the data will be forgotten.

export interface PutOptions extends IDBTransactionOptions {
  /** Synchronous preference change while the generation check still holds the write lock.
   * Throw to abort. The caller must undo side effects if the transaction subsequently fails. */
  local?: () => void
  /** Write only while `key` still holds `value` (undefined: absent), checked in the same transaction.
   * With `base`, only the part of a stored string before its first '.' is compared. */
  expect?: { key: string; value: string | undefined; base?: boolean }
  /** Write only while every key still holds an equal value (undefined: absent), checked in the
   * same transaction. Throws a ConflictError otherwise. For compare-and-set of read data. */
  match?: Record<string, unknown>
  /** Delete every stored key this returns true for before writing, in the same transaction. */
  replace?: (key: string) => boolean
}

export interface KV {
  get<T>(key: string): Promise<T | undefined>
  /** Writes several keys in one transaction (all or nothing); `undefined` deletes a key. */
  put(entries: Record<string, unknown>, options?: PutOptions): Promise<void>
  keys(): Promise<string[]>
  /** Every key and value, read in one transaction so that they belong together. */
  entries(): Promise<[string, unknown][]>
  /** False when the data only lives until the tab is closed. */
  readonly persistent: boolean
}

/** A conditional write found other data: another tab deleted or replaced it. */
export class StaleDataError extends Error {
  constructor() {
    super('OpenMoves data changed in another tab. Reload this page to continue.')
    this.name = 'StaleDataError'
  }
}

/** A `match` write found different data: something else changed it since it was read. */
export class ConflictError extends Error {
  constructor() {
    super('This data changed in the meantime. Nothing was changed.')
    this.name = 'ConflictError'
  }
}

/** The part of a stored value an `expect` with `base` compares. */
export function expectedPart(value: unknown, base?: boolean): unknown {
  return base && typeof value === 'string' ? value.split('.')[0] : value
}

/** Structured-clone values compared by content, independent of object key order. */
export function sameStoredValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((value, i) => sameStoredValue(value, other[i]))
  }
  const proto = Object.getPrototypeOf(a)
  if (proto !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  if (ka.length !== kb.length) return false
  return ka.every((k) => Object.hasOwn(b, k) && sameStoredValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

// Existing libraries live in this database across the rename to OpenMoves.
export const DB_NAME = 'openup'
const STORE = 'kv'

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1)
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

/**
 * Queues a `put` on the store: the check, then the deletions, then the writes. Any failure
 * aborts the transaction, so that nothing queued before it is committed.
 */
function queuePut(
  store: IDBObjectStore,
  tx: IDBTransaction,
  entries: Record<string, unknown>,
  { expect, match, replace, local }: PutOptions,
  outcome: { error?: unknown },
) {
  const step = (body: () => void) => () => {
    if ('error' in outcome) return
    try {
      body()
    } catch (error) {
      outcome.error = error
      try {
        tx.abort()
      } catch {
        // The transaction has already finished.
      }
    }
  }
  const write = step(() => {
    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined) store.delete(k)
      else store.put(v, k)
    }
    // Do not start a preference change until all preceding requests succeeded.
    // No await here: the transaction must keep exclusive access until commit.
    if (local) {
      if (replace || Object.keys(entries).length) store.count().onsuccess = step(local)
      else local()
    }
  })
  const clear = step(() => {
    if (!replace) return write()
    const keys = store.getAllKeys()
    keys.onsuccess = step(() => {
      for (const k of keys.result) if (replace(String(k))) store.delete(k)
      write()
    })
  })
  const verify = step(() => {
    const keys = match ? Object.keys(match) : []
    if (!keys.length) return clear()
    const reads = keys.map((k) => store.get(k))
    let left = reads.length
    for (const read of reads) {
      read.onsuccess = step(() => {
        if (--left) return
        keys.forEach((k, i) => {
          if (!sameStoredValue(reads[i].result, match![k])) throw new ConflictError()
        })
        clear()
      })
    }
  })
  step(() => {
    if (!expect) return verify()
    const current = store.get(expect.key)
    current.onsuccess = step(() => {
      if (expectedPart(current.result, expect.base) !== expect.value) throw new StaleDataError()
      verify()
    })
  })()
}

export async function openIndexedDb(name = DB_NAME): Promise<KV> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available')
  let db = await openDb(name)

  const run = async <R>(
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore, tx: IDBTransaction) => R,
    options?: IDBTransactionOptions,
  ): Promise<R> => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(STORE, mode, options)
    } catch {
      // The connection was closed (another tab upgraded it, or Safari dropped an idle one).
      db = await openDb(name)
      tx = db.transaction(STORE, mode, options)
    }
    const done = finished(tx)
    let result: R
    try {
      result = body(tx.objectStore(STORE), tx)
    } catch (error) {
      done.catch(() => {})
      try {
        tx.abort()
      } catch {
        // Already finished.
      }
      throw error
    }
    await done
    return result
  }

  return {
    persistent: true,
    async get<T>(key: string) {
      const req = await run('readonly', (s) => s.get(key))
      return req.result as T | undefined
    },
    async put(entries, options = {}) {
      const { expect, match, replace, local, ...transaction } = options
      const outcome: { error?: unknown } = {}
      try {
        await run('readwrite', (s, tx) => queuePut(s, tx, entries, { expect, match, replace, local }, outcome), transaction)
      } catch (error) {
        throw 'error' in outcome ? outcome.error : error
      }
      if ('error' in outcome) throw outcome.error
    },
    async keys() {
      const req = await run('readonly', (s) => s.getAllKeys())
      return req.result.map(String)
    },
    async entries() {
      const [keys, values] = await run('readonly', (s) => [s.getAllKeys(), s.getAll()] as const)
      return keys.result.map((k, i): [string, unknown] => [String(k), values.result[i]])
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
    async put(entries, { expect, match, replace, local } = {}) {
      const copy = structuredClone(entries)
      if (expect && expectedPart(map.get(expect.key), expect.base) !== expect.value) throw new StaleDataError()
      for (const [k, v] of Object.entries(match ?? {})) if (!sameStoredValue(map.get(k), v)) throw new ConflictError()
      const removed = replace ? [...map.keys()].filter(replace) : []
      local?.()
      for (const k of removed) map.delete(k)
      for (const [k, v] of Object.entries(copy)) {
        if (v === undefined) map.delete(k)
        else map.set(k, v)
      }
    },
    async keys() {
      return [...map.keys()]
    },
    async entries() {
      const sorted = [...map.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      return sorted.map((k): [string, unknown] => [k, structuredClone(map.get(k))])
    },
  }
}
