// Synthetic checks for the PGN parser delta: legal and invalid branches,
// variation order, symbols, and a partial read that survives saving and reopening.
import { describe, expect, it } from 'vitest'
import { hashText, parseCached, unusable } from '../src/doc'
import { parsePgn, parsePgnAsync } from '../src/pgn/parse'
import type { MoveNode, ParseResult } from '../src/pgn/types'
import { writeGame } from '../src/pgn/write'

function shape(n: MoveNode): unknown {
  return { san: n.san, nags: n.nags, before: n.commentsBefore, after: n.commentsAfter, kids: n.children.map(shape) }
}
const sans = (n: MoveNode) => n.children.map((c) => c.san)
function mainline(n: MoveNode): string[] {
  const out: string[] = []
  for (let c = n.children[0]; c; c = c.children[0]) out.push(c.san)
  return out
}
/** Follow SAN moves from a node, failing loudly when a move is missing. */
function at(n: MoveNode, ...moves: string[]): MoveNode {
  for (const san of moves) {
    const next = n.children.find((c) => c.san === san)
    if (!next) throw new Error(`no ${san} after ${n.san || 'start'} (has ${sans(n).join(', ') || 'nothing'})`)
    n = next
  }
  return n
}
/** What saving a parsed file writes, as the editor and Study do. */
const save = (parsed: ParseResult) => parsed.games
  .map((g) => writeGame(g.headers, g.root, g.result, { comments: true, nags: true }))
  .join('\n')

describe('legal and invalid branches', () => {
  const pgn = [
    '[Event "Branches"]',
    '1.e4 e5 2.Nf3 (2.Bc4 Nf6 (2...Bc5 3.Qh5 (3.Qz9 Nf6) Qe7) 3.d3) Nc6',
    '(2...d6 3.d4 exd4 4.Qxd4 (4.Qd8 Nc6) Nc6) 3.Bb5 a6 *',
  ].join('\n')

  it('skips only the rest of a broken variation and keeps its siblings and parents', () => {
    const { games, warnings } = parsePgn(pgn)
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])
    const e5 = at(games[0].root, 'e4', 'e5')
    expect(sans(e5)).toEqual(['Nf3', 'Bc4'])
    expect(mainline(at(e5, 'Bc4'))).toEqual(['Nf6', 'd3'])
    expect(sans(at(e5, 'Bc4'))).toEqual(['Nf6', 'Bc5'])
    expect(mainline(at(e5, 'Bc4', 'Bc5'))).toEqual(['Qh5', 'Qe7'])
    // Neither broken move made a node, and nothing after one was guessed.
    expect(sans(at(e5, 'Bc4', 'Bc5'))).toEqual(['Qh5'])
    expect(mainline(at(e5, 'Nf3', 'd6'))).toEqual(['d4', 'exd4', 'Qxd4', 'Nc6'])
    expect(sans(at(e5, 'Nf3', 'd6', 'd4', 'exd4'))).toEqual(['Qxd4'])
    expect(warnings.map((w) => [w.game, w.line, w.skipped])).toEqual([[1, 2, 'line'], [1, 3, 'line']])
    expect(warnings[0].message).toMatch(/^Couldn’t read "3\.Qz9" after .*Skipped the rest of this line\.$/)
    expect(warnings[1].message).toMatch(/^Illegal move "4\.Qd8" after .*Skipped the rest of this line\.$/)
  })

  it('reads long algebraic moves but rejects partial tokens instead of reading part of them', () => {
    // e7e5 and e7-e5 are complete long-algebraic moves (accepted, as in the release); they merge into e5.
    const { games, warnings } = parsePgn('1.e4 e5 (1...e7e5) (1...e7-e5) (1...c5x) (1...Nf6junk) (1...e7e6junk±) (1...c6) 2.Nc3 *')
    expect(sans(at(games[0].root, 'e4'))).toEqual(['e5', 'c6'])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nc3'])
    expect(warnings).toHaveLength(3)
    expect(warnings.every((w) => w.skipped === 'line' && w.message.startsWith('Couldn’t read'))).toBe(true)
  })

  it('keeps a broken main line up to the bad move and the following game intact', () => {
    const { games, warnings } = parsePgn('1.d4 d5 2.c4 dxc4 3.Qz4 e5 4.dxe5 *\n\n[Event "Next"]\n1.e4 c5 *')
    expect(games.map((g) => mainline(g.root))).toEqual([['d4', 'd5', 'c4', 'dxc4'], ['e4', 'c5']])
    expect(warnings.map((w) => [w.game, w.line])).toEqual([[1, 1]])
  })
})

