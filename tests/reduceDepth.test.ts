// Reduce's Max depth: ends every line after a move number, and gives the lines back when it is raised.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { exportPgn } from '../src/export'
import { commitReduction, openPracticeReduction, reductionState, resetToStudy } from '../src/pages/actions'
import { applyAddition, planAddition } from '../src/practice/addResponse'
import { linesInDepth, reductionSummary, setDepth, setMove, totals, visibleBranches, type Repertoire } from '../src/repertoire'
import { newSlot } from '../src/storage/keys'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'
import { repertoire } from './books'
import { moveByBackup, off, openDoc, position, useMemoryStore } from './reduceDocs'

const PGN = '1.e4 e5 (1...c5 2.Nf3 d6 (2...Nc6 3.d4) 3.d4 cxd4 4.Nxd4) 2.Nf3 Nc6 3.Bb5 (3.Bc4 Bc5) a6 4.Ba4 *'
const written = (rep: Repertoire) => {
  const { text } = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x')
  return text.slice(text.lastIndexOf(']') + 1).replace(/\s+/g, ' ').trim()
}

describe('setDepth', () => {
  it('ends the lines after the move, White and Black alike, and hides choices past it', () => {
    const rep = repertoire(PGN)
    setDepth(rep, 2)
    expect(totals(rep)).toMatchObject({ lines: 3, lastMoveNo: 2 })
    expect(written(rep)).toBe('1. e4 e5 (1... c5 2. Nf3 d6 (2... Nc6)) 2. Nf3 Nc6 *')
    expect(visibleBranches(rep, 'all', 'w').map((p) => p.ply)).toEqual([1, 3])
    setDepth(rep, 3)
    expect(totals(rep).lastMoveNo).toBe(3)
    expect(visibleBranches(rep, 'all', 'w').map((p) => p.ply)).toEqual([1, 4, 3])
  })

  it('gives back only what it switched off', () => {
    const rep = repertoire(PGN)
    setMove(rep, rep.nodes.find((n) => n.san === 'Bc4')!, false)
    setDepth(rep, 2)
    setDepth(rep, 1)
    setDepth(rep, null)
    expect(off(rep)).toEqual(['Bc4'])
    expect(rep.depth).toBeNull()
  })

  it('counts the kept lines against those the file has at that depth', () => {
    const rep = repertoire(PGN)
    for (const max of [1, 2, 3, null]) {
      setDepth(rep, max)
      expect(linesInDepth(rep)).toBe(totals(rep).lines)
    }
    setMove(rep, rep.nodes.find((n) => n.san === 'Nc6' && n.parent!.parent!.san === 'c5')!, false)
    setDepth(rep, 2)
    expect(reductionSummary(rep, 'w')).toEqual({ reviewed: 0, branches: 0, lines: 2, originalLines: 3 })
    // 3.Bb5 or 3.Bc4 is within move 3 again, and still to choose.
    setDepth(rep, 3)
    expect(reductionSummary(rep, 'w')).toEqual({ reviewed: 0, branches: 1, lines: 3, originalLines: 4 })
  })

  it('keeps a position that another move order reaches earlier', () => {
    // After 3.Nc3 Nf6 in the second line the position is the one after 2.Nc3 Nf6 with a move lost.
    const rep = repertoire('1.e3 e5 2.e4 Nf6 3.Nf3 Nc6 *\n\n1.e4 e5 *')
    setDepth(rep, 2)
    expect(totals(rep).lastMoveNo).toBe(2)
    setDepth(rep, 3)
    expect(off(rep)).toEqual([])
  })
})

describe('a saved depth', () => {
  const slot = newSlot('w')
  useMemoryStore()
  beforeEach(() => {
    vi.spyOn(dialogs, 'confirm').mockResolvedValue(true)
  })

  async function saveDepth(max: number | null) {
    const doc = await openDoc(slot)
    setDepth(doc.rep, max)
    const state = reductionState(doc, position)
    await slots.saveReduceState(slots.store(), slot, state)
    return { doc, state }
  }

  it('that cuts nothing still reaches another tab', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const { state } = await saveDepth(9)
    const { state: base } = await saveDepth(8)
    await slots.saveReduceState(slots.store(), slot, state)
    const result = await slots.saveReduceState(slots.store(), slot, base, base)
    expect(result.merged).toBe(true)
    expect(result.state.depth).toEqual(state.depth)
  })

  it('survives reopening, a backup, Study and Reset', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const { doc, state } = await saveDepth(2)
    expect((await openDoc(slot)).rep.depth?.max).toBe(2)
    await commitReduction(doc, state)
    await moveByBackup()
    const [info] = await slots.listSlots(slots.store(), 'practice')
    const again = await openDoc(info.slot, openPracticeReduction)
    expect(again.rep.depth?.max).toBe(2)
    expect(totals(again.rep).lastMoveNo).toBe(2)
    setDepth(again.rep, null)
    expect(off(again.rep)).toEqual([])
    await slots.saveReduceState(slots.store(), info.slot, reductionState(again, position), undefined, again.study!.hash)
    expect((await openDoc(info.slot, openPracticeReduction)).rep.depth).toBeNull()
    await resetToStudy(info)
    const reset = (await openDoc(info.slot, openPracticeReduction)).rep
    expect(reset.depth?.max).toBe(2)
    setDepth(reset, null)
    expect(off(reset)).toEqual([])
  })

  it('still fits after a response was added in Review', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const { doc, state } = await saveDepth(2)
    await commitReduction(doc, state)
    const [copy] = await slots.listSlots(slots.store(), 'practice')
    const before = doc.rep.nodes.find((n) => n.san === 'e4')!.pos.key
    const plan = await planAddition(slots.store(), copy.slot, { before, deviation: 'e6', response: 'd4' })
    if (plan.kind !== 'plan') throw new Error(JSON.stringify(plan))
    await applyAddition(slots.store(), plan.plan)
    const edit = (await openDoc(copy.slot, openPracticeReduction)).rep
    expect(edit.depth?.max).toBe(2)
    expect(totals(edit)).toMatchObject({ lines: 4, lastMoveNo: 2 })
    setDepth(edit, null)
    expect(off(edit)).toEqual([])
  })

  it('keeps a depth set in another tab', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const here = await openDoc(slot)
    const base = reductionState(here, position)
    const { state: other } = await saveDepth(2)
    setMove(here.rep, here.rep.nodes.find((n) => n.san === 'c5')!, false)
    const { state, merged } = await slots.saveReduceState(slots.store(), slot, reductionState(here, position), base)
    expect(merged).toBe(true)
    expect(state.depth).toEqual(other.depth)
  })
})
