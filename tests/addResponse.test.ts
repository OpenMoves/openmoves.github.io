// Adding a chosen response from Review: only on request, without rewriting existing
// chapters, progress or Reduce switches, and never past a stale tab. Synthetic data only.

import { afterEach, describe, expect, it } from 'vitest'
import { hashText } from '../src/doc'
import { exportPgn } from '../src/export'
import { chapterTitles } from '../src/pgn/headers'
import { parsePgn } from '../src/pgn/parse'
import { applyAddition, planAddition, remapReduceState, type AdditionPlan, type ResponseRequest } from '../src/practice/addResponse'
import { buildLines } from '../src/practice/lines'
import { cardKey } from '../src/practice/srs'
import {
  buildRepertoire,
  chapterSurvival,
  getLive,
  positionKey,
  setMove,
  syncPositions,
  visibleBranches,
  type Repertoire,
} from '../src/repertoire'
import { makeBackup, parseBackup, restoreBackup, backupParts } from '../src/storage/backup'
import { guardStorage, type Guard } from '../src/storage/generation'
import { slotKey, type Slot } from '../src/storage/keys'
import { ConflictError, memoryKV, sameStoredValue, StaleDataError, type KV, type PutOptions } from '../src/storage/kv'
import { entryCategory } from '../src/storage/registry'
import { deleteAllData } from '../src/storage/reset'
import {
  readMeta,
  readPracticeSource,
  readProgress,
  readReduceState,
  readSettings,
  readText,
  saveFile,
  saveProgress,
  saveSettings,
  DEFAULT_PRACTICE,
  type ReduceState,
} from '../src/storage/slots'

const STUDY = '[Event "Openings: Ruy"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n[Event "Openings: Sicilian"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n'
const slot: Slot = { color: 'w', id: 'a1b2c3d4e5f60708' }

function rep(text: string) {
  const parsed = parsePgn(text)
  return buildRepertoire(parsed.games)
}

function keyAfter(moves: string, text = STUDY) {
  const r = rep(text)
  let p = r.roots[0].pos
  for (const san of moves.split(' ').filter(Boolean)) p = p.moves.find((m) => m.san === san)!.pos
  return p.key
}

const sicilian: ResponseRequest = { before: keyAfter('e4 c5 Nf3'), deviation: 'a6', response: 'c3' }

const guards: Guard[] = []
let channel = 0
async function tab(raw: KV) {
  const guard = await guardStorage(raw, { channel: 'openmoves-add-test-' + channel, listen: false })
  guards.push(guard)
  return guard
}
afterEach(() => {
  for (const guard of guards.splice(0)) guard.close()
  channel++
})

async function setup(text = STUDY, target = slot) {
  const raw = memoryKV(true)
  const guard = await tab(raw)
  const kv = guard.kv
  await saveFile(kv, 'practice', target, 'Mine.pgn', text)
  const progress = { [cardKey(rep(text).positions[1], rep(text).positions[1].moves[0])]: { stage: 3, due: 5, right: 4, wrong: 1, last: 2 } }
  await saveProgress(kv, target, progress, { savedAt: 1, moves: [5] })
  return { raw, guard, kv, progress }
}

async function plan(kv: KV, request: ResponseRequest, target = slot): Promise<AdditionPlan> {
  const result = await planAddition(kv, target, request)
  if (result.kind !== 'plan') throw new Error(result.message)
  return result.plan
}

const liveKeys = (r: Repertoire) => new Set(getLive(r).order.map((p) => p.key))

