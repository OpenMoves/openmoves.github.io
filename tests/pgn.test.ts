import { describe, expect, it } from 'vitest'
import { chapterTitles, detectOrientation } from '../src/pgn/headers'
import { parsePgn, parsePgnAsync } from '../src/pgn/parse'
import type { MoveNode } from '../src/pgn/types'
import { writeGame } from '../src/pgn/write'
import { SAMPLE_PGN } from '../src/sample'

/** Compact, comparable picture of a game tree. */
function shape(n: MoveNode): unknown {
  return {
    san: n.san,
    nags: n.nags,
    before: n.commentsBefore,
    after: n.commentsAfter,
    kids: n.children.map(shape),
  }
}

function sans(n: MoveNode): string[] {
  return n.children.map((c) => c.san)
}

function mainline(n: MoveNode): string[] {
  const out: string[] = []
  for (let c = n.children[0]; c; c = c.children[0]) out.push(c.san)
  return out
}

describe('parsePgn', () => {
  it('reads headers and the main line', () => {
    const { games, warnings } = parsePgn(`[Event "Test"]
[Site "?"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 *`)
    expect(warnings).toEqual([])
    expect(games).toHaveLength(1)
    expect(games[0].headers).toEqual([
      ['Event', 'Test'],
      ['Site', '?'],
      ['Result', '*'],
    ])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
    expect(games[0].result).toBe('*')
  })

  it('keeps variations, comments and NAGs', () => {
    const { games, warnings } = parsePgn(
      '{Intro} 1. e4 e5 (1... c5 {Sicilian} 2. Nf3 (2. Nc3) 2... d6) 2. Nf3! $14 {Main} Nc6 *',
    )
    expect(warnings).toEqual([])
    const root = games[0].root
    expect(root.commentsAfter).toEqual(['Intro'])
    const e4 = root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5'])
    const c5 = e4.children[1]
    expect(c5.commentsAfter).toEqual(['Sicilian'])
    expect(sans(c5)).toEqual(['Nf3', 'Nc3'])
    expect(sans(c5.children[0])).toEqual(['d6'])
    const nf3 = e4.children[0].children[0]
    expect(nf3.san).toBe('Nf3')
    expect(nf3.nags).toEqual([1, 14])
    expect(nf3.commentsAfter).toEqual(['Main'])
    expect(sans(nf3)).toEqual(['Nc6'])
  })

  it('handles nested variations at several depths', () => {
    const { games } = parsePgn('1. e4 e5 (1... c5 2. Nf3 d6 (2... Nc6 3. d4 (3. Bb5)) 3. d4) (1... e6) 2. Nf3 *')
    const e4 = games[0].root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5', 'e6'])
    const nf3 = e4.children[1].children[0]
    expect(sans(nf3)).toEqual(['d6', 'Nc6'])
    expect(sans(nf3.children[1])).toEqual(['d4', 'Bb5'])
    expect(sans(nf3.children[0])).toEqual(['d4'])
  })

  it('splits several games, with or without results between them', () => {
    const { games } = parsePgn(`[Event "A"]

1. e4 e5 1-0

[Event "B"]

1. d4 d5
[Event "C"]
1. c4 *`)
    expect(games.map((g) => g.headers[0][1])).toEqual(['A', 'B', 'C'])
    expect(games.map((g) => g.result)).toEqual(['1-0', '*', '*'])
    expect(games.map((g) => g.root.children[0].san)).toEqual(['e4', 'd4', 'c4'])
  })

  it('skips the rest of a line after an illegal move and keeps going', () => {
    const { games, warnings } = parsePgn('1. e4 e5 (1... c5 2. Nf9 Nc6 (2... d6)) 2. Nf3 Nc6 3. Bb6 a6 (3... d6) *')
    expect(warnings).toHaveLength(2)
    expect(warnings[0].message).toContain('Nf9')
    expect(warnings[0].message).toContain('1.e4 c5')
    expect(warnings[1].message).toContain('Bb6')
    const e4 = games[0].root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5'])
    expect(e4.children[1].children).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
  })

  it('accepts sloppy notation: glued numbers, zero castling, figurines, glyphs', () => {
    const { games, warnings } = parsePgn('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6 5.♖e1!? 0-0 6.c3 d6?! *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'Re1', 'O-O', 'c3', 'd6'])
    const re1 = games[0].root.children[0].children[0].children[0].children[0].children[0].children[0].children[0].children[0].children[0]
    expect(re1.san).toBe('Re1')
    expect(re1.nags).toEqual([5])
  })

  it('merges duplicate moves at the same position', () => {
    const { games } = parsePgn('1. e4 e5 (1... e5 2. Nf3) (1... c5) 2. Bc4 *')
    const e4 = games[0].root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5'])
    // The written main line continues 2.Bc4; the variation's 2.Nf3 stays a variation.
    expect(sans(e4.children[0])).toEqual(['Bc4', 'Nf3'])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Bc4'])
  })

  it('starts from a FEN header', () => {
    const { games, warnings } = parsePgn(`[SetUp "1"]
[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]

3. Bb5 a6 (3... Nf6) *`)
    expect(warnings).toEqual([])
    expect(games[0].startFen).toContain('2n5/4p3')
    expect(sans(games[0].root.children[0])).toEqual(['a6', 'Nf6'])
  })

  it('reads null moves', () => {
    const { games, warnings } = parsePgn('1. e4 -- 2. d4 *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', '--', 'd4'])
  })

  it('attaches a comment at the start of a variation to its first move', () => {
    const { games } = parsePgn('1. e4 e5 ({Also good} 1... c5) {Back to the main line} 2. Nf3 *')
    const e4 = games[0].root.children[0]
    expect(e4.children[1].commentsBefore).toEqual(['Also good'])
    expect(e4.children[0].children[0].commentsBefore).toEqual(['Back to the main line'])
  })

  it('reports unclosed variations and keeps what it read', () => {
    const { games, warnings } = parsePgn('1. e4 e5 (1... c5 2. Nf3')
    expect(warnings.some((w) => w.message.includes('never closed'))).toBe(true)
    expect(sans(games[0].root.children[0])).toEqual(['e5', 'c5'])
  })

  it('keeps lichess command comments and unwraps multi-line comments', () => {
    const { games } = parsePgn('1. e4 { [%csl Ge4][%cal Gd2d4] } 1... e5 {Line one\n   line two} *')
    const e4 = games[0].root.children[0]
    expect(e4.commentsAfter).toEqual(['[%csl Ge4][%cal Gd2d4]'])
    expect(e4.children[0].commentsAfter).toEqual(['Line one line two'])
  })

  it('names chapters and finds the orientation', () => {
    const { games } = parsePgn(`[Event "My Rep: Italian"]
[Orientation "black"]
1. e4 *

[Event "My Rep: Ruy Lopez"]
1. e4 *`)
    expect(chapterTitles(games)).toEqual(['Italian', 'Ruy Lopez'])
    expect(detectOrientation(games)).toBe('b')
  })

  it('reads a lichess study export', () => {
    const { games, warnings } = parsePgn(`[Event "Caro: Advance"]
[Site "https://lichess.org/study/abc/def"]
[Result "*"]
[Variant "Standard"]
[ECO "B12"]
[Annotator "https://lichess.org/@/someone"]
[Orientation "black"]

1. e4 c6 2. d4 d5 3. e5 { [%cal Gc8f5] Develop the bishop first. } 3... Bf5 4. Nf3 (4. Nc3 e6) 4... e6 *

[Event "Caro: Exchange"]
[Variant "From Position"]
[FEN "rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3"]
[SetUp "1"]

3. exd5 cxd5 *`)
    expect(warnings).toEqual([])
    expect(chapterTitles(games)).toEqual(['Advance', 'Exchange'])
    expect(games[1].root.children[0].san).toBe('exd5')
    expect(games[0].root.children[0].children[0].children[0].children[0].children[0].commentsAfter).toEqual([
      '[%cal Gc8f5] Develop the bishop first.',
    ])
  })

  it('handles old Mac line endings', () => {
    const { games, warnings } = parsePgn('[Event "Mac"]\r\r1. e4 ; a line comment\re5 2. Nf3 *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['e4', 'e5', 'Nf3'])
    expect(games[0].root.children[0].commentsAfter).toEqual(['a line comment'])
  })

  it('reads the bundled sample without warnings', () => {
    const { games, warnings } = parsePgn(SAMPLE_PGN)
    expect(warnings).toEqual([])
    expect(games.length).toBeGreaterThan(0)
  })
})

describe('annotated study exports', () => {
  it('keeps attached evaluations, quality marks, comments and the following moves', () => {
    const { games, warnings } = parsePgn(
      '1.e4 e5 (1...c5!?⩲ {note} 2.Nf3⩱ d6!= 3.d4± cxd4∓ 4.Nxd4∞) 2.Nf3+- Nc6-+ *',
    )
    expect(warnings).toEqual([])
    const e4 = games[0].root.children[0]
    let node = e4.children[1]
    expect(node.commentsAfter).toEqual(['note'])
    for (const nags of [[5, 14], [15], [1, 10], [16], [17], [13]]) {
      expect(node.nags).toEqual(nags)
      node = node.children[0]
    }
    const nf3 = e4.children[0].children[0]
    expect(nf3.nags).toEqual([18])
    expect(nf3.children[0].nags).toEqual([19])
    const text = writeGame([], games[0].root, '*', { comments: true, nags: true })
    expect(shape(parsePgn(text).games[0].root)).toEqual(shape(games[0].root))
  })

  it('keeps check, mate, promotion, castling and disambiguation separate from symbols', () => {
    const { games, warnings } = parsePgn('1.f3 e5 2.g4 Qh4#-+ *\n' +
      '[FEN "7k/4P3/8/8/8/8/8/K7 w - - 0 40"]\n40.e8=Q+!± (40.e8=N⩱) *\n' +
      '1.d4 d5 2.Nf3 Nf6 3.Nbd2⩲ e6 4.e3 Be7 5.Bd3 O-O∓ *')
    expect(warnings).toEqual([])
    expect(mainline(games[0].root).at(-1)).toBe('Qh4#')
    expect(sans(games[1].root)).toEqual(['e8=Q+', 'e8=N'])
    expect(games[1].root.children.map((n) => n.nags)).toEqual([[1, 16], [15]])
    expect(mainline(games[2].root).slice(4)).toEqual(['Nbd2', 'e6', 'e3', 'Be7', 'Bd3', 'O-O'])
  })

  it('distinguishes replacements from early replies, including nested and adjacent variations', () => {
    const { games, warnings } = parsePgn(
      '1.e4 ({before} 1... {more} c5 (2.Nf3 (2…Nc6) d6) (1...e6) 2.Nc3 Nc6)' +
      ' (1. d4 d5) (1… d5) {main} e5 2.Nf3 *',
    )
    expect(warnings).toEqual([])
    const root = games[0].root
    expect(mainline(root)).toEqual(['e4', 'e5', 'Nf3'])
    expect(sans(root)).toEqual(['e4', 'd4'])
    const e4 = root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5', 'e6', 'd5'])
    expect(e4.children[0].commentsBefore).toEqual(['main'])
    const c5 = e4.children[1]
    expect(c5.commentsBefore).toEqual(['before', 'more'])
    expect(sans(c5)).toEqual(['Nc3', 'Nf3'])
    expect(sans(c5.children[1])).toEqual(['d6', 'Nc6'])
  })

  it('uses the numbered side even when both sides could play the SAN', () => {
    const { games, warnings } = parsePgn('1.e4 e6 2.d4 d5 (3.e5 c5) (2...e5) 3.Nc3 *')
    expect(warnings).toEqual([])
    const d4 = games[0].root.children[0].children[0].children[0]
    expect(sans(d4)).toEqual(['d5', 'e5'])
    expect(d4.children[1].from).toBe('e6')
    expect(sans(d4.children[0])).toEqual(['Nc3', 'e5'])
    expect(d4.children[0].children[1].from).toBe('e4')
  })

  it('keeps the principal continuation first across duplicate reply prefixes and custom starts', () => {
    const { games, warnings } = parsePgn(
      '[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 17"]\n' +
      '17...c5 (18. Nf3 d6) (17...e5) 18.Nf3 Nc6 *',
    )
    expect(warnings).toEqual([])
    expect(mainline(games[0].root)).toEqual(['c5', 'Nf3', 'Nc6'])
    expect(sans(games[0].root.children[0].children[0])).toEqual(['Nc6', 'd6'])
  })

  it('rejects wrong sides and incompatible numbers without guessing another legal position', () => {
    const { games, warnings } = parsePgn(
      '1.e4 (c5) (1...d4) (1.d5) (2...e5) (1...c5 2.Nf3 2.d6) (1...e6) e5 *',
    )
    expect(warnings).toHaveLength(5)
    expect(warnings.every((w) => w.skipped === 'line')).toBe(true)
    expect(warnings[3].message).toContain('Unexpected move number')
    expect(warnings[4].message).toContain('2.d6')
    const root = games[0].root
    expect(sans(root)).toEqual(['e4'])
    expect(sans(root.children[0])).toEqual(['e5', 'c5', 'e6'])
    expect(mainline(root.children[0].children[1])).toEqual(['Nf3'])
  })

  it('stops at an illegal or malformed token and resumes only at a real boundary', () => {
    const { games, warnings } = parsePgn(
      '1.e4 e5 (1...c5 2.Nf3 Nc6 (2...Qz9⩲ {) (} 2...d6 (2...e6)) (2...g6) 3.d4)\n' +
      '(1...e7e6junk±) (1...e4!⩲) (1...d5) 2.Nf3 Nc6 *\n' +
      '1.d4 d5 2.Qz9 (2.c4) 2.Nf3 *\n[Event "Next"]\n1.c4 c5 *',
    )
    expect(warnings.map((w) => [w.game, w.line])).toEqual([[1, 1], [1, 2], [1, 2], [2, 3]])
    expect(warnings.every((w) => w.message.includes('Skipped the rest of this line.'))).toBe(true)
    const e4 = games[0].root.children[0]
    expect(sans(e4)).toEqual(['e5', 'c5', 'd5'])
    const nf3 = e4.children[1].children[0]
    expect(sans(nf3)).toEqual(['Nc6', 'g6'])
    expect(mainline(nf3)).toEqual(['Nc6', 'd4'])
    expect(games.map((g) => mainline(g.root))).toEqual([['e4', 'e5', 'Nf3', 'Nc6'], ['d4', 'd5'], ['c4', 'c5']])
  })

  it('keeps study analysis out of played games, including before the main reply', async () => {
    const pgn = '1. e4 (1. ... c5 ; ignore )\n2.Nf3) (1...Qz9) 1. e5 2.Nf3 *'
    const study = await parsePgnAsync(pgn)
    expect(study.warnings).toHaveLength(1)
    expect(sans(study.games[0].root.children[0])).toEqual(['e5', 'c5'])
    const played = await parsePgnAsync(pgn, undefined, { mainlineOnly: true })
    expect(played.warnings).toEqual([])
    expect(mainline(played.games[0].root)).toEqual(['e4', 'e5', 'Nf3'])
    expect(sans(played.games[0].root.children[0])).toEqual(['e5'])
  })
})

describe('played game source numbers', () => {
  const read = (text: string) => parsePgnAsync(text, undefined, { mainlineOnly: true })

  it('matches warnings to their original game, including skipped games and broken first moves', async () => {
    const { games, warnings } = await read(`1.e4 e5 *
[Variant "Atomic"]
1.e4 *
1.Qz9 *
[White "A"]
1.d4 d5 2.Qz9
[White "B"]
1.c4 e5 * {After the game}`)
    expect(games.map((g) => [g.index, g.fileGameNo, mainline(g.root)])).toEqual([
      [0, 1, ['e4', 'e5']],
      [1, 3, []],
      [2, 4, ['d4', 'd5']],
      [3, 5, ['c4', 'e5']],
    ])
    expect(warnings.map((w) => [w.game, w.skipped])).toEqual([[2, 'game'], [3, 'line'], [4, 'line']])
  })

  it('associates malformed tags and unclosed comments with the game where they occurred', async () => {
    const { games, warnings } = await read('1.d4 * [White bad] [Black "B"] 1.e4 * 1.c4 *\n1.Nf3 {oops')
    expect(games.map((g) => g.fileGameNo)).toEqual([1, 2, 3, 4])
    expect(warnings.map((w) => [w.game, w.line])).toEqual([[2, 1], [4, 2]])
  })

  it('keeps empty games separate from the following player tags', async () => {
    const { games } = await read('*\n[Event "Empty"]\n[White "A"]\n\n[Event "Played"]\n[White "B"]\n1.d4 *')
    expect(games.map((g) => [g.fileGameNo, mainline(g.root)])).toEqual([[1, []], [2, []], [3, ['d4']]])
    expect(games[2].headers).toEqual([['Event', 'Played'], ['White', 'B']])
  })
})

describe('writeGame', () => {
  const all = { comments: true, nags: true }

  it('writes standard export notation', () => {
    const { games } = parsePgn('[Event "T"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 {Best} Nc6 *')
    const g = games[0]
    expect(writeGame(g.headers, g.root, g.result, all)).toBe(
      '[Event "T"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 { Best } 2... Nc6 *\n',
    )
  })

  it('numbers a first move by Black and escapes tag values', () => {
    const { games } = parsePgn(`[Event "He said \\"hi\\""]
[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]

1... c5 *`)
    const g = games[0]
    const out = writeGame(g.headers, g.root, g.result, all)
    expect(out).toContain('[Event "He said \\"hi\\""]')
    expect(out).toContain('1... c5 *')
  })

  it('round-trips the tree exactly', () => {
    const src = `[Event "R"]

{Start} 1. e4 $1 e5 ({Alt} 1... c5 2. Nf3 (2. Nc3 Nc6 {x\ny}) d6) (1... e6!?) 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O) 4. Ba4 *`
    const a = parsePgn(src).games[0]
    const text = writeGame(a.headers, a.root, a.result, all)
    const b = parsePgn(text).games[0]
    expect(shape(b.root)).toEqual(shape(a.root))
    expect(b.headers).toEqual(a.headers)
  })

  it('round-trips the sample and wraps lines at 80 columns', () => {
    const a = parsePgn(SAMPLE_PGN)
    const text = a.games.map((g) => writeGame(g.headers, g.root, g.result, all)).join('\n')
    const b = parsePgn(text)
    expect(b.warnings).toEqual([])
    expect(b.games.map((g) => shape(g.root))).toEqual(a.games.map((g) => shape(g.root)))
    for (const line of text.split('\n')) if (!line.startsWith('[')) expect(line.length).toBeLessThanOrEqual(80)
  })

  it('can drop comments and NAGs', () => {
    const { games } = parsePgn('1. e4! {Best by test} e5 $14 *')
    const g = games[0]
    expect(writeGame(g.headers, g.root, g.result, { comments: false, nags: false })).toBe('1. e4 e5 *\n')
  })
})

