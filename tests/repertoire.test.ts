import { describe, expect, it } from 'vitest'
import { exportPgn } from '../src/export'
import { parsePgn } from '../src/pgn/parse'
import {
  arrival,
  boardKey,
  buildRepertoire,
  chapterSurvival,
  conflicts,
  decisions,
  getLive,
  reductionProgress,
  routeTo,
  setMove,
  similarDecisions,
  squareDistance,
  subtreeStats,
  totals,
  visibleBranches,
  type PNode,
  type Repertoire,
  type RNode,
} from '../src/repertoire'
import { SAMPLE_PGN } from '../src/sample'

function find(rep: Repertoire, ...moves: string[]): RNode {
  let n = rep.roots[0]
  for (const m of moves) {
    const next = n.children.find((c) => c.san === m)
    if (!next) throw new Error(`no ${m} after ${n.san}`)
    n = next
  }
  return n
}

/** The move that leads to a position on its review route (for readable expectations). */
function via(rep: Repertoire, p: PNode): string {
  return arrival(rep, p)?.san ?? 'start'
}

function off(rep: Repertoire, ...moves: RNode[]): void {
  for (const m of moves) setMove(rep, m, false)
}

describe('repertoire', () => {
  const twoChapters = `[Event "Rep: Italian"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 (3... Nf6) *

[Event "Rep: Ruy"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *

[Event "Rep: Sicilian"]
1. e4 c5 2. Nf3 *`

  it('merges chapters into one tree and lists branch points in book order', () => {
    const rep = buildRepertoire(parsePgn(twoChapters).games)
    expect(rep.roots).toHaveLength(1)
    const branches = visibleBranches(rep, 'all', 'w').map((p) => via(rep, p))
    expect(branches).toEqual(['e4', 'Nc6', 'Bc4'])
    expect(find(rep, 'e4', 'e5', 'Nf3', 'Nc6').chapters).toEqual([0, 1])
    expect(rep.original.lines).toBe(4)
  })

  it('filters branch points by side', () => {
    const rep = buildRepertoire(parsePgn(twoChapters).games)
    expect(visibleBranches(rep, 'mine', 'w').map((p) => via(rep, p))).toEqual(['Nc6'])
    expect(visibleBranches(rep, 'theirs', 'w').map((p) => via(rep, p))).toEqual(['e4', 'Bc4'])
  })

  it('counts no line for a bare root, but keeps a playable prefix when all replies are removed', () => {
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4 d5) e5 (1...c5) *').games)
    off(rep, find(rep, 'd4'), ...find(rep, 'e4').children)
    expect(totals(rep)).toMatchObject({ lines: 1, moves: 1 })
    off(rep, find(rep, 'e4'))
    expect(totals(rep)).toMatchObject({ lines: 0, moves: 0, branches: 1 })
    expect(exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'Empty').lines).toBe(0)
  })

  it('counts a chapter root when it is the end of another kept line', () => {
    const position = parsePgn('1.e4 *').games[0].root.children[0].fen
    const rep = buildRepertoire(parsePgn(`[FEN "${position}"]\n*\n1.e4 *`).games)
    expect(totals(rep)).toMatchObject({ lines: 1, moves: 1 })
  })

  it('hides branch points inside switched-off lines and updates the stats', () => {
    const rep = buildRepertoire(parsePgn(twoChapters).games)
    off(rep, find(rep, 'e4', 'e5', 'Nf3', 'Nc6', 'Bc4'))
    expect(visibleBranches(rep, 'all', 'w').map((p) => via(rep, p))).toEqual(['e4', 'Nc6'])
    expect(totals(rep).lines).toBe(2)
    expect(subtreeStats(find(rep, 'e4')).lines).toBe(2)
  })

  it('drops chapters whose lines were all switched off', () => {
    const rep = buildRepertoire(parsePgn(twoChapters).games)
    off(rep, find(rep, 'e4', 'e5', 'Nf3', 'Nc6', 'Bc4'))
    expect(chapterSurvival(rep)).toEqual([false, true, true])
    const out = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x')
    expect(out.games).toBe(2)
    expect(out.text).not.toContain('Bc4')
    expect(out.text).toContain('[Event "Rep: Ruy"]')
  })

  it('keeps an intro chapter that is a prefix of other chapters', () => {
    const rep = buildRepertoire(
      parsePgn(`[Event "Intro"]
1. e4 {Why 1.e4} *

[Event "Main"]
1. e4 e5 2. Nf3 *`).games,
    )
    expect(chapterSurvival(rep)).toEqual([true, true])
  })

  it('keeps one copy of a line cut short at a branch point', () => {
    const rep = buildRepertoire(
      parsePgn(`[Event "A"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *

[Event "B"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 *`).games,
    )
    const bb5 = find(rep, 'e4', 'e5', 'Nf3', 'Nc6', 'Bb5')
    off(rep, ...bb5.children)
    expect(chapterSurvival(rep)).toEqual([true, false])
  })

  it('exports one merged game with comments from every chapter', () => {
    const rep = buildRepertoire(
      parsePgn(`[Event "A"]
1. e4 {King pawn} e5 *

[Event "B"]
1. e4 {Best by test} c5 *`).games,
    )
    const out = exportPgn(rep, { mode: 'merged', comments: true, nags: true }, 'My rep')
    expect(out.games).toBe(1)
    expect(out.text).toContain('[Event "My rep"]')
    expect(out.text).toContain('1. e4 { King pawn } { Best by test } 1... e5 (1... c5) *')
  })

  it('writes a single-game file even when everything is switched off', () => {
    const rep = buildRepertoire(parsePgn('[Event "Solo"]\n\n1. e4 (1. d4) 1... e5 *').games)
    off(rep, ...rep.roots[0].children)
    const out = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x')
    expect(out.games).toBe(1)
    expect(out.text).toBe('[Event "Solo"]\n\n*\n')
  })

  it('keeps ids stable for the same text', () => {
    const a = buildRepertoire(parsePgn(SAMPLE_PGN).games)
    const b = buildRepertoire(parsePgn(SAMPLE_PGN).games)
    expect(a.nodes.map((n) => n.san)).toEqual(b.nodes.map((n) => n.san))
    expect(a.nodes.every((n, i) => n.id === i)).toBe(true)
  })
})

