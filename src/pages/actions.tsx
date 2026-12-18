// Adding, opening and managing saved repertoires in both tools.

import { useCallback, useEffect, useRef, useState } from 'react'
import { guessSide, hashText, parseCached, unusable, type LoadedDoc } from '../doc'
import { exportPgn, reducedFileName } from '../export'
import { fetchStudy, parseStudyLink, studyFileName } from '../lichess'
import { readPgnFile } from '../load'
import { pastedFileName } from '../pgn/headers'
import type { Color, ParseResult } from '../pgn/types'
import { additionsDroppedBy, signature } from '../practice/addResponse'
import { buildLines } from '../practice/lines'
import type { Progress } from '../practice/srs'
import { buildRepertoire, chapterSurvival, DEFAULT_FILTER, savedIds, switchesDiffer, syncPositions, totals, visibleBranches, type Repertoire, type RNode } from '../repertoire'
import { navigate } from '../router'
import { newSlot, PRACTICE_DEFAULTS_KEY, validId } from '../storage/keys'
import {
  clearSlot,
  intactReview,
  listSlots,
  readMeta,
  readPracticeSource,
  readProgress,
  readReduceState,
  readSettings,
  readText,
  renameSlot,
  saveFile,
  saveReduceState,
  slotKey,
  store,
  type PracticeReduction,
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

export function useSlotInfos(tool: Tool | null) {
  const [infos, setInfos] = useState<SlotInfo[]>()
  const [failed, setFailed] = useState(false)
  const request = useRef(0)
  const refresh = useCallback(async () => {
    if (!tool) return
    const current = ++request.current
    setFailed(false)
    try {
      const files = await listSlots(store(), tool)
      if (current === request.current) setInfos(files)
    } catch {
      // A failed read must never look like a new, empty library.
      if (current === request.current) setFailed(true)
    }
  }, [tool])
  useEffect(() => {
    void refresh()
    return () => {
      request.current++
    }
  }, [refresh])
  return { infos, failed, refresh }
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
      } else name = uniqueName(await listSlots(store(), tool), side, name)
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
  const all = visibleBranches(rep, 'all', doc.slot.color)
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
    summary: {
      reviewed: all.filter((b) => b.reviewed).length,
      branches: all.length,
      lines: totals(rep).lines,
      originalLines: rep.original.lines,
    },
  }
}

/** Practice reads only the playable PGN. The full source and switches travel with it. */
export async function commitReduction(
  doc: LoadedDoc,
  state: ReduceState,
  output?: string,
  signal?: AbortSignal,
  mode: 'chapters' | 'merged' = 'chapters',
): Promise<void> {
  if (!doc.original || state.hash !== hashText(doc.original) || state.nodeCount !== doc.rep.nodes.length) {
    throw new Error('The original repertoire changed. Reopen Reduce and try again.')
  }
  const name = reducedFileName(doc.fileName)
  const text = output ?? exportPgn(doc.rep, { mode, comments: true, nags: true }, name).text
  const chapters = mode === 'merged' ? null : chapterSurvival(doc.rep).flatMap((keep, i) => keep ? [i] : [])
  const reduction = { original: { text: doc.original, chapters }, state }
  await sendToPractice(doc.slot, text, name, signal, reduction, doc.practiceHash)
}

/** The newest Study copy made from a Reduce repertoire. */
export const studyCopyOf = (source: Slot, copies: SlotInfo[]) =>
  copies.find((i) => i.slot.color === source.color && i.meta.reducedFrom === (source.id ?? 'legacy'))

/** The ending of a Study copy's file name (see `reducedFileName`), as saved or as typed. */
const REDUCED = /(?:-reduced| \(reduced\))(?=(?: \(\d+\))?(?:\.(?:pgn|txt))?$)/i

/** Renames a repertoire, and with it its linked one in Reduce or Study. A Study copy keeps its "(reduced)". */
export async function renameRepertoire(tool: Tool, slot: Slot, name: string): Promise<void> {
  const [files, copies] = await Promise.all([listSlots(store(), 'reduce'), listSlots(store(), 'practice')])
  await renameSlot(store(), tool, slot, name)
  if (tool === 'reduce') {
    const copy = studyCopyOf(slot, copies)
    if (copy) await renameSlot(store(), 'practice', copy.slot, REDUCED.test(copy.meta.fileName) ? reducedFileName(name.trim()) : name)
  } else {
    const source = files.find((f) => studyCopyOf(f.slot, copies)?.slot.id === slot.id && f.slot.color === slot.color)
    if (source) await renameSlot(store(), 'reduce', source.slot, name.replace(REDUCED, ''))
  }
}

