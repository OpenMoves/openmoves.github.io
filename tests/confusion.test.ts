import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { changedSquares, findConfusion } from '../src/practice/confusion'
import { buildDeck, type Exercise } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { answer, type Progress } from '../src/practice/srs'
import { buildRepertoire } from '../src/repertoire'

function exercises(pgn: string, color: 'w' | 'b' = 'w') {
  const rep = buildRepertoire(parsePgn(pgn).games)
  return buildDeck(buildLines(rep, { color, maxMove: null, chapters: null }), null)
}

function seen(...items: Exercise[]): Progress {
  return Object.fromEntries(items.map((item) => [item.key, answer(undefined, 'learned', 1)]))
}

describe('identifying a move from a similar line', () => {
  it('keeps the Queen’s Gambit move order out of normal comparisons', () => {
    const deck = exercises('1.d4 d5 2.c4 e6 (2...dxc4 3.Nf3) 3.Nf3 dxc4 4.e3 *')
    const target = deck.find((p) => p.move.san === 'Nf3' && p.line.moves[3].san === 'dxc4')!
    const other = deck.find((p) => p.move.san === 'e3')!
    const progress = seen(other)
    expect(findConfusion(deck, progress, target, 'e2e3')).toBeNull()
    expect(findConfusion(deck, progress, target, 'e2e3', 4, true)).toBe(other)
    expect(findConfusion(deck, {}, target, 'e2e3', 4, true)).toBeNull()
  })

  it('prefers a genuine choice even when a move order is also available', () => {
    const deck = exercises('1.d4 d5 2.c4 e6 (2...dxc4 3.Nf3) (2...c6 3.e3) 3.Nf3 dxc4 4.e3 *')
    const target = deck.find((p) => p.move.san === 'Nf3' && p.line.moves[3].san === 'dxc4')!
    const order = deck.find((p) => p.move.moveNo === 4)!
    const choice = deck.find((p) => p.move.moveNo === 3 && p.move.san === 'e3')!
    const progress = { ...seen(choice), [order.key]: answer(undefined, 'right', 1) }
    expect(findConfusion(deck, progress, target, 'e2e3', 4, true)).toBe(choice)
  })

  it.each([
    ['pin', '3r3k/8/8/8/8/8/4N2P/4K3 w - - 0 1', 'Nf4', '4r2k/8/8/8/8/8/4N2P/4K3 w - - 0 1', 'h3', 'h2h3'],
    ['blocked pawn', '7k/8/8/8/8/8/4P2P/4K3 w - - 0 1', 'e4', '7k/8/8/8/8/4p3/4P2P/4K3 w - - 0 1', 'h3', 'h2h3'],
    [
      'lost castling rights',
      '4k3/8/8/8/8/8/P7/4K2R w K - 0 1',
      'O-O',
      '4k3/8/8/8/1p6/8/P7/4K2R w - - 0 1',
      'a3',
      'a2a3',
    ],
  ])('rejects a %s even when move-order comparisons are enabled', (_, fen, san, otherFen, otherSan, played) => {
    const deck = exercises(`[FEN "${fen}"]\n1.${san} *\n\n[FEN "${otherFen}"]\n1.${otherSan} *`)
    expect(deck).toHaveLength(2)
    const [target, other] = deck
    expect(findConfusion(deck, seen(other), target, played)).toBeNull()
    expect(findConfusion(deck, seen(other), target, played, 4, true)).toBeNull()
  })

  it('chooses the closest seen position, even over a better-known one', () => {
    const deck = exercises('1.e4 e5 (1...c5 2.d4) (1...e6 2.d4) 2.Nf3 *')
    const [, target, sicilian, french] = deck
    expect(changedSquares(target, french)).toEqual(['e6', 'e5'])
    expect(changedSquares(target, sicilian)).toEqual(['c7', 'e7', 'c5', 'e5'])
    const progress = { ...seen(french), [sicilian.key]: answer(undefined, 'right', 2) }
    expect(findConfusion(deck, progress, target, 'd2d4')).toBe(french)
    expect(findConfusion([target, sicilian], progress, target, 'd2d4')).toBe(sicilian)
    expect(findConfusion([target], progress, target, 'd2d4')).toBeNull()
  })

  it('prefers an independently recalled move when two boards are equally close', () => {
    const deck = exercises('1.e4 e5 (1...c5 2.d4) (1...d5 2.d4) 2.Nf3 *')
    const [, target, first, second] = deck
    const progress = { ...seen(first), [second.key]: answer(undefined, 'right', 1) }
    expect(findConfusion(deck, progress, target, 'd2d4')).toBe(second)
  })

  it('requires the exact card to be seen and permits unrelated alternatives', () => {
    const deck = exercises('1.e4 e5 (1...e6 2.d4 (2.Nc3)) 2.Nf3 (2.Bc4) *')
    const [, target, , d4, nc3] = deck
    expect(findConfusion(deck, {}, target, 'd2d4')).toBeNull()
    expect(findConfusion(deck, seen(nc3), target, 'd2d4')).toBeNull()
    expect(findConfusion(deck, seen(d4), target, 'd2d4')).toBe(d4)
    expect(findConfusion(deck, seen(d4), target, 'g1f3')).toBeNull()
  })

  it.each(['1.e4 e5 (1...e6 2.d4) 2.Nf3 (2.d4) *', '1.e4 e5 (1...e6 2.d4 (2.Nf3)) 2.Nf3 *'])(
    'skips answers valid on both boards even if only two cards are active: %s',
    (pgn) => {
      const deck = exercises(pgn)
      const target = deck.find((item) => item.move.san === 'Nf3')!
      const other = deck.find((item) => item.move.san === 'd4' && item.line.moves[1].san === 'e6')!
      expect(findConfusion([target, other], seen(other), target, 'd2d4')).toBeNull()
    },
  )

  it('matches Black moves without flipping the square names', () => {
    const deck = exercises('1.e4 (1.e3 d5) c5 *', 'b')
    const [target, other] = deck
    expect(changedSquares(target, other)).toEqual(['e4', 'e3'])
    expect(findConfusion(deck, seen(other), target, 'd7d5')).toBe(other)
  })

  it('distinguishes d2–d4 from d3–d4 despite identical notation', () => {
    const deck = exercises('1.e4 e5 (1...e6 2.d3 e5 3.d4) 2.Nf3 *')
    const [, target, , other] = deck
    expect(other.move.san).toBe('d4')
    expect(findConfusion(deck, seen(other), target, 'd2d4')).toBeNull()
  })

  it('checks the promotion piece and accepts a one-square difference', () => {
    const deck = exercises(`[FEN "7k/P7/8/8/8/8/8/4K3 w - - 0 1"]
1.Kf2 *

[FEN "7k/P7/8/8/8/8/1P6/4K3 w - - 0 1"]
1.a8=N *`)
    const [target, other] = deck
    expect(changedSquares(target, other)).toEqual(['b2'])
    expect(findConfusion(deck, seen(other), target, 'a7a8q')).toBeNull()
    expect(findConfusion(deck, seen(other), target, 'a7a8')).toBeNull()
    expect(findConfusion(deck, seen(other), target, 'a7a8n')).toBe(other)
  })

  it('ignores lookalikes with the other side to move', () => {
    const [white] = exercises('[FEN "4k3/8/8/8/8/8/7R/4K3 w - - 0 1"]\n1.Kd1 *')
    const [black] = exercises('[FEN "4k3/8/8/8/8/8/7r/4K3 b - - 0 1"]\n1...Rh3 *', 'b')
    expect(findConfusion([white, black], seen(black), white, 'h2h3')).toBeNull()
  })

  it('ignores visually identical boards even if castling rights differ', () => {
    const deck = exercises(`[FEN "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"]
1.Ra2 *

[FEN "r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1"]
1.Rh2 *`)
    const [target, other] = deck
    expect(changedSquares(target, other)).toEqual([])
    expect(findConfusion(deck, seen(other), target, 'h1h2')).toBeNull()
  })

  it('rejects positions more than four squares apart', () => {
    const deck = exercises('1.e4 e5 (1...c5 2.Nc3 d6 3.d4) 2.Nf3 *')
    const [, target, , other] = deck
    expect(changedSquares(target, other).length).toBeGreaterThan(4)
    expect(findConfusion(deck, seen(other), target, 'd2d4')).toBeNull()
  })

  it('excludes earlier and later positions on the same route', () => {
    const deck = exercises('1.Nf3 Nf6 2.Ng1 g6 3.e4 *')
    const [early, , late] = deck
    expect(findConfusion(deck, seen(early), late, 'g1f3')).toBeNull()
    expect(findConfusion(deck, seen(late), early, 'e2e4')).toBeNull()
  })

  it('excludes a continuation reached via transposition', () => {
    const deck = exercises('1.e4 c6 2.d4 d5 3.Nc3 (3.Nd2 dxe4 4.Nxe4 Bf5) 3...dxe4 4.Nxe4 Bf5 *', 'b')
    const early = deck.find((item) => item.line.moves[item.ply - 1].san === 'Nd2')!
    const late = deck.find((item) => item.move.san === 'Bf5')!
    expect(changedSquares(early, late).length).toBeLessThanOrEqual(4)
    expect(findConfusion(deck, seen(late), early, 'c8f5')).toBeNull()
  })
})