describe('adding a response', () => {
  it('plans without writing, then appends one chapter and keeps every existing byte, chapter name and card', async () => {
    const { raw, kv, progress } = await setup()
    await saveSettings(kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: null })
    const before = await raw.entries()
    const planned = await plan(kv, sicilian)
    expect(planned).toMatchObject({ added: '2…a6 3.c3', line: '1.e4 c5 2.Nf3 a6 3.c3', title: 'Added in Review · 2…a6 3.c3' })
    expect(planned.notes).toEqual([{ kind: 'chapters', title: 'Added in Review · 2…a6 3.c3' }])
    // Viewing a plan (or cancelling it) writes nothing.
    expect(await raw.entries()).toEqual(before)

    await applyAddition(kv, planned)
    const text = (await readText(kv, 'practice', slot))!
    expect(text.startsWith(STUDY.trimEnd() + '\n\n')).toBe(true)
    expect(text.slice(STUDY.trimEnd().length)).toBe(
      '\n\n[Event "OpenMoves addition"]\n[ChapterName "Added in Review · 2…a6 3.c3"]\n\n1. e4 c5 2. Nf3 a6 3. c3 *\n',
    )
    const meta = (await readMeta(kv, 'practice', slot))!
    expect(meta).toMatchObject({ fileName: 'Mine.pgn', hash: hashText(text), size: text.length })
    expect(await readProgress(kv, slot)).toEqual(progress)
    expect(await raw.get(slotKey('practice', slot, 'summary'))).toBeUndefined()
    expect((await readSettings(kv, slot)).chapters).toEqual([1, 2])

    const after = rep(text)
    expect(after.titles).toEqual(['Ruy', 'Sicilian', 'Added in Review · 2…a6 3.c3'])
    expect(chapterTitles(after.games).slice(0, 2)).toEqual(chapterTitles(rep(STUDY).games))
    for (const key of liveKeys(rep(STUDY))) expect(liveKeys(after).has(key)).toBe(true)
    const deviation = keyAfter('e4 c5 Nf3 a6', text)
    const lines = buildLines(after, { color: 'w', maxMove: null, chapters: [1, 2] })
    expect(lines.some((l) => l.cards.includes(deviation + '|c3'))).toBe(true)
    for (const key of await raw.keys()) expect(entryCategory(key)).not.toBe('unknown')
  })

  it('leaves an unrestricted chapter selection alone and notes a depth limit', async () => {
    const { kv } = await setup()
    await saveSettings(kv, slot, { ...DEFAULT_PRACTICE, chapters: null, maxMove: 2 })
    const planned = await plan(kv, sicilian)
    expect(planned.notes).toEqual([{ kind: 'depth', maxMove: 2 }])
    expect(slotKey('practice', slot, 'settings') in planned.entries).toBe(false)
    await applyAddition(kv, planned)
    expect(await readSettings(kv, slot)).toMatchObject({ chapters: null, maxMove: 2 })
  })

  it('reports duplicates, adds a second choice explicitly and notes transpositions', async () => {
    const { kv } = await setup()
    await applyAddition(kv, await plan(kv, sicilian))
    const again = await planAddition(kv, slot, sicilian)
    expect(again).toMatchObject({ kind: 'duplicate' })
    const second = await plan(kv, { ...sicilian, response: 'd4' })
    expect(second).toMatchObject({ added: '3.d4', notes: [{ kind: 'second-choice', existing: ['c3'] }] })

    const transposing = '1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n\n1. e4 e5 2. Bc4 Nf6 3. Nf3 *\n'
    const other = await setup(transposing, { color: 'w', id: '0000000000000002' })
    const t = await plan(other.kv, { before: keyAfter('e4 e5 Nf3', transposing), deviation: 'Nf6', response: 'Bc4' },
      { color: 'w', id: '0000000000000002' })
    expect(t.notes).toContainEqual({ kind: 'transposes' })
  })

  it('refuses illegal moves, positions outside the repertoire and the wrong side, without writing', async () => {
    const { raw, kv } = await setup()
    const before = await raw.entries()
    const fail = async (request: ResponseRequest, message: string) => {
      const result = await planAddition(kv, slot, request)
      expect(result.kind).toBe('error')
      expect(result.kind === 'error' && result.message).toContain(message)
    }
    await fail({ ...sicilian, response: 'O-O' }, 'That response is not a legal move here.')
    await fail({ ...sicilian, response: 'e2e5' }, 'That response is not a legal move here.')
    await fail({ ...sicilian, deviation: 'e4' }, 'The opponent’s move is not legal here.')
    await fail({ ...sicilian, before: positionKey('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1') },
      'This position is not in the repertoire.')
    await fail({ before: keyAfter('e4 c5'), deviation: 'Nf3', response: 'a6' }, 'The deviation must be your opponent’s move.')
    expect(await raw.entries()).toEqual(before)
    expect((await planAddition(kv, { color: 'w', id: 'ffffffffffffffff' }, sicilian))).toMatchObject({ kind: 'error' })
  })

  it('accepts a response in UCI notation, including a FEN start with Black to move', async () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const text = `[Event "From e4"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n1... c5 2. Nf3 d6 *\n`
    const black: Slot = { color: 'b', id: '0000000000000003' }
    const { kv } = await setup(text, black)
    const after = rep(text).roots[0].pos.moves[0].pos.key
    const planned = await plan(kv, { before: after, deviation: 'c3', response: 'd7d5' }, black)
    expect(planned).toMatchObject({ added: '2.c3 d5', line: '1…c5 2.c3 d5' })
    await applyAddition(kv, planned)
    const saved = (await readText(kv, 'practice', black))!
    expect(saved).toContain(`[SetUp "1"]\n[FEN "${fen}"]\n\n1... c5 2. c3 d5 *`)
    const r = rep(saved)
    expect(r.roots).toHaveLength(1)
    expect(buildLines(r, { color: 'b', maxMove: null, chapters: null }).some((l) => l.moves.at(-1)!.san === 'd5')).toBe(true)
  })

  it('refuses to append after an unterminated comment instead of hiding the move in it', async () => {
    const broken = '1. e4 c5 2. Nf3 d6 { unfinished note'
    const { raw, kv } = await setup(broken)
    const before = await raw.entries()
    const result = await planAddition(kv, slot, { before: keyAfter('e4 c5 Nf3', broken), deviation: 'a6', response: 'c3' })
    expect(result).toMatchObject({ kind: 'error' })
    expect(result.kind === 'error' && result.message).toContain('without changing the saved PGN')
    expect(await raw.entries()).toEqual(before)
  })
})

