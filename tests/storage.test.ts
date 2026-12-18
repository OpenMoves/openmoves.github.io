import { describe, expect, it, vi } from 'vitest'
import { guessSide, hashText } from '../src/doc'
import { parsePgn } from '../src/pgn/parse'
import { describeBackup, makeBackup, parseBackup, restoreBackup } from '../src/storage/backup'
import { newSlot, parseSlotKey, PRACTICE_DEFAULTS_KEY, slotKey } from '../src/storage/keys'
import * as kvStorage from '../src/storage/kv'
import { LEGACY_STATE_KEY, LEGACY_TEXT_KEY } from '../src/storage/registry'
import {
  clearSlot,
  DEFAULT_PRACTICE,
  initStorage,
  listSlots,
  migrateLegacy,
  readMeta,
  readPracticeDefaults,
  readProgress,
  readReduceState,
  readSettings,
  readSlotInfo,
  readText,
  renameSlot,
  resetProgress,
  saveFile,
  savePracticeDefaults,
  saveProgress,
  saveReduceState,
  saveSettings,
  store,
  type PracticeSettings,
  type ReduceState,
} from '../src/storage/slots'

const { memoryKV } = kvStorage
const PGN = '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *'

function fakeLocalStorage(items: Record<string, string>) {
  const map = new Map(Object.entries(items))
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    removeItem: (k: string) => void map.delete(k),
  }
}

function state(hash: string, extra: Partial<ReduceState> = {}): ReduceState {
  return {
    format: 2,
    hash,
    nodeCount: 6,
    filter: 'all',
    order: 'depth',
    currentId: 1,
    atEnd: false,
    disabled: [4],
    reviewed: [0, 1],
    savedAt: 1000,
    summary: { reviewed: 2, branches: 2, lines: 1, originalLines: 2 },
    ...extra,
  }
}

it('retries a rejected startup and shares one pending database open until it resolves', async () => {
  const durable = memoryKV(true)
  let finishOpen!: (kv: kvStorage.KV) => void
  const delayed = new Promise<kvStorage.KV>((resolve) => {
    finishOpen = resolve
  })
  const open = vi
    .spyOn(kvStorage, 'openIndexedDb')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockReturnValueOnce(delayed)
  const memory = vi.spyOn(kvStorage, 'memoryKV').mockImplementationOnce(() => {
    throw new Error('Unexpected startup failure')
  })
  try {
    await expect(initStorage()).rejects.toThrow('Unexpected startup failure')
    const retry = initStorage()
    expect(initStorage()).toBe(retry)
    expect(store).toThrow('Storage is not ready yet')
    finishOpen(durable)
    expect(await retry).toBe(store())
    // Writes go through this tab's guard to the opened database.
    await store().put({ 'practice/defaults': { maxMove: 4 } })
    expect(await durable.get('practice/defaults')).toEqual({ maxMove: 4 })
    expect(store().persistent).toBe(true)
    expect(open).toHaveBeenCalledTimes(2)
  } finally {
    open.mockRestore()
    memory.mockRestore()
  }
})

