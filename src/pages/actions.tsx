// Adding, opening and managing saved repertoires in both tools.

import { startTransition, useCallback, useEffect, useRef, useState } from 'react'
import { guessSide, hashText, parseCached, unusable, type LoadedDoc } from '../doc'
import { exportPgn, reducedFileName } from '../export'
import { fetchStudy, parseStudyLink, studyFileName } from '../lichess'
import { readPgnFile } from '../load'
import { pastedFileName } from '../pgn/headers'
import type { Color, ParseResult } from '../pgn/types'
import { additionsDroppedBy } from '../practice/addResponse'
import { buildLines } from '../practice/lines'
import type { Progress } from '../practice/srs'
import { buildRepertoire, chapterSurvival, DEFAULT_FILTER, markChanged, reductionSummary, savedIds, setMove, syncPositions, type PNode, type Repertoire, type RNode } from '../repertoire'
import { navigate } from '../router'
import { newSlot, PRACTICE_DEFAULTS_KEY } from '../storage/keys'
import { sameStoredValue } from '../storage/kv'
import {
  clearSlot,
  intactReview,
  listSlots,
  readDraft,
  readMeta,
  readPracticeSource,
  readProgress,
  readReduceState,
  readSettings,
  readText,
  saveFile,
  saveReduceState,
  slotKey,
  store,
  type PracticeSettings,
  type ReduceState,
  type Slot,
  type SlotInfo,
  type Tool,
} from '../storage/slots'
import { ask, confirm } from '../ui/dialogs'
import { repertoireName, sideName } from '../ui/format'
import type { ReviewPosition } from '../ui/ReviewScreen'

// ---- start pages ----------------------------------------------------------------------

/** The saved repertoires. Reduce has those added only there first, then all of Study's. */
const listRepertoires = async (tool: Tool) => [
  ...(tool === 'reduce' ? await listSlots(store(), 'reduce') : []),
  ...(await listSlots(store(), 'practice')),
]

/** A page's repertoires. When `tool` changes, the last page's stay (`shown` says whose) until these are read. */
export function useSlotInfos(tool: Tool | null) {
  const [list, setList] = useState<{ shown: Tool; infos: SlotInfo[] }>()
  const [failed, setFailed] = useState(false)
  const request = useRef(0)
  const wanted = useRef(tool)
  const shown = useRef<Tool>(undefined)
  const refresh = useCallback(async () => {
    // Asked by a change that ended after its page was left.
    if (!tool || tool !== wanted.current) return
    const current = ++request.current
    setFailed(false)
    try {
      const infos = await listRepertoires(tool)
      if (current !== request.current) return
      const show = () => setList({ shown: tool, infos })
      // Only from one page's list to the other's do the cards move.
      if (shown.current && shown.current !== tool) startTransition(show)
      else show()
      shown.current = tool
    } catch {
      // A failed read must never look like a new, empty library.
      if (current === request.current) setFailed(true)
    }
  }, [tool])
  useEffect(() => {
    wanted.current = tool
    void refresh()
    return () => {
      request.current++
    }
  }, [tool, refresh])
  return { ...list, failed, refresh }
}

export type Upload =
  | { kind: 'file'; file: File }
  | { kind: 'text' | 'paste'; text: string; name: string }
  | { kind: 'study'; url: string; chapterOnly: boolean }
  | { kind: 'reduce'; slot: Slot }

async function readSource(source: Exclude<Upload, { kind: 'reduce' }>, signal: AbortSignal) {
  if (source.kind === 'file') return { text: await readPgnFile(source.file), name: source.file.name }
  if (source.kind !== 'study') return { text: source.text, name: source.name }
  const link = parseStudyLink(source.url)
  if (!link) throw new Error('Use a Lichess study link or an 8-character study ID.')
  const study = source.chapterOnly ? link : { studyId: link.studyId }
  return { text: await fetchStudy(study, signal), study }
}

function uniqueName(infos: SlotInfo[], color: Color, fileName: string) {
  const names = new Set(infos.filter((i) => i.slot.color === color).map((i) => i.meta.fileName))
  if (!names.has(fileName)) return fileName
  const ext = fileName.match(/\.(pgn|txt)$/i)?.[0] ?? ''
  const base = fileName.slice(0, fileName.length - ext.length)
  let n = 2
  while (names.has(`${base} (${n})${ext}`)) n++
  return `${base} (${n})${ext}`
}

