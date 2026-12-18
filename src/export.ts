import { START_FEN, type MoveNode } from './pgn/types'
import { mainlinePlies, writeGame, type WritableNode, type WriteOptions } from './pgn/write'
import {
  chapterSurvival,
  moveChapters,
  sameMoves,
  totals,
  type PNode,
  type Repertoire,
  type RNode,
} from './repertoire'

export interface ExportOptions {
  /** Keep the games of the file as separate chapters, or merge them into one game. */
  mode: 'chapters' | 'merged'
  comments: boolean
  nags: boolean
}

export interface ExportResult {
  text: string
  games: number
  lines: number
}

type Base = Pick<WriteOptions, 'comments' | 'nags'>

function uniq<T>(items: T[]): T[] {
  return [...new Set(items)]
}

const moveKey = (from: PNode, san: string) => `${from.id} ${san}`

/** Comments and NAGs of a move, gathered from every move order that plays it. */
function annotations(m: RNode, extraBefore: string[] = []) {
  const all = sameMoves(m)
  return {
    nags: uniq(all.flatMap((n) => n.sources.flatMap((s) => s.nags))),
    commentsBefore: uniq([...extraBefore, ...all.flatMap((n) => n.sources.flatMap((s) => s.commentsBefore))]),
    commentsAfter: uniq(all.flatMap((n) => n.sources.flatMap((s) => s.commentsAfter))),
  }
}

export function exportPgn(rep: Repertoire, opts: ExportOptions, title: string): ExportResult {
  const kept = chapterSurvival(rep)
  const base: Base = { comments: opts.comments, nags: opts.nags }
  const texts = opts.mode === 'chapters' ? writeChapters(rep, kept, base) : writeMerged(rep, kept, base, title)
  return { text: texts.join('\n'), games: texts.length, lines: totals(rep).lines }
}

/**
 * Each kept chapter is written along its own switched-on lines. A reachable move that no
 * kept chapter writes that way (typically the continuation after a transposition, when
 * the line it was written under was switched off) is written once, under the first kept
 * line that reaches its position.
 */
function writeChapters(rep: Repertoire, kept: boolean[], base: Base): string[] {
  const native = new Set<string>()
  rep.games.forEach((g, i) => {
    if (!kept[i]) return
    const stack: MoveNode[] = [g.root]
    while (stack.length) {
      const m = stack.pop()!
      const from = rep.nodeOf.get(m)!.pos
      for (const c of m.children) {
        if (!rep.nodeOf.get(c)!.enabled) continue
        native.add(moveKey(from, c.san))
        stack.push(c)
      }
    }
  })

  const grafted = new Set<string>()
  const graftsAt = (pos: PNode, own: Set<string>): WritableNode[] => {
    const out: WritableNode[] = []
    for (const m of pos.moves) {
      if (!m.enabled || own.has(m.san)) continue
      const k = moveKey(pos, m.san)
      if (native.has(k) || grafted.has(k)) continue
      grafted.add(k)
      out.push(graft(m))
    }
    return out
  }
  const graft = (m: RNode): WritableNode => ({
    san: m.san,
    ...annotations(m),
    children: graftsAt(m.pos, new Set()),
  })

  // Children of a chapter node: its own switched-on moves, then any grafted ones.
  // Memoised, because the PlyCount header asks before the game is written.
  const memo = new Map<WritableNode, readonly WritableNode[]>()
  const childrenOf = (n: WritableNode): readonly WritableNode[] => {
    const known = memo.get(n)
    if (known) return known
    const r = rep.nodeOf.get(n as MoveNode)
    let kids: readonly WritableNode[] = n.children // grafted nodes come complete
    if (r) {
      const own = (n as MoveNode).children.filter((c) => rep.nodeOf.get(c)!.enabled)
      kids = [...own, ...graftsAt(r.pos, new Set(own.map((c) => c.san)))]
    }
    memo.set(n, kids)
    return kids
  }

  const texts: string[] = []
  rep.games.forEach((g, i) => {
    if (!kept[i]) return
    const headers = g.headers.map(
      ([k, v]) => [k, k.toLowerCase() === 'plycount' ? String(mainlinePlies(g.root, { childrenOf })) : v] as const,
    )
    texts.push(writeGame(headers, g.root, g.result, { ...base, childrenOf }))
  })
  return texts
}

/** One game per starting position; each position's continuation is written once. */
function writeMerged(rep: Repertoire, kept: boolean[], base: Base, title: string): string[] {
  const intros = placeChapterIntros(rep, kept)
  const expanded = new Set<PNode>()
  const build = (m: RNode): WritableNode => {
    const children: WritableNode[] = []
    if (!expanded.has(m.pos)) {
      expanded.add(m.pos)
      for (const x of m.pos.moves) if (x.enabled) children.push(build(x))
    }
    return { san: m.san, ...annotations(m, intros.before.get(moveKey(m.parent!.pos, m.san))), children }
  }

  return rep.roots.map((root) => {
    expanded.add(root.pos)
    const tree = {
      san: '',
      fen: root.fen,
      nags: [],
      commentsBefore: [],
      commentsAfter: intros.root.get(root.pos) ?? [],
      children: root.pos.moves.filter((m) => m.enabled).map(build),
    }
    const headers: [string, string][] = [
      ['Event', title],
      ['Site', '?'],
      ['Date', '????.??.??'],
      ['Round', '?'],
      ['White', '?'],
      ['Black', '?'],
      ['Result', '*'],
    ]
    if (root.fen !== START_FEN) headers.push(['SetUp', '1'], ['FEN', root.fen])
    return writeGame(headers, tree, '*', base)
  })
}

/**
 * When chapters are merged, each chapter's opening comment ("In this chapter…") moves to
 * the first move that only that chapter plays, so it stays next to the line it describes.
 * Chapters that never branch off on their own keep their comment at the top.
 */
function placeChapterIntros(rep: Repertoire, kept: boolean[]) {
  const before = new Map<string, string[]>()
  const root = new Map<PNode, string[]>()
  const add = <K,>(map: Map<K, string[]>, k: K, items: string[]) => map.set(k, uniq([...(map.get(k) ?? []), ...items]))
  rep.games.forEach((g, i) => {
    if (!kept[i] || !g.root.commentsAfter.length) return
    let m: MoveNode = g.root
    for (;;) {
      const next = m.children.find((c) => rep.nodeOf.get(c)?.enabled)
      if (!next) {
        add(root, rep.nodeOf.get(g.root)!.pos, g.root.commentsAfter)
        return
      }
      const r = rep.nodeOf.get(next)!
      if (moveChapters(r).filter((c) => kept[c]).length === 1) {
        add(before, moveKey(rep.nodeOf.get(m)!.pos, r.san), g.root.commentsAfter)
        return
      }
      m = next
    }
  })
  return { before, root }
}

export function reducedFileName(name: string): string {
  const base = name.replace(/\.pgn$/i, '') || 'repertoire'
  return `${base}-reduced.pgn`
}
