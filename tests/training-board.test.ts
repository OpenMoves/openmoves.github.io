import { describe, expect, it } from 'vitest'
import { boardMoves } from '../src/board/TrainingBoard'
import { START_FEN } from '../src/pgn/types'

describe('training board', () => {
  it('only offers legal destinations for the active color', () => {
    const { dests, turnColor, moves } = boardMoves(START_FEN)
    expect(turnColor).toBe('white')
    expect(dests.get('e2')).toEqual(['e3', 'e4'])
    expect(dests.get('e7')).toBeUndefined()
    expect(moves.get('e2e4')?.[0].lan).toBe('e2e4')
  })

  it('accepts king-to-rook and king-to-destination castling for both sides', () => {
    for (const [color, rank] of [
      ['w', '1'],
      ['b', '8'],
    ]) {
      const { moves } = boardMoves(`r3k2r/8/8/8/8/8/8/R3K2R ${color} KQkq - 0 1`)
      const castle = (to: string) => moves.get('e' + rank + to + rank)?.[0].san
      expect(castle('a')).toBe('O-O-O')
      expect(castle('c')).toBe('O-O-O')
      expect(castle('h')).toBe('O-O')
      expect(castle('g')).toBe('O-O')
    }
  })

  it('offers all promotions and a single destination square', () => {
    const { moves, dests } = boardMoves('8/P7/8/8/8/8/4k3/6K1 w - - 0 1')
    expect(dests.get('a7')).toEqual(['a8'])
    expect(
      moves
        .get('a7a8')
        ?.map((m) => m.lan)
        .sort(),
    ).toEqual(['a7a8b', 'a7a8n', 'a7a8q', 'a7a8r'])
  })

  it('recognizes checks and en passant captures', () => {
    expect(boardMoves('8/8/8/8/8/8/4k3/4R1K1 b - - 0 1').check).toBe(true)
    const { moves } = boardMoves('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2')
    expect(moves.get('e5d6')?.[0].isEnPassant()).toBe(true)
  })
})
