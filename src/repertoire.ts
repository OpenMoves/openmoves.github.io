// The review model.
//
// Tree: every game ("chapter") of the PGN is merged into one move tree per starting
// position. An RNode is a move; its `fen` is the position after it. Switches live on moves.
//
// Positions: the same position is often reached by different move orders (transpositions).
// Every tree node points to a PNode shared by all nodes standing on that position, and the
// position is what counts:
//  - a decision at a position applies to every move order that reaches it;
//  - a position that any kept line reaches keeps its continuation, wherever in the file
//    that continuation was written (so dropping 3.Nc3 keeps the main-line positions that
//    your 3.Nf3 lines transpose into).

import { chapterTitles } from './pgn/headers'
import { writtenOrder } from './pgn/parse'
import { START_FEN, turnOf, type Color, type Game, type MoveNode } from './pgn/types'

export interface RNode {
  /** Preorder index in the tree; stable for a given PGN text. Saved reviews use `savedIds`. */
  id: number
  san: string
  from: string
  to: string
  /** Position after the move (root: starting position), numbered like `moveNo`. */
  fen: string
  /** Side to move in this position. */
  turn: Color
  /** Side that played the move leading here, and its move number (root: 0). */
  color: Color
  moveNo: number
  /** Half-moves from the root. */
  ply: number
  parent: RNode | null
  children: RNode[]
  /** The game nodes merged into this one. */
  sources: MoveNode[]
  /** Indices of the games that contain this node, ascending. */
  chapters: number[]
  enabled: boolean
  /** The position this node stands on (shared with its transpositions). */
  pos: PNode
}

/** A move of a line, with the position after it. */
export type LineMove = Pick<RNode, 'san' | 'color' | 'moveNo' | 'from' | 'to' | 'fen'>

export interface PNode {
  /** Index in `Repertoire.positions` (book order of first appearance); stable for a given text. */
  id: number
  /** FEN without the move counters. */
  key: string
  fen: string
  turn: Color
  ply: number
  /** Tree nodes standing on this position, in book order. */
  occurrences: RNode[]
  /** One tree node per different move from here (its first appearance in book order). */
  moves: RNode[]
  reviewed: boolean
  /** You chose which of its moves to keep, even if you kept them all. */
  decided: boolean
}

export interface Stats {
  /** Lines = end positions. */
  lines: number
  /** Positions after the starting point. */
  moves: number
  /** Branch points at or below the starting point. */
  branches: number
  /** Move number of the deepest line. */
  lastMoveNo: number
}

export interface Repertoire {
  games: Game[]
  titles: string[]
  roots: RNode[]
  /** All tree nodes, indexed by id. */
  nodes: RNode[]
  /** All positions, indexed by id. */
  positions: PNode[]
  nodeOf: Map<MoveNode, RNode>
  original: Stats
  /** Set by `setDepth`: the last move number kept, and the moves it switched off. */
  depth: { max: number; cut: Set<RNode> } | null
  /** Bumped by `markChanged` whenever switches change; cached results depend on it. */
  version: number
}

export type SideFilter = 'all' | 'mine' | 'theirs'
export const DEFAULT_FILTER: SideFilter = 'mine'

/** Review order: every move-1 choice, then every move-2 choice… or one line at a time. */
export type Order = 'depth' | 'line'

/** Number of the next move in a position. */
/** The number of the next move, from a FEN. */
export const nextMoveNo = (fen: string) => Number(fen.split(' ')[5]) || 1

function makeNode(parent: RNode | null, src: MoveNode): RNode {
  const turn = turnOf(src.fen)
  return {
    id: -1,
    san: src.san,
    from: src.from,
    to: src.to,
    fen: src.fen,
    turn,
    color: parent ? parent.turn : turn === 'w' ? 'b' : 'w',
    moveNo: parent ? nextMoveNo(parent.fen) : 0,
    ply: parent ? parent.ply + 1 : 0,
    parent,
    children: [],
    sources: [],
    chapters: [],
    enabled: true,
    pos: undefined as unknown as PNode, // set once positions are built
  }
}

/** Positions are compared without the move counters. */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

/**
 * A chapter set up from a later position numbers its moves its own way, often from 1. Where
 * another chapter plays into that position, it takes that chapter's move numbers and depth.
 */
