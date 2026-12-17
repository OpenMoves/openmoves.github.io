import { describe, expect, it } from 'vitest'
import { pastedFileName } from '../src/pgn/headers'
import { parsePgn } from '../src/pgn/parse'

const name = (pgn: string, input?: string) => pastedFileName(parsePgn(pgn).games, input)

describe('naming pasted repertoires', () => {
  it('prefers an explicit name, dropping path separators, extra spaces and duplicate extensions', () => {
    const text = '[Event "Event"]\n[StudyName "Study"]\n\n1.e4 *'
    expect(name(text, '   My   e4/d4.PGN   ')).toBe('My e4-d4.pgn')
    expect(name(text, '   ')).toBe('Study.pgn')
    expect(name(text, ' ..\\//***')).toBe('Study.pgn')
  })

  it('uses meaningful PGN metadata and keeps the PGN unchanged', () => {
    const games = parsePgn('[event " Sicilian  practice "]\n[Opening "Sicilian"]\n1.e4 c5 *').games
    const before = JSON.stringify(games)
    expect(pastedFileName(games)).toBe('Sicilian practice.pgn')
    expect(JSON.stringify(games)).toBe(before)
    expect(name('[Event "Openings: French"]\n1.e4 e6 *\n\n[Event "Openings: Sicilian"]\n1.e4 c5 *')).toBe(
      'Openings.pgn',
    )
  })

  it('ignores placeholder headers and generic game titles', () => {
    expect(name('[StudyName "?"]\n[Event "Live Chess"]\n[Opening "Réti"]\n[Variation "Classic"]\n1.Nf3 *')).toBe(
      'Réti – Classic.pgn',
    )
    expect(name('[Event "Rated blitz game"]\n[White "Alice"]\n[Black "Bob"]\n1.d4 *')).toBe('Alice – Bob.pgn')
    expect(name('[StudyName "Unknown"]\n[Event "?"]\n[White "?"]\n[Black "?"]\n1.d4 d5 *')).toBe('1.d4 d5.pgn')
  })

  it('names a partial import from its playable prefix, never the rejected move', () => {
    expect(name('1. e4 e5 2. Qz9')).toBe('1.e4 e5.pgn')
  })

  it('uses up to six mainline plies and respects the starting side and move number', () => {
    expect(name('1.e4 e5 (1...c5) 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 *')).toBe('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6.pgn')
    expect(name('[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 12"]\n12...Kd7 13.Kd2 *')).toBe('12…Kd7 13.Kd2.pgn')
  })
})
