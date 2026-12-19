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
//   practice/white/draft      the same, as changed in Reduce since: not used by Study until saved
//   practice/white/settings   depth, chapters, move hints, sound, playback speed, auto-advance
//   practice/white/progress   spaced-repetition cards, one per position and your move there
//   practice/white/summary    move counts for the start page
//
// and the same under …/black/…. Small preferences stay in localStorage.

import { hashText } from '../doc'
import type { Color } from '../pgn/types'
import type { ReplayScope } from '../practice/playback'
import type { SoundSet } from '../practice/sound'
import type { Exercise } from '../practice/deck'
import { applyAnswers, summarize, type Answer, type PracticeSummary, type Progress, type ScheduleSettings } from '../practice/srs'
import type { Order, SideFilter } from '../repertoire'
import { activateGuard, guardStorage, type Guard } from './generation'
import { parseSlotKey, PRACTICE_DEFAULTS_KEY, slotKey, type Part, type Slot, type Tool } from './keys'
import { ConflictError, memoryKV, openIndexedDb, sameStoredValue, type KV } from './kv'
import { browserLocalStore, LEGACY_STATE_KEY, LEGACY_TEXT_KEY } from './registry'

export { slotKey, sideSlug, type Slot, type Tool } from './keys'

// A bare color still addresses the original file for that side.
type SlotRef = Slot | Color

export const SIDES: readonly Color[] = ['w', 'b']

const PARTS: Record<Tool, Part[]> = {
  reduce: ['meta', 'text', 'state'],
  practice: ['meta', 'text', 'original', 'state', 'draft', 'settings', 'progress', 'summary'],
}

export interface SlotMeta {
  /** The id a Study repertoire had in Reduce, before it was added. Its old address still leads to it. */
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
  /** Ids of the tree nodes switched off. All ids number moves in written order: see `savedIds`. */
  disabled: number[]
  reviewed: number[]
  /** Ids of the positions where you chose which moves to keep (missing in older saves). */
  decided?: number[]
  /** The last move number kept, and which of the `disabled` moves are off only because of it. */
  depth?: { max: number; cut: number[] }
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
  /** Moves you already play in your games count as learned, unless this is false. */
  learnFromGames?: boolean
  /** When practice progress was last reset (ms since 1970). Answers given before it in
   * another tab are not saved after it. Not a preference: never part of the defaults. */
  progressResetAt?: number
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
      await migrateLegacy(guard.kv, browserLocalStore())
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

// ---- conditional writes ---------------------------------------------------------------
//
// A page writes what it read some time ago, and another tab may have saved a newer version
// since: an added response, a replaced file, other chapters or switches. Every repertoire
// writer below reads what is stored now and writes only while it is still exactly that,
// checked in the write's own transaction (`match`). It merges its own change into the newer
// data, or refuses with a RepertoireChangedError. A newer change is never written over.

/** Another tab changed, replaced or removed this repertoire. Nothing was written. */
export class RepertoireChangedError extends Error {
  constructor(message = 'This repertoire changed in another tab. Nothing was saved. Reopen it to continue.') {
    super(message)
    this.name = 'RepertoireChangedError'
  }
}

/** A conflict means another write came first: read again and redo the merge. */
const ATTEMPTS = 5

type Reader = <V>(key: string) => Promise<V | undefined>

export async function writeIfUnchanged<T>(
  kv: KV,
  plan: (read: Reader) => Promise<{ entries?: Record<string, unknown>; result: T }>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const seen: Record<string, unknown> = {}
    const read: Reader = async (key) => {
      const value = await kv.get<never>(key)
      seen[key] = value
      return value
    }
    const { entries, result } = await plan(read)
    if (!entries) return result
    try {
      await kv.put(entries, { match: seen })
      return result
    } catch (error) {
      if (!(error instanceof ConflictError) || attempt >= ATTEMPTS) throw error
    }
  }
}