/** One import per panel. Navigating away cancels the download and any pending parse result. */
export function useSlotUpload(tool: Tool) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const cancel = () => {
    running.current?.abort()
    running.current = null
    setBusy('')
    setError('')
  }

  const upload = async (color: Color, source: Upload, replace?: SlotInfo) => {
    if (running.current) return
    const controller = new AbortController()
    const { signal } = controller
    running.current = controller
    setError('')
    setBusy(source.kind === 'study' ? 'Downloading study…' : 'Reading…')
    const onProgress = (f: number) => {
      if (!signal.aborted) setBusy(`Reading… ${Math.round(f * 100)}%`)
    }
    try {
      if (source.kind === 'reduce') {
        const opened = await openReduce(source.slot, onProgress)
        if (signal.aborted) return
        if (!opened || 'error' in opened) throw new Error(opened?.error ?? 'Couldn’t open this repertoire.')
        await commitReduction(opened.doc, reductionState(opened.doc, opened.initial), undefined, signal)
        return
      }

      const file = await readSource(source, signal)
      const { text } = file
      if (signal.aborted) return
      setBusy('Reading…')
      const hash = hashText(text)
      const parsed = await parseCached(text, hash, onProgress)
      if (signal.aborted) return
      const problem = unusable(parsed)
      if (problem) throw new Error(problem)
      let name = file.study ? studyFileName(file.study, parsed.games[0]) : file.name
      if (source.kind === 'paste') name = pastedFileName(parsed.games, source.name)

      const side = await chooseSide(color, parsed)
      if (!side || signal.aborted) return
      // Switching sides always adds a new repertoire. Only an explicit Replace targets an existing one.
      const existing = side === color ? replace : undefined
      const slot = existing?.slot ?? newSlot(side)
      // The file the person agreed to replace (null: an empty slot). If another tab
      // changes it before the write, nothing is saved.
      let expected: string | null = null
      if (existing) {
        const confirmed = await confirmReplace(tool, slot, name, hash, text)
        if (!confirmed) return
        expected = confirmed.hash
      } else name = uniqueName(await listRepertoires(tool), side, name)
      if (signal.aborted) return
      await saveFile(store(), tool, slot, name, text, undefined, undefined, expected)
      if (!signal.aborted) navigate({ page: tool, ...slot })
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message)
    } finally {
      if (running.current === controller) {
        running.current = null
        if (!signal.aborted) setBusy('')
      }
    }
  }
  return { busy, error, upload, cancel, clearError: () => setError('') }
}

/** When a file looks like the other side's repertoire, asks which slot it belongs in. */
async function chooseSide(color: Color, parsed: ParseResult): Promise<Color | null> {
  const guess = guessSide(parsed)
  if (!guess || guess.color === color) return color
  const looks = guess.color
  const id = await ask({
    title: 'Which side do you play?',
    body:
      guess.how === 'tag' ? (
        <p>The PGN opens from {sideName(looks)}’s side.</p>
      ) : (
        <p>
          Most branches in this PGN are {sideName(looks === 'w' ? 'b' : 'w')} moves, so it looks like a {sideName(looks)}{' '}
          repertoire.
        </p>
      ),
    choices: [
      { id: 'cancel', label: 'Cancel', kind: 'ghost' },
      { id: 'keep', label: `Keep as ${sideName(color)}` },
      { id: 'switch', label: `Add for ${sideName(looks)}`, kind: 'primary' },
    ],
  })
  return id === 'keep' ? color : id === 'switch' ? looks : null
}

/**
 * What replacing a Study repertoire's file loses besides its old moves: the lines kept for
 * Reduce (its full source and switches), when any move is switched off, and the responses
 * added in Review that the new file doesn't have.
 */
export async function replaceLosses(slot: Slot, text: string): Promise<{ switchedOff: boolean; added: string[] }> {
  const kv = store()
  const [source, state, current] = await Promise.all([
    readPracticeSource(kv, slot),
    readReduceState(kv, slot, 'practice'),
    readText(kv, 'practice', slot),
  ])
  const base = source?.text ?? current
  return {
    switchedOff: !!source && !!state?.disabled.length,
    added: base ? await additionsDroppedBy(base, text) : [],
  }
}