function alignNumbers(roots: RNode[], nodes: RNode[]): void {
  const start = positionKey(START_FEN)
  const trust = (r: RNode) => (r.pos.key === start ? 2 : nextMoveNo(r.fen) > 1 ? 1 : 0)
  const left = [...roots].sort((a, b) => trust(b) - trust(a))
  const reached = new Map<PNode, RNode>()
  while (left.length) {
    const [root] = left.splice(Math.max(0, left.findIndex((r) => reached.has(r.pos))), 1)
    const at = reached.get(root.pos)
    const shift = at ? nextMoveNo(at.fen) - nextMoveNo(root.fen) : 0
    for (const n of nodes.slice(root.id, roots[roots.indexOf(root) + 1]?.id)) {
      if (at) n.ply += at.ply
      if (shift) {
        if (n.parent) n.moveNo += shift
        n.fen = n.fen.replace(/\d+$/, (no) => String(Number(no) + shift))
      }
      if (!reached.has(n.pos)) reached.set(n.pos, n)
    }
  }
}

export function buildRepertoire(games: Game[]): Repertoire {
  const roots: RNode[] = []
  const rootByKey = new Map<string, RNode>()
  const nodeOf = new Map<MoveNode, RNode>()

  for (const g of games) {
    const key = positionKey(g.startFen)
    let root = rootByKey.get(key)
    if (!root) {
      root = makeNode(null, g.root)
      rootByKey.set(key, root)
      roots.push(root)
    }
    const stack: [MoveNode, RNode][] = [[g.root, root]]
    while (stack.length) {
      const [src, dst] = stack.pop()!
      dst.sources.push(src)
      nodeOf.set(src, dst)
      if (dst.chapters[dst.chapters.length - 1] !== g.index) dst.chapters.push(g.index)
      for (const child of src.children) {
        let d = dst.children.find((c) => c.san === child.san)
        if (!d) {
          d = makeNode(dst, child)
          dst.children.push(d)
        }
        stack.push([child, d])
      }
    }
  }

  const nodes: RNode[] = []
  const stack = [...roots].reverse()
  while (stack.length) {
    const n = stack.pop()!
    n.id = nodes.length
    nodes.push(n)
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i])
  }

  const positions: PNode[] = []
  const byKey = new Map<string, PNode>()
  for (const n of nodes) {
    const key = positionKey(n.fen)
    let p = byKey.get(key)
    if (!p) {
      p = { id: positions.length, key, fen: n.fen, turn: n.turn, ply: n.ply, occurrences: [], moves: [], reviewed: false, decided: false }
      byKey.set(key, p)
      positions.push(p)
    }
    p.occurrences.push(n)
    n.pos = p
  }
  alignNumbers(roots, nodes)
  for (const p of positions) {
    p.fen = p.occurrences[0].fen
    p.ply = p.occurrences[0].ply
    const seen = new Set<string>()
    for (const o of p.occurrences) {
      for (const c of o.children) {
        if (seen.has(c.san)) continue
        seen.add(c.san)
        p.moves.push(c)
      }
    }
  }

  const rep: Repertoire = {
    games,
    titles: chapterTitles(games),
    roots,
    nodes,
    positions,
    nodeOf,
    original: { lines: 0, moves: 0, branches: 0, lastMoveNo: 0 },
    depth: null,
    version: 0,
  }
  rep.original = totals(rep)
  return rep
}

/** Saved ids of the tree nodes and positions, by id, and the nodes and positions by saved id. */
export interface SavedIds {
  node: number[]
  position: number[]
  nodes: RNode[]
  positions: PNode[]
}

const savedIdCache = new WeakMap<Repertoire, SavedIds | null>()

/**
 * Saved reviews number nodes and positions with every position's moves in the order the
 * file wrote them, as the released parser kept them. The parser now moves an outer line's
 * move first when a variation reached that position earlier (1.e4 e5 (1...e5 2.Nf3) 2.Nc3),
 * so those files number differently in memory. Null when the numbering is the same.
 */
export function savedIds(rep: Repertoire): SavedIds | null {
  const cached = savedIdCache.get(rep)
  if (cached !== undefined) return cached
  let ids: SavedIds | null = null
  if (rep.nodes.some((n) => n.sources.some((s) => writtenOrder(s) !== s.children))) {
    // Number the tree as buildRepertoire does, with each game's moves in written order.
    const nodes: RNode[] = []
    const stack = [...rep.roots].reverse()
    while (stack.length) {
      const n = stack.pop()!
      nodes.push(n)
      const children: RNode[] = []
      for (const src of n.sources) {
        for (const child of writtenOrder(src)) {
          const d = rep.nodeOf.get(child)!
          if (!children.includes(d)) children.push(d)
        }
      }
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
    }
    const positions = [...new Set(nodes.map((n) => n.pos))]
    const node: number[] = []
    const position: number[] = []
    nodes.forEach((n, i) => (node[n.id] = i))
    positions.forEach((p, i) => (position[p.id] = i))
    ids = { node, position, nodes, positions }
  }
  savedIdCache.set(rep, ids)
  return ids
}

