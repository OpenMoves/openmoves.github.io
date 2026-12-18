import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commitReduction, movedToStudy, openPracticeReduction, openReduce, reductionState } from '../src/pages/actions'
import { setMove } from '../src/repertoire'
import * as router from '../src/router'
import { makeBackup } from '../src/storage/backup'
import { newSlot, type Slot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'

const position = { filter: 'all', order: 'depth', currentId: null, atEnd: false } as const

async function open(slot: Slot, load = openReduce) {
  const result = await load(slot)
  if (!result || 'error' in result) throw new Error('Not opened')
  return result.doc
}

describe('adding a repertoire from Reduce to Study', () => {
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV())
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('moves it, so its file and name are stored once, and its old address still finds it', async () => {
    const kv = slots.store()
    const source = newSlot('b')
    await slots.saveFile(kv, 'reduce', source, 'Black.pgn', '[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 12"]\n12...Kd7 (12...Ke7) *')
    expect((await slots.listSlots(kv, 'reduce'))[0].unsaved).toBe(true)
    const doc = await open(source)
    setMove(doc.rep, doc.rep.nodes.find((n) => n.san === 'Ke7')!, false)
    await commitReduction(doc, reductionState(doc, position))
    expect(await slots.listSlots(kv, 'reduce')).toEqual([])
    const [{ slot, meta, unsaved, review }] = await slots.listSlots(kv, 'practice')
    expect({ name: meta.fileName, unsaved, lines: review?.lines }).toEqual({ name: 'Black.pgn', unsaved: false, lines: 1 })
    expect(router.navigate).toHaveBeenLastCalledWith({ page: 'practice', ...slot })
    expect(await movedToStudy(source)).toEqual(slot)
    expect(await movedToStudy(newSlot('b'))).toBeUndefined()
    // Saving again updates that one.
    const again = await open(slot, openPracticeReduction)
    setMove(again.rep, again.rep.nodes.find((n) => n.san === 'Ke7')!, true)
    await commitReduction(again, reductionState(again, position))
    expect((await slots.listSlots(kv, 'practice')).map((i) => [i.slot, i.review?.lines])).toEqual([[slot, 2]])
  })

  it.each([
    ['', /playable move for Black/],
    ['1.e4 *', /playable move for Black/],
    ['1.e4 -- 2.Nf3 *', /playable move for Black/],
    ['1.e4 e5 2.Qz9 *', /Qz9/],
    ['1.e4 e5 *\n[Variant "Atomic"]\n1.e4 *', /Atomic/],
  ] as const)('keeps everything as it was for unusable output %s', async (text, reason) => {
    const source = newSlot('b')
    await slots.saveFile(slots.store(), 'reduce', source, 'Opening.pgn', '1.e4 e5 *')
    const doc = await open(source)
    const before = (await makeBackup(slots.store(), null)).data
    await expect(commitReduction(doc, reductionState(doc, position), text)).rejects.toThrow(reason)
    expect((await makeBackup(slots.store(), null)).data).toEqual(before)
    expect(router.navigate).not.toHaveBeenCalled()
  })
})