describe('merged export', () => {
  it('moves each chapter intro to where that chapter branches off', () => {
    const rep = buildRepertoire(
      parsePgn(`[Event "A"]
{Advance intro} 1. e4 c6 2. d4 d5 3. e5 *

[Event "B"]
{Classical intro} 1. e4 c6 2. d4 d5 3. Nc3 *

[Event "Intro"]
{About the Caro-Kann} 1. e4 c6 *`).games,
    )
    const out = exportPgn(rep, { mode: 'merged', comments: true, nags: true }, 'Caro').text.replace(/\s+/g, ' ')
    expect(out).toContain('{ About the Caro-Kann } 1. e4 c6 2. d4 d5 { Advance intro } 3. e5 ({ Classical intro } 3. Nc3) *')
  })
})

describe('reduction progress', () => {
  it('counts your own branch points by the moves kept, without those in closed lines', () => {
    const rep = buildRepertoire(parsePgn('1. e4 (1. d4 d5 2. c4 (2. Nf3)) 1... e5 2. Nf3 (2. Nc3) 2... Nc6 3. Bb5 (3. Bc4) *').games)
    const [start] = visibleBranches(rep, 'mine', 'w')
    expect(reductionProgress(rep, 'w')).toEqual({ fresh: 4, single: 0, multiple: 0 })
    start.reviewed = true
    expect(reductionProgress(rep, 'w')).toEqual({ fresh: 3, single: 0, multiple: 1 })
    off(rep, find(rep, 'd4'))
    expect(reductionProgress(rep, 'w')).toEqual({ fresh: 2, single: 1, multiple: 0 })
    off(rep, find(rep, 'e4', 'e5', 'Nf3'))
    expect(reductionProgress(rep, 'w')).toEqual({ fresh: 1, single: 1, multiple: 0 })
  })
})

