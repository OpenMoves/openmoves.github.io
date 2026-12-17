// Repertoire writers against another tab that saved first: they merge or refuse, never write
// over newer data. The same scenarios run in real IndexedDB in tests/race.html. Synthetic data.

import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { hashText } from '../src/doc'
import { additionsDroppedBy, applyAddition, planAddition } from '../src/practice/addResponse'
import { createGameChecker, recheckDeviations, type SavedLine } from '../src/practice/gameCheck'
import type { DeviationScan } from '../src/practice/opponentDeviations'
import { positionKey } from '../src/repertoire'
import { guardStorage } from '../src/storage/generation'
import { memoryKV, StaleDataError, type KV } from '../src/storage/kv'
import { GENERATION_KEY } from '../src/storage/registry'
import { DEFAULT_PRACTICE, mergeChapters, mergeIds, readText, saveFile, saveSettings } from '../src/storage/slots'
import { guardStorage as releasedGuard } from './released/generation'
import {
  announcesEdits, failsWhole, keepsLosing, OTHER, P, rep, runScenario, scenarios, SICILIAN, STUDY, type Stores,
} from './staleWriters'

let run = 0
function memoryStores(): Stores {
  const raw = memoryKV(true)
  return { open: async () => raw, channel: 'openmoves-stale-test-' + run++ }
}

describe('two tabs saving the same repertoire, in both orders', () => {
  for (const scenario of scenarios) {
    for (const order of ['a-first', 'b-first'] as const) {
      it(`${scenario.name} (${order === 'a-first' ? 'A' : 'B'} saves first)`, async () => {
        expect(await runScenario(scenario, order, memoryStores())).toEqual([])
      })
    }
  }
})

describe('failures', () => {
  it('gives up after repeated conflicts without changing anything', async () => {
    expect(await keepsLosing(memoryStores())).toEqual([])
  })

  it('writes nothing, not even the revision, when the write itself fails', async () => {
    expect(await failsWhole(memoryStores())).toEqual([])
  })
})

describe('tabs of the released version', () => {
  it('are told to reload after a repertoire change, while tabs of this version are not', async () => {
    expect(await announcesEdits(memoryStores(), (ms) => new Promise((r) => setTimeout(r, ms)))).toEqual([])
  })

  it('accept a revised generation when they open, and stop at the next change', async () => {
    const raw = memoryKV(true)
    const current = await guardStorage(raw, { listen: false })
    await saveFile(current.kv, 'practice', P, 'Mine.pgn', STUDY)
    const stored = await raw.get<string>(GENERATION_KEY)
    expect(stored).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}$/)
    const old = await releasedGuard(raw, { listen: false })
    // It adopts the whole value and can save, like before any of this.
    await old.kv.put({ x: 1 })
    expect(await old.check()).toBe(true)
    await saveSettings(current.kv, P, { ...DEFAULT_PRACTICE, sound: false })
    await expect(old.kv.put({ x: 2 })).rejects.toBeInstanceOf(StaleDataError)
    expect(old.stale()?.reason).toBe('changed')
    expect(await raw.get('x')).toBe(1)
    current.close()
    old.close()
  })

  it('leave preferences alone, but are fenced by any change of saved data: progress, defaults, games', async () => {
    const raw = memoryKV(true)
    const current = await guardStorage(raw, { listen: false })
    await saveFile(current.kv, 'practice', P, 'Mine.pgn', STUDY)
    const generation = await raw.get(GENERATION_KEY)
    const old = await releasedGuard(raw, { listen: false })
    // A preference (localStorage, in the same transaction) changes nothing for them.
    await current.kv.put({}, { local: () => {} })
    expect(await raw.get(GENERATION_KEY)).toBe(generation)
    expect(await old.check()).toBe(true)
    for (const key of ['practice/white/a1b2c3d4e5f60708/progress', 'practice/defaults', 'game-history/v1/lichess/someone/w']) {
      const before = await raw.get(GENERATION_KEY)
      const released = await releasedGuard(raw, { listen: false })
      await current.kv.put({ [key]: {} })
      expect(await raw.get(GENERATION_KEY)).not.toBe(before)
      expect(String(await raw.get(GENERATION_KEY)).split('.')[0]).toBe(String(generation).split('.')[0])
      expect(await released.check()).toBe(false)
      await expect(released.kv.put({ [key]: { stale: true } })).rejects.toBeInstanceOf(StaleDataError)
      released.close()
    }
    expect(await current.check()).toBe(true)
    current.close()
    old.close()
  })

  it('a generation and revision from this version still count as the same generation here', async () => {
    const raw = memoryKV(true)
    await raw.put({ [GENERATION_KEY]: '0011223344556677.8899aabbccddeeff' })
    const guard = await guardStorage(raw, { listen: false })
    await guard.kv.put({ x: 1 })
    await raw.put({ [GENERATION_KEY]: '0011223344556677.0000000000000001' })
    expect(await guard.check()).toBe(true)
    await guard.kv.put({ x: 2 })
    await raw.put({ [GENERATION_KEY]: 'ffeeddccbbaa9988' })
    expect(await guard.check()).toBe(false)
    await expect(guard.kv.put({ x: 3 })).rejects.toBeInstanceOf(StaleDataError)
    expect(await raw.get('x')).toBe(2)
    guard.close()
  })
})