/** Ids this page added or removed since `base`, applied to the stored list. Ascending. */
export function mergeIds(base: readonly number[], mine: readonly number[], theirs: readonly number[]): number[] {
  const before = new Set(base)
  const now = new Set(mine)
  const out = new Set(theirs)
  for (const id of now) if (!before.has(id)) out.add(id)
  for (const id of before) if (!now.has(id)) out.delete(id)
  return [...out].sort((a, b) => a - b)
}

/** A chapter selection: this page's additions and removals on top of the stored one. */
export function mergeChapters(
  base: number[] | null,
  mine: number[] | null,
  theirs: number[] | null,
  count: number,
): number[] | null {
  // Choosing all chapters is a choice of its own, and includes chapters added later.
  if (mine === null) return null
  const all = Array.from({ length: count }, (_, i) => i)
  const merged = mergeIds(base ?? all, mine, theirs ?? all)
  return theirs === null && sameStoredValue(merged, all) ? null : merged
}

const removedHere = (what: string) => `This repertoire was removed in another tab. ${what}`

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
 *
 * `expected` is the hash of the file the caller showed and is replacing, or null for an
 * empty slot. When the slot holds something else by the time of the write (another tab
 * added a response, replaced or removed the file), nothing is written. Settings saved in
 * the meantime are carried over.
 */