// ---- switches ---------------------------------------------------------------------------

/** Whether other moves are switched off than the ones in `off`. */
export const switchesDiffer = (rep: Repertoire, off: Set<RNode>) => rep.nodes.some((n) => off.has(n) === n.enabled)

export function markChanged(rep: Repertoire): void {
  rep.version++
}

/** Every tree node that plays this move from this position, whatever the move order before. */
export function sameMoves(move: RNode): RNode[] {
  if (!move.parent) return [move]
  const out: RNode[] = []
  for (const o of move.parent.pos.occurrences) for (const c of o.children) if (c.san === move.san) out.push(c)
  return out
}

/**
 * Switches a move on or off at its position, for every move order that reaches it.
 * Returns the previous switch of each tree node it changed (for undo).
 */
export function setMove(rep: Repertoire, move: RNode, on: boolean): { node: RNode; was: boolean }[] {
  const changed = sameMoves(move)
    .filter((n) => n.enabled !== on)
    .map((n) => ({ node: n, was: n.enabled }))
  for (const c of changed) c.node.enabled = on
  if (changed.length) markChanged(rep)
  return changed
}

const isBeyond = (p: PNode, max: number) => p.occurrences.every((n) => nextMoveNo(n.fen) > max)

/**
 * Ends every line after move `max` (null: none), by switching off the moves that go past it.
 * Moves an earlier depth switched off come back first. Those you switched off yourself stay off.
 */
export function setDepth(rep: Repertoire, max: number | null): void {
  for (const n of rep.depth?.cut ?? []) n.enabled = true
  rep.depth = max === null ? null : { max, cut: new Set() }
  if (rep.depth) {
    const { max, cut } = rep.depth
    for (const p of rep.positions) {
      // Only the first moves past it: nothing after them can be reached.
      if (!isBeyond(p, max) || p.occurrences.every((n) => n.parent && isBeyond(n.parent.pos, max))) continue
      for (const n of p.moves.flatMap(sameMoves)) if (n.enabled) cut.add(n)
    }
    for (const n of cut) n.enabled = false
  }
  markChanged(rep)
}

/** The switched-on moves from a position, in book order. Without any, its line ends there. */
export const keptMoves = (p: PNode) => p.moves.filter((m) => m.enabled)
/** The moves prepared in a position: kept, and playable on the board (a null move isn't). */
export const preparedReplies = (p: PNode) => p.moves.filter((m) => m.enabled && m.from)

/** Whether you chose the moves to keep here. Until then they are all on. */
export const isDecided = (p: PNode) => p.decided || p.moves.some((m) => !m.enabled)

/**
 * Makes every move order of a position agree (for state saved before positions were shared):
 * a move stays on if it is on anywhere, so nothing you kept is lost.
 */
export function syncPositions(rep: Repertoire): void {
  for (const p of rep.positions) {
    for (const m of p.moves) {
      const all = sameMoves(m)
      if (all.some((n) => n.enabled) && all.some((n) => !n.enabled)) for (const n of all) n.enabled = true
    }
  }
  markChanged(rep)
}

// ---- what is reachable ------------------------------------------------------------------

export interface Live {
  /** Reachable positions in book order (depth first, main moves first). */
  order: PNode[]
  index: Map<PNode, number>
  /** The move through which each position is first reached in book order (null at the start). */
  via: Map<PNode, RNode | null>
}

const liveCache = new WeakMap<Repertoire, { version: number; live: Live }>()

/** Positions reachable from the start through switched-on moves, across transpositions. */
export function getLive(rep: Repertoire): Live {
  const cached = liveCache.get(rep)
  if (cached && cached.version === rep.version) return cached.live
  const order: PNode[] = []
  const index = new Map<PNode, number>()
  const via = new Map<PNode, RNode | null>()
  const stack: [PNode, RNode | null][] = []
  for (let i = rep.roots.length - 1; i >= 0; i--) stack.push([rep.roots[i].pos, null])
  while (stack.length) {
    const [p, m] = stack.pop()!
    if (index.has(p)) continue
    index.set(p, order.length)
    order.push(p)
    via.set(p, m)
    for (let i = p.moves.length - 1; i >= 0; i--) {
      const mv = p.moves[i]
      if (mv.enabled && !index.has(mv.pos)) stack.push([mv.pos, mv])
    }
  }
  const live = { order, index, via }
  liveCache.set(rep, { version: rep.version, live })
  return live
}

