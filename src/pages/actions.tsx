// Adding, opening and managing saved repertoires in both tools.

import { useCallback, useEffect, useRef, useState } from 'react'
import { guessSide, hashText, parseCached, unusable, type LoadedDoc } from '../doc'
import { exportPgn, reducedFileName } from '../export'
import { fetchStudy, parseStudyLink, studyFileName } from '../lichess'
import { readPgnFile } from '../load'
import type { Color, ParseResult } from '../pgn/types'
import type { Progress } from '../practice/srs'
import { buildRepertoire, syncPositions, type Repertoire } from '../repertoire'
import { navigate } from '../router'
import { newSlot } from '../storage/keys'
import {
  clearSlot,
  listSlots,
  readMeta,
  readProgress,
  readReduceState,
  readSettings,
  readText,
  saveFile,
  store,
  type PracticeSettings,
  type ReduceState,
  type Slot,
  type SlotInfo,
  type Tool,
} from '../storage/slots'
import { ask, confirm } from '../ui/dialogs'
import { sideName } from '../ui/format'
import type { ReviewPosition } from '../ui/ReviewScreen'

// ---- start pages ----------------------------------------------------------------------

export function useSlotInfos(tool: Tool | null) {
  const [infos, setInfos] = useState<SlotInfo[]>()
  const refresh = useCallback(async () => {
    if (tool) setInfos(await listSlots(store(), tool))
  }, [tool])
  useEffect(() => {
    void refresh()
  }, [refresh])
  return { infos, refresh }
}

export type Upload =
  | { kind: 'file'; file: File }
  | { kind: 'text'; text: string; name: string }
  | { kind: 'study'; url: string; chapterOnly: boolean }
  | { kind: 'reduce'; slot: Slot }

async function readSource(source: Exclude<Upload, { kind: 'reduce' }>, signal: AbortSignal) {
  if (source.kind === 'file') return { text: await readPgnFile(source.file), name: source.file.name }
  if (source.kind === 'text') return { text: source.text, name: source.name }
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
        const name = reducedFileName(opened.doc.fileName)
        const { text } = exportPgn(
          opened.doc.rep,
          { mode: 'chapters', comments: true, nags: true },
          name.replace(/\.pgn$/, ''),
        )
        await sendToPractice(source.slot, text, name, signal)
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

      const side = await chooseSide(color, parsed)
      if (!side || signal.aborted) return
      // Switching sides always adds a new repertoire. Only an explicit Replace targets an existing one.
      const existing = side === color ? replace : undefined
      const slot = existing?.slot ?? newSlot(side)
      if (existing) {
        if (!(await confirmReplace(tool, slot, name, hash))) return
      } else name = uniqueName(await listSlots(store(), tool), side, name)
      if (signal.aborted) return
      await saveFile(store(), tool, slot, name, text)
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
        <p>{sideName(color)} has more variations in this PGN.</p>
      ),
    choices: [
      { id: 'cancel', label: 'Cancel', kind: 'ghost' },
      { id: 'keep', label: `Keep as ${sideName(color)}` },
      { id: 'switch', label: `Add for ${sideName(looks)}`, kind: 'primary' },
    ],
  })
  return id === 'keep' ? color : id === 'switch' ? looks : null
}

async function confirmReplace(tool: Tool, slot: Slot, fileName: string, hash: string): Promise<boolean> {
  const meta = await readMeta(store(), tool, slot)
  if (!meta || meta.hash === hash) return true
  return confirm({
    title: 'Replace repertoire?',
    body: (
      <p>
        <strong>{fileName}</strong> will replace <strong>{meta.fileName}</strong>.{' '}
        {tool === 'reduce' ? 'Edits and review progress will reset.' : 'Shared moves keep their progress.'}
      </p>
    ),
    ok: 'Replace',
    danger: tool === 'reduce',
  })
}

/** Asks, then forgets a slot's file and everything saved about it. */
export async function removeSlot(tool: Tool, slot: Slot): Promise<boolean> {
  const meta = await readMeta(store(), tool, slot)
  if (!meta) return false
  const ok = await confirm({
    title: 'Remove repertoire?',
    body: (
      <p>
        This deletes <strong>{meta.fileName}</strong> and its{' '}
        {tool === 'reduce' ? 'edits and review history' : 'practice history'} from this browser.
      </p>
    ),
    ok: 'Remove',
    danger: true,
  })
  if (ok) await clearSlot(store(), tool, slot)
  return ok
}

/* Keep a reduced copy linked to its source so a second export can update its progress. */
export async function sendToPractice(
  source: Slot,
  text: string,
  fileName: string,
  signal?: AbortSignal,
): Promise<void> {
  const { color } = source
  const sourceId = source.id ?? 'legacy'
  const copies = await listSlots(store(), 'practice')
  if (signal?.aborted) return
  const previous = copies.find((i) => i.slot.color === color && i.meta.reducedFrom === sourceId)
  let update: SlotInfo | undefined
  if (previous) {
    const choice = await ask({
      title: 'Update the practice copy?',
      body: (
        <p>
          Updating <strong>{previous.meta.fileName}</strong> keeps progress on shared moves.
        </p>
      ),
      choices: [
        { id: 'cancel', label: 'Cancel', kind: 'ghost' },
        { id: 'new', label: 'Add new copy' },
        { id: 'update', label: 'Update copy', kind: 'primary' },
      ],
    })
    if (!choice || choice === 'cancel' || signal?.aborted) return
    if (choice === 'update') update = previous
  }
  const slot = update?.slot ?? newSlot(color)
  const name = update?.meta.fileName ?? uniqueName(copies, color, fileName)
  await saveFile(store(), 'practice', slot, name, text, sourceId)
  if (!signal?.aborted) navigate({ page: 'practice', ...slot })
}

// ---- opening a slot -------------------------------------------------------------------

export type Opened<T> = T | { error: string } | null

/** Applies saved review state to a freshly built repertoire (null when it doesn't fit). */
export function applyReduceState(rep: Repertoire, s: ReduceState, hash: string): ReviewPosition | null {
  if (s.hash !== hash || s.nodeCount !== rep.nodes.length) return null
  for (const id of s.disabled) if (rep.nodes[id]) rep.nodes[id].enabled = false
  syncPositions(rep)
  // Saves before positions were shared stored tree node ids.
  const positionOf = (id: number) => (s.format === 2 ? rep.positions[id] : rep.nodes[id]?.pos)
  for (const id of s.reviewed) {
    const p = positionOf(id)
    if (p) p.reviewed = true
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
  return { meta, parsed, problem: unusable(parsed) }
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
    doc: { slot, fileName: file.meta.fileName, hash: file.meta.hash, rep, warnings: file.parsed.warnings },
    initial,
  }
}

export interface PracticeDoc extends LoadedDoc {
  settings: PracticeSettings
  progress: Progress
}

export async function openPractice(slot: Slot, onProgress?: (f: number) => void): Promise<Opened<PracticeDoc>> {
  const file = await readSlotFile('practice', slot, onProgress)
  if (!file) return null
  if (file.problem) return { error: file.problem }
  const kv = store()
  const [settings, progress] = await Promise.all([readSettings(kv, slot), readProgress(kv, slot)])
  return {
    slot,
    fileName: file.meta.fileName,
    hash: file.meta.hash,
    rep: buildRepertoire(file.parsed.games),
    warnings: file.parsed.warnings,
    settings,
    progress,
  }
}
