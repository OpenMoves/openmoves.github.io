// The lines to practice: every way through the repertoire from its starting position.
//
// The walk goes by position, like the review: when a move order reaches a position that an
// earlier line already goes through (a transposition), that line stops there and says which
// line it joins, instead of repeating the whole continuation. Lines end on your own move:
// an opponent's move that you have no answer to in the file is nothing to practice.

import type { Color } from '../pgn/types'
import { moveChapters, type PNode, type Repertoire, type RNode } from '../repertoire'
import { cardKey } from './srs'

export interface LineOptions {
  /** The side you play. */
  color: Color
  /** Only moves up to this move number; null for whole lines. */
  maxMove: number | null
  /** Only moves that appear in these chapters (game indices); null for all. */
  chapters: number[] | null
}

export interface PracticeLine {
  /** Position in book order. */
  index: number
  start: PNode
  /** Every move of the line, from the start. */
  moves: RNode[]
  /** Indices into `moves` of your moves. */
  mine: number[]
  /** Card key of each of your moves, in the same order as `mine`. */
  cards: string[]
  /** Set when the line stops because it reaches a position an earlier line continues from. */
  joins: PNode | null
  /** Chapter (game index) of the line's last move. */
  chapter: number
}

/** The position a move in a line is played from. */
export function positionBefore(line: PracticeLine, i: number): PNode {
  return i === 0 ? line.start : line.moves[i - 1].pos
}

export function practiceLine(
  start: PNode,
  moves: RNode[],
  color: Color,
  chapter: number,
  joins: PNode | null,
): PracticeLine {
  const mine: number[] = []
  const cards: string[] = []
  moves.forEach((m, i) => {
    if (m.color !== color) return
    mine.push(i)
    cards.push(cardKey(i === 0 ? start : moves[i - 1].pos, m))
  })
  return { index: 0, start, moves, mine, cards, joins, chapter }
}

export function buildLines(rep: Repertoire, opts: LineOptions): PracticeLine[] {
  const chapterSet = opts.chapters ? new Set(opts.chapters) : null
  const allowed = (m: RNode) =>
    m.enabled && !!m.from && // a null move can't be played on the board
    (opts.maxMove == null || m.moveNo <= opts.maxMove) &&
    (!chapterSet || moveChapters(m).some((c) => chapterSet.has(c)))

  const found: PracticeLine[] = []
  const ids = new Set<string>()
  const expanded = new Set<PNode>()

  const emit = (start: PNode, path: RNode[], joins: PNode | null) => {
    let end = path.length
    if (!joins) while (end > 0 && path[end - 1].color !== opts.color) end--
    const moves = path.slice(0, end)
    if (!moves.length) return
    const id = `${start.id}:${moves.map((m) => m.id).join(',')}`
    if (ids.has(id)) return
    ids.add(id)
    const last = moves[moves.length - 1]
    const chapters = moveChapters(last)
    const chapter = (chapterSet ? chapters.find((c) => chapterSet.has(c)) : chapters[0]) ?? 0
    const line = practiceLine(start, moves, opts.color, chapter, joins)
    if (line.mine.length) found.push(line)
  }

  for (const root of rep.roots) {
    const start = root.pos
    if (expanded.has(start)) continue
    expanded.add(start)
    const path: RNode[] = []
    const stack: { next: RNode[]; i: number }[] = [{ next: start.moves.filter(allowed), i: 0 }]
    while (stack.length) {
      const frame = stack[stack.length - 1]
      if (frame.i >= frame.next.length) {
        stack.pop()
        path.pop()
        continue
      }
      const m = frame.next[frame.i++]
      path.push(m)
      if (expanded.has(m.pos)) {
        emit(start, path, m.pos)
        path.pop()
        continue
      }
      expanded.add(m.pos)
      const next = m.pos.moves.filter(allowed)
      if (!next.length) {
        emit(start, path, null)
        path.pop()
        continue
      }
      stack.push({ next, i: 0 })
    }
  }

  // A line cut back to your last move can end where another line carries on; then it
  // has nothing the longer line doesn't (e.g. 2.Nf3 d6, unanswered, next to 2.Nf3 Nc6 3.Bb5).
  const passed = new Set<PNode>()
  for (const l of found) for (let i = 0; i < l.moves.length - 1; i++) passed.add(l.moves[i].pos)
  const lines = found.filter((l) => l.joins || !passed.has(l.moves[l.moves.length - 1].pos))
  lines.forEach((l, i) => (l.index = i))
  return lines
}
