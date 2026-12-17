import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportPgn } from '../src/export'
import { sendToPractice } from '../src/pages/actions'
import { parsePgn } from '../src/pgn/parse'
import { buildRepertoire, setMove } from '../src/repertoire'
import * as router from '../src/router'
import { makeBackup } from '../src/storage/backup'
import { newSlot } from '../src/storage/keys'
import { memoryKV } from '../src/storage/kv'
import * as slots from '../src/storage/slots'
import * as dialogs from '../src/ui/dialogs'

describe('sending reduced lines to Practice', () => {
  beforeEach(() => {
    vi.spyOn(slots, 'store').mockReturnValue(memoryKV())
    vi.spyOn(router, 'navigate').mockImplementation(() => {})
    vi.spyOn(dialogs, 'ask').mockResolvedValue('update')
  })
  afterEach(() => vi.restoreAllMocks())

  it('protects the linked copy when Remove all leaves an empty export', async () => {
    const kv = slots.store()
    const source = newSlot('w')
    const original = '1.e4 (1.d4 d5) e5 *'
    await sendToPractice(source, original, 'Opening.pgn')
    const [{ slot }] = await slots.listSlots(kv, 'practice')
    await slots.saveSettings(kv, slot, { maxMove: 3, chapters: [0], showNew: false })
    const card = { stage: 2, due: 5, right: 2, wrong: 0, last: 1 }
    await slots.saveProgress(kv, slot, { e4: card }, { savedAt: 1, moves: [5] })
    const before = await makeBackup(kv, null)

    const rep = buildRepertoire(parsePgn(original).games)
    for (const move of rep.roots[0].pos.moves) setMove(rep, move, false)
    for (const mode of ['chapters', 'merged'] as const) {
      const { text } = exportPgn(rep, { mode, comments: true, nags: true }, 'Opening')
      await expect(sendToPractice(source, text, 'Opening.pgn')).rejects.toThrow(/playable move for White/)
    }
    expect(dialogs.ask).not.toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalledTimes(1)
    expect((await makeBackup(kv, null)).data).toEqual(before.data)
  })

  it.each([
    ['', /playable move for Black/],
    ['1.e4 *', /playable move for Black/],
    ['1.e4 -- 2.Nf3 *', /playable move for Black/],
    ['1.e4 e5 2.Qz9 *', /Qz9/],
    ['1.e4 e5 *\n[Variant "Atomic"]\n1.e4 *', /Atomic/],
  ] as const)('does not create a copy for unusable output %s', async (text, reason) => {
    await expect(sendToPractice(newSlot('b'), text, 'Opening.pgn')).rejects.toThrow(reason)
    expect(await slots.store().keys()).toEqual([])
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('links a single line and updates the same copy when Black moves first from a FEN', async () => {
    const kv = slots.store()
    const source = newSlot('b')
    await sendToPractice(source, '1.e4 e5 *', 'Black.pgn')
    const [{ slot }] = await slots.listSlots(kv, 'practice')
    const updated = '[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 12"]\n12...Kd7 *'
    await sendToPractice(source, updated, 'Renamed.pgn')
    expect(dialogs.ask).toHaveBeenCalledTimes(1)
    expect(await slots.listSlots(kv, 'practice')).toMatchObject([
      { slot, meta: { fileName: 'Black.pgn', reducedFrom: source.id } },
    ])
    expect(await slots.readText(kv, 'practice', slot)).toBe(updated)
    expect(router.navigate).toHaveBeenLastCalledWith({ page: 'practice', ...slot })
  })
})
