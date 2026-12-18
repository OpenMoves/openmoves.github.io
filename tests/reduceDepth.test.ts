// Reduce's Max depth: ends every line after a move number, and gives the lines back when it is raised.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportPgn } from '../src/export'
import { commitReduction, openPracticeReduction, openReduce, reductionState, resetToStudy } from '../src/pages/actions'
import { parsePgn } from '../src/pgn/parse'
import { applyAddition, planAddition } from '../src/practice/addResponse'
import { buildRepertoire, setDepth, setMove, totals, visibleBranches, type Repertoire } from '../src/repertoire'
import * as router from '../src/router'
import { makeBackup, parseBackup, restoreBackup } from '../src/storage/backup'
import { newSlot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'

const PGN = '1.e4 e5 (1...c5 2.Nf3 d6 (2...Nc6 3.d4) 3.d4 cxd4 4.Nxd4) 2.Nf3 Nc6 3.Bb5 (3.Bc4 Bc5) a6 4.Ba4 *'
const build = (text: string) => buildRepertoire(parsePgn(text).games)
const off = (rep: Repertoire) => rep.nodes.filter((n) => !n.enabled).map((n) => n.san)
const written = (rep: Repertoire) => {
  const { text } = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x')
  return text.slice(text.lastIndexOf(']') + 1).replace(/\s+/g, ' ').trim()
}

describe('setDepth', () => {
  it('ends the lines after the move, White and Black alike, and hides choices past it', () => {
    const rep = build(PGN)
    setDepth(rep, 2)
    expect(totals(rep)).toMatchObject({ lines: 3, lastMoveNo: 2 })
    expect(written(rep)).toBe('1. e4 e5 (1... c5 2. Nf3 d6 (2... Nc6)) 2. Nf3 Nc6 *')
    expect(visibleBranches(rep, 'all', 'w').map((p) => p.ply)).toEqual([1, 3])
    setDepth(rep, 3)
    expect(totals(rep).lastMoveNo).toBe(3)
    expect(visibleBranches(rep, 'all', 'w').map((p) => p.ply)).toEqual([1, 4, 3])
  })

  it('gives back only what it switched off', () => {
    const rep = build(PGN)
    setMove(rep, rep.nodes.find((n) => n.san === 'Bc4')!, false)
    setDepth(rep, 2)
    setDepth(rep, 1)
    setDepth(rep, null)
    expect(off(rep)).toEqual(['Bc4'])
    expect(rep.depth).toBeNull()
  })

  it('keeps a position that another move order reaches earlier', () => {
    // After 3.Nc3 Nf6 in the second line the position is the one after 2.Nc3 Nf6 with a move lost.
    const rep = build('1.e3 e5 2.e4 Nf6 3.Nf3 Nc6 *\n\n1.e4 e5 *')
    setDepth(rep, 2)
    expect(totals(rep).lastMoveNo).toBe(2)
    setDepth(rep, 3)
    expect(off(rep)).toEqual([])
  })
})

describe('a saved depth', () => {
  const slot = newSlot('w')
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV(true))
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
    vi.spyOn(dialogs, 'ask').mockResolvedValue('update')
    vi.spyOn(dialogs, 'confirm').mockResolvedValue(true)
  })
  afterEach(() => vi.restoreAllMocks())

  async function open(load: typeof openReduce = openReduce, at = slot) {
    const result = await load(at)
    if (!result || 'error' in result) throw new Error(JSON.stringify(result))
    return result.doc
  }
  const position = { filter: 'all', order: 'depth', currentId: null, atEnd: false } as const
  async function saveDepth(max: number | null) {
    const doc = await open()
    setDepth(doc.rep, max)
    const state = reductionState(doc, position)
    await slots.saveReduceState(slots.store(), slot, state)
    return { doc, state }
  }

  it('survives reopening, a backup, Study and Reset', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const { doc, state } = await saveDepth(2)
    expect((await open()).rep.depth?.max).toBe(2)
    await commitReduction(doc, state)
    const restored = memoryKV(true)
    await restoreBackup(restored, null, parseBackup(JSON.stringify(await makeBackup(slots.store(), null))))
    vi.mocked(slots.store).mockReturnValue(restored)
    const [info] = await slots.listSlots(slots.store(), 'practice')
    const again = await open(openPracticeReduction, info.slot)
    expect(again.rep.depth?.max).toBe(2)
    expect(totals(again.rep).lastMoveNo).toBe(2)
    setDepth(again.rep, null)
    expect(off(again.rep)).toEqual([])
    await slots.saveReduceState(slots.store(), info.slot, reductionState(again, position), undefined, again.study!.hash)
    expect((await open(openPracticeReduction, info.slot)).rep.depth).toBeNull()
    await resetToStudy(info)
    const reset = (await open(openPracticeReduction, info.slot)).rep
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
    const edit = (await open(openPracticeReduction, copy.slot)).rep
    expect(edit.depth?.max).toBe(2)
    expect(totals(edit)).toMatchObject({ lines: 4, lastMoveNo: 2 })
    setDepth(edit, null)
    expect(off(edit)).toEqual([])
  })

  it('keeps a depth set in another tab', async () => {
    await slots.saveFile(slots.store(), 'reduce', slot, 'Mine.pgn', PGN)
    const here = await open()
    const base = reductionState(here, position)
    const { state: other } = await saveDepth(2)
    setMove(here.rep, here.rep.nodes.find((n) => n.san === 'c5')!, false)
    const { state, merged } = await slots.saveReduceState(slots.store(), slot, reductionState(here, position), base)
    expect(merged).toBe(true)
    expect(state.depth).toEqual(other.depth)
  })
})
