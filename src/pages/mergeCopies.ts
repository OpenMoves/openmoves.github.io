// Versions before 18 December 2026 kept a repertoire added to Study from Reduce twice: the file in
// Reduce, and a Study copy linked to it. This joins such pairs into the Study one, which holds the
// whole file, the moves Study uses and Reduce's unsaved changes.

import { hashText, parseCached, type LoadedDoc } from '../doc'
import { buildRepertoire, chapterSurvival, getLive, syncPositions, type Repertoire, type RNode } from '../repertoire'
import { slotKey, type Slot } from '../storage/keys'
import type { KV } from '../storage/kv'
import {
  intactReview, listSlots, writeIfUnchanged, type PracticeSource, type ReduceState, type SlotMeta,
} from '../storage/slots'
import { applyReduceState, reductionState } from './actions'

/** The ending of a name Study gave a copy, such as "Caro-Kann-reduced.pgn". */
const REDUCED = /(?:-reduced| \(reduced\))(?: \(\d+\))?(?:\.(?:pgn|txt))?$/i

const build = async (text: string) => buildRepertoire((await parseCached(text)).games)
/** Switches belong to a move in a position, whatever the move order before. */
const moveOf = (n: RNode) => (n.parent ? `${n.parent.pos.key} ${n.san}` : n.pos.key)
const livePositions = (rep: Repertoire) => [...getLive(rep).order.map((p) => p.key)].sort().join('\n')
const stateOf = (slot: Slot, rep: Repertoire, text: string, at: Parameters<typeof reductionState>[1]) =>
  reductionState({ slot, rep, hash: hashText(text) } as LoadedDoc, at)

export async function mergeStudyCopies(kv: KV): Promise<void> {
  const copies = await listSlots(kv, 'practice')
  for (const { slot } of await listSlots(kv, 'reduce')) {
    const linked = copies.filter((c) => c.slot.color === slot.color && c.meta.reducedFrom === (slot.id ?? 'legacy'))
    // The newest copy is the one Reduce updated. Older ones only need their own whole file.
    for (const copy of linked.reverse()) await join(kv, slot, copy.slot, copy === linked.at(-1))
  }
}

async function join(kv: KV, from: Slot, copy: Slot, newest: boolean): Promise<void> {
  await writeIfUnchanged(kv, async (read) => {
    const [meta, text, stored] = await Promise.all([
      read<SlotMeta>(slotKey('reduce', from, 'meta')), read<string>(slotKey('reduce', from, 'text')),
      read<ReduceState>(slotKey('reduce', from, 'state')),
    ])
    const [copyMeta, playable, source, saved] = await Promise.all([
      read<SlotMeta>(slotKey('practice', copy, 'meta')), read<string>(slotKey('practice', copy, 'text')),
      read<PracticeSource>(slotKey('practice', copy, 'original')), read<ReduceState>(slotKey('practice', copy, 'state')),
    ])
    if (!meta || text === undefined || !copyMeta || playable === undefined || (source && !newest)) return { result: undefined }
    const entries: Record<string, unknown> = {}
    let draft = stored && intactReview(stored, meta.hash) ? stored : undefined
    let same = true
    if (!source) {
      const whole = await studied(text, playable)
      same = !!whole
      if (whole) {
        const chapters = chapterSurvival(whole).flatMap((keep, i) => (keep ? [i] : []))
        const games = (await parseCached(playable)).games.length
        entries[slotKey('practice', copy, 'original')] = { text, chapters: chapters.length === games ? chapters : null }
        entries[slotKey('practice', copy, 'state')] = stateOf(copy, whole, text, null)
      }
    } else if (source.text !== text) {
      draft = saved && (await carriedOver(copy, text, draft, source.text, saved))
      same = !!draft
    }
    if (!same) {
      // Not the same repertoire any more: two separate ones from now on.
      const { reducedFrom: _, ...unlinked } = copyMeta
      return { entries: { [slotKey('practice', copy, 'meta')]: unlinked }, result: undefined }
    }
    if (newest) {
      const fileName = typeof copyMeta.fileName === 'string' && !REDUCED.test(copyMeta.fileName) ? copyMeta.fileName : meta.fileName
      entries[slotKey('practice', copy, 'meta')] = { ...copyMeta, fileName }
      entries[slotKey('practice', copy, 'draft')] = draft
      for (const part of ['meta', 'text', 'state'] as const) entries[slotKey('reduce', from, part)] = undefined
    }
    return { entries, result: undefined }
  })
}

const comments = (rep: Repertoire) =>
  new Set(rep.nodes.flatMap((n) => n.sources.flatMap((s) => [...s.commentsBefore, ...s.commentsAfter])))

/** The whole file with only the moves Study uses on. Null when Study has others, or other comments. */
async function studied(text: string, playable: string): Promise<Repertoire | null> {
  const [whole, used] = await Promise.all([build(text), build(playable)])
  const kept = new Set(used.nodes.map(moveOf))
  const reached = new Set(used.positions.map((p) => p.key))
  // Off where it leaves the moves Study uses. What follows there comes back with it.
  for (const n of whole.nodes) n.enabled = !n.parent || !reached.has(n.parent.pos.key) || kept.has(moveOf(n))
  syncPositions(whole)
  const all = comments(whole)
  return livePositions(whole) === livePositions(used) && [...comments(used)].every((c) => all.has(c)) ? whole : null
}

/**
 * Reduce's switches for the Study copy's file, which also has the responses added in Review. Those
 * keep their own. Undefined when Reduce has moves that file doesn't.
 */
async function carriedOver(slot: Slot, text: string, state: ReduceState | undefined, into: string, saved: ReduceState) {
  const [here, there] = await Promise.all([build(text), build(into)])
  const at = state && applyReduceState(here, state, state.hash)
  const place = applyReduceState(there, saved, hashText(into))
  const moves = new Map(here.nodes.map((n) => [moveOf(n), n]))
  const all = new Set(there.nodes.map(moveOf))
  if (!place || ![...moves.keys()].every((move) => all.has(move))) return undefined
  for (const n of there.nodes) n.enabled = moves.get(moveOf(n))?.enabled ?? n.enabled
  const cut = new Set([...(here.depth?.cut ?? [])].map(moveOf))
  there.depth = here.depth && { ...here.depth, cut: new Set(there.nodes.filter((n) => cut.has(moveOf(n)))) }
  const positions = new Map(here.positions.map((p) => [p.key, p]))
  for (const p of there.positions) {
    const own = positions.get(p.key)
    p.reviewed ||= !!own?.reviewed
    p.decided = own ? own.decided : p.decided
  }
  syncPositions(there)
  const current = at?.currentId != null ? here.positions[at.currentId].key : null
  return stateOf(slot, there, into, { ...(at || place), currentId: there.positions.find((p) => p.key === current)?.id ?? null })
}
