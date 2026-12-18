import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadedDoc } from '../src/doc'
import { exportPgn } from '../src/export'
import { commitReduction, openPractice, openPracticeReduction, openReduce, reductionState, replaceLosses, type Opened } from '../src/pages/actions'
import { buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { quizPositions } from '../src/practice/quiz'
import { setMove } from '../src/repertoire'
import * as router from '../src/router'
import { makeBackup, parseBackup, restoreBackup } from '../src/storage/backup'
import { newSlot, type Slot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'

const white = '1.e4 (1.d4 {Keep this note} d5 2.c4) e5 2.Nf3 *'
const black = '1.e4 e5 (1...c5 2.Nf3 d6) 2.Nf3 Nc6 *'

function opened<T extends object>(result: Opened<T>): T {
  if (!result) throw new Error('Missing repertoire')
  if ('error' in result) throw new Error(String(result.error))
  return result
}

function toggle(doc: LoadedDoc, san: string, on: boolean): slots.ReduceState {
  const { rep } = doc
  const move = rep.nodes.find((m) => m.san === san)!
  expect(setMove(rep, move, on).length).toBeGreaterThan(0)
  const position = move.parent!.pos
  position.reviewed = true
  return reductionState(doc, { filter: 'all', order: 'depth', currentId: position.id, atEnd: false })
}

async function lines(slot: Slot) {
  const { rep } = opened(await openPractice(slot))
  return buildLines(rep, { color: slot.color, maxMove: null, chapters: null })
}

async function moves(slot: Slot) {
  return (await lines(slot)).flatMap((line) => line.moves.map((m) => m.san))
}

describe('reversible reductions', () => {
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV(true))
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
    vi.spyOn(dialogs, 'ask').mockResolvedValue('update')
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    [{ color: 'w' }, white, 'd4', 'e4'],
    [newSlot('b'), black, 'c5', 'e5'],
  ] as const)('keeps identity, cards and settings through backup and re-enabling in %o', async (slot, pgn, off, kept) => {
    const kv = slots.store()
    const meta = await slots.saveFile(kv, 'practice', slot, 'My book.pgn', pgn)
    const settings = { maxMove: 4, chapters: [0], showNew: false, sound: false }
    const cards = (await lines(slot)).flatMap((line) => line.cards)
    const progress = Object.fromEntries(cards.map((key) => [key, { stage: 2, due: 5, right: 2, wrong: 0, last: 1 }]))
    await slots.saveProgress(kv, slot, progress, { savedAt: 1, moves: [5] })
    await slots.saveSettings(kv, slot, settings)

    const { doc } = opened(await openPracticeReduction(slot))
    expect(doc.practiceHash).toBe(meta.hash)
    const state = toggle(doc, off, false)
    await commitReduction(doc, state)
    expect(await moves(slot)).toContain(kept)
    expect(await moves(slot)).not.toContain(off)
    expect(router.navigate).toHaveBeenLastCalledWith({ page: 'practice', ...slot })
    expect(await slots.listSlots(kv, 'practice')).toMatchObject([{ slot, meta: { fileName: 'My book.pgn' } }])

    const restored = memoryKV(true)
    await restoreBackup(restored, null, parseBackup(JSON.stringify(await makeBackup(kv, null))))
    vi.mocked(slots.store).mockReturnValue(restored)
    expect(await moves(slot)).not.toContain(off)
    const edit = opened(await openPracticeReduction(slot))
    expect(edit.doc.original).toBe(pgn)
    expect(edit.initial).toMatchObject({ currentId: state.currentId, order: 'depth' })
    expect(edit.doc.rep.positions[state.currentId!].reviewed).toBe(true)
    await commitReduction(edit.doc, toggle(edit.doc, off, true))
    expect(await moves(slot)).toContain(off)
    expect((await lines(slot)).flatMap((line) => line.cards)).toEqual(cards)
    expect(opened(await openPractice(slot))).toMatchObject({ settings, progress })
    expect(opened(await openPracticeReduction(slot)).doc.rep.nodes.every((n) => n.enabled)).toBe(true)
    expect(dialogs.ask).not.toHaveBeenCalled()
  })

  it('keeps a chapter selection on its original chapter when earlier chapters disappear and return', async () => {
    const kv = slots.store()
    const slot = newSlot('w')
    await slots.saveFile(kv, 'practice', slot, 'Two.pgn', '[Event "A"]\n1.e4 e5 *\n\n[Event "B"]\n1.d4 d5 *')
    await slots.saveSettings(kv, slot, { maxMove: null, chapters: [1], showNew: true })
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'e4', false))
    expect(await moves(slot)).toEqual(['d4'])
    expect((await slots.readSettings(kv, slot)).chapters).toEqual([0])
    const second = opened(await openPracticeReduction(slot)).doc
    await commitReduction(second, toggle(second, 'e4', true))
    expect((await slots.readSettings(kv, slot)).chapters).toEqual([1])
  })

  it('updates a standalone export in place, then edits a specific copy independently of its sibling', async () => {
    const kv = slots.store()
    const source = newSlot('w')
    await slots.saveFile(kv, 'reduce', source, 'Opening.pgn', white)
    const { doc } = opened(await openReduce(source))
    await commitReduction(doc, toggle(doc, 'd4', false))
    const [{ slot: first }] = await slots.listSlots(kv, 'practice')
    expect(await moves(first)).not.toContain('d4')
    await commitReduction(doc, toggle(doc, 'd4', true))
    expect(await slots.listSlots(kv, 'practice')).toMatchObject([{ slot: first }])
    expect(await moves(first)).toContain('d4')
    vi.mocked(dialogs.ask).mockResolvedValueOnce('new')
    await commitReduction(doc, toggle(doc, 'd4', false))
    const second = (await slots.listSlots(kv, 'practice')).find((i) => i.slot.id !== first.id)!.slot
    await slots.clearSlot(kv, 'reduce', source)
    const edit = opened(await openPracticeReduction(first)).doc
    await commitReduction(edit, toggle(edit, 'e4', false))
    expect(await moves(first)).toEqual(['d4', 'd5', 'c4'])
    expect(await moves(second)).toEqual(['e4', 'e5', 'Nf3'])
    expect(opened(await openPracticeReduction(second)).doc.original).toBe(white)
    expect(dialogs.ask).toHaveBeenCalledTimes(2)
  })

  it('recovers the original and switches for an old linked export when the source still matches', async () => {
    const kv = slots.store()
    const source = newSlot('w')
    const copy = newSlot('w')
    await slots.saveFile(kv, 'reduce', source, 'Opening.pgn', white)
    const { doc } = opened(await openReduce(source))
    const state = toggle(doc, 'd4', false)
    await slots.saveReduceState(kv, source, state)
    const { text } = exportPgn(doc.rep, { mode: 'chapters', comments: true, nags: true }, 'Opening')
    await slots.saveFile(kv, 'practice', copy, 'Opening-reduced.pgn', text, source.id)
    const edit = opened(await openPracticeReduction(copy)).doc
    expect(edit.original).toBe(white)
    await commitReduction(edit, toggle(edit, 'd4', true))
    expect(await moves(copy)).toContain('d4')
    expect(await slots.readText(kv, 'practice', copy)).toContain('Keep this note')
    expect(await slots.readReduceState(kv, source)).toEqual(state)
  })

  it.each([{ selection: [0] }, { selection: [0, 2] }, { selection: [] }])('remembers selected chapters while hidden (%j)', async ({ selection }) => {
    const kv = slots.store()
    const slot = newSlot('w')
    const original = '[Event "A"]\n1.e4 *\n\n[Event "B"]\n1.d4 *\n\n[Event "C"]\n1.c4 *'
    await slots.saveFile(kv, 'practice', slot, 'Three.pgn', original)
    await slots.saveSettings(kv, slot, { maxMove: null, chapters: selection, showNew: true })
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'e4', false))
    expect((await slots.readSettings(kv, slot)).chapters).toEqual(selection.includes(2) ? [1] : [])
    const second = opened(await openPracticeReduction(slot)).doc
    await commitReduction(second, toggle(second, 'e4', true))
    expect((await slots.readSettings(kv, slot)).chapters).toEqual(selection)
  })

  it('keeps a reply disabled after either move order and restores both together', async () => {
    const slot = newSlot('b')
    const pgn = '1.e4 c6 2.d4 d5 3.Nc3 (3.Nd2 dxe4 4.Nxe4 Bf5 (4...Nd7)) dxe4 4.Nxe4 Bf5 (4...Nd7) *'
    await slots.saveFile(slots.store(), 'practice', slot, 'Caro.pgn', pgn)
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'Nd7', false))
    expect(await moves(slot)).not.toContain('Nd7')
    const second = opened(await openPracticeReduction(slot)).doc
    expect(second.rep.nodes.filter((m) => m.san === 'Nd7').map((m) => m.enabled)).toEqual([false, false])
    await commitReduction(second, toggle(second, 'Nd7', true))
    expect(await moves(slot)).toContain('Nd7')
  })

  it('keeps the saved PGN when the old link now leads to a different study with the same moves', async () => {
    const kv = slots.store()
    const copy = newSlot('w')
    const source = newSlot('w')
    await slots.saveFile(kv, 'reduce', source, 'Other.pgn', '1.e4 {New note} e5 *')
    const old = '1. e4 { Old note } 1... e5 *\n'
    await slots.saveFile(kv, 'practice', copy, 'Old.pgn', old, source.id)
    const edit = opened(await openPracticeReduction(copy)).doc
    expect(edit.original).toBe(old)
    expect(edit.slot).toEqual(copy)
  })

  it('does not resurrect a deleted practice copy after an update prompt', async () => {
    const kv = slots.store()
    const source = newSlot('w')
    await slots.saveFile(kv, 'reduce', source, 'Opening.pgn', white)
    const { doc } = opened(await openReduce(source))
    await commitReduction(doc, toggle(doc, 'd4', false))
    const [{ slot }] = await slots.listSlots(kv, 'practice')
    vi.mocked(dialogs.ask).mockImplementationOnce(async () => {
      await slots.clearSlot(kv, 'practice', slot)
      return 'update'
    })
    await expect(commitReduction(doc, toggle(doc, 'd4', true))).rejects.toThrow(/removed/)
    expect(await slots.listSlots(kv, 'practice')).toEqual([])
  })

  it('leaves the last usable version intact when storage is full', async () => {
    const kv = slots.store()
    const slot = newSlot('w')
    await slots.saveFile(kv, 'practice', slot, 'Example.pgn', white)
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'd4', false))
    const second = opened(await openPracticeReduction(slot)).doc
    const before = await makeBackup(kv, null)
    vi.spyOn(kv, 'put').mockRejectedValueOnce(new Error('Storage full'))
    await expect(commitReduction(second, toggle(second, 'd4', true))).rejects.toThrow(/full/)
    expect((await makeBackup(kv, null)).data).toEqual(before.data)
    expect(await moves(slot)).not.toContain('d4')
  })

  it.each(['invalid', 'empty', 'removed', 'replaced'])('does not overwrite a Practice record when %s', async (why) => {
    const kv = slots.store()
    const slot = newSlot('w')
    await slots.saveFile(kv, 'practice', slot, 'My book.pgn', white)
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'd4', false))
    const { doc } = opened(await openPracticeReduction(slot))
    const state = why === 'empty' ? toggle(doc, 'e4', false) : toggle(doc, 'd4', true)
    if (why === 'removed') await slots.clearSlot(kv, 'practice', slot)
    if (why === 'replaced') await slots.saveFile(kv, 'practice', slot, 'Replacement.pgn', '1.c4 e5 *')
    if (why === 'removed' || why === 'replaced') {
      expect(await slots.readPracticeSource(kv, slot)).toBeNull()
      expect(await slots.readReduceState(kv, slot, 'practice')).toBeNull()
    }
    const before = await makeBackup(kv, null)
    await expect(commitReduction(doc, state, why === 'invalid' ? '1.e4 e5 2.Qz9 *' : undefined)).rejects.toThrow()
    expect((await makeBackup(kv, null)).data).toEqual(before.data)
    expect(router.navigate).toHaveBeenCalledTimes(1)
  })

  it('keeps reduced-away lines through repeated reductions, a backup and restore, and brings them back one at a time', async () => {
    // Every White move is unique, so each line can be told apart by its moves.
    const book = '1.e4 e5 (1...c5 2.c3) (1...e6 2.d4 d5 3.e5) 2.Nf3 (2.Nc3 Nf6 3.f4) 2...Nc6 3.Bb5 *'
    const slot = newSlot('w')
    await slots.saveFile(slots.store(), 'practice', slot, 'Book.pgn', book)
    // What Study schedules and what Practice asks, as your moves.
    const offered = async () => {
      const study = (await lines(slot)).flatMap((line) => line.moves.filter((_, i) => i % 2 === 0).map((m) => m.san))
      const practice = quizPositions(buildDeck(await lines(slot), null)).flatMap((q) => q.items.map((i) => i.move.san))
      expect([...new Set(study)].sort()).toEqual([...new Set(practice)].sort())
      return [...new Set(practice)].sort()
    }
    const off = (doc: { rep: { nodes: { san: string; enabled: boolean }[] } }) =>
      doc.rep.nodes.filter((n) => !n.enabled).map((n) => n.san).sort()
    expect(await offered()).toEqual(['Bb5', 'Nc3', 'Nf3', 'c3', 'd4', 'e4', 'e5', 'f4'])

    // First reduction: the Study copy loses 2.Nc3; the full book stays for Reduce.
    const first = opened(await openPracticeReduction(slot)).doc
    expect(first.original).toBe(book)
    await commitReduction(first, toggle(first, 'Nc3', false))
    expect(await offered()).toEqual(['Bb5', 'Nf3', 'c3', 'd4', 'e4', 'e5'])
    expect((await slots.readPracticeSource(slots.store(), slot))?.text).toBe(book)

    // Reopened later (as after a reload): 2.Nc3 is shown switched off, and a second reduction adds to it.
    const second = opened(await openPracticeReduction(slot)).doc
    expect(second.original).toBe(book)
    expect(off(second)).toEqual(['Nc3'])
    await commitReduction(second, toggle(second, 'e6', false))
    expect(await offered()).toEqual(['Bb5', 'Nf3', 'c3', 'e4'])
    expect((await slots.readReduceState(slots.store(), slot, 'practice'))?.disabled).toHaveLength(2)

    // A backup carries the full book and both switches.
    const restored = memoryKV(true)
    await restoreBackup(restored, null, parseBackup(JSON.stringify(await makeBackup(slots.store(), null))))
    vi.mocked(slots.store).mockReturnValue(restored)
    expect(await offered()).toEqual(['Bb5', 'Nf3', 'c3', 'e4'])

    // Undo the reductions separately: each line comes back on its own.
    const third = opened(await openPracticeReduction(slot)).doc
    expect(off(third)).toEqual(['Nc3', 'e6'])
    await commitReduction(third, toggle(third, 'Nc3', true))
    expect(await offered()).toEqual(['Bb5', 'Nc3', 'Nf3', 'c3', 'e4', 'f4'])
    const fourth = opened(await openPracticeReduction(slot)).doc
    expect(off(fourth)).toEqual(['e6'])
    await commitReduction(fourth, toggle(fourth, 'e6', true))
    expect(await offered()).toEqual(['Bb5', 'Nc3', 'Nf3', 'c3', 'd4', 'e4', 'e5', 'f4'])
    expect(off(opened(await openPracticeReduction(slot)).doc)).toEqual([])
    expect(dialogs.ask).not.toHaveBeenCalled()
  })

  it('names what replacing the file would drop: lines kept for Reduce and responses added in Review', async () => {
    const kv = slots.store()
    const slot = newSlot('w')
    await slots.saveFile(kv, 'practice', slot, 'My book.pgn', white)
    expect(await replaceLosses(slot, '1.c4 e5 *')).toEqual({ switchedOff: false, added: [] })
    const first = opened(await openPracticeReduction(slot)).doc
    await commitReduction(first, toggle(first, 'd4', false))
    expect(await replaceLosses(slot, white)).toEqual({ switchedOff: true, added: [] })
    // Once every move is back on, nothing kept for Reduce is lost.
    const second = opened(await openPracticeReduction(slot)).doc
    await commitReduction(second, toggle(second, 'd4', true))
    expect(await replaceLosses(slot, '1.c4 e5 *')).toEqual({ switchedOff: false, added: [] })

    const addition = '[Event "OpenMoves addition"]\n[ChapterName "Reply to 1…c5"]\n\n1.e4 c5 2.Nf3 *'
    const added = newSlot('w')
    await slots.saveFile(kv, 'practice', added, 'Added.pgn', `[Event "Book"]\n\n${black.replace('1...c5 2.Nf3 d6', '1...d5')}\n\n${addition}`)
    expect(await replaceLosses(added, '1.e4 e5 *')).toEqual({ switchedOff: false, added: ['Reply to 1…c5'] })
    expect(await replaceLosses(added, `1.e4 e5 *\n\n${addition}`)).toEqual({ switchedOff: false, added: [] })
  })
})