export async function saveFile(
  kv: KV,
  tool: Tool,
  slot: SlotRef,
  fileName: string,
  text: string,
  reducedFrom?: string,
  reduction?: PracticeReduction,
  expected?: string | null,
): Promise<SlotMeta> {
  const hash = hashText(text)
  const meta = await writeIfUnchanged(kv, async (read) => {
    const meta: SlotMeta = { fileName, hash, size: text.length, savedAt: Date.now() }
    if (reducedFrom) meta.reducedFrom = reducedFrom
    const stored = await read<SlotMeta>(slotKey(tool, slot, 'meta'))
    const previous = stored ? { ...stored, fileName: typeof stored.fileName === 'string' ? stored.fileName : 'Untitled repertoire' } : null
    if (expected !== undefined && (previous?.hash ?? null) !== expected) {
      throw new RepertoireChangedError(
        !previous ? removedHere('Nothing was saved.')
          : expected === null ? 'Another repertoire is already saved here. Nothing was saved.'
          : 'This repertoire changed in another tab. Nothing was saved. Reopen it and try again.',
      )
    }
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
      entries[slotKey(tool, slot, 'draft')] = undefined
      if (reduction && reducedFrom && !previous) {
        // Added from Reduce: it moves here, so nothing is stored twice.
        const from: Slot = { color: typeof slot === 'string' ? slot : slot.color, id: reducedFrom === 'legacy' ? undefined : reducedFrom }
        if ((await read<SlotMeta>(slotKey('reduce', from, 'meta')))?.hash === reduction.state.hash) {
          for (const part of PARTS.reduce) entries[slotKey('reduce', from, part)] = undefined
        }
      }
      if (!same) entries[slotKey(tool, slot, 'summary')] = undefined
      const settings = previous
        ? { ...DEFAULT_PRACTICE, ...(await read<Partial<PracticeSettings>>(slotKey('practice', slot, 'settings'))) }
        : preferencesOf(await read<Partial<PracticeSettings>>(PRACTICE_DEFAULTS_KEY))
      let chapters = same ? settings.chapters : null
      if (previous && settings.chapters && reduction?.original.chapters) {
        const prior = (await read<PracticeSource>(slotKey('practice', slot, 'original'))) ?? null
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
    return { entries, result: meta }
  })
  askToPersist()
  return meta
}

/**
 * Forgets the file and everything saved about it. With `confirmed`, the metadata the
 * person saw when they chose to remove it: a file changed since then is kept.
 */
export async function clearSlot(kv: KV, tool: Tool, slot: SlotRef, confirmed?: { meta: unknown }): Promise<void> {
  const entries = Object.fromEntries(PARTS[tool].map((p) => [slotKey(tool, slot, p), undefined]))
  if (!confirmed) return kv.put(entries)
  try {
    await kv.put(entries, { match: { [slotKey(tool, slot, 'meta')]: confirmed.meta } })
  } catch (error) {
    if (error instanceof ConflictError) {
      throw new RepertoireChangedError('This repertoire changed in another tab. Nothing was removed.')
    }
    throw error
  }
}

// ---- trimming -------------------------------------------------------------------------

export async function readPracticeSource(kv: KV, slot: SlotRef): Promise<PracticeSource | null> {
  return (await kv.get<PracticeSource>(slotKey('practice', slot, 'original'))) ?? null
}

export async function readReduceState(kv: KV, slot: SlotRef, tool: Tool = 'reduce'): Promise<ReduceState | null> {
  return (await kv.get<ReduceState>(slotKey(tool, slot, 'state'))) ?? null
}

/** What changed in Reduce since the repertoire was last saved to Study. Null when it belongs to another file. */
export async function readDraft(kv: KV, slot: SlotRef, hash: string): Promise<ReduceState | null> {
  const draft = await kv.get<ReduceState>(slotKey('practice', slot, 'draft'))
  return draft && intactReview(draft, hash) ? draft : null
}

export interface SavedReview {
  /** What was written: this page's state, with changes saved by another tab merged in. */
  state: ReduceState
  /** Another tab's switches or reviewed positions were kept. */
  merged: boolean
}

/** Switches belong to tree nodes of one text. Reviewed ids are position ids only in format 2. */
const sameTree = (a: ReduceState, b: ReduceState) =>
  a.hash === b.hash && a.nodeCount === b.nodeCount && Array.isArray(a.disabled) && Array.isArray(a.reviewed)

/**
 * Saves the trimming review of a repertoire: as the draft of the Study one whose file has
 * `practiceHash`, or of one that is only in Reduce. With `base`, the state this page last
 * read or saved: only the switches and reviewed positions it changed since then replace the
 * stored ones, so another tab's edits to the same file are kept. A file replaced or removed
 * in another tab is never given this page's state.
 */
export async function saveReduceState(kv: KV, slot: SlotRef, state: ReduceState, base?: ReduceState, practiceHash?: string): Promise<SavedReview> {
  const tool = practiceHash === undefined ? 'reduce' : 'practice'
  const key = slotKey(tool, slot, tool === 'reduce' ? 'state' : 'draft')
  return writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey(tool, slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Your edits weren’t saved.'))
    if (meta.hash !== (practiceHash ?? state.hash)) {
      throw new RepertoireChangedError('This repertoire was replaced in another tab. Your edits weren’t saved.')
    }
    const stored = await read<ReduceState>(key)
    let next = state
    if (base && stored && sameTree(stored, state) && sameTree(base, state)) {
      next = { ...state, disabled: mergeIds(base.disabled, state.disabled, stored.disabled) }
      if (stored.format === state.format && base.format === state.format) {
        next.reviewed = mergeIds(base.reviewed, state.reviewed, stored.reviewed)
        if (state.decided) next.decided = mergeIds(base.decided ?? [], state.decided, stored.decided ?? [])
      }
      if (sameStoredValue(state.depth, base.depth)) next.depth = stored.depth
    }
    const merged = (['disabled', 'reviewed', 'decided'] as const).some((list) => !sameStoredValue(next[list], state[list]))
    return { entries: { [key]: next }, result: { state: next, merged } }
  })
}

// ---- practice -------------------------------------------------------------------------

/** Preferences only (copied on import): chapter indices belong to one file, and a reset to one repertoire. */
function preferencesOf(settings: Partial<PracticeSettings> = {}): PracticeSettings {
  const { progressResetAt: _, ...preferences } = { ...DEFAULT_PRACTICE, ...settings, chapters: null }
  return preferences
}

