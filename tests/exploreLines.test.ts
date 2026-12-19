import { Chess } from 'chess.js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { MoveNode } from '../src/pgn/types'
import { moveTree, placeAfter } from '../src/practice/ExploreLines'
import { stillToAsk } from '../src/practice/session'
import { answer } from '../src/practice/srs'
import { buildRepertoire, type PNode, type RNode } from '../src/repertoire'

const rep = buildRepertoire(
  parsePgn(`[Event "One"]
1.d4 d5 (1...Nf6 2.Bf4 {Same setup.} e6 (2...g6 3.Nc3 d5) (2...c5)) (1...e6 2.Bf4 d6 (2...c5 3.e3) 3.e3) 2.Bf4!? Nf6 3.e3 *
[Event "Two"]
1.d4 (1.c4) f5 2.Nc3 *`).games,
)
const root = (chapter: number) => rep.nodeOf.get(rep.games[chapter].root)!.pos
type Hides = (move: RNode) => boolean
const html = (root: MoveNode, hides?: Hides) => renderToStaticMarkup(createElement('div', null, moveTree(rep, root, hides)))
/** The list as text: "|" before each row number, "[…/…]" around the other moves at a fork. */
const list = (chapter: number, hides?: Hides) =>
  html(rep.games[chapter].root, hides)
    .replace(/<span class="no">(\d+)<\/span>/g, '| $1 ')
    .replace(/<ul[^>]*>/g, '[').replace(/<\/li><li>/g, '/').replace(/<\/ul>/g, ']')
    .replace(/<span class="aside">/g, '').replace(/<\/button>/g, ' ').replace(/<[^>]+>/g, '').replace(/ +(?=[\])/|]|$)/g, '')
const at = (san: string[]) => san.reduce((pos, move) => pos.moves.find((m) => m.san === move)!.pos, root(0))
const after = (position: PNode): Hides => (move) => move.parent!.pos === position
const play = (fen: string, san: string) => new Chess(fen).move(san)

it('puts the main line in numbered rows, with the other moves at each fork under them', () => {
  expect(list(0)).toBe('| 1 d4 d5 [1…Nf6 2.Bf4 [2…e6/2…g6 3.Nc3 d5/2…c5]/1…e6 2.Bf4 d6 (2…c5 3.e3)3.e3]| 2 Bf4!? Nf6| 3 e3')
  // White's other moves come before Black's answer, which starts a row of its own.
  expect(list(1)).toBe('| 1 d4 …[1.c4]| 1 …f5| 2 Nc3')
  // Only the move with a comment is marked.
  expect(html(rep.games[0].root).match(/noted/g)).toHaveLength(1)
})

it('leaves out everything from the position that is being asked', () => {
  expect(list(0, after(at(['d4', 'd5'])))).toBe('| 1 d4 d5 [1…Nf6 2.Bf4 [2…e6/2…g6 3.Nc3 d5/2…c5]/1…e6 2.Bf4 d6 (2…c5 3.e3)3.e3]| 2 ?')
  expect(list(0, after(at(['d4', 'Nf6'])))).toBe('| 1 d4 d5 [1…Nf6 …/1…e6 2.Bf4 d6 (2…c5 3.e3)3.e3]| 2 Bf4!? Nf6| 3 e3')
  expect(list(0, after(root(0)))).toBe('| 1 ?')
})

it('puts one mark for the moves hidden at a position, next to the others there', () => {
  const without = (...sans: string[]) => list(0, (move) => sans.includes(move.san))
  expect(without('Nf6', 'e6', 'e3')).toBe('| 1 d4 d5 […]| 2 Bf4!? ?')
  expect(without('d5', 'Nc3')).toBe('| 1 d4 ?[1…Nf6 2.Bf4 [2…e6/2…g6 …/2…c5]/1…e6 2.Bf4 d6 (2…c5 3.e3)3.e3]')
  expect(without('d5', 'e6', 'Nf6')).toBe('| 1 d4 ?')
  expect(without('d6')).toContain('1…e6 2.Bf4 …(2…c5 3.e3)')
})

it('counts the new and due moves as still to ask, and what is left of a session', () => {
  const deck = ['a', 'b', 'c', 'd'].map((key) => ({ key }) as Parameters<typeof stillToAsk>[0][number])
  // b was just shown, c was answered right, and so was d, which this session asks again.
  const progress = { b: answer(undefined, 'learned', 1), c: answer(undefined, 'right', 1), d: answer(undefined, 'right', 1) }
  expect([...stillToAsk(deck, progress, 2)].sort()).toEqual(['a', 'b'])
  expect([...stillToAsk(deck, progress, 2, ['d'])].sort()).toEqual(['a', 'b', 'd'])
})

it('follows the repertoire when you play its moves, and takes any other move too', () => {
  const start = { chapter: 0, start: root(0), steps: [], ply: 0 }
  const d4 = placeAfter(start, play(root(0).fen, 'd4'), rep)
  expect(d4.steps[0].pos).toBe(at(['d4']))
  // A move only another chapter has goes on in that chapter.
  const f5 = placeAfter(d4, play(d4.steps[0].fen, 'f5'), rep)
  expect([f5.chapter, f5.ply]).toEqual([1, 2])
  const c5 = placeAfter(d4, play(d4.steps[0].fen, 'c5'), rep)
  expect(c5.steps[1]).toMatchObject({ san: 'c5', color: 'b', moveNo: 1, pos: undefined })
  // Back one move and the same move again keeps what came after it.
  const again = placeAfter({ ...f5, ply: 1 }, play(d4.steps[0].fen, 'f5'), rep)
  expect(again.steps).toBe(f5.steps)
})

it('knows a repertoire position reached by a move order of your own', () => {
  let place = { chapter: 0, start: root(0), steps: [], ply: 0 } as Parameters<typeof placeAfter>[0]
  let fen = root(0).fen
  for (const san of ['Nc3', 'f5', 'd4']) {
    const move = play(fen, san)
    place = placeAfter(place, move, rep)
    fen = move.after
  }
  expect(place.steps.map((s) => !!s.pos)).toEqual([false, false, true])
})