/* Keep a reduced copy linked to its source so a second export can update its progress. */
export async function sendToPractice(
  source: Slot,
  text: string,
  fileName: string,
  signal?: AbortSignal,
  reduction?: PracticeReduction,
  practiceHash?: string,
): Promise<void> {
  const { color } = source
  // Check the actual export before offering to replace anything. A legal prefix
  // is useful for manual imports, but a generated copy must round-trip cleanly.
  const parsed = await parseCached(text)
  if (signal?.aborted) return
  if (parsed.warnings.length) {
    throw new Error(`Check the exported PGN. ${parsed.warnings[0].message}`)
  }
  if (unusable(parsed) || !buildLines(buildRepertoire(parsed.games), { color, maxMove: null, chapters: null }).length) {
    throw new Error(`Keep at least one playable move for ${sideName(color)} in Reduce, then try again.`)
  }

  if (practiceHash !== undefined) {
    // Entering from Practice identifies the exact copy, even if several share a source.
    const target = await readMeta(store(), 'practice', source)
    if (signal?.aborted) return
    if (!target || target.hash !== practiceHash) {
      throw new Error('This repertoire changed or was removed. Reopen it from Study.')
    }
    // Checked again in the write itself: a response added meanwhile is never written over.
    await saveFile(store(), 'practice', source, target.fileName, text, target.reducedFrom, reduction, practiceHash)
    if (!signal?.aborted) navigate({ page: 'practice', ...source })
    return
  }

  const sourceId = source.id ?? 'legacy'
  const copies = await listSlots(store(), 'practice')
  if (signal?.aborted) return
  const previous = studyCopyOf(source, copies)
  let update: SlotInfo | undefined
  if (previous) {
    // Responses added in Review live only in the practice copy (and its saved source). This
    // repertoire doesn't have them, so updating the copy from it would remove them.
    const copy = (await readPracticeSource(store(), previous.slot))?.text ?? (await readText(store(), 'practice', previous.slot))
    const dropped = copy ? await additionsDroppedBy(copy, reduction?.original.text ?? text) : []
    if (signal?.aborted) return
    const choice = await ask({
      title: 'Update the Study copy?',
      body: dropped.length ? (
        <>
          <p>
            <strong>{previous.meta.fileName}</strong> has {dropped.length === 1 ? 'a response' : `${dropped.length} responses`}{' '}
            added in Review that {dropped.length === 1 ? 'isn’t' : 'aren’t'} in this repertoire:{' '}
            {dropped.join(', ')}. Updating the copy would remove {dropped.length === 1 ? 'it' : 'them'}.
          </p>
          <p>Add a new copy to keep both, or open the copy from Study and choose Reduce this repertoire.</p>
        </>
      ) : (
        <p>
          Updating <strong>{previous.meta.fileName}</strong> keeps progress on shared moves.
        </p>
      ),
      choices: dropped.length ? [
        { id: 'cancel', label: 'Cancel', kind: 'ghost' },
        { id: 'update', label: 'Update and remove', kind: 'danger' },
        { id: 'new', label: 'Add new copy', kind: 'primary' },
      ] : [
        { id: 'cancel', label: 'Cancel', kind: 'ghost' },
        { id: 'new', label: 'Add new copy' },
        { id: 'update', label: 'Update copy', kind: 'primary' },
      ],
    })
    if (!choice || choice === 'cancel' || signal?.aborted) return
    if (choice === 'update') {
      const meta = await readMeta(store(), 'practice', previous.slot)
      if (signal?.aborted) return
      if (!meta || meta.hash !== previous.meta.hash || meta.reducedFrom !== sourceId) {
        throw new Error('The Study copy changed or was removed. Please try again.')
      }
      update = { ...previous, meta }
    }
  }
  const slot = update?.slot ?? newSlot(color)
  const name = update?.meta.fileName ?? uniqueName(copies, color, fileName)
  // The copy shown above, unchanged at the moment of writing (or still an empty slot).
  await saveFile(store(), 'practice', slot, name, text, sourceId, reduction, update?.meta.hash ?? null)
  if (!signal?.aborted) navigate({ page: 'practice', ...slot })
}

