// Saved reviews number moves in written order, as the 7f3364c parser built every tree.
// The parser now keeps a written main line first when a variation that repeats its move
// reached the position earlier, so such files number differently in memory. Reviews
// saved before that change must keep their switches on the same moves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashText } from '../src/doc'
import { openPracticeReduction, openReduce, reductionState, type Opened } from '../src/pages/actions'
import { parsePgn } from '../src/pgn/parse'
import { buildRepertoire, savedIds, setMove, type Repertoire } from '../src/repertoire'
import * as router from '../src/router'
import { newSlot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'

const repeated = '1.e4 e5 (1...e5 2.Nf3) (1...c5) 2.Nc3 *'
// The 7f3364c tree was e4 → e5 → [Nf3, Nc3], c5: in preorder start 0, e4 1, e5 2, Nf3 3,
// Nc3 4, c5 5. Every position is different, so position ids are the same numbers.
const release = { e5: 2, Nf3: 3, Nc3: 4 }

function opened<T extends object>(result: Opened<T>): T {
  if (!result) throw new Error('Missing repertoire')
  if ('error' in result) throw new Error(String(result.error))
  return result
}

function at(rep: Repertoire, ...path: string[]) {
  let n = rep.roots[0]
  for (const san of path) n = n.children.find((c) => c.san === san)!
  return n
}

const off = (rep: Repertoire) => rep.nodes.filter((n) => !n.enabled).map((n) => n.san)

function releaseState(overrides: Partial<slots.ReduceState> = {}): slots.ReduceState {
  return {
    format: 2,
    hash: hashText(repeated),
    nodeCount: 6,
    filter: 'all',
    order: 'depth',
    currentId: release.Nf3,
    atEnd: false,
    disabled: [release.Nf3],
    reviewed: [release.e5, release.Nf3],
    savedAt: 1,
    summary: { reviewed: 1, branches: 2, lines: 2, originalLines: 3 },
    ...overrides,
  }
}

describe('saved review ids', () => {
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV(true))
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
    vi.spyOn(dialogs, 'ask').mockResolvedValue('update')
  })
  afterEach(() => vi.restoreAllMocks())

  it('number a reordered tree as the release did and leave other trees alone', () => {
    const rep = buildRepertoire(parsePgn(repeated).games)
    expect(rep.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nc3', 'Nf3', 'c5'])
    const ids = savedIds(rep)!
    expect(ids.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nf3', 'Nc3', 'c5'])
    expect(ids.node[at(rep, 'e4', 'e5', 'Nc3').id]).toBe(release.Nc3)
    expect(ids.positions).toEqual(ids.nodes.map((n) => n.pos))
    expect(ids.position[at(rep, 'e4', 'e5', 'Nf3').pos.id]).toBe(release.Nf3)
    expect(savedIds(rep)).toBe(ids)
    expect(savedIds(buildRepertoire(parsePgn('1.e4 e5 (1...c5) 2.Nf3 *').games))).toBeNull()
    // A move written after the reorder keeps its written place too.
    const later = buildRepertoire(parsePgn('1.e4 e5 (1...e5 2.Nf3) 2.Nc3 (2.Bc4) *').games)
    expect(later.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nc3', 'Nf3', 'Bc4'])
    const laterIds = savedIds(later)!
    expect(laterIds.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nf3', 'Nc3', 'Bc4'])
    expect([...laterIds.node].sort((a, b) => a - b)).toEqual(later.nodes.map((n) => n.id))
    expect(new Set(laterIds.nodes)).toEqual(new Set(later.nodes))
  })

  it('number games merged into one tree in written order, game by game', () => {
    const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 *\n\n1.e4 e5 (1...e5 2.Bc4) 2.Nc3 *').games)
    expect(rep.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nf3', 'Nc3', 'Bc4'])
    expect(savedIds(rep)!.nodes.map((n) => n.san)).toEqual(['', 'e4', 'e5', 'Nf3', 'Bc4', 'Nc3'])
  })

  it('apply a review saved by the release to the same moves and save it back unchanged', async () => {
    const kv = slots.store()
    const slot = newSlot('b')
    await slots.saveFile(kv, 'reduce', slot, 'Repeated.pgn', repeated)
    const saved = releaseState()
    await slots.saveReduceState(kv, slot, saved)
    const { doc, initial } = opened(await openReduce(slot))
    const { rep } = doc
    expect(off(rep)).toEqual(['Nf3'])
    expect(rep.positions.filter((p) => p.reviewed)).toEqual([at(rep, 'e4', 'e5').pos, at(rep, 'e4', 'e5', 'Nf3').pos])
    expect(initial?.currentId).toBe(at(rep, 'e4', 'e5', 'Nf3').pos.id)
    const again = reductionState(doc, initial)
    expect([again.disabled, again.reviewed, again.currentId, again.nodeCount]).toEqual([
      saved.disabled, saved.reviewed, saved.currentId, saved.nodeCount,
    ])
  })

  it('read older saves that kept tree node ids for positions', async () => {
    const kv = slots.store()
    const slot = newSlot('b')
    await slots.saveFile(kv, 'reduce', slot, 'Repeated.pgn', repeated)
    await slots.saveReduceState(kv, slot, releaseState({ format: undefined, reviewed: [release.Nc3], currentId: release.Nc3 }))
    const { doc, initial } = opened(await openReduce(slot))
    const nc3 = at(doc.rep, 'e4', 'e5', 'Nc3')
    expect(doc.rep.positions.filter((p) => p.reviewed)).toEqual([nc3.pos])
    expect(initial?.currentId).toBe(nc3.pos.id)
    expect(reductionState(doc, initial).reviewed).toEqual([release.Nc3])
  })

  it('save and reopen a change made after the fix on the move it was made on', async () => {
    const kv = slots.store()
    const slot = newSlot('b')
    await slots.saveFile(kv, 'reduce', slot, 'Repeated.pgn', repeated)
    const first = opened(await openReduce(slot)).doc
    expect(setMove(first.rep, at(first.rep, 'e4', 'e5', 'Nc3'), false).length).toBeGreaterThan(0)
    const state = reductionState(first, { filter: 'all', order: 'depth', currentId: at(first.rep, 'e4', 'e5').pos.id, atEnd: false })
    expect(state.disabled).toEqual([release.Nc3])
    expect(state.currentId).toBe(release.e5)
    await slots.saveReduceState(kv, slot, state)
    const { doc, initial } = opened(await openReduce(slot))
    expect(off(doc.rep)).toEqual(['Nc3'])
    expect(initial?.currentId).toBe(at(doc.rep, 'e4', 'e5').pos.id)
  })

  it('keep the switches of a Study copy made from such a file', async () => {
    const kv = slots.store()
    const source = newSlot('b')
    const copy = newSlot('b')
    const saved = releaseState()
    await slots.saveFile(kv, 'practice', copy, 'Repeated-reduced.pgn', '1.e4 e5 (1...c5) 2.Nc3 *', source.id, {
      original: { text: repeated, chapters: [0] },
      state: saved,
    })
    const { doc, initial } = opened(await openPracticeReduction(copy))
    expect(off(doc.rep)).toEqual(['Nf3'])
    expect(initial?.currentId).toBe(at(doc.rep, 'e4', 'e5', 'Nf3').pos.id)
    expect(reductionState(doc, initial).disabled).toEqual(saved.disabled)
  })
})
