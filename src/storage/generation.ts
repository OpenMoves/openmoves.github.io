// Restoring a backup or deleting all data gives the stored data a new generation. Every
// write from a tab checks, in the same transaction, that the generation is still the one
// the tab started with. A practice session, Reduce review or game download left open in
// another tab (or still running in this one) therefore can't bring the old data back.
// Other tabs hear about the change and ask to be reloaded.
//
// Tabs of this version also write a revision after the generation ("<generation>.<revision>")
// whenever they change saved data (repertoires, progress, defaults, saved games), and compare
// only the generation part. Released versions compare the whole stored value: a tab of one of
// them that is still open stops writing after such a change, and asks to be reloaded, instead
// of saving over it data it read before. Tabs of this version guard their writes by content.

import { randomId } from './keys'
import { expectedPart, StaleDataError, type KV } from './kv'
import { GENERATION_KEY, isOwnedLocalKey, isStoredData } from './registry'

export const CHANNEL = 'openmoves-data'

export type StaleReason = 'deleted' | 'restored' | 'changed'

export interface StaleState {
  reason: StaleReason
  /** This tab made the change (it reloads when it can). */
  here: boolean
}

export interface Guard {
  /** What the application reads and writes. */
  readonly kv: KV
  /** Only for restore/delete. A stale tab must not replace the latest generation. */
  readonly changes: KV
  stale(): StaleState | null
  subscribe(listener: () => void): () => void
  /** Throws a StaleDataError once this tab is out of date. */
  assertCurrent(): void
  /** Compares the stored generation with this tab's. Resolves false when out of date. */
  check(): Promise<boolean>
  /** After restoring or deleting here: stop writing and tell the other tabs. */
  announce(reason: 'deleted' | 'restored'): void
  close(): void
}


/** Adopts the stored generation, or starts one. Undefined when the store can't be written. */
async function claim(raw: KV): Promise<string | undefined> {
  try {
    const existing = await raw.get<unknown>(GENERATION_KEY)
    if (typeof existing === 'string' && existing) return expectedPart(existing, true) as string
    const generation = randomId()
    if (existing !== undefined) return undefined
    const expect = { key: GENERATION_KEY, value: undefined }
    await raw.put({ [GENERATION_KEY]: generation }, { expect })
    return generation
  } catch (error) {
    // Another tab started one first.
    if (error instanceof StaleDataError) {
      const current = await raw.get<unknown>(GENERATION_KEY).catch(() => undefined)
      if (typeof current === 'string') return current
    }
    return undefined
  }
}

interface Message {
  app: 'openmoves'
  /** Released versions treat any other reason, such as 'edited' (saved data changed), as a replacement. */
  reason: 'deleted' | 'restored' | 'edited'
}