// ---- opening a slot -------------------------------------------------------------------

export type Opened<T> = T | { error: string } | null

/** Applies saved review state to a freshly built repertoire (null when it doesn't fit). */
const depthOf = ({ depth }: ReduceState, nodes: RNode[]): Repertoire['depth'] =>
  depth ? { max: depth.max, cut: new Set(depth.cut.flatMap((id) => nodes[id] ?? [])) } : null

export function applyReduceState(rep: Repertoire, s: ReduceState, hash: string): ReviewPosition | null {
  if (s.hash !== hash || s.nodeCount !== rep.nodes.length) return null
  // Saved ids number moves in written order.
  const ids = savedIds(rep)
  const nodes = ids?.nodes ?? rep.nodes
  const positions = ids?.positions ?? rep.positions
  for (const id of s.disabled) if (nodes[id]) nodes[id].enabled = false
  syncPositions(rep)
  rep.depth = depthOf(s, nodes)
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

async function readSlotFile(tool: Tool, slot: Slot, onProgress?: (f: number) => void) {
  const kv = store()
  const meta = await readMeta(kv, tool, slot)
  const text = meta && (await readText(kv, tool, slot))
  if (!meta || text == null) return null
  const parsed = await parseCached(text, meta.hash, onProgress)
  return { meta, text, parsed, problem: unusable(parsed) }
}

/** The moves of a Reduce repertoire that its Study copy doesn't keep. Null when they can't be compared. */
async function offInStudy(copy: Slot, rep: Repertoire, hash: string): Promise<LoadedDoc['study'] | null> {
  const state = await readReduceState(store(), copy, 'practice')
  if (!state || !intactReview(state, state.hash)) return null
  if (state.hash === hash && state.nodeCount === rep.nodes.length) {
    const nodes = savedIds(rep)?.nodes ?? rep.nodes
    return { off: new Set(state.disabled.map((id) => nodes[id])), depth: depthOf(state, nodes) }
  }
  // Responses added in Review change the copy's file, so compare move by move.
  const source = await readPracticeSource(store(), copy)
  if (!source || hashText(source.text) !== state.hash) return null
  const theirs = buildRepertoire((await parseCached(source.text, state.hash)).games)
  if (!applyReduceState(theirs, state, state.hash)) return null
  const kept = new Set(theirs.nodes.filter((n) => n.enabled).map(signature))
  const cut = new Set([...(theirs.depth?.cut ?? [])].map(signature))
  return {
    off: new Set(rep.nodes.filter((n) => !kept.has(signature(n)))),
    depth: theirs.depth && { ...theirs.depth, cut: new Set(rep.nodes.filter((n) => cut.has(signature(n)))) },
  }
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
  const copy = studyCopyOf(slot, await listSlots(store(), 'practice'))
  const study = copy && ((await offInStudy(copy.slot, rep, file.meta.hash)) ?? { off: null, depth: null })
  return {
    doc: { slot, original: file.text, study, fileName: file.meta.fileName, hash: file.meta.hash, rep, warnings: file.parsed.warnings },
    initial,
  }
}

/** A Reduce repertoire's Study copy, and whether it has changes that aren't in Study. False until known. */
export function useStudyCopy(info: SlotInfo, studyFiles?: SlotInfo[]): { copy?: SlotInfo; unsaved: boolean } {
  const [changed, setChanged] = useState(false)
  const copy = studyFiles && studyCopyOf(info.slot, studyFiles)
  useEffect(() => {
    if (!copy) return
    let stale = false
    differsFromStudy(info, copy).then((differs) => !stale && setChanged(differs), () => {})
    return () => {
      stale = true
    }
  }, [info, copy])
  return { copy, unsaved: !!studyFiles && (!copy || changed) }
}

export async function differsFromStudy({ slot, meta }: SlotInfo, copy: SlotInfo): Promise<boolean> {
  const [here, there] = await Promise.all([readReduceState(store(), slot), readReduceState(store(), copy.slot, 'practice')])
  if (here && there && here.hash === meta.hash && there.hash === meta.hash && here.nodeCount === there.nodeCount) {
    const off = new Set(there.disabled)
    return here.disabled.length !== off.size || here.disabled.some((id) => !off.has(id))
  }
  // The copy's file isn't the same any more, so its moves have to be read.
  const opened = await openReduce(slot)
  return !!opened && !('error' in opened) && !!opened.doc.study?.off && switchesDiffer(opened.doc.rep, opened.doc.study.off)
}

/** Takes a Reduce repertoire back to the moves kept in Study, after asking. What you viewed stays viewed. */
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
  const opened = await openReduce(slot)
  if (!opened || 'error' in opened || !opened.doc.study?.off) throw new Error('Couldn’t read the Study version. Nothing was reset.')
  const { rep, study: { off, depth } } = opened.doc
  for (const n of rep.nodes) {
    if (n.enabled !== off.has(n)) continue
    n.enabled = !n.enabled
    if (n.parent) n.parent.pos.decided = false
  }
  syncPositions(rep)
  rep.depth = depth
  await saveReduceState(store(), slot, reductionState(opened.doc, opened.initial))
  return true
}