/** The hash of the file being replaced (null when the slot is empty), or null to cancel. */
async function confirmReplace(
  tool: Tool,
  slot: Slot,
  fileName: string,
  hash: string,
  text: string,
): Promise<{ hash: string | null } | null> {
  const meta = await readMeta(store(), tool, slot)
  if (!meta || meta.hash === hash) return { hash: meta?.hash ?? null }
  const lost = tool === 'practice' ? await replaceLosses(slot, text) : { switchedOff: false, added: [] }
  const ok = await confirm({
    title: 'Replace repertoire?',
    body: (
      <>
        <p>
          <strong>{fileName}</strong> will replace <strong>{meta.fileName}</strong>.{' '}
          {tool === 'reduce' ? 'Edits and review progress will reset.' : 'Shared moves keep their progress.'}
        </p>
        {lost.switchedOff && <p>Moves switched off in Reduce aren’t kept. The new file is studied in full.</p>}
        {lost.added.length > 0 && (
          <p>
            {lost.added.length === 1 ? 'A response added in Review isn’t' : `${lost.added.length} responses added in Review aren’t`}{' '}
            in the new file and will be removed: {lost.added.join(', ')}.
          </p>
        )}
      </>
    ),
    ok: 'Replace',
    danger: tool === 'reduce' || lost.switchedOff || lost.added.length > 0,
  })
  return ok ? { hash: meta.hash } : null
}

/** Asks, then forgets a slot's file and everything saved about it. */
export async function removeSlot(tool: Tool, slot: Slot): Promise<boolean> {
  // What the person is shown. A file changed after this (in another tab) is kept.
  const stored = await store().get<unknown>(slotKey(tool, slot, 'meta'))
  const meta = await readMeta(store(), tool, slot)
  if (!meta) return false
  const ok = await confirm({
    title: 'Remove repertoire?',
    body: (
      <p>
        This deletes <strong>{meta.fileName}</strong> and its{' '}
        {tool === 'reduce' ? 'edits and review history' : 'Study progress'} from this browser.
      </p>
    ),
    ok: 'Remove',
    danger: true,
  })
  if (ok) await clearSlot(store(), tool, slot, { meta: stored })
  return ok
}

/** Capture the switches immediately, including changes still waiting for autosave. */
export function reductionState(doc: LoadedDoc, position: ReviewPosition | null): ReduceState {
  const { rep } = doc
  // Saved ids number moves in written order.
  const ids = savedIds(rep)
  const saved = (list: number[], by?: number[]) => (by ? list.map((id) => by[id]).sort((a, b) => a - b) : list)
  const at = position ?? { currentId: null, filter: DEFAULT_FILTER, atEnd: false }
  return {
    format: 2,
    hash: doc.hash,
    nodeCount: rep.nodes.length,
    ...at,
    currentId: at.currentId != null && ids ? ids.position[at.currentId] : at.currentId,
    disabled: saved(rep.nodes.filter((n) => !n.enabled).map((n) => n.id), ids?.node),
    reviewed: saved(rep.positions.filter((p) => p.reviewed).map((p) => p.id), ids?.position),
    decided: saved(rep.positions.filter((p) => p.decided).map((p) => p.id), ids?.position),
    ...(rep.depth && { depth: { max: rep.depth.max, cut: saved([...rep.depth.cut].map((n) => n.id).sort((a, b) => a - b), ids?.node) } }),
    savedAt: Date.now(),
    summary: reductionSummary(rep, doc.slot.color),
  }
}

interface SaveOptions {
  output?: string
  signal?: AbortSignal
  mode?: 'chapters' | 'merged'
  draft?: ReduceState
}

/**
 * Saves the moves kept in Reduce to Study, which reads only the playable PGN. The full source and
 * switches stay with it. One that is only in Reduce moves to Study. Then goes there.
 */
