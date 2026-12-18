// Adding your chosen response to an opponent's deviation, on request only.
//
// The saved PGN is never rewritten. The new moves go into a new chapter appended to the
// end of the text: the repertoire's own route to the last prepared position, the
// opponent's move and your response. Positions are shared, so the new chapter joins
// the existing tree there, and other move orders reach it by transposition.
//
// Before anything is written, the new text is parsed again: every existing chapter must
// read back exactly as before, the new moves must be legal and prepared, and every
// position that was in the repertoire must still be in it. Progress is untouched (cards are
// keyed by position). A reduced Practice copy also gets the chapter in its full source,
// with its Reduce switches carried over by move path, so a later save from Reduce keeps
// the move. Everything is written in one transaction, guarded like every other write.

import { Chess } from 'chess.js'
import { hashText, parseCached } from '../doc'
import { uciMove } from '../engine/uci'
import type { WritableNode } from '../pgn/write'
import { writeGame } from '../pgn/write'
import { START_FEN, type Color, type ParseResult } from '../pgn/types'
import {
  buildRepertoire,
  getLive,
  positionKey,
  routeTo,
  syncPositions,
  totals,
  visibleBranches,
  type PNode,
  type Repertoire,
  type RNode,
} from '../repertoire'
import { slotKey, type Slot } from '../storage/keys'
import { ConflictError, sameStoredValue, type KV } from '../storage/kv'
import {
  intactReview,
  type PracticeSettings,
  type PracticeSource,
  type ReduceState,
  type SlotMeta,
} from '../storage/slots'
import { lineText } from '../ui/format'

export interface ResponseRequest {
  /** Key of the last prepared position, where the opponent deviated. */
  before: string
  /** The opponent's move there (SAN). */
  deviation: string
  /** Your response after it (SAN or UCI). */
  response: string
}

export type Note =
  | { kind: 'transposes' }
  | { kind: 'second-choice'; existing: string[] }
  | { kind: 'chapters'; title: string }
  | { kind: 'depth'; maxMove: number }
  | { kind: 'reduced' }

interface Snapshot {
  meta: SlotMeta
  text: string
  source: PracticeSource | null
  state: ReduceState | null
  /** Reduce's unsaved switches. They belong to the same file as `state`. */
  draft: ReduceState | null
  settings: Partial<PracticeSettings> | undefined
  /** The stored values these were read from, by storage key. The write requires them unchanged. */
  raw: Record<string, unknown>
}

export interface AdditionPlan {
  slot: Slot
  /** The moves the new chapter adds after your existing route, e.g. "2…a6 3.c3". */
  added: string
  /** The whole new chapter, from the start. */
  line: string
  /** Its chapter name in Practice. */
  title: string
  notes: Note[]
  snapshot: Snapshot
  entries: Record<string, unknown>
}

export type PlanResult =
  | { kind: 'plan'; plan: AdditionPlan }
  | { kind: 'duplicate'; message: string }
  | { kind: 'error'; message: string }

export class AdditionError extends Error {}

const unchanged = 'Nothing was changed.'

// ---- reading the slot --------------------------------------------------------------------

/** Everything the addition reads or replaces. Progress is keyed by position and not touched. */
const SNAPSHOT_PARTS = ['meta', 'text', 'original', 'state', 'draft', 'settings'] as const

