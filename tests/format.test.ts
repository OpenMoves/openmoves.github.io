import { describe, expect, it } from 'vitest'
import { repertoireName } from '../src/ui/format'

describe('repertoire names', () => {
  it.each([
    ['sample-caro-kann-black.pgn', 'Caro-Kann'],
    ['sample-1e4-white (2).pgn', '1.e4 (2)'],
    ['sample-caro-kann-black (2)-reduced (3).pgn', 'Caro-Kann (2) (reduced) (3)'],
    ['pasted-repertoire.pgn', 'Pasted PGN'],
    ['My 1.e4 – 2.Nf3.PGN', 'My 1.e4 – 2.Nf3'],
    ['English (2).txt', 'English (2)'],
    ['My-reduced-book.pgn', 'My-reduced-book'],
    ['1.e4', '1.e4'],
    ['.pgn', '.pgn'],
  ])('displays %s as %s', (original, expected) => {
    expect(repertoireName(original)).toBe(expected)
  })
})