export async function commitReduction(
  doc: LoadedDoc, state: ReduceState, output?: string, signal?: AbortSignal, mode?: SaveOptions['mode'],
): Promise<void> {
  const slot = await saveReduction(doc, state, { output, signal, mode })
  if (slot && !signal?.aborted) navigate({ page: 'practice', ...slot })
}

/** Where it was saved, or undefined when it was stopped. */
async function saveReduction(
  doc: LoadedDoc, state: ReduceState, { output, signal, mode = 'chapters', draft }: SaveOptions,
): Promise<Slot | undefined> {
  if (!doc.original || state.hash !== hashText(doc.original) || state.nodeCount !== doc.rep.nodes.length) {
    throw new Error('The original repertoire changed. Reopen Reduce and try again.')
  }
  const { color } = doc.slot
  const text = output ?? exportPgn(doc.rep, { mode, comments: true, nags: true }, reducedFileName(doc.fileName)).text
  const chapters = mode === 'merged' ? null : chapterSurvival(doc.rep).flatMap((keep, i) => keep ? [i] : [])
  const reduction = { original: { text: doc.original, chapters }, state, draft }

  // Check the actual export before saving it. A legal prefix is useful for manual imports,
  // but a generated file must round-trip cleanly.
  const parsed = await parseCached(text)
  if (signal?.aborted) return
  if (parsed.warnings.length) {
    throw new Error(`Check the exported PGN. ${parsed.warnings[0].message}`)
  }
  if (unusable(parsed) || !buildLines(buildRepertoire(parsed.games), { color, maxMove: null, chapters: null }).length) {
    throw new Error(`Keep at least one playable move for ${sideName(color)} in Reduce, then try again.`)
  }

  let { slot } = doc
  if (doc.study) {
    const meta = await readMeta(store(), 'practice', slot)
    if (signal?.aborted) return
    if (meta?.hash !== doc.study.hash) throw new Error('This repertoire changed or was removed. Reopen it from Study.')
    // Checked again in the write itself: a response added meanwhile is never written over.
    await saveFile(store(), 'practice', slot, meta.fileName, text, meta.reducedFrom, reduction, meta.hash)
  } else {
    slot = newSlot(color)
    const name = uniqueName(await listSlots(store(), 'practice'), color, doc.fileName)
    if (signal?.aborted) return
    await saveFile(store(), 'practice', slot, name, text, doc.slot.id ?? 'legacy', reduction, null)
  }
  return slot
}

// ---- opening a slot -------------------------------------------------------------------

export type Opened<T> = T | { error: string } | null

const savedDepth = ({ depth }: ReduceState, nodes: RNode[]): Repertoire['depth'] =>
  depth ? { max: depth.max, cut: new Set(depth.cut.flatMap((id) => nodes[id] ?? [])) } : null

/** Applies saved review state to a freshly built repertoire (null when it doesn't fit). */
export function applyReduceState(rep: Repertoire, s: ReduceState, hash: string): ReviewPosition | null {
  if (s.hash !== hash || s.nodeCount !== rep.nodes.length) return null
  // Saved ids number moves in written order.
  const { nodes, positions } = savedIds(rep) ?? rep
  for (const id of s.disabled) if (nodes[id]) nodes[id].enabled = false
  syncPositions(rep)
  rep.depth = savedDepth(s, nodes)
  // Saves before positions were shared stored tree node ids.
  const positionOf = (id: number) => (s.format === 2 ? positions[id] : nodes[id]?.pos)
  for (const id of s.reviewed) {
    const p = positionOf(id)
    if (p) p.reviewed = true
  }
  for (const id of s.decided ?? []) {
    const p = positionOf(id)
    if (p) p.decided = true
  }
  const current = s.currentId != null ? (positionOf(s.currentId)?.id ?? null) : null
  return { currentId: current, filter: s.filter, order: s.order, atEnd: s.atEnd }
}

