// Repertoires and exercises from PGN text, for the tests and the browser test pages.

import { parsePgn } from '../src/pgn/parse'
import type { MoveNode } from '../src/pgn/types'
import { buildDeck, type LearnOrder } from '../src/practice/deck'
import { buildLines, type LineOptions } from '../src/practice/lines'
import { buildRepertoire } from '../src/repertoire'
import { SAMPLES } from '../src/sample'

/** Both sample repertoires in one file. */
export const SAMPLE_PGN = SAMPLES.map((s) => s.pgn).join('\n')

/** The repertoire of a PGN, which must be readable in full. */
export function repertoire(pgn: string) {
  const { games, warnings } = parsePgn(pgn)
  if (warnings.length) throw new Error('Unreadable test PGN: ' + warnings.map((w) => w.message).join('; '))
  return buildRepertoire(games)
}

/** The repertoire's lines: White's, whole and from every chapter, unless `options` say otherwise. */
export const linesOf = (pgn: string, options: Partial<LineOptions> = {}) =>
  buildLines(repertoire(pgn), { color: 'w', maxMove: null, chapters: null, ...options })

/** The exercises of those lines. */
export const deckOf = (pgn: string, options: Partial<LineOptions> = {}, order?: LearnOrder) =>
  buildDeck(linesOf(pgn, options), options.chapters ?? null, order, options.met)

// ---- what a parsed game tree holds ------------------------------------------------------------

/** Every move with its notes and symbols, for comparing whole trees. */
export function shape(n: MoveNode): unknown {
  return { san: n.san, nags: n.nags, before: n.commentsBefore, after: n.commentsAfter, kids: n.children.map(shape) }
}

export const sans = (n: MoveNode) => n.children.map((c) => c.san)

export function mainline(n: MoveNode): string[] {
  const next = n.children[0]
  return next ? [next.san, ...mainline(next)] : []
}