describe('variation order', () => {
  it('keeps sibling variations in the order written', () => {
    const { games, warnings } = parsePgn('1.e4 (1.d4) (1.c4) (1.Nf3) e5 (1...c5) (1...e6) (1...c6) 2.Nf3 *')
    expect(warnings).toEqual([])
    expect(sans(games[0].root)).toEqual(['e4', 'd4', 'c4', 'Nf3'])
    expect(sans(at(games[0].root, 'e4'))).toEqual(['e5', 'c5', 'e6', 'c6'])
  })

  it('places early replies after the main reply, in the order written, and nested replies likewise', () => {
    const { games, warnings } = parsePgn('1.e4 (1...c5 2.Nf3 (2.Nc3) (2...e6) d6) (1...e6) e5 2.Nf3 *')
    expect(warnings).toEqual([])
    const e4 = at(games[0].root, 'e4')
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3'])
    expect(sans(e4)).toEqual(['e5', 'c5', 'e6'])
    expect(sans(at(e4, 'c5'))).toEqual(['Nf3', 'Nc3'])
    expect(sans(at(e4, 'c5', 'Nf3'))).toEqual(['d6', 'e6'])
  })

  it('merges a repeated move without a continuation and keeps the main line', () => {
    const { games, warnings } = parsePgn('1.e4 e5 (1...e5) (1...c5) 2.Nc3 *')
    expect(warnings).toEqual([])
    expect(sans(at(games[0].root, 'e4'))).toEqual(['e5', 'c5'])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nc3'])
  })

  // The case first pinned as a known failure: the 7f3364c parser and the PGN patch both
  // made 2.Nf3 the main line here (work/parser-compare/before-fix.json).
  it('keeps the main line when a variation repeats the main move and continues', () => {
    const { games, warnings } = parsePgn('1.e4 e5 (1...e5 2.Nf3) (1...c5) 2.Nc3 *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nc3'])
    expect(sans(at(games[0].root, 'e4', 'e5'))).toEqual(['Nc3', 'Nf3'])
    expect(sans(at(games[0].root, 'e4'))).toEqual(['e5', 'c5'])
  })
})