/** Shows in `rep` what another tab saved, keeping every edit made here after `sent`. Whether that changed anything. */
export function adoptReduceState(rep: Repertoire, sent: ReduceState, stored: ReduceState): boolean {
  const { nodes, positions } = savedIds(rep) ?? rep
  let changed = false
  const each = (list: 'disabled' | 'reviewed' | 'decided', set: (id: number, listed: boolean) => void) => {
    const before = new Set(sent[list])
    const now = new Set(stored[list])
    for (const id of new Set([...before, ...now])) {
      if (before.has(id) === now.has(id)) continue
      set(id, now.has(id))
      changed = true
    }
  }
  each('disabled', (id, off) => {
    if (nodes[id]) nodes[id].enabled = !off
  })
  if (!sameStoredValue(sent.depth, stored.depth)) {
    rep.depth = savedDepth(stored, nodes)
    changed = true
  }
  if (changed) markChanged(rep)
  for (const mark of ['reviewed', 'decided'] as const) each(mark, (id, on) => {
    if (positions[id]) positions[id][mark] = on
  })
  return changed
}

async function readSlotFile(tool: Tool, slot: Slot, onProgress?: (f: number) => void) {
  const kv = store()
  const meta = await readMeta(kv, tool, slot)
  const text = meta && (await readText(kv, tool, slot))
  if (!meta || text == null) return null
  const parsed = await parseCached(text, meta.hash, onProgress)
  return { meta, text, parsed, problem: unusable(parsed) }
}

/** The trimming review of a slot, with its saved progress applied. Null when the slot is empty. */
export async function openReduce(
  slot: Slot,
  onProgress?: (f: number) => void,
): Promise<Opened<{ doc: LoadedDoc; initial: ReviewPosition | null }>> {
  const file = await readSlotFile('reduce', slot, onProgress)
  if (!file) return null
  if (file.problem) return { error: file.problem }
  const rep = buildRepertoire(file.parsed.games)
  const saved = await readReduceState(store(), slot)
  const initial = saved ? applyReduceState(rep, saved, file.meta.hash) : null
  return {
    doc: { slot, original: file.text, fileName: file.meta.fileName, hash: file.meta.hash, rep, warnings: file.parsed.warnings },
    initial,
  }
}

/**
 * A Study repertoire's whole file, with the moves kept in Reduce since it was last saved there
 * (its draft), or the ones Study uses.
 */
export async function openPracticeReduction(
  slot: Slot,
  onProgress?: (f: number) => void,
  withDraft = true,
): Promise<Opened<{ doc: LoadedDoc; initial: ReviewPosition | null }>> {
  const file = await readSlotFile('practice', slot, onProgress)
  if (!file) return null
  if (file.problem) return { error: file.problem }
  const source = await readPracticeSource(store(), slot)
  const original = source?.text ?? file.text
  const hash = source ? hashText(original) : file.meta.hash
  const parsed = source ? await parseCached(original, hash, onProgress) : file.parsed
  const problem = unusable(parsed)
  if (problem) return { error: problem }
  const rep = buildRepertoire(parsed.games)
  let initial: ReviewPosition | null = null
  if (source) {
    const saved = await readReduceState(store(), slot, 'practice')
    initial = saved && intactReview(saved, hash) ? applyReduceState(rep, saved, hash) : null
    if (!initial || saved!.disabled.some((id) => !rep.nodes[id])) {
      return { error: 'The saved switches do not match this repertoire. Your Study lines are unchanged.' }
    }
  }
  const study = { hash: file.meta.hash, off: new Set(rep.nodes.filter((n) => !n.enabled)), depth: rep.depth }
  const draft = withDraft ? await readDraft(store(), slot, hash) : null
  if (draft?.nodeCount === rep.nodes.length) {
    for (const n of rep.nodes) n.enabled = true
    for (const p of rep.positions) p.reviewed = p.decided = false
    initial = applyReduceState(rep, draft, hash)
  }
  return {
    doc: { slot, fileName: file.meta.fileName, original, hash, study, rep, warnings: parsed.warnings },
    initial: initial && { ...initial, atEnd: false },
  }
}

/** A position of a Study repertoire in its whole file, with the moves Study uses switched on. */
export interface StudyPosition {
  doc: LoadedDoc
  initial: ReviewPosition | null
  node: PNode
}

/** To reduce one position without leaving Study. `key`: the position's. */
export async function openStudyPosition(slot: Slot, key: string): Promise<StudyPosition> {
  const opened = await openPracticeReduction(slot, undefined, false)
  if (!opened || 'error' in opened) throw new Error(opened?.error ?? 'This repertoire was removed in another tab.')
  const node = opened.doc.rep.positions.find((p) => p.key === key)
  if (!node) throw new Error('This repertoire changed in another tab. Reload to see it.')
  return { ...opened, node }
}