describe('storage safety', () => {
  it('refuses to apply a plan when the repertoire changed after planning', async () => {
    const { kv } = await setup()
    const planned = await plan(kv, sicilian)
    await saveSettings(kv, slot, { ...DEFAULT_PRACTICE, chapters: [0] })
    await expect(applyAddition(kv, planned)).rejects.toThrow('This repertoire changed in the meantime')
    expect(await readText(kv, 'practice', slot)).toBe(STUDY)
    expect((await readSettings(kv, slot)).chapters).toEqual([0])
  })

  it('changes nothing when the write fails', async () => {
    const { raw, kv } = await setup()
    const planned = await plan(kv, sicilian)
    const before = await raw.entries()
    const failing: KV = { ...kv, put: async () => { throw new DOMException('Quota exceeded', 'QuotaExceededError') } }
    await expect(applyAddition(failing, planned)).rejects.toThrow('Quota exceeded')
    expect(await raw.entries()).toEqual(before)
  })

  it('cannot write into data another tab restored or deleted, and backups carry the addition', async () => {
    const { raw, kv } = await setup()
    const backup = parseBackup(backupParts(await makeBackup(raw, null)).join(''))
    const other = await tab(raw)

    // A plan made here, then another tab restores a backup with the same content: the
    // data looks unchanged, but it is a new generation, so the write is refused.
    const planned = await plan(kv, sicilian)
    await restoreBackup(other.changes, null, backup)
    await expect(applyAddition(kv, planned)).rejects.toThrow(StaleDataError)
    expect(await readText(raw, 'practice', slot)).toBe(STUDY)

    // A tab opened after the restore adds the move; a backup made afterwards carries it.
    const current = await tab(raw)
    await expect(applyAddition(other.kv, await plan(other.kv, sicilian))).rejects.toThrow(StaleDataError)
    await applyAddition(current.kv, await plan(current.kv, sicilian))
    const added = (await readText(raw, 'practice', slot))!
    expect(added).not.toBe(STUDY)
    const withAddition = await makeBackup(raw, null)
    expect(withAddition.data[slotKey('practice', slot, 'text')]).toBe(added)
    // Restoring the older backup puts the earlier text back.
    const third = await tab(raw)
    await restoreBackup(third.changes, null, backup)
    expect(await readText(raw, 'practice', slot)).toBe(STUDY)

    // Deleting everything leaves nothing for a stale tab to write back.
    const fresh = await tab(raw)
    const again = await plan(fresh.kv, sicilian)
    const last = await tab(raw)
    await deleteAllData(last.changes, null)
    await expect(applyAddition(fresh.kv, again)).rejects.toThrow()
    expect((await raw.keys()).filter((key) => entryCategory(key) !== 'internal')).toEqual([])
  })
})

