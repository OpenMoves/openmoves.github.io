// Each added repertoire has keys like practice/white/<id>/meta in IndexedDB.
// The first version stored a single repertoire per side without the id segment:
//
//   reduce/white/meta         file name, hash, size, when it was saved
//   reduce/white/text         the PGN text
//   reduce/white/state        review progress (switches, reviewed branch points, place)
//   practice/white/meta       …
//   practice/white/text       validated playable PGN
//   practice/white/original   editable source before trimming, for a reduced copy
//   practice/white/state      switches and review position in the original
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
import { activateGuard, guardStorage, type Guard } from './generation'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY, slotKey, type Part, type Slot, type Tool } from './keys'
import { memoryKV, openIndexedDb, type KV } from './kv'

export { slotKey, sideSlug, type Slot, type Tool } from './keys'

// A bare color still addresses the original file for that side.
type SlotRef = Slot | Color

export const SIDES: readonly Color[] = ['w', 'b']

const PARTS: Record<Tool, Part[]> = {
  reduce: ['meta', 'text', 'state'],
  practice: ['meta', 'text', 'original', 'state', 'settings', 'progress', 'summary'],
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

export interface PracticeSource {
  text: string
  /** Source chapter for each chapter in the playable PGN, or null for merged exports. */
  chapters: number[] | null
  /** Selected chapters temporarily absent from the playable PGN. */
  hiddenSelections?: number[]
}

export interface PracticeReduction {
  original: PracticeSource
  state: ReduceState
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
let guard: Guard | null = null

/** Opens the store once (in memory if the browser refuses) and moves data saved by older versions. */
export function initStorage(): Promise<KV> {
  opening ??= (async () => {
    let kv: KV
    try {
      kv = await openIndexedDb()
    } catch {
      kv = memoryKV(false)
    }
    // Migration is a writer too, including retirement of the legacy originals.
    guard = await guardStorage(kv)
    activateGuard(guard)
    try {
      await migrateLegacy(guard.kv, localStorageOrNull())
    } catch {
      // Leave the old data where it is; it is tried again on the next visit.
    }
    ready = guard.kv
    return ready
  })().catch((error) => {
    opening = null
    throw error
  })
  return opening
}

/** A hot update can replace the storage module while React retains its state. */
export function currentStore(): KV | null {
  return ready
}

/** The store, once `initStorage` has finished. */
export function store(): KV {
  if (!ready) throw new Error('Storage is not ready yet')
  return ready
}

/** What restoring and deleting need: conditional replacement and tab notifications. */
export function storageGuard(): Guard {
  if (!guard) throw new Error('Storage is not ready yet')
  return guard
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

async function storedMeta(kv: KV, tool: Tool, slot: SlotRef): Promise<SlotMeta | null> {
  return (await kv.get<SlotMeta>(slotKey(tool, slot, 'meta'))) ?? null
}

export async function readMeta(kv: KV, tool: Tool, slot: SlotRef): Promise<SlotMeta | null> {
  const meta = await storedMeta(kv, tool, slot)
  // A missing display name in an older or damaged backup shouldn't hide a usable PGN.
  if (meta && typeof meta.fileName !== 'string') return { ...meta, fileName: 'Untitled repertoire' }
  return meta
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
  reduction?: PracticeReduction,
): Promise<SlotMeta> {
  const meta: SlotMeta = { fileName, hash: hashText(text), size: text.length, savedAt: Date.now() }
  if (reducedFrom) meta.reducedFrom = reducedFrom
  const previous = await readMeta(kv, tool, slot)
  const same = previous?.hash === meta.hash
  if (same && !reducedFrom && previous?.reducedFrom) meta.reducedFrom = previous.reducedFrom
  const entries: Record<string, unknown> = {
    [slotKey(tool, slot, 'text')]: text,
    [slotKey(tool, slot, 'meta')]: meta,
  }
  if (!same && tool === 'reduce') entries[slotKey(tool, slot, 'state')] = undefined
  if (tool === 'practice' && (reduction || !same)) {
    // Publish the playable PGN and its editable source together. Replacing
    // the file also retires switches that belonged to the old original.
    entries[slotKey(tool, slot, 'original')] = reduction?.original
    entries[slotKey(tool, slot, 'state')] = reduction?.state
    if (!same) entries[slotKey(tool, slot, 'summary')] = undefined
    const settings = previous ? await readSettings(kv, slot) : await readPracticeDefaults(kv)
    let chapters = same ? settings.chapters : null
    if (previous && settings.chapters && reduction?.original.chapters) {
      const prior = await readPracticeSource(kv, slot)
      if (prior ? prior.text === reduction.original.text && prior.chapters : previous.hash === reduction.state.hash) {
        // Disabling a whole chapter renumbers later ones. Match by source index,
        // including selected chapters that have just become available again.
        const selected = new Set(prior?.hiddenSelections)
        for (const i of settings.chapters) selected.add(prior?.chapters?.[i] ?? i)
        const surviving = new Set(reduction.original.chapters)
        chapters = reduction.original.chapters.flatMap((id, i) => selected.has(id) ? [i] : [])
        const hiddenSelections = [...selected].filter((id) => !surviving.has(id))
        entries[slotKey(tool, slot, 'original')] = { ...reduction.original, hiddenSelections }
      }
    }
    entries[slotKey(tool, slot, 'settings')] = { ...settings, chapters }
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

export async function readPracticeSource(kv: KV, slot: SlotRef): Promise<PracticeSource | null> {
  return (await kv.get<PracticeSource>(slotKey('practice', slot, 'original'))) ?? null
}

export async function readReduceState(kv: KV, slot: SlotRef, tool: Tool = 'reduce'): Promise<ReduceState | null> {
  return (await kv.get<ReduceState>(slotKey(tool, slot, 'state'))) ?? null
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

// The start page can omit bad cached counts without discarding a file or its history.
function validPracticeCounts(summary: PracticeSummary | undefined): summary is PracticeSummary {
  if (!summary || typeof summary !== 'object') return false
  if ('moves' in summary) {
    return Array.isArray(summary.moves) && summary.moves.every((due) => due === null || Number.isFinite(due))
  }
  return (
    Array.isArray(summary.lines) &&
    summary.lines.every((line) => Array.isArray(line) && Number.isFinite(line[0]) && (line[1] === 0 || line[1] === 1))
  )
}

function validReviewCounts(summary: ReduceState['summary'] | undefined): boolean {
  return (
    Number.isInteger(summary?.reviewed) &&
    Number.isInteger(summary?.branches) &&
    Number.isInteger(summary?.lines) &&
    Number.isInteger(summary?.originalLines)
  )
}

export async function readSlotInfo(kv: KV, tool: Tool, slot: SlotRef): Promise<SlotInfo | null> {
  const meta = await readMeta(kv, tool, slot)
  if (!meta) return null
  const ref = typeof slot === 'string' ? { color: slot } : slot
  if (tool === 'reduce') {
    const state = await readReduceState(kv, slot)
    const review = state && state.hash === meta.hash && validReviewCounts(state.summary) ? state.summary : null
    return { slot: ref, meta, review, practice: null }
  }
  const summary = await kv.get<PracticeSummary>(slotKey('practice', slot, 'summary'))
  return { slot: ref, meta, review: null, practice: validPracticeCounts(summary) ? summary : null }
}

/** Enumerate metadata keys, never loading the full PGNs or practice histories. */
export async function listSlots(kv: KV, tool: Tool): Promise<SlotInfo[]> {
  const keys = (await kv.keys()).map(parseSlotKey)
  const rows = await Promise.all(
    keys.flatMap((entry) =>
      entry?.tool === tool && entry.part === 'meta' ? [readSlotInfo(kv, tool, entry.slot)] : [],
    ),
  )
  const savedAt = ({ meta }: SlotInfo) => (Number.isFinite(meta.savedAt) ? meta.savedAt : 0)
  return rows.filter((row): row is SlotInfo => row !== null).sort((a, b) => savedAt(b) - savedAt(a))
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

export function intactReview(s: ReduceState, hash: string): boolean {
  return (
    s.hash === hash &&
    Number.isFinite(s.savedAt) &&
    Number.isInteger(s.nodeCount) &&
    (s.format === undefined || s.format === 2) &&
    (s.order === undefined || s.order === 'depth' || s.order === 'line') &&
    (s.currentId === null || Number.isInteger(s.currentId)) &&
    typeof s.atEnd === 'boolean' &&
    (s.filter === 'all' || s.filter === 'mine' || s.filter === 'theirs') &&
    Array.isArray(s.disabled) &&
    s.disabled.every(Number.isInteger) &&
    Array.isArray(s.reviewed) &&
    s.reviewed.every(Number.isInteger) &&
    validReviewCounts(s.summary)
  )
}

/**
 * Versions before the White/Black slots kept one file and its review in localStorage.
 * This moves them into the slot of the side that file was reviewed for, and removes the
 * old copy only after the new one reads back intact. Anything unexpected leaves the old
 * data untouched. Returns the side it was moved to.
 */
export async function migrateLegacy(kv: KV, ls: Pick<Storage, 'getItem' | 'removeItem'> | null): Promise<Color | null> {
  if (!kv.persistent || !ls) return null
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
  if (!s || !intactReview(s, hash) || (s.color !== 'w' && s.color !== 'b') || typeof s.fileName !== 'string') return null
  const { color, fileName, ...state } = s
  const [existing, savedText, review] = await Promise.all([
    storedMeta(kv, 'reduce', color),
    readText(kv, 'reduce', color),
    readReduceState(kv, color),
  ])
  // Never overwrite another file or discard newer work on either side of a partial migration.
  if (existing && (existing.hash !== hash || existing.size !== text.length)) return null
  if (existing && (typeof existing.fileName !== 'string' || !Number.isFinite(existing.savedAt))) return null
  if (savedText !== null && savedText !== text) return null
  if (review && (!intactReview(review, hash) || review.savedAt < state.savedAt)) return null
  if (review?.savedAt === state.savedAt && JSON.stringify(review) !== JSON.stringify(state)) return null

  const meta = existing ?? { fileName, hash, size: text.length, savedAt: s.savedAt }
  const entries: Record<string, unknown> = {}
  if (!existing) entries[slotKey('reduce', color, 'meta')] = meta
  if (savedText === null) entries[slotKey('reduce', color, 'text')] = text
  if (!review) entries[slotKey('reduce', color, 'state')] = state
  // Request a flush before retiring the only copy outside IndexedDB.
  if (Object.keys(entries).length) await kv.put(entries, { durability: 'strict' })

  // A matching PGN hash alone says nothing about preserved edits or review progress.
  const [backMeta, backText, backState] = await Promise.all([
    storedMeta(kv, 'reduce', color),
    readText(kv, 'reduce', color),
    readReduceState(kv, color),
  ])
  if (backText !== text || JSON.stringify(backMeta) !== JSON.stringify(meta)) return null
  if (JSON.stringify(backState) !== JSON.stringify(review ?? state)) return null
  // Another tab may have saved a different game while these transactions ran.
  let retired = false
  await kv.put({}, { local() {
    if (ls.getItem(LEGACY_TEXT_KEY) !== text || ls.getItem(LEGACY_STATE_KEY) !== raw) return
    ls.removeItem(LEGACY_STATE_KEY)
    ls.removeItem(LEGACY_TEXT_KEY)
    retired = true
  } })
  return retired ? color : null
}
