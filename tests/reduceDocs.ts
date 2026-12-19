// The app on a store in memory, with the repertoires opened there, for the tests of Reduce.
import { afterEach, beforeEach, vi } from 'vitest'
import { openReduce, type Opened } from '../src/pages/actions'
import type { Repertoire } from '../src/repertoire'
import * as router from '../src/router'
import { makeBackup, parseBackup, restoreBackup } from '../src/storage/backup'
import type { Slot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'

/** Gives each test an empty store, and stays on the page. */
export function useMemoryStore() {
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV(true))
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())
}

/** Goes on with a new store, restored from a backup file of this one. */
export async function moveByBackup() {
  const restored = memoryKV(true)
  await restoreBackup(restored, null, parseBackup(JSON.stringify(await makeBackup(slots.store(), null))))
  vi.mocked(slots.store).mockReturnValue(restored)
}

/** What was opened, which must have worked. */
export function opened<T extends object>(result: Opened<T>): T {
  if (!result) throw new Error('Missing repertoire')
  if ('error' in result) throw new Error(String(result.error))
  return result
}

export const openDoc = async (slot: Slot, load: typeof openReduce = openReduce) => opened(await load(slot)).doc

/** Reduce as it opens the first time. */
export const position = { filter: 'all', order: 'depth', currentId: null, atEnd: false } as const

export const off = (rep: Repertoire) => rep.nodes.filter((n) => !n.enabled).map((n) => n.san)
