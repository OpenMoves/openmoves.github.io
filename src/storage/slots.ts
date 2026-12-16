// What the site remembers, for each tool and side (keys in the IndexedDB store):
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
import type { SoundSet } from '../practice/sound'
import type { PracticeSummary, Progress } from '../practice/srs'
import type { Order, SideFilter } from '../repertoire'
import { memoryKV, openIndexedDb, type KV } from './kv'

export type Tool = 'reduce' | 'practice'

export const SIDES: readonly Color[] = ['w', 'b']

type Part = 'meta' | 'text' | 'state' | 'settings' | 'progress' | 'summary'

const PARTS: Record<Tool, Part[]> = {
  reduce: ['meta', 'text', 'state'],
  practice: ['meta', 'text', 'settings', 'progress', 'summary'],
}

export const sideSlug = (c: Color): 'white' | 'black' => (c === 'w' ? 'white' : 'black')

export function slotKey(tool: Tool, color: Color, part: Part): string {
  return `${tool}/${sideSlug(color)}/${part}`
}

export interface SlotMeta {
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

export interface PracticeSettings {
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

export async function readMeta(kv: KV, tool: Tool, color: Color): Promise<SlotMeta | null> {
  return (await kv.get<SlotMeta>(slotKey(tool, color, 'meta'))) ?? null
}

export async function readText(kv: KV, tool: Tool, color: Color): Promise<string | null> {
  return (await kv.get<string>(slotKey(tool, color, 'text'))) ?? null
}

/**
 * Puts a file in a slot. A different file starts the trimming review over; practice keeps
 * its cards, which are keyed by position, so moves in both files keep their progress.
 */
export async function saveFile(kv: KV, tool: Tool, color: Color, fileName: string, text: string): Promise<SlotMeta> {
  const meta: SlotMeta = { fileName, hash: hashText(text), size: text.length, savedAt: Date.now() }
  const same = (await readMeta(kv, tool, color))?.hash === meta.hash
  const entries: Record<string, unknown> = {
    [slotKey(tool, color, 'text')]: text,
    [slotKey(tool, color, 'meta')]: meta,
  }
  if (!same && tool === 'reduce') entries[slotKey(tool, color, 'state')] = undefined
  if (!same && tool === 'practice') {
    // Chapter numbers belong to the old file.
    entries[slotKey(tool, color, 'settings')] = { ...(await readSettings(kv, color)), chapters: null }
    entries[slotKey(tool, color, 'summary')] = undefined
  }
  await kv.put(entries)
  askToPersist()
  return meta
}

/** Forgets the file and everything saved about it. */
export async function clearSlot(kv: KV, tool: Tool, color: Color): Promise<void> {
  await kv.put(Object.fromEntries(PARTS[tool].map((p) => [slotKey(tool, color, p), undefined])))
}

// ---- trimming -------------------------------------------------------------------------

export async function readReduceState(kv: KV, color: Color): Promise<ReduceState | null> {
  return (await kv.get<ReduceState>(slotKey('reduce', color, 'state'))) ?? null
}

export async function saveReduceState(kv: KV, color: Color, state: ReduceState): Promise<void> {
  await kv.put({ [slotKey('reduce', color, 'state')]: state })
}

// ---- practice -------------------------------------------------------------------------

export async function readSettings(kv: KV, color: Color): Promise<PracticeSettings> {
  const s = await kv.get<Partial<PracticeSettings>>(slotKey('practice', color, 'settings'))
  return { ...DEFAULT_PRACTICE, ...s }
}

export async function saveSettings(kv: KV, color: Color, settings: PracticeSettings): Promise<void> {
  await kv.put({ [slotKey('practice', color, 'settings')]: settings })
}

export async function readProgress(kv: KV, color: Color): Promise<Progress> {
  return (await kv.get<Progress>(slotKey('practice', color, 'progress'))) ?? {}
}

export async function saveProgress(kv: KV, color: Color, progress: Progress, summary: PracticeSummary): Promise<void> {
  await kv.put({ [slotKey('practice', color, 'progress')]: progress, [slotKey('practice', color, 'summary')]: summary })
}

export async function saveSummary(kv: KV, color: Color, summary: PracticeSummary): Promise<void> {
  await kv.put({ [slotKey('practice', color, 'summary')]: summary })
}

export async function resetProgress(kv: KV, color: Color): Promise<void> {
  await kv.put({ [slotKey('practice', color, 'progress')]: undefined, [slotKey('practice', color, 'summary')]: undefined })
}

// ---- start pages ----------------------------------------------------------------------

export interface SlotInfo {
  meta: SlotMeta
  /** Trimming: how far the review got (null before the first save). */
  review: ReduceState['summary'] | null
  /** Practice: line counts as of the last session (null before the first). */
  practice: PracticeSummary | null
}

export async function readSlotInfo(kv: KV, tool: Tool, color: Color): Promise<SlotInfo | null> {
  const meta = await readMeta(kv, tool, color)
  if (!meta) return null
  if (tool === 'reduce') {
    const state = await readReduceState(kv, color)
    return { meta, review: state?.hash === meta.hash ? state.summary : null, practice: null }
  }
  const summary = (await kv.get<PracticeSummary>(slotKey('practice', color, 'summary'))) ?? null
  return { meta, review: null, practice: summary }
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