// ---- reduced copies --------------------------------------------------------------------

const FULL = '[Event "Main"]\n\n1. e4 c5 2. Nf3 d6 (2... Nc6 3. Bb5) (2... e6 3. d4) 3. d4 cxd4 4. Nxd4 *\n\n' +
  '[Event "Other"]\n\n1. d4 d5 2. c4 *\n'

function reduced(color: 'w' | 'b' = 'w') {
  const full = rep(FULL)
  const nc6 = full.positions.find((p) => p.key === keyAfter('e4 c5 Nf3', FULL))!.moves.find((m) => m.san === 'Nc6')!
  setMove(full, nc6, false)
  const d4 = full.roots[0].pos.moves.find((m) => m.san === 'd4')!
  full.positions.find((p) => p.key === d4.pos.key)!.reviewed = true
  const all = visibleBranches(full, 'all', color)
  const state: ReduceState = {
    format: 2, hash: hashText(FULL), nodeCount: full.nodes.length, filter: 'mine', order: 'depth',
    currentId: d4.pos.id, atEnd: false,
    disabled: full.nodes.filter((n) => !n.enabled).map((n) => n.id),
    reviewed: full.positions.filter((p) => p.reviewed).map((p) => p.id),
    savedAt: 1,
    summary: { reviewed: all.filter((b) => b.reviewed).length, branches: all.length, lines: 0, originalLines: full.original.lines },
  }
  const text = exportPgn(full, { mode: 'chapters', comments: true, nags: true }, 'Main').text
  const chapters = chapterSurvival(full).flatMap((keep, i) => (keep ? [i] : []))
  return { full, state, text, chapters }
}