export function isLive(rep: Repertoire, p: PNode): boolean {
  return getLive(rep).index.has(p)
}

/** Moves from the root to `n` along its own line in the tree (root excluded). */
export function pathTo(n: RNode): RNode[] {
  const path: RNode[] = []
  for (let x: RNode | null = n; x && x.parent; x = x.parent) path.push(x)
  return path.reverse()
}

/** The move that brings you to this position in your repertoire (first route in book order). */
export function arrival(rep: Repertoire, p: PNode): RNode | null {
  const v = getLive(rep).via.get(p)
  if (v !== undefined) return v
  const first = p.occurrences[0]
  return first.parent ? first : null
}

/** Moves from the start to the position along the route `arrival` follows. */
export function routeTo(rep: Repertoire, p: PNode): RNode[] {
  const { via } = getLive(rep)
  if (!via.has(p)) return pathTo(p.occurrences[0])
  const route: RNode[] = []
  for (let m = via.get(p); m; m = via.get(m.parent!.pos)) route.push(m)
  return route.reverse()
}

/** Reachable branch points, in review order. One where the chosen depth ends the lines has nothing to choose. */
export function visibleBranches(rep: Repertoire, filter: SideFilter, color: Color, order: Order = 'line'): PNode[] {
  const live = getLive(rep)
  const shown = (p: PNode) => filter === 'all' || (filter === 'mine') === (p.turn === color)
  const ended = (p: PNode) => !!rep.depth && isBeyond(p, rep.depth.max) && !keptMoves(p).length
  const out = live.order.filter((p) => p.moves.length > 1 && shown(p) && !ended(p))
  if (order === 'depth') out.sort((a, b) => a.ply - b.ply || live.index.get(a)! - live.index.get(b)!)
  return out
}

/**
 * How far your own moves are reduced, over the branch points still reachable: not reviewed yet
 * (`fresh`), reviewed with one move kept or none (`single`), and reviewed with several (`multiple`).
 */
export function reductionProgress(rep: Repertoire, color: Color) {
  const mine = visibleBranches(rep, 'mine', color)
  const seen = mine.filter((p) => p.reviewed)
  const multiple = seen.filter((p) => keptMoves(p).length > 1).length
  return { fresh: mine.length - seen.length, single: seen.length - multiple, multiple }
}

/** Where a reachable position sits in the review order (-1 when it is not reachable). */
export function orderRank(rep: Repertoire, p: PNode, order: Order): number {
  const i = getLive(rep).index.get(p)
  if (i === undefined) return -1
  return order === 'depth' ? p.ply * (rep.positions.length + 1) + i : i
}

// ---- statistics --------------------------------------------------------------------------

/** The lines that playing this move keeps (its own switch is ignored; transpositions count once). */
export function linesAfter(move: RNode): number {
  // The loop goes on to the positions added in it.
  const reached = new Set([move.pos])
  let lines = 0
  for (const p of reached) {
    const kept = keptMoves(p)
    for (const m of kept) reached.add(m.pos)
    if (!kept.length) lines++
  }
  return lines
}

export function totals(rep: Repertoire): Stats {
  const live = getLive(rep)
  let lines = 0
  let moves = 0
  let branches = 0
  let lastMoveNo = 0
  for (const p of live.order) {
    if (p.moves.length > 1) branches++
    // An empty starting position is not a line. A chapter can also start
    // at a position reached by a kept move in another chapter.
    if (!live.via.get(p) && !p.occurrences.some((m) => m.enabled && m.parent && live.index.has(m.parent.pos))) continue
    moves++
    if (!keptMoves(p).length) {
      lines++
      lastMoveNo = Math.max(lastMoveNo, p.occurrences[0].moveNo)
    }
  }
  return { lines, moves, branches, lastMoveNo }
}

/** The lines of the whole file, each ended at the chosen depth: how many `totals` could keep. */
export function linesInDepth(rep: Repertoire): number {
  if (!rep.depth) return rep.original.lines
  const { max } = rep.depth
  // The loop goes on to the positions added in it.
  const reached = new Set(rep.roots.map((root) => root.pos))
  const played = new Set<PNode>()
  const ends: PNode[] = []
  for (const p of reached) {
    const moves = isBeyond(p, max) ? [] : p.moves
    for (const m of moves) {
      reached.add(m.pos)
      played.add(m.pos)
    }
    if (!moves.length) ends.push(p)
  }
  // A starting position no move leads to is not a line.
  return ends.filter((p) => played.has(p)).length
}

