// Each added repertoire has keys like practice/white/<id>/meta in IndexedDB.
// The first version stored a single repertoire per side without the id segment:
//
//   reduce/white/meta         file name, hash, size, when it was saved
//   reduce/white/text         the PGN text
//   reduce/white/state        review progress (switches, reviewed branch points, place)
//   practice/white/meta       …
//   practice/white/text
//   practice/white/settings   depth, chapters, move hints, sound, playback speed, auto-advance
//   practice/white/progress   spaced-repetition cards, one per position and your move there
//   practice/white/summary    move counts for the start page
//
// and the same under …/black/…. Small preferences stay in localStorage.

import { hashText } from '../doc'
import type { Color } from '../pgn/types'
import type { ReplayScope } from '../practice/playback'
import type { SoundSet } from '../practice/sound'
import type { PracticeSummary, Progress, ScheduleSettings } from '../practice/srs'
import type { Order, SideFilter } from '../repertoire'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY, slotKey, type Part, type Slot, type Tool } from './keys'
import { memoryKV, openIndexedDb, type KV } from './kv'

export { slotKey, sideSlug, type Slot, type Tool } from './keys'

// A bare color still addresses the original file for that side.
type SlotRef = Slot | Color

export const SIDES: readonly Color[] = ['w', 'b']

const PARTS: Record<Tool, Part[]> = {
  reduce: ['meta', 'text', 'state'],
  practice: ['meta', 'text', 'settings', 'progress', 'summary'],
}

export interface SlotMeta {
  /** Identifier of the Reduce repertoire that created this practice copy. */
  reducedFrom?: string
  fileName: string
  hash: string
  /** Length of the text in characters. */
  size: number
  savedAt: number
}

/** Where a trimming review stands. */
export interface ReduceState {
  /** 2: `currentId` and `reviewed` are position ids. Missing (older saves): tree node ids. */
  format?: 2
  /** Hash of the text the ids belong to. */
  hash: string
  nodeCount: number
  filter: SideFilter
  order?: Order
  currentId: number | null
  atEnd: boolean
  /** Ids of the tree nodes switched off. */
  disabled: number[]
  reviewed: number[]
  savedAt: number
  summary: { reviewed: number; branches: number; lines: number; originalLines: number }
}

export interface PracticeSettings extends ScheduleSettings {
  /** Practise moves up to this move number; null for whole lines. */
  maxMove: number | null
  /** Only these chapters (game indices); null for all. */
  chapters: number[] | null
  /** Show a move you haven't seen before asking for it. */
  showNew: boolean
  /** Optional for files saved before trainer controls were added. */
  sound?: boolean
  soundSet?: SoundSet
  autoNext?: boolean
  playbackSpeed?: number
  replayScope?: ReplayScope
  pauseOnChange?: boolean
  comparePositions?: boolean
  compareMoveOrders?: boolean
  newMoveStart?: 'play' | 'watch' | 'skip'
  revealMove?: 'default' | 'first' | 'second' | 'manual'
  advanceDelay?: number
  pauseMs?: number
  compareSquares?: number
  coordinates?: boolean
  showLegalMoves?: boolean
  highlightLastMove?: boolean
  volume?: number
}

export const DEFAULT_PRACTICE: PracticeSettings = { maxMove: null, chapters: null, showNew: true }

// ---- the store ------------------------------------------------------------------------

let opening: Promise<KV> | null = null
let ready: KV | null = null

/** Opens the store once (in memory if the browser refuses) and moves data saved by older versions. */
export function initStorage(): Promise<KV> {
  opening ??= (async () => {
    let kv: KV
    try {
      kv = await openIndexedDb()
    } catch {
      kv = memoryKV(false)
    }
    try {
      await migrateLegacy(kv, localStorageOrNull())
    } catch {
      // Leave the old data where it is; it is tried again on the next visit.
    }
    ready = kv
    return kv
  })()
  return opening
}

/** The store, once `initStorage` has finished. */
export function store(): KV {
  if (!ready) throw new Error('Storage is not ready yet')
  return ready
}