describe('a variation that repeats the move it replaces', () => {
  const tree = (n: MoveNode): string =>
    n.children.length ? `[${n.children.map((c) => c.san + tree(c)).join(' | ')}]` : ''

  it('keeps distinct main and variation continuations apart, main line first', () => {
    const { games, warnings } = parsePgn('1.e4 e5 (1...e5 2.Nf3 Nc6 3.Bb5) 2.Nc3 Nf6 3.f4 *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nc3', 'Nf6', 'f4'])
    expect(mainline(at(games[0].root, 'e4', 'e5', 'Nf3'))).toEqual(['Nc6', 'Bb5'])
    expect(tree(games[0].root)).toBe('[e4[e5[Nc3[Nf6[f4]] | Nf3[Nc6[Bb5]]]]]')
  })

  it('keeps the main line when it follows the repeated moves and then leaves them', () => {
    // Black's reply, White's move and the first move of the game.
    expect(tree(parsePgn('1.e4 e5 (1...e5 2.Nf3 Nc6) 2.Nf3 Nf6 *').games[0].root)).toBe('[e4[e5[Nf3[Nf6 | Nc6]]]]')
    expect(tree(parsePgn('1.e4 e5 2.Nf3 (2.Nf3 Nf6) Nc6 *').games[0].root)).toBe('[e4[e5[Nf3[Nc6 | Nf6]]]]')
    expect(tree(parsePgn('1.e4 (1.e4 c5) e5 *').games[0].root)).toBe('[e4[e5 | c5]]')
    // Numbered early replies still go after the main reply.
    expect(tree(parsePgn('1.e4 (1...c5) e5 *').games[0].root)).toBe('[e4[e5 | c5]]')
  })

  it('keeps each line first at every depth of nested variations', () => {
    const nested = parsePgn('1.e4 e5 (1...e5 2.Nf3 (2.Nf3 Nc6) Nf6) 2.Nc3 *')
    expect(nested.warnings).toEqual([])
    expect(tree(nested.games[0].root)).toBe('[e4[e5[Nc3 | Nf3[Nf6 | Nc6]]]]')
    const deeper = parsePgn('1.e4 e5 (1...e5 2.Nf3 Nc6 (2...Nc6 3.Bb5) 3.Bc4) 2.Nc3 *')
    expect(deeper.warnings).toEqual([])
    expect(tree(deeper.games[0].root)).toBe('[e4[e5[Nc3 | Nf3[Nc6[Bc4 | Bb5]]]]]')
  })

  it('keeps the main line when the repeating variation is malformed', () => {
    const unreadable = parsePgn('1.e4 e5 (1...e5 2.Nc3 Qz9) 2.Nf3 *')
    expect(unreadable.warnings.map((w) => [w.message, w.skipped])).toEqual([
      ['Couldn’t read "Qz9" after 1.e4 e5 2.Nc3. Skipped the rest of this line.', 'line'],
    ])
    expect(tree(unreadable.games[0].root)).toBe('[e4[e5[Nf3 | Nc3]]]')
    const illegal = parsePgn('1.e4 e5 (1...e5 2.Ke3) 2.Nf3 *')
    expect(illegal.warnings.map((w) => w.message)).toEqual(['Illegal move "2.Ke3" after 1.e4 e5. Skipped the rest of this line.'])
    expect(tree(illegal.games[0].root)).toBe('[e4[e5[Nf3]]]')
  })

  it('merges the repeated move’s marks and comments, and extends a main line that ends there', () => {
    const marked = parsePgn('1.e4 e5 {main} (1...e5!? {var} 2.Nf3 $1) 2.Nc3 *').games[0]
    const e5 = at(marked.root, 'e4', 'e5')
    expect([e5.nags, e5.commentsAfter, sans(e5)]).toEqual([[5], ['main', 'var'], ['Nc3', 'Nf3']])
    // A merged tree cannot mark where a main line stopped: with no main move after 1...e5,
    // the variation's 2.Nf3 is the only continuation, as with the 7f3364c parser.
    expect(tree(parsePgn('1.e4 e5 (1...e5 2.Nf3) *').games[0].root)).toBe('[e4[e5[Nf3]]]')
  })

  it('exports standard variations that reopen to the same tree', async () => {
    const cases: [string, string][] = [
      ['1.e4 e5 (1...e5 2.Nf3) (1...c5) 2.Nc3 *', '1. e4 e5 (1... c5) 2. Nc3 (2. Nf3) *\n'],
      ['1.e4 e5 (1...e5 2.Nf3 Nc6 3.Bb5) 2.Nc3 Nf6 3.f4 *', '1. e4 e5 2. Nc3 (2. Nf3 Nc6 3. Bb5) 2... Nf6 3. f4 *\n'],
      ['1.e4 e5 (1...e5 2.Nf3 Nc6 (2...Nc6 3.Bb5) 3.Bc4) 2.Nc3 *', '1. e4 e5 2. Nc3 (2. Nf3 Nc6 3. Bc4 (3. Bb5)) *\n'],
      ['1.e4 e5 (1...e5 2.Nc3 Qz9) 2.Nf3 *', '1. e4 e5 2. Nf3 (2. Nc3) *\n'],
      ['1.e4 e5 {main} (1...e5!? {var} 2.Nf3 $1) 2.Nc3 *', '1. e4 e5!? { main } { var } 2. Nc3 (2. Nf3!) *\n'],
    ]
    for (const [pgn, text] of cases) {
      const first = parsePgn(pgn)
      expect(save(first)).toBe(text)
      const reopened = await parsePgnAsync(text)
      expect(reopened.warnings).toEqual([])
      expect(shape(reopened.games[0].root)).toEqual(shape(first.games[0].root))
      expect(save(reopened)).toBe(text)
    }
  })
})