describe('review order', () => {
  const pgn = '1. e4 e5 (1... c5 2. Nf3 (2. Nc3)) 2. Nf3 Nc6 (2... Nf6) *'

  it('goes line by line in book order', () => {
    const rep = buildRepertoire(parsePgn(pgn).games)
    expect(visibleBranches(rep, 'all', 'w', 'line').map((p) => via(rep, p))).toEqual(['e4', 'Nf3', 'c5'])
  })

  it('goes depth by depth: every move-1 choice, then every move-2 choice', () => {
    const rep = buildRepertoire(parsePgn(pgn).games)
    expect(visibleBranches(rep, 'all', 'w', 'depth').map((p) => `${p.ply}:${via(rep, p)}`)).toEqual(['1:e4', '2:c5', '3:Nf3'])
  })
})

describe('similar positions', () => {
  // After 3.Nf3 and after 3.Nge2 the boards differ on two squares (f3 and e2).
  const pgn = '1. e4 c6 2. Nc3 d5 3. Nf3 (3. Nge2 dxe4 4. Nxe4) 3... Bg4 (3... dxe4 4. Nxe4) *'

  it('turns a board into 64 squares and counts differences', () => {
    const start = boardKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
    expect(start).toHaveLength(64)
    expect(start.slice(0, 16)).toBe('rnbqkbnrpppppppp')
    const e4 = boardKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')
    expect(squareDistance(start, e4)).toBe(2)
  })

  it('finds your settled choice in a position that looks almost the same', () => {
    const rep = buildRepertoire(parsePgn(pgn).games)
    const afterNf3 = find(rep, 'e4', 'c6', 'Nc3', 'd5', 'Nf3').pos
    const afterNge2 = find(rep, 'e4', 'c6', 'Nc3', 'd5', 'Nge2').pos
    const similar = similarDecisions(afterNf3, decisions(rep, 'b'))
    expect(similar[0].pos).toBe(afterNge2)
    expect(similar[0].distance).toBe(2)
    expect(similar[0].move.san).toBe('dxe4')
  })

  it('leaves out positions on any route into the same position', () => {
    const rep = buildRepertoire(parsePgn(`[Event "Caro"]

1. e4 c6 2. d4 d5 3. Nc3 (3. Nd2 dxe4 4. Nxe4 Bf5) 3... dxe4 4. Nxe4 Bf5 (4... Nd7) *`).games)
    const afterNxe4 = find(rep, 'e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4').pos
    const afterNd2 = find(rep, 'e4', 'c6', 'd4', 'd5', 'Nd2').pos
    // 3...dxe4 after 3.Nd2 is on the other move order into this very position, so it is not "similar".
    expect(similarDecisions(afterNxe4, decisions(rep, 'b')).map((d) => d.pos)).not.toContain(afterNd2)
  })

  it('only counts settled choices (one move kept) for your own side', () => {
    const rep = buildRepertoire(parsePgn(pgn).games)
    const afterNge2 = find(rep, 'e4', 'c6', 'Nc3', 'd5', 'Nge2').pos
    // After 3.Nf3 both 3...Bg4 and 3...dxe4 are still on, so it is not a settled choice yet;
    // 2...d5 (two moves earlier on the same line) doesn't count as a similar position.
    expect(similarDecisions(afterNge2, decisions(rep, 'b'))).toEqual([])
    expect(decisions(rep, 'w').every((d) => d.pos.turn === 'w')).toBe(true)
  })

  it('reports different choices in near-identical positions', () => {
    const rep = buildRepertoire(parsePgn(pgn).games)
    const afterNf3 = find(rep, 'e4', 'c6', 'Nc3', 'd5', 'Nf3')
    off(rep, afterNf3.children[1]) // keep only 3...Bg4 after 3.Nf3, although 3...dxe4 is offered there
    const found = conflicts(rep, 'b')!
    expect(found).toHaveLength(1)
    expect(found[0].distance).toBe(2)
    expect([found[0].a.move.san, found[0].b.move.san].sort()).toEqual(['Bg4', 'dxe4'])
    setMove(rep, afterNf3.children[1], true)
    off(rep, afterNf3.children[0]) // now 3...dxe4 in both
    expect(conflicts(rep, 'b')).toEqual([])
  })
})

