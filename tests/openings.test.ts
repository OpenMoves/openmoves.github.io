import { describe, expect, it } from 'vitest'
import { parseStudyLink } from '../src/lichess'
import { OPENINGS, openingPreview, searchOpenings } from '../src/openings'

describe('opening study picker', () => {
  it('uses unique Lichess studies with legal opening previews', () => {
    const ids = new Set<string>()
    for (const study of OPENINGS) {
      expect(parseStudyLink(study.id)).toEqual({ studyId: study.id })
      expect(ids.has(study.id)).toBe(false)
      ids.add(study.id)
      expect(study.author).toBeTruthy()
      expect(study.chapters).toBeGreaterThan(0)
      const preview = openingPreview(study.moves)
      expect(preview.notation).toMatch(/^1\./)
      expect(searchOpenings(preview.notation, study.color)).toContain(study)
      expect(searchOpenings(study.name)).toContain(study)
    }
  })

  it('shows the board after the displayed moves, including the final Black reply', () => {
    const preview = openingPreview('e4 c5 Nf3 d6')
    expect(preview.notation).toBe('1.e4 c5 2.Nf3 d6')
    expect(preview.fen).toBe('rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3')
  })

  it.each([
    ['  RUY lopez ', 'Ruy López'],
    ['spanish game', 'Ruy López'],
    ['reti', 'Réti Opening'],
    ['gruenfeld', 'Grünfeld Defense'],
    ['Grunfeld defence', 'Grünfeld Defense'],
    ['carokann', 'Caro-Kann Defense'],
    ['caro kann', 'Caro-Kann Defense'],
    ['london opening', 'London System'],
    ["Queen's gambit", 'Queen’s Gambit'],
    ['QGD', 'Queen’s Gambit Declined'],
    ['dragon', 'Sicilian Dragon'],
    ['Eric Rosen', 'Stafford Gambit'],
    ['1. e4 c5', 'Sicilian Defense'],
    ['1.Nf3', 'Réti Opening'],
    ['e4e5nf3nc6bc4', 'Italian Game'],
  ])('finds %s by opening, alias, author or moves', (query, expected) => {
    expect(searchOpenings(query)[0]?.name).toBe(expected)
  })

  it('respects move order and numbers and can find a reply', () => {
    expect(searchOpenings('1.e4 d5').map((s) => s.name)).toEqual(['Scandinavian Defense', 'Modern Scandinavian'])
    expect(searchOpenings('d5 e4 e5')).toEqual([])
    expect(searchOpenings('1...c5')).toEqual(searchOpenings('1…c5'))
    expect(searchOpenings('1...c5').some((s) => s.name === 'Sicilian Defense')).toBe(true)
  })

  it('filters by the side of the study without hiding the other side permanently', () => {
    expect(searchOpenings('   ')).toEqual(OPENINGS)
    expect(searchOpenings('', 'b')).toEqual(OPENINGS.filter((s) => s.color === 'b'))
    expect(searchOpenings('caro kann', 'w')).toEqual([])
    expect(searchOpenings('caro kann', 'b')[0].name).toBe('Caro-Kann Defense')
    expect(searchOpenings('sicilian', 'w').some((s) => s.name === 'Alapin Sicilian')).toBe(true)
    expect(searchOpenings('missing opening')).toEqual([])
  })
})
