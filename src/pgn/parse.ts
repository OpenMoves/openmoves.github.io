// A forgiving PGN reader that keeps the whole move tree: variations, comments and NAGs.
//
// Moves are validated with chess.js and stored as canonical SAN. Identical moves at the
// same position are merged, so a branch point always means "two or more different moves".
// Problems never abort the import: an illegal move skips the rest of its line and is
// reported as a warning.

import { Chess, validateFen } from 'chess.js'
import { IGNORABLE_WORDS, SYMBOL_TO_NAG } from './nags'
import { START_FEN, type Game, type MoveNode, type ParseResult, type ParseWarning } from './types'

type Token =
  | { k: 'tag'; name: string; value: string; line: number }
  | { k: 'warning'; message: string; line: number }
  | { k: 'comment'; text: string; line: number }
  | { k: 'open'; line: number }
  | { k: 'close'; line: number }
  | { k: 'nag'; n: number; line: number }
  | { k: 'word'; text: string; line: number }

const TAG_RE = /^\[\s*([A-Za-z0-9_]+)\s*"((?:[^"\\]|\\.)*)"\s*\]/
const LOOSE_TAG_RE = /^\[\s*([A-Za-z0-9_]+)\s*"(.*)"\s*\]/
const WORD_DELIMS = new Set([' ', '\t', '\r', '\n', '\f', '\v', '\u00a0', '{', '}', '(', ')', '[', ']', ';', '$'])

function isSpace(c: string): boolean {
  return c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff'
}

function countNewlines(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++
  return n
}