describe('slots', () => {
  it('lists original and new repertoires without mixing their moves, summaries or settings', async () => {
    const kv = memoryKV()
    const a = newSlot('w')
    const b = newSlot('w')
    expect(a.id).not.toEqual(b.id)
    expect(parseSlotKey(slotKey('practice', a, 'meta'))).toEqual({ tool: 'practice', slot: a, part: 'meta' })
    expect(parseSlotKey('practice/white/unrecognized/meta')).toBeNull()
    await saveFile(kv, 'practice', 'w', 'Original', PGN)
    await saveFile(kv, 'practice', a, 'First', PGN)
    await saveFile(kv, 'practice', b, 'Second', PGN)
    const card = { stage: 2, due: 5, right: 2, wrong: 0, last: 1 }
    const summary = { savedAt: 1, moves: [5] }
    await saveProgress(kv, a, { e4: card }, summary)
    await saveSettings(kv, a, { maxMove: 6, chapters: [0], showNew: false })
    await renameSlot(kv, 'practice', a, ' Main lines ')
    const rows = await listSlots(kv, 'practice')
    expect(rows.map((r) => r.meta.fileName).sort()).toEqual(['Main lines', 'Original', 'Second'])
    expect(rows.find((r) => r.slot.id === a.id)?.practice).toEqual(summary)
    expect(rows.find((r) => r.slot.id === b.id)?.practice).toBeNull()
    expect(await readProgress(kv, b)).toEqual({})
    expect((await readSettings(kv, b)).maxMove).toBeNull()
    await saveFile(kv, 'practice', b, 'Replacement', '1. e4 *')
    await resetProgress(kv, b)
    await clearSlot(kv, 'practice', b)
    expect(await readProgress(kv, a)).toEqual({ e4: card })
    expect((await readSettings(kv, a)).maxMove).toBe(6)
    expect(await readText(kv, 'practice', 'w')).toBe(PGN)
    expect(await readProgress(kv, 'w')).toEqual({})
    expect(await listSlots(kv, 'practice')).toHaveLength(2)
  })

  it('stores separate Reduce reviews for identical files and keeps their practice copies independent', async () => {
    const kv = memoryKV()
    const a = newSlot('b')
    const b = newSlot('b')
    await saveFile(kv, 'reduce', a, 'Main', PGN)
    await saveFile(kv, 'reduce', b, 'Alternatives', PGN)
    await saveReduceState(kv, a, state(hashText(PGN)))
    await saveReduceState(kv, b, state(hashText(PGN), { disabled: [2] }))
    const copy = newSlot('b')
    await saveFile(kv, 'practice', copy, 'Main copy', PGN, a.id)
    await renameSlot(kv, 'practice', copy, 'Daily')
    expect((await readReduceState(kv, b))?.disabled).toEqual([2])
    await saveFile(kv, 'reduce', b, 'Update', '1. d4 Nf6 *')
    expect(await readReduceState(kv, b)).toBeNull()
    expect((await readReduceState(kv, a))?.disabled).toEqual([4])
    await clearSlot(kv, 'reduce', a)
    expect(await readMeta(kv, 'practice', copy)).toMatchObject({ fileName: 'Daily', reducedFrom: a.id })
    expect(await listSlots(kv, 'reduce')).toHaveLength(1)
    expect(await listSlots(kv, 'practice')).toHaveLength(1)
  })

  it('keeps White and Black files apart, for each tool', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'reduce', 'w', 'white.pgn', PGN)
    await saveFile(kv, 'reduce', 'b', 'black.pgn', '1. d4 Nf6 *')
    await saveFile(kv, 'practice', 'w', 'white-practice.pgn', '1. e4 *')
    expect((await readMeta(kv, 'reduce', 'w'))?.fileName).toBe('white.pgn')
    expect(await readText(kv, 'reduce', 'b')).toBe('1. d4 Nf6 *')
    expect((await readMeta(kv, 'practice', 'w'))?.fileName).toBe('white-practice.pgn')
    expect(await readMeta(kv, 'practice', 'b')).toBeNull()
  })

  it('clears one slot and leaves the others', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'reduce', 'w', 'white.pgn', PGN)
    await saveReduceState(kv, 'w', state(hashText(PGN)))
    await saveFile(kv, 'reduce', 'b', 'black.pgn', PGN)
    await clearSlot(kv, 'reduce', 'w')
    expect(await readMeta(kv, 'reduce', 'w')).toBeNull()
    expect(await readText(kv, 'reduce', 'w')).toBeNull()
    expect(await readReduceState(kv, 'w')).toBeNull()
    expect((await readMeta(kv, 'reduce', 'b'))?.fileName).toBe('black.pgn')
  })

  it('starts a review over for a new file, but not for the same file again', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'reduce', 'w', 'a.pgn', PGN)
    await saveReduceState(kv, 'w', state(hashText(PGN)))
    await saveFile(kv, 'reduce', 'w', 'a-again.pgn', PGN)
    expect(await readReduceState(kv, 'w')).not.toBeNull()
    await saveFile(kv, 'reduce', 'w', 'b.pgn', '1. c4 *')
    expect(await readReduceState(kv, 'w')).toBeNull()
  })

  it('keeps practice progress for a new file, and forgets its chapter choice', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'practice', 'b', 'a.pgn', PGN)
    await saveSettings(kv, 'b', { maxMove: 8, chapters: [1], showNew: false })
    await saveProgress(
      kv,
      'b',
      { k: { stage: 2, due: 5, right: 2, wrong: 0, last: 1 } },
      { savedAt: 1, lines: [[5, 0]] },
    )
    await saveFile(kv, 'practice', 'b', 'b.pgn', '1. c4 *')
    expect(await readSettings(kv, 'b')).toEqual({ maxMove: 8, chapters: null, showNew: false })
    expect(Object.keys(await readProgress(kv, 'b'))).toEqual(['k'])
    expect((await readSlotInfo(kv, 'practice', 'b'))?.practice).toBeNull()
  })

  it('remembers playback speed and board sounds independently for each side', async () => {
    const kv = memoryKV()
    const settings = await readSettings(kv, 'w')
    await saveSettings(kv, 'w', { ...settings, playbackSpeed: 1.5, soundSet: 'soft', sound: false })
    expect(await readSettings(kv, 'w')).toMatchObject({ playbackSpeed: 1.5, soundSet: 'soft', sound: false })
    expect(await readSettings(kv, 'b')).toEqual(settings)
  })

  it('keeps review options with the repertoire, even when replacing its PGN', async () => {
    const kv = memoryKV()
    const a = { color: 'w', id: '0000000000000001' } as const
    const b = { color: 'w', id: '0000000000000002' } as const
    await saveFile(kv, 'practice', a, 'White.pgn', '1.e4 *')
    const options = { replayScope: 'last', pauseOnChange: false, comparePositions: false } as const
    await saveSettings(kv, a, { ...(await readSettings(kv, a)), ...options })
    await saveFile(kv, 'practice', a, 'White.pgn', '1.e4 e5 *')
    expect(await readSettings(kv, a)).toMatchObject(options)
    expect(await readSettings(kv, b)).toEqual({ maxMove: null, chapters: null, showNew: true })
  })

  it('accepts both generations of practice counts and skips damaged caches without rewriting them', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'practice', 'w', 'a.pgn', PGN)
    const key = slotKey('practice', 'w', 'summary')
    for (const summary of [{ savedAt: 1, lines: [[42, 0], [0, 1]] }, { savedAt: 1, moves: [null, 42] }]) {
      await kv.put({ [key]: summary })
      expect((await listSlots(kv, 'practice'))[0].practice).toEqual(summary)
    }
    for (const summary of [{}, { moves: null }, { lines: [null] }, 'oops']) {
      await kv.put({ [key]: summary })
      expect((await listSlots(kv, 'practice'))[0].practice).toBeNull()
      expect(await kv.get(key)).toEqual(summary)
    }
  })

  it('keeps an unnamed repertoire and its Reduce link accessible without repairing the stored metadata', async () => {
    const kv = memoryKV()
    const slot = newSlot('w')
    const meta = { hash: hashText(PGN), reducedFrom: '0000000000000001' }
    const key = slotKey('practice', slot, 'meta')
    await kv.put({ [key]: meta, [slotKey('practice', slot, 'text')]: PGN })
    await saveFile(kv, 'practice', 'b', 'normal.pgn', '1.d4 *')
    const rows = await listSlots(kv, 'practice')
    expect(rows.map((row) => row.meta.fileName)).toEqual(['normal.pgn', 'Untitled repertoire'])
    expect(rows[1]).toMatchObject({ slot, meta })
    expect(await kv.get(key)).toEqual(meta)
    expect(await readText(kv, 'practice', slot)).toBe(PGN)
  })

  it('only reports a review summary that belongs to the stored file', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'reduce', 'w', 'a.pgn', PGN)
    // The writer refuses a review of another file; older versions could leave one behind.
    await expect(saveReduceState(kv, 'w', state('stale'))).rejects.toThrow('replaced in another tab')
    await kv.put({ [slotKey('reduce', 'w', 'state')]: state('stale') })
    expect((await readSlotInfo(kv, 'reduce', 'w'))?.review).toBeNull()
    await saveReduceState(kv, 'w', state(hashText(PGN)))
    expect((await readSlotInfo(kv, 'reduce', 'w'))?.review?.reviewed).toBe(2)
    const damaged = { ...state(hashText(PGN)), summary: {} }
    await kv.put({ [slotKey('reduce', 'w', 'state')]: damaged })
    expect((await readSlotInfo(kv, 'reduce', 'w'))?.review).toBeNull()
    expect(await readReduceState(kv, 'w')).toEqual(damaged)
  })
})