async function readSnapshot(kv: KV, slot: Slot): Promise<Snapshot | null> {
  const keys = SNAPSHOT_PARTS.map((part) => slotKey('practice', slot, part))
  const values = await Promise.all(keys.map((key) => kv.get<unknown>(key)))
  const raw = Object.fromEntries(keys.map((key, i) => [key, values[i]]))
  const [stored, text, source, state, draft, settings] = values as [
    SlotMeta | undefined, string | undefined, PracticeSource | undefined, ReduceState | undefined, ReduceState | undefined,
    Partial<PracticeSettings> | undefined,
  ]
  if (!stored || typeof text !== 'string') return null
  // Like readMeta: a missing display name in an older or damaged save shouldn't block.
  const meta = typeof stored.fileName === 'string' ? stored : { ...stored, fileName: 'Untitled repertoire' }
  return { meta, text, source: source ?? null, state: state ?? null, draft: draft ?? null, settings, raw }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function sameSnapshot(a: Snapshot, b: Snapshot) {
  return Object.keys(a.raw).every((key) => sameStoredValue(a.raw[key], b.raw[key]))
}

// ---- moves -----------------------------------------------------------------------------

interface Step {
  san: string
  fen: string
  color: Color
  moveNo: number
}

/** Replays SAN or UCI moves from a position. Null when any move is illegal. */
function replay(fen: string, moves: string[]): Step[] | null {
  const chess = new Chess()
  try {
    chess.load(fen)
  } catch {
    return null
  }
  const steps: Step[] = []
  for (const move of moves) {
    const [, turn, , , , full] = chess.fen().split(' ')
    let played
    try {
      played = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
        ? chess.move(uciMove(move))
        : chess.move(move)
    } catch {
      return null
    }
    if (!played || played.san === '--') return null
    steps.push({ san: played.san, fen: played.after, color: turn === 'b' ? 'b' : 'w', moveNo: Number(full) || 1 })
  }
  return steps
}

function rootFen(route: RNode[], at: PNode): string {
  if (route.length) return route[0].parent!.fen
  return (at.occurrences.find((o) => !o.parent) ?? at.occurrences[0]).fen
}

const livePosition = (rep: Repertoire, key: string) => getLive(rep).order.find((p) => p.key === key)
const liveKeys = (rep: Repertoire) => new Set(getLive(rep).order.map((p) => p.key))

interface Chapter {
  text: string
  title: string
  /** Every move of the chapter, e.g. "1.e4 c5 2.Nf3 a6 3.c3". */
  line: string
  /** Just the new moves, e.g. "2…a6 3.c3". */
  added: string
  plies: number
}

/** A chapter with the route to `start` in this repertoire, then the new moves. The
 * chapter name keeps Lichess-style "Study: Chapter" prefixes of other chapters intact. */
function writeChapter(rep: Repertoire, start: PNode, tail: string[]): Chapter | null {
  const route = routeTo(rep, start)
  const root = rootFen(route, start)
  const steps = replay(root, [...route.map((m) => m.san), ...tail])
  if (!steps || positionKey(steps[route.length - 1]?.fen ?? root) !== start.key) return null
  const nodes = steps.map((s): WritableNode & { children: WritableNode[] } => ({
    san: s.san, nags: [], commentsBefore: [], commentsAfter: [], children: [],
  }))
  for (let i = 0; i + 1 < nodes.length; i++) nodes[i].children.push(nodes[i + 1])
  const first = { san: '', fen: root, nags: [], commentsBefore: [], commentsAfter: [], children: nodes.slice(0, 1) }
  const added = lineText(steps.slice(route.length))
  const title = 'Added in Review · ' + lineText(steps.slice(-2))
  const headers: [string, string][] = [['Event', 'OpenMoves addition'], ['ChapterName', title]]
  if (root !== START_FEN) headers.push(['SetUp', '1'], ['FEN', root])
  return {
    text: writeGame(headers, first, '*', { comments: false, nags: false }),
    title, line: lineText(steps), added, plies: steps.length,
  }
}

function appended(text: string, chapter: string) {
  return text.replace(/\s+$/, '') + '\n\n' + chapter
}

/** The old text must read back unchanged, with exactly one more, clean chapter. */
function checkAppend(before: ParseResult, after: ParseResult, chapterMoves: number): boolean {
  if (after.games.length !== before.games.length + 1 || !same(after.warnings, before.warnings)) return false
  const write = (g: ParseResult['games'][number]) =>
    g.startFen + '\n' + writeGame(g.headers, g.root, g.result, { comments: true, nags: true })
  for (let i = 0; i < before.games.length; i++) if (write(before.games[i]) !== write(after.games[i])) return false
  let plies = 0
  for (let node = after.games.at(-1)!.root; node.children.length === 1; node = node.children[0]) plies++
  return plies === chapterMoves
}

function hasMoves(start: PNode, tail: string[]): boolean {
  let at: PNode | undefined = start
  for (const san of tail) {
    const next: RNode | undefined = at?.moves.find((m) => m.enabled && m.san === san)
    if (!next) return false
    at = next.pos
  }
  return true
}

// ---- Reduce switches -------------------------------------------------------------------

/** Root position and move path, which survive appending a chapter. Ids do not. */
export function signature(node: RNode): string {
  const sans: string[] = []
  let x = node
  for (; x.parent; x = x.parent) sans.push(x.san)
  return positionKey(x.fen) + '|' + sans.reverse().join(' ')
}

function applySwitches(rep: Repertoire, state: ReduceState) {
  for (const id of state.disabled) rep.nodes[id].enabled = false
  syncPositions(rep)
}

export function remapReduceState(state: ReduceState, from: Repertoire, to: Repertoire, hash: string, color: Color): ReduceState {
  const ids = new Map(to.nodes.map((n) => [signature(n), n.id]))
  const positions = new Map(to.positions.map((p) => [p.key, p.id]))
  const node = (id: number) => {
    const old = from.nodes[id]
    const next = old && ids.get(signature(old))
    if (next === undefined) throw new AdditionError('The saved switches do not match this repertoire. ' + unchanged)
    return next
  }
  // Saves before positions were shared store tree node ids for the review place.
  const place = (id: number) => {
    if (state.format !== 2) return from.nodes[id] ? node(id) : undefined
    const old = from.positions[id]
    return old ? positions.get(old.key) : undefined
  }
  const disabled = state.disabled.map(node)
  const places = (list: number[]) => list.flatMap((id) => place(id) ?? [])
  const reviewed = places(state.reviewed)
  const currentId = state.currentId == null ? null : (place(state.currentId) ?? null)
  for (const id of disabled) to.nodes[id].enabled = false
  syncPositions(to)
  const depth = state.depth && { ...state.depth, cut: state.depth.cut.map(node) }
  if (depth) to.depth = { ...depth, cut: new Set(depth.cut.map((id) => to.nodes[id])) }
  for (const id of reviewed) (state.format === 2 ? to.positions[id] : to.nodes[id].pos).reviewed = true
  const all = visibleBranches(to, 'all', color)
  return {
    ...state, hash, nodeCount: to.nodes.length, disabled, reviewed, currentId, savedAt: Date.now(),
    ...(state.decided && { decided: places(state.decided) }),
    ...(depth && { depth }),
    summary: {
      reviewed: all.filter((b) => b.reviewed).length,
      branches: all.length,
      lines: totals(to).lines,
      originalLines: to.original.lines,
    },
  }
}

// ---- planning --------------------------------------------------------------------------

interface Target {
  /** Where the new moves start, in this repertoire. */
  start: PNode
  tail: string[]
  existing: string[]
}

function locate(rep: Repertoire, request: ResponseRequest, color: Color): Target | string {
  const before = livePosition(rep, request.before)
  if (!before) return 'This position is not in the repertoire.'
  if (before.turn === color) return 'The deviation must be your opponent’s move.'
  const steps = replay(before.fen, [request.deviation, request.response])
  if (!steps) return replay(before.fen, [request.deviation]) ? 'That response is not a legal move here.' : 'The opponent’s move is not legal here.'
  const [deviation, response] = steps
  const after = livePosition(rep, positionKey(deviation.fen))
  if (after) {
    const existing = after.moves.filter((m) => m.enabled && m.from)
    if (existing.some((m) => m.san === response.san)) return { start: after, tail: [], existing: [response.san] }
    return { start: after, tail: [response.san], existing: existing.map((m) => m.san) }
  }
  return { start: before, tail: [deviation.san, response.san], existing: [] }
}

export async function planAddition(kv: KV, slot: Slot, request: ResponseRequest): Promise<PlanResult> {
  const snapshot = await readSnapshot(kv, slot)
  if (!snapshot) return { kind: 'error', message: 'This repertoire was removed. ' + unchanged }
  const { meta, text, source, state, draft, settings } = snapshot
  const color = slot.color
  const parsed = await parseCached(text, meta.hash)
  const rep = buildRepertoire(parsed.games)
  const found = locate(rep, request, color)
  if (typeof found === 'string') return { kind: 'error', message: found + ' ' + unchanged }
  if (!found.tail.length) return { kind: 'duplicate', message: 'This response is already in the repertoire. ' + unchanged }
  const chapter = writeChapter(rep, found.start, found.tail)
  if (!chapter) return { kind: 'error', message: 'Couldn’t follow this repertoire to the position. ' + unchanged }
  const nextText = appended(text, chapter.text)
  const reread = await parseCached(nextText)
  if (!checkAppend(parsed, reread, chapter.plies)) {
    return { kind: 'error', message: 'Couldn’t add the move without changing the saved PGN. ' + unchanged }
  }
  const nextRep = buildRepertoire(reread.games)
  const before = liveKeys(rep)
  const after = liveKeys(nextRep)
  const start = livePosition(nextRep, found.start.key)
  if (![...before].every((key) => after.has(key)) || !start || !hasMoves(start, found.tail)) {
    return { kind: 'error', message: 'The new line did not read back as prepared. ' + unchanged }
  }

  const notes: Note[] = []
  if (found.existing.length) notes.push({ kind: 'second-choice', existing: found.existing })
  const tail = replay(found.start.fen, found.tail)!
  const response = tail[tail.length - 1]
  if (before.has(positionKey(response.fen))) notes.push({ kind: 'transposes' })

  const entries: Record<string, unknown> = {
    [slotKey('practice', slot, 'text')]: nextText,
    [slotKey('practice', slot, 'meta')]: { ...meta, hash: hashText(nextText), size: nextText.length, savedAt: Date.now() },
    // Start-page counts are rebuilt the next time Practice opens.
    [slotKey('practice', slot, 'summary')]: undefined,
  }
  // Appending keeps every chapter number. A chapter selection gains only the new one.
  const chapters = settings?.chapters
  if (Array.isArray(chapters)) {
    entries[slotKey('practice', slot, 'settings')] = { ...settings, chapters: [...chapters, reread.games.length - 1] }
    notes.push({ kind: 'chapters', title: chapter.title })
  }
  const maxMove = settings?.maxMove
  if (typeof maxMove === 'number' && response.moveNo > maxMove) notes.push({ kind: 'depth', maxMove })

  if (source) {
    const reduced = await planReduced(source, state, found, color)
    if (typeof reduced === 'string') return { kind: 'error', message: reduced + ' ' + unchanged }
    entries[slotKey('practice', slot, 'original')] = reduced.source
    entries[slotKey('practice', slot, 'state')] = reduced.state
    entries[slotKey('practice', slot, 'draft')] = remapDraft(draft, reduced.from, reduced.source.text, reduced.games, color)
    notes.push({ kind: 'reduced' })
  } else entries[slotKey('practice', slot, 'draft')] = remapDraft(draft, buildRepertoire(parsed.games), nextText, reread.games, color)
  return { kind: 'plan', plan: { slot, added: chapter.added, line: chapter.line, title: chapter.title, notes, snapshot, entries } }
}

async function planReduced(source: PracticeSource, state: ReduceState | null, found: Target, color: Color) {
  const hash = hashText(source.text)
  const parsed = await parseCached(source.text, hash)
  const rep = buildRepertoire(parsed.games)
  if (!state || !intactReview(state, hash) || state.nodeCount !== rep.nodes.length || state.disabled.some((id) => !rep.nodes[id])) {
    return 'The saved Reduce switches do not match this repertoire.'
  }
  applySwitches(rep, state)
  const start = livePosition(rep, found.start.key)
  if (!start) return 'This copy is out of step with its Reduce source. Open it in Reduce and save it again.'
  // A position you switched off in Reduce stays your decision there.
  const live = getLive(rep).index
  for (const step of replay(start.fen, found.tail)!) {
    const key = positionKey(step.fen)
    const exists = rep.positions.find((p) => p.key === key)
    if (exists && !live.has(exists)) {
      return 'This line reaches a position you switched off in Reduce. Switch it on in Reduce instead.'
    }
  }
  if (hasMoves(start, found.tail)) return 'This copy is out of step with its Reduce source. Open it in Reduce and save it again.'
  const chapter = writeChapter(rep, start, found.tail)
  if (!chapter) return 'Couldn’t follow the Reduce source to the position.'
  const nextText = appended(source.text, chapter.text)
  const reread = await parseCached(nextText)
  if (!checkAppend(parsed, reread, chapter.plies)) return 'Couldn’t add the move to the Reduce source without changing it.'
  const next = buildRepertoire(reread.games)
  let nextState: ReduceState
  try {
    nextState = remapReduceState(state, rep, next, hashText(nextText), color)
  } catch (error) {
    return (error as Error).message
  }
  const nextStart = livePosition(next, found.start.key)
  const before = liveKeys(rep)
  const after = liveKeys(next)
  if (!nextStart || !hasMoves(nextStart, found.tail) || ![...before].every((key) => after.has(key))) {
    return 'The Reduce source did not read back as prepared.'
  }
  const chapters = source.chapters ? [...source.chapters, reread.games.length - 1] : null
  const nextSource: PracticeSource = { ...source, text: nextText, chapters }
  return { source: nextSource, state: nextState, from: rep, games: reread.games }
}

/** Reduce's unsaved switches, for the file with the new chapter. One that fits another file is dropped. */
function remapDraft(draft: ReduceState | null, from: Repertoire, text: string, games: ParseResult['games'], color: Color) {
  if (!draft || !intactReview(draft, draft.hash) || draft.nodeCount !== from.nodes.length) return undefined
  return remapReduceState(draft, from, buildRepertoire(games), hashText(text), color)
}

/** Chapters this feature added, by their full written text, with their names. */
async function addedChapters(text: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const game of (await parseCached(text)).games) {
    const header = (tag: string) => game.headers.find(([k]) => k === tag)?.[1]
    if (header('Event') !== 'OpenMoves addition') continue
    const written = game.startFen + '\n' + writeGame(game.headers, game.root, game.result, { comments: true, nags: true })
    found.set(written, header('ChapterName') ?? 'Added in Review')
  }
  return found
}

/** Names of the responses added in Review to `current` that `next` would drop. */
export async function additionsDroppedBy(current: string, next: string): Promise<string[]> {
  const kept = await addedChapters(next)
  return [...(await addedChapters(current))].filter(([written]) => !kept.has(written)).map(([, name]) => name)
}

const changed = () => new AdditionError('This repertoire changed in the meantime. ' + unchanged + ' Try again.')

/**
 * Writes the plan in one transaction, if the repertoire is still what it was planned from.
 * The comparison runs inside the write's own transaction, so a change saved by another tab
 * at any moment before the write (settings, a replaced file, a Reduce update, a rename)
 * makes the whole write fail instead of being overwritten.
 */
export async function applyAddition(kv: KV, plan: AdditionPlan): Promise<void> {
  // An early, friendly answer when the change is already visible.
  const current = await readSnapshot(kv, plan.slot)
  if (!current || !sameSnapshot(current, plan.snapshot)) throw changed()
  try {
    await kv.put(plan.entries, { match: plan.snapshot.raw })
  } catch (error) {
    if (error instanceof ConflictError) throw changed()
    throw error
  }
}