/** A repertoire's counts on the Reduce page: the same branch points as its Progress, and its lines. */
export function reductionSummary(rep: Repertoire, color: Color) {
  const { fresh, single, multiple } = reductionProgress(rep, color)
  const reviewed = single + multiple
  return { reviewed, branches: fresh + reviewed, lines: totals(rep).lines, originalLines: linesInDepth(rep) }
}

/** Follows the first switched-on move from the position after `move`, up to `plies` moves. */
export function mainContinuation(move: RNode, plies: number): { moves: RNode[]; more: boolean } {
  const moves: RNode[] = []
  const seen = new Set<PNode>([move.pos])
  let p = move.pos
  while (moves.length < plies) {
    const next = p.moves.find((m) => m.enabled)
    if (!next || seen.has(next.pos)) return { moves, more: false }
    moves.push(next)
    seen.add(next.pos)
    p = next.pos
  }
  return { moves, more: keptMoves(p).length > 0 }
}

/**
 * Which games survive the export when chapters are kept separate.
 *
 * A game stays if at least one of its own lines is still complete. A game that lost all
 * of its lines is dropped, unless it is the only game reaching a position where a line now
 * ends. Games without moves always stay. Continuations that only survive through a
 * transposition are written into a kept game by the exporter.
 */
export function chapterSurvival(rep: Repertoire): boolean[] {
  const ends = new Set(getLive(rep).order.filter((p) => !keptMoves(p).length))

  const kept = rep.games.map(() => false)
  const endsOf: PNode[][] = rep.games.map(() => [])
  const covered = new Set<PNode>()

  rep.games.forEach((g, i) => {
    if (!g.root.children.length) {
      kept[i] = true
      return
    }
    let ownLineAlive = false
    const s: MoveNode[] = [g.root]
    while (s.length) {
      const m = s.pop()!
      const r = rep.nodeOf.get(m)!
      if (ends.has(r.pos)) endsOf[i].push(r.pos)
      if (!m.children.length) ownLineAlive = true
      for (const c of m.children) if (rep.nodeOf.get(c)!.enabled) s.push(c)
    }
    if (ownLineAlive) {
      kept[i] = true
      for (const e of endsOf[i]) covered.add(e)
    }
  })

  rep.games.forEach((_, i) => {
    if (kept[i]) return
    if (endsOf[i].some((e) => !covered.has(e))) {
      kept[i] = true
      for (const e of endsOf[i]) covered.add(e)
    }
  })
  return kept
}

// ---- comments and annotations ------------------------------------------------------------