describe('practice defaults', () => {
  const custom: PracticeSettings = {
    maxMove: 6,
    chapters: null,
    showNew: false,
    newMoveStart: 'watch',
    replayScope: 'play',
    revealMove: 'manual',
    retryGap: 0,
    shownGap: 7,
    reviewPace: 'frequent',
    compareSquares: 2,
    advanceDelay: 1000,
    pauseMs: 700,
    coordinates: false,
    volume: 35,
  }

  it('never copies a chapter filter into defaults or lists defaults as a repertoire', async () => {
    const kv = memoryKV()
    expect(await readPracticeDefaults(kv)).toEqual(DEFAULT_PRACTICE)
    await savePracticeDefaults(kv, { ...custom, chapters: [1] })
    expect(await kv.get(PRACTICE_DEFAULTS_KEY)).toEqual(custom)
    expect(await listSlots(kv, 'practice')).toEqual([])
    await kv.put({ [PRACTICE_DEFAULTS_KEY]: { chapters: [], volume: 40 } })
    expect(await readPracticeDefaults(kv)).toEqual({ ...DEFAULT_PRACTICE, volume: 40 })
  })

  it('copies defaults once per import, including practice copies from Reduce', async () => {
    const kv = memoryKV()
    const a = newSlot('w')
    const b = newSlot('w')
    const c = newSlot('b')
    await savePracticeDefaults(kv, custom)
    await saveFile(kv, 'practice', a, 'First', PGN)
    await saveFile(kv, 'practice', b, 'Second', PGN)
    const local = { ...custom, chapters: [0], volume: 80 }
    await saveSettings(kv, a, local)
    expect(await readPracticeDefaults(kv)).toEqual(custom)
    const updated = { ...custom, maxMove: 12, showNew: true }
    await savePracticeDefaults(kv, updated)
    await saveFile(kv, 'practice', c, 'Reduced', PGN, newSlot('b').id)
    expect(await readSettings(kv, a)).toEqual(local)
    expect(await readSettings(kv, b)).toEqual(custom)
    expect(await readSettings(kv, c)).toEqual(updated)
  })

  it('retains local settings on replacement and resets chapters only when the content changes', async () => {
    const kv = memoryKV()
    const slot = newSlot('b')
    const local = { ...custom, chapters: [0] }
    await saveFile(kv, 'practice', slot, 'Original', PGN)
    await saveSettings(kv, slot, local)
    await savePracticeDefaults(kv, { ...DEFAULT_PRACTICE, sound: false })
    await saveFile(kv, 'practice', slot, 'Renamed', PGN)
    expect(await readSettings(kv, slot)).toEqual(local)
    await saveFile(kv, 'practice', slot, 'Updated', '1. e4 c6 *')
    expect(await readSettings(kv, slot)).toEqual(custom)
  })

  it('fills missing legacy fields from the original settings, even after setting personal defaults', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'practice', 'w', 'Legacy', PGN)
    await kv.put({ [slotKey('practice', 'w', 'settings')]: { maxMove: 8 } })
    await savePracticeDefaults(kv, custom)
    const original = { maxMove: 8, chapters: null, showNew: true }
    expect(await readSettings(kv, 'w')).toEqual(original)
    await saveFile(kv, 'practice', 'w', 'New edition', '1. d4 *')
    expect(await readSettings(kv, 'w')).toEqual(original)
  })

  it('restores personal defaults separately from the settings of a backed-up repertoire', async () => {
    const from = memoryKV()
    const slot = newSlot('w')
    await savePracticeDefaults(from, { ...custom, chapters: [0] })
    await saveFile(from, 'practice', slot, 'Daily', PGN)
    const local = { ...custom, chapters: [0], retryGap: 5, sound: false }
    await saveSettings(from, slot, local)
    const backup = parseBackup(JSON.stringify(await makeBackup(from, null)))
    expect(describeBackup(backup)).toEqual(['Study, White: Daily'])

    const to = memoryKV(true)
    await restoreBackup(to, null, backup)
    expect(await readSettings(to, slot)).toEqual(local)
    expect(await readPracticeDefaults(to)).toEqual(custom)
    await saveFile(to, 'practice', 'b', 'Next import', PGN)
    expect(await readSettings(to, 'b')).toEqual(custom)
  })

  it.each([1, 2])('clears personal defaults when restoring a v%i backup without them', async (version) => {
    const from = memoryKV()
    const slot = version === 1 ? 'w' : newSlot('w')
    await saveFile(from, 'practice', slot, 'Old book', PGN)
    const legacy = { maxMove: 8, chapters: [0], showNew: false }
    await saveSettings(from, slot, legacy)
    const backup = parseBackup(JSON.stringify({ ...(await makeBackup(from, null)), version }))
    const to = memoryKV(true)
    await savePracticeDefaults(to, custom)
    await restoreBackup(to, null, backup)
    expect(await readSettings(to, slot)).toEqual(legacy)
    expect(await readPracticeDefaults(to)).toEqual(DEFAULT_PRACTICE)
    await saveFile(to, 'practice', 'b', 'Next import', PGN)
    expect(await readSettings(to, 'b')).toEqual(DEFAULT_PRACTICE)
  })
})

