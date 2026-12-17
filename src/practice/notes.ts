import { sameMoves, sourceComments, type RNode } from '../repertoire'
import { moveText } from '../ui/format'
import type { Exercise } from './deck'

/** Prefer the actual path. A transposition can point at another chapter's copy. */
export function chapterMove(node: RNode, chapter: number) {
  return node.chapters.includes(chapter) ? node : sameMoves(node).find((n) => n.chapters.includes(chapter))
}

/** Notes for the answered move and the position the player actually saw. */
export function questionNotes({ line, ply, move, chapter }: Exercise, chapters: number[] | null) {
  const notes: { label: string; text: string }[] = []
  if (chapters && !chapters.includes(chapter)) return notes
  const seen = new Set<string>()
  const add = (node: RNode | undefined) => {
    if (!node) return
    // The tree merges matching paths from multiple chapters in book order.
    const source = node.sources[node.chapters.indexOf(chapter)]
    if (!source) return
    const comments = sourceComments(source).filter((text) => !seen.has(text))
    if (!comments.length) return
    for (const text of comments) seen.add(text)
    notes.push({ label: node.parent ? moveText(node) : 'Introduction', text: comments.join(' ') })
  }

  if (line.mine[0] === ply) add(line.start.occurrences.find((n) => !n.parent))
  if (ply > 0) add(chapterMove(line.moves[ply - 1], chapter))
  add(chapterMove(move, chapter))
  return notes
}