export function tokenize(text: string, onWarning?: (message: string, line: number) => void): Token[] {
  const out: Token[] = []
  // Keep warnings in token order when the caller needs to identify the affected game.
  const warn = onWarning ?? ((message, line) => out.push({ k: 'warning', message, line }))
  const n = text.length
  let i = 0
  let line = 1
  let lineStart = true
  while (i < n) {
    const c = text[i]
    if (c === '\n') {
      line++
      i++
      lineStart = true
      continue
    }
    if (isSpace(c)) {
      i++
      continue
    }
    if (c === '%' && lineStart) {
      // PGN escape mechanism: the whole line is ignored.
      const e = text.indexOf('\n', i)
      i = e < 0 ? n : e
      continue
    }
    lineStart = false
    if (c === '{') {
      const e = text.indexOf('}', i + 1)
      const body = text.slice(i + 1, e < 0 ? n : e)
      out.push({ k: 'comment', text: body, line })
      if (e < 0) warn('A comment is never closed with "}"', line)
      line += countNewlines(body)
      i = e < 0 ? n : e + 1
      continue
    }
    if (c === ';') {
      const e = text.indexOf('\n', i)
      out.push({ k: 'comment', text: text.slice(i + 1, e < 0 ? n : e), line })
      i = e < 0 ? n : e
      continue
    }
    if (c === '(') {
      out.push({ k: 'open', line })
      i++
      continue
    }
    if (c === ')') {
      out.push({ k: 'close', line })
      i++
      continue
    }
    if (c === '[') {
      const e = text.indexOf('\n', i)
      const seg = text.slice(i, e < 0 ? n : e)
      const m = TAG_RE.exec(seg) ?? LOOSE_TAG_RE.exec(seg)
      if (m) {
        out.push({ k: 'tag', name: m[1], value: m[2].replace(/\\(["\\])/g, '$1'), line })
        i += m[0].length
      } else {
        const close = seg.indexOf(']')
        warn(`Ignored unexpected text "${seg.slice(0, close >= 0 ? close + 1 : 40)}"`, line)
        i += close >= 0 ? close + 1 : seg.length
      }
      continue
    }
    if (c === '$') {
      let j = i + 1
      while (j < n && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++
      if (j > i + 1) out.push({ k: 'nag', n: Number(text.slice(i + 1, j)), line })
      i = Math.max(j, i + 1)
      continue
    }
    if (c === '}' || c === ']') {
      i++
      continue
    }
    let j = i
    while (j < n && !WORD_DELIMS.has(text[j])) j++
    out.push({ k: 'word', text: text.slice(i, j), line })
    i = j
  }
  return out
}

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '½-½', '*'])
const MOVE_NUMBER_RE = /^(\d+)(\.+|…+)(.*)$/
const LOOKS_LIKE_MOVE = /^(?:[PNBRQK]?[a-h]?[1-8]?[x:-]?[a-h][1-8](?:=?[NBRQnbrq])?|[O0o]-[O0o](?:-[O0o])?|--)[+#]?$/
// Longest first so that "+=" is one evaluation. A final N can be a promotion.
const EVALUATIONS = Object.keys(SYMBOL_TO_NAG)
  .filter((symbol) => !/^[!?N]/.test(symbol))
  .sort((a, b) => b.length - a.length)
const FIGURINES: Record<string, string> = {
  '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R',
  '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': '', '♟': '',
}

interface MoveNumber {
  full: number
  dots: string
}

interface Level {
  /** Position the next move is played from. */
  cur: MoveNode
  /** Last move played at this level (a variation replaces it). */
  last: MoveNode | null
  /** After an error, the rest of this line is ignored. */
  skip: boolean
  /** Comments waiting to be attached to the next move. */
  pending: string[]
  /** A variation was just closed at this level. */
  afterVariation: boolean
  /** Explicit move number inside a variation, possibly separated from its SAN by comments. */
  number?: MoveNumber
}

function matchesNumber(fen: string, number: MoveNumber): boolean {
  const [, turn, , , , full] = fen.split(' ')
  return Number(full) === number.full && (turn === 'w' ? number.dots === '.' : /^(?:\.\.\.|…)$/.test(number.dots))
}

function newNode(san: string, from: string, to: string, fen: string): MoveNode {
  return { san, from, to, fen, nags: [], commentsBefore: [], commentsAfter: [], children: [] }
}

function pushUnique(list: string[], items: string[]): void {
  for (const it of items) if (!list.includes(it)) list.push(it)
}

function addNag(node: MoveNode, n: number): void {
  if (n > 0 && !node.nags.includes(n)) node.nags.push(n)
}

/**
 * Squeeze all whitespace in a comment, including line breaks: in exported files these
 * are almost always just the exporter's line wrapping.
 */
export function cleanComment(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/** Pad FENs that omit the move counters (common in hand-written files). */
function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/)
  if (parts.length === 4) parts.push('0', '1')
  else if (parts.length === 5) parts.push('1')
  return parts.join(' ')
}

// Positions whose moves the main-line rule in onMove reordered, with their moves as written.
const writtenOrders = new WeakMap<MoveNode, MoveNode[]>()

/**
 * A position's moves in the order the file wrote them. The same array as `children`
 * except where a variation reached the position before its outer line continued there.
 * Saved reviews number moves in this order, as the released parser did.
 */
export function writtenOrder(node: MoveNode): MoveNode[] {
  return writtenOrders.get(node) ?? node.children
}

/** Parses the whole text at once. */
export function parsePgn(text: string): ParseResult {
  const steps = parseSteps(text)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/**
 * Parses in slices, handing control back to the browser between them so the page stays
 * responsive on very large files. `onProgress` receives a fraction between 0 and 1.
 * For played games, `mainlineOnly` omits side analysis and comments.
 */
export async function parsePgnAsync(
  text: string,
  onProgress?: (fraction: number) => void,
  options: { mainlineOnly?: boolean } = {},
): Promise<ParseResult> {
  const steps = parseSteps(text, options.mainlineOnly)
  let sliceStart = performance.now()
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
    if (performance.now() - sliceStart > 40) {
      onProgress?.(r.value)
      await new Promise((resolve) => setTimeout(resolve, 0))
      sliceStart = performance.now()
    }
  }
}

/** The parser as a generator: yields its progress (0–1) every few hundred tokens. */
function* parseSteps(text: string, mainlineOnly = false): Generator<number, ParseResult> {
  const warnings: ParseWarning[] = []
  const games: Game[] = []
  const chess = new Chess()
  let loadedFen = ''
  const parentOf = new Map<MoveNode, MoveNode>()
  // The shallowest line that played each move: 0 for the written main line, then the
  // variation depth. A variation can reach a move before its outer line continues from
  // it: a numbered reply before the main reply, 1.e4 (1...c5) e5, or a variation that
  // repeats the move it replaces, 1.e4 e5 (1...e5 2.Nf3) 2.Nc3. Either way the outer
  // line's move stays first among its siblings, so a variation never becomes the main line.
  const depthOf = new WeakMap<MoveNode, number>()

  // State of the game being read.
  let fileGameNo = 0 // 1-based number of the game in the file (also counts skipped games)
  let open = false
  let headers: [string, string][] = []
  let root: MoveNode | null = null
  let skipGame = false
  let level: Level = { cur: newNode('', '', '', START_FEN), last: null, skip: false, pending: [], afterVariation: false }
  let stack: Level[] = []

  const warn = (message: string, line: number, skipped?: ParseWarning['skipped']) => {
    warnings.push({ message, line, game: open ? fileGameNo : undefined, skipped })
  }

  const header = (name: string): string | undefined => {
    const lower = name.toLowerCase()
    return headers.find(([k]) => k.toLowerCase() === lower)?.[1]
  }

  // Old Mac files end lines with a bare \r; ";" comments and line numbers need \n.
  const tokens = tokenize(
    text.replace(/\r\n?/g, '\n'),
    mainlineOnly ? undefined : (message, line) => warnings.push({ message, line }),
  )

  function play(fen: string, san: string): { san: string; from: string; to: string; fen: string } | null {
    try {
      if (loadedFen !== fen) {
        chess.load(fen, { skipValidation: true })
        loadedFen = fen
      }
      const m = chess.move(san)
      loadedFen = m.after
      const isNull = m.san === '--'
      return { san: m.san, from: isNull ? '' : m.from, to: isNull ? '' : m.to, fen: m.after }
    } catch {
      loadedFen = ''
      return null
    }
  }

  function describe(node: MoveNode): string {
    const path: MoveNode[] = []
    for (let n: MoveNode | undefined = node; n && n.san; n = parentOf.get(n)) path.unshift(n)
    if (!path.length) return 'the starting position'
    const parts = path.map((m, i) => {
      const before = i === 0 ? root!.fen : path[i - 1].fen
      const [, turn, , , , full] = before.split(' ')
      if (turn === 'w') return `${full}.${m.san}`
      return i === 0 ? `${full}...${m.san}` : m.san
    })
    return parts.length > 10 ? `… ${parts.slice(-8).join(' ')}` : parts.join(' ')
  }

  function beginGame(): void {
    open = true
    fileGameNo++
    headers = []
    root = null
    skipGame = false
    stack = []
  }

  /** Create the root on the first movetext token. Returns false while the game is skipped. */
  function ensureRoot(line: number): boolean {
    if (!open) beginGame()
    if (root) return !skipGame
    let startFen = START_FEN
    const variant = header('Variant')
    const fenTag = header('FEN')
    if (variant && !/^(standard|chess|normal|from ?position)$/i.test(variant.trim())) {
      warn(`Skipped game with unsupported variant "${variant}"`, line, 'game')
      skipGame = true
    } else if (fenTag) {
      const fen = normalizeFen(fenTag)
      if (validateFen(fen).ok) startFen = fen
      else {
        warn(`Skipped game with invalid FEN "${fenTag}"`, line, 'game')
        skipGame = true
      }
    }
    root = newNode('', '', '', startFen)
    level = { cur: root, last: null, skip: false, pending: [], afterVariation: false }
    stack = []
    return !skipGame
  }

  function closeVariation(): void {
    const parentLevel = stack.pop()!
    if (level.pending.length && !level.skip) {
      pushUnique((level.last ?? parentLevel.last ?? root!).commentsAfter, level.pending)
    }
    level = parentLevel
    level.afterVariation = true
  }

  function finishGame(result: string | null, line: number): void {
    if (!open) return
    if (!root) ensureRoot(line)
    if (!skipGame && root) {
      if (stack.length) {
        warn('A variation was never closed with ")"', line)
        while (stack.length) closeVariation()
      }
      if (level.pending.length) {
        pushUnique((level.last ?? root).commentsAfter, level.pending)
        level.pending = []
      }
      const hasContent = headers.length > 0 || root.children.length > 0 || root.commentsAfter.length > 0
      if (hasContent || mainlineOnly) {
        games.push({
          index: games.length,
          ...(mainlineOnly && { fileGameNo }),
          headers,
          startFen: root.fen,
          root,
          result: result ?? header('Result') ?? '*',
        })
      }
    }
    open = false
    headers = []
    root = null
    skipGame = false
    stack = []
  }

  function onMove(word: string, raw: string, line: number): void {
    const lv = level
    if (lv.skip) return
    if (lv.number) {
      const number = lv.number
      lv.number = undefined
      if (!matchesNumber(lv.cur.fen, number)) {
        // Standard RAVs replace the preceding move. Some study exports instead
        // put a reply before the main reply: 1.e4 (1...c5) e5. Only the first
        // move can select that position. Never search for a board where SAN fits.
        const outer = stack[stack.length - 1]
        if (!lv.last && outer.last && matchesNumber(outer.cur.fen, number)) {
          lv.cur = outer.cur
        } else {
          const label = `${number.full}${number.dots}${word}`
          warn(`Unexpected move number in "${label}" after ${describe(lv.cur)}. Skipped the rest of this line.`, line, 'line')
          lv.skip = true
          return
        }
      }
    }
    let san = word.replace(/[♔♕♖♗♘♙♚♛♜♝♞♟]/g, (ch) => FIGURINES[ch])
    const evaluation = EVALUATIONS.find((symbol) => san.endsWith(symbol))
    if (evaluation) san = san.slice(0, -evaluation.length)
    let glyphNag = 0
    const g = /^(.+?)([!?]{1,2})$/.exec(san)
    if (g) {
      glyphNag = SYMBOL_TO_NAG[g[2]] ?? 0
      san = g[1]
    }
    if (san === 'Z0' || san === '0000' || san === '@@@@') san = '--'
    // chess.js also accepts coordinate notation, and can match only part of
    // a malformed token in permissive mode. Require a complete move here.
    const r = LOOKS_LIKE_MOVE.test(san) ? play(lv.cur.fen, san) : null
    if (!r) {
      const what = LOOKS_LIKE_MOVE.test(san) ? 'Illegal move' : 'Couldn’t read'
      warn(`${what} "${raw}" after ${describe(lv.cur)}. Skipped the rest of this line.`, line, 'line')
      lv.skip = true
      return
    }
    const parent = lv.cur
    const depth = stack.length
    let node = parent.children.find((c) => c.san === r.san)
    if (!node) {
      node = newNode(r.san, r.from, r.to, r.fen)
      parent.children.push(node)
      writtenOrders.get(parent)?.push(node)
      parentOf.set(node, parent)
    }
    depthOf.set(node, Math.min(depthOf.get(node) ?? depth, depth))
    // Only deeper variations played the current first move: this line's move goes first.
    // Otherwise siblings keep the order in which they were written.
    const first = parent.children[0]
    if (first !== node && (depthOf.get(first) ?? 0) > depth) {
      if (!writtenOrders.has(parent)) writtenOrders.set(parent, [...parent.children])
      parent.children.splice(parent.children.indexOf(node), 1)
      parent.children.unshift(node)
    }
    if (lv.pending.length) {
      pushUnique(node.commentsBefore, lv.pending)
      lv.pending = []
    }
    if (glyphNag) addNag(node, glyphNag)
    if (evaluation) addNag(node, SYMBOL_TO_NAG[evaluation])
    lv.cur = node
    lv.last = node
    lv.afterVariation = false
  }

  function onWord(raw: string, line: number): void {
    if (RESULTS.has(raw)) {
      if (stack.length) return // a result inside a variation means nothing
      if (!open && mainlineOnly) beginGame() // a result alone still occupies a game in the file
      finishGame(raw === '½-½' ? '1/2-1/2' : raw, line)
      return
    }
    if (!ensureRoot(line)) return
    let w = raw
    const m = MOVE_NUMBER_RE.exec(w)
    if (m) {
      if (stack.length && !level.skip) level.number = { full: Number(m[1]), dots: m[2] }
      w = m[3]
      if (!w) return
    }
    if (level.number && (w === '...' || w === '…')) level.number.dots = w
    if (/^\d+$/.test(w) || /^[.…]+$/.test(w)) return
    if (Object.hasOwn(SYMBOL_TO_NAG, w)) {
      if (!level.skip && level.last) addNag(level.last, SYMBOL_TO_NAG[w])
      return
    }
    if (IGNORABLE_WORDS.has(w)) return
    onMove(w, raw, line)
  }

  function onComment(text: string): void {
    const lv = level
    if (lv.skip) return
    const c = cleanComment(text)
    if (!c) return
    if (lv.last === null) {
      if (stack.length === 0) pushUnique(root!.commentsAfter, [c])
      else lv.pending.push(c)
    } else if (lv.afterVariation) {
      lv.pending.push(c)
    } else {
      pushUnique(lv.last.commentsAfter, [c])
    }
  }

  let lastLine = 1
  for (let ti = 0; ti < tokens.length; ti++) {
    const t = tokens[ti]
    lastLine = t.line
    if (ti % 256 === 255) yield ti / tokens.length
    switch (t.k) {
      case 'warning':
        if (!open) beginGame()
        warn(t.message, t.line)
        break
      case 'tag':
        // A new Event can follow a header-only game with no movetext or result.
        if (open && (root || (mainlineOnly && t.name.toLowerCase() === 'event' && header('Event') != null)))
          finishGame(null, t.line)
        if (!open) beginGame()
        headers.push([t.name, t.value])
        break
      case 'word':
        onWord(t.text, t.line)
        break
      case 'comment':
        if (!mainlineOnly && ensureRoot(t.line)) onComment(t.text)
        break
      case 'nag':
        if (ensureRoot(t.line) && !level.skip && level.last) addNag(level.last, t.n)
        break
      case 'open':
        if (ensureRoot(t.line)) {
          stack.push(level)
          // Skip analysis before merging duplicate moves. In "1.e4 (1.e4 c5) e5"
          // the first child of the merged e4 would otherwise be c5, not e5.
          if (mainlineOnly || level.skip) {
            level = { cur: level.cur, last: null, skip: true, pending: [], afterVariation: false }
          } else {
            const from = level.last ? (parentOf.get(level.last) ?? root!) : level.cur
            level = { cur: from, last: null, skip: false, pending: [], afterVariation: false }
          }
        }
        break
      case 'close':
        if (ensureRoot(t.line)) {
          if (stack.length) closeVariation()
          else warn('Ignored an unexpected ")"', t.line)
        }
        break
    }
  }
  finishGame(null, lastLine)

  return { games, warnings }
}