/** What a page last read or saved of the defaults for new repertoires: `value` is the stored
 * entry as it was (undefined when none was saved). A save from that page is checked against it. */
export interface SeenDefaults {
  value: unknown
}

/** With `seen`, records what was read there. */
export async function readSavedPracticeDefaults(kv: KV, seen?: SeenDefaults): Promise<PracticeSettings | null> {
  const saved = await kv.get<Partial<PracticeSettings>>(PRACTICE_DEFAULTS_KEY)
  if (seen) seen.value = saved
  return saved ? preferencesOf(saved) : null
}

export async function readPracticeDefaults(kv: KV): Promise<PracticeSettings> {
  return (await readSavedPracticeDefaults(kv)) ?? { ...DEFAULT_PRACTICE }
}

/** Another tab saved different defaults after this page read them. Nothing was saved. */
export class DefaultsChangedError extends Error {
  /** What is stored now (undefined: none). */
  readonly current: unknown
  constructor(current: unknown) {
    super('Settings for new repertoires were changed in another tab. Nothing was saved.')
    this.name = 'DefaultsChangedError'
    this.current = current
  }
}

/**
 * Saves the defaults for new repertoires. With `seen`, only while they are still what that
 * page last read or saved (or already equal to these): defaults saved by another tab in the
 * meantime are never replaced without asking. Then throws a DefaultsChangedError with what is
 * stored now, to ask with. Resolves to what was stored, and records it in `seen`.
 */
export async function savePracticeDefaults(kv: KV, settings: PracticeSettings, seen?: SeenDefaults): Promise<PracticeSettings> {
  const value = preferencesOf(settings)
  if (!seen) {
    await kv.put({ [PRACTICE_DEFAULTS_KEY]: value })
    return value
  }
  await writeIfUnchanged(kv, async (read) => {
    const current = await read(PRACTICE_DEFAULTS_KEY)
    if (sameStoredValue(current, value)) return { result: undefined }
    if (!sameStoredValue(current, seen.value)) throw new DefaultsChangedError(current)
    return { entries: { [PRACTICE_DEFAULTS_KEY]: value }, result: undefined }
  })
  seen.value = value
  return value
}

export async function readSettings(kv: KV, slot: SlotRef): Promise<PracticeSettings> {
  const s = await kv.get<Partial<PracticeSettings>>(slotKey('practice', slot, 'settings'))
  return { ...DEFAULT_PRACTICE, ...s }
}

export interface SettingsBase {
  /** The settings this page last read or saved. Fields it hasn't changed since stay as stored. */
  base: PracticeSettings
  /** Hash of the file its chapter numbers refer to. */
  hash: string
  /** How many chapters that file has. */
  chapters: number
}

/**
 * Saves practice settings. With `from`, only the fields this page changed are written, over
 * the settings stored now: a chapter added by another tab (an added response) or another
 * change made there stays. A chapter choice is merged chapter by chapter, and refused when
 * the file changed since this page read it, because chapter numbers belong to one file.
 * Resolves to what was stored.
 */