describe('symbols', () => {
  it('reads move-quality marks attached or separate, and numeric NAGs', () => {
    const { games, warnings } = parsePgn('1.e4! e5? 2.Nf3!! Nc6?? 3.Bb5!? a6?! 4.Ba4 ! Nf6 $2 5.O-O $1 $18 *')
    expect(warnings).toEqual([])
    const nags: number[][] = []
    for (let n = games[0].root.children[0]; n; n = n.children[0]) nags.push(n.nags)
    expect(nags).toEqual([[1], [2], [3], [4], [5], [6], [1], [2], [1, 18]])
  })

  it('reads evaluation symbols attached to moves, longest first, without eating checks or promotions', () => {
    const { games, warnings } = parsePgn('1.e4⩲ e5= 2.Nf3+= Nc6=+ 3.Bb5+/- a6-/+ 4.Ba4+- Nf6-+ 5.O-O∞ Be7± 6.Re1∓ *')
    expect(warnings).toEqual([])
    const line: [string, number[]][] = []
    for (let n = games[0].root.children[0]; n; n = n.children[0]) line.push([n.san, n.nags])
    expect(line).toEqual([
      ['e4', [14]], ['e5', [10]], ['Nf3', [14]], ['Nc6', [15]], ['Bb5', [16]], ['a6', [17]],
      ['Ba4', [18]], ['Nf6', [19]], ['O-O', [13]], ['Be7', [16]], ['Re1', [17]],
    ])
    const mate = parsePgn('1.f3 e5 2.g4 Qh4#-+ *')
    expect(mainline(mate.games[0].root).at(-1)).toBe('Qh4#')
    expect(mate.games[0].root.children[0].children[0].children[0].children[0].nags).toEqual([19])
  })

  it('keeps a knight promotion apart from the novelty mark, and reads castling with zeros', () => {
    const { games, warnings } = parsePgn('[FEN "7k/4P3/8/8/8/8/8/K7 w - - 0 40"]\n40.e8=N N (40.e8=Q+!) *\n' +
      '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6 5.d3 0-0 *')
    expect(warnings).toEqual([])
    expect(games[0].root.children.map((n) => [n.san, n.nags])).toEqual([['e8=N', [146]], ['e8=Q+', [1]]])
    expect(mainline(games[1].root).filter((san) => san.startsWith('O-'))).toEqual(['O-O', 'O-O'])
  })
})

describe('a partial read that is saved and reopened', () => {
  const partial = [
    '[Event "Partial"]',
    '{Intro} 1.e4! {best by test} e5 (1...c5!? {Sicilian} 2.Nf3 (2.Nc3 Nc6) d6 (2...Qz9 3.d4) 3.d4⩲) (1...e6junk)',
    '2.Nf3 (2.f4?! exf4 3.Kz1) Nc6 $5 3.Bb5 (3.Bc4 Bc5 (3...Nf6 4.Ng5 d5 5.exd5 Na5±)) a6 *',
  ].join('\n')

  it('saves exactly what was read and reopens it without new warnings, as a fixed point', async () => {
    const first = parsePgn(partial)
    expect(first.warnings.map((w) => w.line)).toEqual([2, 2, 3])
    expect(unusable(first)).toBeNull()
    const saved = save(first)
    const reopened = await parsePgnAsync(saved)
    expect(reopened.warnings).toEqual([])
    expect(shape(reopened.games[0].root)).toEqual(shape(first.games[0].root))
    expect(reopened.games[0].headers).toEqual(first.games[0].headers)
    expect(save(reopened)).toBe(saved)
    // The kept branches, their order, comments and marks all survive.
    const e4 = at(reopened.games[0].root, 'e4')
    expect(e4.nags).toEqual([1])
    expect(sans(e4)).toEqual(['e5', 'c5'])
    expect(at(e4, 'c5').commentsAfter).toEqual(['Sicilian'])
    expect(mainline(at(e4, 'c5'))).toEqual(['Nf3', 'd6', 'd4'])
    expect(at(e4, 'c5', 'Nf3', 'd6', 'd4').nags).toEqual([14])
    expect(mainline(at(e4, 'e5', 'f4'))).toEqual(['exf4'])
    expect(at(e4, 'e5', 'Nf3', 'Nc6').nags).toEqual([5])
    expect(at(e4, 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5').nags).toEqual([16])
  })

  it('reopens the same stored text from the parse cache with the same result', async () => {
    const text = save(parsePgn(partial))
    const a = await parseCached(text, hashText(text))
    const b = await parseCached(text, hashText(text))
    expect(b).toBe(a)
    expect(shape(a.games[0].root)).toEqual(shape(parsePgn(text).games[0].root))
  })

  it('keeps every other game in a multi-game file when one game is read partially', () => {
    const file = '[Event "A"]\n1.e4 e5 2.Nf3 *\n\n[Event "B"]\n1.d4 d5 2.Bz4 Nf6 *\n\n[Event "C"]\n1.c4 (1.Nf3 Nf6) e5 *'
    const first = parsePgn(file)
    expect(first.games.map((g) => mainline(g.root))).toEqual([['e4', 'e5', 'Nf3'], ['d4', 'd5'], ['c4', 'e5']])
    expect(first.warnings.map((w) => w.game)).toEqual([2])
    const again = parsePgn(save(first))
    expect(again.warnings).toEqual([])
    expect(again.games.map((g) => shape(g.root))).toEqual(first.games.map((g) => shape(g.root)))
  })
})
