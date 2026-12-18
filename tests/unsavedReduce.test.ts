// "(Unsaved)" in Reduce: the card and the page must agree on whether Study has the same moves.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commitReduction, differsFromStudy, duplicateReduce, openReduce, reductionState, renameRepertoire, resetToStudy } from '../src/pages/actions'
import { applyAddition, planAddition } from '../src/practice/addResponse'
import { setMove, switchesDiffer } from '../src/repertoire'
import * as router from '../src/router'
import { newSlot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'

const PGN = '1.e4 (1.d4 d5 2.c4) e5 (1...c5 2.Nf3 d6) 2.Nf3 Nc6 *'
const slot = newSlot('w')

beforeEach(() => {
  vi.spyOn(slots, 'store').mockReturnValue(memoryKV(true))
  vi.spyOn(router, 'navigate').mockImplementation(() => {})
  vi.spyOn(dialogs, 'ask').mockResolvedValue('update')
  vi.spyOn(dialogs, 'confirm').mockResolvedValue(true)
})
afterEach(() => vi.restoreAllMocks())

async function open() {
  const result = await openReduce(slot)
  if (!result || 'error' in result) throw new Error('not opened')
  return result.doc
}

/** Switches a move in Reduce, where it is saved at once. */
async function toggle(san: string, on: boolean) {
  const doc = await open()
  setMove(doc.rep, doc.rep.nodes.find((n) => n.san === san)!, on)
  const state = reductionState(doc, { filter: 'all', order: 'depth', currentId: null, atEnd: false })
  await slots.saveReduceState(slots.store(), slot, state)
  return { doc, state }
}

async function unsaved() {
  const [info] = await slots.listSlots(slots.store(), 'reduce')
  const [copy] = await slots.listSlots(slots.store(), 'practice')
  const { study, rep } = await open()
  const page = switchesDiffer(rep, study!.off!)
  expect(await differsFromStudy(info, copy)).toBe(page)
  return page
}

it('follows changes in Reduce, also after a response was added to the Study copy', async () => {
  await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
  expect((await open()).study).toBeUndefined()
  const { doc, state } = await toggle('d4', false)
  await commitReduction(doc, state)
  expect(await unsaved()).toBe(false)
  await toggle('c5', false)
  expect(await unsaved()).toBe(true)
  await toggle('c5', true)
  expect(await unsaved()).toBe(false)

  const [copy] = await slots.listSlots(slots.store(), 'practice')
  const before = doc.rep.nodes.find((n) => n.san === 'e4')!.pos.key
  const plan = await planAddition(slots.store(), copy.slot, { before, deviation: 'e6', response: 'd4' })
  if (plan.kind !== 'plan') throw new Error(plan.kind)
  await applyAddition(slots.store(), plan.plan)
  expect((await open()).study!.off).not.toBeNull()
  expect(await unsaved()).toBe(false)
  await toggle('c5', false)
  expect(await unsaved()).toBe(true)

  // Reset takes Reduce back to the moves in Study, and leaves Study alone.
  const [info] = await slots.listSlots(slots.store(), 'reduce')
  const study = await slots.readText(slots.store(), 'practice', copy.slot)
  vi.mocked(dialogs.confirm).mockResolvedValueOnce(false)
  expect(await resetToStudy(info)).toBe(false)
  expect(await unsaved()).toBe(true)
  expect(await resetToStudy(info)).toBe(true)
  expect(await unsaved()).toBe(false)
  expect((await open()).rep.nodes.filter((n) => !n.enabled).map((n) => n.san)).toEqual(['d4'])
  expect(await slots.readText(slots.store(), 'practice', copy.slot)).toBe(study)
})

it('duplicates a repertoire with its switches, apart from the first one and from Study', async () => {
  await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
  const { doc, state } = await toggle('d4', false)
  await commitReduction(doc, state)
  await duplicateReduce((await slots.listSlots(slots.store(), 'reduce'))[0])
  const files = await slots.listSlots(slots.store(), 'reduce')
  expect(files.map((f) => f.meta.fileName).sort()).toEqual(['Mine (2).pgn', 'Mine.pgn'])
  const copy = files.find((f) => f.slot.id !== slot.id)!
  const result = await openReduce(copy.slot)
  if (!result || 'error' in result) throw new Error('not opened')
  expect(result.doc.study).toBeUndefined()
  expect(result.doc.rep.nodes.filter((n) => !n.enabled).map((n) => n.san)).toEqual(['d4'])
  await toggle('c5', false)
  expect((await slots.readReduceState(slots.store(), copy.slot))!.disabled).toEqual(state.disabled)
})

it('renames a linked pair together, from either side', async () => {
  const names = async () => Promise.all((['reduce', 'practice'] as const).map(async (tool) =>
    (await slots.listSlots(slots.store(), tool)).map((f) => f.meta.fileName)))
  await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
  await renameRepertoire('reduce', slot, 'First.pgn')
  expect(await names()).toEqual([['First.pgn'], []])
  const { doc, state } = await toggle('d4', false)
  await commitReduction(doc, state)
  expect(await names()).toEqual([['First.pgn'], ['First-reduced.pgn']])
  await renameRepertoire('reduce', slot, 'Second.pgn')
  expect(await names()).toEqual([['Second.pgn'], ['Second-reduced.pgn']])
  const [copy] = await slots.listSlots(slots.store(), 'practice')
  await renameRepertoire('practice', copy.slot, 'Third (reduced).pgn')
  expect(await names()).toEqual([['Third.pgn'], ['Third (reduced).pgn']])
  await renameRepertoire('practice', copy.slot, 'Fourth')
  expect(await names()).toEqual([['Fourth'], ['Fourth']])
  await renameRepertoire('reduce', slot, 'Fifth')
  expect(await names()).toEqual([['Fifth'], ['Fifth']])
  // Others keep their names.
  await slots.saveFile(slots.store(), 'practice', newSlot('w'), 'Other.pgn', PGN)
  await renameRepertoire('practice', copy.slot, 'Sixth')
  expect((await names()).map((list) => [...list].sort())).toEqual([['Sixth'], ['Other.pgn', 'Sixth']])
})
