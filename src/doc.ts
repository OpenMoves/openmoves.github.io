// Reading PGN text into what the pages need. Parse results are cached by text hash, so
// opening the same file again (or in the other tool) doesn't parse it twice.

import { detectOrientation } from './pgn/headers'
import { parsePgnAsync } from './pgn/parse'
import { turnOf, type Color, type MoveNode, type ParseResult, type ParseWarning } from './pgn/types'
import type { Repertoire, RNode } from './repertoire'
import type { Slot } from './storage/keys'

/** A file opened for trimming. */
export interface LoadedDoc {
  slot: Slot
  /** Exact input PGN for the editor, including removed lines. */
  original?: string
  /** Set when editing the switches of a specific Practice record. */
  practiceHash?: string
  /** The Study copy made from this Reduce file: this file's moves that aren't kept in it (null when
   * they can't be compared), and its depth. */
  study?: { off: Set<RNode> | null; depth: Repertoire['depth'] }
  fileName: string
  hash: string
  rep: Repertoire
  warnings: ParseWarning[]
}

/** FNV-1a, enough to tell whether stored state belongs to a stored text. */
export function hashText(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16) + ':' + text.length
}

interface Parse {
  result: Promise<ParseResult>
  listeners: Set<(fraction: number) => void>
}

/** Recent parses by text hash. A parse still running is shared by everyone who asks. */
const cache = new Map<string, Parse>()
const CACHE_SIZE = 4

export async function parseCached(
  text: string,
  hash = hashText(text),
  onProgress?: (fraction: number) => void,
): Promise<ParseResult> {
  let entry = cache.get(hash)
  if (entry) cache.delete(hash) // re-inserted below as the most recent
  else {
    const listeners = new Set<(fraction: number) => void>()
    const result = parsePgnAsync(text, (f) => listeners.forEach((l) => l(f)))
    entry = { result, listeners }
    result.catch(() => cache.delete(hash))
  }
  cache.set(hash, entry)
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  if (onProgress) entry.listeners.add(onProgress)
  try {
    return await entry.result
  } finally {
    if (onProgress) entry.listeners.delete(onProgress)
  }
}

/** Why a parsed file can't be used, or null when it can. */
export function unusable(parsed: ParseResult): string | null {
  if (!parsed.games.length) return 'No games found. Check the PGN format.'
  if (!parsed.games.some((g) => g.root.children.length)) return 'This PGN contains no moves.'
  return null
}

export interface SideGuess {
  color: Color
  /** From a Lichess `Orientation` tag, or from which side has the choices. */
  how: 'tag' | 'choices'
}

/**
 * Whose repertoire a file looks like. In a repertoire for one side, the opponent has the
 * many choices (you prepare for each) and you mostly have one move. Only a clear
 * difference counts.
 */
export function guessSide(parsed: ParseResult): SideGuess | null {
  const tagged = detectOrientation(parsed.games)
  if (tagged) return { color: tagged, how: 'tag' }
  const choices = { w: 0, b: 0 }
  for (const g of parsed.games) {
    const stack: MoveNode[] = [g.root]
    while (stack.length) {
      const n = stack.pop()!
      if (n.children.length > 1) choices[turnOf(n.fen)] += n.children.length - 1
      for (const c of n.children) stack.push(c)
    }
  }
  const few = Math.min(choices.w, choices.b)
  const many = Math.max(choices.w, choices.b)
  if (many < 4 || few * 2 > many) return null
  return { color: choices.w < choices.b ? 'w' : 'b', how: 'choices' }
}