describe('reduced copies', () => {
  it('adds the move to the playable copy and its Reduce source, carrying switches by path', async () => {
    const { state, text, chapters } = reduced()
    const raw = memoryKV(true)
    const { kv } = await tab(raw)
    await saveFile(kv, 'practice', slot, 'Main-reduced.pgn', text, 'feedfeedfeedfeed', { original: { text: FULL, chapters }, state })
    const request = { before: keyAfter('e4 c5 Nf3', FULL), deviation: 'a6', response: 'c3' }
    const planned = await plan(kv, request)
    expect(planned.notes).toEqual([{ kind: 'reduced' }])
    await applyAddition(kv, planned)

    const playable = (await readText(kv, 'practice', slot))!
    const source = (await readPracticeSource(kv, slot))!
    const next = (await readReduceState(kv, slot, 'practice'))!
    expect(playable.startsWith(text.trimEnd())).toBe(true)
    expect(source.text.startsWith(FULL.trimEnd())).toBe(true)
    expect(source.chapters).toEqual([...chapters, 2])
    expect((await readMeta(kv, 'practice', slot))!.reducedFrom).toBe('feedfeedfeedfeed')
    expect(next).toMatchObject({ format: 2, hash: hashText(source.text), filter: 'mine', order: 'depth', atEnd: false })

    const after = rep(source.text)
    expect(next.nodeCount).toBe(after.nodes.length)
    for (const id of next.disabled) after.nodes[id].enabled = false
    syncPositions(after)
    // The switched-off reply stays off and the new line is on.
    const at = after.positions.find((p) => p.key === request.before)!
    expect(at.moves.find((m) => m.san === 'Nc6')!.enabled).toBe(false)
    expect(at.moves.find((m) => m.san === 'a6')!.enabled).toBe(true)
    expect(after.positions[next.currentId!].key).toBe(rep(FULL).roots[0].pos.moves.find((m) => m.san === 'd4')!.pos.key)
    expect(next.reviewed.map((id) => after.positions[id].key)).toEqual([after.positions[next.currentId!].key])
    // Saving again from Reduce would keep exactly what Practice now has.
    const exported = rep(exportPgn(after, { mode: 'chapters', comments: true, nags: true }, 'Main').text)
    expect([...liveKeys(exported)].sort()).toEqual([...liveKeys(rep(playable))].sort())
  })

  it('leaves a reply you switched off in Reduce to Reduce', async () => {
    const { state, text, chapters } = reduced()
    const raw = memoryKV(true)
    const { kv } = await tab(raw)
    await saveFile(kv, 'practice', slot, 'Main-reduced.pgn', text, undefined, { original: { text: FULL, chapters }, state })
    const before = await raw.entries()
    const result = await planAddition(kv, slot, { before: keyAfter('e4 c5 Nf3', FULL), deviation: 'Nc6', response: 'd4' })
    expect(result).toMatchObject({ kind: 'error' })
    expect(result.kind === 'error' && result.message).toContain('switched off in Reduce')
    expect(await raw.entries()).toEqual(before)
  })

  it('refuses switches that no longer match their source', async () => {
    const { state, text, chapters } = reduced()
    const raw = memoryKV(true)
    const { kv } = await tab(raw)
    await saveFile(kv, 'practice', slot, 'Main-reduced.pgn', text, undefined, { original: { text: FULL, chapters }, state: { ...state, hash: 'x' } })
    expect(await planAddition(kv, slot, { before: keyAfter('e4 c5 Nf3', FULL), deviation: 'a6', response: 'c3' }))
      .toMatchObject({ kind: 'error' })
  })

  it('notes that a linked copy without its source would be replaced by an update from Reduce', async () => {
    const { text } = reduced()
    const raw = memoryKV(true)
    const { kv } = await tab(raw)
    await saveFile(kv, 'practice', slot, 'Main-reduced.pgn', text, 'legacy')
    expect((await plan(kv, { before: keyAfter('e4 c5 Nf3', FULL), deviation: 'a6', response: 'c3' })).notes)
      .toEqual([{ kind: 'linked' }])
  })

  it('maps older saves that stored tree node ids for the review place', () => {
    const { full, state } = reduced()
    const old: ReduceState = {
      ...state, format: undefined,
      reviewed: [full.roots[0].children[0].id], currentId: full.roots[0].children[0].id,
    }
    const next = rep(FULL + '\n\n[Event "X"]\n\n1. a3 *\n')
    const fresh = rep(FULL)
    for (const id of old.disabled) fresh.nodes[id].enabled = false
    syncPositions(fresh)
    const mapped = remapReduceState(old, fresh, next, 'h', 'w')
    expect(mapped.format).toBeUndefined()
    expect(next.nodes[mapped.currentId!].san).toBe(full.roots[0].children[0].san)
    expect(mapped.disabled.map((id) => next.nodes[id].san)).toEqual(old.disabled.map((id) => full.nodes[id].san))
  })
})