/** Adds a copy of a Reduce repertoire, with the same moves kept, to work on separately. It isn't in Study. */
export async function duplicateReduce({ slot, meta }: SlotInfo): Promise<boolean> {
  const [text, state, files] = await Promise.all([
    readText(store(), 'reduce', slot), readReduceState(store(), slot), listSlots(store(), 'reduce'),
  ])
  if (text == null) throw new Error('This repertoire was removed. Nothing was duplicated.')
  const copy = newSlot(slot.color)
  const { hash } = await saveFile(store(), 'reduce', copy, uniqueName(files, slot.color, meta.fileName), text)
  if (state?.hash === hash) await saveReduceState(store(), copy, state)
  return true
}

/** Old Practice copies stored only an export and a link. A replaced or independently
 * edited Reduce slot is not a safe substitute for the moves in the saved copy. */
function matchesLegacyExport(doc: LoadedDoc, text: string, parsed: ParseResult): boolean {
  // Recreate the export, including headers and notes. Matching moves alone
  // would allow a different study of the same opening to replace those notes.
  const title = parsed.games[0]?.headers.find(([tag]) => tag === 'Event')?.[1] ?? ''
  for (const mode of ['chapters', 'merged'] as const) {
    if (mode === 'merged' && !title.endsWith(' (reduced)')) continue
    for (const comments of [true, false]) {
      for (const nags of [true, false]) {
        if (exportPgn(doc.rep, { mode, comments, nags }, title).text === text) return true
      }
    }
  }
  return false
}

export async function openPracticeReduction(
  slot: Slot,
  onProgress?: (f: number) => void,
): Promise<Opened<{ doc: LoadedDoc; initial: ReviewPosition | null }>> {
  const file = await readSlotFile('practice', slot, onProgress)
  if (!file) return null
  if (file.problem) return { error: file.problem }
  const { fileName, hash: practiceHash, reducedFrom } = file.meta
  const target = { slot, fileName, practiceHash }
  const original = await readPracticeSource(store(), slot)
  if (original) {
    const hash = hashText(original.text)
    const parsed = await parseCached(original.text, hash, onProgress)
    const problem = unusable(parsed)
    if (problem) return { error: problem }
    const rep = buildRepertoire(parsed.games)
    const saved = await readReduceState(store(), slot, 'practice')
    const initial = saved && intactReview(saved, hash) && applyReduceState(rep, saved, hash)
    if (!initial || saved.disabled.some((id) => !rep.nodes[id])) {
      return { error: 'The saved switches do not match this repertoire. Your Study lines are unchanged.' }
    }
    return {
      doc: { ...target, original: original.text, hash, rep, warnings: parsed.warnings },
      initial: { ...initial, atEnd: false },
    }
  }

  const rep = buildRepertoire(file.parsed.games)
  if (reducedFrom && (reducedFrom === 'legacy' || validId(reducedFrom))) {
    const source = { color: slot.color, id: reducedFrom === 'legacy' ? undefined : reducedFrom }
    const linked = await openReduce(source, onProgress)
    if (linked && !('error' in linked) && matchesLegacyExport(linked.doc, file.text, file.parsed)) {
      return { doc: { ...linked.doc, ...target }, initial: linked.initial && { ...linked.initial, atEnd: false } }
    }
  }
  return {
    doc: { ...target, original: file.text, hash: practiceHash, rep, warnings: file.parsed.warnings },
    initial: null,
  }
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