describe('transpositions', () => {
  // The Slav: 3.Nf3 Nf6 4.e3 Bf5 5.Nc3 reaches the same position as the main line 3.Nc3 Nf6 4.e3 Bf5 5.Nf3.
  const slav = `[Event "Slav"]

1. d4 d5 2. c4 c6 3. Nc3 (3. Nf3 Nf6 4. e3 Bf5 5. Nc3) 3... Nf6 4. e3 Bf5 5. Nf3 e6 (5... Nbd7 6. Bd3) 6. Nh4 *`

  it('treats the same position reached by two move orders as one branch point', () => {
    const rep = buildRepertoire(parsePgn(slav).games)
    const main = find(rep, 'd4', 'd5', 'c4', 'c6', 'Nc3', 'Nf6', 'e3', 'Bf5', 'Nf3')
    const alt = find(rep, 'd4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'e3', 'Bf5', 'Nc3')
    expect(alt.pos).toBe(main.pos)
    expect(main.pos.moves.map((m) => m.san)).toEqual(['e6', 'Nbd7'])
    // Two branch points (after 2...c6 and after 5.Nf3), not three: the transposition is one position.
    expect(visibleBranches(rep, 'all', 'w').map((p) => via(rep, p))).toEqual(['c6', 'Nf3'])
  })

  it('keeps the main-line continuation when you only keep the other move order', () => {
    const rep = buildRepertoire(parsePgn(slav).games)
    off(rep, find(rep, 'd4', 'd5', 'c4', 'c6', 'Nc3')) // "Only 3.Nf3"
    const afterTransposition = find(rep, 'd4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'e3', 'Bf5', 'Nc3').pos
    // Still a branch point of the review, reached via 3.Nf3 …
    expect(visibleBranches(rep, 'all', 'w')).toContain(afterTransposition)
    expect(routeTo(rep, afterTransposition).map((m) => m.san)).toEqual(['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'e3', 'Bf5', 'Nc3'])
    expect(totals(rep).lines).toBe(2) // 6.Nh4 and 6.Bd3
    // … and the download carries on after 5.Nc3 with the main-line moves.
    const out = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x').text.replace(/\s+/g, ' ')
    expect(out).toContain('1. d4 d5 2. c4 c6 3. Nf3 Nf6 4. e3 Bf5 5. Nc3 e6 (5... Nbd7 6. Bd3) 6. Nh4 *')
    expect(out).not.toContain('Nc3 Nf6')
  })

  it('applies a decision at a position to every move order that reaches it', () => {
    const rep = buildRepertoire(parsePgn(`[Event "Caro"]

1. e4 c6 2. d4 d5 3. Nc3 (3. Nd2 dxe4 4. Nxe4 Bf5 (4... Nd7)) 3... dxe4 4. Nxe4 Bf5 (4... Nd7) *`).games)
    const viaNc3 = find(rep, 'e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4')
    const viaNd2 = find(rep, 'e4', 'c6', 'd4', 'd5', 'Nd2', 'dxe4', 'Nxe4')
    expect(viaNd2.pos).toBe(viaNc3.pos)
    off(rep, viaNc3.children[1]) // switch off 4...Nd7 once
    expect(viaNd2.children[1].enabled).toBe(false) // gone after 3.Nd2 too
    expect(totals(rep).lines).toBe(1)
  })

  it('writes a transposed continuation only once when both move orders are kept', () => {
    const rep = buildRepertoire(parsePgn(slav).games)
    const chapters = exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, 'x').text.replace(/\s+/g, ' ')
    expect(chapters.match(/Nh4/g)).toHaveLength(1)
    const merged = exportPgn(rep, { mode: 'merged', comments: true, nags: true }, 'x').text.replace(/\s+/g, ' ')
    expect(merged.match(/Nh4/g)).toHaveLength(1)
    expect(merged).toContain('(3. Nf3 Nf6 4. e3 Bf5 5. Nc3)')
  })

  it('finds every reachable position exactly once', () => {
    const rep = buildRepertoire(parsePgn(slav).games)
    const live = getLive(rep)
    expect(new Set(live.order).size).toBe(live.order.length)
    expect(live.order.length).toBe(rep.positions.length)
  })
})