function localStorageOrNull(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

let persistAsked = false

/** Asks the browser to keep the data even when disk space runs low (once per visit). */
function askToPersist(): void {
  if (persistAsked || typeof navigator === 'undefined' || !navigator.storage?.persist) return
  persistAsked = true
  navigator.storage
    .persisted()
    .then((yes) => (yes ? true : navigator.storage.persist()))
    .catch(() => false)
}

// ---- files ----------------------------------------------------------------------------

export async function readMeta(kv: KV, tool: Tool, slot: SlotRef): Promise<SlotMeta | null> {
  return (await kv.get<SlotMeta>(slotKey(tool, slot, 'meta'))) ?? null
}

export async function readText(kv: KV, tool: Tool, slot: SlotRef): Promise<string | null> {
  return (await kv.get<string>(slotKey(tool, slot, 'text'))) ?? null
}

/**
 * Puts a file in a slot. A different file starts the trimming review over; practice keeps
 * its cards, which are keyed by position, so moves in both files keep their progress.
 */
export async function saveFile(
  kv: KV,
  tool: Tool,
  slot: SlotRef,
  fileName: string,
  text: string,
  reducedFrom?: string,
): Promise<SlotMeta> {
  const meta: SlotMeta = { fileName, hash: hashText(text), size: text.length, savedAt: Date.now() }
  if (reducedFrom) meta.reducedFrom = reducedFrom
  const previous = await readMeta(kv, tool, slot)
  const same = previous?.hash === meta.hash
  const entries: Record<string, unknown> = {
    [slotKey(tool, slot, 'text')]: text,
    [slotKey(tool, slot, 'meta')]: meta,
  }
  if (!same && tool === 'reduce') entries[slotKey(tool, slot, 'state')] = undefined
  if (!same && tool === 'practice') {
    // Chapter numbers belong to the old file.
    const settings = previous ? await readSettings(kv, slot) : await readPracticeDefaults(kv)
    entries[slotKey(tool, slot, 'settings')] = { ...settings, chapters: null }
    entries[slotKey(tool, slot, 'summary')] = undefined
  }
  await kv.put(entries)
  askToPersist()
  return meta
}

/** Forgets the file and everything saved about it. */
export async function clearSlot(kv: KV, tool: Tool, slot: SlotRef): Promise<void> {
  await kv.put(Object.fromEntries(PARTS[tool].map((p) => [slotKey(tool, slot, p), undefined])))
}

// ---- trimming -------------------------------------------------------------------------

export async function readReduceState(kv: KV, slot: SlotRef): Promise<ReduceState | null> {
  return (await kv.get<ReduceState>(slotKey('reduce', slot, 'state'))) ?? null
}

export async function saveReduceState(kv: KV, slot: SlotRef, state: ReduceState): Promise<void> {
  await kv.put({ [slotKey('reduce', slot, 'state')]: state })
}

// ---- practice -------------------------------------------------------------------------

/** Copy preferences on import. Chapter indices only make sense in their source file. */
export async function readSavedPracticeDefaults(kv: KV): Promise<PracticeSettings | null> {
  const saved = await kv.get<Partial<PracticeSettings>>(PRACTICE_DEFAULTS_KEY)
  return saved ? { ...DEFAULT_PRACTICE, ...saved, chapters: null } : null
}

export async function readPracticeDefaults(kv: KV): Promise<PracticeSettings> {
  return (await readSavedPracticeDefaults(kv)) ?? { ...DEFAULT_PRACTICE }
}

export async function savePracticeDefaults(kv: KV, settings: PracticeSettings): Promise<void> {
  await kv.put({ [PRACTICE_DEFAULTS_KEY]: { ...settings, chapters: null } })
}

export async function readSettings(kv: KV, slot: SlotRef): Promise<PracticeSettings> {
  const s = await kv.get<Partial<PracticeSettings>>(slotKey('practice', slot, 'settings'))
  return { ...DEFAULT_PRACTICE, ...s }
}

export async function saveSettings(kv: KV, slot: SlotRef, settings: PracticeSettings): Promise<void> {
  await kv.put({ [slotKey('practice', slot, 'settings')]: settings })
}

export async function readProgress(kv: KV, slot: SlotRef): Promise<Progress> {
  return (await kv.get<Progress>(slotKey('practice', slot, 'progress'))) ?? {}
}

export async function saveProgress(kv: KV, slot: SlotRef, progress: Progress, summary: PracticeSummary): Promise<void> {
  await kv.put({ [slotKey('practice', slot, 'progress')]: progress, [slotKey('practice', slot, 'summary')]: summary })
}

export async function saveSummary(kv: KV, slot: SlotRef, summary: PracticeSummary): Promise<void> {
  await kv.put({ [slotKey('practice', slot, 'summary')]: summary })
}

export async function resetProgress(kv: KV, slot: SlotRef): Promise<void> {
  await kv.put({
    [slotKey('practice', slot, 'progress')]: undefined,
    [slotKey('practice', slot, 'summary')]: undefined,
  })
}

// ---- start pages ----------------------------------------------------------------------

export interface SlotInfo {
  slot: Slot
  meta: SlotMeta
  /** Trimming: how far the review got (null before the first save). */
  review: ReduceState['summary'] | null
  /** Practice: line counts as of the last session (null before the first). */
  practice: PracticeSummary | null
}

export async function readSlotInfo(kv: KV, tool: Tool, slot: SlotRef): Promise<SlotInfo | null> {
  const meta = await readMeta(kv, tool, slot)
  if (!meta) return null
  const ref = typeof slot === 'string' ? { color: slot } : slot
  if (tool === 'reduce') {
    const state = await readReduceState(kv, slot)
    return { slot: ref, meta, review: state?.hash === meta.hash ? state.summary : null, practice: null }
  }
  const summary = (await kv.get<PracticeSummary>(slotKey('practice', slot, 'summary'))) ?? null
  return { slot: ref, meta, review: null, practice: summary }
}

/** Enumerate metadata keys, never loading the full PGNs or practice histories. */
export async function listSlots(kv: KV, tool: Tool): Promise<SlotInfo[]> {
  const keys = (await kv.keys()).map(parseSlotKey)
  const rows = await Promise.all(
    keys.flatMap((entry) =>
      entry?.tool === tool && entry.part === 'meta' ? [readSlotInfo(kv, tool, entry.slot)] : [],
    ),
  )
  return rows.filter((row): row is SlotInfo => row !== null).sort((a, b) => b.meta.savedAt - a.meta.savedAt)
}

export async function renameSlot(kv: KV, tool: Tool, slot: Slot, fileName: string): Promise<void> {
  const meta = await readMeta(kv, tool, slot)
  if (meta && fileName.trim()) await kv.put({ [slotKey(tool, slot, 'meta')]: { ...meta, fileName: fileName.trim() } })
}

// ---- data from older versions ---------------------------------------------------------

export const LEGACY_STATE_KEY = 'openup.session.v1'
export const LEGACY_TEXT_KEY = 'openup.pgn.v1'

interface LegacySession extends ReduceState {
  fileName: string
  color: Color
}

/**
 * Versions before the White/Black slots kept one file and its review in localStorage.
 * This moves them into the slot of the side that file was reviewed for, and removes the
 * old copy only after the new one reads back intact. Anything unexpected leaves the old
 * data untouched. Returns the side it was moved to.
 */
export async function migrateLegacy(kv: KV, ls: Pick<Storage, 'getItem' | 'removeItem'> | null): Promise<Color | null> {
  if (!ls) return null
  const text = ls.getItem(LEGACY_TEXT_KEY)
  const raw = ls.getItem(LEGACY_STATE_KEY)
  if (text == null || raw == null) return null
  let s: LegacySession
  try {
    s = JSON.parse(raw) as LegacySession
  } catch {
    return null
  }
  const hash = hashText(text)
  if (!s || s.hash !== hash || (s.color !== 'w' && s.color !== 'b')) return null
  const color = s.color
  const existing = await readMeta(kv, 'reduce', color)
  if (existing && existing.hash !== hash) return null // that slot holds another file: keep both as they are
  const entries: Record<string, unknown> = {}
  if (!existing) {
    const meta: SlotMeta = { fileName: s.fileName, hash, size: text.length, savedAt: s.savedAt }
    entries[slotKey('reduce', color, 'text')] = text
    entries[slotKey('reduce', color, 'meta')] = meta
  }
  // Same file already moved (an earlier attempt stopped half-way): keep a review saved since.
  if ((await readReduceState(kv, color))?.hash !== hash) {
    const state: ReduceState = {
      format: s.format,
      hash,
      nodeCount: s.nodeCount,
      filter: s.filter,
      order: s.order,
      currentId: s.currentId,
      atEnd: s.atEnd,
      disabled: s.disabled,
      reviewed: s.reviewed,
      savedAt: s.savedAt,
      summary: s.summary,
    }
    entries[slotKey('reduce', color, 'state')] = state
  }
  if (Object.keys(entries).length) await kv.put(entries)
  const back = await readText(kv, 'reduce', color)
  const backState = await readReduceState(kv, color)
  if (back !== text || backState?.hash !== hash) return null
  ls.removeItem(LEGACY_STATE_KEY)
  ls.removeItem(LEGACY_TEXT_KEY)
  return color
}
