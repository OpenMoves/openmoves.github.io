import { describe, expect, it } from 'vitest'
import { parsePgn, parsePgnAsync } from '../src/pgn/parse'
import { checkGame, ownerOf } from '../src/practice/gameCheck'
import { buildRepertoire, moveComments, setMove } from '../src/repertoire'

function repertoire(pgn: string) {
  const { games, warnings } = parsePgn(pgn)
  expect(warnings).toEqual([])
  return buildRepertoire(games)
}

const opening = '1.e4 e5 2.Nf3 {Develop the knight.} (2.Nc3) Nc6 *'

describe('checking one played game', () => {
  it('reports the first departure with the actual position and all source choices', async () => {
    const rep = repertoire(opening)
    const result = await checkGame('1.e4 e5 2.Bc4 {Game annotation} Nc6 3.Qf3 *', rep, 'w')
    if (result.kind !== 'own') throw new Error(result.kind)
    expect(result.ply).toBe(2)
    expect(result.played).toBe(result.moves[2])
    expect(result.played).toMatchObject({ moveNo: 2, san: 'Bc4', color: 'w' })
    expect(result.position).toBe(rep.positions[2])
    expect(result.prepared.map((m) => m.san)).toEqual(['Nf3', 'Nc3'])
    expect(moveComments(result.prepared[0])).toEqual(['Develop the knight.'])
    expect(result.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Qf3'])
    expect(rep.positions.every((p) => !p.reviewed)).toBe(true)
    expect(rep.version).toBe(0)
  })

  it('accepts alternate replies in another chapter, including equivalent notation', async () => {
    const rep = repertoire(opening + '\n[Event "Alternative"]\n1.e4 e5 2.Bc4 *')
    for (const move of ['Nf3', 'Nc3', 'Bc4']) {
      const result = await checkGame('1.e2e4 e5 2.' + move + ' *', rep, 'w')
      expect(result.kind).toBe('covered')
      expect(result.rejoined).toBe(false)
    }
  })

  it('distinguishes an unexpected reply from a departure by Black or a line that simply ends', async () => {
    const rep = repertoire(opening)
    const text = '1.e4 c5 2.Nf3 *'
    const white = await checkGame(text, rep, 'w')
    expect(white).toMatchObject({ kind: 'opponent', ply: 1, played: { san: 'c5', color: 'b', moveNo: 1 } })
    expect((await checkGame(text, rep, 'b')).kind).toBe('own')
    const end = await checkGame('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 *', rep, 'w')
    expect(end).toMatchObject({ kind: 'end', prepared: [], ply: 4, played: { san: 'Bb5' } })
  })

  it('ignores side analysis before merging duplicate moves, preserving normal study imports', async () => {
    const pgn = '1.e4 (1.e4 c5 (1...e6)) e5 (1...Qz9) 2.Nf3 * {Post-game note}'
    const result = await checkGame(pgn, repertoire(opening), 'w')
    expect(result.kind).toBe('covered')
    expect(result.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3'])
    const study = await parsePgnAsync(pgn)
    // The study keeps the side analysis, after the main reply: (1.e4 c5) repeats 1.e4.
    expect(study.games[0].root.children[0].children.map((m) => m.san)).toEqual(['e5', 'c5', 'e6'])
    expect(study.warnings[0].message).toContain('Qz9')
  })

  it('matches transpositions and continues at the next decision', async () => {
    const rep = repertoire('1.Nf3 d5 2.d4 Nf6 3.c4 *')
    const text = '1.d4 d5 2.Nf3'
    expect(await checkGame(text, rep, 'w')).toMatchObject({ kind: 'covered', rejoined: true })
    expect(await checkGame(text + ' Nf6 3.c4 *', rep, 'b')).toMatchObject({ kind: 'covered', rejoined: true })
    const result = await checkGame(text + ' Nf6 3.e3 *', rep, 'w')
    expect(result).toMatchObject({ kind: 'own', rejoined: true, ply: 4, played: { san: 'e3' } })
  })

  it('keeps the original departure if play only repeats the same position', async () => {
    const result = await checkGame('1.Nf3 Nf6 2.Ng1 Ng8 *', repertoire(opening), 'w')
    expect(result).toMatchObject({ kind: 'own', rejoined: false, ply: 0, played: { san: 'Nf3' } })
  })

  it('can enter a FEN-based repertoire in mid-game and uses the game move numbers', async () => {
    const fen = parsePgn('1.e4 *').games[0].root.children[0].fen.replace(/0 1$/, '0 15')
    const rep = repertoire(`[FEN "${fen}"]\n15...e5 16.Nf3 *`)
    const result = await checkGame('1.e4 c5 *', rep, 'b')
    expect(result).toMatchObject({ kind: 'own', rejoined: true, ply: 1, played: { moveNo: 1, san: 'c5' } })
    expect((await checkGame('1.d4 d5 *', rep, 'w')).kind).toBe('unrelated')
    const custom = await checkGame(`[FEN "${fen}"]\n15...d5 *`, rep, 'b')
    expect(custom).toMatchObject({ kind: 'own', ply: 0, played: { moveNo: 15, color: 'b' } })
  })

  it('respects side, castling and en passant rights even if the pieces are identical', async () => {
    const castle = repertoire('[FEN "4k3/8/8/8/8/8/8/4K2R w K - 0 1"]\n1.O-O *')
    const without = '[FEN "4k3/8/8/8/8/8/8/4K2R w - - 0 1"]\n1.Rh2 *'
    const other = '[FEN "4k3/8/8/8/8/8/8/4K2R b K - 0 1"]\n1...Kd7 *'
    expect((await checkGame(without, castle, 'w')).kind).toBe('unrelated')
    expect((await checkGame(other, castle, 'w')).kind).toBe('unrelated')
    const ep = repertoire('[FEN "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 22"]\n22.exd6 *')
    const expired = '[FEN "4k3/8/8/3pP3/8/8/8/4K3 w - - 0 22"]\n22.e6 *'
    expect((await checkGame(expired, ep, 'w')).kind).toBe('unrelated')
  })

  it('does not use removed lines or null moves as preparation', async () => {
    const rep = repertoire('1.e4 (1.d4 d5 2.c4) -- 2.Nf3 *')
    setMove(rep, rep.roots[0].children[1], false)
    expect(await checkGame('1.d4 d5 2.c4 *', rep, 'w')).toMatchObject({ kind: 'own', ply: 0 })
    expect(await checkGame('1.e4 e5 *', rep, 'b')).toMatchObject({ kind: 'end', ply: 1 })
  })

  it.each([
    ['', /game PGN with moves/],
    ['[Event "Empty"]\n*', /game PGN with moves/],
    ['1.e4 e5 *\n1.d4 *', /one game/],
    ['1.e4 e5 2.Qz9 *', /Qz9/],
    ['1.d4 d5 2.Qz9 *', /Qz9/],
    ['1.e4 -- *', /null move/],
    ['1.e4 (1.d4 d5', /never closed/],
    ['[Variant "Atomic"]\n1.e4 *', /unsupported variant/],
    ['[FEN "invalid"]\n1.e4 *', /invalid FEN/],
  ] as const)('refuses incomplete or ambiguous input %s', async (text, reason) => {
    await expect(checkGame(text, repertoire(opening), 'w')).rejects.toThrow(reason)
  })
})

describe('ownerOf', () => {
  const row = (white: string, black: string, error = '') => ({ white, black, error })
  it('names the one player in every named game, as first written', () => {
    expect(ownerOf([row('SynthUser', 'A'), row('B', 'synthuser'), row('synthUser', 'C')])).toBe('SynthUser')
  })
  it('stays empty when nobody, or more than one name, is in every game', () => {
    expect(ownerOf([row('Me', 'A'), row('B', 'C')])).toBe('')
    expect(ownerOf([row('Me', 'You'), row('You', 'Me')])).toBe('')
    expect(ownerOf([row('Me', 'A')])).toBe('')
  })
  it('ignores unnamed games and games with an issue', () => {
    expect(ownerOf([row('Me', 'A'), row('', ''), row('X', 'X'), row('Me', 'B', 'Illegal move')])).toBe('')
    expect(ownerOf([row('Me', 'A'), row('', ''), row('B', 'Me')])).toBe('Me')
  })
})