export async function saveSettings(
  kv: KV,
  slot: SlotRef,
  settings: PracticeSettings,
  from?: SettingsBase,
): Promise<PracticeSettings> {
  const key = slotKey('practice', slot, 'settings')
  if (!from) {
    // A reset time belongs to the stored progress, not to the settings being written.
    return writeIfUnchanged(kv, async (read) => {
      const resetAt = (await read<Partial<PracticeSettings>>(key))?.progressResetAt
      const { progressResetAt: _, ...rest } = settings
      const next = resetAt === undefined ? rest : { ...rest, progressResetAt: resetAt }
      return { entries: { [key]: next }, result: next }
    })
  }
  const mine = settings as unknown as Record<string, unknown>
  const base = from.base as unknown as Record<string, unknown>
  const changed = [...new Set([...Object.keys(base), ...Object.keys(mine)])]
    .filter((k) => k !== 'progressResetAt' && !sameStoredValue(mine[k], base[k]))
  return writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey('practice', slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Your settings weren’t saved.'))
    const stored: PracticeSettings = { ...DEFAULT_PRACTICE, ...(await read<Partial<PracticeSettings>>(key)) }
    if (!changed.length) return { result: stored }
    const next = { ...stored } as unknown as Record<string, unknown>
    for (const k of changed) {
      if (k !== 'chapters') {
        if (mine[k] === undefined) delete next[k]
        else next[k] = mine[k]
        continue
      }
      if (meta.hash !== from.hash) {
        throw new RepertoireChangedError(
          'This repertoire changed in another tab, so its chapters may be numbered differently. ' +
          'Your chapter choice wasn’t saved. Reopen it to choose chapters.',
        )
      }
      next.chapters = mergeChapters(from.base.chapters, settings.chapters, stored.chapters, from.chapters)
    }
    return { entries: { [key]: next }, result: next as unknown as PracticeSettings }
  })
}

export async function readProgress(kv: KV, slot: SlotRef): Promise<Progress> {
  return (await kv.get<Progress>(slotKey('practice', slot, 'progress'))) ?? {}
}

/**
 * Replaces the whole progress of a repertoire. Not for the practice screen, which saves its
 * answers with `saveAnswers`: this one would write over answers saved by another tab.
 */
export async function saveProgress(kv: KV, slot: SlotRef, progress: Progress, summary: PracticeSummary): Promise<void> {
  await kv.put({ [slotKey('practice', slot, 'progress')]: progress, [slotKey('practice', slot, 'summary')]: summary })
}

/** When practice progress was last reset, or 0. */
export function progressResetTime(settings: Partial<PracticeSettings> | undefined): number {
  const at = settings?.progressResetAt
  return typeof at === 'number' && Number.isFinite(at) ? at : 0
}

/** The moves a page practises, for the counts on the start page. */
export interface PracticeDeck {
  /** The file the deck was built from. Counts are only saved while it is still stored. */
  hash: string
  deck: Exercise[]
}

export interface SavedAnswers {
  /** What is stored now: these answers on top of answers other tabs saved. */
  progress: Progress
  /** Answers given before a reset in another tab, which cleared them. Not saved. */
  dropped: number
  /** When progress was last reset, or 0. */
  resetAt: number
}

/**
 * Saves answers given on a practice page since its last save, oldest first, on top of the
 * progress stored now: answers saved by another tab in the meantime stay, and a reset made
 * there isn't undone (see `applyAnswers`). The counts for the start page are worked out from
 * the result, for `deck`. A repertoire removed in another tab gets nothing.
 */
export async function saveAnswers(kv: KV, slot: SlotRef, answers: readonly Answer[], deck?: PracticeDeck): Promise<SavedAnswers> {
  return writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey('practice', slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Your answers weren’t saved.'))
    const resetAt = progressResetTime(await read<Partial<PracticeSettings>>(slotKey('practice', slot, 'settings')))
    const stored = (await read<Progress>(slotKey('practice', slot, 'progress'))) ?? {}
    const { progress, dropped } = applyAnswers(stored, answers, resetAt)
    const result: SavedAnswers = { progress, dropped, resetAt }
    if (dropped === answers.length) return { result }
    const entries: Record<string, unknown> = { [slotKey('practice', slot, 'progress')]: progress }
    // Counts for a file replaced in another tab are for that tab to save.
    if (deck && deck.hash === meta.hash) entries[slotKey('practice', slot, 'summary')] = summarize(deck.deck, progress, Date.now())
    return { entries, result }
  })
}