describe('moving data from older versions', () => {
  const legacy = (color: 'w' | 'b', text = PGN) =>
    fakeLocalStorage({
      [LEGACY_TEXT_KEY]: text,
      [LEGACY_STATE_KEY]: JSON.stringify({ ...state(hashText(text)), fileName: 'slav.pgn', color }),
    })

  it('moves the saved review into the slot of its side, then removes the old copy', async () => {
    const kv = memoryKV(true)
    const put = vi.spyOn(kv, 'put')
    const ls = legacy('w')
    expect(await migrateLegacy(kv, ls)).toBe('w')
    const moved = (['meta', 'text', 'state'] as const).map((part) => slotKey('reduce', 'w', part))
    expect(put).toHaveBeenCalledWith(expect.any(Object), {
      durability: 'strict',
      match: Object.fromEntries(moved.map((key) => [key, undefined])),
    })
    expect(await readText(kv, 'reduce', 'w')).toBe(PGN)
    expect((await readMeta(kv, 'reduce', 'w'))?.fileName).toBe('slav.pgn')
    const s = await readReduceState(kv, 'w')
    expect(s).toMatchObject({ disabled: [4], reviewed: [0, 1], currentId: 1, order: 'depth', format: 2 })
    expect(s).not.toHaveProperty('color')
    expect(ls.map.size).toBe(0)
    expect(await readMeta(kv, 'reduce', 'b')).toBeNull()
  })

  it('uses the Black slot for a Black review', async () => {
    const kv = memoryKV(true)
    expect(await migrateLegacy(kv, legacy('b'))).toBe('b')
    expect(await readMeta(kv, 'reduce', 'w')).toBeNull()
    expect((await readMeta(kv, 'reduce', 'b'))?.fileName).toBe('slav.pgn')
  })

  it('retains old node IDs when the save predates the review order and position format', async () => {
    const kv = memoryKV(true)
    const review = state(hashText(PGN), { format: undefined, order: undefined })
    const ls = fakeLocalStorage({
      [LEGACY_TEXT_KEY]: PGN,
      [LEGACY_STATE_KEY]: JSON.stringify({ ...review, fileName: 'Old.pgn', color: 'w' }),
    })
    expect(await migrateLegacy(kv, ls)).toBe('w')
    expect(await readReduceState(kv, 'w')).toEqual(review)
    expect(ls.map.size).toBe(0)
  })

  it('never accepts a display fallback as verified metadata during migration', async () => {
    const kv = memoryKV(true)
    const ls = legacy('w')
    const meta = { hash: hashText(PGN), size: PGN.length, savedAt: 1000 }
    const key = slotKey('reduce', 'w', 'meta')
    await kv.put({ [key]: meta })
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map.size).toBe(2)
    expect(await kv.get(key)).toEqual(meta)
  })

  it('keeps both copies if an existing review has the right file hash but missing edits', async () => {
    const kv = memoryKV(true)
    await saveFile(kv, 'reduce', 'w', 'Saved.pgn', PGN)
    const incomplete = { ...state(hashText(PGN)), savedAt: 2000, disabled: undefined }
    await kv.put({ [slotKey('reduce', 'w', 'state')]: incomplete })
    const ls = legacy('w')
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map.size).toBe(2)
    expect(await readReduceState(kv, 'w')).toEqual(incomplete)
  })

  it('leaves the old data alone when it does not belong together or the slot holds another file', async () => {
    const kv = memoryKV(true)
    const mismatched = fakeLocalStorage({
      [LEGACY_TEXT_KEY]: PGN,
      [LEGACY_STATE_KEY]: JSON.stringify({ ...state('other'), fileName: 'x.pgn', color: 'w' }),
    })
    expect(await migrateLegacy(kv, mismatched)).toBeNull()
    expect(mismatched.map.size).toBe(2)

    await saveFile(kv, 'reduce', 'w', 'mine.pgn', '1. c4 *')
    const ls = legacy('w')
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map.size).toBe(2)
    expect((await readMeta(kv, 'reduce', 'w'))?.fileName).toBe('mine.pgn')

    const broken = fakeLocalStorage({ [LEGACY_TEXT_KEY]: PGN, [LEGACY_STATE_KEY]: '{not json' })
    expect(await migrateLegacy(kv, broken)).toBeNull()
    expect(broken.map.size).toBe(2)
  })

  it('finishes an earlier move that stopped before removing the old copy', async () => {
    const kv = memoryKV(true)
    await saveFile(kv, 'reduce', 'w', 'slav.pgn', PGN)
    await saveReduceState(kv, 'w', state(hashText(PGN), { reviewed: [0, 1, 2], savedAt: 2000 }))
    const ls = legacy('w')
    expect(await migrateLegacy(kv, ls)).toBe('w')
    expect((await readReduceState(kv, 'w'))?.reviewed).toEqual([0, 1, 2]) // the newer review is kept
    expect(ls.map.size).toBe(0)
  })

  it('leaves legacy originals available for the next durable startup after a temporary session', async () => {
    const ls = legacy('w')
    const original = new Map(ls.map)
    expect(await migrateLegacy(memoryKV(false), ls)).toBeNull()
    expect(ls.map).toEqual(original)
    const durable = memoryKV(true)
    expect(await migrateLegacy(durable, ls)).toBe('w')
    expect(await readReduceState(durable, 'w')).toEqual(state(hashText(PGN)))
    expect(ls.map.size).toBe(0)
  })

  it.each(['meta', 'text', 'state'] as const)('preserves the originals if %s fails verification', async (part) => {
    const ls = legacy('b')
    const original = new Map(ls.map)
    const kv = memoryKV(true)
    const put = kv.put
    kv.put = async (entries) => {
      // Model an incomplete write. The damaged review still has a matching PGN hash.
      await put({
        ...entries,
        [slotKey('reduce', 'b', part)]: part === 'state' ? state(hashText(PGN), { disabled: [] }) : undefined,
      })
    }
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map).toEqual(original)
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map).toEqual(original)
  })

  it('does not delete a different original saved while the migration ran', async () => {
    const ls = legacy('w')
    const newer = legacy('b', '1.d4 Nf6 *')
    const kv = memoryKV(true)
    const put = kv.put
    kv.put = async (entries) => {
      await put(entries)
      for (const [key, value] of newer.map) ls.map.set(key, value)
    }
    expect(await migrateLegacy(kv, ls)).toBeNull()
    expect(ls.map).toEqual(newer.map)
  })

  it('keeps the originals if the durable write fails', async () => {
    const ls = legacy('w')
    const original = new Map(ls.map)
    const kv = memoryKV(true)
    kv.put = async () => {
      throw new Error('Quota exceeded')
    }
    await expect(migrateLegacy(kv, ls)).rejects.toThrow('Quota exceeded')
    expect(ls.map).toEqual(original)
  })

  it('does nothing when there is nothing to move', async () => {
    expect(await migrateLegacy(memoryKV(true), fakeLocalStorage({}))).toBeNull()
    expect(await migrateLegacy(memoryKV(true), null)).toBeNull()
  })
})