/** Saves the moves kept at that position to Study. What is unsaved in Reduce stays so, with the same moves kept here. */
export async function saveStudyPosition({ doc, initial, node }: StudyPosition): Promise<void> {
  const [source, draft, edited] = await Promise.all([
    readPracticeSource(store(), doc.slot), readDraft(store(), doc.slot, doc.hash), openPracticeReduction(doc.slot),
  ])
  if (!edited || 'error' in edited || edited.doc.study!.hash !== doc.study!.hash) {
    throw new Error('This repertoire changed in another tab. Nothing was saved. Reload and try again.')
  }
  const { rep } = edited.doc
  for (const move of node.moves) setMove(rep, rep.nodes[move.id], move.enabled)
  for (const position of [node, rep.positions[node.id]]) position.reviewed = position.decided = true
  await saveReduction(doc, reductionState(doc, initial), {
    mode: source && !source.chapters ? 'merged' : 'chapters',
    draft: draft ? reductionState(edited.doc, edited.initial) : undefined,
  })
}

/** The Study repertoire that one added from Reduce became. */
export const movedToStudy = async (slot: Slot): Promise<Slot | undefined> =>
  (await listSlots(store(), 'practice'))
    .find((i) => i.slot.color === slot.color && i.meta.reducedFrom === (slot.id ?? 'legacy'))?.slot

/** Takes a repertoire in Reduce back to the moves Study has, after asking. What you viewed stays viewed. */
export async function resetToStudy({ slot, meta }: SlotInfo): Promise<boolean> {
  const ok = await confirm({
    title: 'Reset to the Study version?',
    body: (
      <p>
        Your unsaved changes to <strong>{repertoireName(meta.fileName)}</strong> will be lost. Study stays as it is.
      </p>
    ),
    ok: 'Reset',
    danger: true,
  })
  if (!ok) return false
  const opened = await openPracticeReduction(slot)
  if (!opened || 'error' in opened) throw new Error('Couldn’t read this repertoire. Nothing was reset.')
  const { rep } = opened.doc
  const { hash, off, depth } = opened.doc.study!
  for (const n of rep.nodes) {
    if (n.enabled !== off.has(n)) continue
    n.enabled = !n.enabled
    if (n.parent) n.parent.pos.decided = false
  }
  rep.depth = depth
  markChanged(rep)
  await saveReduceState(store(), slot, reductionState(opened.doc, opened.initial), undefined, hash)
  return true
}

/** Adds a copy to Reduce, with the same moves kept, to work on separately. It isn't in Study. */
export async function duplicateReduce({ tool, slot, meta }: SlotInfo): Promise<boolean> {
  const opened = await (tool === 'reduce' ? openReduce : openPracticeReduction)(slot)
  if (!opened || 'error' in opened) throw new Error('Couldn’t read this repertoire. Nothing was duplicated.')
  const copy = newSlot(slot.color)
  await saveFile(store(), 'reduce', copy, uniqueName(await listRepertoires('reduce'), slot.color, meta.fileName), opened.doc.original!)
  await saveReduceState(store(), copy, reductionState(opened.doc, opened.initial))
  return true
}

export interface PracticeDoc extends LoadedDoc {
  settings: PracticeSettings
  progress: Progress
  /** The stored defaults for new repertoires when this was opened, to save them only over those. */
  defaults?: unknown
}

export async function openPractice(slot: Slot, onProgress?: (f: number) => void): Promise<Opened<PracticeDoc>> {
  const file = await readSlotFile('practice', slot, onProgress)
  if (!file) return null
  if (file.problem) return { error: file.problem }
  const kv = store()
  const [settings, progress, defaults] = await Promise.all([
    readSettings(kv, slot), readProgress(kv, slot), kv.get<unknown>(PRACTICE_DEFAULTS_KEY),
  ])
  return {
    slot,
    fileName: file.meta.fileName,
    hash: file.meta.hash,
    rep: buildRepertoire(file.parsed.games),
    warnings: file.parsed.warnings,
    settings,
    progress,
    defaults,
  }
}