describe('merging', () => {
  it('applies only this page’s additions and removals to the stored list', () => {
    expect(mergeIds([1, 2], [2, 3], [1, 2, 5])).toEqual([2, 3, 5])
    expect(mergeIds([1, 2], [1, 2], [7])).toEqual([7])
    expect(mergeIds([], [4], [])).toEqual([4])
  })

  it('merges chapter selections, keeping "all chapters" as a choice', () => {
    expect(mergeChapters([0, 1], [0, 1, 2], [0, 1, 3], 4)).toEqual([0, 1, 2, 3])
    expect(mergeChapters([0, 1], null, [0], 3)).toBeNull()
    // All chapters, then one removed here: the stored "all" loses just that one.
    expect(mergeChapters(null, [0, 2], null, 3)).toEqual([0, 2])
    expect(mergeChapters([0], [0, 1], null, 2)).toBeNull()
    // Nothing changed elsewhere: this page's list as it is.
    expect(mergeChapters([0, 1], [1], [0, 1], 2)).toEqual([1])
  })

  it('writes nothing when this page changed nothing, and keeps newer stored fields', async () => {
    const raw = memoryKV(true)
    const guard = await guardStorage(raw, { listen: false })
    await saveFile(guard.kv, 'practice', P, 'Mine.pgn', STUDY)
    const base = { ...DEFAULT_PRACTICE, chapters: null, volume: 0.5 }
    await saveSettings(guard.kv, P, base)
    await saveSettings(guard.kv, P, { ...base, volume: 0.9, sound: false })
    const writes: unknown[] = []
    const counting: KV = { ...guard.kv, get: (k) => guard.kv.get(k), put: async (e, o) => { writes.push(e); return guard.kv.put(e, o) } }
    const from = { base, hash: hashText(STUDY), chapters: 3 }
    expect(await saveSettings(counting, P, { ...base }, from)).toMatchObject({ volume: 0.9, sound: false })
    expect(writes).toEqual([])
    guard.close()
  })
})

describe('updating a practice copy from Reduce', () => {
  it('names responses added in Review that the update would remove', async () => {
    const raw = memoryKV(true)
    const guard = await guardStorage(raw, { listen: false })
    await saveFile(guard.kv, 'practice', P, 'Mine.pgn', STUDY)
    const planned = await planAddition(guard.kv, P, SICILIAN)
    if (planned.kind !== 'plan') throw new Error(planned.kind)
    await applyAddition(guard.kv, planned.plan)
    const copy = (await readText(guard.kv, 'practice', P))!
    expect(await additionsDroppedBy(copy, STUDY)).toEqual([planned.plan.title])
    // A source that has it (for example an export of the copy) keeps it.
    expect(await additionsDroppedBy(copy, copy)).toEqual([])
    expect(await additionsDroppedBy(STUDY, OTHER)).toEqual([])
    guard.close()
  })
})

describe('comparing downloaded games again', () => {
  it('finds no deviation where a response was added, from the moves kept with each game', async () => {
    const pgn = '[White "me"]\n[Black "them"]\n\n1. e4 c5 2. Nf3 a6 3. c3 Nf6 *\n'
    const before = await createGameChecker(rep(STUDY), 'w', false, true)(pgn)
    expect(episodes(before[0].deviation)).toBe(1)
    const raw = memoryKV(true)
    const guard = await guardStorage(raw, { listen: false })
    await saveFile(guard.kv, 'practice', P, 'Mine.pgn', STUDY)
    const planned = await planAddition(guard.kv, P, SICILIAN)
    if (planned.kind !== 'plan') throw new Error(planned.kind)
    await applyAddition(guard.kv, planned.plan)
    const updated = rep((await readText(guard.kv, 'practice', P))!)
    // Rows from a game search keep their line; rows without one can't be compared again.
    const rows = [{ ...before[0], line: lineOf(['e4', 'c5', 'Nf3', 'a6', 'c3', 'Nf6']) }]
    const again = recheckDeviations(rows, updated, 'w')!
    expect(episodes(again[0].deviation)).toBe(0)
    expect(again[0]).toMatchObject({ number: before[0].number, white: 'me', black: 'them' })
    expect(recheckDeviations([before[0]], updated, 'w')).toBeNull()
    guard.close()
  })
})

const episodes = (scan: DeviationScan | undefined) => (scan && 'episodes' in scan ? scan.episodes.length : 0)

function lineOf(sans: string[]): SavedLine {
  // What a game search keeps: position keys and each move's squares and SAN.
  const chess = new Chess()
  const positions = [positionKey(chess.fen())]
  const moves: string[] = []
  for (const san of sans) {
    const move = chess.move(san)
    moves.push(move.from + move.to + move.san)
    positions.push(positionKey(chess.fen()))
  }
  return { white: 'me', black: 'them', moveNo: 1, positions, moves }
}