// Two tabs saving at the same moment. The other tab's write is placed deterministically
// after this tab's last read and before its write: the window that a separate
// "check, then write" leaves open.
function interleave(kv: KV, other: () => Promise<unknown>, when: (options?: PutOptions) => boolean = (o) => !!o?.match) {
  let fired = false
  return new Proxy(kv, {
    get(target, prop) {
      if (prop === 'put') {
        return async (entries: Record<string, unknown>, options?: PutOptions) => {
          if (!fired && when(options)) {
            fired = true
            await other()
          }
          return target.put(entries, options)
        }
      }
      const value = Reflect.get(target, prop)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

describe('another tab saving at the same time', () => {
  const OTHER = '[Event "Other"]\n\n1. d4 d5 2. c4 *\n'

  it('keeps a settings change saved by another tab between the check and the write', async () => {
    const { raw, kv, progress } = await setup()
    await saveSettings(kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: null })
    const planned = await plan(kv, sicilian)
    expect(slotKey('practice', slot, 'settings') in planned.entries).toBe(true)
    const other = await tab(raw)
    const racing = interleave(kv, () => saveSettings(other.kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: 6 }))
    await expect(applyAddition(racing, planned)).rejects.toThrow('This repertoire changed in the meantime. Nothing was changed. Try again.')
    expect(await readSettings(kv, slot)).toMatchObject({ chapters: [1], maxMove: 6 })
    expect(await readText(kv, 'practice', slot)).toBe(STUDY)
    expect(await readProgress(kv, slot)).toEqual(progress)
    // A conflict is not a stale tab: this tab can plan again and keeps both changes.
    await applyAddition(kv, await plan(kv, sicilian))
    expect(await readSettings(kv, slot)).toMatchObject({ chapters: [1, 2], maxMove: 6 })
  })

  it('keeps a file another tab replaces between the check and the write', async () => {
    const { raw, kv } = await setup()
    const planned = await plan(kv, sicilian)
    const other = await tab(raw)
    const racing = interleave(kv, () => saveFile(other.kv, 'practice', slot, 'Other.pgn', OTHER))
    await expect(applyAddition(racing, planned)).rejects.toThrow('This repertoire changed in the meantime')
    expect(await readText(kv, 'practice', slot)).toBe(OTHER)
    expect((await readMeta(kv, 'practice', slot))!.fileName).toBe('Other.pgn')
  })

  it('keeps a Reduce update another tab saves between the check and the write', async () => {
    const { state, text, chapters } = reduced()
    const raw = memoryKV(true)
    const { kv } = await tab(raw)
    await saveFile(kv, 'practice', slot, 'Main-reduced.pgn', text, 'feedfeedfeedfeed', { original: { text: FULL, chapters }, state })
    const planned = await plan(kv, { before: keyAfter('e4 c5 Nf3', FULL), deviation: 'a6', response: 'c3' })
    const other = await tab(raw)
    const update = { ...state, atEnd: true }
    const racing = interleave(kv, () =>
      saveFile(other.kv, 'practice', slot, 'Main-reduced.pgn', text, 'feedfeedfeedfeed', { original: { text: FULL, chapters }, state: update }))
    await expect(applyAddition(racing, planned)).rejects.toThrow('This repertoire changed in the meantime')
    expect(await readReduceState(kv, slot, 'practice')).toEqual(update)
    expect(await readText(kv, 'practice', slot)).toBe(text)
    expect((await readPracticeSource(kv, slot))!.text).toBe(FULL)
  })

  it('shows the window this closes: the same interleaving loses the other tab’s change without the check', async () => {
    const { raw, kv } = await setup()
    await saveSettings(kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: null })
    const planned = await plan(kv, sicilian)
    const other = await tab(raw)
    // What a check followed by a separate plain write does.
    const racing = interleave(kv, () => saveSettings(other.kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: 6 }), () => true)
    await racing.put(planned.entries)
    expect((await readSettings(kv, slot)).maxMove).toBeNull()
  })

  it('still refuses a stale tab first, and writes nothing on a conflict', async () => {
    const raw = memoryKV(true)
    await raw.put({ a: { x: 1, y: [1, 2] }, b: 'text', gen: 'g1' })
    // Same content, other key order, an undefined key, and an absent key matched by undefined.
    await raw.put({ c: 1 }, { match: { a: { y: [1, 2], x: 1, z: undefined }, b: 'text', missing: undefined } })
    expect(await raw.get('c')).toBe(1)
    await expect(raw.put({ c: 2, d: 3 }, { match: { a: { x: 1, y: [1, 2, 3] } } })).rejects.toBeInstanceOf(ConflictError)
    await expect(raw.put({ c: 2 }, { match: { missing: 'something' } })).rejects.toBeInstanceOf(ConflictError)
    await expect(raw.put({ c: 2 }, { match: { b: undefined } })).rejects.toBeInstanceOf(ConflictError)
    expect([await raw.get('c'), await raw.get('d')]).toEqual([1, undefined])
    await expect(raw.put({ c: 2 }, { expect: { key: 'gen', value: 'g0' }, match: { b: 'other' } })).rejects.toBeInstanceOf(StaleDataError)
    expect(await raw.get('c')).toBe(1)
  })

  it('compares stored values by content', () => {
    expect(sameStoredValue({ a: [1, { b: 'x' }], c: null }, { c: null, a: [1, { b: 'x' }] })).toBe(true)
    expect(sameStoredValue({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(sameStoredValue(Number.NaN, Number.NaN)).toBe(true)
    expect(sameStoredValue(undefined, null)).toBe(false)
    expect(sameStoredValue([1, 2], { 0: 1, 1: 2 })).toBe(false)
    expect(sameStoredValue({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
    expect(sameStoredValue('1', 1)).toBe(false)
    // Anything else (dates, maps) only matches itself: a spurious conflict, never a missed one.
    expect(sameStoredValue(new Date(0), new Date(0))).toBe(false)
  })
})
