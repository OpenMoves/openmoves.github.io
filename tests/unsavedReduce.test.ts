// One saved repertoire for Reduce and Study: what "(Unsaved)" means, Reset, Duplicate, and joining
// the pairs that earlier versions saved twice. Synthetic data only.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { exportPgn } from '../src/export'
import { commitReduction, duplicateReduce, openPracticeReduction, openReduce, openStudyPosition, reductionState, resetToStudy, saveStudyPosition } from '../src/pages/actions'
import { mergeStudyCopies } from '../src/pages/mergeCopies'
import { applyAddition, planAddition } from '../src/practice/addResponse'
import { setDepth, setMove, switchesDiffer, totals, type Repertoire } from '../src/repertoire'
import { newSlot, slotKey, type Slot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'
import { moveByBackup, off, openDoc, position, useMemoryStore } from './reduceDocs'

const PGN = '1.e4 (1.d4 d5 2.c4) e5 (1...c5 2.Nf3 d6 {Keep this note}) 2.Nf3 Nc6 *'
const source = newSlot('w')

useMemoryStore()
beforeEach(() => {
  vi.spyOn(dialogs, 'confirm').mockResolvedValue(true)
})

const open = (slot: Slot, tool: slots.Tool = 'practice') => openDoc(slot, tool === 'reduce' ? openReduce : openPracticeReduction)

/** Switches moves and lets Reduce autosave them, without saving to Study. */
async function change(slot: Slot, san: string, on: boolean, tool: slots.Tool = 'practice') {
  const doc = await open(slot, tool)
  setMove(doc.rep, doc.rep.nodes.find((n) => n.san === san)!, on)
  const state = reductionState(doc, position)
  await slots.saveReduceState(slots.store(), slot, state, undefined, doc.study?.hash)
  return { doc, state }
}

const study = () => slots.listSlots(slots.store(), 'practice')
const reduce = () => slots.listSlots(slots.store(), 'reduce')

/** Whether the card says "(Unsaved)". The page must agree. */
async function unsaved(slot: Slot) {
  const info = (await study()).find((i) => i.slot.id === slot.id)!
  const doc = await open(slot)
  expect(switchesDiffer(doc.rep, doc.study!.off)).toBe(info.unsaved)
  return info.unsaved
}

async function added(name = 'Mine.pgn') {
  await slots.saveFile(slots.store(), 'reduce', source, name, PGN)
  const { doc, state } = await change(source, 'd4', false, 'reduce')
  await commitReduction(doc, state)
  return (await study())[0].slot
}

async function respond(slot: Slot, doc: { rep: Repertoire }) {
  const before = doc.rep.nodes.find((n) => n.san === 'e4')!.pos.key
  const plan = await planAddition(slots.store(), slot, { before, deviation: 'e6', response: 'd4' })
  if (plan.kind !== 'plan') throw new Error(plan.message)
  await applyAddition(slots.store(), plan.plan)
}

describe('one position reduced in Study', () => {
  /** Switches a move at the position after 1.e4 and saves it, as Learn does. */
  async function reduceHere(slot: Slot, san: string, on: boolean) {
    const key = (await open(slot)).rep.nodes.find((n) => n.san === 'e4')!.pos.key
    const at = await openStudyPosition(slot, key)
    setMove(at.doc.rep, at.node.moves.find((m) => m.san === san)!, on)
    await saveStudyPosition(at)
    return slots.readText(slots.store(), 'practice', slot)
  }

  it('changes Study, and what is unsaved in Reduce stays so', async () => {
    const slot = await added()
    await change(slot, 'd4', true)
    await change(slot, 'Nc6', false)
    const text = await reduceHere(slot, 'c5', false)
    expect(text).not.toMatch(/c5|d4/)
    expect(text).toContain('Nc6')
    expect(await unsaved(slot)).toBe(true)
    expect(off((await open(slot)).rep)).toEqual(['Nc6', 'c5'])
    // Back on, from the whole file.
    expect(await reduceHere(slot, 'c5', true)).toContain('Keep this note')
    expect(off((await open(slot)).rep)).toEqual(['Nc6'])
  })

  it('works for a file that was never in Reduce, and leaves nothing unsaved there', async () => {
    const slot = newSlot('w')
    await slots.saveFile(slots.store(), 'practice', slot, 'Direct.pgn', PGN)
    expect(await reduceHere(slot, 'e5', false)).not.toContain('e5')
    expect(await unsaved(slot)).toBe(false)
    expect(await slots.store().get(slotKey('practice', slot, 'draft'))).toBeUndefined()
    expect(off((await open(slot)).rep)).toEqual(['e5'])
  })

  it('saves nothing once another tab changed the repertoire', async () => {
    const slot = await added()
    const at = await openStudyPosition(slot, (await open(slot)).rep.roots[0].pos.key)
    const text = await reduceHere(slot, 'c5', false)
    await expect(saveStudyPosition(at)).rejects.toThrow('Nothing was saved')
    expect(await slots.readText(slots.store(), 'practice', slot)).toBe(text)
  })
})

describe('changes not saved to Study', () => {
  it('are kept as a draft that Study does not use, until saved', async () => {
    const slot = await added()
    expect(await unsaved(slot)).toBe(false)
    const played = await slots.readText(slots.store(), 'practice', slot)
    const { doc, state } = await change(slot, 'c5', false)
    expect(await unsaved(slot)).toBe(true)
    expect(await slots.readText(slots.store(), 'practice', slot)).toBe(played)
    expect(off((await open(slot)).rep)).toEqual(['c5', 'd4'])
    await commitReduction(doc, state)
    expect(await unsaved(slot)).toBe(false)
    expect(await slots.readText(slots.store(), 'practice', slot)).not.toContain('c5')
    expect(await slots.store().get(slotKey('practice', slot, 'draft'))).toBeUndefined()
    await change(slot, 'c5', true)
    await change(slot, 'c5', false)
    expect(await unsaved(slot)).toBe(false)
  })

  it('work for a file added straight to Study', async () => {
    const slot = newSlot('w')
    await slots.saveFile(slots.store(), 'practice', slot, 'Direct.pgn', PGN)
    expect((await study())[0]).toMatchObject({ unsaved: false, review: null })
    await change(slot, 'd4', false)
    expect(await unsaved(slot)).toBe(true)
    expect((await study())[0].review).toMatchObject({ lines: 2, originalLines: 3 })
    await respond(slot, await open(slot))
    expect(await unsaved(slot)).toBe(true)
    expect(off((await open(slot)).rep)).toEqual(['d4'])
  })

  it('survive a response added in Review, and a backup', async () => {
    const slot = await added()
    const { doc } = await change(slot, 'c5', false)
    await respond(slot, doc)
    expect(await unsaved(slot)).toBe(true)
    await moveByBackup()
    const { rep } = await open(slot)
    expect(off(rep)).toEqual(['c5', 'd4'])
    expect(rep.nodes.filter((n) => n.san === 'e6').map((n) => n.enabled)).toEqual([true])
  })

  it('go away with Reset, after asking', async () => {
    const slot = await added()
    await change(slot, 'c5', false)
    const played = await slots.readText(slots.store(), 'practice', slot)
    vi.mocked(dialogs.confirm).mockResolvedValueOnce(false)
    expect(await resetToStudy((await study())[0])).toBe(false)
    expect(await unsaved(slot)).toBe(true)
    expect(await resetToStudy((await study())[0])).toBe(true)
    expect(await unsaved(slot)).toBe(false)
    expect(off((await open(slot)).rep)).toEqual(['d4'])
    expect(await slots.readText(slots.store(), 'practice', slot)).toBe(played)
  })

  it('are not written over a file changed in another tab', async () => {
    const slot = await added()
    const doc = await open(slot)
    await respond(slot, doc)
    await expect(slots.saveReduceState(slots.store(), slot, reductionState(doc, position), undefined, doc.study!.hash)).rejects.toThrow(/replaced/)
  })
})

it('duplicates a repertoire with its unsaved changes, apart from Study', async () => {
  const slot = await added()
  await change(slot, 'c5', false)
  await duplicateReduce((await study())[0])
  const [copy] = await reduce()
  expect(copy).toMatchObject({ meta: { fileName: 'Mine (2).pgn' }, unsaved: true })
  expect(off((await open(copy.slot, 'reduce')).rep)).toEqual(['c5', 'd4'])
  await change(copy.slot, 'c5', true, 'reduce')
  expect(off((await open(slot)).rep)).toEqual(['c5', 'd4'])
})

describe('pairs saved twice by earlier versions', () => {
  const kv = () => slots.store()
  /** The Reduce file and its linked Study copy, as they were stored. */
  async function pair(copyName = 'Mine-reduced.pgn') {
    await slots.saveFile(kv(), 'reduce', source, 'Mine.pgn', PGN)
    await change(source, 'd4', false, 'reduce')
    const keys = (['meta', 'text', 'state'] as const).map((part) => slotKey('reduce', source, part))
    const stored = Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await kv().get(key)])))
    const doc = await open(source, 'reduce')
    await commitReduction(doc, reductionState(doc, position))
    const [{ slot }] = await study()
    await slots.renameSlot(kv(), 'practice', slot, copyName)
    await kv().put(stored)
    return slot
  }
  const entries = async () => Object.fromEntries(await Promise.all((await kv().keys()).sort().map(async (k) => [k, await kv().get(k)])))

  it.each([
    ['Mine-reduced.pgn', 'Mine.pgn'],
    ['Mine-reduced (2).pgn', 'Mine.pgn'],
    ['My Study name.pgn', 'My Study name.pgn'],
  ])('become one, named %s before and %s after, with changes in Reduce unsaved', async (before, after) => {
    const slot = await pair(before)
    const progress = { k: { stage: 2, due: 5, right: 2, wrong: 0, last: 1 } }
    await slots.saveProgress(kv(), slot, progress, { savedAt: 1, moves: [5] })
    const played = await slots.readText(kv(), 'practice', slot)
    await change(source, 'c5', false, 'reduce')
    await mergeStudyCopies(kv())
    expect(await reduce()).toEqual([])
    expect((await kv().keys()).filter((k) => k.startsWith('reduce/'))).toEqual([])
    expect((await study()).map((i) => [i.slot, i.meta.fileName])).toEqual([[slot, after]])
    expect(await unsaved(slot)).toBe(true)
    expect(off((await open(slot)).rep)).toEqual(['c5', 'd4'])
    expect(await slots.readText(kv(), 'practice', slot)).toBe(played)
    expect(await slots.readProgress(kv(), slot)).toEqual(progress)
    const settled = await entries()
    await mergeStudyCopies(kv())
    expect(await entries()).toEqual(settled)
  })

  it('are not unsaved when both had the same moves', async () => {
    const slot = await pair()
    await mergeStudyCopies(kv())
    expect(await unsaved(slot)).toBe(false)
  })

  it('keep the responses Study has, and the depth set in Reduce', async () => {
    const slot = await pair()
    await respond(slot, await open(slot))
    const here = await open(source, 'reduce')
    setMove(here.rep, here.rep.nodes.find((n) => n.san === 'd4')!, true)
    setDepth(here.rep, 1)
    await slots.saveReduceState(kv(), source, reductionState(here, position))
    await mergeStudyCopies(kv())
    expect(await reduce()).toEqual([])
    const doc = await open(slot)
    expect([...doc.study!.off].map((n) => n.san)).toEqual(['d4'])
    expect(doc.rep.depth?.max).toBe(1)
    expect(doc.rep.nodes.find((n) => n.san === 'e6')!.enabled).toBe(true)
    setDepth(doc.rep, null)
    expect(off(doc.rep)).toEqual([])
    expect(totals(doc.rep).lines).toBe(4)
  })

  it('give a copy without its own whole file that file', async () => {
    // The first linked copies stored only the moves kept. Both lines meet after 2.Nf3 Nc6.
    const text = '1.e4 e5 2.Nf3 Nc6 3.Bb5 (3.Bc4 Bc5) *\n\n1.Nf3 Nc6 2.e4 e5 3.Bc4 Bc5 (3...Nf6) *\n\n1.d4 d5 *'
    for (const mode of ['chapters', 'merged'] as const) {
      vi.mocked(slots.store).mockReturnValue(memoryKV(true))
      await slots.saveFile(kv(), 'reduce', source, 'Mine.pgn', text)
      const { doc } = await change(source, 'd4', false, 'reduce')
      const played = exportPgn(doc.rep, { mode, comments: true, nags: true }, 'x').text
      await slots.saveFile(kv(), 'practice', newSlot('w'), 'Mine-reduced.pgn', played, source.id)
      await change(source, 'Nf6', false, 'reduce')
      await mergeStudyCopies(kv())
      expect(await reduce()).toEqual([])
      const [{ slot, unsaved: changed }] = await study()
      const after = await open(slot)
      expect(changed).toBe(true)
      expect(after.original).toBe(text)
      expect([...after.study!.off].map((n) => n.san)).toEqual(['d4'])
      expect(off(after.rep)).toEqual(['Nf6', 'd4'])
      expect(await slots.readText(kv(), 'practice', slot)).toBe(played)
    }
  })

  it.each([
    ['other moves', '1.c4 e5 *', '1. e4 e5 *'],
    ['other comments', '1.e4 {New note} e5 *', '1. e4 {Old note} 1... e5 *'],
  ])('stay two when Reduce has %s by now', async (_, inReduce, inStudy) => {
    await slots.saveFile(kv(), 'reduce', source, 'Other.pgn', inReduce)
    await slots.saveFile(kv(), 'practice', newSlot('w'), 'Mine-reduced.pgn', inStudy, source.id)
    await mergeStudyCopies(kv())
    expect((await reduce()).map((i) => i.meta.fileName)).toEqual(['Other.pgn'])
    const [{ slot, meta }] = await study()
    expect(meta).toMatchObject({ fileName: 'Mine-reduced.pgn' })
    expect(meta.reducedFrom).toBeUndefined()
    expect((await open(slot)).original).toBe(inStudy)
  })

  it('stay two when a newer file replaced the one in Reduce', async () => {
    const slot = await pair()
    await slots.saveFile(kv(), 'reduce', source, 'Mine.pgn', PGN.replace('2.c4', '2.c4 e6'))
    await mergeStudyCopies(kv())
    expect((await reduce()).length).toBe(1)
    expect(off((await open(slot)).rep)).toEqual(['d4'])
  })

  it('join the newest of several copies, and the others keep working alone', async () => {
    const older = newSlot('w')
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 })
    await slots.saveFile(kv(), 'practice', older, 'Old-reduced.pgn', '1. e4 e5 *', source.id)
    vi.useRealTimers()
    const slot = await pair()
    await mergeStudyCopies(kv())
    expect((await study()).map((i) => i.slot)).toEqual([slot, older])
    expect((await open(older)).original).toBe(PGN)
    expect(off((await open(older)).rep)).toContain('d4')
    expect(await unsaved(older)).toBe(false)
  })

  it('join for the first version’s file without an id', async () => {
    const first: Slot = { color: 'b' }
    await slots.saveFile(kv(), 'reduce', first, 'Black.pgn', PGN)
    await slots.saveFile(kv(), 'practice', first, 'Black-reduced.pgn', PGN, 'legacy')
    await mergeStudyCopies(kv())
    expect(await reduce()).toEqual([])
    expect((await study()).map((i) => [i.slot.id, i.meta.fileName])).toEqual([[undefined, 'Black.pgn']])
  })

  it('stay as they were when the write fails', async () => {
    await pair()
    const before = await entries()
    vi.spyOn(kv(), 'put').mockRejectedValueOnce(new Error('Storage full'))
    await expect(mergeStudyCopies(kv())).rejects.toThrow(/full/)
    expect(await entries()).toEqual(before)
  })
})
