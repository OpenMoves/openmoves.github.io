import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { createLineChecker, isSavedLine } from '../src/practice/gameCheck'
import { readGameLine } from './pgn'
import { buildRepertoire, setMove } from '../src/repertoire'

function book(pgn: string) {
  const { games, warnings } = parsePgn(pgn)
  expect(warnings).toEqual([])
  return buildRepertoire(games)
}

async function restore(text: string) {
  const stored: unknown = structuredClone(await readGameLine(text))
  if (!isSavedLine(stored)) throw new Error('Invalid stored game')
  return stored
}

it('stores normalized player headers and the complete canonical mainline without annotations or a verdict', async () => {
  const line = await restore('[White " Robin "]\n[Black "?"]\n1.e2e4 {Note} (1.d4 Qz9) e5 2.Nf3 *')
  expect(line).toEqual({
    white: 'Robin', black: '', moveNo: 1,
    moves: ['e2e4e4', 'e7e5e5', 'g1f3Nf3'],
    positions: book('1.e4 e5 2.Nf3 *').positions.map((p) => p.key),
  })
  expect(isSavedLine({ ...line, positions: line.positions.slice(0, -1) })).toBe(false)
  expect(isSavedLine({ ...line, moves: ['e4', null, 'g1f3Nf3'] })).toBe(false)
  expect(isSavedLine({ ...line, positions: ['bad', ...line.positions.slice(1)] })).toBe(false)
})

it('compares the same saved moves against a different side, book and changed preparation', async () => {
  const line = await restore('1.e4 c5 2.Nf3 *')
  const rep = book('1.e4 e5 (1...c5 2.Nf3) *')
  expect(createLineChecker(rep, 'w')(line).result.kind).toBe('covered')
  setMove(rep, rep.positions[1].moves[1], false)
  expect(createLineChecker(rep, 'w')(line).result.kind).toBe('opponent')
  const { result, encounters } = createLineChecker(rep, 'b', true)(line)
  expect(result).toMatchObject({ kind: 'own', ply: 1, played: { san: 'c5' }, prepared: [{ san: 'e5' }] })
  expect(encounters).toEqual([{ position: rep.positions[1], ply: 1 }])
  const other = book('1.e4 c5 *')
  const end = createLineChecker(other, 'w')(line)
  expect(end.encounters).toBeUndefined()
  expect(end.result).toMatchObject({ kind: 'end', ply: 2, played: { san: 'Nf3' } })
  expect(other.positions.every((p) => !p.reviewed)).toBe(true)
})

it('keeps earlier encounters even when a later transposition changes the first departure', async () => {
  const rep = book('1.Nf3 d5 2.d4 Nf6 3.c4 *')
  const compare = createLineChecker(rep, 'w', true)
  const final = compare(await restore('1.d4 d5 2.Nf3 *'))
  expect(final.result).toMatchObject({ kind: 'covered' })
  const later = compare(await restore('1.d4 d5 2.Nf3 Nf6 3.e3 *'))
  expect(later.result).toMatchObject({ kind: 'own', ply: 4, played: { san: 'e3' } })
  expect(later.encounters?.map((e) => e.ply)).toEqual([0, 4])
})

it('retains move numbering and castling rights from a black-to-move starting position', async () => {
  const text = '[FEN "4k3/8/8/8/8/8/8/4K2R b K - 0 15"]\n15...Kd7 16.O-O *'
  const line = await restore(text)
  const result = createLineChecker(book(text), 'b')(line).result
  expect(result.kind).toBe('covered')
  expect(result.moves).toEqual([
    { color: 'b', moveNo: 15, san: 'Kd7', from: 'e8', to: 'd7', fen: '8/3k4/8/8/8/8/8/4K2R w K - 0 16' },
    { color: 'w', moveNo: 16, san: 'O-O', from: 'e1', to: 'g1', fen: '8/3k4/8/8/8/8/8/5RK1 b - - 0 16' },
  ])
  const expired = book('[FEN "4k3/8/8/8/8/8/8/4K2R b - - 0 15"]\n15...Ke7 *')
  expect(createLineChecker(expired, 'b')(line).result.kind).toBe('unrelated')
})

it.each([
  '', '*', '1.e4 *\n1.d4 *', '1.e4 e5 2.Qz9 *', '1.e4 -- *', '1.e4 (1.d4',
  '[Variant "Atomic"]\n1.e4 *', '[FEN "invalid"]\n1.e4 *', '[White "Robin"]\n[white "Pat"]\n1.e4 *',
])('does not save partial or ambiguous public games %s', async (text) => {
  expect(await readGameLine(text)).toBeNull()
})