/** Without commands like [%cal], and without the stray spaces of "g1 -Knight", "Ng1 - f3" and "f6 .". */
function displayComments(comments: string[]): string[] {
  const out: string[] = []
  for (const c of comments) {
    const text = c.replace(/\[%[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
      .replace(/ (?=[,;:!?]|\.(?!\.)|-[A-Za-z])/g, '').replace(/([a-h][1-8]) - (?=[a-h][1-8]\b)/g, '$1-')
    if (text && !out.includes(text)) out.push(text)
  }
  return out
}

/** The notes attached to this exact move in the original chapter. */
export function sourceComments(source: MoveNode): string[] {
  return displayComments([...source.commentsBefore, ...source.commentsAfter])
}

/** Comments about a position: those after every move that reaches it (and game intros at the start). */
export function positionComments(p: PNode): string[] {
  return displayComments(p.occurrences.flatMap((n) => n.sources.flatMap((s) => s.commentsAfter)))
}

/** Comments on a move, from every move order that plays it. */
export function moveComments(m: RNode): string[] {
  return [...new Set(sameMoves(m).flatMap((n) => n.sources.flatMap(sourceComments)))]
}

export function moveNags(m: RNode): number[] {
  return [...new Set(sameMoves(m).flatMap((n) => n.sources.flatMap((s) => s.nags)))]
}

export function moveChapters(m: RNode): number[] {
  return [...new Set(sameMoves(m).flatMap((n) => n.chapters))].sort((a, b) => a - b)
}

/** UCI notation of the move that led to `n` (null for a null move or the root). */
export function uciOf(n: Pick<RNode, 'from' | 'to' | 'san'>): string | null {
  if (!n.from) return null
  const promotion = /=([QRBN])/.exec(n.san)?.[1]?.toLowerCase() ?? ''
  return n.from + n.to + promotion
}

// ---- similar positions ------------------------------------------------------------------

/** The board as 64 characters (a8…h1), one piece letter or '.' per square. */
export function boardKey(fen: string): string {
  let out = ''
  for (const ch of fen.split(' ')[0]) {
    if (ch === '/') continue
    out += ch >= '1' && ch <= '8' ? '.'.repeat(Number(ch)) : ch
  }
  return out
}

const boards = new WeakMap<PNode, string>()
function boardOf(p: PNode): string {
  let b = boards.get(p)
  if (b === undefined) {
    b = boardKey(p.fen)
    boards.set(p, b)
  }
  return b
}

/** Number of squares holding something different; stops counting past `max`. */
export function squareDistance(a: string, b: string, max = 64): number {
  let d = 0
  for (let i = 0; i < 64; i++) if (a.charCodeAt(i) !== b.charCodeAt(i) && ++d > max) return d
  return d
}

/** A settled choice: a reachable position where it is your move and exactly one move is kept. */
export interface Decision {
  pos: PNode
  move: RNode
}

export function decisions(rep: Repertoire, color: Color): Decision[] {
  const out: Decision[] = []
  for (const p of getLive(rep).order) {
    if (p.turn !== color) continue
    const kept = keptMoves(p)
    if (kept.length === 1) out.push({ pos: p, move: kept[0] })
  }
  return out
}

export interface SimilarDecision extends Decision {
  /** Squares that differ from the position being compared. */
  distance: number
}

/** Up to 4 squares different still "looks like the same position". */
export const SIMILAR_SQUARES = 4

/**
 * The position, every position on any way to it (all move orders) and the positions
 * after it: its own line.
 */
function ownLine(pos: PNode): Set<PNode> {
  // Both loops go on to the positions added in them.
  const out = new Set([pos])
  for (const p of out) for (const o of p.occurrences) if (o.parent) out.add(o.parent.pos)
  const after = [pos]
  for (const p of after) {
    for (const m of keptMoves(p)) {
      if (out.has(m.pos)) continue
      out.add(m.pos)
      after.push(m.pos)
    }
  }
  return out
}

/**
 * Settled choices in other lines whose positions look like `pos`, closest first. Positions
 * earlier or later in the same line are left out: two moves apart always "look similar".
 */
export function similarDecisions(pos: PNode, all: Decision[], maxDistance = SIMILAR_SQUARES): SimilarDecision[] {
  const me = boardOf(pos)
  const line = ownLine(pos)
  const out: SimilarDecision[] = []
  for (const d of all) {
    if (line.has(d.pos) || d.pos.turn !== pos.turn) continue
    const distance = squareDistance(me, boardOf(d.pos), maxDistance)
    if (distance <= maxDistance) out.push({ ...d, distance })
  }
  return out.sort(
    (a, b) => a.distance - b.distance || Math.abs(a.pos.ply - pos.ply) - Math.abs(b.pos.ply - pos.ply) || a.pos.id - b.pos.id,
  )
}

export interface Conflict {
  a: Decision
  b: Decision
  distance: number
}

/**
 * Pairs of near-identical positions (at most `maxDistance` squares apart) where you play
 * different moves although the file offers the same move in at least one of them.
 * Returns null when there are too many positions to compare quickly.
 */
export function conflicts(rep: Repertoire, color: Color, maxDistance = 2, limit = 5000): Conflict[] | null {
  const all = decisions(rep, color)
  if (all.length > limit) return null
  const out: Conflict[] = []
  // Each move and board once, not once per pair.
  const ucis = all.map((d) => uciOf(d.move))
  const squares = all.map((d) => boardOf(d.pos))
  for (let i = 0; i < all.length; i++) {
    const a = all[i]
    const ua = ucis[i]
    for (let j = i + 1; j < all.length; j++) {
      const ub = ucis[j]
      if (ua === ub) continue
      const distance = squareDistance(squares[i], squares[j], maxDistance)
      if (distance > maxDistance) continue
      const b = all[j]
      const offered = b.pos.moves.some((c) => uciOf(c) === ua) || a.pos.moves.some((c) => uciOf(c) === ub)
      if (offered) out.push({ a, b, distance })
    }
  }
  return out.sort((x, y) => x.distance - y.distance || x.a.pos.ply - y.a.pos.ply)
}