export async function guardStorage(raw: KV, { channel = CHANNEL, listen = true } = {}): Promise<Guard> {
  const generation = await claim(raw)
  let state: StaleState | null = null
  const listeners = new Set<() => void>()
  const mark = (reason: StaleReason, here = false) => {
    // A storage check can notice another tab's deletion before its message arrives, as a plain
    // "changed": the message then says what happened. Otherwise the first reason stays.
    const deletedAfterAll = state?.reason === 'changed' && !state.here && reason === 'deleted'
    if (state && !here && !deletedAfterAll) return
    state = { reason, here }
    for (const listener of listeners) listener()
  }

  // Temporary (in-memory) storage belongs to this tab alone.
  const shared = raw.persistent && listen
  const bc = shared && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channel) : null
  if (bc) {
    // Never keep a test process alive (Node).
    ;(bc as BroadcastChannel & { unref?: () => void }).unref?.()
    bc.onmessage = (event: MessageEvent<Partial<Message>>) => {
      if (event.data?.app !== 'openmoves') return
      // A change of saved data by this version: writes here compare content, not the revision.
      if (event.data.reason === 'edited') return
      mark(event.data.reason === 'deleted' || event.data.reason === 'restored' ? event.data.reason : 'changed')
    }
  }

  let checking: Promise<boolean> | null = null
  const check = () =>
    (checking ??= (async () => {
      if (state) return false
      try {
        if (expectedPart(await raw.get<unknown>(GENERATION_KEY), true) !== generation) mark('changed')
      } catch {
        return false
      }
      return !state
    })().finally(() => (checking = null)))

  const cleanup: (() => void)[] = []
  if (shared && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const visible = () => document.visibilityState === 'visible' && void check()
    const shown = (event: PageTransitionEvent) => event.persisted && void check()
    // Deleting or restoring changes our localStorage keys too: a fallback for missed messages.
    const changed = (event: StorageEvent) => (event.key === null || isOwnedLocalKey(event.key)) && void check()
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('pageshow', shown)
    window.addEventListener('storage', changed)
    cleanup.push(
      () => document.removeEventListener('visibilitychange', visible),
      () => window.removeEventListener('pageshow', shown),
      () => window.removeEventListener('storage', changed),
    )
  }

  const assertCurrent = () => {
    if (state) throw new StaleDataError()
  }

  const changes: KV = {
    persistent: raw.persistent,
    get: (key) => raw.get(key),
    async keys() {
      return (await raw.keys()).filter((key) => key !== GENERATION_KEY)
    },
    async entries() {
      return (await raw.entries()).filter(([key]) => key !== GENERATION_KEY)
    },
    async put(entries, options = {}) {
      assertCurrent()
      if (!generation) throw new Error('Couldn’t verify the saved data. Reload before making changes.')
      try {
        await raw.put(entries, { ...options, expect: { key: GENERATION_KEY, value: generation, base: true } })
      } catch (error) {
        if (error instanceof StaleDataError) mark('changed')
        throw error
      }
    },
  }

  const kv: KV = {
    ...changes,
    async put(entries, options = {}) {
      if (GENERATION_KEY in entries || options.replace) throw new Error('Only restore and delete replace stored data.')
      // Saved data, as opposed to preferences: older versions must not write over a change to it.
      if (!generation || !Object.keys(entries).some(isStoredData)) return changes.put(entries, options)
      // In the same transaction: open tabs of released versions can't write over this change.
      await changes.put({ ...entries, [GENERATION_KEY]: generation + '.' + randomId() }, options)
      try {
        bc?.postMessage({ app: 'openmoves', reason: 'edited' } satisfies Message)
      } catch {
        // They still find out when they next write or become visible.
      }
    },
  }

  return {
    kv,
    changes,
    stale: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    assertCurrent,
    check,
    announce(reason) {
      mark(reason, true)
      try {
        bc?.postMessage({ app: 'openmoves', reason } satisfies Message)
      } catch {
        // Other tabs still notice when they next write or become visible.
      }
    },
    close() {
      bc?.close()
      for (const off of cleanup) off()
      listeners.clear()
    },
  }
}

// ---- the page's guard -------------------------------------------------------------------

let active: Guard | null = null

export function activateGuard(guard: Guard): void {
  active = guard
}

/** For localStorage preferences: throws once this tab is out of date, so that it can't write. */
export function assertWritable(): void {
  active?.assertCurrent()
}

// Notification delivery is asynchronous. Use the same serialized IDB transaction
// as repertoire writes, even for a preference that only lives in localStorage.
// A write queued before a replacement either runs first or fails its generation
// check. In particular it cannot sneak in after a delete with messages blocked.
export function writePreference(write: () => void): boolean | Promise<boolean> {
  if (!active) {
    // Standalone helpers in non-browser tests. The app always initializes first.
    if (typeof window !== 'undefined') return false
    try { write(); return true } catch { return false }
  }
  if (!active.kv.persistent) return false
  return active.kv.put({}, { local: write }).then(() => true, () => false)
}

/** A localStorage value, or null when there is none or the browser blocks storage. */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Sets a localStorage value, or removes it for null, through writePreference. */
export function writeLocal(key: string, value: string | null): boolean | Promise<boolean> {
  return writePreference(() => {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  })
}
