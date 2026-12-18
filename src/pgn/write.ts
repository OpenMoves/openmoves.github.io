// PGN export: writes a move tree back out with variations, comments and NAGs,
// wrapped at 80 columns like most chess software does.

import { MOVE_GLYPHS } from './nags'

/** The shape the writer needs; both game trees and the merged review tree provide it. */
export interface WritableNode {
  san: string
  nags: readonly number[]
  commentsBefore: readonly string[]
  commentsAfter: readonly string[]
  children: readonly WritableNode[]
}

export interface WriteOptions {
  comments: boolean
  nags: boolean
  width?: number
  /** Which children to write. Defaults to all of them. */
  include?: (node: WritableNode) => boolean
  /** The children to write for a node, in order (overrides `include`). */
  childrenOf?: (node: WritableNode) => readonly WritableNode[]
}

function kidsOf(node: WritableNode, opts: Pick<WriteOptions, 'include' | 'childrenOf'>): readonly WritableNode[] {
  if (opts.childrenOf) return opts.childrenOf(node)
  return opts.include ? node.children.filter(opts.include) : node.children
}

class LineWriter {
  private readonly lines: string[] = []
  private cur = ''
  private prefix = ''
  private readonly width: number

  constructor(width: number) {
    this.width = width
  }

  word(text: string): void {
    const w = this.prefix + text
    this.prefix = ''
    if (!this.cur) {
      this.cur = w
    } else if (this.cur.length + 1 + w.length > this.width && !/^[[%]/.test(w)) {
      // Never start a line with "[" or "%" (other readers take it for a tag or an escape).
      this.lines.push(this.cur)
      this.cur = w
    } else {
      this.cur += ' ' + w
    }
  }

  openParen(): void {
    this.prefix += '('
  }

  closeParen(): void {
    if (this.cur) this.cur += ')'
    else if (this.lines.length) this.lines[this.lines.length - 1] += ')'
    else this.cur = ')'
  }

  toString(): string {
    return (this.cur ? [...this.lines, this.cur] : this.lines).join('\n')
  }
}

/** "{ like this }", keeping each brace on the same line as its first or last word. */
function emitComment(w: LineWriter, text: string): void {
  const words = text.replace(/}/g, ')').split(/\s+/).filter(Boolean)
  if (!words.length) return
  words[0] = `{ ${words[0]}`
  words[words.length - 1] += ' }'
  for (const word of words) w.word(word)
}

/** Writes one move. Returns true when a comment followed it (so Black's next move needs "N..."). */
function emitMove(w: LineWriter, node: WritableNode, ply: number, force: boolean, opts: WriteOptions): boolean {
  if (opts.comments && node.commentsBefore.length) {
    for (const c of node.commentsBefore) emitComment(w, c)
    force = true
  }
  const num = Math.floor(ply / 2)
  let glyph = ''
  const extra: string[] = []
  if (opts.nags) {
    for (const n of node.nags) {
      if (!glyph && MOVE_GLYPHS[n]) glyph = MOVE_GLYPHS[n]
      else extra.push(`$${n}`)
    }
  }
  const san = node.san + glyph
  w.word(ply % 2 === 0 ? `${num}. ${san}` : force ? `${num}... ${san}` : san)
  for (const e of extra) w.word(e)
  let hadComment = false
  if (opts.comments) {
    for (const c of node.commentsAfter) {
      emitComment(w, c)
      hadComment = true
    }
  }
  return hadComment
}

/**
 * Writes what follows a node. `ply` counts from the game's own start (2 = White's first move),
 * because a continuation taken from another move order can carry other move numbers.
 */
function writeLine(w: LineWriter, start: WritableNode, ply: number, force: boolean, opts: WriteOptions): void {
  let node = start
  let f = force
  for (;;) {
    const kids = kidsOf(node, opts)
    if (!kids.length) return
    const main = kids[0]
    const hadComment = emitMove(w, main, ply, f, opts)
    for (let i = 1; i < kids.length; i++) {
      const alt = kids[i]
      w.openParen()
      const altComment = emitMove(w, alt, ply, true, opts)
      writeLine(w, alt, ply + 1, altComment, opts)
      w.closeParen()
    }
    f = hadComment || kids.length > 1
    node = main
    ply++
  }
}

export function escapeTagValue(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')
}

export function writeGame(
  headers: readonly (readonly [string, string])[],
  root: WritableNode & { fen: string },
  result: string,
  opts: WriteOptions,
): string {
  const head = headers.map(([k, v]) => `[${k} "${escapeTagValue(v)}"]`).join('\n')
  const w = new LineWriter(opts.width ?? 80)
  if (opts.comments) for (const c of root.commentsAfter) emitComment(w, c)
  const [, turn, , , , number] = root.fen.split(' ')
  writeLine(w, root, 2 * (Number(number) || 1) + (turn === 'b' ? 1 : 0), true, opts)
  w.word(result || '*')
  const body = w.toString()
  return head ? `${head}\n\n${body}\n` : `${body}\n`
}

/** Number of half-moves in the main line (for the PlyCount tag). */
export function mainlinePlies(root: WritableNode, opts: Pick<WriteOptions, 'include' | 'childrenOf'> = {}): number {
  let n = 0
  let node = root
  for (;;) {
    const next = kidsOf(node, opts)[0]
    if (!next) return n
    n++
    node = next
  }
}