describe('which side a file is for', () => {
  it('reads the Orientation tag', () => {
    expect(guessSide(parsePgn('[Orientation "black"]\n\n1. e4 c6 *'))).toEqual({ color: 'b', how: 'tag' })
  })

  it('goes by which side has the choices when it is clear', () => {
    const black = '1. e4 (1. d4 d5) (1. c4 c6) (1. Nf3 d5) 1... c6 2. d4 (2. Nc3 d5) (2. Nf3 d5) (2. c4 d5) 2... d5 *'
    expect(guessSide(parsePgn(black))).toEqual({ color: 'b', how: 'choices' })
    expect(guessSide(parsePgn('1. e4 e5 (1... c5) 2. Nf3 *'))).toBeNull()
  })
})

describe('backup', () => {
  function prefs(items: Record<string, string> = {}) {
    const map = new Map(Object.entries(items))
    return {
      map,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size
      },
    }
  }

  it('restores and re-exports a pre-rename backup with the original IDs and preferences', async () => {
    const original = {
      app: 'OpenUp',
      kind: 'backup',
      version: 2,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: {
        'practice/white/0123456789abcdef/meta': { fileName: 'White.pgn', hash: hashText(PGN), size: PGN.length, savedAt: 1 },
        'practice/white/0123456789abcdef/text': PGN,
        'practice/white/0123456789abcdef/settings': { maxMove: 6, showNew: false },
        'practice/white/0123456789abcdef/progress': { k: { stage: 3, due: 9, right: 3, wrong: 1, last: 2 } },
      },
      prefs: { 'openup.prefs.v1': '{"order":"line"}', 'openup.engine.v1': '{"enabled":false}' },
    }
    const kv = memoryKV(true)
    const p = prefs()
    await restoreBackup(kv, p, parseBackup(JSON.stringify(original)))
    const slot = { color: 'w', id: '0123456789abcdef' } as const
    expect(await readText(kv, 'practice', slot)).toBe(PGN)
    expect(await readSettings(kv, slot)).toMatchObject({ maxMove: 6, showNew: false })
    expect((await readProgress(kv, slot)).k.stage).toBe(3)
    // The same data and IDs; new exports name the app OpenMoves.
    expect(await makeBackup(kv, p, new Date(original.exportedAt))).toEqual({ ...original, app: 'OpenMoves', version: 3 })
  })

  it('takes every file, progress and preference to another browser', async () => {
    const from = memoryKV()
    await saveFile(from, 'reduce', 'w', 'white.pgn', PGN)
    await saveReduceState(from, 'w', state(hashText(PGN)))
    await saveFile(from, 'practice', 'b', 'black.pgn', '1. e4 c6 *')
    await saveProgress(
      from,
      'b',
      { k: { stage: 3, due: 9, right: 3, wrong: 1, last: 2 } },
      { savedAt: 2, lines: [[9, 0]] },
    )
    const backup = await makeBackup(from, prefs({ 'openup.prefs.v1': '{"order":"line"}', unrelated: 'x' }), new Date(0))
    const text = JSON.stringify(backup)

    const to = memoryKV(true)
    await saveFile(to, 'reduce', 'b', 'old.pgn', '1. d4 *') // replaced, not merged
    const p = prefs()
    const parsed = parseBackup(text)
    expect(describeBackup(parsed)).toEqual(['Reduce, White: white', 'Study, Black: black'])
    await restoreBackup(to, p, parsed)

    expect(await readText(to, 'reduce', 'w')).toBe(PGN)
    expect((await readReduceState(to, 'w'))?.disabled).toEqual([4])
    expect((await readProgress(to, 'b')).k.stage).toBe(3)
    expect(await readMeta(to, 'reduce', 'b')).toBeNull()
    expect(p.map.get('openup.prefs.v1')).toBe('{"order":"line"}')
    expect(p.map.has('unrelated')).toBe(false)
  })

  it('round-trips a mixed library and still restores backups with only the old keys', async () => {
    const kv = memoryKV()
    await saveFile(kv, 'practice', 'w', 'Old book', PGN)
    const old = parseBackup(JSON.stringify({ ...(await makeBackup(kv, null)), version: 1 }))
    const a = newSlot('w')
    const b = newSlot('w')
    await saveFile(kv, 'practice', a, 'New book', PGN, b.id)
    await saveSettings(kv, a, { maxMove: 3, showNew: false, chapters: [2] })
    await saveFile(kv, 'reduce', b, 'Untrimmed', PGN)
    await saveReduceState(kv, b, state(hashText(PGN)))
    const backup = parseBackup(JSON.stringify(await makeBackup(kv, null)))
    expect(backup.version).toBe(3)
    expect(describeBackup(backup).sort()).toEqual([
      'Reduce, White: Untrimmed',
      'Study, White: New book',
      'Study, White: Old book',
    ])
    const to = memoryKV(true)
    await restoreBackup(to, null, backup)
    expect(await listSlots(to, 'practice')).toHaveLength(2)
    expect((await readMeta(to, 'practice', a))?.reducedFrom).toBe(b.id)
    expect((await readSettings(to, a)).chapters).toEqual([2])
    expect((await readReduceState(to, b))?.disabled).toEqual([4])
    await restoreBackup(to, null, old)
    expect(await listSlots(to, 'practice')).toHaveLength(1)
    expect(await readText(to, 'practice', 'w')).toBe(PGN)
    expect(await readMeta(to, 'practice', a)).toBeNull()
    expect(await listSlots(to, 'reduce')).toHaveLength(0)
  })

  it('allows export from temporary storage but refuses restore before replacing files or preferences', async () => {
    const temporary = memoryKV(false)
    const p = prefs({ 'openup.engine.v1': '{"enabled":false}' })
    await saveFile(temporary, 'practice', 'b', 'Temporary.pgn', PGN)
    const original = await makeBackup(temporary, p, new Date(0))
    expect(describeBackup(original)).toEqual(['Study, Black: Temporary'])
    const durable = memoryKV(true)
    await saveFile(durable, 'reduce', 'w', 'Saved.pgn', '1.d4 *')
    const incoming = await makeBackup(durable, prefs())
    await expect(restoreBackup(temporary, p, incoming)).rejects.toThrow('Restore requires browser storage')
    expect(await makeBackup(temporary, p, new Date(0))).toEqual(original)
    await restoreBackup(durable, null, original)
    expect(await readText(durable, 'practice', 'b')).toBe(PGN)
  })

  it('refuses files that are not backups', () => {
    expect(() => parseBackup('not json')).toThrow(/not an OpenMoves backup/)
    expect(() => parseBackup('{"app":"Other"}')).toThrow(/not an OpenMoves backup/)
    expect(() => parseBackup('{"app":"OpenUp","kind":"backup","version":99,"data":{}}')).toThrow(
      /newer version of OpenMoves/,
    )
  })
})