/** Saves the counts for the start page, from the progress stored now. */
export async function saveSummary(kv: KV, slot: SlotRef, deck: PracticeDeck): Promise<void> {
  await writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey('practice', slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Nothing was saved.'))
    if (meta.hash !== deck.hash) return { result: undefined }
    const progress = (await read<Progress>(slotKey('practice', slot, 'progress'))) ?? {}
    const summary = summarize(deck.deck, progress, Date.now())
    return { entries: { [slotKey('practice', slot, 'summary')]: summary }, result: undefined }
  })
}

/**
 * Clears the review history of a repertoire: everything saved until now, from any tab. The
 * time is kept with its settings, so that answers given before it in another tab and saved
 * after it are dropped, while later ones count. Resolves to that time.
 */
export async function resetProgress(kv: KV, slot: SlotRef, at = Date.now()): Promise<number> {
  return writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey('practice', slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Nothing was reset.'))
    const settings = (await read<Partial<PracticeSettings>>(slotKey('practice', slot, 'settings'))) ?? { ...DEFAULT_PRACTICE }
    const resetAt = Math.max(at, progressResetTime(settings))
    return {
      entries: {
        [slotKey('practice', slot, 'progress')]: undefined,
        [slotKey('practice', slot, 'summary')]: undefined,
        [slotKey('practice', slot, 'settings')]: { ...settings, progressResetAt: resetAt },
      },
      result: resetAt,
    }
  })
}

// ---- start pages ----------------------------------------------------------------------

export interface SlotInfo {
  /** Where it is stored: 'reduce' until it is added to Study. */
  tool: Tool
  slot: Slot
  meta: SlotMeta
  /** Trimming: how far the review got (null before the first save). */
  review: ReduceState['summary'] | null
  /** Not in Study yet, or with changes in Reduce that Study doesn't have. */
  unsaved: boolean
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
  const state = await readReduceState(kv, slot, tool)
  if (tool === 'reduce') {
    const review = state && state.hash === meta.hash && validReviewCounts(state.summary) ? state.summary : null
    return { tool, slot: ref, meta, review, unsaved: true, practice: null }
  }
  const [summary, draft] = await Promise.all([
    kv.get<PracticeSummary>(slotKey('practice', slot, 'summary')), readDraft(kv, slot, state?.hash ?? meta.hash),
  ])
  const last = draft ?? state
  return {
    tool, slot: ref, meta,
    review: last && validReviewCounts(last.summary) ? last.summary : null,
    unsaved: !!draft && !sameStoredValue(draft.disabled, state?.disabled ?? []),
    practice: validPracticeCounts(summary) ? summary : null,
  }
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

/** Renames the newest stored version: a file changed in another tab keeps its new contents. */
export async function renameSlot(kv: KV, tool: Tool, slot: Slot, fileName: string): Promise<void> {
  const name = fileName.trim()
  if (!name) return
  await writeIfUnchanged(kv, async (read) => {
    const meta = await read<SlotMeta>(slotKey(tool, slot, 'meta'))
    if (!meta) throw new RepertoireChangedError(removedHere('Nothing was renamed.'))
    return { entries: { [slotKey(tool, slot, 'meta')]: { ...meta, fileName: name } }, result: undefined }
  })
}

// ---- data from older versions ---------------------------------------------------------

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
    (s.decided === undefined || (Array.isArray(s.decided) && s.decided.every(Number.isInteger))) &&
    (s.depth === undefined || (Number.isInteger(s.depth?.max) && Array.isArray(s.depth.cut) && s.depth.cut.every(Number.isInteger))) &&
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
  // Request a flush before retiring the only copy outside IndexedDB. Each entry is written
  // only while it is still missing: another tab opened at the same time may have moved the
  // data and saved edits since this one read it. Then nothing is written here.
  if (Object.keys(entries).length) {
    const missing = Object.fromEntries(Object.keys(entries).map((key) => [key, undefined]))
    try {
      await kv.put(entries, { durability: 'strict', match: missing })
    } catch (error) {
      if (error instanceof ConflictError) return null
      throw error
    }
  }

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
